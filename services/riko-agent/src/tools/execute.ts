/* Executes one tool call from the orchestrator. Returns the compact payload to send
   back as the toolResult (`model`), a one-line UI summary (`ui`), the full detail for
   the journal (`detail`), and control signals for ask_user / final_answer.

   Errors are NOT thrown to the loop — a failed core call is caught and returned as a
   toolResult the model can see and route around (docs/architecture/agent-loop.md). */

import type { CoreToolName, Unit } from "./types";
import type { CellPool } from "../cells";
import type { TableRegistry } from "../tables";
import type { ProvenancePools } from "../provenance";
import { harvestRaw, harvestByUnit } from "../provenance";
import type { RunTool, PeriodContext } from "../recipes/evaluate";
import { evaluateRecipe, widenForRate } from "../recipes/evaluate";
import { recipeByName } from "../recipes/registry";
import { digestMetric, digestRows, hoistJson } from "../digest";
import { CORE_TOOL_NAME_SET } from "./catalog";
import { computeDerive, formatDerived, deriveFormula, labelContradictsOp, DeriveError, type DeriveOp } from "../derive";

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
  /** Resolve a metric name → recipe. Registry-aware when the service supplies it; falls back to
   *  the code registry for tests and the eval harness. Also used for `refs` between recipes. */
  resolveRecipe?: (name: string) => import("../recipes/types").MetricRecipe | undefined;
  /** Resolve a report name → spec. Registry-aware when the service supplies it. */
  resolveReport?: (name: string) => import("../reports/types").ReportSpec | undefined;
  /** Statements built during this run, in build order — the client renders these in the side
   *  panel and the exporters turn them into a PDF. */
  reports?: import("../reports/types").ReportDoc[];
  /** The company's display name, for the document header. */
  companyName?: string;
  /** Rows shown to the model per tool result (admin registry `digest_max_rows`). Omitted → the
   *  digest default. Wired because the admin console presented this knob as editable while
   *  nothing read it — an admin widening it to 50 changed precisely nothing. */
  digestMaxRows?: number;
  /** Per-run memo of read-only tool calls, keyed by tool + canonical args. runLoop creates it.
   *  The prompt already asks the model not to repeat calls; this makes it true. */
  callCache?: Map<string, ToolExecResult>;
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

/** Stable key for the per-run memo — key order must not decide cache identity. */
function callKey(name: string, input: Record<string, unknown>): string {
  const keys = Object.keys(input).sort();
  return `${name}:${JSON.stringify(keys.map((k) => [k, input[k]]))}`;
}

/** Reads that are pure for the run's lifetime, so repeating one can only waste an iteration.
 *  `derive` is excluded despite being pure: each call registers a distinct cell. */
const MEMOIZABLE = new Set(["compute_metric", "get_nature", "get_group", "get_ledger", "get_voucher", "get_stock"]);

