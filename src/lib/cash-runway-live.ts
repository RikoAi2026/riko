"use client";

/* ═══════════════════════════════════════════════════════════════
   cash-runway-live — REAL data for the Cash Runway Scenarios skill.

   Base position is computed EXACTLY like the chat "What's my cash
   runway?" answer so the workpaper and the chat agree:
     cash      = get_cash_bank_breakdown.total_cash_bank
     burn      = avg of the last 6 months' net from
                 get_comprehensive_cash_flow (inflows − outflows)
     runway    = cash ÷ |burn|  (null when not burning)

   Scenario levers are deterministic adjustments to the monthly net:
     - Marketing −20% / −50%  → computed from real recent marketing spend
     - Add 2 hires (full CTC) → assumption (stated CTC), labelled
     - Raise prices +5%       → real recent revenue × 5% (assumes volume holds)
     - Combined (mktg −20% + price +5%)
   Each is flagged computed vs assumption. Nothing is invented; the
   memo + workbook download carry the same numbers shown in the app.

   Downloads are real files via the HTML-blob technique used by
   mis-live (.xls opens in Excel, .doc in Word) — no extra dependency.
   ═══════════════════════════════════════════════════════════════ */

import { rpc, num, iso, resolveLiveCompany } from "./founder-briefing-live";
import { blockIfLocked } from "./subscription-lock";
import { formatINR } from "./data";
import { clientSafe } from "./feature-flags";

/** Full monthly cost of one hire (employer CTC incl. PF + statutory
 *  load), stated as an assumption — there's no headcount/payroll plan
 *  in the books to derive it from. Used as the default when the run's
 *  intake doesn't override it. */
const CTC_PER_HIRE_MONTHLY = 125000;

/** The assumption levers the intake wizard lets the founder choose. They
 *  flow from the confirm step into computeCashRunwayLive so the run's
 *  scenarios reflect what THIS founder asked to model, not fixed numbers. */
export interface RunwayLevers {
  hires: number; // new hires to model (0 = skip the hiring scenario)
  ctcPerHire: number; // full monthly CTC per hire
  priceIncreasePct: number; // price increase % to test (0 = skip)
}
const DEFAULT_LEVERS: RunwayLevers = { hires: 2, ctcPerHire: CTC_PER_HIRE_MONTHLY, priceIncreasePct: 5 };

export interface RunwayScenario {
  name: string;
  lever: string;
  monthlyNetAfter: number;
  runwayAfterMonths: number | null; // null = not burning at this net
  deltaVsBaseMonths: number | null;
  basis: "computed" | "assumption";
}

export interface CashRunwayLive {
  companyId: number;
  companyName: string;
  generatedAt: string;
  windowFrom: string;
  windowTo: string;
  monthsOfData: number;
  baseCash: number;
  baseMonthlyNet: number; // negative = burning
  baseRunwayMonths: number | null;
  monthlyMarketing: number;
  monthlyRevenue: number;
  levers: RunwayLevers; // the assumptions this run modelled (from intake)
  scenarios: RunwayScenario[];
  recommendation: string;
}

