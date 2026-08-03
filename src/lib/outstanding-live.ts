"use client";

/* ═══════════════════════════════════════════════════════════════
   outstanding-live — the Outstanding (AR/AP) screen's REAL data.

   Structure-preserving live swap: the screen keeps its exact layout;
   every figure is either computed from live RDS data or rendered as
   "NA" where no function/data exists in the extract.

   Sources (through the /api/riko proxy):
   - get_receivables_from_ledger / get_payables_from_ledger —
     per-party outstanding + contact_number/email/gstin + grand total
   - get_billwise_receivables / get_billwise_payables (p_only_open,
     paginated _limit/_offset) — per-bill days_overdue → oldest-due
     days + open-bill counts per party + REAL aging buckets
   - get_party_average_payment_days — avg collection days (returns 0
     rows on this dataset → the column shows NA)
   - get_monthly_sales_data + get_revenue_by_date_range — trailing-12
     revenue for a real DSO (receivables ÷ daily revenue)

   NO source exists for: last payment date, payment terms, MSME flags,
   vendor categories, reminder history → those render NA / stay empty.
   Priority (P0/P1/P2/P3) is DERIVED deterministically from real bill age,
   aligned to the ageing buckets (>180d → P0, 90–180d → P1, 30–90d → P2,
   ≤30d → P3) — a rule, not a sample.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import {
  rpc,
  num,
  iso,
  addDays,
  parseMonthLabel,
  resolveLiveCompany,
} from "./founder-briefing-live";
import { useLiveMode, useLiveCompany, getLiveCompany } from "./live-data";
import { clientSafe } from "./feature-flags";
import type { LiveInsight, InsightAction, Advisory, RiskMatrix } from "./insights-types";
import {
  RECEIVABLES as MOCK_RECEIVABLES,
  PAYABLES as MOCK_PAYABLES,
  K,
  computePayableCashImpact,
  registerLivePartyContacts,
  registerLiveReminderState,
  type Receivable,
  type Payable,
  type PartyContact,
  type LiveStripProposal,
} from "./data";

/* ---------- row shapes from the functions ---------- */

interface LedgerPartyRow {
  party_name: string;
  outstanding_amount: number;
  contact_number?: string | null;
  email?: string | null;
  gstin?: string | null;
}
export interface BillRow {
  party_name: string;
  days_overdue: number;
  outstanding_amount: number;
  invoice_number?: string | null;
  bill_name?: string | null;
  due_date?: string | null;
  /** Full bill value + what's been adjusted against it (fn columns —
   *  status Unpaid/Part-paid derives from adjusted_amount > 0). */
  invoice_date?: string | null;
  bill_amount?: number | null;
  adjusted_amount?: number | null;
}

/** The oldest open bill backing a party's ageing — the audit record an
 *  insight cites (bill number, due date, age, open value). */
export interface BillEvidence {
  invoice: string;
  due: string;
  days: number;
  open: number;
}

/* Insight / advisory / risk-matrix shapes are shared with the Sales screen
 * (src/lib/insights-types.ts). CollectionInsight is the receivables-flavoured
 * alias, kept so this screen's existing imports keep working. */
export type CollectionInsight = LiveInsight;
export type { LiveInsight, InsightAction, Advisory, RiskMatrix };
interface AvgRow {
  party_name: string;
  avg_payment_days: number;
}
interface SmartFollowupRow {
  party_name: string;
  last_followup_sent: string | null;
  followup_count: number;
}
interface MonthlyRow {
  month_label: string;
  total_sales: number;
}
interface RevRow {
  total_revenue: number;
  record_count: number;
}

/* ---------- stats in the EXACT shapes the screen consts had ---------- */

export interface OutstandingStats {
  totalOutstanding: number;
  dso: number | null;
  aging: { label: string; pct: number; color: string }[];
  agingDetailed: { label: string; amount: string; pct: number; color: string; border: string }[];
  collectionInsights: CollectionInsight[];
  /** Data-quality / risk flags derived from the live rows. */
  advisories: Advisory[];
  riskMatrix: RiskMatrix;
  /** One-line methodology caption for the risk matrix. */
  riskMethod: string;
  /** Agent-strip proposals DERIVED from the live rows (empty in mock —
   *  the mock story keeps its hand-authored AGENT_PROPOSALS). */
  liveProposals: LiveStripProposal[];
  totalPayable: number;
  payableP0Count: number;
  /** null = MSME flags not in the extract → render NA. */
  payableMsmeCount: number | null;
  payableMsmeTotal: number | null;
  /** null = no payment-terms data → render NA. */
  payableAvgDpo: number | null;
  payableCashSlices: { thisWeek: Payable[]; next30: Payable[]; overdue: Payable[] };
  payableCashAll: ReturnType<typeof computePayableCashImpact>;
  payableCashThisWeek: ReturnType<typeof computePayableCashImpact>;
  payableCashNext30: ReturnType<typeof computePayableCashImpact>;
  payableBuckets: { label: string; det: string; amount: number; pct: number; color: string }[];
  /** false = no bill-wise payable trail in the extract → aging can't be
   *  computed; the screen shows "ledger balances only", not fabricated
   *  0-30d buckets. */
  payAgingAvailable: boolean;
  /** Payables equivalents of the receivables insight block. */
  payableInsights: CollectionInsight[];
  payableAdvisories: Advisory[];
  payableRiskMatrix: RiskMatrix;
  payableRiskMethod: string;
}

const fmtRow = (v: number) =>
  "₹" + v.toLocaleString("en-IN", { maximumFractionDigits: 0 });
const lakh = (v: number) => `${(v / 1e5).toFixed(2)}L`;

const AGING_DEFS = [
  { label: "0-30d", det: "0-30 days", lo: 0, hi: 30, color: "var(--green)" },
  { label: "30-90d", det: "30-90 days", lo: 30, hi: 90, color: "var(--blue)" },
  { label: "90-365d", det: "90-365 days", lo: 90, hi: 365, color: "var(--yellow)" },
  { label: "365+", det: "365+ days", lo: 365, hi: Infinity, color: "var(--red)" },
];

