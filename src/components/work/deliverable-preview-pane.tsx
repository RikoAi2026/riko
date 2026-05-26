"use client";

/* ═══════════════════════════════════════════════════════════════
   DeliverablePreviewPane — right-side slide-over preview.

   Per PRD §1.9 / §2.8. The pane now reads the deliverable's procedure
   to render the correct tab structure (GSTR-2B doesn't show P&L tabs,
   Receivables doesn't show GROSS MARGIN, etc.) and routes each tab
   to a dedicated sheet renderer with realistic detailed mock data.

   Tab strip is dynamic from procedure.output_schema[i].xlsx_template
   .tabs. Sheet renderers are matched by tab.name (with normalisation
   to handle the "-->" suffix).
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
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
import {
  type JobDeliverable,
  type Job,
  type Procedure,
  type ProcedureXlsxTab,
  getProcedure,
} from "@/lib/procedures";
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
  const deliverable =
    job?.deliverables.find((d) => d.key === deliverableKey) ?? null;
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
                  <FileSpreadsheet
                    size={16}
                    style={{ color: "var(--green)", flexShrink: 0 }}
                  />
                ) : (
                  <FileText
                    size={16}
                    style={{ color: "var(--blue)", flexShrink: 0 }}
                  />
                )}
                <div className="min-w-0">
                  <p
                    className="text-[12px] font-bold truncate"
                    style={{ color: "var(--text-1)" }}
                  >
                    {deliverable.filename}
                  </p>
                  <p
                    className="text-[10px]"
                    style={{ color: "var(--text-4)" }}
                  >
                    {deliverable.label} · {deliverable.size_kb} KB · read-only
                    preview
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
   Procedure-aware tab strip + sheet router
   ─────────────────────────────────────────────────────────── */

/** Tabs derived from the procedure's output schema. Falls back to a
 *  one-tab "SUMMARY" structure when no template is available
 *  (e.g. chat-spawned jobs whose procedure wasn't a full Procedure). */
function tabsForDeliverable(
  procedure: Procedure | null,
  deliverable: JobDeliverable,
): ProcedureXlsxTab[] {
  if (!procedure) return defaultTabs();
  const output = procedure.output_schema.find((o) => o.key === deliverable.key);
  const tabs = output?.xlsx_template?.tabs;
  if (!tabs || tabs.length === 0) return defaultTabs();
  // Stable sort by order
  return [...tabs].sort((a, b) => a.order - b.order);
}

