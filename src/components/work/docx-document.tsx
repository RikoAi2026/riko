"use client";

/* ═══════════════════════════════════════════════════════════════
   DocxDocument — a comprehensive, finished-looking document preview
   for every docx deliverable. Replaces the thin memo (which only
   showed assumptions + a short summary) with a real structured
   document: KPI grids, ranked action tables, callouts, next steps,
   sign-off.

   Content is per-procedure (DOCX_DOCS) for the high-traffic outputs
   (founder briefing, MIS, dunning, call list, sales pulse). Everything
   else gets a rich generic template built from the job + a per-slug
   outline, so no docx ever renders as three lonely bullets again.

   Honesty: numbers are realistic sample data (the simulated-data
   banner says so app-wide). Riko reads Tally today; write-back is a
   labelled preview.
   ═══════════════════════════════════════════════════════════════ */

import type { Job } from "@/lib/procedures";
import { getProcedure } from "@/lib/procedures";
import { getLiveBriefing, type LiveBriefing } from "@/lib/founder-briefing-live";
import { getLiveMis, type LiveMis } from "@/lib/mis-live";
import { formatINR } from "@/lib/data";

type Tone = "amber" | "blue" | "green" | "red" | "neutral";
const TONE_VAR: Record<Tone, string> = {
  amber: "var(--orange)",
  blue: "var(--blue)",
  green: "var(--green)",
  red: "var(--red)",
  neutral: "var(--text-3)",
};

type Section =
  | { kind: "para"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "callout"; tone: Tone; title: string; lines: string[] }
  | { kind: "kpis"; items: { label: string; value: string; sub?: string; accent?: Tone }[] }
  | {
      kind: "actions";
      title?: string;
      items: { title: string; detail: string; impact?: string; urgency?: Tone }[];
    }
  | { kind: "table"; title?: string; columns: string[]; rows: string[][]; numericFrom?: number }
  | { kind: "bullets"; title?: string; items: string[] }
  | { kind: "signoff"; text: string };

const period = (job: Job) => job.period ?? "this period";

/* ── LIVE founder briefing (EC2 / AWS data plane) ────────────────
   When the run fetched real figures (registered per job id), the
   document is built from them — cash, receivables, payables, the
   month's revenue, cash flow — instead of the simulated copy.      */

const shortName = (n: string): string => {
  const s = n.replace(/\s*\(.*\)\s*$/, "").trim();
  return s.length > 32 ? `${s.slice(0, 31)}…` : s;
};