/** One stats computation for BOTH mock and live rows — the screen's
 *  hardcoded derived constants are replaced by this everywhere. */
export function computeOutstandingStats(
  recv: Receivable[],
  pay: Payable[],
  liveDso: number | null,
  isLive: boolean,
  evidence?: Record<string, BillEvidence>,
  payAgingAvailable: boolean = true,
  /** Receivables counterpart of payAgingAvailable. False when
   *  get_billwise_receivables_summary returned no rows for this company, so every
   *  receivable carries days=0 and any ageing split would be fabricated. */
  recvAgingAvailable: boolean = true,
): OutstandingStats {
  const totalOutstanding = recv.reduce((s, r) => s + r.amount, 0);

  const buckets = AGING_DEFS.map((b) => ({
    ...b,
    amount: recv
      .filter((r) => r.days > b.lo - 1 && r.days <= (b.hi === Infinity ? 1e9 : b.hi) && (b.lo === 0 ? r.days <= b.hi : r.days > b.lo))
      .reduce((s, r) => s + r.amount, 0),
  }));
  // simpler, correct bucketing (party's oldest open bill age × full amount)
  for (const b of buckets) b.amount = 0;
  for (const r of recv) {
    const b =
      r.days <= 30 ? buckets[0] : r.days <= 90 ? buckets[1] : r.days <= 365 ? buckets[2] : buckets[3];
    b.amount += r.amount;
  }
  const tot = Math.max(1, buckets.reduce((s, b) => s + b.amount, 0));
  // Gated for the same reason as agingDetailed below — without the bill-wise
  // trail this summary bar would read "0-30d 100%" for the entire balance.
  const aging = recvAgingAvailable
    ? buckets.map((b) => ({
        label: b.label,
        pct: Math.round((b.amount / tot) * 100),
        color: b.color,
      }))
    : [];
  // Same honesty rule the payables buckets already apply: receivables ageing
  // needs the bill-wise trail. Without it every row is days=0, so these buckets
  // would claim the entire balance is "0-30 days" (i.e. all fresh) when the real
  // answer is "ageing unknown" — render NA (empty) instead.
  const agingDetailed = recvAgingAvailable
    ? buckets.map((b) => ({
        label: b.det,
        amount: lakh(b.amount),
        pct: Math.round((b.amount / tot) * 100),
        color: b.color,
        border: b.color,
      }))
    : [];

  const byAmount = [...recv].sort((a, b) => b.amount - a.amount);
  const byAge = [...recv].sort((a, b) => b.days - a.days);
  const top = byAmount[0];
  const oldest = byAge[0];
  // P0 = 180d+ (see derivePriority); tier filters read days directly so the
  // counts agree whether rows are live (derived) or mock (hand-authored).
  const batchables = recv.filter((r) => r.days > 30 && r.days <= 180);

  /* Insights carry their own audit trail: the rule, the records, the
     arithmetic — plus the skill that acts on them. */
  const src = isLive
    ? clientSafe("get_receivables_from_ledger + get_billwise_receivables · RDS live", "read live from your Tally · read-only")
    : "simulated sample rows";
  const p0Count = recv.filter((r) => r.days > 180).length;
  const noTrail = recv.filter((r) => r.days === 0).length;
  const ev = (name: string) => evidence?.[name];

  const collectionInsights: CollectionInsight[] = [];
  if (top) {
    const e = ev(top.name);
    collectionInsights.push({
      num: 1,
      text: `Call ${top.name} — ${fmtRow(top.amount)} outstanding across ${top.bills || "NA"} open bills, the single largest collection`,
      source: src,
      detail: [
        `Rule: largest net ledger balance among ${recv.length} debtor ledgers (outstanding_amount = opening + debits − credits).`,
        top.bills
          ? `${top.bills} open bills on the bill-wise trail${e ? ` — oldest due ${e.due}, ${e.days} days overdue` : ""}.`
          : `No open bills under this exact ledger name — balance carries on-account.`,
        ...(byAmount[1]
          ? [
              `Next largest: ${byAmount[1].name} at ${fmtRow(byAmount[1].amount)} — ${fmtRow(top.amount - byAmount[1].amount)} behind.`,
            ]
          : []),
      ],
      action: {
        label: "Draft call script",
        ask: `Draft a call script for ${top.name} — ${fmtRow(top.amount)} outstanding across ${top.bills || "several"} open bills`,
      },
    });
  }
  if (oldest && oldest.name !== top?.name) {
    const e = ev(oldest.name);
    collectionInsights.push({
      num: 2,
      text: `Escalate ${oldest.name} — oldest open bill is ${oldest.days} days past due (${fmtRow(oldest.amount)})`,
      source: src,
      detail: [
        `Rule: highest MAX(days_overdue) on the open-bill trail, excluding the largest balance (it gets the call above).`,
        e
          ? `Oldest open bill: ${e.invoice} · due ${e.due} · ${e.days} days overdue · ${fmtRow(e.open)} open on that bill.`
          : `Oldest open bill is ${oldest.days} days past its due date.`,
        `${fmtRow(oldest.amount)} is the net ledger balance — receipts posted on-account net at ledger level, not per bill.`,
      ],
      action: {
        label: "Send firm reminder",
        ask: `Send a reminder to ${oldest.name} — their oldest open bill is ${oldest.days} days past due`,
      },
    });
  } else if (byAmount[1]) {
    collectionInsights.push({
      num: 2,
      text: `Follow up ${byAmount[1].name} — ${fmtRow(byAmount[1].amount)} outstanding`,
      source: src,
      detail: [`Rule: second-largest net ledger balance.`],
      action: {
        label: "Draft call script",
        ask: `Draft a call script for ${byAmount[1].name} — ${fmtRow(byAmount[1].amount)} outstanding`,
      },
    });
  }
  collectionInsights.push(
    batchables.length
      ? {
          num: 3,
          text: `Batch-send reminders to ${batchables.length} parties past 30 days — ${fmtRow(batchables.reduce((s, r) => s + r.amount, 0))} recoverable`,
          source: src,
          detail: [
            `Window rule: oldest open bill 31–180 days AND not P0 — 180d+ gets a call or escalation, not a batch nudge.`,
            `${batchables.length} parties qualify; ${p0Count} P0 parties are excluded and routed to escalation.`,
          ],
          action: {
            label: "Send batch reminders",
            ask: "Send batch reminders to all parties past 30 days",
          },
        }
      : {
          num: 3,
          text: "No parties in the 30d+ reminder window right now",
          source: src,
          detail: [
            `Window rule: oldest open bill 31–180 days AND not P0 — 180d+ gets a call or escalation, not a batch nudge.`,
            `Right now ${noTrail} parties show no open-bill ageing under their ledger name and ${p0Count} are already 180d+ (P0) — the 31–180d band is empty.`,
          ],
          action: {
            label: "Run dunning pack",
            ask: "Run the monthly receivables and dunning pack",
          },
        },
  );

  const medianAmount = byAmount[Math.floor(byAmount.length / 2)]?.amount ?? 0;
  const q = (hiAmt: boolean, old: boolean) =>
    recv
      .filter((r) => (r.amount >= medianAmount) === hiAmt && (r.days > 180) === old)
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 2)
      .map((r) => r.name.length > 22 ? `${r.name.slice(0, 21)}…` : r.name);
  const riskMatrix = {
    topRight: { label: "High Amount + Long Overdue", color: "var(--red)", parties: q(true, true) },
    topLeft: { label: "High Amount + Recent", color: "var(--yellow)", parties: q(true, false) },
    bottomRight: { label: "Low Amount + Long Overdue", color: "var(--orange)", parties: q(false, true) },
    bottomLeft: { label: "Low Amount + Recent", color: "var(--green)", parties: q(false, false) },
  };
  const riskMethod = `Split at the median ledger balance (${fmtRow(medianAmount)}) × 180-day bill ageing · top 2 by amount per quadrant · ${isLive ? "ledger + bill-wise trail, RDS live" : "simulated rows"}`;

  /* ---- Advisories: data-quality + risk flags from the real rows ----
     These replace the old hand-authored "Contra-Settlement Warning"
     (which was mock-only and hidden live, because its Nykaa figures
     were sample data). Each flag below is computed from the active row
     set, so it's safe to render against live books. */
  const advisories: Advisory[] = [];

  /* 1. Split / duplicate ledgers — the live-safe contra-settlement check.
     Group receivable ledgers by their leading name token after stripping
     company-form words, parentheticals and trailing digits. Two+ distinct
     names sharing a root is a likely split that needs inter-ledger netting
     before the total is trusted. We DON'T claim a precise overstatement
     amount — only that it should be verified. */
  const GENERIC_ROOTS = new Set(["the", "m", "s", "ms", "shri", "sri", "messrs", "and"]);
  const FORM_WORDS = /\b(pvt|private|ltd|limited|llp|llc|co|company|inc|corp|corporation)\b/g;
  const rootToken = (name: string): string => {
    const toks = name
      .toLowerCase()
      .replace(/\([^)]*\)/g, " ")        // drop "(2)", "(Paytm)", …
      .replace(FORM_WORDS, " ")
      .replace(/[^a-z0-9\s]/g, " ")       // punctuation → space (e-retail → e retail)
      .replace(/\b\d+\b/g, " ")           // trailing/standalone numbers
      .trim()
      .split(/\s+/)
      .filter((t) => t && !GENERIC_ROOTS.has(t));
    return toks[0] ?? "";
  };
  const rootGroups = new Map<string, Receivable[]>();
  for (const r of recv) {
    const key = rootToken(r.name);
    if (key.length < 4) continue;         // too short to be a confident root
    const g = rootGroups.get(key) ?? [];
    g.push(r);
    rootGroups.set(key, g);
  }
  const splitGroup = [...rootGroups.values()]
    .filter((g) => new Set(g.map((r) => r.name)).size >= 2)
    .sort(
      (a, b) =>
        b.reduce((s, r) => s + r.amount, 0) - a.reduce((s, r) => s + r.amount, 0),
    )[0];
  if (splitGroup) {
    const names = splitGroup.map((r) => r.name);
    const combined = splitGroup.reduce((s, r) => s + r.amount, 0);
    advisories.push({
      id: "contra-settlement",
      severity: "warning",
      title: "Contra-Settlement Warning",
      text: `${names.length} ledgers share the same party root — ${names
        .map((n) => `“${n}”`)
        .join(", ")} — totalling ${fmtRow(combined)}. Verify inter-ledger netting / contra-settlement before chasing; outstanding may be overstated if these are one party split across ledgers.`,
      detail: [
        `Rule: receivable ledgers whose leading name token matches after dropping company-form words, parentheticals and standalone numbers.`,
        ...splitGroup.map(
          (r) => `${r.name} — ${fmtRow(r.amount)} · ${r.bills || "no"} open bills · oldest ${r.days}d.`,
        ),
        `If these are the same real party, net them before reporting total receivables. Riko does not auto-net — this is a flag, not a correction.`,
      ],
      source: src,
    });
  }

  /* 2. Customer concentration — single-account collection/credit risk. */
  if (top && totalOutstanding > 0) {
    const share = Math.round((top.amount / totalOutstanding) * 100);
    if (share >= 25) {
      advisories.push({
        id: "concentration",
        severity: "info",
        title: "Customer concentration",
        text: `${top.name} is ${share}% of total receivables (${fmtRow(top.amount)} of ${fmtRow(totalOutstanding)}) — collection and credit risk is concentrated in one account.`,
        detail: [
          `Rule: largest single debtor balance ÷ total receivables.`,
          `${top.name}: ${fmtRow(top.amount)} of ${fmtRow(totalOutstanding)} = ${share}%.`,
          byAmount[1]
            ? `Next largest: ${byAmount[1].name} at ${fmtRow(byAmount[1].amount)}.`
            : `Only one debtor on the books.`,
        ],
        source: src,
      });
    }
  }

  /* 3. Long-overdue exposure — 365d+ is provisioning/write-off territory,
     not a routine reminder. */
  const aged = recv.filter((r) => r.days >= 365);
  if (aged.length) {
    const agedTotal = aged.reduce((s, r) => s + r.amount, 0);
    const agedPct = totalOutstanding > 0 ? Math.round((agedTotal / totalOutstanding) * 100) : 0;
    advisories.push({
      id: "aged-365",
      severity: "warning",
      title: "Long-overdue exposure",
      text: `${fmtRow(agedTotal)} across ${aged.length} part${aged.length === 1 ? "y" : "ies"} is 365+ days overdue (${agedPct}% of receivables) — review for bad-debt provisioning or write-off, not routine reminders.`,
      detail: [
        `Rule: parties whose oldest open bill is 365 days or older (a subset of P0).`,
        `${aged.length} parties · ${fmtRow(agedTotal)} · ${agedPct}% of total receivables.`,
        `Largest: ${aged
          .slice(0, 3)
          .map((r) => `${r.name} (${fmtRow(r.amount)}, ${r.days}d)`)
          .join("; ")}.`,
      ],
      source: src,
    });
  }

  /* Payables. Cash slices need payment terms; live rows have none, so
     the due-date math degrades honestly: everything with an overdue
     open bill is "already due", nothing is fabricated into windows. */
  const totalPayable = pay.reduce((s, p) => s + p.amount, 0);
  const payableP0Count = pay.filter((p) => p.days > 180).length;
  const payableMsmeCount = isLive ? null : pay.filter((p) => p.msme).length;
  const payableMsmeTotal = isLive
    ? null
    : pay.filter((p) => p.msme).reduce((s, p) => s + p.amount, 0);
  const payableAvgDpo = isLive ? null : K.dpo;

  const thisWeek: Payable[] = [];
  const next30: Payable[] = [];
  const overdue: Payable[] = [];
  for (const p of pay) {
    if (isLive) {
      if (p.days > 0) overdue.push(p);
      // No terms data → can't place not-yet-due bills into 7d/30d windows.
    } else {
      const terms = p.paymentTermsDays ?? 45;
      const daysToDue = terms - p.days;
      if (daysToDue <= 0) overdue.push(p);
      else if (daysToDue <= 7) thisWeek.push(p);
      else if (daysToDue <= 30) next30.push(p);
    }
  }
  const payableCashSlices = { thisWeek, next30, overdue };
  const payableCashAll = computePayableCashImpact(pay);
  const payableCashThisWeek = computePayableCashImpact([...overdue, ...thisWeek]);
  const payableCashNext30 = computePayableCashImpact([...overdue, ...thisWeek, ...next30]);

  // Payables aged into the SAME four buckets as receivables (AGING_DEFS:
  // 0-30 / 30-90 / 90-365 / 365+) so the AR and AP tabs read identically.
  const payB = AGING_DEFS.map((d) => ({ label: d.label, det: d.det, color: d.color, amount: 0 }));
  for (const p of pay) {
    const idx = p.days <= 30 ? 0 : p.days <= 90 ? 1 : p.days <= 365 ? 2 : 3;
    payB[idx].amount += p.amount;
  }
  const pt = Math.max(1, payB.reduce((s, b) => s + b.amount, 0));
  // Payables aging needs the bill-wise trail (days_overdue per bill). When
  // it's absent for this company, every payable carries days=0 and these
  // buckets would fabricate "0-30d" for the whole balance — so render NA
  // (empty) instead, and the screen shows the ledger-balances-only note.
  const payableBuckets = payAgingAvailable
    ? payB.map((b) => ({ label: b.label, det: b.det, amount: b.amount, pct: Math.round((b.amount / pt) * 100), color: b.color }))
    : [];

  /* Agent-strip proposals from the live rows: the call, the escalation,
     the payables review. Same intelligence as the insights, different
     surface — each carries an ask the launch gate accepts. */
  const liveProposals: LiveStripProposal[] = [];
  if (isLive) {
    if (top) {
      const e = ev(top.name);
      liveProposals.push({
        id: "live-ar-call-top",
        urgency: "urgent",
        icon: "📞",
        headline: `Call ${top.name}`,
        subtitle: `${fmtRow(top.amount)} outstanding · ${top.bills || "no"} open bills${e ? ` · oldest due ${e.due}` : ""} — the single largest collection`,
        expectedValue: top.amount,
        ask: `Draft a call script for ${top.name} — ${fmtRow(top.amount)} outstanding across ${top.bills || "several"} open bills`,
      });
    }
    if (oldest && oldest.name !== top?.name) {
      const e = ev(oldest.name);
      liveProposals.push({
        id: "live-ar-escalate-oldest",
        urgency: "high",
        icon: "⏰",
        headline: `Escalate ${oldest.name}`,
        subtitle: `Oldest open bill ${oldest.days} days past due${e ? ` (bill ${e.invoice}, due ${e.due})` : ""} · ledger balance ${fmtRow(oldest.amount)}`,
        expectedValue: oldest.amount,
        ask: `Send a reminder to ${oldest.name} — their oldest open bill is ${oldest.days} days past due`,
      });
    }
    const topPay = [...pay].sort((a, b) => b.amount - a.amount)[0];
    if (topPay) {
      const share = totalPayable > 0 ? Math.round((topPay.amount / totalPayable) * 100) : 0;
      liveProposals.push({
        id: "live-ap-top-creditor",
        urgency: "medium",
        icon: "💰",
        headline: `${fmtRow(topPay.amount)} due to ${topPay.name}`,
        subtitle: `${share}% of total payables (${fmtRow(totalPayable)}) — review before the next payment batch`,
        expectedValue: -topPay.amount,
        ask: "Run monthly payables prioritisation",
      });
    }
  }

  /* ---- Payables: insights / advisories / vendor risk matrix ----
     Mirrors the receivables block, reframed for money WE owe. Every
     figure is derived from the live payable rows (or simulated rows in
     mock); ageing-based items degrade honestly when no bill-wise trail
     exists (payAgingAvailable=false → days=0 for all). */
  const paySrc = isLive
    ? clientSafe("get_payables_from_ledger + get_billwise_payables · RDS live", "read live from your Tally · read-only")
    : "simulated sample rows";
  const payByAmount = [...pay].sort((a, b) => b.amount - a.amount);
  const topPayable = payByAmount[0];
  const oldestPayable = [...pay].sort((a, b) => b.days - a.days)[0];
  const payBatchables = pay.filter((p) => p.days > 30 && p.days <= 180);
  const payTrunc = (p: Payable) => (p.name.length > 22 ? `${p.name.slice(0, 21)}…` : p.name);

  const payableInsights: CollectionInsight[] = [];
  if (topPayable) {
    payableInsights.push({
      num: 1,
      text: `Plan ${topPayable.name} — ${fmtRow(topPayable.amount)} due across ${topPayable.bills || "NA"} open bills, the single largest payable`,
      source: paySrc,
      detail: [
        `Rule: largest net creditor balance among ${pay.length} payable ledgers (closing Cr balance).`,
        topPayable.bills
          ? `${topPayable.bills} open bills${topPayable.days ? ` · oldest ${topPayable.days}d past due` : ""}.`
          : `Balance carries on-account — no open-bill trail under this ledger.`,
        ...(payByAmount[1]
          ? [`Next largest: ${payByAmount[1].name} at ${fmtRow(payByAmount[1].amount)} — ${fmtRow(topPayable.amount - payByAmount[1].amount)} behind.`]
          : []),
      ],
      action: { label: "Draft a payment plan", ask: `Draft a payment plan for ${topPayable.name} — ${fmtRow(topPayable.amount)} due across ${topPayable.bills || "several"} bills` },
    });
  }
  if (oldestPayable && oldestPayable.days > 0 && oldestPayable.name !== topPayable?.name) {
    payableInsights.push({
      num: 2,
      text: `Clear ${oldestPayable.name} — oldest bill is ${oldestPayable.days} days past due (${fmtRow(oldestPayable.amount)})`,
      source: paySrc,
      detail: [
        `Rule: highest MAX(days_overdue) on the open-bill trail, excluding the largest balance above.`,
        `${fmtRow(oldestPayable.amount)} owed${oldestPayable.bills ? ` across ${oldestPayable.bills} bills` : ""}; the oldest is ${oldestPayable.days}d past its due date.`,
        `Long-unpaid creditors strain supplier goodwill and can trip MSME 45-day rules.`,
      ],
      action: { label: "Prioritise this", ask: "Run monthly payables prioritisation" },
    });
  } else if (payByAmount[1]) {
    payableInsights.push({
      num: 2,
      text: `Schedule ${payByAmount[1].name} — ${fmtRow(payByAmount[1].amount)} due`,
      source: paySrc,
      detail: [`Rule: second-largest net creditor balance.`],
      action: { label: "Prioritise this", ask: "Run monthly payables prioritisation" },
    });
  }
  payableInsights.push(
    payBatchables.length
      ? {
          num: 3,
          text: `Batch a payment run for ${payBatchables.length} vendors past 30 days — ${fmtRow(payBatchables.reduce((s, p) => s + p.amount, 0))} payable`,
          source: paySrc,
          detail: [
            `Window rule: open bill past 30 days AND not P0 — 180d+ needs reconciliation, not a routine run.`,
            `${payBatchables.length} vendors qualify; ${payableP0Count} P0 (180d+) excluded for review.`,
          ],
          action: { label: "Run payables batch", ask: "Run monthly payables prioritisation" },
        }
      : {
          num: 3,
          text: "No vendors in the 30d+ payment-run window right now",
          source: paySrc,
          detail: [
            `Window rule: open bill past 30 days AND not P0.`,
            payAgingAvailable
              ? `Nothing currently sits in the 31–180d band.`
              : `No bill-wise payable trail in this extract — ageing can't be computed, so the run window is unavailable.`,
          ],
          action: { label: "Run payables review", ask: "Run monthly payables prioritisation" },
        },
  );

  const payMedian = payByAmount[Math.floor(payByAmount.length / 2)]?.amount ?? 0;
  const pq = (hiAmt: boolean, old: boolean) =>
    pay
      .filter((p) => (p.amount >= payMedian) === hiAmt && (p.days > 180) === old)
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 2)
      .map(payTrunc);
  const payableRiskMatrix: RiskMatrix = {
    topRight: { label: "High Amount + Long Overdue", color: "var(--red)", parties: pq(true, true) },
    topLeft: { label: "High Amount + Recent", color: "var(--yellow)", parties: pq(true, false) },
    bottomRight: { label: "Low Amount + Long Overdue", color: "var(--orange)", parties: pq(false, true) },
    bottomLeft: { label: "Low Amount + Recent", color: "var(--green)", parties: pq(false, false) },
  };
  const payableRiskMethod = `Split at the median creditor balance (${fmtRow(payMedian)}) × 180-day bill ageing · top 2 by amount per quadrant · ${isLive ? "ledger + bill-wise trail, RDS live" : "simulated rows"}`;

  const payableAdvisories: Advisory[] = [];
  if (topPayable && totalPayable > 0) {
    const share = Math.round((topPayable.amount / totalPayable) * 100);
    if (share >= 25) {
      payableAdvisories.push({
        id: "pay-concentration",
        severity: "info",
        title: "Vendor concentration",
        text: `${topPayable.name} is ${share}% of total payables (${fmtRow(topPayable.amount)} of ${fmtRow(totalPayable)}) — supplier-dependency risk if terms tighten.`,
        detail: [
          `Rule: largest single creditor balance ÷ total payables.`,
          `${topPayable.name}: ${fmtRow(topPayable.amount)} of ${fmtRow(totalPayable)} = ${share}%.`,
          payByAmount[1] ? `Next largest: ${payByAmount[1].name} at ${fmtRow(payByAmount[1].amount)}.` : `Only one creditor on the books.`,
        ],
        source: paySrc,
      });
    }
  }
  const payAged = payAgingAvailable ? pay.filter((p) => p.days >= 365) : [];
  if (payAged.length) {
    const agedT = payAged.reduce((s, p) => s + p.amount, 0);
    const agedPct = totalPayable > 0 ? Math.round((agedT / totalPayable) * 100) : 0;
    payableAdvisories.push({
      id: "pay-aged-365",
      severity: "warning",
      title: "Long-overdue payables",
      text: `${fmtRow(agedT)} across ${payAged.length} vendor${payAged.length === 1 ? "" : "s"} is 365+ days unpaid (${agedPct}% of payables) — reconcile or settle; stale creditor balances distort working capital.`,
      detail: [
        `Rule: creditors whose oldest open bill is 365 days or older.`,
        `${payAged.length} vendors · ${fmtRow(agedT)} · ${agedPct}% of total payables.`,
        `Largest: ${payAged.slice(0, 3).map((p) => `${p.name} (${fmtRow(p.amount)}, ${p.days}d)`).join("; ")}.`,
      ],
      source: paySrc,
    });
  }
  if (!isLive && payableMsmeCount && payableMsmeTotal) {
    payableAdvisories.push({
      id: "pay-msme",
      severity: "warning",
      title: "MSME exposure",
      text: `${fmtRow(payableMsmeTotal)} across ${payableMsmeCount} MSME vendor${payableMsmeCount === 1 ? "" : "s"} — the 45-day MSME clock applies; paying late disallows the expense under Sec 43B(h).`,
      detail: [
        `Rule: vendors flagged MSME (Udyam) with open bills.`,
        `${payableMsmeCount} MSME vendors · ${fmtRow(payableMsmeTotal)} outstanding.`,
        `Settle within 45 days of acceptance to stay 43B(h)-compliant.`,
      ],
      source: paySrc,
    });
  }

  return {
    totalOutstanding,
    dso: liveDso,
    aging,
    agingDetailed,
    collectionInsights,
    advisories,
    riskMatrix,
    riskMethod,
    liveProposals,
    totalPayable,
    payableP0Count,
    payableMsmeCount,
    payableMsmeTotal,
    payableAvgDpo,
    payableCashSlices,
    payableCashAll,
    payableCashThisWeek,
    payableCashNext30,
    payableBuckets,
    payAgingAvailable,
    payableInsights,
    payableAdvisories,
    payableRiskMatrix,
    payableRiskMethod,
  };
}

