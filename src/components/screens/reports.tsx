"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  FileSpreadsheet,
  Download,
  Clock,
  MessageCircle,
  Check,
  BarChart3,
  Radio,
  Info,
} from "lucide-react";
import { R, K, fL, fCr, RECEIVABLES } from "@/lib/data";
import { ComplianceCalendar } from "@/components/ui/compliance-calendar";
import { AgentInResidence } from "@/components/screens-shared/agent-in-residence";
import { useReportsData, type ReportsData } from "@/lib/reports-live";

/* ── Report template data ── */
const REPORT_TEMPLATES = [
  {
    id: "mis",
    emoji: "📋",
    name: "Monthly MIS Report",
    desc: "Complete financial snapshot for your CA",
    audience: "CA → Client",
    formats: ["PDF", "Excel", "WhatsApp"],
    lastDelivered: "4h ago",
    freshness: "fresh" as const,
    schedule: "Monthly · 1st",
  },
  {
    id: "pnl",
    emoji: "📊",
    name: "P&L Deep Dive",
    desc: "Revenue to net result with expense composition",
    audience: "Founder/CFO",
    formats: ["PDF", "Excel"],
    lastDelivered: "1d ago",
    freshness: "fresh" as const,
    schedule: "On demand",
  },
  {
    id: "receivables",
    emoji: "📥",
    name: "Receivables Report",
    desc: "Who owes you, ranked by amount",
    audience: "Sales/Ops",
    formats: ["Excel", "PDF", "WhatsApp"],
    lastDelivered: "3d ago",
    freshness: "ageing" as const,
    schedule: "Weekly · Monday",
  },
  {
    id: "investor",
    emoji: "🚀",
    name: "Investor Update",
    desc: "Headline metrics for investor communication",
    audience: "Founder → Investors",
    formats: ["PDF", "PPTX"],
    lastDelivered: "12d ago",
    freshness: "stale" as const,
    schedule: "Quarterly",
  },
  {
    id: "gst",
    emoji: "🏛️",
    name: "GST Summary",
    desc: "ITC reconciliation and filing readiness",
    audience: "CA/Compliance",
    formats: ["PDF", "Excel"],
    lastDelivered: "7d ago",
    freshness: "ageing" as const,
    schedule: "Monthly · 10th",
  },
  {
    id: "board",
    emoji: "🎯",
    name: "Board Deck",
    desc: "Quarterly board review with financials",
    audience: "Founder → Board",
    formats: ["PDF", "PPTX"],
    lastDelivered: "32d ago",
    freshness: "stale" as const,
    schedule: "Quarterly",
  },
];

const FRESHNESS_META: Record<
  "fresh" | "ageing" | "stale",
  { color: string; label: string }
> = {
  fresh: { color: "var(--green)", label: "Fresh" },
  ageing: { color: "var(--orange)", label: "Ageing" },
  stale: { color: "var(--red)", label: "Stale" },
};

const FORMAT_COLORS: Record<string, string> = {
  PDF: "var(--red)",
  Excel: "var(--green)",
  WhatsApp: "#25D366",
  PPTX: "var(--orange)",
};

/* ════════════════════════════════════════════════════════
   Live helpers — formatting + shared light-theme UI bits.
   Every figure below comes from reports-live (real RPCs);
   nothing here is computed by hand.
   ════════════════════════════════════════════════════════ */
function money(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return "—";
  const s = n < 0 ? "-" : "";
  const a = Math.abs(n);
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(2)}Cr`;
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(2)}L`;
  return `${s}₹${Math.round(a).toLocaleString("en-IN")}`;
}
function pct(n: number | null | undefined, dp = 1): string {
  if (n == null || Number.isNaN(n)) return "—";
  return `${n.toFixed(dp)}%`;
}
function monthLabel(raw: string): string {
  const m = raw?.match(/^(\d{4})-(\d{1,2})/);
  if (m) {
    const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1];
    return `${mon} ${m[1]}`;
  }
  return raw || "—";
}
function windowLabel(rep: ReportsData): string {
  if (!rep.windowFrom || !rep.windowTo) return "live books";
  const d = (iso: string) => {
    const m = iso.match(/^(\d{4})-(\d{2})/);
    if (!m) return iso;
    const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1];
    return `${mon} ${m[1]}`;
  };
  return `${d(rep.windowFrom)} – ${d(rep.windowTo)}`;
}