function liveBriefingDoc(b: LiveBriefing): Section[] {
  const fmt = (v: number) => formatINR(v);

  /* Top-3 actions, derived from the data itself. */
  const actions: Extract<Section, { kind: "actions" }>["items"] = [];
  const r0 = b.receivables?.top[0];
  if (r0) {
    actions.push({
      title: `Call ${shortName(r0.party_name)}`,
      detail: `${fmt(r0.outstanding_amount)} outstanding — the single largest collection on the book${r0.contact_number ? ` (contact on file: ${r0.contact_number})` : ""}. Money in the bank beats money on the ledger.`,
      impact: `+${fmt(r0.outstanding_amount)}`,
      urgency: "red",
    });
  }
  const p0 = b.prioritized[0];
  const c0 = b.payables?.top[0];
  if (p0) {
    actions.push({
      title: `Decide ${shortName(p0.vendor_name)}'s payment`,
      detail: `${fmt(p0.total_payable)} payable${p0.days_overdue > 0 ? `, ${p0.days_overdue} days overdue` : ""}. Riko's read: ${p0.payment_strategy}.`,
      impact: p0.recommended_payment ? `pay ${fmt(p0.recommended_payment)}` : "your call",
      urgency: "amber",
    });
  } else if (c0) {
    actions.push({
      title: `Schedule ${shortName(c0.party_name)}`,
      detail: `${fmt(c0.outstanding_amount)} owed — your largest creditor of ${b.payables?.parties ?? 0}. Decide pay-now versus hold against the collections above.`,
      impact: fmt(c0.outstanding_amount),
      urgency: "amber",
    });
  }
  const mr = b.monthRevenue;
  if (mr && mr.momPct !== null && Math.abs(mr.momPct) >= 20 && mr.prevTotal !== null) {
    actions.push({
      title: `Ask why ${mr.label} moved ${mr.momPct >= 0 ? "+" : ""}${mr.momPct}%`,
      detail: `Revenue went ${fmt(mr.prevTotal)} → ${fmt(mr.total)} month-on-month. A swing this size is either a story or a bookkeeping artefact — worth one question to the team.`,
      impact: `${mr.momPct >= 0 ? "+" : ""}${mr.momPct}%`,
      urgency: "blue",
    });
  } else if (b.runwayWeeks !== null) {
    actions.push({
      title: "Check the runway math",
      detail: `At the trailing outflow rate, cash on hand covers roughly ${b.runwayWeeks} weeks. The collection call above is the fastest extension.`,
      impact: `~${b.runwayWeeks} wks`,
      urgency: "blue",
    });
  }
  const top3 = actions.slice(0, 3);

  /* Payment decisions waiting on a yes/no. */
  const pendLines = b.prioritized.map(
    (p) => `${fmt(p.total_payable)} · ${shortName(p.vendor_name)} — ${p.payment_strategy}`,
  );
  if (!pendLines.length && b.payables) {
    pendLines.push(
      ...b.payables.top.map(
        (c) => `${fmt(c.outstanding_amount)} · ${shortName(c.party_name)} — approve payment or hold`,
      ),
    );
    const rest = b.payables.parties - b.payables.top.length;
    if (rest > 0) pendLines.push(`+${rest} more creditors on the ledger — full list on the Outstanding screen.`);
  }

  const bookLines: string[] = [];
  if (b.flow) {
    bookLines.push(
      `Money in over ${b.flow.label}: ${fmt(b.flow.receipts)} · money out ${fmt(b.flow.payments)} — net ${formatINR(b.flow.net, { showSign: true })} across ${b.flow.txns.toLocaleString("en-IN")} receipt/payment vouchers.`,
    );
  }
  if (b.expensesMonth) {
    bookLines.push(
      `Expenses in ${b.expensesMonth.label}: ${fmt(b.expensesMonth.total)} (${b.expensesMonth.count} vouchers · direct ${fmt(b.expensesMonth.direct)} / indirect ${fmt(b.expensesMonth.indirect)}).`,
    );
  }
  if (b.revenue12) {
    bookLines.push(
      `Trailing 12 months: ${fmt(b.revenue12.total)} of revenue across ${b.revenue12.count.toLocaleString("en-IN")} sales vouchers.`,
    );
  }

  const forwardLines: string[] = [];
  if (b.runwayWeeks !== null) {
    forwardLines.push(`At the trailing outflow rate, cash on hand covers roughly ${b.runwayWeeks} weeks.`);
    if (r0) forwardLines.push(`The fastest extension is the collection call above — ${fmt(r0.outstanding_amount)} of it sits with one party.`);
  }
  if (b.dataIsHistorical && b.anchorLabel) {
    forwardLines.push(`Heads-up: the synced books end at ${b.anchorLabel}. Reconnect the Tally sync and this brief moves to the current month on its own.`);
  }
  if (!forwardLines.length) forwardLines.push("Keep the Tally sync fresh — every figure here moves with it.");

  const sections: Section[] = [
    {
      kind: "para",
      text: `Good morning. Here's where ${b.companyName} stands — read live from your books a moment ago${b.anchorLabel ? ` (synced through ${b.anchorLabel})` : ""}. ${top3.length ? `${top3.length} thing${top3.length > 1 ? "s" : ""} below need${top3.length > 1 ? "" : "s"} a decision from you; the rest is awareness.` : "Nothing needs a decision right now; the rest is awareness."}`,
    },
    {
      kind: "kpis",
      items: [
        {
          label: "Cash & bank",
          value: b.cash ? fmt(b.cash.total) : "—",
          sub: b.cash ? `in hand ${fmt(b.cash.inHand)} · bank ${fmt(b.cash.bank)}` : "no data",
          accent: b.cash && b.cash.total > 0 ? "neutral" : "red",
        },
        {
          label: "Net cash flow",
          value: b.flow ? formatINR(b.flow.net, { showSign: true }) : "—",
          sub: b.flow ? b.flow.label : "no receipt/payment vouchers",
          accent: b.flow ? (b.flow.net >= 0 ? "green" : "red") : "neutral",
        },
        {
          label: mr ? `Revenue · ${mr.label}` : "Revenue",
          value: mr ? fmt(mr.total) : "—",
          sub: mr && mr.momPct !== null ? `${mr.momPct >= 0 ? "+" : ""}${mr.momPct}% vs ${mr.prevLabel}` : "latest synced month",
          accent: mr && mr.momPct !== null && mr.momPct < 0 ? "amber" : "green",
        },
        {
          label: "Due to collect",
          value: b.receivables ? fmt(b.receivables.total) : "—",
          sub: b.receivables ? `${b.receivables.parties} parties on ledger` : "no data",
          accent: "green",
        },
      ],
    },
  ];
  if (top3.length) sections.push({ kind: "actions", title: "Top 3 actions today", items: top3 });
  sections.push({
    kind: "callout",
    tone: "amber",
    title: `Waiting on your yes/no — payments (${pendLines.length ? (b.prioritized.length || (b.payables?.parties ?? 0)) : 0})`,
    lines: pendLines.length ? pendLines : ["Nothing queued — no payment decisions waiting right now."],
  });
  if (bookLines.length) sections.push({ kind: "bullets", title: "What the books show", items: bookLines });
  sections.push({ kind: "callout", tone: "blue", title: "One thing looking forward", lines: forwardLines });
  sections.push({
    kind: "callout",
    tone: "green",
    title: "Live numbers, really",
    lines: [
      `Read at ${b.generatedAt} via Riko's AWS data plane — API Gateway → Lambda → RDS (the migrated copy of the Tally books).`,
      "Functions: get_cash_bank_breakdown · get_monthly_sales_data · get_receivables_from_ledger · get_payables_from_ledger · get_cash_flow_summary · get_expenses_by_date_range.",
    ],
  });
  if (b.errors.length) {
    sections.push({
      kind: "callout",
      tone: "red",
      title: `Partial read (${b.errors.length})`,
      lines: b.errors.slice(0, 3),
    });
  }
  sections.push({
    kind: "signoff",
    text: `Prepared by Riko at ${b.generatedAt} from the live read-only AWS copy of ${b.companyName}'s Tally data. Reply in chat to action any of the above.`,
  });
  return sections;
}