const MONTHS3 = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** A cash-flow period label ("2025-04", "Apr 2025", "Apr'25") → "YYYY-MM". */
function periodToYM(p: string): string | null {
  const s = String(p);
  const m = s.match(/(\d{4})[-/](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}`;
  const m2 = s.match(/([A-Za-z]{3,})\.?\s*'?(\d{2,4})/);
  if (m2) {
    const mi = MONTHS3.indexOf(m2[1].slice(0, 3).toLowerCase());
    if (mi >= 0) {
      let y = Number(m2[2]);
      if (y < 100) y += 2000;
      return `${y}-${String(mi + 1).padStart(2, "0")}`;
    }
  }
  return null;
}
const ymKey = (ym: string): number => {
  const [y, mo] = ym.split("-").map(Number);
  return y * 12 + mo;
};

const runwayOf = (cash: number, monthlyNet: number): number | null =>
  monthlyNet < 0 && cash > 0 ? cash / Math.abs(monthlyNet) : null;

const MARKETING_RE = /\b(market|advertis|cac|facebook|google|ad ?spend|promo|campaign|influencer|agency)\b/i;

export async function computeCashRunwayLive(leverOverrides?: Partial<RunwayLevers>): Promise<CashRunwayLive | null> {
  // Effective levers = the founder's intake choices over the defaults.
  const levers: RunwayLevers = {
    hires: leverOverrides?.hires ?? DEFAULT_LEVERS.hires,
    ctcPerHire: leverOverrides?.ctcPerHire ?? DEFAULT_LEVERS.ctcPerHire,
    priceIncreasePct: leverOverrides?.priceIncreasePct ?? DEFAULT_LEVERS.priceIncreasePct,
  };
  const company = await resolveLiveCompany();
  if (!company) return null;

  const wideTo = iso(new Date());
  const [cashRows, flowRows] = await Promise.all([
    rpc<Record<string, unknown>>("get_cash_bank_breakdown", { p_company_id: company.id }).catch(() => []),
    rpc<Record<string, unknown>>("get_comprehensive_cash_flow", { p_company_id: company.id }).catch(() => []),
  ]);

  const baseCash = num((cashRows[0] as Record<string, unknown> | undefined)?.total_cash_bank);

  // Monthly net, last 6 active months — the same window the chat uses.
  const months = (flowRows as Record<string, unknown>[])
    .map((r) => ({
      ym: periodToYM(String(r.period ?? r.period_start ?? "")),
      net: num(r.total_inflows) - num(r.total_outflows),
      active: num(r.total_inflows) !== 0 || num(r.total_outflows) !== 0,
    }))
    .filter((r) => r.ym && r.active)
    .sort((a, b) => ymKey(a.ym!) - ymKey(b.ym!));
  const recent = months.slice(-6);
  const monthsOfData = recent.length || 1;
  const baseMonthlyNet = recent.length ? recent.reduce((s, r) => s + r.net, 0) / recent.length : 0;
  const windowFrom = recent.length ? `${recent[0].ym}-01` : wideTo;
  const windowTo = wideTo;

  // Recent marketing + revenue over the same window (empty future months
  // contribute 0, so totals ÷ monthsOfData = recent monthly averages).
  const [expRows, pnlRows] = await Promise.all([
    rpc<Record<string, unknown>>("get_expense_breakdown_by_ledger", {
      p_company_id: company.id, start_date: windowFrom, end_date: windowTo,
    }).catch(() => []),
    rpc<Record<string, unknown>>("get_profit_and_loss_statement", {
      p_company_id: company.id, start_date: windowFrom, end_date: windowTo,
    }).catch(() => []),
  ]);

  const expRow = (expRows[0] as Record<string, unknown> | undefined) ?? {};
  let breakdown: Record<string, unknown>[] = [];
  try {
    const b = expRow.breakdown;
    breakdown = Array.isArray(b) ? (b as Record<string, unknown>[]) : typeof b === "string" ? JSON.parse(b) : [];
  } catch { breakdown = []; }
  const marketingTotal = breakdown
    .filter((l) => MARKETING_RE.test(String(l.ledger_name ?? "")))
    .reduce((s, l) => s + num(l.total_amount), 0);
  const monthlyMarketing = marketingTotal / monthsOfData;
  const monthlyRevenue = num((pnlRows[0] as Record<string, unknown> | undefined)?.total_revenue) / monthsOfData;

  const baseRunwayMonths = runwayOf(baseCash, baseMonthlyNet);
  const scen = (name: string, lever: string, netAfter: number, basis: RunwayScenario["basis"]): RunwayScenario => {
    const runwayAfter = runwayOf(baseCash, netAfter);
    return {
      name,
      lever,
      monthlyNetAfter: netAfter,
      runwayAfterMonths: runwayAfter,
      deltaVsBaseMonths:
        runwayAfter != null && baseRunwayMonths != null ? runwayAfter - baseRunwayMonths : null,
      basis,
    };
  };

  // Marketing cuts are computed from real recent spend (kept fixed at
  // −20% / −50%). Hiring + price scenarios use the founder's intake levers.
  const priceFrac = levers.priceIncreasePct / 100;
  const priceDelta = monthlyRevenue * priceFrac;
  const hireDelta = levers.hires * levers.ctcPerHire;
  const scenarios: RunwayScenario[] = [
    scen("Current run-rate", "No change — recent actuals", baseMonthlyNet, "computed"),
    scen("Marketing −20%", `Cut ${formatINR(monthlyMarketing * 0.2)}/mo of marketing`, baseMonthlyNet + monthlyMarketing * 0.2, "computed"),
    scen("Marketing −50%", `Cut ${formatINR(monthlyMarketing * 0.5)}/mo of marketing`, baseMonthlyNet + monthlyMarketing * 0.5, "computed"),
  ];
  if (levers.hires > 0) {
    scenarios.push(
      scen(
        `Add ${levers.hires} hire${levers.hires === 1 ? "" : "s"}`,
        `−${formatINR(hireDelta)}/mo · ${formatINR(levers.ctcPerHire)}/hire full CTC`,
        baseMonthlyNet - hireDelta,
        "assumption",
      ),
    );
  }
  if (levers.priceIncreasePct > 0) {
    scenarios.push(
      scen(
        `Raise prices +${levers.priceIncreasePct}%`,
        `+${formatINR(priceDelta)}/mo if volume holds`,
        baseMonthlyNet + priceDelta,
        "assumption",
      ),
      scen(
        `Marketing −20% + prices +${levers.priceIncreasePct}%`,
        "Combined lever",
        baseMonthlyNet + monthlyMarketing * 0.2 + priceDelta,
        "assumption",
      ),
    );
  }

  // Recommendation — adapts to burning vs cash-positive.
  let recommendation: string;
  if (baseRunwayMonths == null) {
    recommendation = `At the recent run-rate you're cash-positive (net ${formatINR(baseMonthlyNet)}/mo), so runway isn't the binding constraint — the levers below show how much faster you'd build buffer rather than how long you last.`;
  } else {
    const best = scenarios
      .filter((s) => s.runwayAfterMonths != null && s.basis === "computed")
      .sort((a, b) => (b.runwayAfterMonths ?? 0) - (a.runwayAfterMonths ?? 0))[0];
    recommendation = best && best.name !== "Current run-rate"
      ? `Runway is ~${baseRunwayMonths.toFixed(1)} months at the current burn. The highest-impact lever you fully control is "${best.name}", which extends it to ~${best.runwayAfterMonths!.toFixed(1)} months. Pair it with a price review before adding headcount.`
      : `Runway is ~${baseRunwayMonths.toFixed(1)} months at the current burn — protect cash before any new spend.`;
  }

  return {
    companyId: company.id,
    companyName: company.name,
    generatedAt: iso(new Date()),
    windowFrom,
    windowTo,
    monthsOfData,
    baseCash,
    baseMonthlyNet,
    baseRunwayMonths,
    monthlyMarketing,
    monthlyRevenue,
    levers,
    scenarios,
    recommendation,
  };
}