/** Honest "no source" panel — shown when a section has no live RPC. */
function NaPanel({ title, reason }: { title: string; reason: string }) {
  return (
    <div className="rounded-lg p-4" style={{ background: "#fffbeb", border: "1px solid #fde68a" }}>
      <div className="flex items-start gap-2">
        <Info size={15} style={{ color: "#b45309", marginTop: 1, flexShrink: 0 }} />
        <div>
          <p className="text-xs font-bold" style={{ color: "#92400e" }}>{title}</p>
          <p className="text-[11px] mt-0.5" style={{ color: "#b45309" }}>{reason}</p>
        </div>
      </div>
    </div>
  );
}

/** Marks hand-written narrative the founder must edit before sending. */
function EditorialNote() {
  return (
    <p className="text-[10px] italic" style={{ color: "#9ca3af" }}>
      Draft narrative — Riko doesn&rsquo;t auto-write these from data. Numbers above are live; edit the talking points before sending.
    </p>
  );
}

function LivePreviewHeader({ rep, title }: { rep: ReportsData; title: string }) {
  return (
    <div className="text-center py-5 border-b" style={{ borderColor: "#e5e7eb" }}>
      <p className="text-xs uppercase tracking-widest text-gray-400 mb-2">{title}</p>
      <span
        className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full"
        style={{ color: "#15803d", background: "#dcfce7" }}
      >
        <Radio size={9} /> Live from your Tally
      </span>
      <p className="text-xs text-gray-500 mt-2">Books window: {windowLabel(rep)}</p>
    </div>
  );
}

function LoadingPreview() {
  return (
    <div className="flex flex-col items-center justify-center py-12">
      <span className="inline-block w-5 h-5 rounded-full border-2 border-gray-300 border-t-transparent animate-spin" />
      <p className="text-xs text-gray-400 mt-3">Reading your live books…</p>
    </div>
  );
}

/* ════════════════════════════════════════════════════════
   LIVE previews (rendered when live mode is on)
   ════════════════════════════════════════════════════════ */