/* Simulated founder briefing — the fallback when live mode is off
   (Vercel) or the live fetch failed. */
function mockFounderBriefing(job: Job): Section[] {
  return [
    { kind: "para", text: `Good morning. Here's where ${job.client_name} stands for ${period(job)}, in the time it takes to finish your chai. Cash ticked up this week, but it's still tight — three things need a decision from you today; the rest is for awareness.` },
    {
      kind: "kpis",
      items: [
        { label: "Cash on hand", value: "₹14.2L", sub: "HDFC ₹9.4L · ICICI ₹4.8L", accent: "neutral" },
        { label: "7-day change", value: "+₹1.8L", sub: "inflow > outflow this week", accent: "green" },
        { label: "Runway", value: "~3 weeks", sub: "tight — collect to extend", accent: "red" },
        { label: "Due to collect", value: "₹47.0L", sub: "this week, 6 parties", accent: "green" },
      ],
    },
    {
      kind: "actions",
      title: "Top 3 actions today",
      items: [
        { title: "Call Nykaa's AR team", detail: "₹12.6L is tipping into the 91+ bucket overnight. With cash this tight, a call today (not a reminder) is what moves it. This single collection more than doubles your runway.", impact: "+3 weeks runway", urgency: "red" },
        { title: "Clear the 2 approvals waiting on you", detail: "₹3.9L across 2 vouchers your team drafted overnight, sitting in your Entries queue. One pass clears them.", impact: "Unblocks the team", urgency: "amber" },
        { title: "Decide on the Meta ad spend", detail: "₹26.3L booked this month, CM2 down 220 bps. With runway tight, holding or pulling back ₹8L is the lever. Riko can model both.", impact: "CM2 +/- 1.4%", urgency: "blue" },
      ],
    },
    {
      kind: "callout",
      tone: "amber",
      title: "Waiting on your approval (2)",
      lines: [
        "₹2.3L · Amazon commission purchase voucher (OCR 98%, GSTIN matched)",
        "₹1.6L · Shiprocket freight, drafted from the bank feed",
        "Open the Entries queue to clear both in one pass.",
      ],
    },
    {
      kind: "bullets",
      title: "What the team did overnight",
      items: [
        "Kavya drafted 2 vouchers from the HDFC bank feed (₹3.9L) — queued for your review.",
        "Sunil cleared the GSTR-2B mismatch; ₹4.61L of input credit is confirmed for the 3B.",
        "Two receipts auto-posted from matched UTRs (₹5.7L in) — that's the ₹1.8L net cash gain this week.",
      ],
    },
    {
      kind: "callout",
      tone: "blue",
      title: "One thing looking forward",
      lines: [
        "GSTR-3B is due 20 June. ₹4.61L of ITC is claimable this cycle.",
        "File on time and that credit lands; miss it and it rolls (and ages).",
        "Riko has the 3B summary drafted — say the word and it's ready to review.",
      ],
    },
    {
      kind: "callout",
      tone: "green",
      title: "A win worth noting",
      lines: [
        "Collection rate hit 87% this month — your best since November.",
        "Days-sales-outstanding dropped from 58 to 49. The dunning cadence is working.",
      ],
    },
    { kind: "signoff", text: "Prepared by Riko at 6:00 AM IST from the latest Tally sync. Reply in chat to action any of the above — approve, call, or model a scenario." },
  ];
}