/* ---------- per-job registry (job id → live runway) ---------- */
const REGISTRY = new Map<string, CashRunwayLive>();
export function registerLiveRunway(jobId: string, d: CashRunwayLive): void {
  REGISTRY.set(jobId, d);
}
export function getLiveRunway(jobId: string): CashRunwayLive | undefined {
  return REGISTRY.get(jobId);
}

/* ---------- job-card helpers ---------- */
const runwayStr = (m: number | null): string => (m == null ? "cash-positive" : `${m.toFixed(1)} months`);

export function liveRunwayKeyResults(d: CashRunwayLive): { label: string; value: string }[] {
  return [
    { label: "Cash on hand", value: formatINR(d.baseCash) },
    { label: "Net cash / month (recent)", value: formatINR(d.baseMonthlyNet) },
    { label: "Runway at current burn", value: runwayStr(d.baseRunwayMonths) },
  ];
}

export function liveRunwayAssumptions(d: CashRunwayLive): string[] {
  const out = [
    `Runway = cash on hand ÷ the average net cash over the last ${d.monthsOfData} months on the books — directional, not a forecast. One large settlement moves it by a week-plus.`,
  ];
  if (d.levers.hires > 0) {
    out.push(
      `You asked me to model ${d.levers.hires} new hire${d.levers.hires === 1 ? "" : "s"}, costed at ${formatINR(d.levers.ctcPerHire)}/month full CTC (employer PF + statutory load) each from the joining month — an assumption, not a payroll plan.`,
    );
  }
  if (d.levers.priceIncreasePct > 0) {
    out.push(
      `The +${d.levers.priceIncreasePct}% price scenario you chose assumes volume holds (no elasticity loss) and is flagged as an assumption; the marketing-cut scenarios use your real recent marketing spend (${formatINR(d.monthlyMarketing)}/mo).`,
    );
  } else {
    out.push(`The marketing-cut scenarios use your real recent marketing spend (${formatINR(d.monthlyMarketing)}/mo).`);
  }
  out.push(`Scenarios are independent unless combined; the combined case is labelled separately. Read-only on Tally — nothing posts.`);
  return out;
}

