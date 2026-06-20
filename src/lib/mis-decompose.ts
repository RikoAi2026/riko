"use client";

/* ═══════════════════════════════════════════════════════════════
   mis-decompose — turn a natural-language MIS request into a MisSpec.

   An R1 call maps the prompt onto the capability menu (only the
   metric×dimension pairs the gateway can actually back). Everything
   that touches correctness stays deterministic: the report period is
   parsed by parseReportPeriod (never the model's dates), and any
   section whose (metric,dimension) isn't supported is dropped into
   `unsupported` with an alternative — never fabricated. A bare "MIS"
   (no tailoring) falls back to the default preset.
   ═══════════════════════════════════════════════════════════════ */

import { parseReportPeriod, type ReportPeriodRange } from "./period-utils";
import { CAPABILITIES, supportsDimension } from "./mis-capability";
import {
  defaultMisSections,
  type Comparison,
  type Dimension,
  type Filter,
  type Metric,
  type MisSpec,
  type Section,
  type UnsupportedCut,
} from "./mis-spec";

const ALL_DIMS: Dimension[] = ["total", "by_month", "by_quarter", "by_party", "by_product", "by_ledger"];

/** The menu the model may choose from — only backable metric×dimension pairs. */
function capabilityMenu(): string {
  return (Object.keys(CAPABILITIES) as Metric[])
    .map((m) => `- ${m}: ${ALL_DIMS.filter((d) => supportsDimension(m, d)).join(", ")}`)
    .join("\n");
}

function titleFor(metric: Metric, dim: Dimension, filter?: Filter): string {
  const m = metric.replace(/_/g, " ");
  const base = m.charAt(0).toUpperCase() + m.slice(1);
  const scope = filter?.party ? ` — ${filter.party}` : filter?.ledger ? ` — ${filter.ledger}` : "";
  if (dim === "by_month") return `${base} by month${scope}`;
  if (dim === "by_quarter") return `${base} by quarter${scope}`;
  if (dim === "by_party") return `${base} by customer${scope}`;
  if (dim === "by_ledger") return `${base} by ledger${scope}`;
  if (dim === "by_product") return `${base} by product${scope}`;
  return `${base}${scope}`;
}

interface RawSection {
  metric?: string;
  dimension?: string;
  comparison?: string;
  party?: string;
  ledger?: string;
  period?: string;
}

/** R1 call → {sections, unsupported}. Reasoning model, so give it token room;
 *  Nova fallback; any failure → empty (caller uses the default preset). */
async function callDecomposer(prompt: string): Promise<{ sections: RawSection[]; unsupported: string[] }> {
  const ask = `You convert an Indian SMB's MIS request into report SECTIONS. Use ONLY metric+dimension pairs from this MENU (nothing else exists):
${capabilityMenu()}
Comparison per section: "none" | "prior" (vs previous period) | "yoy" (same period last year).
Optional per-section filters: "party" (a customer name) or "ledger" (an expense head). Optional "period" (free text, e.g. "last 3 months", "FY 2024-25") if that section needs a different window.
Return JSON ONLY:
{"sections":[{"metric":"<menu metric>","dimension":"<menu dimension>","comparison":"none|prior|yoy","party":"<optional>","ledger":"<optional>","period":"<optional>"}],"unsupported":["<short phrase for any requested cut NOT in the menu>"]}
If the user just says "MIS"/"monthly MIS" with no specifics, return {"sections":[],"unsupported":[]}.
Request: ${JSON.stringify(prompt)}`;

  for (const model of ["deepseek-r1", "nova-2-lite"]) {
    try {
      const ctrl = new AbortController();
      const t = window.setTimeout(() => ctrl.abort(), 25000);
      const res = await fetch("/api/riko/chat/bedrock-chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model, message: ask, context: {}, maxTokens: 1500 }),
        signal: ctrl.signal,
      });
      window.clearTimeout(t);
      const j = (await res.json()) as { response?: string };
      const raw = String(j.response ?? "").match(/\{[\s\S]*\}/)?.[0];
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { sections?: RawSection[]; unsupported?: string[] };
      return { sections: parsed.sections ?? [], unsupported: parsed.unsupported ?? [] };
    } catch {
      /* try the fallback model */
    }
  }
  return { sections: [], unsupported: [] };
}

/** Parse a launch prompt into a MisSpec + the cuts we can't back. */
export async function decomposeMisRequest(
  prompt: string,
  fallbackPeriod: ReportPeriodRange,
): Promise<{ spec: MisSpec; unsupported: UnsupportedCut[] }> {
  const period = parseReportPeriod(prompt) ?? fallbackPeriod;
  const { sections: raw, unsupported: rawUnsupported } = await callDecomposer(prompt);

  const sections: Section[] = [];
  const unsupported: UnsupportedCut[] = [];

  for (const r of raw) {
    const metric = r.metric as Metric;
    const dimension = (r.dimension ?? "total") as Dimension;
    if (!CAPABILITIES[metric]) {
      unsupported.push({ request: `${r.metric ?? "?"} ${dimension}`, reason: `no data source for ${String(r.metric)}` });
      continue;
    }
    if (!supportsDimension(metric, dimension)) {
      unsupported.push({
        request: `${metric} ${dimension}`,
        reason: `${metric.replace(/_/g, " ")} can't be broken down ${dimension.replace(/_/g, " ")}`,
        alternative: `try ${metric.replace(/_/g, " ")} as a total or by month`,
      });
      continue;
    }
    const filter: Filter | undefined = r.party || r.ledger ? { party: r.party, ledger: r.ledger } : undefined;
    const secPeriod = r.period ? parseReportPeriod(r.period) ?? undefined : undefined;
    const comparison = (["none", "prior", "yoy"].includes(String(r.comparison)) ? r.comparison : "none") as Comparison;
    sections.push({
      id: `s${sections.length}`,
      title: titleFor(metric, dimension, filter),
      metric,
      dimension,
      comparison,
      filter,
      period: secPeriod,
    });
  }

  // model-stated unsupported cuts (things it couldn't map to the menu)
  for (const u of rawUnsupported) {
    if (u && typeof u === "string") unsupported.push({ request: u, reason: "no data source for this cut" });
  }

  // no tailoring parsed → the default preset
  if (!sections.length) return { spec: { period, sections: defaultMisSections() }, unsupported };
  return { spec: { period, sections }, unsupported };
}