/* ── LIVE Monthly MIS (real RDS figures + Bedrock commentary) ──── */
function liveMisDoc(m: LiveMis): Section[] {
  const fmt = (v: number) => formatINR(v);
  const sfmt = (v: number) => formatINR(v, { showSign: true });
  const p = m.pnlMonth;
  const q = m.pnlPrev;
  const t = m.pnlTrailing12;

  const sections: Section[] = [
    {
      kind: "para",
      text: `The ${m.anchorLabel} numbers for ${m.companyName}, read live from your books a moment ago. Figures are computed in SQL; the commentary below is drafted by ${m.commentary ? m.commentary.model : "Riko"} strictly from them.`,
    },
    {
      kind: "kpis",
      items: [
        {
          label: `Revenue · ${m.anchorLabel}`,
          value: p ? fmt(p.revenue) : "—",
          sub:
            p && q && q.revenue > 0
              ? `${Math.round(((p.revenue - q.revenue) / q.revenue) * 100) >= 0 ? "+" : ""}${Math.round(((p.revenue - q.revenue) / q.revenue) * 100)}% vs ${m.prevLabel}`
              : `${p?.revenueTxns ?? 0} sales vouchers`,
          accent: p && q && p.revenue < q.revenue ? "amber" : "green",
        },
        {
          label: "Gross margin",
          value: p ? `${p.grossMarginPct}%` : "—",
          sub: p ? `gross profit ${sfmt(p.grossProfit)}` : "no data",
          accent: "neutral",
        },
        {
          label: "Net profit",
          value: p ? sfmt(p.netProfit) : "—",
          sub: p ? `${p.netMarginPct}% net margin` : "no data",
          accent: p && p.netProfit < 0 ? "red" : "green",
        },
        {
          label: "Working capital",
          value: m.workingCapital !== null ? sfmt(m.workingCapital) : "—",
          sub: m.cash ? `cash & bank ${fmt(m.cash.total)}` : undefined,
          accent: m.workingCapital !== null && m.workingCapital < 0 ? "red" : "green",
        },
      ],
    },
    {
      kind: "table",
      title: `P&L bridge — ${m.anchorLabel} vs ${m.prevLabel ?? "prior month"}`,
      columns: ["Line", m.anchorLabel ?? "This month", m.prevLabel ?? "Prior month"],
      numericFrom: 1,
      rows: [
        ["Revenue", p ? fmt(p.revenue) : "—", q ? fmt(q.revenue) : "—"],
        ["COGS (direct)", p ? fmt(p.cogs) : "—", q ? fmt(q.cogs) : "—"],
        ["Gross profit", p ? sfmt(p.grossProfit) : "—", q ? sfmt(q.grossProfit) : "—"],
        ["Indirect expenses", p ? fmt(p.indirectExpenses) : "—", q ? fmt(q.indirectExpenses) : "—"],
        ["Net profit", p ? sfmt(p.netProfit) : "—", q ? sfmt(q.netProfit) : "—"],
        ["Gross margin", p ? `${p.grossMarginPct}%` : "—", q ? `${q.grossMarginPct}%` : "—"],
      ],
    },
  ];

  const bookLines: string[] = [];
  if (t) bookLines.push(`Trailing 12 months: revenue ${fmt(t.revenue)} · gross margin ${t.grossMarginPct}% · net ${sfmt(t.netProfit)} across ${t.revenueTxns.toLocaleString("en-IN")} sales vouchers.`);
  if (m.monthlySeries.length) bookLines.push(`Revenue trend: ${m.monthlySeries.map((s) => `${s.label.split(" ")[0].slice(0, 3)} ${fmt(s.total)}`).join(" → ")}.`);
  if (m.receivables && m.payables) bookLines.push(`Receivables ${fmt(m.receivables.total)} across ${m.receivables.parties} parties (largest ${shortName(m.receivables.top[0]?.party_name ?? "—")} ${fmt(m.receivables.top[0]?.outstanding_amount ?? 0)}) · payables ${fmt(m.payables.total)} across ${m.payables.parties} creditors (largest ${shortName(m.payables.top[0]?.party_name ?? "—")} ${fmt(m.payables.top[0]?.outstanding_amount ?? 0)}).`);
  if (m.flow90) bookLines.push(`Cash flow, 90 days to ${m.anchorLabel}: ${fmt(m.flow90.receipts)} in · ${fmt(m.flow90.payments)} out — net ${sfmt(m.flow90.net)}.`);
  if (bookLines.length) sections.push({ kind: "bullets", title: "What the books show", items: bookLines });

  if (m.topCustomers.length) {
    sections.push({
      kind: "table",
      title: "Top customers — trailing 12 months",
      columns: ["Customer", "Sales", "Invoices"],
      numericFrom: 1,
      rows: m.topCustomers.map((c) => [shortName(c.party_name), fmt(c.total_sales), String(c.invoice_count)]),
    });
  }

  if (m.commentary) {
    sections.push({ kind: "heading", text: `Management commentary — ${m.commentary.model} · Amazon Bedrock` });
    for (const para of m.commentary.text.split(/\n{1,}/).filter((x) => x.trim())) {
      sections.push({ kind: "para", text: para.trim() });
    }
  } else {
    sections.push({
      kind: "callout",
      tone: "amber",
      title: "AI commentary unavailable this run",
      lines: ["The model was throttled or unreachable — the figures above stand on their own. Re-run to retry."],
    });
  }

  sections.push({
    kind: "callout",
    tone: "green",
    title: "Live numbers, really",
    lines: [
      `Read at ${m.generatedAt} via Riko's AWS data plane — API Gateway → Lambda rpc-api → RDS (the migrated copy of the Tally books).`,
      `Commentary path: POST /chat/bedrock-chat${m.commentary ? ` · model ${m.commentary.model} (${Math.round(m.commentary.ms / 100) / 10}s${m.commentary.reasoning ? `, reasoning trace ${m.commentary.reasoning.length.toLocaleString("en-IN")} chars — preserved in the downloaded report` : ""})` : ""}.`,
      "Download in the footer gives you the filed copy (.doc) with the full appendix.",
    ],
  });
  if (m.errors.length) {
    sections.push({ kind: "callout", tone: "red", title: `Partial read (${m.errors.length})`, lines: m.errors.slice(0, 3) });
  }
  sections.push({
    kind: "signoff",
    text: `Prepared by Riko at ${m.generatedAt} from the live read-only AWS copy of ${m.companyName}'s Tally data. Reviewer required before this goes to the partners.`,
  });
  return sections;
}

