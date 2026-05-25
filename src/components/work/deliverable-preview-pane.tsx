"use client";

/* ═══════════════════════════════════════════════════════════════
   DeliverablePreviewPane — right-side slide-over preview.

   Per PRD §1.9 / §2.8: a reviewer can do most of their first-pass
   review without leaving Riko. Cells are read-only in v1. Tab strip
   at the bottom for sheet navigation. Header has download, open in
   Excel/OneDrive, fullscreen, close.

   v1 mockup: hardcoded MIS-workbook-style preview table.
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  X,
  Download,
  ExternalLink,
  Maximize2,
  Search,
  FileSpreadsheet,
  FileText,
} from "lucide-react";
import { type JobDeliverable, type Job } from "@/lib/procedures";
import { findJobAcrossSources } from "@/lib/use-chat-procedure-job";

interface DeliverablePreviewPaneProps {
  jobId: string | null;
  deliverableKey: string | null;
  onClose: () => void;
}

export function DeliverablePreviewPane({
  jobId,
  deliverableKey,
  onClose,
}: DeliverablePreviewPaneProps) {
  const job = jobId ? findJobAcrossSources(jobId) ?? null : null;
  const deliverable = job?.deliverables.find((d) => d.key === deliverableKey) ?? null;
  const open = !!(job && deliverable);

  return (
    <AnimatePresence>
      {open && deliverable && job && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-[80]"
            style={{
              background: "rgba(0,0,0,0.42)",
              backdropFilter: "blur(2px)",
            }}
            onClick={onClose}
          />

          {/* Slide-over pane */}
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 32, stiffness: 320 }}
            className="fixed top-0 right-0 bottom-0 z-[90] flex flex-col"
            style={{
              width: "100%",
              maxWidth: 880,
              background: "var(--bg-surface)",
              borderLeft: "1px solid var(--border)",
              boxShadow: "-12px 0 32px rgba(0,0,0,0.32)",
            }}
          >
            {/* Header */}
            <header
              className="flex items-center justify-between gap-2 px-4 py-3 flex-shrink-0"
              style={{ borderBottom: "1px solid var(--border)" }}
            >
              <div className="flex items-center gap-2 min-w-0">
                {deliverable.type === "xlsx" ? (
                  <FileSpreadsheet size={16} style={{ color: "var(--green)", flexShrink: 0 }} />
                ) : (
                  <FileText size={16} style={{ color: "var(--blue)", flexShrink: 0 }} />
                )}
                <div className="min-w-0">
                  <p
                    className="text-[12px] font-bold truncate"
                    style={{ color: "var(--text-1)" }}
                  >
                    {deliverable.filename}
                  </p>
                  <p className="text-[10px]" style={{ color: "var(--text-4)" }}>
                    {deliverable.label} · {deliverable.size_kb} KB · read-only preview
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                <PreviewIconBtn icon={Search} label="Search" />
                <PreviewIconBtn icon={Download} label="Download" />
                <PreviewIconBtn icon={ExternalLink} label="Open in Excel / OneDrive" />
                <PreviewIconBtn icon={Maximize2} label="Fullscreen" />
                <button
                  onClick={onClose}
                  className="p-1.5 rounded-md cursor-pointer"
                  style={{ color: "var(--text-3)" }}
                  aria-label="Close"
                >
                  <X size={14} />
                </button>
              </div>
            </header>

            {/* Body — workbook table or memo preview */}
            <div className="flex-1 overflow-y-auto">
              {deliverable.type === "xlsx" ? (
                <XlsxWorkbookPreview job={job} deliverable={deliverable} />
              ) : (
                <DocxMemoPreview job={job} />
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

function PreviewIconBtn({
  icon: Icon,
  label,
}: {
  icon: React.ComponentType<{ size?: number; style?: React.CSSProperties }>;
  label: string;
}) {
  return (
    <button
      className="p-1.5 rounded-md cursor-pointer"
      style={{ color: "var(--text-3)" }}
      title={label}
      aria-label={label}
    >
      <Icon size={13} />
    </button>
  );
}

/* ─────────────────────────────────────────────────────────────
   XLSX preview — MIS-style mockup with INDEX + sheets + tab strip
   ─────────────────────────────────────────────────────────── */

const TABS = [
  "INDEX",
  "SUMMARY -->",
  "P&L",
  "GROSS MARGIN",
  "CM1 BRIDGE",
  "CM2 BRIDGE",
  "EBITDA BRIDGE",
  "TIE-OUTS",
  "ASSUMPTIONS",
];

const TAB_COLORS: Record<string, string> = {
  INDEX: "var(--text-4)",
  "SUMMARY -->": "var(--blue)",
  "P&L": "var(--blue)",
  "GROSS MARGIN": "var(--green)",
  "CM1 BRIDGE": "var(--green)",
  "CM2 BRIDGE": "var(--green)",
  "EBITDA BRIDGE": "var(--green)",
  "TIE-OUTS": "var(--orange)",
  ASSUMPTIONS: "var(--orange)",
};

function XlsxWorkbookPreview({ job, deliverable }: { job: Job; deliverable: JobDeliverable }) {
  const [activeTab, setActiveTab] = useState("SUMMARY -->");

  return (
    <div className="flex flex-col h-full">
      {/* Workbook header strip (mimics Excel column header band) */}
      <div
        className="grid text-[10px] font-semibold uppercase tracking-wider"
        style={{
          gridTemplateColumns: "repeat(9, minmax(0, 1fr))",
          background: "var(--bg-primary)",
          borderBottom: "1px solid var(--border)",
          color: "var(--text-4)",
        }}
      >
        {["TAXPAYER", "GSTIN", "PERIOD", "PREPARER", "REVIEWER", "TYPE", "STATUS", "TAB", "NOTES"].map(
          (h) => (
            <div
              key={h}
              className="px-2.5 py-2 truncate"
              style={{ borderRight: "1px solid var(--border)" }}
            >
              {h}
            </div>
          ),
        )}
      </div>

      {/* Sheet body */}
      <div className="flex-1 overflow-y-auto p-4">
        {activeTab === "INDEX" && <IndexSheet />}
        {activeTab === "SUMMARY -->" && <SummarySheet job={job} />}
        {activeTab === "P&L" && <PnlSheet />}
        {activeTab === "GROSS MARGIN" && <PlaceholderSheet name="Gross Margin by SKU" />}
        {activeTab === "CM1 BRIDGE" && <PlaceholderSheet name="CM1 Bridge — Net Revenue → CM1" />}
        {activeTab === "CM2 BRIDGE" && <PlaceholderSheet name="CM2 Bridge — CM1 → CM2" />}
        {activeTab === "EBITDA BRIDGE" && <PlaceholderSheet name="EBITDA Bridge — CM2 → EBITDA" />}
        {activeTab === "TIE-OUTS" && <TieOutsSheet />}
        {activeTab === "ASSUMPTIONS" && <AssumptionsSheet />}
      </div>

      {/* Tab strip (mimics Excel sheet tabs) */}
      <div
        className="flex items-center gap-px overflow-x-auto flex-shrink-0"
        style={{
          background: "var(--bg-primary)",
          borderTop: "1px solid var(--border)",
        }}
      >
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setActiveTab(t)}
            className="text-[10.5px] font-medium px-3 py-2 whitespace-nowrap cursor-pointer flex items-center gap-1.5"
            style={{
              background: activeTab === t ? "var(--bg-surface)" : "transparent",
              color: activeTab === t ? "var(--text-1)" : "var(--text-3)",
              borderTop: activeTab === t ? `2px solid ${TAB_COLORS[t] ?? "var(--text-1)"}` : "2px solid transparent",
              borderRight: "1px solid var(--border)",
            }}
          >
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{ background: TAB_COLORS[t] ?? "var(--text-4)" }}
            />
            {t}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ─── Sheet variants ─── */

function IndexSheet() {
  return (
    <div className="max-w-2xl">
      <h3
        className="text-[14px] font-bold mb-1"
        style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
      >
        Table of contents
      </h3>
      <p className="text-[11px] mb-4" style={{ color: "var(--text-3)" }}>
        Workbook overview · click a tab below or use the tab strip at the bottom
      </p>
      <ol className="flex flex-col gap-1">
        {TABS.slice(1).map((t, i) => (
          <li
            key={t}
            className="flex items-center justify-between gap-2 px-3 py-2 rounded text-[11.5px]"
            style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}
          >
            <span style={{ color: "var(--text-2)" }}>
              <span style={{ color: "var(--text-4)", marginRight: 8 }}>{i + 1}.</span>
              {t}
            </span>
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{ background: TAB_COLORS[t] ?? "var(--text-4)" }}
            />
          </li>
        ))}
      </ol>
    </div>
  );
}

