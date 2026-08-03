"use client";

/* ═══════════════════════════════════════════════════════════════
   mis-engine — runs a MisSpec into a LiveMisReport.

   Generic: it reads the capability map (mis-capability.ts), executes
   each section, and produces by_month/by_quarter for ANY metric by
   fan-out (call the metric's window fetch per sub-window, or read its
   snapshot per window-end). Unbacked cuts are refused honestly; empty
   results are labelled, never fabricated. No metric names are
   hardcoded here except the one true 2D special case (top customers
   per month = a party×month matrix).
   ═══════════════════════════════════════════════════════════════ */

import { iso } from "./founder-briefing-live";
import { blockIfLocked } from "./subscription-lock";
import { formatINR } from "./data";
import { slicePeriod, yoyRange, type ReportPeriodRange } from "./period-utils";
import { CAPABILITIES, supportsDimension, type MetricHandler } from "./mis-capability";
import type { LiveMisReport, MisSpec, Section, SectionResult, UnsupportedCut } from "./mis-spec";

type Rec = Record<string, unknown>;
const F = (v: number) => formatINR(v);

const REGISTRY = new Map<string, LiveMisReport>();
export function registerLiveMisReport(jobId: string, r: LiveMisReport): void {
  REGISTRY.set(jobId, r);
}
export function getLiveMisReport(jobId: string): LiveMisReport | undefined {
  return REGISTRY.get(jobId);
}

/** Same-length window immediately before this one (prior-period comparison). */
function priorRange(p: ReportPeriodRange): ReportPeriodRange {
  const days = Math.round((p.end.getTime() - p.start.getTime()) / 86_400_000) + 1;
  const end = new Date(p.start.getTime() - 86_400_000);
  const start = new Date(end.getTime() - (days - 1) * 86_400_000);
  return { label: `prev ${p.label}`, start, end, kind: p.kind };
}

/** Data-only trend sentence (no editorial — the LLM commentary interprets). */
function trendFlag(pts: { label: string; value: number }[]): string[] {
  if (pts.length < 2) return [];
  const last = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  const mom = prev.value !== 0 ? ((last.value - prev.value) / Math.abs(prev.value)) * 100 : 0;
  const best = pts.reduce((b, p) => (p.value > b.value ? p : b), pts[0]);
  return [`${last.label} ${F(last.value)} (${mom >= 0 ? "+" : ""}${mom.toFixed(0)}% vs ${prev.label}); best ${best.label} ${F(best.value)}.`];
}

/** Generic top-N-per-window for ANY ranking metric (top customers, top products,
   …). One ROW per window with the ranked #1–#N across — dense, read per-period
   (no sparse union matrix full of blanks). Uses the handler's own fetch + rank,
   so there's no metric-specific code path. */
async function rankingByTime(h: MetricHandler, section: Section, cid: number, win: ReportPeriodRange, by: "month" | "quarter"): Promise<SectionResult> {
  const windows = slicePeriod(win, by);
  const topN = 5;
  const perWindow = await Promise.all(
    windows.map(async (w) => {
      const rows = await h.fetchWindow(cid, w, section.filter).catch(() => [] as Rec[]);
      const ranked = (h.rank ? h.rank(rows) : []).filter((r) => r.value > 0).slice(0, topN);
      return { w, ranked };
    }),
  );
  const maxRank = Math.max(1, ...perWindow.map((p) => p.ranked.length));
  const columns = [by === "quarter" ? "Quarter" : "Month", ...Array.from({ length: maxRank }, (_, i) => `#${i + 1}`)];
  const rows = perWindow.map((pw) => [
    pw.w.label,
    ...Array.from({ length: maxRank }, (_, i) => {
      const c = pw.ranked[i];
      return c ? `${c.name} · ${F(c.value)}` : "—";
    }),
  ]);
  const any = perWindow.some((p) => p.ranked.length > 0);
  return {
    id: section.id, title: section.title, metric: section.metric, dimension: section.dimension,
    viz: "pivot", columns, rows, pivot: true,
    flags: any ? [`Top ${topN} ranked within each ${by}.`] : [],
    note: any ? undefined : `No data for ${section.title} in ${win.label}.`,
  };
}