/* ── Bespoke documents for the high-traffic docx outputs ───────── */
const DOCX_DOCS: Record<string, (job: Job) => Section[]> = {
  "daily-founder-briefing": (job) => {
    const live = getLiveBriefing(job.id);
    if (live) return liveBriefingDoc(live);
    return mockFounderBriefing(job);
  },

  "monthly-mis": (job) => {
    const live = getLiveMis(job.id);
    if (live) return liveMisDoc(live);
    return mockMonthlyMis(job);
  },
};

function mockMonthlyMis(job: Job): Section[] {
  return [
    { kind: "para", text: `The ${period(job)} numbers for ${job.client_name}, with the one-line read first: revenue grew but the month went EBITDA-negative because marketing outran contribution. Detail and tie-outs are in the workbook; this is the founder's read.` },
    {
      kind: "kpis",
      items: [
        { label: "Net revenue", value: "₹59.08L", sub: "+8% MoM", accent: "green" },
        { label: "Gross margin", value: "73.5%", sub: "₹43.40L", accent: "neutral" },
        { label: "CM2", value: "15.4%", sub: "₹9.10L · −220 bps", accent: "amber" },
        { label: "EBITDA", value: "−₹20.40L", sub: "swung negative", accent: "red" },
      ],
    },
    {
      kind: "table",
      title: "P&L bridge (₹ lakh)",
      columns: ["Line", "This month", "Last month", "Δ"],
      numericFrom: 1,
      rows: [
        ["Net revenue", "59.08", "54.71", "+4.37"],
        ["Gross profit", "43.40", "40.18", "+3.22"],
        ["Marketing + S&D", "26.30", "18.65", "+7.65"],
        ["CM2", "9.10", "12.41", "−3.31"],
        ["Fixed overheads", "29.50", "29.10", "+0.40"],
        ["EBITDA", "−20.40", "−16.69", "−3.71"],
      ],
    },
    {
      kind: "bullets",
      title: "What moved",
      items: [
        "Marketing grew 41% MoM while revenue grew 8% — the entire CM2 compression is the Holi Edition launch push on Meta + Amazon.",
        "Three new D2C SKUs added ₹4.2L revenue but ₹6.8L COGS (low first-batch yield). Expect this to normalise from June.",
        "Tie-out to the trial balance is clean (delta ₹0). No M-1 / foreign-tax adjustments this month.",
      ],
    },
    {
      kind: "callout",
      tone: "amber",
      title: "The decision this surfaces",
      lines: [
        "At ₹26.3L/month, marketing payback is the question that decides the quarter.",
        "Riko can run a Cash Runway Scenario on a −20% / −50% ad pullback before you commit June's budget.",
      ],
    },
    { kind: "signoff", text: "Workbook has the full statements, SKU-level margin, and tie-outs. This memo is the 3-minute version for the board pack." },
  ];
}

