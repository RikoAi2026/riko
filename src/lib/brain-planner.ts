/* ═══════════════════════════════════════════════════════════════════════════
   Structured-planner contract (§5 P1) — the typed schema + tolerant extraction
   + normalization that replaces the old free-text `raw.match(/{…}/)` + JSON.parse.

   PURE leaf: no network, no riko-brain import. riko-brain's `llmPlan` composes the
   prompt, calls the router model, and feeds the raw reply through
   `extractPlannerOutput` here. On a malformed reply (`ok:false`) llmPlan does ONE
   corrective retry, then declines EXPLICITLY — never the old silent flip to
   `{tools:[], conceptual:true}` that turned a data question into a decline.

   The schema is decompositional: the planner breaks a question into the analytical
   *aspects* needed to answer it, maps each to the tool(s) that DIRECTLY answer it,
   emits the union as `tools`, and lists every aspect no tool covers in `uncovered`
   — so a compound question yields a partial answer + an honest gap list instead of
   an all-or-nothing decline. A single-metric ask is just one full-coverage aspect.
   ═══════════════════════════════════════════════════════════════════════════ */

/** One tool the planner picked (name + filled params, optional per-entity fan-out). */
export interface PlannerToolPick {
  name: string;
  input?: Record<string, unknown>;
  for_each?: { from?: string; take?: number; bind?: string; where?: { field?: string; op?: string; value?: number } };
}

/** One analytical aspect of the question and the tools that directly answer it. */
export interface PlannerAspect {
  aspect: string;
  /** Tool names that DIRECTLY answer this aspect; empty ⇒ uncovered. */
  tools: string[];
  coverage: "full" | "partial" | "none";
}

/** The normalized planner output — one structured object per turn. */
export interface PlannerOutput {
  /** The conversation thread rewritten as a self-contained question (multi-turn intent). */
  standaloneQuestion: string;
  /** The question decomposed into aspects + their tool mapping. */
  aspects: PlannerAspect[];
  /** Union of every aspect's tools — the DAG executes these. */
  tools: PlannerToolPick[];
  /** Aspect labels no tool covers (disclosed to the user, fed to gap telemetry). */
  uncovered: string[];
  /** Retrieval query, or null for a pure-data question whose tools fully answer it. */
  kbQuery: string | null;
  /** The question also needs rules/process/compliance knowledge. */
  conceptual: boolean;
  /** Period-over-period comparison the planner flagged (resolved downstream). */
  compare?: { base?: unknown; vs?: unknown } | null;
  /** A report/workflow the router recognised instead of data tools. */
  action?: { slug?: string; period?: string | null } | null;
}

export type PlannerParse =
  | { ok: true; value: PlannerOutput }
  | { ok: false; reason: "no-json" | "invalid-json" | "not-object" };

/** Pull the outermost balanced JSON object out of a model reply, tolerating
 *  ```json fences, leading prose, and trailing commentary. Returns the raw parsed
 *  value (unknown) or a typed failure. Brace-matching (not a greedy regex) so a
 *  trailing "}" in prose can't truncate a valid object. */
export function extractJsonObject(raw: string): { ok: true; value: unknown } | { ok: false; reason: "no-json" | "invalid-json" } {
  if (!raw) return { ok: false, reason: "no-json" };
  // Prefer a fenced block if present (```json … ``` or ``` … ```).
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const hay = fence ?? raw;
  const start = hay.indexOf("{");
  if (start === -1) return { ok: false, reason: "no-json" };
  // Walk braces, skipping string contents, to find the matching close.
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < hay.length; i++) {
    const ch = hay[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        const slice = hay.slice(start, i + 1);
        try {
          return { ok: true, value: JSON.parse(slice) };
        } catch {
          return { ok: false, reason: "invalid-json" };
        }
      }
    }
  }
  return { ok: false, reason: "invalid-json" }; // unbalanced
}