async function buildSection(cid: number, section: Section, reportPeriod: ReportPeriodRange): Promise<{ result?: SectionResult; unsupported?: UnsupportedCut }> {
  const h = CAPABILITIES[section.metric];
  const win = section.period ?? reportPeriod;
  if (!h || !supportsDimension(section.metric, section.dimension)) {
    return {
      unsupported: {
        request: `${section.metric} ${section.dimension}`,
        reason: h
          ? `${section.metric.replace("_", " ")} can't be broken down ${section.dimension.replace("_", " ")} — no data source for that cut`
          : `no data source for ${section.metric.replace("_", " ")}`,
        alternative: h ? `try ${section.metric.replace("_", " ")} as a total or by month` : undefined,
      },
    };
  }
  const viz = section.viz ?? h.defaultViz;
  try {
    // by_month / by_quarter — generic time fan-out (special-cased for top customers).
    if (section.dimension === "by_month" || section.dimension === "by_quarter") {
      const by = section.dimension === "by_quarter" ? "quarter" : "month";
      if (h.rank) return { result: await rankingByTime(h, section, cid, win, by) };
      const windows = slicePeriod(win, by);

      // Prefer a dedicated one-call monthly RPC when the handler has one (known-good,
      // and it sidesteps per-window failures); else fan out fetchWindow per window.
      // A FAILED window renders as "—", never a fabricated ₹0 (which a swallowed
      // error used to produce, then the commentary cried "zero revenue!").
      let cells: { w: ReportPeriodRange; v: number | null; failed: boolean }[];
      const series =
        by === "month" && h.monthlyRpc && !section.filter
          ? await h.monthlyRpc(cid, win, section.filter).catch(() => null)
          : undefined;
      if (series !== undefined) {
        cells = series
          ? windows.map((w) => ({ w, v: series.get(iso(w.start).slice(0, 7)) ?? 0, failed: false }))
          : windows.map((w) => ({ w, v: null, failed: true }));
      } else {
        cells = await Promise.all(
          windows.map(async (w) => {
            try {
              return { w, v: h.scalar(await h.fetchWindow(cid, w, section.filter)), failed: false };
            } catch {
              return { w, v: null as number | null, failed: true };
            }
          }),
        );
      }
      const okPts = cells.filter((c) => !c.failed).map((c) => ({ label: c.w.label, value: c.v ?? 0 }));
      return {
        result: {
          id: section.id, title: section.title, metric: section.metric, dimension: section.dimension,
          viz: viz === "kpi" ? "line" : viz,
          columns: [section.title, ...cells.map((c) => c.w.label)],
          rows: [[section.title, ...cells.map((c) => (c.failed ? "—" : F(c.v ?? 0)))]],
          pivot: true,
          flags: trendFlag(okPts),
          asOfLabel: h.kind === "snapshot" ? `month-end balances` : undefined,
          note: cells.some((c) => c.failed) ? `Some ${by === "quarter" ? "quarters" : "months"} couldn't be fetched (shown as —).` : undefined,
        },
      };
    }

    // total / entity dims
    const rows = await h.fetchWindow(cid, win, section.filter);
    const d = h.digestTotal(rows, win, section.dimension);
    const empty = !d.rows.length && !(d.kpis?.length);
    const result: SectionResult = {
      id: section.id, title: section.title, metric: section.metric, dimension: section.dimension, viz,
      kpis: d.kpis, columns: d.columns, rows: d.rows, flags: d.flags,
      asOfLabel: h.kind === "snapshot" ? win.label : undefined,
      note: empty ? `No data for ${section.title} in ${win.label}.` : undefined,
    };
    // comparison columns/flags for scalar totals
    if (section.comparison && section.comparison !== "none" && h.comparison && section.dimension === "total") {
      const cmpWin = section.comparison === "yoy" ? yoyRange(win) : priorRange(win);
      const cur = h.scalar(rows);
      const prev = h.scalar(await h.fetchWindow(cid, cmpWin, section.filter).catch(() => []));
      if (prev !== 0) {
        const delta = ((cur - prev) / Math.abs(prev)) * 100;
        result.flags = [
          ...result.flags,
          `${section.comparison === "yoy" ? "YoY" : "vs prior"}: ${F(cur)} vs ${F(prev)} (${delta >= 0 ? "+" : ""}${delta.toFixed(0)}%).`,
        ];
      }
    }
    return { result };
  } catch (e) {
    return {
      result: {
        id: section.id, title: section.title, metric: section.metric, dimension: section.dimension, viz,
        columns: [], rows: [], flags: [], error: e instanceof Error ? e.message : "section failed",
      },
    };
  }
}