export function liveRunwaySummary(d: CashRunwayLive): string {
  const base = d.baseRunwayMonths == null
    ? `cash-positive at the recent run-rate (net ${formatINR(d.baseMonthlyNet)}/month)`
    : `about ${d.baseRunwayMonths.toFixed(1)} months of runway on ${formatINR(d.baseCash)} cash at the recent burn`;
  const lv = [
    "marketing cuts",
    d.levers.hires > 0 ? `+${d.levers.hires} hire${d.levers.hires === 1 ? "" : "s"}` : null,
    d.levers.priceIncreasePct > 0 ? `+${d.levers.priceIncreasePct}% price` : null,
  ].filter(Boolean).join(", ");
  return `Cash Runway Scenarios for ${d.companyName}: ${base}. ${d.scenarios.length - 1} what-if levers modelled (${lv}), read live from the AWS copy of the Tally books at ${d.generatedAt}.`;
}

/* ---------- real downloads (.xls / .doc via HTML blob) ---------- */
const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const F = (v: number) => formatINR(v);
const FS = (v: number) => formatINR(v, { showSign: true });

function scenarioRowsHtml(d: CashRunwayLive): string {
  return d.scenarios
    .map(
      (s) =>
        `<tr><td>${esc(s.name)}</td><td>${esc(s.lever)}</td><td style="text-align:right">${FS(s.monthlyNetAfter)}</td><td style="text-align:right">${runwayStr(s.runwayAfterMonths)}</td><td style="text-align:right">${s.deltaVsBaseMonths == null ? "—" : `${s.deltaVsBaseMonths >= 0 ? "+" : ""}${s.deltaVsBaseMonths.toFixed(1)} mo`}</td><td>${s.basis}</td></tr>`,
    )
    .join("\n");
}

function buildRunwayWorkbookHtml(d: CashRunwayLive): string {
  return `<html><head><meta charset="utf-8"></head><body style="font-family:Calibri,Arial,sans-serif">
<h1 style="font-size:15pt">Cash Runway Scenarios — ${esc(d.companyName)}</h1>
<p style="color:#666;font-size:9pt">Prepared by Riko at ${esc(d.generatedAt)} · live read-only AWS copy of the Tally books · window ${esc(d.windowFrom)} to ${esc(d.windowTo)} (${d.monthsOfData} active months) · reviewer required.</p>
<h2 style="font-size:13pt">Base position</h2>
<table border="1" cellpadding="5" style="border-collapse:collapse;font-size:10pt">
<tr><th style="background:#f0f0f0;text-align:left">Item</th><th style="background:#f0f0f0;text-align:right">Value</th></tr>
<tr><td>Cash &amp; bank on hand</td><td style="text-align:right">${F(d.baseCash)}</td></tr>
<tr><td>Avg net cash / month (last ${d.monthsOfData} mo)</td><td style="text-align:right">${FS(d.baseMonthlyNet)}</td></tr>
<tr><td>Runway at current burn</td><td style="text-align:right">${runwayStr(d.baseRunwayMonths)}</td></tr>
<tr><td>Recent marketing / month</td><td style="text-align:right">${F(d.monthlyMarketing)}</td></tr>
<tr><td>Recent revenue / month</td><td style="text-align:right">${F(d.monthlyRevenue)}</td></tr>
</table>
<h2 style="font-size:13pt">Scenarios</h2>
<table border="1" cellpadding="5" style="border-collapse:collapse;font-size:10pt">
<tr><th style="background:#f0f0f0;text-align:left">Scenario</th><th style="background:#f0f0f0;text-align:left">Lever</th><th style="background:#f0f0f0;text-align:right">New net / mo</th><th style="background:#f0f0f0;text-align:right">Runway</th><th style="background:#f0f0f0;text-align:right">Δ vs base</th><th style="background:#f0f0f0;text-align:left">Basis</th></tr>
${scenarioRowsHtml(d)}
</table>
<h2 style="font-size:13pt">Recommendation</h2>
<p style="font-size:10.5pt">${esc(d.recommendation)}</p>
<h2 style="font-size:13pt">Here's what I assumed</h2>
<ul style="font-size:9.5pt">${liveRunwayAssumptions(d).map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
${clientSafe(
  `<p style="color:#666;font-size:8.5pt;margin-top:18px;border-top:1px solid #ccc;padding-top:8px">Figures from API Gateway → Lambda rpc-api → RDS (get_cash_bank_breakdown, get_comprehensive_cash_flow, get_expense_breakdown_by_ledger, get_profit_and_loss_statement).</p>`,
  `<p style="color:#666;font-size:8.5pt;margin-top:18px;border-top:1px solid #ccc;padding-top:8px">Figures read live from your Tally books (read-only).</p>`,
)}
</body></html>`;
}