/* Remaining bespoke documents (simulated). */
const DOCX_DOCS_STATIC: Record<string, (job: Job) => Section[]> = {
  "monthly-receivables-dunning": (job) => [
    { kind: "para", text: `Receivables for ${job.client_name} as of ${period(job)}: ₹2.4Cr outstanding across 47 parties. Riko drafted reminders for the 23 parties past 30 days; the escalations that need a human are flagged below.` },
    {
      kind: "kpis",
      items: [
        { label: "Total outstanding", value: "₹2.40Cr", sub: "47 parties", accent: "neutral" },
        { label: "Overdue >90d", value: "₹38.6L", sub: "5 parties", accent: "red" },
        { label: "Reminders drafted", value: "23", sub: "Friendly → Final", accent: "blue" },
        { label: "DSO", value: "49 days", sub: "−9 vs last month", accent: "green" },
      ],
    },
    {
      kind: "table",
      title: "Escalations that need your call",
      columns: ["Party", "Amount", "Age", "Suggested move"],
      numericFrom: 1,
      rows: [
        ["Maharashtra-Pune-Premium", "₹12.0L", "91 days", "Call today — just tipped 91+"],
        ["Smytten", "₹8.84L", "76 days", "Promise broken 24 May — Final tone"],
        ["LLC Olimpiya", "₹4.52L", "63 days", "Export party — confirm LUT / payment terms"],
      ],
    },
    {
      kind: "bullets",
      title: "What Riko already handled",
      items: [
        "18 Friendly + Firm reminders queued on approved WhatsApp + email templates (no bespoke text — all template-bound).",
        "Receipts auto-matched against 4 parties from the bank feed; ₹5.7L cleared without a reminder.",
        "Two parties moved buckets this week — flagged in the workbook's MOVEMENT tab.",
      ],
    },
    {
      kind: "callout",
      tone: "blue",
      title: "Next step",
      lines: [
        "Approve the 23 drafted reminders in one pass, then call the 3 escalations above.",
        "Riko will re-score the book after this cycle and re-run next month on schedule.",
      ],
    },
    { kind: "signoff", text: "The workbook has the full aged-debtors ledger, per-party history, and the drafted message text for each reminder." },
  ],

  "top-customer-health-scan": (job) => [
    { kind: "para", text: `Your top 20 customers for ${job.client_name}, ranked and scored for ${period(job)}. The point of this page is the call list: who to talk to this week, and why.` },
    {
      kind: "kpis",
      items: [
        { label: "Revenue (top 20)", value: "₹2.18Cr", sub: "78% of total", accent: "neutral" },
        { label: "At churn risk", value: "4 customers", sub: "₹19.4L LTV at risk", accent: "red" },
        { label: "Upsell headroom", value: "₹14.2L", sub: "6 under-served", accent: "green" },
        { label: "Avg AOV trend", value: "+6%", sub: "QoQ", accent: "blue" },
      ],
    },
    {
      kind: "actions",
      title: "Call this week",
      items: [
        { title: "Nykaa E-Retail — re-engage", detail: "Orders down 32% WoW after 18 months of growth. Worth a relationship call before it's a churn.", impact: "₹4.8L LTV", urgency: "red" },
        { title: "Website D2C cohort — upsell", detail: "High repeat rate, low AOV. A bundle offer fits the FY23 Q1 cohort.", impact: "+₹3.1L", urgency: "green" },
        { title: "Paytm Mall — win back", detail: "No order since 20 Feb. One targeted discount could reactivate.", impact: "₹1.2L", urgency: "amber" },
      ],
    },
    {
      kind: "table",
      title: "Top 5 by revenue",
      columns: ["Customer", "Revenue", "Orders", "Last order", "Signal"],
      numericFrom: 1,
      rows: [
        ["Amazon Seller Central", "₹28.5L", "298", "30 Mar", "Healthy"],
        ["Website D2C", "₹32.2L", "821", "31 Mar", "Upsell"],
        ["Nykaa E-Retail", "₹32.4L", "142", "28 Mar", "At risk"],
        ["Flipkart Marketplace", "₹19.8L", "187", "29 Mar", "Healthy"],
        ["Paytm Mall", "₹8.9L", "62", "20 Feb", "Win back"],
      ],
    },
    { kind: "signoff", text: "The workbook ranks all 20 with churn-risk scores, LTV opportunity, and a suggested next action per customer." },
  ],

  "weekly-sales-pulse": (job) => [
    { kind: "para", text: `The week's sales pulse for ${job.client_name}, ${period(job)}. One screen: are we on track, what moved, and what to watch.` },
    {
      kind: "kpis",
      items: [
        { label: "Revenue MTD", value: "₹59.08L", sub: "vs plan ₹62L", accent: "amber" },
        { label: "WoW", value: "+4%", sub: "week on week", accent: "green" },
        { label: "Gross margin", value: "73.5%", sub: "stable", accent: "neutral" },
        { label: "Anomalies", value: "3", sub: "flagged below", accent: "red" },
      ],
    },
    {
      kind: "bullets",
      title: "What moved this week",
      items: [
        "D2C up 15% on the Holi Edition push; B2B offline down 22% (one large reorder slipped to next week).",
        "Vetiver returns rate spiked 2% → 8% — QA flag raised, batch under review.",
        "Tracking 12% below the May plan with 5 days left; a Forecast Update will tell you if it's recoverable.",
      ],
    },
    { kind: "signoff", text: "Sent Friday 5 PM. Reply in chat to drill into any channel or SKU." },
  ],
};