/* ---------- live fetch (module cache, one per company) ---------- */

interface LiveOutstanding {
  receivables: Receivable[];
  payables: Payable[];
  dso: number | null;
  /** Oldest open bill per receivable party — insight citations. */
  evidence: Record<string, BillEvidence>;
  /** Whether the bill-wise PAYABLE trail returned any rows. When false,
   *  payable aging can't be computed (every payable shows days=0) → the
   *  screen renders aging as NA instead of fabricating 0-30d buckets. */
  payAgingAvailable: boolean;
  /** Same for the bill-wise RECEIVABLE trail. False → agingDetailed is empty
   *  rather than claiming the whole balance sits in 0-30d. */
  recvAgingAvailable: boolean;
}

const cache = new Map<number, LiveOutstanding>();
const pending = new Set<number>();
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

type BillAgg = { maxDays: number; count: number; onAccount: number; oldestBill?: BillEvidence };

/* Per-party OPEN bill rows, fetched LAZILY on drill-in (Party 360 Bills tab)
   and cached so re-opening a party doesn't refetch. The list no longer sweeps
   every bill upfront — ageing now comes from the SQL summary RPC below
   (fetchBillSummary), which is one fast call instead of paging ~19k bills. */
const partyBillsCache = new Map<string, BillRow[]>();
const partyBillKey = (cid: number, party: string) => `${cid}::${party}`;