function buildRunwayMemoHtml(d: CashRunwayLive): string {
  return `<html><head><meta charset="utf-8"><style>
  body { font-family: Georgia, 'Times New Roman', serif; color:#222; line-height:1.5; }
  h1 { font-size:17pt; } h2 { font-size:12.5pt; margin-top:18px; }
  .sub { color:#555; font-size:9.5pt; } table { border-collapse:collapse; width:100%; font-size:10pt; margin:8px 0; }
  th,td { border:1px solid #bbb; padding:5px 8px; } th { background:#f0f0f0; text-align:left; }
  .assume { background:#f2f6fc; border:1px solid #c9d8ef; padding:10px 12px; font-size:9.5pt; }
</style></head><body>
<h1>Founder's Recommendation — Cash Runway</h1>
<div class="sub">${esc(d.companyName)} · prepared by Riko at ${esc(d.generatedAt)} from the live read-only AWS copy of the Tally books · window ${esc(d.windowFrom)} to ${esc(d.windowTo)}</div>
<h2>Where you stand</h2>
<p>On ${F(d.baseCash)} of cash and an average net cash movement of ${FS(d.baseMonthlyNet)} per month over the last ${d.monthsOfData} months, ${d.baseRunwayMonths == null ? "you are cash-positive at the recent run-rate, so runway is not today's binding constraint." : `your runway is about <b>${d.baseRunwayMonths.toFixed(1)} months</b> if nothing changes.`}</p>
<h2>What each lever does</h2>
<table><tr><th>Scenario</th><th>Lever</th><th style="text-align:right">New net / mo</th><th style="text-align:right">Runway</th><th>Basis</th></tr>
${d.scenarios.map((s) => `<tr><td>${esc(s.name)}</td><td>${esc(s.lever)}</td><td style="text-align:right">${FS(s.monthlyNetAfter)}</td><td style="text-align:right">${runwayStr(s.runwayAfterMonths)}</td><td>${s.basis}</td></tr>`).join("\n")}</table>
<h2>Recommendation</h2>
<p>${esc(d.recommendation)}</p>
<h2>Here's what I assumed</h2>
<div class="assume"><ul>${liveRunwayAssumptions(d).map((a) => `<li>${esc(a)}</li>`).join("")}</ul></div>
</body></html>`;
}

function downloadHtmlBlob(html: string, filename: string, mime: string): string {
  if (blockIfLocked()) return "";
  const blob = new Blob(["﻿", html], { type: mime });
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

const fnamePart = (s: string) => s.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "");

export function downloadRunwayWorkbook(d: CashRunwayLive): string {
  return downloadHtmlBlob(
    buildRunwayWorkbookHtml(d),
    `${fnamePart(d.companyName)}-Cash-Runway-Scenarios.xls`,
    "application/vnd.ms-excel",
  );
}

export function downloadRunwayMemo(d: CashRunwayLive): string {
  return downloadHtmlBlob(
    buildRunwayMemoHtml(d),
    `${fnamePart(d.companyName)}-Cash-Runway-Recommendation.doc`,
    "application/msword",
  );
}