/* ── Generic outline so even non-bespoke docx read as full documents ─ */
const DOCX_OUTLINE: Record<string, string[]> = {
  "channel-performance-memo": [
    "Per-channel revenue, margin, and growth for the month (D2C, marketplace, B2B).",
    "Marketplace commissions netted out so the contribution comparison is like-for-like.",
    "The channel Riko would lean into next month, and why.",
  ],
  "dead-stock-liquidation": [
    "Every SKU with 90+ days of no movement, ranked by capital locked.",
    "A proposed action per SKU: liquidate at a target discount, bundle, donate, or write off.",
    "Estimated cash recovery and the weeks-to-clear for the plan.",
  ],
  "voucher-anomaly-scan": [
    "Duplicates (same party + amount within 7 days), per-party outliers (>2σ), and missing-GST flags.",
    "The rule that fired for each flag, so you can judge it fast.",
    "What Riko suppressed (already-reviewed entries) and why.",
  ],
  "report-consistency-audit": [
    "Lines where the P&L and the MIS disagree beyond the ₹25K threshold.",
    "Which source Riko trusts for each line, and the reason.",
    "What to fix before the board pack so the two tie out.",
  ],
};

function genericSections(job: Job): Section[] {
  const proc = getProcedure(job.procedure_slug);
  const out: Section[] = [];
  out.push({
    kind: "para",
    text:
      job.summary_paragraph ??
      `Riko prepared the ${proc?.name ?? job.procedure_name} for ${job.client_name}, ${period(job)}. This document is the readable summary; the workbook (if any) carries the full detail and tie-outs.`,
  });
  if (job.key_results && job.key_results.length) {
    out.push({
      kind: "kpis",
      items: job.key_results.slice(0, 4).map((k) => ({ label: k.label, value: k.value })),
    });
  }
  const outline = DOCX_OUTLINE[job.procedure_slug];
  if (outline) out.push({ kind: "bullets", title: "What's in this document", items: outline });
  if (job.findings_paragraphs && job.findings_paragraphs.length) {
    out.push({ kind: "heading", text: "Notable findings" });
    for (const p of job.findings_paragraphs) out.push({ kind: "para", text: p });
  }
  out.push({
    kind: "callout",
    tone: "blue",
    title: "Recommended next steps",
    lines: [
      "Review the figures above against your read of the month.",
      "Action anything flagged, or ask Riko in chat to drill into a specific line.",
      proc ? `Re-run the ${proc.name} next period to keep this current.` : "Re-run next period to keep this current.",
    ],
  });
  out.push({ kind: "signoff", text: "Prepared by Riko from the latest Tally sync. Reviewer required before anything posts." });
  return out;
}

/* ── Section renderers ─────────────────────────────────────────── */
function KpiGrid({ items }: { items: Extract<Section, { kind: "kpis" }>["items"] }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 my-4">
      {items.map((k) => (
        <div
          key={k.label}
          className="rounded-md p-2.5"
          style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)", borderTop: `2px solid ${TONE_VAR[k.accent ?? "neutral"]}` }}
        >
          <p className="text-[9.5px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-4)" }}>{k.label}</p>
          <p className="text-[16px] font-bold tabular-nums leading-tight mt-0.5" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>{k.value}</p>
          {k.sub && <p className="text-[9.5px] mt-0.5" style={{ color: "var(--text-3)" }}>{k.sub}</p>}
        </div>
      ))}
    </div>
  );
}