function defaultTabs(): ProcedureXlsxTab[] {
  return [
    { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
    { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
    { name: "DATA", color_group: "green", order: 3, sheet_purpose: "supporting" },
    { name: "ASSUMPTIONS", color_group: "amber", order: 4, sheet_purpose: "review_only" },
  ];
}

const COLOR_BY_GROUP: Record<ProcedureXlsxTab["color_group"], string> = {
  neutral: "var(--text-4)",
  teal: "var(--blue)",
  green: "var(--green)",
  amber: "var(--orange)",
  purple: "var(--purple)",
};

/** Normalise a tab name so the router can match cleanly. */
function tabKey(name: string): string {
  return name.replace(/\s*-->\s*$/g, "").trim().toUpperCase();
}

function XlsxWorkbookPreview({
  job,
  deliverable,
}: {
  job: Job;
  deliverable: JobDeliverable;
}) {
  const procedure = getProcedure(job.procedure_slug) ?? null;
  const tabs = tabsForDeliverable(procedure, deliverable);

  // Default to SUMMARY if present, otherwise first non-INDEX tab,
  // otherwise the first tab. Resets when the deliverable changes.
  const initialTab = (() => {
    const summary = tabs.find((t) => tabKey(t.name) === "SUMMARY");
    if (summary) return summary.name;
    const nonIndex = tabs.find((t) => tabKey(t.name) !== "INDEX");
    return (nonIndex ?? tabs[0]).name;
  })();
  const [activeTab, setActiveTab] = useState<string>(initialTab);
  useEffect(() => {
    setActiveTab(initialTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deliverable.key, job.id]);

  return (
    <div className="flex flex-col h-full">
      {/* Workbook header strip (mimics Excel cell-meta band) */}
      <WorkbookHeaderStrip job={job} />

      {/* Sheet body */}
      <div className="flex-1 overflow-y-auto p-4">
        <SheetRouter
          tabName={activeTab}
          tabs={tabs}
          job={job}
          deliverable={deliverable}
          onJumpTab={(name) => setActiveTab(name)}
        />
      </div>

      {/* Tab strip (mimics Excel sheet tabs) */}
      <div
        className="flex items-center gap-px overflow-x-auto flex-shrink-0"
        style={{
          background: "var(--bg-primary)",
          borderTop: "1px solid var(--border)",
        }}
      >
        {tabs.map((t) => {
          const isActive = t.name === activeTab;
          const color = COLOR_BY_GROUP[t.color_group];
          return (
            <button
              key={t.name}
              onClick={() => setActiveTab(t.name)}
              className="text-[10.5px] font-medium px-3 py-2 whitespace-nowrap cursor-pointer flex items-center gap-1.5"
              style={{
                background: isActive ? "var(--bg-surface)" : "transparent",
                color: isActive ? "var(--text-1)" : "var(--text-3)",
                borderTop: isActive ? `2px solid ${color}` : "2px solid transparent",
                borderRight: "1px solid var(--border)",
              }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ background: color }}
              />
              {t.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function WorkbookHeaderStrip({ job }: { job: Job }) {
  const cells = [
    { h: "Taxpayer", v: job.client_name },
    { h: "GSTIN", v: "27AABCS1234F1Z5" },
    { h: "Period", v: extractPeriodFromJob(job) },
    { h: "Preparer", v: "Riko · agent" },
    { h: "Reviewer", v: "Required" },
    { h: "Type", v: job.procedure_name },
    { h: "Status", v: job.status.replace(/_/g, " ") },
    { h: "Last sync", v: "2h ago" },
    { h: "Notes", v: `Job ${job.id}` },
  ];
  return (
    <div
      className="grid text-[10px] font-semibold uppercase tracking-wider"
      style={{
        gridTemplateColumns: "repeat(9, minmax(0, 1fr))",
        background: "var(--bg-primary)",
        borderBottom: "1px solid var(--border)",
      }}
    >
      {cells.map((c) => (
        <div
          key={c.h}
          className="px-2.5 py-2 truncate flex flex-col"
          style={{ borderRight: "1px solid var(--border)" }}
        >
          <span style={{ color: "var(--text-4)", fontSize: 9 }}>{c.h}</span>
          <span
            style={{ color: "var(--text-2)", fontSize: 10, textTransform: "none" }}
            className="truncate font-medium"
          >
            {c.v}
          </span>
        </div>
      ))}
    </div>
  );
}

function extractPeriodFromJob(job: Job): string {
  // Look in preview/summary for a "May 2026" / "Apr 2026" pattern.
  const text = `${job.preview} ${job.summary_paragraph ?? ""}`;
  const m = text.match(
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}\b/i,
  );
  if (m) return m[0];
  return "May 2026";
}

/* ─────────────────────────────────────────────────────────────
   Sheet router — matches tab name → renderer.
   Add new sheet renderers here. Falls through to EnhancedPlaceholder
   for unknown tab names so demos never hit empty cards.
   ─────────────────────────────────────────────────────────── */

interface SheetCtx {
  job: Job;
  deliverable: JobDeliverable;
  tabs: ProcedureXlsxTab[];
  onJumpTab: (name: string) => void;
  tabName: string;
}

function SheetRouter({ tabName, tabs, job, deliverable, onJumpTab }: SheetCtx) {
  const ctx = { job, deliverable, tabs, onJumpTab, tabName };
  switch (tabKey(tabName)) {
    case "INDEX":
      return <IndexSheet {...ctx} />;
    case "SUMMARY":
      return <SummarySheet {...ctx} />;

    // MIS sheets
    case "P&L":
      return <PnlSheet />;
    case "GROSS MARGIN":
      return <GrossMarginSheet />;
    case "CM1 BRIDGE":
      return <Cm1BridgeSheet />;
    case "CM2 BRIDGE":
      return <Cm2BridgeSheet />;
    case "EBITDA BRIDGE":
      return <EbitdaBridgeSheet />;
    case "TIE-OUTS":
      return <TieOutsSheet />;

    // Receivables sheets
    case "AGED DEBTORS":
      return <AgedDebtorsSheet />;
    case "0-30 DAYS":
      return <AgingBucketSheet bucket="0-30" />;
    case "31-60 DAYS":
      return <AgingBucketSheet bucket="31-60" />;
    case "61-90 DAYS":
      return <AgingBucketSheet bucket="61-90" />;
    case "90+ DAYS":
      return <AgingBucketSheet bucket="90+" />;
    case "DUNNING DRAFTS":
      return <DunningDraftsSheet />;

    // Payables sheets
    case "PAYABLE PICKS":
      return <PayablePicksSheet />;
    case "ALL PAYABLES":
      return <AllPayablesSheet />;
    case "BANK BALANCES":
      return <BankBalancesSheet />;

    // GSTR-2B sheets
    case "MATCHED":
      return <GstMatchedSheet />;
    case "PARTIAL MATCH":
      return <GstPartialSheet />;
    case "UNMATCHED":
      return <GstUnmatchedSheet />;
    case "FILING DRAFT":
      return <GstFilingDraftSheet />;

    // Bank Recon sheets
    case "EXCEPTIONS":
      return <BankExceptionsSheet />;
    case "PROPOSED VOUCHERS":
      return <ProposedVouchersSheet />;

    // Top Customer Health Scan sheets — sales deliverables
    case "TOP CUSTOMERS":
      return <TopCustomersSheet />;
    case "AT-RISK":
      return <AtRiskSheet />;
    case "OPPORTUNITY":
      return <OpportunitySheet />;
    case "SUGGESTED ACTIONS":
      return <SuggestedActionsSheet />;

    // Stock procedure sheets — inventory deliverables
    case "REORDER LIST":
      return <ReorderListSheet />;
    case "SUPPLIER OPTIONS":
      return <SupplierOptionsSheet />;
    case "VELOCITY ANALYSIS":
      return <VelocityAnalysisSheet />;
    case "CASH IMPACT":
      return <CashImpactSheet />;
    case "DEAD STOCK PICKS":
      return <DeadStockPicksSheet />;
    case "LIQUIDATION PLAN":
      return <LiquidationPlanSheet />;
    case "BUNDLE OPPORTUNITIES":
      return <BundleOpportunitiesSheet />;
    case "WRITE-OFF QUEUE":
      return <WriteOffQueueSheet />;

    case "ASSUMPTIONS":
      return <AssumptionsSheet job={job} />;

    default:
      return (
        <EnhancedPlaceholder
          name={tabName}
          purpose={
            tabs.find((t) => t.name === tabName)?.sheet_purpose ?? "supporting"
          }
        />
      );
  }
}

/* ═════════════════════════════════════════════════════════════
   Reusable sheet primitives
   ═════════════════════════════════════════════════════════════ */

function SheetHeader({
  title,
  subtitle,
}: {
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="mb-3">
      <h3
        className="text-[14px] font-bold leading-tight"
        style={{
          color: "var(--text-1)",
          fontFamily: "'Space Grotesk', sans-serif",
        }}
      >
        {title}
      </h3>
      {subtitle && (
        <p
          className="text-[10.5px] mt-0.5"
          style={{ color: "var(--text-4)" }}
        >
          {subtitle}
        </p>
      )}
    </div>
  );
}

function DataTable({
  headers,
  rows,
  rightAlign,
}: {
  headers: string[];
  // tone is widened to string so inline cell objects like
  // `{ value: "PICK", tone: "good" }` don't trip TS literal-narrowing.
  // The toneColor switch below has a safe default branch.
  rows: (string | number | { value: string; tone?: string })[][];
  /** Column indices that should be right-aligned tabular nums. */
  rightAlign?: number[];
}) {
  const right = new Set(rightAlign ?? []);
  return (
    <div
      className="rounded-md overflow-hidden"
      style={{ border: "1px solid var(--border)" }}
    >
      <table className="w-full text-[11px]">
        <thead>
          <tr style={{ background: "var(--bg-primary)" }}>
            {headers.map((h, i) => (
              <th
                key={h}
                className={`px-3 py-2 font-semibold ${
                  right.has(i) ? "text-right" : "text-left"
                }`}
                style={{ color: "var(--text-4)" }}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, ri) => (
            <tr
              key={ri}
              style={{
                borderTop: "1px solid var(--border)",
                background: ri % 2 === 0 ? "transparent" : "var(--bg-primary)",
              }}
            >
              {row.map((cell, ci) => {
                const isObj = typeof cell === "object";
                const v = isObj ? cell.value : cell;
                const tone = isObj ? cell.tone : undefined;
                const toneColor =
                  tone === "good"
                    ? "var(--green)"
                    : tone === "warn"
                    ? "var(--orange)"
                    : tone === "bad"
                    ? "var(--red)"
                    : "var(--text-2)";
                return (
                  <td
                    key={ci}
                    className={`px-3 py-1.5 ${
                      right.has(ci) ? "text-right tabular-nums" : ""
                    }`}
                    style={{
                      color: toneColor,
                      fontFamily: right.has(ci)
                        ? "'Space Grotesk', sans-serif"
                        : undefined,
                      fontWeight: tone ? 600 : 400,
                    }}
                  >
                    {v}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TotalRow({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "good" | "warn" | "bad";
}) {
  const color =
    tone === "good"
      ? "var(--green)"
      : tone === "warn"
      ? "var(--orange)"
      : tone === "bad"
      ? "var(--red)"
      : "var(--text-1)";
  return (
    <div
      className="flex items-center justify-between px-3 py-2 mt-2 rounded-md"
      style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}
    >
      <span
        className="text-[12px] font-bold uppercase tracking-wider"
        style={{ color: "var(--text-3)" }}
      >
        {label}
      </span>
      <span
        className="text-[14px] font-bold tabular-nums"
        style={{ color, fontFamily: "'Space Grotesk', sans-serif" }}
      >
        {value}
      </span>
    </div>
  );
}

/* ═════════════════════════════════════════════════════════════
   GENERIC SHEETS
   ═════════════════════════════════════════════════════════════ */

function IndexSheet({ tabs, onJumpTab }: SheetCtx) {
  return (
    <div className="max-w-2xl">
      <SheetHeader
        title="Table of contents"
        subtitle={`${tabs.length} sheets in this workbook · click any row to jump`}
      />
      <ol className="flex flex-col gap-1">
        {tabs.slice(1).map((t, i) => {
          const color = COLOR_BY_GROUP[t.color_group];
          return (
            <li key={t.name}>
              <button
                onClick={() => onJumpTab(t.name)}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded text-[11.5px] cursor-pointer hover:opacity-80"
                style={{
                  background: "var(--bg-primary)",
                  border: "1px solid var(--border)",
                }}
              >
                <span style={{ color: "var(--text-2)" }}>
                  <span style={{ color: "var(--text-4)", marginRight: 8 }}>
                    {i + 1}.
                  </span>
                  {t.name}
                </span>
                <span className="flex items-center gap-2">
                  <span
                    className="text-[9px] uppercase tracking-wider font-semibold px-1.5 py-0.5 rounded"
                    style={{
                      color,
                      background: `color-mix(in srgb, ${color} 10%, transparent)`,
                    }}
                  >
                    {sheetPurposeLabel(t.sheet_purpose)}
                  </span>
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ background: color }}
                  />
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function sheetPurposeLabel(p: ProcedureXlsxTab["sheet_purpose"]): string {
  switch (p) {
    case "table_of_contents":
      return "Index";
    case "overview":
      return "Overview";
    case "primary_statement":
      return "Primary";
    case "supporting":
      return "Support";
    case "review_only":
      return "Review";
  }
}

function SummarySheet({ job }: SheetCtx) {
  return (
    <div className="max-w-2xl">
      <SheetHeader
        title={`Summary — ${job.client_name}`}
        subtitle={`${job.procedure_name} · ${extractPeriodFromJob(job)}`}
      />
      {job.key_results && job.key_results.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4">
          {job.key_results.map((kr) => (
            <div
              key={kr.label}
              className="rounded-md px-3 py-2.5"
              style={{
                background: "var(--bg-primary)",
                border: "1px solid var(--border)",
              }}
            >
              <p
                className="text-[9.5px] uppercase tracking-wider font-semibold"
                style={{ color: "var(--text-4)" }}
              >
                {kr.label}
              </p>
              <p
                className="text-[15px] font-bold tabular-nums mt-0.5"
                style={{
                  color: "var(--text-1)",
                  fontFamily: "'Space Grotesk', sans-serif",
                }}
              >
                {kr.value}
              </p>
            </div>
          ))}
        </div>
      )}
      {job.summary_paragraph && (
        <p
          className="text-[11.5px] leading-relaxed"
          style={{ color: "var(--text-2)" }}
        >
          {job.summary_paragraph}
        </p>
      )}
    </div>
  );
}

function AssumptionsSheet({ job }: { job: Job }) {
  const list = job.assumptions ?? [
    "I worked from the latest Tally sync; any voucher posted after the sync isn't reflected here.",
    "I excluded cancelled vouchers (is_cancelled = true) from all calculations.",
  ];
  return (
    <div className="max-w-2xl">
      <SheetHeader
        title="Assumptions"
        subtitle="What I checked and where the data thinned out · first-person Riko voice"
      />
      <ul className="flex flex-col gap-2 text-[11.5px] leading-relaxed">
        {list.map((a, i) => (
          <li
            key={i}
            className="flex items-start gap-2 px-3 py-2 rounded"
            style={{
              background: "color-mix(in srgb, var(--blue) 5%, transparent)",
              border: "1px solid color-mix(in srgb, var(--blue) 22%, transparent)",
              color: "var(--text-2)",
            }}
          >
            <span
              className="font-semibold tabular-nums flex-shrink-0"
              style={{ color: "var(--blue)" }}
            >
              {i + 1}.
            </span>
            <span>{a}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function EnhancedPlaceholder({
  name,
  purpose,
}: {
  name: string;
  purpose: ProcedureXlsxTab["sheet_purpose"];
}) {
  // A useful placeholder — instead of an empty card, render mock column
  // headers + a few blank rows so the user feels the structure even
  // when we haven't written a specific renderer for this sheet.
  return (
    <div className="max-w-2xl">
      <SheetHeader
        title={name}
        subtitle={`${sheetPurposeLabel(purpose)} sheet · sample structure shown`}
      />
      <DataTable
        headers={["Item", "Value", "Source", "Notes"]}
        rows={Array.from({ length: 6 }, (_, i) => [
          `Row ${i + 1}`,
          `—`,
          `Pulled from Tally`,
          `—`,
        ])}
        rightAlign={[1]}
      />
      <p className="text-[10px] mt-3 italic" style={{ color: "var(--text-4)" }}>
        Mockup placeholder. The real {name} sheet renders the corresponding
        live-formula data from the procedure run.
      </p>
    </div>
  );
}

/* ═════════════════════════════════════════════════════════════
   MIS SHEETS
   ═════════════════════════════════════════════════════════════ */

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
      <SheetHeader
        title="Profit & Loss · May 2026"
        subtitle="₹ Indian rupees · live formulas · hover a cell to see the formula"
      />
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

function GrossMarginSheet() {
  const rows = [
    ["Sandalwood Oil Bar (100g)", "1,420", "₹450", "₹6,39,000", "₹105", "76.7%"],
    ["Vetiver Body Wash (250ml)", "2,150", "₹380", "₹8,17,000", "₹112", "70.5%"],
    ["Rose Attar Roll-On (10ml)", "3,840", "₹220", "₹8,44,800", "₹68", "69.1%"],
    ["Holi Edition Gift Set", "612", "₹1,200", "₹7,34,400", "₹485", "59.6%"],
    ["Neem Face Wash (100ml)", "4,210", "₹180", "₹7,57,800", "₹52", "71.1%"],
    ["Khus Aftershave (50ml)", "880", "₹520", "₹4,57,600", "₹140", "73.1%"],
    ["Hibiscus Hair Oil (200ml)", "1,920", "₹340", "₹6,52,800", "₹102", "70.0%"],
    ["Refill Pouches (assorted)", "5,640", "₹95", "₹5,35,800", "₹38", "60.0%"],
    ["Other SKUs (24 items)", "—", "—", "₹4,69,000", "—", "68.4%"],
  ];
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Gross Margin by SKU · May 2026"
        subtitle="Top 8 SKUs by revenue · all 32 SKUs in workbook"
      />
      <DataTable
        headers={["SKU", "Units sold", "ASP", "Revenue", "COGS/unit", "GM %"]}
        rows={rows}
        rightAlign={[1, 2, 3, 4, 5]}
      />
      <TotalRow label="Total revenue" value="₹59,08,142" />
      <TotalRow label="Weighted GM" value="73.5%" tone="good" />
    </div>
  );
}

function Cm1BridgeSheet() {
  const rows = [
    ["Net Revenue (P&L line 1)", "+59,08,142", "Starting point"],
    ["Less: COGS", "(15,67,704)", "From GROSS MARGIN sheet"],
    ["Gross Profit", "43,40,438", ""],
    ["Less: Variable shipping (3PL)", "(8,42,100)", "Shiprocket + DTDC + Delhivery"],
    ["Less: Variable payment processing", "(2,18,400)", "Razorpay + Stripe MDR"],
    ["Less: Marketplace fees", "(4,68,200)", "Amazon + Nykaa + Myntra"],
    ["Less: Sales returns + refunds", "(2,12,156)", "DR Notes May 2026"],
  ];
  return (
    <div className="max-w-2xl">
      <SheetHeader
        title="CM1 Bridge · Net Revenue → Contribution Margin 1"
        subtitle="Removing all variable transactional costs from revenue"
      />
      <DataTable
        headers={["Line", "₹", "Source"]}
        rows={rows}
        rightAlign={[1]}
      />
      <TotalRow label="CM1" value="₹25,99,582" tone="good" />
      <p className="text-[10px] mt-2" style={{ color: "var(--text-4)" }}>
        CM1 margin = 44.0% · Within ±2% of the trailing 3-month band.
      </p>
    </div>
  );
}

function Cm2BridgeSheet() {
  const rows = [
    ["CM1 (from CM1 BRIDGE sheet)", "+25,99,582", ""],
    ["Less: Meta ads (FB + IG)", "(8,42,100)", "32% MoM growth"],
    ["Less: Amazon Sponsored", "(4,68,000)", "Holi Edition push"],
    ["Less: Google Ads", "(1,82,400)", "Brand + non-brand"],
    ["Less: Influencer payouts", "(1,97,228)", "12 creators May"],
  ];
  return (
    <div className="max-w-2xl">
      <SheetHeader
        title="CM2 Bridge · CM1 → Contribution Margin 2"
        subtitle="Removing brand-level marketing and customer acquisition spend"
      />
      <DataTable
        headers={["Line", "₹", "Source / Notes"]}
        rows={rows}
        rightAlign={[1]}
      />
      <TotalRow label="CM2" value="₹9,09,854" tone="warn" />
      <p className="text-[10px] mt-2" style={{ color: "var(--text-4)" }}>
        CM2 margin = 15.4% · Down 220 bps MoM · See FINDINGS for analysis.
      </p>
    </div>
  );
}

function EbitdaBridgeSheet() {
  const rows = [
    ["CM2 (from CM2 BRIDGE sheet)", "+9,09,854", ""],
    ["Less: Salaries & wages", "(18,40,000)", "11 FTE + 4 contractors"],
    ["Less: Rent (Bandra office + Bhiwandi WH)", "(4,20,000)", ""],
    ["Less: Software subscriptions", "(1,46,000)", "Tally, Razorpay, Shopify, Klaviyo"],
    ["Less: Utilities & misc OPEX", "(2,84,066)", ""],
    ["Less: Professional fees (CA + legal)", "(2,60,000)", ""],
  ];
  return (
    <div className="max-w-2xl">
      <SheetHeader
        title="EBITDA Bridge · CM2 → EBITDA"
        subtitle="Removing fixed overheads to reach operating profitability"
      />
      <DataTable
        headers={["Line", "₹", "Source / Notes"]}
        rows={rows}
        rightAlign={[1]}
      />
      <TotalRow label="EBITDA" value="₹(20,40,212)" tone="bad" />
      <p className="text-[10px] mt-2" style={{ color: "var(--text-4)" }}>
        EBITDA margin = (34.5%) · Heaviest negative month since November 2025.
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
    { label: "COGS ≡ Inventory consumption", expected: "15,67,704", actual: "15,67,704", delta: "0", ok: true },
    { label: "Salaries ≡ Payroll register total", expected: "18,40,000", actual: "18,40,000", delta: "0", ok: true },
  ];
  return (
    <div className="max-w-2xl">
      <SheetHeader
        title="Tie-Outs · Internal consistency checks"
        subtitle="All checks evaluate to OK or CHECK · pattern =IF(ABS(diff)<=1,&quot;OK&quot;,&quot;CHECK&quot;)"
      />
      <DataTable
        headers={["Check", "Expected", "Actual", "Δ", "Status"]}
        rows={ties.map((t) => [
          t.label,
          t.expected,
          t.actual,
          t.delta,
          { value: t.ok ? "OK" : "CHECK", tone: t.ok ? "good" : "bad" },
        ])}
        rightAlign={[1, 2, 3]}
      />
      <p className="text-[10px] mt-3 italic" style={{ color: "var(--text-4)" }}>
        Conditional formatting in workbook: green fill on OK, red fill on CHECK.
      </p>
    </div>
  );
}

/* ═════════════════════════════════════════════════════════════
   RECEIVABLES & DUNNING SHEETS
   ═════════════════════════════════════════════════════════════ */

const AGED_PARTIES = [
  // 0-30
  { party: "Nykaa E-Retail Pvt Ltd", channel: "Marketplace", outstanding: "₹84,12,500", b1: "₹62,18,000", b2: "₹21,94,500", b3: "₹0", b4: "₹0", oldest: 28 },
  { party: "Amazon Marketplace India", channel: "Marketplace", outstanding: "₹42,18,400", b1: "₹38,40,400", b2: "₹3,78,000", b3: "₹0", b4: "₹0", oldest: 24 },
  { party: "Myntra Designs", channel: "Marketplace", outstanding: "₹18,40,200", b1: "₹14,82,200", b2: "₹3,58,000", b3: "₹0", b4: "₹0", oldest: 18 },
  { party: "Tata 1mg", channel: "Marketplace", outstanding: "₹12,40,000", b1: "₹12,40,000", b2: "₹0", b3: "₹0", b4: "₹0", oldest: 8 },
  // 31-60
  { party: "Reliance Trends Mumbai", channel: "B2B", outstanding: "₹18,42,000", b1: "₹0", b2: "₹18,42,000", b3: "₹0", b4: "₹0", oldest: 52 },
  { party: "Croma Retail", channel: "B2B", outstanding: "₹14,68,000", b1: "₹2,40,000", b2: "₹12,28,000", b3: "₹0", b4: "₹0", oldest: 47 },
  { party: "Smytten Pvt Ltd", channel: "D2C Distributor", outstanding: "₹8,84,000", b1: "₹0", b2: "₹8,84,000", b3: "₹0", b4: "₹0", oldest: 41 },
  { party: "Foxy.in", channel: "D2C Distributor", outstanding: "₹6,12,000", b1: "₹0", b2: "₹6,12,000", b3: "₹0", b4: "₹0", oldest: 38 },
  { party: "Purplle", channel: "Marketplace", outstanding: "₹4,82,000", b1: "₹0", b2: "₹4,82,000", b3: "₹0", b4: "₹0", oldest: 44 },
  // 61-90
  { party: "Vanity Wagon (Bangalore)", channel: "D2C Distributor", outstanding: "₹6,40,000", b1: "₹0", b2: "₹0", b3: "₹6,40,000", b4: "₹0", oldest: 72 },
  { party: "BeautiBox (Pune)", channel: "D2C Distributor", outstanding: "₹4,18,000", b1: "₹0", b2: "₹0", b3: "₹4,18,000", b4: "₹0", oldest: 81 },
  { party: "Salons Direct (Hyderabad)", channel: "B2B", outstanding: "₹7,42,000", b1: "₹0", b2: "₹0", b3: "₹7,42,000", b4: "₹0", oldest: 67 },
  // 90+
  { party: "Maharashtra-Pune-Premium", channel: "D2C Distributor", outstanding: "₹12,00,000", b1: "₹0", b2: "₹0", b3: "₹0", b4: "₹12,00,000", oldest: 124 },
];

function AgedDebtorsSheet() {
  return (
    <div className="max-w-4xl">
      <SheetHeader
        title="Aged Debtors · 13 parties shown of 47"
        subtitle="₹ Indian rupees · sorted by outstanding · oldest bill drives bucket placement"
      />
      <DataTable
        headers={[
          "Party",
          "Channel",
          "Outstanding",
          "0-30",
          "31-60",
          "61-90",
          "90+",
          "Oldest (d)",
        ]}
        rows={AGED_PARTIES.map((p) => [
          p.party,
          p.channel,
          { value: p.outstanding, tone: p.oldest > 90 ? "bad" : p.oldest > 60 ? "warn" : undefined },
          p.b1,
          p.b2,
          p.b3,
          p.b4,
          { value: String(p.oldest), tone: p.oldest > 90 ? "bad" : p.oldest > 60 ? "warn" : undefined },
        ])}
        rightAlign={[2, 3, 4, 5, 6, 7]}
      />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3">
        <TotalRow label="0-30 days" value="₹1,30,20,600" tone="good" />
        <TotalRow label="31-60 days" value="₹53,46,000" tone="warn" />
        <TotalRow label="61-90 days" value="₹18,00,000" tone="warn" />
        <TotalRow label="90+ days" value="₹12,00,000" tone="bad" />
      </div>
      <TotalRow label="Total outstanding" value="₹2,13,66,600" />
    </div>
  );
}

function AgingBucketSheet({ bucket }: { bucket: "0-30" | "31-60" | "61-90" | "90+" }) {
  const filtered = AGED_PARTIES.filter((p) => {
    if (bucket === "0-30") return p.oldest <= 30;
    if (bucket === "31-60") return p.oldest > 30 && p.oldest <= 60;
    if (bucket === "61-90") return p.oldest > 60 && p.oldest <= 90;
    return p.oldest > 90;
  });
  const tone = bucket === "0-30" ? "good" : bucket === "90+" ? "bad" : "warn";
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title={`Aging Bucket · ${bucket} days`}
        subtitle={`${filtered.length} parties in this bucket`}
      />
      <DataTable
        headers={["Party", "Channel", "Outstanding", "Oldest bill", "Days"]}
        rows={filtered.map((p) => [
          p.party,
          p.channel,
          {
            value:
              bucket === "0-30"
                ? p.b1
                : bucket === "31-60"
                ? p.b2
                : bucket === "61-90"
                ? p.b3
                : p.b4,
            tone,
          },
          `INV-${1000 + Math.floor(Math.random() * 1000)}`,
          { value: String(p.oldest), tone },
        ])}
        rightAlign={[2, 4]}
      />
    </div>
  );
}

function DunningDraftsSheet() {
  const drafts = [
    {
      party: "Reliance Trends Mumbai",
      amt: "₹18,42,000",
      tone: "Firm",
      copy: "Reliance team, friendly reminder — invoices RNS-2018, RNS-2102, and RNS-2147 totalling ₹18.42L are 47-52 days past due. Could we expect settlement by 31 May? Happy to schedule a call if helpful.",
      via: "Email + WhatsApp",
    },
    {
      party: "Maharashtra-Pune-Premium",
      amt: "₹12,00,000",
      tone: "Final",
      copy: "Vikram bhai, hum 124 days se ₹12L ka payment wait kar rahe hain. Yeh hamare 4-month-end ke pehle aana zaroori hai. Aaj 4 PM tak call ya WhatsApp confirm karein.",
      via: "WhatsApp + Phone",
    },
    {
      party: "Vanity Wagon (Bangalore)",
      amt: "₹6,40,000",
      tone: "Firm",
      copy: "Pooja, Vanity Wagon team — invoice VW-118 (₹6.40L) is now 72 days past due. As discussed last month, your payment cycle was supposed to be 60d max. Please confirm dispatch by Friday.",
      via: "Email",
    },
    {
      party: "Smytten Pvt Ltd",
      amt: "₹8,84,000",
      tone: "Friendly",
      copy: "Hi Smytten team, hope you're well. Invoices SMT-242 and SMT-258 totalling ₹8.84L are 38-41 days past due. Could we get an ETA when convenient?",
      via: "Email",
    },
  ];
  return (
    <div className="max-w-2xl">
      <SheetHeader
        title="Dunning Drafts · 23 messages queued"
        subtitle="Showing 4 of 23 · review and approve to dispatch via WhatsApp / Email"
      />
      <div className="flex flex-col gap-2">
        {drafts.map((d, i) => (
          <div
            key={i}
            className="rounded-md p-3"
            style={{
              background: "var(--bg-primary)",
              border: "1px solid var(--border)",
            }}
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <span
                className="text-[11.5px] font-bold"
                style={{ color: "var(--text-1)" }}
              >
                {d.party}
              </span>
              <div className="flex items-center gap-1.5">
                <span
                  className="text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded"
                  style={{
                    background:
                      d.tone === "Final"
                        ? "color-mix(in srgb, var(--red) 14%, transparent)"
                        : d.tone === "Firm"
                        ? "color-mix(in srgb, var(--orange) 14%, transparent)"
                        : "color-mix(in srgb, var(--green) 14%, transparent)",
                    color:
                      d.tone === "Final"
                        ? "var(--red)"
                        : d.tone === "Firm"
                        ? "var(--orange)"
                        : "var(--green)",
                  }}
                >
                  {d.tone}
                </span>
                <span
                  className="text-[10.5px] font-bold tabular-nums"
                  style={{ color: "var(--text-1)" }}
                >
                  {d.amt}
                </span>
              </div>
            </div>
            <p
              className="text-[10.5px] leading-relaxed mb-1.5 italic"
              style={{ color: "var(--text-2)" }}
            >
              &ldquo;{d.copy}&rdquo;
            </p>
            <p className="text-[10px]" style={{ color: "var(--text-4)" }}>
              Channel: {d.via}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ═════════════════════════════════════════════════════════════
   PAYABLES SHEETS
   ═════════════════════════════════════════════════════════════ */

function PayablePicksSheet() {
  const rows = [
    ["Shiprocket Logistics", "April freight + COD remit", "₹4,68,200", "MSME · 45d window", { value: "PICK", tone: "good" }, "Due 28 May"],
    ["Sandalwood Suppliers Co (Mysuru)", "Raw material PO-1042", "₹6,18,400", "Cash discount 2% if paid by 30 May", { value: "PICK", tone: "good" }, "Due 30 May"],
    ["Bhiwandi Warehouse Rent", "May rent", "₹2,40,000", "Contractual, no penalty if delayed 7d", { value: "PICK", tone: "good" }, "Due 31 May"],
    ["Klaviyo Marketing Software", "May subscription", "₹84,000", "Auto-debit attached", { value: "PICK", tone: "good" }, "Due 28 May"],
    ["Tata Power Mumbai", "April electricity (office)", "₹62,400", "Recurring, late fee 1.5%", { value: "PICK", tone: "good" }, "Due 27 May"],
    ["Glassware Importers Hyd", "Bottle PO-1038", "₹3,82,000", "Net 60, due Jun 14 — defer", { value: "DEFER", tone: "warn" }, "Due 14 Jun"],
    ["Adobe Creative Cloud", "Annual renewal", "₹1,26,000", "Auto-debit Jun 12", { value: "DEFER", tone: "warn" }, "Due 12 Jun"],
    ["Razorpay Payment Gateway", "May MDR settlement", "₹2,18,400", "Net 90, no rush", { value: "DEFER", tone: "warn" }, "Due 28 Aug"],
  ];
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Payable Picks · Batch sized to ₹15L cap"
        subtitle="5 of 8 vendors picked for this week · keeps HDFC balance above ₹10L floor"
      />
      <DataTable
        headers={["Vendor", "Description", "Amount", "Terms", "Decision", "Due"]}
        rows={rows}
        rightAlign={[2]}
      />
      <div className="grid grid-cols-2 gap-2 mt-3">
        <TotalRow label="This batch" value="₹14,73,000" tone="good" />
        <TotalRow label="Bank after batch" value="₹11,18,432" />
      </div>
    </div>
  );
}

function AllPayablesSheet() {
  const rows = [
    ["VEND-100", "Shiprocket Logistics", "₹4,68,200", "28 May", "Open"],
    ["VEND-101", "Sandalwood Suppliers Co", "₹6,18,400", "30 May", "Open"],
    ["VEND-102", "Bhiwandi Warehouse", "₹2,40,000", "31 May", "Open"],
    ["VEND-103", "Klaviyo", "₹84,000", "28 May", "Open"],
    ["VEND-104", "Tata Power", "₹62,400", "27 May", "Open"],
    ["VEND-105", "Glassware Importers Hyd", "₹3,82,000", "14 Jun", "Open"],
    ["VEND-106", "Adobe Creative Cloud", "₹1,26,000", "12 Jun", "Auto-debit"],
    ["VEND-107", "Razorpay MDR", "₹2,18,400", "28 Aug", "Open"],
    ["VEND-108", "Print Studio Andheri", "₹48,200", "22 Jun", "Open"],
    ["VEND-109", "Aroma Compounds Mumbai", "₹2,84,000", "4 Jun", "Open"],
    ["VEND-110", "GST Consultant (Bhatia & Co)", "₹85,000", "10 Jun", "Open"],
    ["VEND-111", "AWS Hosting", "₹62,800", "1 Jun", "Auto-debit"],
  ];
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="All Open Payables · 12 of 18 shown"
        subtitle="Sorted by due date · Auto-debit items flagged"
      />
      <DataTable
        headers={["Vendor ID", "Vendor", "Amount", "Due date", "Status"]}
        rows={rows}
        rightAlign={[2]}
      />
      <TotalRow label="Total open" value="₹38,78,400" />
    </div>
  );
}

function BankBalancesSheet() {
  const rows = [
    ["HDFC Current 4521 (primary)", "₹14,18,432", "Active", "26 May 6:02 AM"],
    ["ICICI Current 8819 (secondary)", "₹3,82,100", "Active", "26 May 6:02 AM"],
    ["HDFC FD 6624 (90-day, breakable)", "₹10,00,000", "Locked-in", "Matures 18 Jul"],
    ["Cash on hand", "₹42,800", "Petty cash", "26 May 9:00 AM"],
  ];
  return (
    <div className="max-w-2xl">
      <SheetHeader
        title="Bank Balances · Snapshot as of 6:02 AM IST today"
        subtitle="Cash floor is ₹10L on HDFC primary; payable batch sizing respects this"
      />
      <DataTable
        headers={["Account", "Balance", "Status", "Last sync"]}
        rows={rows}
        rightAlign={[1]}
      />
      <TotalRow label="Total liquid" value="₹28,43,332" tone="good" />
      <TotalRow label="Available (excl. locked FD)" value="₹18,43,332" />
    </div>
  );
}

/* ═════════════════════════════════════════════════════════════
   GSTR-2B SHEETS
   ═════════════════════════════════════════════════════════════ */

function GstMatchedSheet() {
  const rows = [
    ["27AAACS1234A1Z5", "Shiprocket Logistics Pvt Ltd", "SR-25-04-1842", "12 Apr 2026", "₹4,68,200", "₹84,276", { value: "MATCHED", tone: "good" }],
    ["29AAFCN8819P1Z7", "Sandalwood Suppliers Co", "SSC-040426", "04 Apr 2026", "₹6,18,400", "₹1,11,312", { value: "MATCHED", tone: "good" }],
    ["27AAACB1234L1Z9", "Bhiwandi Warehouse LLP", "BWH-MAR-2026", "01 Apr 2026", "₹2,40,000", "₹43,200", { value: "MATCHED", tone: "good" }],
    ["29AABCG7755N1Z8", "Glassware Importers", "GLI-1038", "18 Apr 2026", "₹3,82,000", "₹68,760", { value: "MATCHED", tone: "good" }],
    ["27AAFCT1234M1Z2", "Tata Power Mumbai", "TPM-04-2026", "30 Apr 2026", "₹62,400", "₹11,232", { value: "MATCHED", tone: "good" }],
    ["29AAJCA4488K1Z4", "Aroma Compounds Mumbai", "ACM-2026-44", "22 Apr 2026", "₹2,84,000", "₹51,120", { value: "MATCHED", tone: "good" }],
    ["27AABCP6610M1Z3", "Print Studio Andheri", "PSA-1102", "27 Apr 2026", "₹48,200", "₹8,676", { value: "MATCHED", tone: "good" }],
    ["27AAACK4488K1Z5", "Klaviyo (India entity)", "KLV-MAY-2026", "01 May 2026", "₹84,000", "₹15,120", { value: "MATCHED", tone: "good" }],
  ];
  return (
    <div className="max-w-4xl">
      <SheetHeader
        title="MATCHED · 248 invoices · Total taxable ₹73.24L · ITC ₹13.18L"
        subtitle="Showing 8 of 248 · matched on GSTIN + invoice number + date + amount within ₹100 tolerance"
      />
      <DataTable
        headers={["Vendor GSTIN", "Vendor Name", "Invoice #", "Date", "Taxable", "ITC", "Status"]}
        rows={rows}
        rightAlign={[4, 5]}
      />
      <div className="grid grid-cols-3 gap-2 mt-3">
        <TotalRow label="Invoices matched" value="248" tone="good" />
        <TotalRow label="Total taxable" value="₹73,24,000" />
        <TotalRow label="Eligible ITC" value="₹13,18,320" tone="good" />
      </div>
    </div>
  );
}

function GstPartialSheet() {
  const rows = [
    [
      "29AABCG7755N1Z8",
      "Glassware Importers",
      "GLI-1041",
      "₹2,18,400 (book)",
      "₹2,17,820 (portal)",
      "Amount diff ₹580",
      { value: "TOLERATE", tone: "warn" },
    ],
    [
      "27AAFCT1234M1Z2",
      "Tata Power Mumbai",
      "TPM-04A-2026",
      "₹62,400 (book)",
      "₹62,400 (portal)",
      "Date 30 Apr vs 02 May",
      { value: "TOLERATE", tone: "warn" },
    ],
    [
      "27AAACS1234A1Z5",
      "Shiprocket Logistics",
      "SR-25-04-1843",
      "₹3,84,200 (book)",
      "₹3,84,200 (portal)",
      "Book invoice 1843 vs portal 1834 — likely typo",
      { value: "CONFIRM", tone: "warn" },
    ],
    [
      "29AAJCA4488K1Z4",
      "Aroma Compounds Mumbai",
      "ACM-2026-45",
      "₹2,84,000 (book)",
      "₹2,68,000 (portal)",
      "Amount diff ₹16,000 — credit note ACM-CN-2026-12 likely",
      { value: "INVESTIGATE", tone: "warn" },
    ],
    [
      "27AABCP6610M1Z3",
      "Print Studio Andheri",
      "PSA-1103",
      "₹48,200 (book)",
      "₹48,200 (portal)",
      "Reverse charge marker mismatch — portal says RCM",
      { value: "INVESTIGATE", tone: "warn" },
    ],
  ];
  return (
    <div className="max-w-4xl">
      <SheetHeader
        title="PARTIAL MATCH · 12 invoices"
        subtitle="Same GSTIN + invoice # but ≥1 field differs · review and resolve per row"
      />
      <DataTable
        headers={[
          "Vendor GSTIN",
          "Vendor Name",
          "Invoice #",
          "Book value",
          "Portal value",
          "Mismatch reason",
          "Action",
        ]}
        rows={rows}
      />
      <p className="text-[10px] mt-3" style={{ color: "var(--text-4)" }}>
        TOLERATE = within ₹1,000 / 7-day tolerance auto-suggested.{" "}
        CONFIRM = likely typo, one-click resolve. INVESTIGATE = needs the vendor or your call.
      </p>
    </div>
  );
}

function GstUnmatchedSheet() {
  const rows = [
    [
      "29AAACR4488L1Z3",
      "Reliance Trends Mumbai (vendor side)",
      "RTM-2026-118",
      "₹1,84,000",
      "₹33,120",
      "On portal, missing in book — vendor not in master",
      { value: "ADD VENDOR", tone: "warn" },
    ],
    [
      "27AABCC5566D1Z7",
      "Croma Retail (vendor side)",
      "CR-IN-2026-2244",
      "₹84,200",
      "₹15,156",
      "On portal, missing in book — pending vendor onboarding",
      { value: "ADD VENDOR", tone: "warn" },
    ],
    [
      "Book-only",
      "Bombay Couriers Pvt Ltd",
      "BCP-118",
      "₹42,000",
      "₹7,560",
      "In book, missing in portal — vendor not GST registered?",
      { value: "FLAG", tone: "bad" },
    ],
  ];
  return (
    <div className="max-w-4xl">
      <SheetHeader
        title="UNMATCHED · 3 invoices"
        subtitle="Either portal-only (vendor not in master) or book-only (vendor not on portal)"
      />
      <DataTable
        headers={[
          "Vendor GSTIN",
          "Vendor Name",
          "Invoice #",
          "Taxable",
          "ITC at stake",
          "Reason",
          "Action",
        ]}
        rows={rows}
        rightAlign={[3, 4]}
      />
      <TotalRow label="ITC at stake on unmatched" value="₹55,836" tone="warn" />
    </div>
  );
}

function GstFilingDraftSheet() {
  return (
    <div className="max-w-2xl">
      <SheetHeader
        title="Filing Draft · GSTR-3B preview for June filing"
        subtitle="Numbers ready to file · review and submit via GSTN portal"
      />

      <p
        className="text-[10.5px] font-bold uppercase tracking-wider mb-2 mt-1"
        style={{ color: "var(--text-4)" }}
      >
        Outward supplies (Table 3.1)
      </p>
      <DataTable
        headers={["Line", "Taxable value", "IGST", "CGST", "SGST"]}
        rows={[
          ["a — Outward taxable (other than zero-rated)", "₹54,82,000", "₹0", "₹4,93,380", "₹4,93,380"],
          ["b — Outward taxable (zero-rated)", "₹4,26,142", "₹0", "₹0", "₹0"],
          ["c — Other outward (nil-rated, exempt)", "₹0", "₹0", "₹0", "₹0"],
          ["d — Inward supplies (reverse charge)", "₹48,200", "₹0", "₹4,338", "₹4,338"],
        ]}
        rightAlign={[1, 2, 3, 4]}
      />

      <p
        className="text-[10.5px] font-bold uppercase tracking-wider mb-2 mt-4"
        style={{ color: "var(--text-4)" }}
      >
        Eligible ITC (Table 4)
      </p>
      <DataTable
        headers={["Line", "IGST", "CGST", "SGST"]}
        rows={[
          ["a — ITC available (full)", "₹0", "₹6,59,160", "₹6,59,160"],
          ["b — ITC reversed (Rule 42/43)", "₹0", "₹0", "₹0"],
          ["c — Net ITC available", "₹0", "₹6,59,160", "₹6,59,160"],
          ["d — Ineligible ITC", "₹0", "₹0", "₹0"],
        ]}
        rightAlign={[1, 2, 3]}
      />

      <p
        className="text-[10.5px] font-bold uppercase tracking-wider mb-2 mt-4"
        style={{ color: "var(--text-4)" }}
      >
        Net cash position
      </p>
      <TotalRow label="Tax payable" value="₹9,86,760" />
      <TotalRow label="Net ITC available" value="₹13,18,320" tone="good" />
      <TotalRow label="Net cash refund / carry forward" value="₹3,31,560" tone="good" />
    </div>
  );
}

/* ═════════════════════════════════════════════════════════════
   BANK RECON SHEETS
   ═════════════════════════════════════════════════════════════ */

function BankExceptionsSheet() {
  const rows = [
    [
      "22 May 2026",
      "Credit",
      "₹12,40,000",
      "UTR-HDFC8842-552",
      "On bank, missing in book",
      { value: "NEEDS YOUR CALL", tone: "bad" },
    ],
    [
      "18 May 2026",
      "Debit",
      "₹84,000",
      "Klaviyo · auto-debit",
      "On bank, book entry pending",
      { value: "AUTO-MATCH PROPOSED", tone: "warn" },
    ],
    [
      "14 May 2026",
      "Debit",
      "₹620",
      "HDFC service charge",
      "Bank charge — book entry missing",
      { value: "AUTO-POST", tone: "good" },
    ],
    [
      "10 May 2026",
      "Credit",
      "₹4,82,000",
      "UTR-ICICI-9981-118",
      "Nykaa receipt · invoice INV-1204 matched 99%",
      { value: "AUTO-MATCH PROPOSED", tone: "warn" },
    ],
    [
      "08 May 2026",
      "Debit",
      "₹125",
      "GST levy on charge",
      "Bank charge derivative",
      { value: "AUTO-POST", tone: "good" },
    ],
  ];
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Exceptions · 5 entries need review"
        subtitle="From 124 bank transactions · 119 auto-matched cleanly"
      />
      <DataTable
        headers={["Date", "Type", "Amount", "Reference", "Reason", "Action"]}
        rows={rows}
        rightAlign={[2]}
      />
      <p className="text-[10px] mt-3" style={{ color: "var(--text-4)" }}>
        AUTO-POST = under ₹500 bank charges, no approval needed.
        AUTO-MATCH PROPOSED = high-confidence match suggestion, one-click confirm.
        NEEDS YOUR CALL = escalated to chat for resolution.
      </p>
    </div>
  );
}

function ProposedVouchersSheet() {
  const rows = [
    [
      "V-PROP-001",
      "Receipt voucher · Nykaa E-Retail",
      "₹4,82,000",
      "INV-1204 settlement · UTR matched",
      "Cr Nykaa · Dr HDFC Bank",
      { value: "READY", tone: "good" },
    ],
    [
      "V-PROP-002",
      "Payment voucher · Klaviyo",
      "₹84,000",
      "May subscription · auto-debit",
      "Dr Software Subscription · Cr HDFC Bank",
      { value: "READY", tone: "good" },
    ],
    [
      "V-PROP-003",
      "Journal voucher · Bank Charges",
      "₹620",
      "HDFC service charge for May",
      "Dr Bank Charges · Cr HDFC Bank",
      { value: "READY", tone: "good" },
    ],
    [
      "V-PROP-004",
      "Journal voucher · GST on Bank Charges",
      "₹125",
      "GST on HDFC charge",
      "Dr Bank Charges (GST portion) · Cr HDFC Bank",
      { value: "READY", tone: "good" },
    ],
  ];
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Proposed Vouchers · 4 ready to post"
        subtitle="Review-only · nothing posts to Tally without your one-click confirm"
      />
      <DataTable
        headers={["Voucher ID", "Type", "Amount", "Description", "Ledger entries", "Status"]}
        rows={rows}
        rightAlign={[2]}
      />
      <div
        className="mt-3 rounded-md p-3 flex items-center justify-between gap-2"
        style={{
          background: "color-mix(in srgb, var(--green) 6%, transparent)",
          border: "1px solid color-mix(in srgb, var(--green) 26%, transparent)",
        }}
      >
        <span className="text-[11px]" style={{ color: "var(--text-2)" }}>
          All 4 vouchers are within your draft-only thresholds. Approve to post to Tally.
        </span>
        <button
          className="text-[11px] font-semibold px-3 py-1.5 rounded cursor-pointer"
          style={{ background: "var(--green)", color: "white" }}
        >
          Post all 4 → Tally
        </button>
      </div>
    </div>
  );
}

/* ═════════════════════════════════════════════════════════════
   STOCK PROCEDURE SHEETS — Reorder Recommendations +
   Dead Stock Liquidation Plan workpapers
   ═════════════════════════════════════════════════════════════ */

function ReorderListSheet() {
  const rows = [
    [
      "SKU-001",
      "Sandalwood Oil Bar (100g)",
      "1,420",
      "78.9",
      "18d",
      "14d",
      "2,800",
      "₹6,18,400",
      { value: "URGENT", tone: "bad" },
    ],
    [
      "SKU-007",
      "Vetiver Body Wash (250ml)",
      "2,150",
      "76.8",
      "28d",
      "10d",
      "3,200",
      "₹5,12,000",
      { value: "PLAN", tone: "warn" },
    ],
    [
      "SKU-004",
      "Rose Attar Roll-On (10ml)",
      "3,840",
      "120.0",
      "32d",
      "12d",
      "5,400",
      "₹3,51,000",
      { value: "PLAN", tone: "warn" },
    ],
    [
      "SKU-012",
      "Neem Face Wash (100ml)",
      "4,210",
      "131.6",
      "32d",
      "8d",
      "—",
      "—",
      { value: "OK", tone: "good" },
    ],
    [
      "SKU-008",
      "Hibiscus Hair Oil (200ml)",
      "1,920",
      "20.4",
      "94d",
      "10d",
      "—",
      "—",
      { value: "SLOW-MOVING", tone: "warn" },
    ],
  ];
  return (
    <div className="max-w-4xl">
      <SheetHeader
        title="Reorder List · 3 SKUs need PO this week"
        subtitle="Showing 5 of 32 SKUs · sorted by safety-margin urgency"
      />
      <DataTable
        headers={[
          "SKU",
          "Item",
          "Stock",
          "Velocity (units/d)",
          "Cover (d)",
          "Lead (d)",
          "Rec. qty",
          "Cash impact",
          "Status",
        ]}
        rows={rows}
        rightAlign={[2, 3, 4, 5, 6, 7]}
      />
      <TotalRow label="Total cash impact (3 SKUs)" value="₹14,82,000" tone="warn" />
      <p className="text-[10px] mt-2 italic" style={{ color: "var(--text-4)" }}>
        Velocity = 90-day rolling sell-through. Cover = current stock / velocity. Safety margin = cover − lead time.
        Anything ≤ 7d safety margin gets flagged.
      </p>
    </div>
  );
}

function SupplierOptionsSheet() {
  const rows = [
    ["Sandalwood Oil Bar (100g)", "Mysuru Sandalwood Co.", "₹221/unit", "14d", "96%", "Net 30", { value: "RECOMMENDED", tone: "good" }],
    ["Sandalwood Oil Bar (100g)", "Bangalore Aroma Pvt Ltd", "₹212/unit", "12d", "78%", "Net 45", { value: "ALT", tone: "warn" }],
    ["Sandalwood Oil Bar (100g)", "Coorg Organics", "₹248/unit", "18d", "99%", "Cash", { value: "PREMIUM", tone: "warn" }],
    ["Vetiver Body Wash", "Tamil Naturals", "₹160/unit", "10d", "92%", "Net 30", { value: "RECOMMENDED", tone: "good" }],
    ["Vetiver Body Wash", "Andhra Aromatics", "₹152/unit", "14d", "84%", "Net 45", { value: "ALT", tone: "warn" }],
    ["Rose Attar Roll-On", "Kannauj Attar Co.", "₹65/unit", "12d", "94%", "Net 30", { value: "RECOMMENDED", tone: "good" }],
  ];
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Supplier Options · ranked per SKU"
        subtitle="Recommended supplier per SKU plus alternatives · ranked by price × reliability × cash-friendly terms"
      />
      <DataTable
        headers={["Item", "Supplier", "Price", "Lead", "On-time %", "Terms", "Rank"]}
        rows={rows}
        rightAlign={[2, 3, 4]}
      />
      <p className="text-[10px] mt-3 italic" style={{ color: "var(--text-4)" }}>
        Rank weights: 40% price, 35% on-time delivery, 25% payment terms. Premium options surface when reliability outweighs the price gap at current cover levels.
      </p>
    </div>
  );
}

function VelocityAnalysisSheet() {
  const rows = [
    ["SKU-001", "Sandalwood Oil Bar (100g)", "78.9", "82.4", "75.1", "70.8", { value: "+11.4%", tone: "good" }],
    ["SKU-007", "Vetiver Body Wash (250ml)", "76.8", "74.2", "78.4", "77.0", { value: "−0.3%", tone: "warn" }],
    ["SKU-004", "Rose Attar Roll-On (10ml)", "120.0", "128.6", "108.4", "98.2", { value: "+22.2%", tone: "good" }],
    ["SKU-012", "Neem Face Wash (100ml)", "131.6", "128.2", "134.0", "130.8", { value: "+0.6%", tone: undefined }],
    ["SKU-008", "Hibiscus Hair Oil (200ml)", "20.4", "18.2", "24.8", "32.1", { value: "−36.5%", tone: "bad" }],
    ["SKU-014", "Khus Aftershave (50ml)", "11.3", "9.8", "14.2", "18.4", { value: "−38.6%", tone: "bad" }],
  ];
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Velocity Analysis · units/day, 30-day rolling"
        subtitle="Current vs trailing 3 months · trend column = % change from 90-day mean"
      />
      <DataTable
        headers={["SKU", "Item", "Current", "1mo back", "2mo back", "3mo back", "Trend"]}
        rows={rows}
        rightAlign={[2, 3, 4, 5]}
      />
    </div>
  );
}

function CashImpactSheet() {
  return (
    <div className="max-w-2xl">
      <SheetHeader
        title="Cash Impact · if all 3 reorders approved this week"
        subtitle="Bank balance after the batch vs current cash floor (₹10L)"
      />
      <DataTable
        headers={["Line", "Amount", "Notes"]}
        rows={[
          ["Current HDFC balance", "₹14,18,432", "as of 6:02 AM IST today"],
          ["Sandalwood Oil PO", "(₹6,18,400)", "Net 30 — paid in 30 days"],
          ["Vetiver Body Wash PO", "(₹5,12,000)", "Net 30"],
          ["Rose Attar Roll-On PO", "(₹3,51,000)", "Net 30"],
          ["Bank balance after batch (if all paid today)", "(₹62,968)", "BELOW cash floor — staggered approach needed"],
          ["Bank balance with Net-30 terms honored", "₹14,18,432", "PO drafted now, cash leaves in 30d"],
        ]}
        rightAlign={[1]}
      />
      <TotalRow label="Total cash committed" value="₹14,82,000" tone="warn" />
      <TotalRow label="If we stagger (Sandalwood first)" value="₹8,00,032 left after Sandalwood" tone="good" />
    </div>
  );
}

function DeadStockPicksSheet() {
  const rows = [
    ["SKU-018", "Holi Edition Gift Set", "612", "₹2,96,820", "4 months", "Discontinued (seasonal)", { value: "LIQUIDATE", tone: "warn" }],
    ["SKU-014", "Khus Aftershave (50ml)", "880", "₹4,57,600", "5 months", "Low velocity", { value: "BUNDLE", tone: "warn" }],
    ["SKU-008", "Hibiscus Hair Oil (200ml)", "1,920", "₹6,52,800", "4 months", "Reformulation pending", { value: "BUNDLE", tone: "warn" }],
    ["SKU-022", "Refill Pouches (assorted)", "5,640", "₹5,35,800", "3.5 months", "Low awareness", { value: "DONATE", tone: "good" }],
    ["SKU-027", "Sandalwood Beard Oil (50ml)", "320", "₹2,88,000", "6 months", "Out of category fit", { value: "LIQUIDATE", tone: "warn" }],
    ["SKU-031", "Khus After-Bath Powder (legacy)", "2,180", "₹1,12,000", "14 months", "Discontinued 14 months ago", { value: "WRITE-OFF", tone: "bad" }],
  ];
  return (
    <div className="max-w-4xl">
      <SheetHeader
        title="Dead Stock Picks · 6 SKUs · ₹34.18L locked"
        subtitle="All SKUs with 90+ days no movement · recommended action per row"
      />
      <DataTable
        headers={["SKU", "Item", "Qty", "COGS locked", "Age", "Why dead", "Action"]}
        rows={rows}
        rightAlign={[2, 3]}
      />
      <TotalRow label="Total locked" value="₹34,18,000" tone="warn" />
      <TotalRow label="Recoverable via plan" value="₹13,62,000" tone="good" />
      <TotalRow label="Recommended write-offs" value="₹1,12,000" tone="bad" />
    </div>
  );
}

function LiquidationPlanSheet() {
  const rows = [
    [
      "Holi Edition Gift Set",
      "612",
      "40% off MRP",
      "Marketplace (Amazon + Nykaa)",
      "4 weeks",
      "₹3,20,000",
      { value: "₹+24K net", tone: "good" },
    ],
    [
      "Sandalwood Beard Oil",
      "320",
      "35% off MRP",
      "Influencer pack-in (12 micro-creators)",
      "6 weeks",
      "₹2,42,000",
      { value: "₹−46K net", tone: "warn" },
    ],
    [
      "Refill Pouches (assorted)",
      "5,640",
      "Donation",
      "NGO partner (Cleanliness Drive)",
      "2 weeks",
      "₹0 cash · ₹1.6L tax benefit",
      { value: "₹+1.6L net", tone: "good" },
    ],
  ];
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Liquidation Plan · standalone exits"
        subtitle="3 SKUs better as standalone discount / donation than bundled · bundle plays on next sheet"
      />
      <DataTable
        headers={["Item", "Qty", "Mechanism", "Channel", "Window", "Gross recovery", "Net after costs"]}
        rows={rows}
        rightAlign={[1]}
      />
      <TotalRow label="Total gross recovery" value="₹5,62,000" tone="good" />
      <TotalRow label="Net (after marketing + tax benefit)" value="₹1,38,000" />
    </div>
  );
}

function BundleOpportunitiesSheet() {
  const rows = [
    [
      "Khus Aftershave + Vetiver Body Wash",
      "Festive Grooming Trio (M)",
      "880 + 600",
      "₹1,499 (vs ₹1,840 separate)",
      "4 weeks",
      "₹8,40,000",
    ],
    [
      "Hibiscus Hair Oil + Rose Attar",
      "Self-Care Sunday Box",
      "1,920 + 480",
      "₹1,299 (vs ₹1,560 separate)",
      "6 weeks",
      "₹7,60,000",
    ],
  ];
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Bundle Opportunities · 2 plays"
        subtitle="Dead-stock items paired with top-sellers · matched on customer segment + use-case"
      />
      <DataTable
        headers={["Bundle", "Name", "Qty mix", "Bundle price", "Window", "Projected recovery"]}
        rows={rows}
        rightAlign={[5]}
      />
      <TotalRow label="Combined bundle recovery" value="₹16,00,000" tone="good" />
      <p className="text-[10px] mt-2 italic" style={{ color: "var(--text-4)" }}>
        Bundle recovery assumes 28% sell-through within window (matches your Holi Trio campaign in March).
      </p>
    </div>
  );
}

function WriteOffQueueSheet() {
  const rows = [
    [
      "Khus After-Bath Powder (legacy)",
      "SKU-031",
      "2,180 units",
      "₹1,12,000",
      "Discontinued 14 months ago · 4-year-old stock · won't move at any discount above COGS",
      "₹33,600 (30% tax benefit at 30% bracket)",
    ],
  ];
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Write-Off Queue · 1 SKU recommended"
        subtitle="Items better written off than discounted · tax benefit + warehouse space + clean books"
      />
      <DataTable
        headers={["Item", "SKU", "Qty", "Hit at COGS", "Why write-off", "Tax benefit"]}
        rows={rows}
        rightAlign={[2, 3, 5]}
      />
      <p className="text-[10px] mt-3 italic" style={{ color: "var(--text-4)" }}>
        Requires Stock Journal voucher (Decrease) + write-off ledger debit. Sunil to draft, Yogesh to approve before posting.
      </p>
    </div>
  );
}

/* ═════════════════════════════════════════════════════════════
   TOP CUSTOMER HEALTH SCAN SHEETS — sales workpapers
   ═════════════════════════════════════════════════════════════ */

const TOP_CUSTOMERS = [
  { rank: 1, name: "Nykaa E-Retail Pvt Ltd", channel: "Marketplace", revenue: "₹84,12,500", aov: "₹52,400", orders: 161, last: "5 days ago", health: "good" },
  { rank: 2, name: "Amazon Marketplace India", channel: "Marketplace", revenue: "₹42,18,400", aov: "₹38,100", orders: 111, last: "2 days ago", health: "good" },
  { rank: 3, name: "Reliance Trends Mumbai", channel: "B2B", revenue: "₹28,40,000", aov: "₹4,73,000", orders: 6, last: "12 days ago", health: "warn" },
  { rank: 4, name: "Myntra Designs", channel: "Marketplace", revenue: "₹22,80,500", aov: "₹28,500", orders: 80, last: "4 days ago", health: "good" },
  { rank: 5, name: "Tata 1mg", channel: "Marketplace", revenue: "₹18,40,000", aov: "₹31,200", orders: 59, last: "7 days ago", health: "good" },
  { rank: 6, name: "Smytten Pvt Ltd", channel: "D2C Distributor", revenue: "₹14,68,000", aov: "₹2,44,000", orders: 6, last: "26 days ago", health: "bad" },
  { rank: 7, name: "Croma Retail", channel: "B2B", revenue: "₹12,84,000", aov: "₹3,21,000", orders: 4, last: "18 days ago", health: "warn" },
  { rank: 8, name: "Purplle", channel: "Marketplace", revenue: "₹11,20,000", aov: "₹22,400", orders: 50, last: "8 days ago", health: "good" },
  { rank: 9, name: "Vanity Wagon (Bangalore)", channel: "D2C Distributor", revenue: "₹9,40,000", aov: "₹1,56,700", orders: 6, last: "31 days ago", health: "bad" },
  { rank: 10, name: "Maharashtra-Pune-Premium", channel: "D2C Distributor", revenue: "₹8,80,000", aov: "₹1,10,000", orders: 8, last: "124 days ago", health: "bad" },
  { rank: 11, name: "Foxy.in", channel: "D2C Distributor", revenue: "₹7,18,000", aov: "₹89,800", orders: 8, last: "11 days ago", health: "good" },
  { rank: 12, name: "BeautiBox (Pune)", channel: "D2C Distributor", revenue: "₹6,42,000", aov: "₹91,700", orders: 7, last: "22 days ago", health: "warn" },
];

function TopCustomersSheet() {
  return (
    <div className="max-w-4xl">
      <SheetHeader
        title="Top 20 Customers · Ranked by revenue (90-day lookback)"
        subtitle="12 of 20 shown · ₹2.66Cr total across top-20 (89% of total revenue)"
      />
      <DataTable
        headers={["#", "Customer", "Channel", "Revenue", "AOV", "Orders", "Last order", "Health"]}
        rows={TOP_CUSTOMERS.map((c) => [
          String(c.rank),
          c.name,
          c.channel,
          c.revenue,
          c.aov,
          String(c.orders),
          c.last,
          {
            value: c.health === "good" ? "HEALTHY" : c.health === "warn" ? "WATCH" : "AT RISK",
            tone: c.health,
          },
        ])}
        rightAlign={[0, 3, 4, 5]}
      />
      <div className="grid grid-cols-3 gap-2 mt-3">
        <TotalRow label="Healthy" value="6 customers" tone="good" />
        <TotalRow label="Watch" value="3 customers" tone="warn" />
        <TotalRow label="At risk" value="3 customers" tone="bad" />
      </div>
    </div>
  );
}

function AtRiskSheet() {
  const rows = [
    [
      "Maharashtra-Pune-Premium",
      "₹8,80,000 LTV",
      "124d since last order",
      "Order cadence collapsed (was 14d, now 124d+)",
      { value: "URGENT", tone: "bad" },
    ],
    [
      "Vanity Wagon (Bangalore)",
      "₹9,40,000 LTV",
      "31d since last order",
      "Skipped May restock for first time in 14 months",
      { value: "HIGH", tone: "bad" },
    ],
    [
      "Smytten Pvt Ltd",
      "₹14,68,000 LTV",
      "26d since last order",
      "Promise-to-pay broken on 24 May · order pipeline froze",
      { value: "HIGH", tone: "bad" },
    ],
    [
      "Reliance Trends Mumbai",
      "₹28,40,000 LTV",
      "12d since last order",
      "AOV dropped 32% WoW · still ordering but smaller sets",
      { value: "WATCH", tone: "warn" },
    ],
    [
      "Croma Retail",
      "₹12,84,000 LTV",
      "18d since last order",
      "Order count steady but margin slipped 5pts on last 3 orders",
      { value: "WATCH", tone: "warn" },
    ],
    [
      "BeautiBox (Pune)",
      "₹6,42,000 LTV",
      "22d since last order",
      "Was 16d-cadence, slipping to 22d+ over last 3 months",
      { value: "WATCH", tone: "warn" },
    ],
  ];
  return (
    <div className="max-w-4xl">
      <SheetHeader
        title="At-Risk Customers · 6 flagged"
        subtitle="Ranked by LTV at risk · combines recency, cadence shifts, and AOV drops"
      />
      <DataTable
        headers={["Customer", "LTV at risk", "Last order", "Why I flagged this", "Urgency"]}
        rows={rows}
      />
      <TotalRow label="Total LTV at risk" value="₹80,54,000" tone="bad" />
    </div>
  );
}

function OpportunitySheet() {
  const rows = [
    [
      "Tata 1mg",
      "₹18,40,000 LTV · 59 orders",
      "Ordering only sandalwood line · never tried fragrance",
      "Cross-sell Khus Aftershave + Rose Attar — projected ₹4-6L incremental",
      { value: "HIGH", tone: "good" },
    ],
    [
      "Foxy.in",
      "₹7,18,000 LTV · 8 orders",
      "Below tier-2 distributor threshold · could move up if volume grows",
      "Offer 12% bulk discount on next ₹5L order · payback on margin in 2 months",
      { value: "MEDIUM", tone: "good" },
    ],
    [
      "Amazon Marketplace India",
      "₹42,18,400 LTV · 111 orders",
      "Stock-out on Holi Edition twice this month · lost orders",
      "Increase Amazon reorder point by 30% for Holi Edition + Rose Attar",
      { value: "HIGH", tone: "good" },
    ],
    [
      "Nykaa E-Retail",
      "₹84,12,500 LTV · 161 orders",
      "Best customer · zero CRM touch in last 90 days",
      "Schedule a QBR call · understand their roadmap · expand SKU mix",
      { value: "STRATEGIC", tone: "good" },
    ],
  ];
  return (
    <div className="max-w-4xl">
      <SheetHeader
        title="Opportunity Customers · 4 surfaced"
        subtitle="High-LTV customers where there's clear upside left on the table"
      />
      <DataTable
        headers={["Customer", "Current", "Signal", "Suggested move", "Priority"]}
        rows={rows}
      />
      <TotalRow label="Total incremental opportunity (12mo)" value="~₹18-24L" tone="good" />
    </div>
  );
}

function SuggestedActionsSheet() {
  const rows = [
    [
      "Maharashtra-Pune-Premium",
      "📞 CALL",
      "Vikram (owner)",
      "Direct call before tomorrow's auto-reminder · check if relationship is over or just paused",
      "Yogesh",
      "Today",
    ],
    [
      "Smytten Pvt Ltd",
      "📞 CALL",
      "Riya (procurement)",
      "Promise-to-pay broken · ask if cash crunch or relationship issue",
      "Sunil",
      "Today",
    ],
    [
      "Vanity Wagon",
      "💌 EMAIL",
      "Pooja (buying)",
      "Check on May restock skip · is this seasonal or a deeper signal",
      "Rahul",
      "This week",
    ],
    [
      "Nykaa E-Retail",
      "📅 SCHEDULE QBR",
      "AR + Buying team",
      "Quarterly review · expansion conversation · SKU roadmap alignment",
      "Yogesh",
      "Next 2 weeks",
    ],
    [
      "Tata 1mg",
      "💡 CROSS-SELL",
      "Aditya (buying)",
      "Pitch Khus Aftershave + Rose Attar · cross-sell into existing channel",
      "Rahul",
      "Next 2 weeks",
    ],
    [
      "Amazon Marketplace India",
      "📦 OPERATIONS",
      "n/a (system)",
      "Increase Holi Edition + Rose Attar reorder point by 30% · prevent stockouts",
      "Sunil",
      "This week",
    ],
    [
      "Foxy.in",
      "🎁 OFFER",
      "Sneha (buying)",
      "12% bulk discount on next ₹5L order · payback in 2 months on margin",
      "Rahul",
      "Next week",
    ],
    [
      "Reliance Trends Mumbai",
      "💌 EMAIL",
      "Procurement team",
      "AOV down 32% WoW · check if mix change or budget pull · ask before assuming",
      "Rahul",
      "This week",
    ],
  ];
  return (
    <div className="max-w-4xl">
      <SheetHeader
        title="Suggested Actions · 8 per-customer next-steps"
        subtitle="One specific action per customer · owner assigned · ranked by urgency"
      />
      <DataTable
        headers={["Customer", "Action", "Contact", "Why + how", "Owner", "When"]}
        rows={rows}
      />
      <p className="text-[10px] mt-3 italic" style={{ color: "var(--text-4)" }}>
        Owner suggestions are derived from your team's existing party-relationship map in Tally. Override on any row.
      </p>
    </div>
  );
}

/* ═════════════════════════════════════════════════════════════
   DOCX MEMO PREVIEW (used for docx deliverables)
   ═════════════════════════════════════════════════════════════ */

function DocxMemoPreview({ job }: { job: Job }) {
  return (
    <article
      className="max-w-2xl mx-auto p-8 my-6 rounded"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <p
        className="text-[10px] uppercase tracking-wider font-semibold mb-1"
        style={{ color: "var(--text-4)" }}
      >
        Riko Procedures · {job.procedure_name}
      </p>
      <h1
        className="text-[20px] font-bold leading-tight mb-1"
        style={{
          color: "var(--text-1)",
          fontFamily: "'Space Grotesk', sans-serif",
        }}
      >
        {job.client_name} · {extractPeriodFromJob(job)}
      </h1>
      <p className="text-[10.5px] mb-5" style={{ color: "var(--text-3)" }}>
        Prepared by Riko · Reviewer required · {job.age}
      </p>

      {/* Riko-voice assumptions block — promoted to the top of the
          memo per Rillet output grammar: tell the reader what you
          assumed before they read the conclusions. */}
      {job.assumptions && job.assumptions.length > 0 && (
        <div
          className="rounded p-3 mb-5"
          style={{
            background: "color-mix(in srgb, var(--blue) 6%, transparent)",
            border: "1px solid color-mix(in srgb, var(--blue) 22%, transparent)",
          }}
        >
          <p
            className="text-[10px] uppercase tracking-wider font-bold mb-1.5"
            style={{ color: "var(--blue)" }}
          >
            Here&apos;s what I assumed
          </p>
          <ul className="text-[11px] leading-relaxed pl-4" style={{ color: "var(--text-2)" }}>
            {job.assumptions.map((a, i) => (
              <li key={i} style={{ listStyle: "disc" }}>
                {a}
              </li>
            ))}
          </ul>
        </div>
      )}

      {job.summary_paragraph && (
        <p
          className="text-[12.5px] leading-relaxed mb-4"
          style={{ color: "var(--text-2)" }}
        >
          {job.summary_paragraph}
        </p>
      )}

      {job.key_results && job.key_results.length > 0 && (
        <>
          <h2
            className="text-[14px] font-bold mt-5 mb-2"
            style={{ color: "var(--text-1)" }}
          >
            Highlights
          </h2>
          <ul className="text-[12px] leading-relaxed pl-4 mb-4" style={{ color: "var(--text-2)" }}>
            {job.key_results.map((kr) => (
              <li key={kr.label} style={{ listStyle: "disc" }}>
                <strong>{kr.label}:</strong> {kr.value}
              </li>
            ))}
          </ul>
        </>
      )}

      {job.findings_paragraphs && job.findings_paragraphs.length > 0 && (
        <>
          <h2
            className="text-[14px] font-bold mt-5 mb-2"
            style={{ color: "var(--text-1)" }}
          >
            Notable findings
          </h2>
          <div className="flex flex-col gap-3">
            {job.findings_paragraphs.map((p, i) => (
              <p key={i} className="text-[12px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                {p}
              </p>
            ))}
          </div>
        </>
      )}
    </article>
  );
}