/* ---------- spec-aware exec commentary (Phase 5) ---------- */

/** ₹-amount and %-value tokens, normalized for matching. */
function figTokens(s: string): string[] {
  return [...s.matchAll(/₹\s?[\d,]+(?:\.\d+)?\s?(?:L|Cr|K)?|\b\d+(?:\.\d+)?\s?%/gi)].map((m) =>
    m[0].replace(/\s+/g, "").toLowerCase(),
  );
}

/** Every figure the report actually computed — the commentary may restate only
 *  these (provenance pool built from the section facts the user can see). */
function reportFigurePool(r: LiveMisReport): Set<string> {
  const pool = new Set<string>();
  const add = (s: string) => figTokens(s).forEach((t) => pool.add(t));
  for (const sec of r.sections) {
    for (const k of sec.kpis ?? []) add(k.value);
    sec.flags.forEach(add);
    for (const row of sec.rows) for (const cell of row) add(String(cell));
  }
  return pool;
}

const stripMd = (s: string): string =>
  s
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/(?<!\*)\*(?!\*)([^*\n]+)\*(?!\*)/g, "$1")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** Drop sentences whose ₹/% figures aren't in the pool — the model may phrase,
 *  never invent. Mirrors the chat-synthesis repair. */
function provenanceRepair(text: string, pool: Set<string>): string {
  return text
    .split(/\n+/)
    .map((line) =>
      line
        .split(/(?<=[.!?])\s+/)
        .map((x) => x.trim())
        .filter((x) => x.length > 0 && figTokens(x).every((t) => pool.has(t)))
        .join(" "),
    )
    .filter((l) => l.length > 0)
    .join("\n\n")
    .trim();
}

async function fetchMisCommentary(r: LiveMisReport): Promise<LiveMisReport["commentary"]> {
  const facts = r.sections
    .map((s) => {
      const kpis = (s.kpis ?? []).map((k) => `${k.label}: ${k.value}`).join("; ");
      const flags = s.flags.join(" ");
      return `- ${s.title}${kpis ? ` — ${kpis}` : ""}${flags ? ` [${flags}]` : ""}`;
    })
    .filter(Boolean);
  if (!facts.length) return null;

  const prompt = `You are Riko, a sharp AI accountant for an Indian SMB (${r.companyName}). Write a SHORT executive commentary for this MIS (${r.spec.period.label}) in plain prose, three labelled lines:
The headline: what the period's numbers say.
What to watch: the single risk or shift across these sections.
The move: one concrete next action.
RULES: use ONLY the figures below; NEVER invent, estimate, add or back-calculate a number; ₹ exactly as written (L/Cr); no markdown, no tables; under 180 words.
SECTIONS (computed & verified):
${facts.join("\n")}`;

  // The endpoint sometimes returns a rate-limit / error NOTICE as a 200 response —
  // never show that as commentary; skip it and try the fallback model.
  const ERROR_RE = /rate.?limit|try again|switch to nova|temporarily unavailable|too many requests|model is (?:busy|unavailable|overloaded)|please retry|service unavailable|overloaded|i (?:can'?t|cannot)\b/i;
  for (const model of ["deepseek-r1", "nova-2-lite"]) {
    try {
      const started = Date.now();
      const res = await fetch("/api/riko/chat/bedrock-chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model, message: prompt, context: {}, maxTokens: 2000 }),
      });
      const j = (await res.json()) as { response?: string; error?: unknown };
      const raw = String(j.response ?? "").trim();
      if (!res.ok || j.error || !raw || ERROR_RE.test(raw)) continue; // error/notice → next model
      const text = provenanceRepair(stripMd(raw), reportFigurePool(r));
      if (!text) continue; // nothing survived the guard → try the fallback
      return { text, model, ms: Date.now() - started };
    } catch {
      /* try fallback model */
    }
  }
  return null;
}

