/* Executes one tool call from the orchestrator. Returns the compact payload to send
   back as the toolResult (`model`), a one-line UI summary (`ui`), the full detail for
   the journal (`detail`), and control signals for ask_user / final_answer.

   Errors are NOT thrown to the loop — a failed core call is caught and returned as a
   toolResult the model can see and route around (AGENTIC-CHAT-ARCHITECTURE §13.4). */

import type { CoreToolName } from "./types";
import type { CellPool } from "../cells";
import type { TableRegistry } from "../tables";
import type { ProvenancePools } from "../provenance";
import { harvestRaw, harvestByUnit } from "../provenance";
import type { RunTool, PeriodContext } from "../recipes/evaluate";
import { evaluateRecipe } from "../recipes/evaluate";
import { recipeByName } from "../recipes/registry";
import { digestMetric, digestRows } from "../digest";
import { CORE_TOOL_NAME_SET } from "./catalog";
import { computeDerive, formatDerived, DeriveError, type DeriveOp } from "../derive";

export interface FinalAnswerFigure { cell?: string; statement?: string }
export interface FinalAnswerAspect { part: string; answered: boolean; figures?: FinalAnswerFigure[] }
export interface FinalAnswer {
  aspects?: FinalAnswerAspect[];
  narrative: string;
  charts?: Array<Record<string, unknown>>;
  uncovered?: string[];
  observation?: string;   // proactive "one thing I noticed" — grounded, guard-checked
  follow_ups?: string[];  // grounded next-question suggestions
}

export interface ToolContext {
  companyId: number;
  runTool: RunTool;
  cells: CellPool;
  tables: TableRegistry;   // registered tool-result rows (for chart binding)
  pool: ProvenancePools;   // harvested numbers the model has seen (for the figure guard)
  today: string;           // 'YYYY-MM-DD', the run's "as of default"
  searchKnowledge?: (query: string) => Promise<{ hits: Array<{ title: string; snippet: string }> }>;
}

export interface ToolExecResult {
  model: unknown;
  ui: string;
  detail?: unknown;
  final?: FinalAnswer;
  ask?: { question: string; options?: string[] };
  isError?: boolean;
  /** figures this call materialized (for the live numbers strip / figure events). */
  figures?: { label: string; value: number; unit: string; display: string }[];
}

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;

function resolvePeriod(args: Record<string, unknown>, today: string): PeriodContext {
  const to = str(args.to_date) ?? str(args.as_of) ?? today;
  const from = str(args.from_date) ?? str(args.as_of) ?? to;
  return { from, to };
}

export async function executeTool(
  name: string,
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolExecResult> {
  try {
    if (CORE_TOOL_NAME_SET.has(name)) {
      const rows = await ctx.runTool(name as CoreToolName, input);
      const table = ctx.tables.add(name, rows);
      harvestRaw(ctx.pool, rows); // every number the model now sees is provable
      const d = digestRows(name as CoreToolName, rows);
      const model = { ...(d.model as object), table: table.id, columns: table.columns };
      return { model, ui: d.ui, detail: rows };
    }

    if (name === "compute_metric") {
      const metricName = str(input.name);
      const recipe = metricName ? recipeByName(metricName) : undefined;
      if (!recipe) {
        return {
          model: { error: `unknown metric '${metricName ?? ""}'. Valid names are in the tool schema.` },
          ui: `compute_metric: unknown metric ${metricName ?? ""}`,
          isError: true,
        };
      }
      const period = resolvePeriod(input, ctx.today);
      const canonical = await evaluateRecipe(recipe, period, ctx.runTool);
      // register the metric value + its terms in the cell pool (provenance) and harvest
      // every value into the guard pool so the narrative may quote them.
      const cell = ctx.cells.add(canonical.value, canonical.unit, recipe.label, {
        metric: canonical.metric, period, terms: canonical.terms,
      });
      harvestByUnit(ctx.pool, canonical.value, canonical.unit);
      for (const t of Object.values(canonical.terms)) harvestByUnit(ctx.pool, t.value, t.unit);
      const d = digestMetric(canonical);
      const model = { ...(d.model as object), cell: cell.id };
      const display = (d.model as { display?: string }).display ?? String(canonical.value);
      return {
        model, ui: d.ui, detail: canonical,
        figures: [{ label: recipe.label, value: canonical.value, unit: canonical.unit, display }],
      };
    }

    if (name === "derive") {
      const op = str(input.op) as DeriveOp | undefined;
      const ids = Array.isArray(input.operands) ? (input.operands as unknown[]).map((x) => String(x)) : [];
      const label = str(input.label) ?? (op ?? "Derived value");
      if (!op) return { model: { error: "derive: missing 'op'" }, ui: "derive: missing op", isError: true };
      // Operands MUST be cell ids — the model can never pass a raw number (anti-hallucination).
      const resolved = ids.map((id) => ({ id, cell: ctx.cells.get(id) }));
      const missing = resolved.filter((r) => !r.cell).map((r) => r.id);
      if (!ids.length || missing.length) {
        const msg = !ids.length
          ? "derive: 'operands' must be cell ids of values you already fetched (compute_metric / a prior derive)."
          : `derive: unknown cell id(s) ${missing.join(", ")}. Fetch the input(s) first (compute_metric), then derive over their cell ids.`;
        return { model: { error: msg }, ui: `derive: ${missing.length ? `unknown cell ${missing.join(",")}` : "no operands"}`, isError: true };
      }
      try {
        const cells = resolved.map((r) => r.cell!);
        const { value, unit } = computeDerive(op, cells.map((c) => c.value), cells.map((c) => c.unit));
        const { display } = formatDerived(value, unit);
        // provenance: terms keyed by operand label so the figure portal renders the derivation.
        const terms = Object.fromEntries(cells.map((c) => [c.label, { value: c.value, unit: c.unit }]));
        const cell = ctx.cells.add(value, unit, label, {
          op, inputs: cells.map((c) => c.id), terms, note: `derive:${op}`,
        });
        harvestByUnit(ctx.pool, value, unit);
        return {
          model: { cell: cell.id, value: formatDerived(value, unit).value, display, unit, op, inputs: cells.map((c) => c.id) },
          ui: `${label} = ${display}`,
          detail: { op, label, unit, value, inputs: cells.map((c) => ({ id: c.id, label: c.label, value: c.value })) },
          figures: [{ label, value, unit, display }],
        };
      } catch (e) {
        if (e instanceof DeriveError) return { model: { error: e.message }, ui: `derive failed: ${e.message}`, isError: true };
        throw e;
      }
    }

    if (name === "search_knowledge") {
      const query = str(input.query) ?? "";
      const res = ctx.searchKnowledge
        ? await ctx.searchKnowledge(query)
        : { hits: [] as Array<{ title: string; snippet: string }> };
      return {
        model: { hits: res.hits },
        ui: res.hits.length ? `knowledge: ${res.hits.length} hit(s)` : "knowledge: no hits (stub)",
        detail: { query, ...res },
      };
    }

    if (name === "ask_user") {
      const question = str(input.question) ?? "Could you clarify?";
      const options = Array.isArray(input.options) ? (input.options as string[]) : undefined;
      return { model: { paused: true }, ui: `asked: ${question}`, ask: { question, options } };
    }

    if (name === "final_answer") {
      const final = input as unknown as FinalAnswer;
      return { model: { accepted: true }, ui: "final answer submitted", final };
    }

    return { model: { error: `unknown tool '${name}'` }, ui: `unknown tool ${name}`, isError: true };
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    return { model: { error: msg }, ui: `tool ${name} failed: ${msg}`, isError: true };
  }
}