/** Fetch ONE party's open bills on demand (drill-in click) — receivable or
 *  payable, picking the matching billwise RPC. Cached per (company, party, kind)
 *  so re-opening the drawer doesn't refetch and AR/AP don't collide. */
export async function fetchPartyBills(
  cid: number,
  party: string,
  kind: "receivable" | "payable" = "receivable",
): Promise<BillRow[]> {
  const key = `${partyBillKey(cid, party)}::${kind}`;
  const hit = partyBillsCache.get(key);
  if (hit) return hit;
  try {
    const fn = kind === "payable" ? "get_billwise_payables_for_party" : "get_billwise_receivables_for_party";
    const rows = await rpc<BillRow>(fn, { p_company_id: cid, p_party_name: party });
    partyBillsCache.set(key, rows);
    return rows;
  } catch {
    return [];
  }
}

/** Sync read of any already-fetched party bills (empty until fetchPartyBills runs). */
export function getPartyBills(cid: number, party: string, kind: "receivable" | "payable" = "receivable"): BillRow[] {
  return partyBillsCache.get(`${partyBillKey(cid, party)}::${kind}`) ?? [];
}

/** Per-party ageing for the list — computed in SQL by get_billwise_*_summary
 *  (one fast call, one row per ledger) instead of sweeping every bill
 *  client-side. Returns max days overdue + open-bill count per party. */