/** Execute a MisSpec into a LiveMisReport (sections in parallel). */
export async function runMisSpec(spec: MisSpec, company: { id: number; name: string }): Promise<LiveMisReport> {
  const built = await Promise.all(spec.sections.map((s) => buildSection(company.id, s, spec.period)));
  const sections: SectionResult[] = [];
  const unsupported: UnsupportedCut[] = [];
  for (const b of built) {
    if (b.result) sections.push(b.result);
    if (b.unsupported) unsupported.push(b.unsupported);
  }
  const report: LiveMisReport = {
    companyId: company.id,
    companyName: company.name,
    generatedAt: new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
    spec,
    sections,
    unsupported,
    commentary: null,
    errors: [],
  };
  report.commentary = await fetchMisCommentary(report).catch(() => null);
  return report;
}

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const safeName = (s: string): string =>
  s.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "") || "report";

const rowHtml = (cells: (string | number)[]): string =>
  `<tr>${cells.map((c, i) => `<td${i > 0 ? ' class="n"' : ""}>${esc(String(c))}</td>`).join("")}</tr>`;

const headHtml = (cells: string[]): string =>
  `<tr>${cells.map((c, i) => `<th${i > 0 ? ' class="n"' : ""}>${esc(c)}</th>`).join("")}</tr>`;

function sectionTableHtml(s: SectionResult): string {
  const kpis = s.kpis?.length
    ? `<table>${headHtml(["Metric", "Value"])}${s.kpis.map((k) => rowHtml([k.label, k.value])).join("")}</table>`
    : "";
  const table = s.columns.length && s.rows.length
    ? `<table>${headHtml(s.columns)}${s.rows.map(rowHtml).join("")}</table>`
    : `<p class="muted">${esc(s.note ?? "No rows returned for this section.")}</p>`;
  const flags = s.flags.length
    ? `<ul>${s.flags.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>`
    : "";
  const error = s.error ? `<p class="warn">${esc(s.error)}</p>` : "";
  const asOf = s.asOfLabel ? `<p class="muted">Snapshot: ${esc(s.asOfLabel)}.</p>` : "";
  return `<h2>${esc(s.title)}</h2>${asOf}${error}${kpis}${table}${flags}`;
}

/** Job-card KPIs: the first few section KPIs flattened. */
export function liveMisReportKeyResults(r: LiveMisReport): { label: string; value: string }[] {
  return r.sections.flatMap((s) => s.kpis ?? []).slice(0, 4).map((k) => ({ label: k.label, value: k.value }));
}

/** One-line job summary. */
export function liveMisReportSummary(r: LiveMisReport): string {
  const n = r.sections.length;
  const unsup = r.unsupported.length ? ` · ${r.unsupported.length} cut${r.unsupported.length === 1 ? "" : "s"} not available` : "";
  return `${n} section${n === 1 ? "" : "s"} for ${r.spec.period.label}, live from the books at ${r.generatedAt}${unsup}.`;
}

export function liveMisReportAssumptions(r: LiveMisReport): string[] {
  return [
    `Report period: ${r.spec.period.label} (${iso(r.spec.period.start)} to ${iso(r.spec.period.end)}).`,
    "Every section is produced from the confirmed MIS spec; unsupported cuts are shown separately instead of estimated.",
    "Flow metrics are summed over the requested date range. Snapshot metrics are balances as-of the period end.",
    "Tables show the exact rows returned by the live RPC-backed executor; commentary can phrase the findings but cannot add numbers.",
  ];
}