const asString = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Coerce one raw tool entry into a PlannerToolPick (drops entries with no name). */
function normTool(v: unknown): PlannerToolPick | null {
  const r = asRecord(v);
  const name = asString(r.name);
  if (!name) return null;
  const pick: PlannerToolPick = { name };
  if (r.input && typeof r.input === "object" && !Array.isArray(r.input)) pick.input = r.input as Record<string, unknown>;
  const fe = asRecord(r.for_each);
  if (asString(fe.from)) {
    pick.for_each = {
      from: asString(fe.from),
      ...(typeof fe.take === "number" ? { take: fe.take } : {}),
      ...(asString(fe.bind) ? { bind: asString(fe.bind) } : {}),
      ...(fe.where && typeof fe.where === "object" ? { where: fe.where as NonNullable<PlannerToolPick["for_each"]>["where"] } : {}),
    };
  }
  return pick;
}

/** Coerce one raw aspect entry into a PlannerAspect. */
function normAspect(v: unknown): PlannerAspect | null {
  const r = asRecord(v);
  const aspect = asString(r.aspect) || asString(r.name) || asString(r.label);
  if (!aspect) return null;
  const tools = Array.isArray(r.tools) ? r.tools.map(asString).filter(Boolean) : [];
  const rawCov = asString(r.coverage).toLowerCase();
  const coverage: PlannerAspect["coverage"] =
    rawCov === "full" || rawCov === "partial" || rawCov === "none"
      ? rawCov
      : tools.length === 0
        ? "none"
        : "full";
  return { aspect, tools, coverage };
}

/** Normalize a parsed object into a PlannerOutput. Lenient by design: a minimal
 *  `{tools:[{name}]}` validates (aspects derived as one full-coverage aspect), and
 *  a genuine no-tool `{tools:[]}` is VALID (an honest empty plan) — not a retry.
 *  Only a non-object triggers `ok:false`. `question` is the fallback standalone. */
export function normalizePlannerOutput(parsed: unknown, question: string): PlannerParse {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, reason: "not-object" };
  const r = parsed as Record<string, unknown>;

  const standaloneQuestion = asString(r.standaloneQuestion) || asString(r.standalone_question) || question;
  const tools = (Array.isArray(r.tools) ? r.tools : []).map(normTool).filter((t): t is PlannerToolPick => t !== null);
  const aspects = (Array.isArray(r.aspects) ? r.aspects : []).map(normAspect).filter((a): a is PlannerAspect => a !== null);

  // Uncovered = explicit list ∪ aspects the model marked none/empty. Deduped.
  const explicitUncovered = Array.isArray(r.uncovered) ? r.uncovered.map(asString).filter(Boolean) : [];
  const aspectUncovered = aspects.filter((a) => a.coverage === "none" || a.tools.length === 0).map((a) => a.aspect);
  const uncovered = [...new Set([...explicitUncovered, ...aspectUncovered])];

  const conceptual = r.conceptual === true;

  // kbQuery: honour an explicit string; null = pure-data. When the model omits it
  // but flagged conceptual, fall back to the standalone question so the knowledge
  // plane still fires (E1 reads this; today's gate also retrieves on conceptual).
  let kbQuery: string | null;
  if (typeof r.kbQuery === "string") kbQuery = r.kbQuery.trim() || null;
  else if (r.kbQuery === null) kbQuery = null;
  else kbQuery = conceptual ? standaloneQuestion : null;

  const compare = r.compare && typeof r.compare === "object" ? (r.compare as PlannerOutput["compare"]) : null;
  const action = r.action && typeof r.action === "object" ? (r.action as PlannerOutput["action"]) : null;

  return { ok: true, value: { standaloneQuestion, aspects, tools, uncovered, kbQuery, conceptual, compare, action } };
}

/** Extract + normalize a raw model reply into a PlannerOutput. The single entry
 *  llmPlan calls; an `ok:false` result is what triggers its one corrective retry. */
export function extractPlannerOutput(raw: string, question: string): PlannerParse {
  const extracted = extractJsonObject(raw);
  if (!extracted.ok) return { ok: false, reason: extracted.reason };
  return normalizePlannerOutput(extracted.value, question);
}