async function fetchBillSummary(summaryFn: string, cid: number): Promise<Map<string, BillAgg>> {
  const agg = new Map<string, BillAgg>();
  const rows = await rpc<{ party_name: string; open_bills: number; max_days_overdue: number; total_open: number; on_account: number }>(
    summaryFn,
    { p_company_id: cid },
  );
  for (const r of rows) {
    agg.set(r.party_name ?? "", {
      maxDays: Math.max(0, num(r.max_days_overdue)),
      count: num(r.open_bills),
      onAccount: num(r.on_account),
    });
  }
  return agg;
}

/* Purchase Orders used to be subtracted here, client-side, because
   get_payables_from_ledger counted them into the creditor balance. They are now
   excluded IN THE RPC (riko-aws-migration migration 015 — non-accounting voucher
   types never post to ledger balances, matching Tally), so subtracting again
   double-counted the exclusion and understated payables. The helper and its
   subtraction are gone; the RPC's figure is used as-is. */

/* ---------- per-party monthly sales (Party 360 relationship tab) ---------- */

export interface PartyMonthlyRow {
  month_year: string;
  month_number: number;
  year: number;
  sales_amount: number;
  invoice_count: number;
}

const partyMonthlyCache = new Map<string, PartyMonthlyRow[]>();

/** get_party_sales_by_month over a wide fixed range (dates compared
 *  inside the fn against invoice_date — the books decide what exists). */
