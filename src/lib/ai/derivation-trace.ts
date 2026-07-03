/* ═══════════════════════════════════════════════════════════════
   derivation-trace — turns the brain's LIVE canonical figures into
   ProvenanceTraces (the same shape the trace panel renders).

   Replaces the hardcoded provenance.ts demo traces for the CHAT path:
   every figure in an answer now derives from real tool output —
     • formula   ← the metric-registry (when the figure is a known metric)
     • value     ← the canonical's formatted string (copied verbatim)
     • sources   ← the input canonicals the formula consumes, resolved
                   live across this turn's tool runs; else the single fn
                   it was read from.
   No number is invented here — we only describe where each one came from,
   so the panel's tie-out is the deterministic value itself.
   ═══════════════════════════════════════════════════════════════ */

import type { ProvenanceTrace, ProvenanceSource } from "../provenance";
import type { CanonicalValue, ToolRun } from "../riko-brain";
import { metricForCanonicalSource } from "./metric-registry";

/** rpc fn that produced a canonical, e.g. "get_sales_total.total_sales" → "get_sales_total". */
function fnOf(source: string): string {
  return source.split(".")[0] ?? source;
}

/** "get_cash_bank_breakdown" → "Cash bank breakdown" (for a readable source row). */
function humanizeFn(fn: string): string {
  const words = fn.replace(/^(get|calculate|run|forecast)_/, "").replace(/_/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : fn;
}

/** Index every visible canonical by its FULL source ("fn.column"), so a metric's
 *  formula inputs can be resolved to the exact live figure they reference. */
function indexBySource(runs: ToolRun[]): Map<string, CanonicalValue> {
  const bySource = new Map<string, CanonicalValue>();
  for (const r of runs) {
    if (!r.ok) continue;
    for (const c of r.canonicals) {
      if (!bySource.has(c.source)) bySource.set(c.source, c);
    }
  }
  return bySource;
}

/** Build a derivation trace for one canonical, using the metric-registry for
 *  the formula + inputs and the cross-run index for live input values. */
function traceForCanonical(
  c: CanonicalValue,
  bySource: Map<string, CanonicalValue>,
): ProvenanceTrace {
  const fn = fnOf(c.source);
  const metric = metricForCanonicalSource(c.source);

  // Resolve formula inputs to live values where we computed them this turn.
  // An input references a specific figure: `${sourceFn}.${key}` (e.g.
  // calculate_financial_kpis.current_assets).
  const inputRows: ProvenanceSource[] = [];
  if (metric?.inputs?.length) {
    for (const input of metric.inputs) {
      const live = bySource.get(`${input.sourceFn}.${input.key}`);
      inputRows.push({
        ledger: input.label,
        amount: live ? live.formatted : "—",
        note: live ? undefined : `from ${humanizeFn(input.sourceFn)} (not pulled this turn)`,
      });
    }
  }

  // A genuine multi-input derivation needs at least one live input to tie out;
  // otherwise fall back to a direct single-source read (honest, no fake tie-out).
  const hasLiveInputs = inputRows.some((r) => r.amount !== "—");
  const sources: ProvenanceSource[] = hasLiveInputs
    ? inputRows
    : [{ ledger: humanizeFn(fn), amount: c.formatted, note: metric ? undefined : "read directly from this source" }];

  return {
    label: metric?.label ?? c.label,
    value: c.formatted,
    formula: metric?.formula ?? `Read directly from ${humanizeFn(fn)}.`,
    sources,
    tiesTo: c.formatted,
    ratio: metric?.unit === "ratio" || c.kind === "percent",
    origin: hasLiveInputs ? "computed" : "tally",
  };
}

/** Live derivation traces for an answer — one per visible (non-hidden) figure,
 *  deduped by label so the panel lists each metric once. */
export function buildDerivations(runs: ToolRun[]): ProvenanceTrace[] {
  const bySource = indexBySource(runs);
  const seen = new Set<string>();
  const out: ProvenanceTrace[] = [];
  for (const r of runs) {
    if (!r.ok) continue;
    for (const c of r.canonicals) {
      if (c.hidden) continue;
      const key = c.label;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(traceForCanonical(c, bySource));
    }
  }
  return out;
}