function SummarySheet({ job }: { job: Job }) {
  return (
    <div className="max-w-2xl">
      <h3
        className="text-[14px] font-bold mb-3"
        style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
      >
        Summary — {job.client_name}
      </h3>
      {job.key_results && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4">
          {job.key_results.map((kr) => (
            <div
              key={kr.label}
              className="rounded-md px-3 py-2.5"
              style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}
            >
              <p className="text-[9.5px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-4)" }}>
                {kr.label}
              </p>
              <p
                className="text-[15px] font-bold tabular-nums mt-0.5"
                style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
              >
                {kr.value}
              </p>
            </div>
          ))}
        </div>
      )}
      <p className="text-[11.5px] leading-relaxed" style={{ color: "var(--text-2)" }}>
        {job.summary_paragraph}
      </p>
    </div>
  );
}

function PnlSheet() {
  const rows = [
    { label: "Net Revenue", value: "59,08,142", formula: "=SUM('P&L'!B4:B12)", indent: 0, bold: true },
    { label: "  Cost of Goods Sold", value: "(15,67,704)", formula: "=-SUM(COGS_MAY)", indent: 1 },
    { label: "Gross Profit", value: "43,40,438", formula: "=B2+B3", indent: 0, bold: true },
    { label: "  Variable Costs", value: "(17,40,856)", formula: "=-SUM(VARIABLE_COSTS_MAY)", indent: 1 },
    { label: "CM1", value: "25,99,582", formula: "=B5+B6", indent: 0, bold: true },
    { label: "  Marketing & S&D", value: "(16,89,728)", formula: "=-SUM(MARKETING_MAY)", indent: 1 },
    { label: "CM2", value: "9,09,854", formula: "=B8+B9", indent: 0, bold: true },
    { label: "  Fixed Overheads", value: "(29,50,066)", formula: "=-SUM(OVERHEADS_MAY)", indent: 1 },
    { label: "EBITDA", value: "(20,40,212)", formula: "=B11+B12", indent: 0, bold: true, danger: true },
  ];
  return (
    <div className="max-w-2xl">
      <h3
        className="text-[14px] font-bold mb-1"
        style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
      >
        Profit &amp; Loss · May 2026
      </h3>
      <p className="text-[10.5px] mb-3" style={{ color: "var(--text-4)" }}>
        ₹ Indian rupees · live formulas · click a cell to see formula
      </p>
      <table className="w-full text-[11.5px]">
        <tbody>
          {rows.map((r, i) => (
            <tr
              key={i}
              style={{
                borderBottom: "1px solid var(--border)",
                background: r.bold ? "var(--bg-primary)" : "transparent",
              }}
            >
              <td
                className="px-3 py-1.5"
                style={{
                  paddingLeft: 12 + r.indent * 16,
                  color: "var(--text-2)",
                  fontWeight: r.bold ? 700 : 400,
                }}
              >
                {r.label.trim()}
              </td>
              <td
                className="px-3 py-1.5 text-right tabular-nums"
                title={r.formula}
                style={{
                  color: r.danger ? "var(--red)" : "var(--text-1)",
                  fontWeight: r.bold ? 700 : 400,
                  fontFamily: "'Space Grotesk', sans-serif",
                }}
              >
                {r.value}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PlaceholderSheet({ name }: { name: string }) {
  return (
    <div
      className="rounded-md p-8 text-center max-w-md mx-auto"
      style={{ background: "var(--bg-primary)", border: "1px dashed var(--border)" }}
    >
      <p className="text-[12.5px] font-semibold" style={{ color: "var(--text-2)" }}>
        {name}
      </p>
      <p className="text-[10.5px] mt-1" style={{ color: "var(--text-4)" }}>
        Supporting sheet · live formulas · cross-sheet references back to P&amp;L
      </p>
    </div>
  );
}

function TieOutsSheet() {
  const ties = [
    { label: "Net Revenue ≡ Sales Voucher Sum", expected: "59,08,142", actual: "59,08,142", delta: "0", ok: true },
    { label: "Gross Profit ≡ Trial Balance Group", expected: "43,40,438", actual: "43,40,438", delta: "0", ok: true },
    { label: "EBITDA ≡ P&L Bridge Bottom", expected: "(20,40,212)", actual: "(20,40,212)", delta: "0", ok: true },
    { label: "Marketing ≡ Ledger Pattern Match", expected: "16,89,728", actual: "16,89,728", delta: "0", ok: true },
  ];
  return (
    <div className="max-w-2xl">
      <h3
        className="text-[14px] font-bold mb-3"
        style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
      >
        Tie-Outs
      </h3>
      <table className="w-full text-[11px]">
        <thead>
          <tr style={{ background: "var(--bg-primary)" }}>
            <th className="px-3 py-1.5 text-left font-semibold" style={{ color: "var(--text-4)" }}>
              Check
            </th>
            <th className="px-3 py-1.5 text-right font-semibold" style={{ color: "var(--text-4)" }}>
              Expected
            </th>
            <th className="px-3 py-1.5 text-right font-semibold" style={{ color: "var(--text-4)" }}>
              Actual
            </th>
            <th className="px-3 py-1.5 text-right font-semibold" style={{ color: "var(--text-4)" }}>
              Δ
            </th>
            <th className="px-3 py-1.5 text-center font-semibold" style={{ color: "var(--text-4)" }}>
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {ties.map((t, i) => (
            <tr key={i} style={{ borderBottom: "1px solid var(--border)" }}>
              <td className="px-3 py-1.5" style={{ color: "var(--text-2)" }}>
                {t.label}
              </td>
              <td className="px-3 py-1.5 text-right tabular-nums" style={{ color: "var(--text-2)" }}>
                {t.expected}
              </td>
              <td className="px-3 py-1.5 text-right tabular-nums" style={{ color: "var(--text-2)" }}>
                {t.actual}
              </td>
              <td className="px-3 py-1.5 text-right tabular-nums" style={{ color: "var(--text-3)" }}>
                {t.delta}
              </td>
              <td className="px-3 py-1.5 text-center">
                <span
                  className="text-[9.5px] uppercase tracking-wider font-bold px-1.5 py-0.5 rounded"
                  style={{
                    background: t.ok
                      ? "color-mix(in srgb, var(--green) 14%, transparent)"
                      : "color-mix(in srgb, var(--red) 14%, transparent)",
                    color: t.ok ? "var(--green)" : "var(--red)",
                  }}
                >
                  {t.ok ? "OK" : "CHECK"}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p
        className="text-[10px] mt-3 italic"
        style={{ color: "var(--text-4)" }}
      >
        Pattern: <code>=IF(ABS(diff)&lt;=1,"OK","CHECK")</code>. Conditional formatting: green fill on OK, red on CHECK.
      </p>
    </div>
  );
}

function AssumptionsSheet() {
  return (
    <div className="max-w-2xl">
      <h3
        className="text-[14px] font-bold mb-3"
        style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
      >
        Assumptions
      </h3>
      <ul className="flex flex-col gap-2 text-[11.5px] leading-relaxed">
        <li style={{ color: "var(--text-2)" }}>
          Direct expenses identified by <code>ledger_group.primary_group = &apos;Direct Expenses&apos;</code> in Tally.
        </li>
        <li style={{ color: "var(--text-2)" }}>
          Cancelled vouchers excluded (<code>is_cancelled = true</code> filter).
        </li>
        <li style={{ color: "var(--text-2)" }}>
          Marketing classified by ledger name regex against <code>MARKETING_LEDGER_PATTERNS</code> constant.
        </li>
        <li style={{ color: "var(--text-2)" }}>
          Holi Edition SKUs assigned to D2C channel for CM2 split.
        </li>
      </ul>
    </div>
  );
}

function DocxMemoPreview({ job }: { job: Job }) {
  return (
    <article
      className="max-w-2xl mx-auto p-8 my-6 rounded"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <p className="text-[10px] uppercase tracking-wider font-semibold mb-1" style={{ color: "var(--text-4)" }}>
        Riko Procedures · Monthly MIS Memo
      </p>
      <h1
        className="text-[20px] font-bold leading-tight mb-1"
        style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
      >
        {job.client_name} · May 2026
      </h1>
      <p className="text-[10.5px] mb-5" style={{ color: "var(--text-3)" }}>
        Prepared by Riko · Reviewer required · {job.age}
      </p>

      {job.summary_paragraph && (
        <p
          className="text-[12.5px] leading-relaxed mb-4"
          style={{ color: "var(--text-2)" }}
        >
          {job.summary_paragraph}
        </p>
      )}

      <h2 className="text-[14px] font-bold mt-5 mb-2" style={{ color: "var(--text-1)" }}>
        Key results
      </h2>
      <ul className="text-[12px] leading-relaxed pl-4 mb-4" style={{ color: "var(--text-2)" }}>
        {job.key_results?.map((kr) => (
          <li key={kr.label} style={{ listStyle: "disc" }}>
            <strong>{kr.label}:</strong> {kr.value}
          </li>
        ))}
      </ul>

      <h2 className="text-[14px] font-bold mt-5 mb-2" style={{ color: "var(--text-1)" }}>
        Notable findings
      </h2>
      <div className="flex flex-col gap-3">
        {job.findings_paragraphs?.map((p, i) => (
          <p key={i} className="text-[12px] leading-relaxed" style={{ color: "var(--text-2)" }}>
            {p}
          </p>
        ))}
      </div>

      <h2 className="text-[14px] font-bold mt-5 mb-2" style={{ color: "var(--text-1)" }}>
        Assumptions
      </h2>
      <ul className="text-[12px] leading-relaxed pl-4" style={{ color: "var(--text-2)" }}>
        {job.assumptions?.map((a, i) => (
          <li key={i} style={{ listStyle: "disc" }}>
            {a}
          </li>
        ))}
      </ul>
    </article>
  );
}