export async function fetchPartyMonthlySales(cid: number, party: string): Promise<PartyMonthlyRow[]> {
  const key = `${cid}:${party}`;
  const hit = partyMonthlyCache.get(key);
  if (hit) return hit;
  const rows = await rpc<PartyMonthlyRow>("get_party_sales_by_month", {
    p_company_id: cid,
    p_party_name: party,
    p_start_date: "2018-04-01",
    p_end_date: "2026-03-31",
  }).catch(() => [] as PartyMonthlyRow[]);
  const sorted = [...rows].sort((a, b) => a.year - b.year || a.month_number - b.month_number);
  partyMonthlyCache.set(key, sorted);
  return sorted;
}

const derivePriority = (days: number): "P0" | "P1" | "P2" | "P3" =>
  days > 180 ? "P0" : days > 90 ? "P1" : days > 30 ? "P2" : "P3";

async function fetchLiveOutstanding(): Promise<void> {
  const company = await resolveLiveCompany();
  if (!company) return;
  const cid = company.id;
  if (cache.has(cid) || pending.has(cid)) return;
  pending.add(cid);
  try {
    const safe = async <T,>(p: Promise<T[]>): Promise<T[]> => {
      try {
        return await p;
      } catch {
        return [];
      }
    };
    const [recvRows, payRows, avgRows, monthly, recvBills, payBills, smartFu] = await Promise.all([
      safe(rpc<LedgerPartyRow>("get_receivables_from_ledger", { p_company_id: cid })),
      safe(rpc<LedgerPartyRow>("get_payables_from_ledger", { p_company_id: cid })),
      safe(rpc<AvgRow>("get_party_average_payment_days", { p_company_id: cid })),
      safe(rpc<MonthlyRow>("get_monthly_sales_data", { p_company_id: cid })),
      fetchBillSummary("get_billwise_receivables_summary", cid).catch(() => new Map<string, BillAgg>()),
      fetchBillSummary("get_billwise_payables_summary", cid).catch(() => new Map<string, BillAgg>()),
      safe(rpc<SmartFollowupRow>("get_smart_followups", { p_company_id: cid, p_limit: 500 })),
    ]);
    if (!recvRows.length && !payRows.length) return;

    const avgMap = new Map(avgRows.map((a) => [a.party_name, num(a.avg_payment_days)]));

    const receivables: Receivable[] = recvRows
      .map((r) => {
        const bills = recvBills.get(r.party_name);
        const days = bills?.maxDays ?? 0;
        return {
          name: r.party_name,
          amount: num(r.outstanding_amount),
          days,
          bills: bills?.count ?? 0,
          priority: derivePriority(days),
          avgPayDays: avgMap.get(r.party_name) ?? null,
          lastPaymentDate: null,
          onAccount: bills?.onAccount ?? 0,
        };
      })
      .sort((a, b) => b.amount - a.amount);

    const payables: Payable[] = payRows
      .map((p) => {
        const bills = payBills.get(p.party_name);
        const days = bills?.maxDays ?? 0;
        // Purchase Orders are already excluded by get_payables_from_ledger
        // (migration 015) — take the RPC's figure as-is.
        const amount = num(p.outstanding_amount);
        return {
          name: p.party_name,
          gstin: p.gstin || "NA",
          amount,
          days,
          bills: bills?.count ?? 0,
          priority: derivePriority(days),
          msme: false, // not in the extract — stat card shows NA
          category: "NA",
          contact: p.contact_number || "",
          onAccount: bills?.onAccount ?? 0,
        };
      })
      // No client-side filter: get_payables_from_ledger already returns only
      // creditors with a non-zero Cr balance. The old "> 0" guard existed solely
      // to drop parties whose balance was purely purchase orders and therefore
      // netted to ~0 after the (now removed) client-side subtraction; keeping it
      // would silently hide real sub-rupee creditors, and receivables above has
      // no equivalent filter.
      .sort((a, b) => b.amount - a.amount);

    /* Real contacts from the ledger → power the reminder gates. */
    const contacts: PartyContact[] = [...recvRows, ...payRows]
      .filter((r) => r.contact_number || r.email)
      .map((r, i) => ({
        partyName: r.party_name,
        contacts: [
          {
            id: `live-${cid}-${i}`,
            name: "Accounts (from Tally)",
            phone: r.contact_number ?? undefined,
            email: r.email ?? undefined,
            role: "accounting" as const,
            isPrimary: true,
            receivesReminders: true,
            source: "tally" as const,
          },
        ],
        phone: r.contact_number ?? undefined,
        email: r.email ?? undefined,
        contactPerson: "Accounts (from Tally)",
        source: "tally" as const,
      }));
    registerLivePartyContacts(contacts);

    /* Real reminder state from the followup log (drives "last reminded"
       labels + never-reminded / reminded-this-week chips). Registering
       ANY entries flips getPartyReminderHistory to live mode, so the
       mock history disappears even for parties with no log rows. */
    registerLiveReminderState(
      smartFu.map((f) => ({
        party: f.party_name,
        lastSent: f.last_followup_sent,
        count: num(f.followup_count),
      })),
    );

    /* DSO = receivables ÷ (trailing-12 revenue / 365), anchored to the
       latest month with sales (the RDS copy is a frozen snapshot). */
    let dso: number | null = null;
    const parsed = monthly
      .map((m) => ({ p: parseMonthLabel(m.month_label), total: num(m.total_sales) }))
      .filter((x): x is { p: NonNullable<ReturnType<typeof parseMonthLabel>>; total: number } => x.p !== null)
      .sort((a, b) => a.p.end.getTime() - b.p.end.getTime());
    const latest = parsed.filter((x) => x.total > 0).pop();
    if (latest) {
      const rev = await safe(
        rpc<RevRow>("get_revenue_by_date_range", {
          p_company_id: cid,
          start_date: iso(addDays(latest.p.end, -364)),
          end_date: iso(latest.p.end),
        }),
      );
      const t12 = num(rev[0]?.total_revenue);
      const totalRecv = receivables.reduce((s, r) => s + r.amount, 0);
      if (t12 > 0) {
        const d = Math.round(totalRecv / (t12 / 365));
        /* DSO is "days of SALES outstanding", so it only means anything while the
           trailing-12-month revenue is a sensible denominator. On books with
           almost no sales in the window (e.g. receivables 13× annual revenue) the
           ratio explodes — one company here computed 4,820 days, which reads as a
           data error rather than a collection metric. Past a full year of sales
           the number no longer measures collection speed, so report it as
           unavailable (null → "NA") instead of printing a misleading figure. The
           underlying balances are still shown in full elsewhere. */
        dso = d > 365 ? null : d;
      }
    }

    const evidence: Record<string, BillEvidence> = {};
    recvBills.forEach((v, k) => {
      if (v.oldestBill) evidence[k] = v.oldestBill;
    });

    cache.set(cid, {
      receivables,
      payables,
      dso,
      evidence,
      payAgingAvailable: payBills.size > 0,
      recvAgingAvailable: recvBills.size > 0,
    });
    notify();
  } finally {
    pending.delete(cid);
  }
}