export async function executeTool(
  name: string,
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolExecResult> {
  try {
    /* The model's tool-call JSON was cut off mid-object (an output-length breach) and never
       parsed. This used to go UNCHECKED: `__parse_error` was set in bedrock.ts and read nowhere,
       so the malformed input fell through to the RPC, where the arg allowlist dropped the unknown
       key and the query ran with EVERY parameter defaulted — returning confident, unrelated rows
       for a call the model never made. Fail loudly instead. */
    if ("__parse_error" in input) {
      return {
        model: { error: `${name}: your tool-call arguments were cut off before they were complete, so the call was not run. Re-issue it with a shorter argument list.` },
        ui: `${name}: arguments truncated — not executed`,
        isError: true,
      };
    }

    const memoKey = MEMOIZABLE.has(name) ? callKey(name, input) : undefined;
    const memo = memoKey ? ctx.callCache?.get(memoKey) : undefined;
    if (memo) {
      return {
        ...memo,
        model: { ...(memo.model as object), repeat_call: "You already made this exact call earlier in this run; this is the same result. Do not repeat it again — change your approach or answer with what you have." },
        ui: `${memo.ui} (repeat)`,
      };
    }
    if (CORE_TOOL_NAME_SET.has(name)) {
      const raw = await ctx.runTool(name as CoreToolName, input);
      /* Lift the jsonb payload's scalars onto the rows BEFORE the table registry sees them —
         get_stock's item names, get_voucher's party/date, get_ledger's particulars all live in
         `detail`/`document` (see digest.ts HOIST). Doing it here rather than inside digestRows
         means a hoisted column is not merely visible but ADDRESSABLE: `derive` can cite
         t3.r7.value_sold and a chart can bind to it. `detail` is deliberately left on the row, so
         the journal and the UI's raw table keep exactly what the primitive returned. */
      const rows = hoistJson(name as CoreToolName, raw);
      const table = ctx.tables.add(name, rows);
      const d = digestRows(name as CoreToolName, rows, table.id, ctx.digestMaxRows);
      /* Harvest the DIGEST, not the raw rowset. The pool's whole meaning is "numbers the model has
         actually seen" (provenance.ts), and the digest is exactly that — the sample it was shown
         plus the aggregates computed for it (which are NOT in `rows`, so the guard would otherwise
         strip a total the digest itself supplied).

         Harvesting every row diluted the guard badly: a 416-row statement put thousands of values
         in the pool while the model saw twelve, and since provenCur accepts ±0.75% on a suffixed
         figure, a fabricated "₹19.8L" only had to land near ANY of them to pass as grounded.
         Narrower pool, stronger guard, and no legitimate loss — the model cannot quote a row it was
         never sent. (The ±0.75% tolerance itself is left alone on purpose: it exists so a correctly
         rounded "₹2.85Cr" still matches 28,496,533, and tightening it would reject honest prose.) */
      harvestRaw(ctx.pool, d.model);
      const model = { ...(d.model as object), table: table.id, columns: table.columns };
      // The journal keeps the UNhoisted rows: "Why this answer" and the exports should show
      // exactly what the RPC returned, not this layer's reshaping of it.
      const out: ToolExecResult = { model, ui: d.ui, detail: raw };
      if (memoKey) ctx.callCache?.set(memoKey, out);
      return out;
    }

    if (name === "compute_metric") {
      const metricName = str(input.name);
      const resolve = ctx.resolveRecipe ?? recipeByName;
      const recipe = metricName ? resolve(metricName) : undefined;
      if (!recipe) {
        return {
          model: { error: `unknown metric '${metricName ?? ""}'. Valid names are in the tool schema.` },
          ui: `compute_metric: unknown metric ${metricName ?? ""}`,
          isError: true,
        };
      }
      // A rate metric (burn) needs a real window. The model naturally passes only as_of for a
      // balance-flavoured metric, which resolves to from === to — a one-day window that makes
      // any rate ~0. Widen to a trailing year and say so, rather than answering nonsense.
      const asked = resolvePeriod(input, ctx.today);
      const { period, widened } = widenForRate(asked, recipe.minWindowDays);
      const canonical = await evaluateRecipe(recipe, period, ctx.runTool, resolve);

      /* The metric is undefined for this data (e.g. no current liabilities → no ratio; cash
         grew → no runway). Return it as a NON-ERROR observation with the reason, and register
         NOTHING: no cell, no harvest, no figure. That last part is the point — if the value
         entered the guard pool the model could legitimately quote a number that means the
         opposite of the truth, and the figure guard would wave it through. The term values
         ARE harvested, so the model can still explain the inputs honestly. */
      if (canonical.notComputable) {
        for (const t of Object.values(canonical.terms)) harvestByUnit(ctx.pool, t.value, t.unit);
        const terms = Object.entries(canonical.terms)
          .map(([k, t]) => `${k}=${t.value}`).join(", ");
        return {
          model: {
            metric: canonical.metric,
            not_computable: canonical.notComputable,
            inputs: Object.fromEntries(Object.entries(canonical.terms).map(([k, t]) => [k, t.value])),
            window: { from: period.from, to: period.to, ...(widened ? { widened_because: `a ${recipe.label} needs at least ${recipe.minWindowDays} days; you asked for ${asked.from}..${asked.to}` } : {}) },
            guidance:
              "Do NOT state a value for this metric. Tell the user plainly why it does not apply, using the reason and the inputs above, and add it to final_answer.uncovered. " +
              "Describe the underlying movement ACCURATELY: if a balance rose or fell, say which and by roughly how much — never call it flat, stable or unchanged unless the reason says it was exactly unchanged.",
          },
          ui: `${recipe.label}: not applicable — ${canonical.notComputable}`,
          detail: canonical,
        };
      }

      // register the metric value + its terms in the cell pool (provenance) and harvest
      // every value into the guard pool so the narrative may quote them.
      const cell = ctx.cells.add(canonical.value, canonical.unit, recipe.label, {
        metric: canonical.metric, period, terms: canonical.terms,
      });
      harvestByUnit(ctx.pool, canonical.value, canonical.unit);
      for (const t of Object.values(canonical.terms)) harvestByUnit(ctx.pool, t.value, t.unit);
      const d = digestMetric(canonical);
      const model = {
        ...(d.model as object), cell: cell.id,
        ...(widened ? { window_used: { from: period.from, to: period.to }, window_note: `You asked as-of ${asked.to} only; a rate needs a window, so this is measured over ${period.from}..${period.to}. State that period in your answer.` } : {}),
      };
      const display = (d.model as { display?: string }).display ?? String(canonical.value);
      const out: ToolExecResult = {
        model, ui: d.ui, detail: canonical,
        figures: [{ label: recipe.label, value: canonical.value, unit: canonical.unit, display }],
      };
      if (memoKey) ctx.callCache?.set(memoKey, out);
      return out;
    }

    if (name === "derive") {
      const op = str(input.op) as DeriveOp | undefined;
      const ids = Array.isArray(input.operands) ? (input.operands as unknown[]).map((x) => String(x)) : [];
      const label = str(input.label) ?? (op ?? "Derived value");
      if (!op) return { model: { error: "derive: missing 'op'" }, ui: "derive: missing op", isError: true };
      /* Operands MUST be references — the model can never pass a raw number (anti-hallucination).
         TWO kinds are legal: a cell id (c1 — a computed figure) and a table ref (t3.r7.amount — a
         row the model was shown). Table refs were added because their absence was a dead end: the
         model is handed a table id and a row sample, so "add these two receipts" is the obvious
         move, and it had no legal way to express it. It would invent refs like `t20_row0`, get an
         error, and — with no other route — do the arithmetic in its head, which the figure guard
         then correctly rejected. Same class of dead end as the `per_month` op (see derive.ts). */
      const resolved = ids.map((id) => {
        const cell = ctx.cells.get(id);
        if (cell) return { id, value: cell.value, unit: cell.unit, label: cell.label };
        const t = ctx.tables.resolveRef(id);
        return t ? { id, ...t } : { id, value: undefined };
      });
      const missing = resolved.filter((r) => r.value === undefined).map((r) => r.id);
      if (!ids.length || missing.length) {
        const msg = !ids.length
          ? "derive: 'operands' must be references to values you already fetched — a cell id (c1) or a table ref (t3.r7.amount)."
          : `derive: unresolvable operand(s) ${missing.join(", ")}. Use a cell id from compute_metric/derive (e.g. "c2"), or a table ref built from a row's "row_ref" field plus the column (e.g. "t3.r7.amount").`;
        return { model: { error: msg }, ui: `derive: unresolved ${missing.join(",") || "(no operands)"}`, isError: true };
      }
      // Reject a label that contradicts the operation BEFORE computing — a plausible-sounding
      // wrong figure is worse than a tool error, because the guard cannot catch it (the number
      // IS from a tool result; only its name lies). See derive.ts label-integrity note.
      const contradiction = labelContradictsOp(op, label);
      if (contradiction) {
        return { model: { error: `derive: ${contradiction}` }, ui: `derive rejected: label/op mismatch`, isError: true };
      }
      try {
        const ops = resolved as { id: string; value: number; unit: Unit; label: string }[];
        const { value, unit } = computeDerive(op, ops.map((o) => o.value), ops.map((o) => o.unit));
        const { display } = formatDerived(value, unit);
        // The mechanical description of what was ACTUALLY computed. Always carried, so a
        // mislabel is visible to the reader and in "Why this answer" rather than hidden.
        const formula = deriveFormula(op, ops.map((o) => o.label));
        // provenance: terms keyed by operand label so the figure portal renders the derivation.
        const terms = Object.fromEntries(ops.map((o) => [o.label, { value: o.value, unit: o.unit }]));
        const cell = ctx.cells.add(value, unit, label, {
          op, inputs: ops.map((o) => o.id), terms, formula, note: `derive:${op} = ${formula}`,
        });
        harvestByUnit(ctx.pool, value, unit);
        return {
          // `formula` goes back to the MODEL too, so it sees the arithmetic it just asked for
          // and can self-correct on the next turn if that isn't what it meant.
          model: { cell: cell.id, value: formatDerived(value, unit).value, display, unit, op, formula, inputs: ops.map((o) => o.id) },
          ui: `${label} = ${display} (${formula})`,
          detail: { op, label, formula, unit, value, inputs: ops.map((o) => ({ id: o.id, label: o.label, value: o.value })) },
          figures: [{ label, value, unit, display }],
        };
      } catch (e) {
        if (e instanceof DeriveError) return { model: { error: e.message }, ui: `derive failed: ${e.message}`, isError: true };
        throw e;
      }
    }

    if (name === "build_report") {
      /* A statement, assembled deterministically. The model chose the report and the columns; every
         cell below comes from the primitive via the interpreter. See docs/features/reports.md. */
      const reportName = str(input.report) ?? "";
      const spec = ctx.resolveReport?.(reportName);
      if (!spec) {
        return { model: { error: `unknown report '${reportName}'` }, ui: `unknown report: ${reportName}`, isError: true };
      }

      const { resolveColumns, buildReport } = await import("../reports/interpret");
      const asked = {
        replace: Array.isArray(input.columns) ? (input.columns as string[]) : undefined,
        add: Array.isArray(input.add_columns) ? (input.add_columns as string[]) : undefined,
      };
      const columns = resolveColumns(spec, asked);

      /* A column the report does not offer is an ERROR the model must see and correct, not
         something to silently drop: a quietly-missing column looks to the user like the books have
         nothing to say. The message names the alternatives so the retry can succeed. */
      const bad = columns.filter((f) => !spec.columns.offerable.includes(f));
      if (bad.length) {
        return {
          model: {
            error: `these columns are not available on ${spec.name}: ${bad.join(", ")}`,
            available: spec.columns.offerable,
          },
          ui: `columns not available: ${bad.join(", ")}`,
          isError: true,
        };
      }

      /* Refuse a shape that cannot be bounded, BEFORE spending anything on it. A group-scoped
         transactions query runs indefinitely at ANY window — measured on dev, one FY is exactly as
         slow as all time, and a row limit does not help either because the limit is applied after
         the work. Three such queries held a 2-vCPU instance at 99.7% CPU for 1h38m. So the guard is
         a REQUIRED PARAM, not a shorter period or a limit: the shape has to be unreachable. The
         message names what is missing and what to use instead, so the model retries correctly. */
      for (const req of spec.requiredParams ?? []) {
        if (!str(input[req])) {
          return {
            model: {
              error: `${spec.name} needs \`${req}\`: a ledger statement covers ONE account, so name the party. For a whole group use compute_metric for a total, or get_group for the list.`,
              missing: req,
            },
            ui: `${spec.name}: ${req} is required`,
            isError: true,
          };
        }
      }

      /* Period. The generic resolvePeriod() defaults to from = to = today, which for a voucher
         trail means a one-day window and therefore an EMPTY statement with a correct-looking
         closing balance — a live run produced exactly that. So when the model states no period, the
         spec's own policy applies, and the label always says which span was used. */
      const stated = str(input.from_date) ?? str(input.to_date) ?? str(input.as_of);
      let period = resolvePeriod(input, ctx.today);
      let wholeAccount = false;
      if (!stated) {
        if (spec.defaultPeriod === "all") {
          period = { from: "1900-01-01", to: ctx.today };
          wholeAccount = true;
        } else {
          /* The CURRENT financial year, snapped to its real boundaries (Indian FY: 1 Apr – 31 Mar) —
             not "today minus twelve months". A trailing window straddles two FYs by a day, which is
             both the wrong intent ("show me the ledger" means this year's ledger, not a rolling
             year) and unlabelable as an FY. Snapping makes the header read "FY 26-27". */
          const { fyStartYear } = await import("../reports/labels");
          const fyStart = fyStartYear(ctx.today);      // one copy of the FY rule, not two
          period = { from: `${fyStart}-04-01`, to: `${fyStart + 1}-03-31` };
        }
      }
      // Only the params the spec declares are forwarded — the model cannot reach an arbitrary RPC
      // argument through this tool, and company_id is injected by runTool as always.
      const params: Record<string, unknown> = {};
      for (const key of spec.params) {
        if (key === "from" || key === "to") continue;              // carried by the period below
        const v = str(input[key]);
        if (v) params[key] = v;
      }

      const rows = await ctx.runTool(spec.source.tool as CoreToolName, {
        ...(spec.source.fixedArgs ?? {}),
        ...params,
        from_date: period.from, to_date: period.to, as_of: period.to,
      });

      /* The header, from the rows themselves — see reports/labels.ts for why a live statement read
         "Ledger Account / company 77 · All time" and why every part of that was derivable.

         The whole-account default is labelled with the years the vouchers actually span (FY 20-25),
         not "All time": the span is the disclosure, and it is the one a reader can check against the
         rows below it. A STATED window is labelled as stated — a quarter must not be widened into
         the FY that contains it. */
      const { subjectOf, dateSpan, fyLabel, windowLabel } = await import("../reports/labels");
      const span = wholeAccount ? dateSpan(rows, "txn_date") : null;
      const periodLabel = span
        ? fyLabel(span.from, span.to)                      // the FINANCIAL YEARS the account spans
        : wholeAccount
          ? "All time"                                    // no dated vouchers: nothing to narrow to
          : windowLabel(period.from, period.to);
      const subject = subjectOf(rows, "ledger_name", {
        ledgerName: str(input.ledger_name), group: str(input.group),
      });

      const built = buildReport({
        spec, rows, columns,
        company: ctx.companyName ?? `company ${ctx.companyId}`,
        periodLabel,
        /* The subject WINS over a model-supplied title: the model reliably sends the report's kind
           ("Ledger Account"), which the section header already says, while the account it is about
           is what the reader is missing. Text off the books, never a value. */
        title: subject ? `${subject} — ${spec.label}` : str(input.title),
        generatedAt: new Date().toISOString(),
        id: `${spec.name}-${ctx.reports?.length ?? 0}`,
      });

      /* Harvest BEFORE returning, so a narrative quoting a figure off the statement passes the
         guard — and a fabricated one still fails. This is what makes a report citable rather than
         just displayable. */
      for (const n of built.figures) harvestRaw(ctx.pool, n);
      ctx.reports?.push(built.doc);

      /* What the MODEL sees is deliberately a summary, not the whole table: the rows are already
         going to the user in the side panel, and replaying a few hundred of them into the context
         would crowd out reasoning and invite the model to re-type cells. */
      return {
        model: {
          report: spec.name,
          title: built.doc.title,
          period: built.doc.periodLabel,
          columns: built.doc.sections[0].columns,
          rows: Math.max(built.doc.sections[0].rows.length - 3, 0),   // minus opening/totals/closing
          summary: Object.fromEntries(built.doc.summary.map((k) => [k.label, k.value])),
          note: "The statement is rendered for the user. Describe what it shows; quote only these summary figures, and do not re-type the table.",
        },
        ui: `built ${built.doc.title} — ${built.doc.sections[0].columns.length} columns, ${built.doc.sections[0].rows.length} rows`,
        detail: built.doc,
        // The numeric value, not the formatted string — this feeds the live-figures strip and the
        // `figure` journal events, where a "5,72,376.72 Dr" in a number field would be wrong.
        figures: built.summaryFigures.map((k) => ({
          label: k.label, value: k.value,
          unit: k.format === "int" ? "count" : "currency",
          display: k.display,
        })),
      };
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