function MISLive({ rep }: { rep: ReportsData }) {
  const p = rep.pnl;
  if (!p) return <NaPanel title="P&L not available" reason="The profit-and-loss function returned no rows for this window." />;
  const plRows = [
    { label: "Revenue", value: money(p.revenue), bold: true },
    { label: "COGS", value: money(p.cogs), bold: false },
    { label: "Gross Profit", value: `${money(p.grossProfit)} (${pct(p.grossMarginPct)})`, bold: true, color: p.grossProfit >= 0 ? "#16a34a" : "#dc2626" },
    { label: "Indirect Expenses (OpEx)", value: money(p.indirectExpenses), bold: false },
    { label: "Net Result", value: `${money(p.netProfit)} (${pct(p.netMarginPct)})`, bold: true, color: p.netProfit >= 0 ? "#16a34a" : "#dc2626" },
  ];
  return (
    <div className="space-y-6">
      <LivePreviewHeader rep={rep} title="Monthly MIS Report" />
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-3">P&amp;L Summary</p>
        <table className="w-full text-sm">
          <tbody>
            {plRows.map((row) => (
              <tr key={row.label} className="border-b" style={{ borderColor: "#f3f4f6" }}>
                <td className="py-2 text-gray-700" style={{ fontWeight: row.bold ? 600 : 400 }}>{row.label}</td>
                <td className="py-2 text-right font-mono" style={{ fontWeight: row.bold ? 700 : 400, color: row.color || "#374151" }}>{row.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-3">Key Ratios</p>
        <div className="grid grid-cols-2 gap-2 mb-2">
          <div className="rounded-lg px-3 py-2 text-center bg-gray-50 border border-gray-100">
            <p className="text-[10px] text-gray-400 uppercase">Gross Margin</p>
            <p className="text-sm font-bold text-gray-900 mt-0.5">{pct(p.grossMarginPct)}</p>
          </div>
          <div className="rounded-lg px-3 py-2 text-center bg-gray-50 border border-gray-100">
            <p className="text-[10px] text-gray-400 uppercase">DSO (days)</p>
            <p className="text-sm font-bold text-gray-900 mt-0.5">{rep.dsoDays != null ? `${Math.round(rep.dsoDays)}d` : "—"}</p>
          </div>
        </div>
        <p className="text-[10px] text-gray-400">Current Ratio, Quick Ratio and the cash-conversion cycle need a balance sheet, which isn&rsquo;t in the gateway yet.</p>
      </div>
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-3">GST Overview</p>
        <NaPanel title="GST data not connected" reason="The GST bifurcation function isn't exposed on the gateway yet, so ITC / liability can't be shown from live data." />
      </div>
    </div>
  );
}

function PnLLive({ rep }: { rep: ReportsData }) {
  const p = rep.pnl;
  if (!p) return <NaPanel title="P&L not available" reason="The profit-and-loss function returned no rows for this window." />;
  const topExp = rep.expenseLedgers.slice(0, 5);
  const steps = [
    { label: "Revenue", value: p.revenue, color: "#22c55e" },
    { label: "(-) COGS", value: -p.cogs, color: "#94a3b8" },
    { label: "= Gross Profit", value: p.grossProfit, color: p.grossProfit >= 0 ? "#22c55e" : "#ef4444" },
    ...topExp.map((e, i) => ({ label: `(-) ${e.ledger_name}`, value: -e.total_amount, color: i === 0 ? "#f97316" : "#94a3b8" })),
    { label: "= Net Result", value: p.netProfit, color: p.netProfit >= 0 ? "#22c55e" : "#ef4444" },
  ];
  const maxVal = Math.max(...steps.map((s) => Math.abs(s.value)), 1);
  return (
    <div className="space-y-4">
      <LivePreviewHeader rep={rep} title="P&L Deep Dive" />
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-3">
          Revenue &rarr; Net (top {topExp.length} expense heads)
        </p>
        <div className="space-y-2">
          {steps.map((step, i) => {
            const w = (Math.abs(step.value) / maxVal) * 100;
            return (
              <div key={`${step.label}-${i}`} className="flex items-center gap-3">
                <span className="text-[11px] w-40 flex-shrink-0 text-gray-600 text-right truncate" title={step.label}>{step.label}</span>
                <div className="flex-1 h-5 bg-gray-50 rounded overflow-hidden">
                  <div className="h-full rounded transition-all" style={{ width: `${w}%`, background: step.color }} />
                </div>
                <span className="text-[11px] font-mono text-gray-700 w-20 text-right flex-shrink-0">{money(step.value)}</span>
              </div>
            );
          })}
        </div>
        {!topExp.length && (
          <p className="text-[10px] text-gray-400 mt-2">Per-ledger expense breakdown returned no rows; showing revenue/COGS/net only.</p>
        )}
      </div>
    </div>
  );
}

function ReceivablesLive({ rep }: { rep: ReportsData }) {
  const rows = rep.receivablesTop;
  if (!rows.length) return <NaPanel title="No receivables" reason="The receivables ledger returned no outstanding parties for this company." />;
  return (
    <div className="space-y-4">
      <LivePreviewHeader rep={rep} title="Receivables Report" />
      <div>
        <div className="flex items-center justify-between mb-3">
          <p className="text-xs font-bold uppercase tracking-wider text-gray-500">Top {rows.length} Outstanding</p>
          <p className="text-[11px] text-gray-500">Total: <span className="font-mono font-semibold text-gray-800">{money(rep.receivablesTotal)}</span></p>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-gray-400 text-[11px]">
              <th className="text-left py-2 font-medium">#</th>
              <th className="text-left py-2 font-medium">Party</th>
              <th className="text-right py-2 font-medium">Outstanding</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.name} className="border-b" style={{ borderColor: "#f3f4f6" }}>
                <td className="py-2 text-gray-400 text-xs">{i + 1}</td>
                <td className="py-2 text-gray-700 text-xs">{r.name}</td>
                <td className="py-2 text-right font-mono text-gray-900 text-xs font-medium">{money(r.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-[10px] text-gray-400 mt-2">Aging (days) and priority aren&rsquo;t in the receivables-ledger feed, so they&rsquo;re omitted here.</p>
      </div>
    </div>
  );
}

function InvestorLive({ rep }: { rep: ReportsData }) {
  const p = rep.pnl;
  const metrics = [
    {
      label: rep.latestMonth ? `Revenue (${monthLabel(rep.latestMonth.label)})` : "Revenue (latest mo)",
      value: money(rep.latestMonth?.revenue ?? null),
      color: "#16a34a",
      sub: rep.latestMonth?.momPct != null ? `MoM ${rep.latestMonth.momPct >= 0 ? "+" : ""}${rep.latestMonth.momPct.toFixed(0)}%` : "",
    },
    {
      label: "Monthly Burn",
      value: rep.burnMonthly != null ? `${money(Math.abs(rep.burnMonthly))}/mo` : "—",
      color: rep.burnMonthly != null && rep.burnMonthly < 0 ? "#ef4444" : "#16a34a",
      sub: rep.burnMonthly != null && rep.burnMonthly >= 0 ? "cash-positive" : "avg net cash",
    },
    {
      label: "Runway",
      value: rep.runwayMonths != null ? `${rep.runwayMonths.toFixed(1)} mo` : "n/a",
      color: rep.runwayMonths != null && rep.runwayMonths < 6 ? "#ef4444" : "#16a34a",
      sub: rep.runwayMonths == null ? "not burning" : "at recent burn",
    },
    { label: "Gross Margin", value: pct(p?.grossMarginPct), color: "#16a34a", sub: "this window" },
  ];
  return (
    <div className="space-y-6">
      <LivePreviewHeader rep={rep} title="Investor Update" />
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-3">Key Metrics</p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {metrics.map((m) => (
            <div key={m.label} className="rounded-lg px-3 py-3 bg-gray-50 border border-gray-100">
              <p className="text-[10px] text-gray-400 uppercase tracking-wider">{m.label}</p>
              <p className="text-base font-bold mt-1" style={{ color: m.color, fontFamily: "'Space Grotesk', sans-serif" }}>{m.value}</p>
              <p className="text-[10px] text-gray-500 mt-0.5">{m.sub}</p>
            </div>
          ))}
        </div>
      </div>
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-2">Narrative</p>
        <div className="rounded-lg p-4 space-y-2" style={{ background: "#f9fafb", border: "1px dashed #d1d5db" }}>
          <p className="text-sm text-gray-600">Highlights, challenges and the ask go here.</p>
          <EditorialNote />
        </div>
      </div>
    </div>
  );
}

function BoardLive({ rep }: { rep: ReportsData }) {
  const p = rep.pnl;
  const prev = rep.pnlPrev;
  const delta = (cur: number, old: number) => (old !== 0 ? ((cur - old) / Math.abs(old)) * 100 : null);
  const yoy = p && prev
    ? [
        { label: "Revenue", cur: p.revenue, old: prev.revenue },
        { label: "Gross Profit", cur: p.grossProfit, old: prev.grossProfit },
        { label: "Net Result", cur: p.netProfit, old: prev.netProfit },
      ]
    : [];
  return (
    <div className="space-y-5">
      <div className="text-center rounded-lg py-7" style={{ background: "linear-gradient(135deg, #111827, #374151)", color: "#fff" }}>
        <p className="text-[10px] uppercase tracking-widest opacity-70 mb-2">Board Review</p>
        <p className="text-lg font-bold">Financial Review</p>
        <p className="text-xs mt-2 opacity-70">Live books · {windowLabel(rep)}</p>
      </div>

      {/* Financials YoY */}
      <div className="rounded-lg border border-gray-200 p-5">
        <p className="text-sm font-bold text-gray-900 mb-3 pb-2 border-b border-gray-100">Financial Performance — current vs prior 12 months</p>
        {yoy.length ? (
          <table className="w-full text-sm">
            <tbody>
              {yoy.map((row) => {
                const d = delta(row.cur, row.old);
                return (
                  <tr key={row.label} className="border-b" style={{ borderColor: "#f3f4f6" }}>
                    <td className="py-2 text-gray-700 font-medium">{row.label}</td>
                    <td className="py-2 text-right font-mono text-gray-500">{money(row.old)}</td>
                    <td className="py-2 text-right font-mono text-gray-900 font-semibold">{money(row.cur)}</td>
                    <td className="py-2 text-right font-mono font-semibold" style={{ color: d != null && d >= 0 ? "#16a34a" : "#ef4444" }}>
                      {d != null ? `${d >= 0 ? "+" : ""}${d.toFixed(0)}%` : "—"}
                    </td>
                  </tr>
                );
              })}
              <tr>
                <td></td>
                <td className="pt-1 text-right text-[10px] uppercase text-gray-400">Prior 12mo</td>
                <td className="pt-1 text-right text-[10px] uppercase text-gray-400">This 12mo</td>
                <td className="pt-1 text-right text-[10px] uppercase text-gray-400">Δ</td>
              </tr>
            </tbody>
          </table>
        ) : (
          <p className="text-xs text-gray-400">Prior-period P&amp;L still loading…</p>
        )}
      </div>

      {/* Cash & runway */}
      <div className="rounded-lg border border-gray-200 p-5">
        <p className="text-sm font-bold text-gray-900 mb-3 pb-2 border-b border-gray-100">Cash &amp; Runway</p>
        <div className="grid grid-cols-3 gap-2">
          {[
            { label: "Cash on hand", v: money(rep.cash) },
            { label: "Monthly burn", v: rep.burnMonthly != null ? `${money(Math.abs(rep.burnMonthly))}/mo` : "—" },
            { label: "Runway", v: rep.runwayMonths != null ? `${rep.runwayMonths.toFixed(1)} mo` : "not burning" },
          ].map((b) => (
            <div key={b.label} className="rounded-lg px-2 py-2 text-center bg-gray-50 border border-gray-100">
              <p className="text-[10px] text-gray-400 uppercase">{b.label}</p>
              <p className="text-sm font-bold mt-1 text-gray-900">{b.v}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Top customers */}
      <div className="rounded-lg border border-gray-200 p-5">
        <p className="text-sm font-bold text-gray-900 mb-3 pb-2 border-b border-gray-100">Top Customers</p>
        {rep.topCustomers.length ? (
          <div className="space-y-1.5">
            {rep.topCustomers.map((c) => (
              <div key={c.name} className="flex items-center justify-between text-xs">
                <span className="text-gray-700 truncate pr-2">{c.name}</span>
                <span className="font-mono text-gray-900 font-medium flex-shrink-0">{money(c.amount)}</span>
              </div>
            ))}
            <p className="text-[10px] text-gray-400 pt-1">Channel-mix split (marketplace vs D2C) isn&rsquo;t classified in the ledger; showing top customers by sales.</p>
          </div>
        ) : (
          <p className="text-xs text-gray-400">No customer sales rows returned.</p>
        )}
      </div>

      <div className="rounded-lg p-4" style={{ background: "#f9fafb", border: "1px dashed #d1d5db" }}>
        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-1">Strategy &amp; Ask</p>
        <p className="text-sm text-gray-600 mb-2">Strategic priorities and the board ask go here.</p>
        <EditorialNote />
      </div>
    </div>
  );
}

function GstNaLive() {
  return (
    <div className="space-y-4 py-2">
      <NaPanel
        title="GST Summary isn't connected to live data yet"
        reason="The GST bifurcation function (ITC, output liability, filing readiness) exists in the database but isn't exposed on the gateway. Once it's allow-listed, this report fills in automatically — no mock numbers shown in the meantime."
      />
    </div>
  );
}

/* ════════════════════════════════════════════════════════
   MOCK previews — the Vercel (live-off) fallback, unchanged.
   ════════════════════════════════════════════════════════ */
function MISPreview() {
  const plRows = [
    { label: "Revenue", value: "₹9,25,23,800", bold: true },
    { label: "COGS", value: "₹1,61,49,566", bold: false },
    { label: "Gross Profit", value: "₹7,63,74,234 (82.5%)", bold: true, color: "var(--green)" },
    { label: "OpEx", value: "₹9,98,22,195", bold: false },
    { label: "EBITDA", value: "-₹1,74,47,191", bold: true, color: "var(--red)" },
    { label: "Net Loss", value: "-₹2,23,73,444", bold: true, color: "var(--red)" },
  ];
  const ratioCards = [
    { label: "CR", value: "2.60" },
    { label: "QR", value: "0.46" },
    { label: "GM", value: "82.5%" },
    { label: "DSO", value: "3d" },
    { label: "CCC", value: "32d" },
  ];
  return (
    <div className="space-y-6">
      <div className="text-center py-6 border-b" style={{ borderColor: "#e5e7eb" }}>
        <p className="text-xs uppercase tracking-widest text-gray-400 mb-2">Monthly MIS Report</p>
        <p className="text-lg font-bold text-gray-900">Bandra Soap Pvt Ltd</p>
        <p className="text-sm text-gray-500">March 2025</p>
      </div>
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-3">P&L Summary</p>
        <table className="w-full text-sm">
          <tbody>
            {plRows.map((row) => (
              <tr key={row.label} className="border-b" style={{ borderColor: "#f3f4f6" }}>
                <td className="py-2 text-gray-700" style={{ fontWeight: row.bold ? 600 : 400 }}>{row.label}</td>
                <td className="py-2 text-right font-mono" style={{ fontWeight: row.bold ? 700 : 400, color: row.color || "#374151" }}>{row.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-3">Key Ratios</p>
        <div className="grid grid-cols-5 gap-2">
          {ratioCards.map((r) => (
            <div key={r.label} className="rounded-lg px-2 py-2 text-center bg-gray-50 border border-gray-100">
              <p className="text-[10px] text-gray-400 uppercase">{r.label}</p>
              <p className="text-sm font-bold text-gray-900 mt-0.5">{r.value}</p>
            </div>
          ))}
        </div>
      </div>
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-3">GST Overview</p>
        <div className="grid grid-cols-3 gap-3">
          {[
            { label: "ITC Available", value: `₹${fCr(R.gstDr)}Cr` },
            { label: "GST Liability", value: `₹${fCr(R.gstCr)}Cr` },
            { label: "Excess ITC", value: `₹${fL(K.itcEx)}L` },
          ].map((g) => (
            <div key={g.label} className="rounded-lg px-3 py-2 bg-gray-50 border border-gray-100">
              <p className="text-[10px] text-gray-400">{g.label}</p>
              <p className="text-sm font-bold text-gray-900 mt-0.5">{g.value}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function PnLPreview() {
  const steps = [
    { label: "Revenue", value: R.rev, color: "#22c55e" },
    { label: "(-) COGS", value: -R.cogs, color: "#94a3b8" },
    { label: "= Gross Profit", value: R.gp, color: "#22c55e" },
    { label: "(-) Fulfilment", value: -R.ful, color: "#94a3b8" },
    { label: "(-) CAC", value: -R.cac, color: "#f97316" },
    { label: "(-) Marketing", value: -R.mkt, color: "#ef4444" },
    { label: "(-) Employees", value: -R.emp, color: "#94a3b8" },
    { label: "(-) Overheads", value: -R.ovh, color: "#94a3b8" },
    { label: "= EBITDA", value: R.ebitda, color: "#ef4444" },
  ];
  const maxVal = Math.max(...steps.map((s) => Math.abs(s.value)));
  return (
    <div>
      <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-4">P&L Waterfall</p>
      <div className="space-y-2">
        {steps.map((step) => {
          const p = (Math.abs(step.value) / maxVal) * 100;
          return (
            <div key={step.label} className="flex items-center gap-3">
              <span className="text-[11px] w-28 flex-shrink-0 text-gray-600 text-right">{step.label}</span>
              <div className="flex-1 h-5 bg-gray-50 rounded overflow-hidden">
                <div className="h-full rounded transition-all" style={{ width: `${p}%`, background: step.color }} />
              </div>
              <span className="text-[11px] font-mono text-gray-700 w-16 text-right flex-shrink-0">{step.value < 0 ? "-" : ""}{fL(Math.abs(step.value))}L</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ReceivablesPreview() {
  const top5 = RECEIVABLES.slice(0, 5);
  return (
    <div>
      <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-3">Top 5 Outstanding Receivables</p>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-gray-200 text-gray-400 text-[11px]">
            <th className="text-left py-2 font-medium">#</th>
            <th className="text-left py-2 font-medium">Party</th>
            <th className="text-right py-2 font-medium">Amount</th>
            <th className="text-right py-2 font-medium">Days</th>
            <th className="text-center py-2 font-medium">Priority</th>
          </tr>
        </thead>
        <tbody>
          {top5.map((r, i) => (
            <tr key={r.name} className="border-b" style={{ borderColor: "#f3f4f6" }}>
              <td className="py-2 text-gray-400 text-xs">{i + 1}</td>
              <td className="py-2 text-gray-700 text-xs">{r.name}</td>
              <td className="py-2 text-right font-mono text-gray-900 text-xs font-medium">{"₹"}{(r.amount / 1e5).toFixed(1)}L</td>
              <td className="py-2 text-right text-gray-500 text-xs">{r.days}d</td>
              <td className="py-2 text-center">
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded" style={{ background: r.priority === "P1" ? "#fee2e2" : r.priority === "P2" ? "#fef3c7" : "#f3f4f6", color: r.priority === "P1" ? "#dc2626" : r.priority === "P2" ? "#d97706" : "#6b7280" }}>{r.priority}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PlaceholderPreview() {
  return (
    <div className="flex flex-col items-center justify-center py-12">
      <span className="text-4xl mb-3 opacity-50">&#128196;</span>
      <p className="text-sm font-medium text-gray-400">Preview coming soon</p>
      <p className="text-xs text-gray-300 mt-1">This report is being built. Check back shortly.</p>
    </div>
  );
}

/* ═══════════════════════════════════════════
   Reports Screen
   ═══════════════════════════════════════════ */
type ToastState = { visible: boolean; stage: "sending" | "sent"; format: string };

export function ReportsScreen() {
  const [selectedReport, setSelectedReport] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState>({ visible: false, stage: "sending", format: "" });
  const rep = useReportsData();
  const live = rep.isLive === true;

  const triggerExport = (format: string) => {
    setToast({ visible: true, stage: "sending", format });
    setTimeout(() => setToast({ visible: true, stage: "sent", format }), 1400);
    setTimeout(() => setToast({ visible: false, stage: "sent", format }), 3600);
  };

  const renderPreview = () => {
    if (live && rep.loading) return <LoadingPreview />;
    if (live) {
      switch (selectedReport) {
        case "mis": return <MISLive rep={rep} />;
        case "pnl": return <PnLLive rep={rep} />;
        case "receivables": return <ReceivablesLive rep={rep} />;
        case "investor": return <InvestorLive rep={rep} />;
        case "board": return <BoardLive rep={rep} />;
        case "gst": return <GstNaLive />;
        default: return <PlaceholderPreview />;
      }
    }
    // live mode off (Vercel) → existing illustrative previews
    switch (selectedReport) {
      case "mis": return <MISPreview />;
      case "pnl": return <PnLPreview />;
      case "receivables": return <ReceivablesPreview />;
      default: return <PlaceholderPreview />;
    }
  };

  const selectedTemplate = REPORT_TEMPLATES.find((r) => r.id === selectedReport);

  return (
    <div className="max-w-6xl">
      {/* Header */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.35 }}
        className="mb-6"
      >
        <h2 className="text-xl font-bold" style={{ color: "var(--text-1)" }}>
          Reports.
          <span style={{ color: "var(--text-3)", fontWeight: 500 }}>
            {" "}What to read first, what&rsquo;s stale, who&rsquo;s waiting.
          </span>
        </h2>
        {live && (
          <p className="text-xs mt-1 inline-flex items-center gap-1" style={{ color: "var(--green)" }}>
            <Radio size={11} /> Previews read your live Tally books ({windowLabel(rep)})
          </p>
        )}
      </motion.div>

      {/* Compliance Calendar */}
      <div className="mb-6">
        <ComplianceCalendar />
      </div>

      {/* Reports agent strip */}
      <div className="mb-6">
        <AgentInResidence
          config={{
            header: {
              icon: BarChart3,
              title: "Reports agent",
              subtitle: "Knows which reports are stale, what to read first, and what to share with whom.",
            },
            proposalIds: ["p-rep-001", "p-rep-002", "p-tri-004"],
            procedureSlugs: ["report-consistency-audit", "monthly-mis", "gstr-3b-summary-prep"],
          }}
        />
      </div>

      {/* Report Templates Grid */}
      <motion.div
        initial={{ opacity: 0, y: 15 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.4, delay: 0.05 }}
        className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-6"
      >
        {REPORT_TEMPLATES.map((report) => {
          const isActive = selectedReport === report.id;
          return (
            <div
              key={report.id}
              className="rounded-md p-4 transition-all"
              style={{
                background: "var(--bg-surface)",
                border: isActive ? "2px solid var(--green)" : "1px solid var(--border)",
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-2xl">{report.emoji}</span>
                {/* In live mode: a single honest "Live" badge instead of a
                    fake "4h ago" + freshness. Mock mode keeps the old chips. */}
                {live ? (
                  <span
                    className="inline-flex items-center gap-1 text-[9.5px] font-semibold px-1.5 py-0.5 rounded-full"
                    style={{ color: "var(--green)", background: "color-mix(in srgb, var(--green) 12%, transparent)", border: "1px solid color-mix(in srgb, var(--green) 28%, transparent)" }}
                    title="Reads your live Tally books"
                  >
                    <Radio size={9} /> Live
                  </span>
                ) : (
                  <div className="flex flex-col items-end gap-1">
                    <span
                      className="inline-flex items-center gap-1 text-[9.5px] font-semibold px-1.5 py-0.5 rounded-full"
                      style={{ color: FRESHNESS_META[report.freshness].color, background: `color-mix(in srgb, ${FRESHNESS_META[report.freshness].color} 12%, transparent)`, border: `1px solid color-mix(in srgb, ${FRESHNESS_META[report.freshness].color} 28%, transparent)` }}
                      title={`${FRESHNESS_META[report.freshness].label} · last delivered ${report.lastDelivered}`}
                    >
                      <Clock size={9} />
                      {report.lastDelivered}
                    </span>
                    <span className="text-[9px] font-medium" style={{ color: "var(--text-4)" }} title={`Scheduled: ${report.schedule}`}>
                      {report.schedule}
                    </span>
                  </div>
                )}
              </div>
              <p className="text-sm font-bold mt-2" style={{ color: "var(--text-1)" }}>{report.name}</p>
              <p className="text-xs mt-0.5 line-clamp-1" style={{ color: "var(--text-3)" }}>{report.desc}</p>
              <p className="text-[10px] mt-1.5" style={{ color: "var(--text-4)" }}>For: {report.audience}</p>
              <div className="flex flex-wrap gap-1 mt-2">
                {report.formats.map((fmt) => (
                  <span key={fmt} className="text-[10px] font-medium px-1.5 py-0.5 rounded" style={{ background: `color-mix(in srgb, ${FORMAT_COLORS[fmt] || "var(--text-4)"} 12%, transparent)`, color: FORMAT_COLORS[fmt] || "var(--text-4)" }}>{fmt}</span>
                ))}
              </div>
              <button
                onClick={() => setSelectedReport(isActive ? null : report.id)}
                className="mt-3 text-xs font-semibold px-3 py-1.5 rounded-lg cursor-pointer transition-colors w-full"
                style={{ border: "1px solid color-mix(in srgb, var(--green) 50%, transparent)", color: "var(--green)", background: isActive ? "color-mix(in srgb, var(--green) 10%, transparent)" : "transparent" }}
              >
                {isActive ? "Hide Preview" : "Preview"}
              </button>
            </div>
          );
        })}
      </motion.div>

      {/* Selected Report Preview */}
      {selectedReport && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.3 }}
          className="mb-6"
        >
          <div className="flex items-center gap-2 mb-3">
            <span className="text-xs font-bold uppercase tracking-wider" style={{ color: "var(--text-4)" }}>Preview</span>
            {selectedTemplate && (
              <span className="text-xs font-medium" style={{ color: "var(--text-2)" }}>&mdash; {selectedTemplate.name}</span>
            )}
          </div>
          <div className="rounded-md p-6 shadow-lg" style={{ background: "#ffffff", border: "1px solid #e5e7eb", color: "#111827" }}>
            {renderPreview()}
          </div>
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.25, delay: 0.1 }}
            className="flex flex-wrap items-center gap-2 mt-4"
          >
            <button onClick={() => triggerExport("PDF")} className="flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-lg cursor-pointer transition-opacity hover:opacity-90" style={{ background: "var(--green)", color: "#fff" }}>
              <Download size={14} /> Download PDF
            </button>
            <button onClick={() => triggerExport("Excel")} className="flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-lg cursor-pointer transition-opacity hover:opacity-90" style={{ background: "transparent", border: "1px solid var(--border)", color: "var(--text-2)" }}>
              <FileSpreadsheet size={14} /> Download Excel
            </button>
            <button onClick={() => triggerExport("WhatsApp")} className="flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-lg cursor-pointer transition-opacity hover:opacity-90" style={{ background: "transparent", border: "1px solid color-mix(in srgb, #25D366 40%, transparent)", color: "#25D366" }}>
              <MessageCircle size={14} /> Share via WhatsApp
            </button>
            <button onClick={() => triggerExport("Schedule")} className="flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-lg cursor-pointer transition-opacity hover:opacity-90" style={{ background: "transparent", border: "1px solid var(--border)", color: "var(--text-2)" }}>
              <Clock size={14} /> Schedule Monthly
            </button>
          </motion.div>
          {live && (
            <p className="text-[10px] mt-2" style={{ color: "var(--text-4)" }}>
              Export is a preview action in this demo — the numbers above are live, the file isn&rsquo;t generated yet.
            </p>
          )}
        </motion.div>
      )}

      {/* Export toast */}
      <AnimatePresence>
        {toast.visible && (
          <motion.div
            initial={{ opacity: 0, y: 40, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            transition={{ type: "spring", damping: 25, stiffness: 300 }}
            className="fixed bottom-20 md:bottom-6 right-4 md:right-6 z-50 rounded-md shadow-2xl"
            style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)", minWidth: 280, maxWidth: 360 }}
          >
            <div className="flex items-start gap-3 p-4">
              <div
                className="flex-shrink-0 w-9 h-9 rounded-full flex items-center justify-center"
                style={{
                  background: toast.format === "WhatsApp" ? (toast.stage === "sent" ? "#25D366" : "color-mix(in srgb, #25D366 20%, transparent)") : toast.stage === "sent" ? "var(--green)" : "color-mix(in srgb, var(--green) 20%, transparent)",
                  color: toast.stage === "sent" ? "#fff" : toast.format === "WhatsApp" ? "#25D366" : "var(--green)",
                }}
              >
                {toast.stage === "sent" ? <Check size={16} strokeWidth={3} /> : toast.format === "WhatsApp" ? <MessageCircle size={16} /> : <Download size={16} />}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold" style={{ color: "var(--text-1)" }}>
                  {toast.stage === "sending"
                    ? toast.format === "WhatsApp" ? "Sending via WhatsApp…" : toast.format === "Schedule" ? "Scheduling monthly delivery…" : toast.format === "Excel" ? "Generating Excel workbook…" : "Generating PDF…"
                    : toast.format === "WhatsApp" ? "Sent via WhatsApp ✓" : toast.format === "Schedule" ? "Schedule set — every 1st of month ✓" : `${toast.format} ready ✓`}
                </p>
                <p className="text-xs mt-0.5" style={{ color: "var(--text-3)" }}>
                  {selectedTemplate?.name ?? "MIS Report"}
                </p>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