/* ---------- writes ---------- */

/** Persist a follow-up (note / promise / call outcome) to the REAL
 *  followup log on RDS via log_receivable_followup. Fire-and-forget
 *  from the UI; returns false when live mode is off or the write
 *  fails. This writes to the dev migration copy only — Supabase is
 *  never touched. */
export async function logLiveFollowup(
  party: string,
  fields: {
    amount: number;
    days: number;
    message: string;
    type: string;
    contact?: string;
  },
): Promise<boolean> {
  const cid = getLiveCompany();
  if (!cid) return false;
  try {
    await rpc("log_receivable_followup", {
      p_company_id: cid,
      p_party_name: party,
      p_invoice_id: "Outstanding Balance",
      p_contact_number: fields.contact ?? "",
      p_amount: fields.amount,
      p_days_overdue: fields.days,
      p_message: fields.message,
      p_followup_type: fields.type,
    });
    return true;
  } catch {
    return false;
  }
}

/* ---------- the hook ---------- */

export function useOutstandingData(): {
  receivables: Receivable[];
  payables: Payable[];
  isLive: boolean;
  /** True while the live AR/AP ledger fetch is in flight (no data cached yet).
   *  Callers should show a loader instead of the ₹0 totals empty rows produce. */
  loading: boolean;
  dso: number | null;
  stats: OutstandingStats;
} {
  const live = useLiveMode();
  const cid = useLiveCompany();
  const [, setTick] = useState(0);
  useEffect(() => {
    subs.add(bump);
    function bump() {
      setTick((t) => t + 1);
    }
    return () => {
      subs.delete(bump);
    };
  }, []);
  useEffect(() => {
    if (live) void fetchLiveOutstanding();
  }, [live, cid]);

  const data = live === true ? cache.get(cid) : undefined;
  // No mock data when live mode is ON (or still resolving): show the live
  // ledger rows, or an honest empty/loading state — NEVER the simulated
  // rows. The simulated rows are only for the pure-mock deploy where live
  // mode is explicitly OFF (Vercel). This keeps the screen consistent with
  // the chat brain (both read get_payables_from_ledger) and removes the
  // brief mock "flash" while the live fetch lands.
  const showMock = live === false;
  const receivables = data?.receivables ?? (showMock ? MOCK_RECEIVABLES : []);
  const payables = data?.payables ?? (showMock ? MOCK_PAYABLES : []);
  const isLive = live === true;
  // Live with no bill-wise payable trail → aging is NA (don't fabricate).
  // Mock keeps its hand-authored aging story.
  const payAgingAvailable = isLive ? data?.payAgingAvailable ?? true : true;
  // Same for receivables — no bill-wise trail → don't fabricate an ageing split.
  const recvAgingAvailable = isLive ? data?.recvAgingAvailable ?? true : true;
  const stats = computeOutstandingStats(
    receivables,
    payables,
    data?.dso ?? null,
    isLive,
    data?.evidence,
    payAgingAvailable,
    recvAgingAvailable,
  );
  // Live mode but no data cached for this company yet → still fetching.
  const loading = isLive && !data;
  return { receivables, payables, isLive, loading, dso: data?.dso ?? null, stats };
}