function ActionList({ items, title }: Extract<Section, { kind: "actions" }>) {
  return (
    <div className="my-4">
      {title && <h2 className="text-[13px] font-bold mb-2" style={{ color: "var(--text-1)" }}>{title}</h2>}
      <div className="flex flex-col gap-1.5">
        {items.map((a, i) => (
          <div key={i} className="rounded-md p-2.5 flex gap-2.5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
            <span className="text-[12px] font-bold tabular-nums flex-shrink-0 w-4" style={{ color: TONE_VAR[a.urgency ?? "blue"] }}>{i + 1}</span>
            <div className="flex-1 min-w-0">
              <div className="flex items-start justify-between gap-2">
                <p className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>{a.title}</p>
                {a.impact && (
                  <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded-full flex-shrink-0 whitespace-nowrap" style={{ color: TONE_VAR[a.urgency ?? "blue"], background: `color-mix(in srgb, ${TONE_VAR[a.urgency ?? "blue"]} 12%, transparent)` }}>{a.impact}</span>
                )}
              </div>
              <p className="text-[11px] mt-0.5 leading-snug" style={{ color: "var(--text-3)" }}>{a.detail}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function DocTable({ columns, rows, title, numericFrom }: Extract<Section, { kind: "table" }>) {
  return (
    <div className="my-4">
      {title && <h2 className="text-[13px] font-bold mb-2" style={{ color: "var(--text-1)" }}>{title}</h2>}
      <table className="w-full text-[11px]" style={{ borderCollapse: "collapse" }}>
        <thead>
          <tr style={{ color: "var(--text-4)", borderBottom: "1px solid var(--border)" }}>
            {columns.map((c, i) => (
              <th key={c} className={`font-medium py-1.5 ${numericFrom !== undefined && i >= numericFrom ? "text-right px-2" : "text-left pr-2"}`}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={ri} style={{ borderBottom: "1px solid var(--border)", color: "var(--text-2)" }}>
              {r.map((cell, ci) => (
                <td key={ci} className={`py-1.5 ${numericFrom !== undefined && ci >= numericFrom ? "text-right px-2 tabular-nums" : "pr-2"}`} style={ci === 0 ? { color: "var(--text-1)" } : undefined}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Callout({ tone, title, lines }: Extract<Section, { kind: "callout" }>) {
  const c = TONE_VAR[tone];
  return (
    <div className="rounded-md p-3 my-4" style={{ background: `color-mix(in srgb, ${c} 6%, transparent)`, border: `1px solid color-mix(in srgb, ${c} 26%, transparent)` }}>
      <p className="text-[10px] uppercase tracking-wider font-bold mb-1.5" style={{ color: c }}>{title}</p>
      <ul className="text-[11.5px] leading-relaxed pl-4 flex flex-col gap-0.5" style={{ color: "var(--text-2)" }}>
        {lines.map((l, i) => <li key={i} style={{ listStyle: "disc" }}>{l}</li>)}
      </ul>
    </div>
  );
}

export function DocxDocument({ job, editing = false }: { job: Job; editing?: boolean }) {
  const sections =
    (DOCX_DOCS[job.procedure_slug] ?? DOCX_DOCS_STATIC[job.procedure_slug])?.(job) ??
    genericSections(job);

  return (
    <article
      {...(editing ? { contentEditable: true, suppressContentEditableWarning: true, spellCheck: false } : {})}
      className="max-w-2xl mx-auto p-6 sm:p-8 my-6 rounded"
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
        ...(editing ? { outline: "1.5px dashed color-mix(in srgb, var(--green) 50%, transparent)", outlineOffset: 4, cursor: "text" } : {}),
      }}
    >
      <p className="text-[10px] uppercase tracking-wider font-semibold mb-1" style={{ color: "var(--text-4)" }}>
        Riko Procedures · {job.procedure_name}
      </p>
      <h1 className="text-[20px] font-bold leading-tight mb-1" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>
        {job.client_name} · {period(job)}
      </h1>
      <p className="text-[10.5px] mb-5" style={{ color: "var(--text-3)" }}>
        Prepared by Riko · Reviewer required · {job.age}
      </p>

      {job.assumptions && job.assumptions.length > 0 && (
        <div className="rounded p-3 mb-5" style={{ background: "color-mix(in srgb, var(--blue) 6%, transparent)", border: "1px solid color-mix(in srgb, var(--blue) 22%, transparent)" }}>
          <p className="text-[10px] uppercase tracking-wider font-bold mb-1.5" style={{ color: "var(--blue)" }}>Here&apos;s what I assumed</p>
          <ul className="text-[11px] leading-relaxed pl-4" style={{ color: "var(--text-2)" }}>
            {job.assumptions.map((a, i) => <li key={i} style={{ listStyle: "disc" }}>{a}</li>)}
          </ul>
        </div>
      )}

      {sections.map((s, i) => {
        switch (s.kind) {
          case "para":
            return <p key={i} className="text-[12.5px] leading-relaxed mb-3" style={{ color: "var(--text-2)" }}>{s.text}</p>;
          case "heading":
            return <h2 key={i} className="text-[14px] font-bold mt-5 mb-2" style={{ color: "var(--text-1)" }}>{s.text}</h2>;
          case "kpis":
            return <KpiGrid key={i} items={s.items} />;
          case "actions":
            return <ActionList key={i} {...s} />;
          case "table":
            return <DocTable key={i} {...s} />;
          case "callout":
            return <Callout key={i} {...s} />;
          case "bullets":
            return (
              <div key={i} className="my-4">
                {s.title && <h2 className="text-[13px] font-bold mb-2" style={{ color: "var(--text-1)" }}>{s.title}</h2>}
                <ul className="text-[12px] leading-relaxed pl-4 flex flex-col gap-1" style={{ color: "var(--text-2)" }}>
                  {s.items.map((it, j) => <li key={j} style={{ listStyle: "disc" }}>{it}</li>)}
                </ul>
              </div>
            );
          case "signoff":
            return (
              <p key={i} className="text-[10.5px] italic mt-5 pt-4" style={{ color: "var(--text-4)", borderTop: "1px solid var(--border)" }}>{s.text}</p>
            );
        }
      })}
    </article>
  );
}