export function buildMisWorkbookHtml(r: LiveMisReport): string {
  const indexRows = [
    ["SUMMARY", `Overview for ${r.spec.period.label}`],
    ...r.sections.map((s) => [s.title, `${s.metric.replace(/_/g, " ")} / ${s.dimension.replace(/_/g, " ")}`]),
    ["ASSUMPTIONS", "Data source and limitations"],
  ];
  const unsupported = r.unsupported.length
    ? `<h2>Unsupported requests</h2><table>${headHtml(["Request", "Reason", "Alternative"])}${r.unsupported.map((u) => rowHtml([u.request, u.reason, u.alternative ?? ""])).join("")}</table>`
    : "";

  return `<!doctype html><html><head><meta charset="utf-8" />
<style>body{font-family:Calibri,Arial,sans-serif;color:#111}h1{font-size:16pt}h2{font-size:13pt;margin-top:20px}table{border-collapse:collapse;margin:8px 0 18px;width:100%}th,td{border:1px solid #ccc;padding:6px;font-size:10pt}th{background:#eef7f0;text-align:left}.n{text-align:right}.muted{color:#666;font-size:9pt}.warn{color:#b45309}</style>
</head><body>
<h1>MIS Workbook - ${esc(r.companyName)} - ${esc(r.spec.period.label)}</h1>
<p class="muted">Generated ${esc(r.generatedAt)} from live read-only company data.</p>
<h2>INDEX</h2><table>${headHtml(["Sheet", "What it carries"])}${indexRows.map(rowHtml).join("")}</table>
<h2>SUMMARY</h2>
${r.commentary ? `<p>${esc(r.commentary.text)}</p>` : `<p class="muted">No whole-report commentary was generated for this run.</p>`}
${r.sections.map(sectionTableHtml).join("\n")}
${unsupported}
<h2>ASSUMPTIONS</h2><table>${liveMisReportAssumptions(r).map((a) => rowHtml([a])).join("")}</table>
</body></html>`;
}

export function buildMisReportHtml(r: LiveMisReport): string {
  const unsupported = r.unsupported.length
    ? `<h2>Unsupported requests</h2><ul>${r.unsupported.map((u) => `<li>${esc(u.request)} - ${esc(u.reason)}${u.alternative ? ` Alternative: ${esc(u.alternative)}.` : ""}</li>`).join("")}</ul>`
    : "";
  return `<!doctype html><html><head><meta charset="utf-8" />
<style>body{font-family:Georgia,serif;color:#111;line-height:1.55}h1{font-family:Arial,sans-serif;font-size:22px}h2{font-family:Arial,sans-serif;font-size:13px;text-transform:uppercase;margin-top:20px}table{border-collapse:collapse;width:100%;margin:8px 0 16px}th,td{border:1px solid #ccc;padding:6px;font-size:12px}th{background:#f3f4f6;text-align:left}.n{text-align:right}.muted{color:#666;font-size:11px}.warn{color:#b45309}</style>
</head><body>
<p class="muted">Prepared by Riko - live from company books, read-only</p>
<h1>MIS Report - ${esc(r.companyName)}</h1>
<p><b>Period:</b> ${esc(r.spec.period.label)}. <b>Generated:</b> ${esc(r.generatedAt)}.</p>
${r.commentary ? `<h2>Executive commentary</h2><p>${esc(r.commentary.text).replace(/\n+/g, "</p><p>")}</p>` : `<p class="muted">No whole-report commentary was generated for this run.</p>`}
${r.sections.map(sectionTableHtml).join("\n")}
${unsupported}
<h2>Assumptions</h2><ul>${liveMisReportAssumptions(r).map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
</body></html>`;
}

function downloadBlob(html: string, filename: string, mime: string): string {
  if (blockIfLocked()) return "";
  const blob = new Blob(["\ufeff", html], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  return filename;
}

export function downloadMisWorkbook(r: LiveMisReport): string {
  return downloadBlob(
    buildMisWorkbookHtml(r),
    `${safeName(r.companyName)}-MIS-Workbook-${safeName(r.spec.period.label)}.xls`,
    "application/vnd.ms-excel",
  );
}

export function downloadMisReport(r: LiveMisReport): string {
  return downloadBlob(
    buildMisReportHtml(r),
    `${safeName(r.companyName)}-MIS-Report-${safeName(r.spec.period.label)}.doc`,
    "application/msword",
  );
}
