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

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  X,
  Download,
  ExternalLink,
  Maximize2,
  Minimize2,
  Search,
  Link2,
  Mail,
  MessageCircle,
  FileSpreadsheet,
  FileText,
  Cloud,
  Check,
  Share2,
  Database,
  Pencil,
  Bold,
  Italic,
  Underline,
  Palette,
  Highlighter,
  AlignLeft,
  AlignCenter,
  AlignRight,
  List,
  ListOrdered,
  RemoveFormatting,
  ChevronDown,
  type LucideIcon,
} from "lucide-react";
import { StatCardRow } from "@/components/ui/stat-card";
import { ReasoningEntryCard } from "@/components/entries/reasoning-entry-card";
import { TraceableValue } from "@/components/work/traceable-value";
import type { LedgerImpact } from "@/lib/data";
import {
  type JobDeliverable,
  type Job,
  type Procedure,
  type ProcedureXlsxTab,
  getProcedure,
} from "@/lib/procedures";
import { useRbac } from "@/lib/rbac-context";
import {
  canEntryAction,
  canApproveAmount,
  requiredApproverForAmount,
} from "@/lib/rbac";
import { addPendingEntry } from "@/lib/use-pending-entries";
import { blockIfLocked } from "@/lib/subscription-lock";
import { InvoiceDocument, invoiceEntryFields } from "@/components/work/invoice-document";
import { StatementDocument } from "@/components/work/statement-document";
import { DocxDocument } from "@/components/work/docx-document";
import { findJobAcrossSources } from "@/lib/use-chat-procedure-job";
import {
  getLiveMis,
  downloadMisReport,
  downloadMisWorkbook,
  liveMisAssumptions,
  type LiveMis,
} from "@/lib/mis-live";
import {
  getLiveMisReport,
  downloadMisReport as downloadMisSpecReport,
  downloadMisWorkbook as downloadMisSpecWorkbook,
  liveMisReportAssumptions,
} from "@/lib/mis-engine";
import type { LiveMisReport, SectionResult as MisSectionResult } from "@/lib/mis-spec";
import {
  getLiveGstr1,
  liveGstr1Assumptions,
  type LiveGstr1,
} from "@/lib/gstr1-live";
import {
  getLiveGstr2b,
  liveGstr2bAssumptions,
  type LiveGstr2b,
} from "@/lib/gstr2b-live";
import {
  getLiveRunway,
  downloadRunwayWorkbook,
  downloadRunwayMemo,
  type CashRunwayLive,
} from "@/lib/cash-runway-live";
import {
  getLiveProcedure,
  downloadLiveProcedureWorkbook,
  downloadLiveProcedureMemo,
  type LiveProcedureResult,
} from "@/lib/live-procedure";
import { formatINR } from "@/lib/data";
import { STOCK_STATEMENT, ICICI_FACILITY, CREDIT_PACK, fmtINR } from "@/lib/banking-demo";
import { clientSafe } from "@/lib/feature-flags";

interface DeliverablePreviewPaneProps {
  jobId: string | null;
  deliverableKey: string | null;
  onClose: () => void;
}

/* ───────────────────────────────────────────────────────────────
   Inline edit mode. The pane can flip the preview into an editable
   state so a founder can make a minor correction — a number, a label,
   a sentence in a memo — right in the preview, without re-running the
   whole job. This is Ramp's "edit the workpaper in place" pattern.
   Honesty: edits live only in this demo session; nothing is written
   back to Tally (write-back is a labelled preview today).
   ─────────────────────────────────────────────────────────────── */
const EditModeContext = createContext(false);

/* Shared editable-affordance style: a dashed green ring + text cursor
   applied to a sheet body / memo when the pane is in edit mode. */
const EDITABLE_RING: React.CSSProperties = {
  outline: "1.5px dashed color-mix(in srgb, var(--green) 50%, transparent)",
  outlineOffset: -2,
  cursor: "text",
};

/* ───────────────────────────────────────────────────────────────
   Formatting toolbar for the inline editor.

   The preview's editable regions are plain contentEditable, so by
   default a user can only retype text. This toolbar gives the real
   thing — bold / colour / font / size / alignment / lists — using the
   browser's built-in rich-text editing. It's a mockup-grade editor:
   execCommand is deprecated but universally supported and needs no
   library, which suits a UX prototype. Every control uses
   onMouseDown→preventDefault so pressing a button doesn't collapse the
   text selection in the editable region it's formatting.
   ─────────────────────────────────────────────────────────────── */
function applyFormat(cmd: string, value?: string) {
  try {
    // styleWithCSS makes colour / size apply as inline CSS (cleaner,
    // theme-friendly) rather than legacy <font> tags.
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    document.execCommand("styleWithCSS", false, "true");
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    document.execCommand(cmd, false, value);
  } catch {
    /* best-effort in this mock editor */
  }
}

const TEXT_COLORS: { label: string; value: string }[] = [
  { label: "Ink", value: "#0B1F12" },
  { label: "Green", value: "#16A34A" },
  { label: "Red", value: "#DC2626" },
  { label: "Blue", value: "#2563EB" },
  { label: "Amber", value: "#F59E0B" },
  { label: "Muted", value: "#6B7280" },
];

const FONT_OPTIONS: { label: string; value: string }[] = [
  { label: "Sans (Inter)", value: "Inter, sans-serif" },
  { label: "Display (Space Grotesk)", value: "'Space Grotesk', sans-serif" },
  { label: "Mono (JetBrains)", value: "'JetBrains Mono', monospace" },
  { label: "Serif", value: "Georgia, 'Times New Roman', serif" },
];

const SIZE_OPTIONS: { label: string; value: string }[] = [
  { label: "Small", value: "2" },
  { label: "Normal", value: "3" },
  { label: "Large", value: "5" },
  { label: "Heading", value: "6" },
];

function ToolBtn({
  icon: Icon,
  label,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      title={label}
      aria-label={label}
      className="p-1.5 rounded-md cursor-pointer flex-shrink-0 transition-colors"
      style={{ color: "var(--text-2)" }}
      onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-hover)")}
      onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
    >
      <Icon size={14} />
    </button>
  );
}

function ToolDivider() {
  return (
    <div
      className="w-px h-5 mx-1 flex-shrink-0"
      style={{ background: "var(--border)" }}
    />
  );
}

/** A compact text-triggered dropdown (Font / Size). Each option is a
 *  button that preserves the selection and runs a format command. */
function ToolMenu({
  label,
  options,
  onPick,
}: {
  label: string;
  options: { label: string; value: string }[];
  onPick: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative flex-shrink-0">
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((o) => !o)}
        title={label}
        className="flex items-center gap-0.5 px-1.5 py-1 rounded-md cursor-pointer transition-colors"
        style={{ color: "var(--text-2)" }}
        onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-hover)")}
        onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
      >
        <span className="text-[12px] font-medium">{label}</span>
        <ChevronDown size={11} />
      </button>
      {open && (
        <>
          <div
            className="fixed inset-0 z-40"
            onMouseDown={(e) => {
              e.preventDefault();
              setOpen(false);
            }}
          />
          <div
            className="absolute left-0 top-full mt-1 z-50 py-1 rounded-lg min-w-[160px]"
            style={{
              background: "var(--bg-surface)",
              border: "1px solid var(--border)",
              boxShadow: "0 10px 28px rgba(0,0,0,0.18)",
            }}
          >
            {options.map((o) => (
              <button
                key={o.value}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onPick(o.value);
                  setOpen(false);
                }}
                className="block w-full text-left px-3 py-1.5 text-[12px] cursor-pointer transition-colors"
                style={{ color: "var(--text-2)" }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-hover)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
              >
                {o.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function EditToolbar() {
  const [colorOpen, setColorOpen] = useState(false);
  return (
    <div
      className="flex items-center gap-0.5 px-3 py-1.5 flex-shrink-0 overflow-x-auto"
      style={{
        borderBottom: "1px solid var(--border)",
        background: "var(--bg-secondary)",
      }}
    >
      <ToolBtn icon={Bold} label="Bold" onClick={() => applyFormat("bold")} />
      <ToolBtn icon={Italic} label="Italic" onClick={() => applyFormat("italic")} />
      <ToolBtn
        icon={Underline}
        label="Underline"
        onClick={() => applyFormat("underline")}
      />
      <ToolDivider />
      <ToolMenu label="Font" options={FONT_OPTIONS} onPick={(v) => applyFormat("fontName", v)} />
      <ToolMenu label="Size" options={SIZE_OPTIONS} onPick={(v) => applyFormat("fontSize", v)} />
      <ToolDivider />
      {/* Text colour */}
      <div className="relative flex-shrink-0">
        <ToolBtn
          icon={Palette}
          label="Text colour"
          onClick={() => setColorOpen((o) => !o)}
        />
        {colorOpen && (
          <>
            <div
              className="fixed inset-0 z-40"
              onMouseDown={(e) => {
                e.preventDefault();
                setColorOpen(false);
              }}
            />
            <div
              className="absolute left-0 top-full mt-1 z-50 flex gap-1.5 p-2 rounded-lg"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border)",
                boxShadow: "0 10px 28px rgba(0,0,0,0.18)",
              }}
            >
              {TEXT_COLORS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  title={c.label}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    applyFormat("foreColor", c.value);
                    setColorOpen(false);
                  }}
                  className="w-5 h-5 rounded-full cursor-pointer"
                  style={{ background: c.value, border: "1px solid var(--border)" }}
                />
              ))}
            </div>
          </>
        )}
      </div>
      <ToolBtn
        icon={Highlighter}
        label="Highlight"
        onClick={() => applyFormat("hiliteColor", "#FEF08A")}
      />
      <ToolDivider />
      <ToolBtn
        icon={AlignLeft}
        label="Align left"
        onClick={() => applyFormat("justifyLeft")}
      />
      <ToolBtn
        icon={AlignCenter}
        label="Align center"
        onClick={() => applyFormat("justifyCenter")}
      />
      <ToolBtn
        icon={AlignRight}
        label="Align right"
        onClick={() => applyFormat("justifyRight")}
      />
      <ToolDivider />
      <ToolBtn
        icon={List}
        label="Bulleted list"
        onClick={() => applyFormat("insertUnorderedList")}
      />
      <ToolBtn
        icon={ListOrdered}
        label="Numbered list"
        onClick={() => applyFormat("insertOrderedList")}
      />
      <ToolDivider />
      <ToolBtn
        icon={RemoveFormatting}
        label="Clear formatting"
        onClick={() => applyFormat("removeFormat")}
      />
    </div>
  );
}

/* Deliverables that contain entries/vouchers Riko can write back to
   Tally get a "Post to Tally" action (Riko's equivalent of Ramp's "Post
   to QuickBooks"). Write-back is read-only today, so the action is a
   labelled preview. Other outputs (an MIS pack, a dunning memo) have
   nothing to post, so the button doesn't show. */
const POSTABLE_SLUGS = new Set<string>([
  "bank-recon",
  "voucher-proposal",
  "quick-post-adjustments",
  "spreadsheet-import",
  "bank-statement-import",
  "bulk-invoice-extraction",
]);

// Inject the find-in-document highlight style once, on demand. Lives here
// rather than globals.css because the `::highlight()` pseudo-element (CSS
// Custom Highlight API) isn't recognised by Lightning CSS yet (Tailwind v4's
// optimiser), which prints a build warning for it. The highlight is entirely
// JS-driven anyway, so colocating the style avoids the warning cleanly.
function ensureFindHighlightStyle() {
  if (typeof document === "undefined") return;
  if (document.getElementById("riko-find-highlight-style")) return;
  const style = document.createElement("style");
  style.id = "riko-find-highlight-style";
  style.textContent = "::highlight(riko-find){background:#fde68a;color:#111827;}";
  document.head.appendChild(style);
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
  const postable =
    !!job &&
    !!deliverable &&
    (deliverable.type === "xlsx" || deliverable.type === "pdf") &&
    POSTABLE_SLUGS.has(job.procedure_slug);

  // Inline edit mode — lets a founder make a minor correction right in
  // the preview. Reset whenever the open deliverable changes.
  const [editing, setEditing] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [matchCount, setMatchCount] = useState(0);
  const [shareOpen, setShareOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setEditing(false);
    setFullscreen(false);
    setSearchOpen(false);
    setQuery("");
    setShareOpen(false);
  }, [jobId, deliverableKey]);

  // Real find-in-document: highlight every match in the body using the
  // CSS Custom Highlight API (no DOM mutation, so it's safe alongside
  // React) and scroll the first hit into view. Disabled in edit mode
  // (the body is contentEditable then).
  useEffect(() => {
    const root = bodyRef.current;
    const CSSh = (globalThis as { CSS?: { highlights?: Map<string, unknown> } }).CSS;
    const highlights = CSSh?.highlights;
    if (!highlights) return; // older browser — search box still types, just no highlight
    highlights.delete("riko-find");
    if (!root || !searchOpen || editing || query.trim().length < 2) {
      setMatchCount(0);
      return;
    }
    const q = query.trim().toLowerCase();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const ranges: Range[] = [];
    let first: Range | null = null;
    let node: Node | null = walker.nextNode();
    while (node) {
      const text = (node.nodeValue ?? "").toLowerCase();
      let idx = text.indexOf(q);
      while (idx !== -1) {
        const r = document.createRange();
        r.setStart(node, idx);
        r.setEnd(node, idx + q.length);
        ranges.push(r);
        if (!first) first = r;
        idx = text.indexOf(q, idx + q.length);
      }
      node = walker.nextNode();
    }
    setMatchCount(ranges.length);
    if (ranges.length) {
      ensureFindHighlightStyle();
      const HL = (globalThis as unknown as { Highlight: new (...r: Range[]) => unknown }).Highlight;
      highlights.set("riko-find", new HL(...ranges));
      first?.startContainer.parentElement?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [query, searchOpen, editing, jobId, deliverableKey]);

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
              maxWidth: fullscreen ? "100%" : 880,
              transition: "max-width 220ms ease",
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
                    className="text-[12px]"
                    style={{ color: "var(--text-4)" }}
                  >
                    {deliverable.label} · {deliverable.size_kb} KB ·{" "}
                    {editing
                      ? "editing — changes are local to this demo"
                      : "read-only preview"}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                {/* Inline edit toggle — make minor corrections in place.
                    Hidden for pdf invoices (structured document, not free-text). */}
                {deliverable.type !== "pdf" && (
                <button
                  onClick={() =>
                    setEditing((e) => {
                      const next = !e;
                      paneToast(
                        next
                          ? "Inline edit on — make minor changes; they stay in this demo"
                          : `Saved your edits to ${deliverable.filename} · local to this demo`,
                      );
                      return next;
                    })
                  }
                  className="flex items-center gap-1.5 text-[12px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer transition-colors mr-0.5"
                  style={
                    editing
                      ? {
                          color: "var(--green)",
                          border: "1px solid color-mix(in srgb, var(--green) 40%, transparent)",
                          background: "color-mix(in srgb, var(--green) 10%, transparent)",
                        }
                      : {
                          color: "var(--text-2)",
                          border: "1px solid var(--border)",
                          background: "var(--bg-surface)",
                        }
                  }
                  title={editing ? "Finish editing" : "Edit values inline"}
                >
                  {editing ? <Check size={13} /> : <Pencil size={13} />}
                  <span className="hidden sm:inline">{editing ? "Done" : "Edit"}</span>
                </button>
                )}
                {/* Find — opens a find-in-document box that highlights matches */}
                <PreviewIconBtn
                  icon={Search}
                  label="Find in document"
                  active={searchOpen}
                  onClick={() => {
                    setShareOpen(false);
                    setSearchOpen((o) => !o);
                  }}
                />
                {/* Share — real popover: copy link / WhatsApp / email */}
                <div className="relative">
                  <PreviewIconBtn
                    icon={Share2}
                    label="Share"
                    active={shareOpen}
                    onClick={() => {
                      // Sharing a public link is gated when the subscription lapsed.
                      if (blockIfLocked()) return;
                      setSearchOpen(false);
                      setShareOpen((o) => !o);
                    }}
                  />
                  {shareOpen && (
                    <SharePopover
                      filename={deliverable.filename}
                      label={deliverable.label}
                      onClose={() => setShareOpen(false)}
                    />
                  )}
                </div>
                {/* Fullscreen — expand the pane to the full viewport */}
                <PreviewIconBtn
                  icon={fullscreen ? Minimize2 : Maximize2}
                  label={fullscreen ? "Exit full screen" : "Full screen"}
                  active={fullscreen}
                  onClick={() => setFullscreen((f) => !f)}
                />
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

            {/* Find-in-document bar */}
            {searchOpen && (
              <div
                className="flex items-center gap-2 px-4 py-2 flex-shrink-0"
                style={{ borderBottom: "1px solid var(--border)", background: "var(--bg-secondary)" }}
              >
                <Search size={13} style={{ color: "var(--text-4)", flexShrink: 0 }} />
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setSearchOpen(false);
                      setQuery("");
                    }
                  }}
                  placeholder="Find in this document…"
                  className="flex-1 bg-transparent text-[12px] outline-none"
                  style={{ color: "var(--text-1)" }}
                />
                <span className="text-[12px] tabular-nums flex-shrink-0" style={{ color: "var(--text-4)" }}>
                  {query.trim().length < 2
                    ? "type 2+ chars"
                    : editing
                      ? "finish editing to search"
                      : `${matchCount} ${matchCount === 1 ? "match" : "matches"}`}
                </span>
                <button
                  onClick={() => {
                    setSearchOpen(false);
                    setQuery("");
                  }}
                  className="p-1 rounded cursor-pointer flex-shrink-0"
                  style={{ color: "var(--text-4)" }}
                  aria-label="Close find"
                >
                  <X size={13} />
                </button>
              </div>
            )}

            {/* Formatting toolbar — only in edit mode */}
            {editing && <EditToolbar />}

            {/* Body — workbook table or memo preview */}
            <EditModeContext.Provider value={editing}>
              <div ref={bodyRef} className="flex-1 overflow-y-auto">
                {getLiveRunway(job.id) ? (
                  <RunwayLivePreview live={getLiveRunway(job.id)!} memo={deliverable.type !== "xlsx"} />
                ) : deliverable.type === "xlsx" ? (
                  <XlsxWorkbookPreview job={job} deliverable={deliverable} />
                ) : deliverable.type === "pdf" ? (
                  // pdf routes by skill: a statement is a ledger document,
                  // not an invoice — different paper, same pipeline.
                  job.procedure_slug === "customer-statement" ? (
                    <StatementDocument job={job} />
                  ) : (
                    <InvoiceDocument job={job} />
                  )
                ) : (
                  <DocxDocument job={job} editing={editing} />
                )}
              </div>
            </EditModeContext.Provider>

            {/* Export footer — Open / Save to Drive / Download, + Post to
                Tally where the output has entries to post. The
                voucher-proposal XLSX batch carries its own per-card Post +
                "Post all", so the footer's generic Post is suppressed for
                that sheet to keep one clear path. The pdf invoice has no
                in-sheet cards, so it keeps the footer Post (which stages
                the Sales/Purchase voucher into Entries). */}
            <PreviewActionBar
              deliverable={deliverable}
              job={job ?? undefined}
              postable={
                postable &&
                !(job?.procedure_slug === "voucher-proposal" && deliverable.type === "xlsx")
              }
            />
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

function PreviewIconBtn({
  icon: Icon,
  label,
  onClick,
  active,
}: {
  icon: React.ComponentType<{ size?: number; style?: React.CSSProperties }>;
  label: string;
  onClick?: () => void;
  active?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className="p-1.5 rounded-md cursor-pointer transition-colors"
      style={
        active
          ? {
              color: "var(--green)",
              background: "color-mix(in srgb, var(--green) 12%, transparent)",
            }
          : { color: "var(--text-3)" }
      }
      title={label}
      aria-label={label}
    >
      <Icon size={13} />
    </button>
  );
}

/* Share popover — real actions: copy a shareable link to the clipboard,
   or open WhatsApp / email prefilled. Mockup link points at a plausible
   shared-deliverable URL. Closes on action or outside click. */
function SharePopover({
  filename,
  label,
  onClose,
}: {
  filename: string;
  label: string;
  onClose: () => void;
}) {
  const link =
    (typeof window !== "undefined" ? window.location.origin : "https://rikoai.in") +
    "/shared/" +
    encodeURIComponent(filename);
  const msg = `${label} from Riko: ${filename}\n${link}`;

  const act = (fn: () => void) => {
    fn();
    onClose();
  };
  const Row = ({
    icon: Icon,
    text,
    onClick,
  }: {
    icon: LucideIcon;
    text: string;
    onClick: () => void;
  }) => (
    <button
      onClick={() => act(onClick)}
      className="w-full flex items-center gap-2 px-3 py-2 text-[12px] text-left cursor-pointer hover:opacity-80"
      style={{ color: "var(--text-2)" }}
    >
      <Icon size={13} style={{ color: "var(--text-3)", flexShrink: 0 }} />
      {text}
    </button>
  );

  return (
    <>
      {/* outside-click catcher */}
      <div className="fixed inset-0 z-[95]" onClick={onClose} />
      <div
        className="absolute right-0 top-full mt-1 z-[96] rounded-md overflow-hidden"
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border)",
          boxShadow: "0 12px 28px rgba(0,0,0,0.28)",
          minWidth: 180,
        }}
      >
        <Row
          icon={Link2}
          text="Copy link"
          onClick={() => {
            try {
              navigator.clipboard?.writeText(link);
              paneToast("Link copied to clipboard");
            } catch {
              paneToast("Couldn't copy — link: " + link);
            }
          }}
        />
        <Row
          icon={MessageCircle}
          text="Share on WhatsApp"
          onClick={() => {
            try {
              window.open("https://wa.me/?text=" + encodeURIComponent(msg), "_blank");
            } catch {
              /* ignore */
            }
          }}
        />
        <Row
          icon={Mail}
          text="Share via email"
          onClick={() => {
            try {
              window.open(
                "mailto:?subject=" +
                  encodeURIComponent(`${label} · ${filename}`) +
                  "&body=" +
                  encodeURIComponent(msg),
                "_blank",
              );
            } catch {
              /* ignore */
            }
          }}
        />
      </div>
    </>
  );
}

function paneToast(msg: string) {
  try {
    window.dispatchEvent(new CustomEvent("riko:toast", { detail: msg }));
  } catch {
    /* ignore */
  }
}

/** Friendly label for an amount-routed approver tier. */
function approverLabel(a: string): string {
  return a === "any"
    ? "any approver"
    : a === "accounts-head"
      ? "accounts head"
      : a === "admin"
        ? "admin / owner"
        : "accounts";
}

/* Ramp-style export footer — the output isn't just a preview, it's a
   finished artifact you can save to Drive, download, or share. Mockup:
   actions fire a toast; "Save to Drive" flips to a synced state. */
function PreviewActionBar({
  deliverable,
  job,
  postable,
}: {
  deliverable: JobDeliverable;
  job?: Job;
  postable: boolean;
}) {
  const [saved, setSaved] = useState(false);
  const [posted, setPosted] = useState(false);
  const ext = deliverable.type.toUpperCase();
  const isPdf = deliverable.type === "pdf";
  // Live MIS runs produce a REAL downloadable report (.doc built from the
  // fetched figures + Bedrock commentary). Everything else stays a mock.
  const liveProcedure = job ? getLiveProcedure(job.id) : undefined;
  const liveMisReport = job ? getLiveMisReport(job.id) : undefined;
  const liveMis = job ? getLiveMis(job.id) : undefined;
  const liveRunway = job ? getLiveRunway(job.id) : undefined;
  const handleDownload = () => {
    if (liveMisReport) {
      const filename =
        deliverable.type === "xlsx" ? downloadMisSpecWorkbook(liveMisReport) : downloadMisSpecReport(liveMisReport);
      paneToast(`Downloaded ${filename} - real figures from the MIS spec`);
      return;
    }
    if (liveProcedure) {
      const filename =
        deliverable.type === "xlsx"
          ? downloadLiveProcedureWorkbook(liveProcedure)
          : downloadLiveProcedureMemo(liveProcedure);
      paneToast(`Downloaded ${filename} - real figures from your live books`);
      return;
    }
    if (liveMis) {
      const filename =
        deliverable.type === "xlsx" ? downloadMisWorkbook(liveMis) : downloadMisReport(liveMis);
      paneToast(`Downloaded ${filename} — real figures + ${liveMis.commentary ? liveMis.commentary.model : "no"} commentary`);
      return;
    }
    if (liveRunway) {
      const filename =
        deliverable.type === "xlsx" ? downloadRunwayWorkbook(liveRunway) : downloadRunwayMemo(liveRunway);
      paneToast(`Downloaded ${filename} — real scenarios from your live books`);
      return;
    }
    paneToast(`Downloading ${deliverable.filename}`);
  };

  const handleSave = () => {
    if (saved) {
      paneToast(`Already in Google Drive · Riko Exports / ${deliverable.filename}`);
      return;
    }
    setSaved(true);
    paneToast(`Saved ${deliverable.filename} to Google Drive · Riko Exports`);
  };

  const handlePost = () => {
    if (posted) {
      paneToast("Already staged for Tally — write-back is a preview today");
      return;
    }
    // An invoice (pdf) stages its matching Sales/Purchase voucher into
    // the Entries review queue, routed to the right approver by amount.
    if (isPdf) {
      const f = invoiceEntryFields();
      const approver = requiredApproverForAmount(f.amount);
      const now = new Date().toISOString();
      addPendingEntry({
        id: `e-inv-${Date.now()}`,
        type: f.type,
        state: "pending",
        amount: f.amount,
        partyName: f.partyName,
        particulars: f.particulars,
        createdBy: "Riko · agent",
        createdByRole: "junior-accounts",
        createdAt: now,
        source: "chat",
        date: now,
        ledgerImpact: f.ledgerImpact,
        requiredApprover: approver,
        history: [
          {
            at: now,
            actor: "Riko · agent",
            actorRole: "junior-accounts",
            action: "Drafted by Riko · staged for your review",
          },
        ],
      });
      setPosted(true);
      paneToast(`Posted ${f.voucherNo} to Entries · awaiting ${approverLabel(approver)} review`);
      return;
    }
    setPosted(true);
    paneToast("Staged for Tally · write-back is a labelled preview, pending approval");
  };

  return (
    <div
      className="flex items-center justify-between gap-2 px-4 py-2.5 flex-shrink-0"
      style={{ borderTop: "1px solid var(--border)", background: "var(--bg-secondary)" }}
    >
      <span className="text-[12px] flex items-center gap-1.5 min-w-0" style={{ color: "var(--text-4)" }}>
        {posted ? (
          <>
            <Check size={12} style={{ color: "var(--green)", flexShrink: 0 }} />
            <span className="truncate">Staged for Tally · pending approval (preview)</span>
          </>
        ) : saved ? (
          <>
            <Check size={12} style={{ color: "var(--green)", flexShrink: 0 }} />
            <span className="truncate">Synced to Google Drive · Riko Exports</span>
          </>
        ) : (
          <span className="truncate">
            {ext} · {deliverable.size_kb} KB · not yet exported
          </span>
        )}
      </span>
      <div className="flex items-center gap-1.5 flex-shrink-0">
        {/* Open externally — live sheet for xlsx, PDF view for invoices */}
        <button
          onClick={() =>
            paneToast(
              isPdf
                ? `Opening ${deliverable.filename} as a PDF`
                : `Opening ${deliverable.filename} in Google Sheets`,
            )
          }
          className="flex items-center gap-1.5 text-[12px] font-medium px-2.5 py-1.5 rounded-md cursor-pointer"
          style={{ color: "var(--text-2)", border: "1px solid var(--border)", background: "var(--bg-surface)" }}
          title={isPdf ? "Open the invoice as a PDF" : "Open the live sheet in Google Sheets"}
        >
          <ExternalLink size={13} />
          <span className="hidden sm:inline">{isPdf ? "Open PDF" : "Open in Sheets"}</span>
        </button>
        {/* Save to Google Drive */}
        <button
          onClick={handleSave}
          className="flex items-center gap-1.5 text-[12px] font-medium px-2.5 py-1.5 rounded-md cursor-pointer"
          style={{
            color: saved ? "var(--green)" : "var(--text-2)",
            border: `1px solid ${saved ? "color-mix(in srgb, var(--green) 40%, transparent)" : "var(--border)"}`,
            background: saved ? "color-mix(in srgb, var(--green) 10%, transparent)" : "var(--bg-surface)",
          }}
        >
          {saved ? <Check size={13} /> : <Cloud size={13} />}
          <span className="hidden sm:inline">{saved ? "Saved" : "Save to Drive"}</span>
        </button>
        {/* Download — visually primary only when there's nothing to post.
            Real file for live MIS runs; mock toast otherwise. */}
        <button
          onClick={handleDownload}
          className="flex items-center gap-1.5 text-[12px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer"
          style={
            postable
              ? { color: "var(--text-2)", border: "1px solid var(--border)", background: "var(--bg-surface)" }
              : { background: "var(--text-1)", color: "var(--bg-surface)" }
          }
        >
          <Download size={13} />
          Download
        </button>
        {/* Post to Tally — only where the output carries entries to post.
            Honest: write-back is read-only-today, so this stages a
            preview and respects maker != checker. */}
        {postable && (
          <button
            onClick={handlePost}
            className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-md cursor-pointer"
            style={
              posted
                ? {
                    color: "var(--green)",
                    border: "1px solid color-mix(in srgb, var(--green) 40%, transparent)",
                    background: "color-mix(in srgb, var(--green) 10%, transparent)",
                  }
                : { background: "var(--green)", color: "#fff" }
            }
            title="Write these entries back to Tally (preview — maker stages, checker posts)"
          >
            {posted ? <Check size={13} /> : <Database size={13} />}
            {posted ? "Staged for Tally" : "Post to Tally"}
          </button>
        )}
      </div>
    </div>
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

/* ── LIVE Monthly MIS workbook ───────────────────────────────────
   When the job carries live data (registered per job id), the
   workbook renders ONLY tabs computable from the real SQL functions.
   The simulated CM1/CM2/EBITDA bridge + TIE-OUTS tabs are REMOVED —
   nothing in the current function set classifies marketing/S&D spend
   or ties to a trial balance, so they'd be fabrication.              */
const MIS_LIVE_TABS: ProcedureXlsxTab[] = [
  { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
  { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
  { name: "P&L", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
  { name: "REVENUE TREND", color_group: "green", order: 4, sheet_purpose: "supporting" },
  { name: "WORKING CAPITAL", color_group: "purple", order: 5, sheet_purpose: "supporting" },
  { name: "TOP CUSTOMERS", color_group: "green", order: 6, sheet_purpose: "supporting" },
  { name: "ASSUMPTIONS", color_group: "amber", order: 7, sheet_purpose: "review_only" },
];

function misReportTabName(section: MisSectionResult, index: number): string {
  const base = section.title
    .replace(/[\\/*?:[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
  const prefix = `${index + 1} `;
  const name = base || "SECTION";
  return `${prefix}${name.slice(0, 28 - prefix.length).trim()}`;
}

function tabsForMisReport(report: LiveMisReport): ProcedureXlsxTab[] {
  return [
    { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
    { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
    ...report.sections.map((s, i): ProcedureXlsxTab => ({
      name: misReportTabName(s, i),
      color_group: s.dimension === "total" ? "green" : s.pivot ? "purple" : "teal",
      order: i + 3,
      sheet_purpose: i === 0 ? "primary_statement" : "supporting",
    })),
    {
      name: "ASSUMPTIONS",
      color_group: "amber",
      order: report.sections.length + 3,
      sheet_purpose: "review_only",
    },
  ];
}

function toneVar(tone?: "good" | "warn" | "bad" | "neutral"): string {
  if (tone === "good") return "var(--green)";
  if (tone === "warn") return "var(--orange)";
  if (tone === "bad") return "var(--red)";
  return "var(--text-4)";
}

function looksNumeric(v: string | number): boolean {
  return typeof v === "number" || /^[()\-+\s₹\d,.]+(?:L|Cr|K|%)?$/i.test(String(v));
}

function amountForChart(v: string | number): number | null {
  if (typeof v === "number") return v;
  const s = String(v);
  const m = s.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const mult = /\bcr\b/i.test(s) ? 1e7 : /\bl\b/i.test(s) ? 1e5 : /\bk\b/i.test(s) ? 1e3 : 1;
  return Number(m[0]) * mult;
}

function PivotTable({ headers, rows }: { headers: string[]; rows: (string | number)[][] }) {
  // Right-align a data column only when its cells are numeric (revenue-by-month);
  // text columns (e.g. "Name · ₹X" rank cells in top-customers-per-month) stay left.
  const right = new Set(
    headers
      .map((_, i) => i)
      .filter(
        (i) =>
          i > 0 &&
          rows.some((r) => looksNumeric(r[i] ?? "")) &&
          rows.every((r) => {
            const c = r[i];
            return c === "—" || c === "" || c == null || looksNumeric(c);
          }),
      ),
  );
  return (
    <div className="rounded-md overflow-x-auto" style={{ border: "1px solid var(--border)" }}>
      <table className="w-full min-w-max text-[11px]">
        <thead>
          <tr style={{ background: "var(--bg-primary)" }}>
            {headers.map((h, i) => (
              <th key={`${h}-${i}`} className={`px-3 py-2 font-semibold ${right.has(i) ? "text-right" : "text-left"}`} style={{ color: "var(--text-4)" }}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, ri) => (
            <tr key={ri} style={{ borderTop: "1px solid var(--border)", background: ri % 2 === 0 ? "transparent" : "var(--bg-primary)" }}>
              {row.map((cell, ci) => (
                <td key={ci} className={`px-3 py-2 ${right.has(ci) ? "text-right tabular-nums" : ""}`} style={{ color: ci === 0 ? "var(--text-1)" : "var(--text-2)" }}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MiniTrendBars({ section }: { section: MisSectionResult }) {
  if (!section.pivot || section.rows.length !== 1 || section.columns.length < 3) return null;
  const values = section.rows[0].slice(1).map(amountForChart);
  if (values.some((v) => v === null)) return null;
  const nums = values as number[];
  const max = Math.max(...nums.map((v) => Math.abs(v)), 1);
  return (
    <div className="mt-3 rounded-md p-3" style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}>
      <p className="text-[9.5px] uppercase tracking-wider font-semibold mb-2" style={{ color: "var(--text-4)" }}>Trend</p>
      <div className="flex items-end gap-1.5 h-24">
        {nums.map((v, i) => (
          <div key={section.columns[i + 1]} className="flex-1 min-w-8 flex flex-col justify-end gap-1">
            <div
              className="rounded-sm"
              style={{
                height: `${Math.max(4, (Math.abs(v) / max) * 80)}px`,
                background: v < 0 ? "var(--red)" : "var(--green)",
              }}
              title={`${section.columns[i + 1]}: ${section.rows[0][i + 1]}`}
            />
            <span className="text-[9px] truncate text-center" style={{ color: "var(--text-4)" }}>{section.columns[i + 1]}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function MisReportSectionView({ section }: { section: MisSectionResult }) {
  const rightAlign = section.columns
    .map((_, i) => i)
    .filter((i) => i > 0 && section.rows.some((row) => looksNumeric(row[i] ?? "")));

  return (
    <div className="max-w-4xl">
      <SheetHeader
        title={section.title}
        subtitle={[
          `${section.metric.replace(/_/g, " ")} / ${section.dimension.replace(/_/g, " ")}`,
          section.asOfLabel ? `snapshot: ${section.asOfLabel}` : null,
        ].filter(Boolean).join(" - ")}
      />
      {section.error && (
        <p className="text-[11px] rounded-md px-3 py-2 mb-3" style={{ color: "var(--orange)", background: "color-mix(in srgb, var(--orange) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--orange) 30%, transparent)" }}>
          {section.error}
        </p>
      )}
      {section.kpis?.length ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
          {section.kpis.map((k) => (
            <div key={k.label} className="rounded-md p-2.5" style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)", borderTop: `2px solid ${toneVar(k.tone)}` }}>
              <p className="text-[9.5px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-4)" }}>{k.label}</p>
              <p className="text-[16px] font-bold tabular-nums mt-0.5" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>{k.value}</p>
            </div>
          ))}
        </div>
      ) : null}
      {section.rows.length && section.columns.length ? (
        section.pivot ? <PivotTable headers={section.columns} rows={section.rows} /> : <DataTable headers={section.columns} rows={section.rows} rightAlign={rightAlign} />
      ) : (
        <p className="text-[11.5px] rounded-md px-3 py-2" style={{ color: "var(--text-3)", background: "var(--bg-secondary)", border: "1px solid var(--border)" }}>
          {section.note ?? "No rows returned for this section."}
        </p>
      )}
      <MiniTrendBars section={section} />
      {section.flags.length ? (
        <ul className="text-[11.5px] leading-relaxed pl-4 mt-3 flex flex-col gap-1" style={{ color: "var(--text-2)" }}>
          {section.flags.map((f, i) => (
            <li key={i} style={{ listStyle: "disc" }}>{f}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function MisReportSheet({
  tabName,
  report,
  onJumpTab,
}: {
  tabName: string;
  report: LiveMisReport;
  onJumpTab: (name: string) => void;
}) {
  const key = tabKey(tabName);
  const sub = `${report.companyName} - ${report.spec.period.label} - generated ${report.generatedAt}`;

  if (key === "INDEX") {
    return (
      <div>
        <SheetHeader title="Workbook index" subtitle={sub} />
        <DataTable
          headers={["Sheet", "What it carries", "Status"]}
          rows={[
            ["SUMMARY", "Overall commentary and section list", report.commentary ? "Commentary available" : "No commentary"],
            ...report.sections.map((s, i) => [
              misReportTabName(s, i),
              `${s.metric.replace(/_/g, " ")} / ${s.dimension.replace(/_/g, " ")}`,
              s.error ? "Error" : s.note ? "Empty" : "Built",
            ]),
            ["ASSUMPTIONS", "Data source, period, and limitations", "Review"],
          ]}
        />
        {report.sections.length ? (
          <button onClick={() => onJumpTab(misReportTabName(report.sections[0], 0))} className="text-[11px] font-semibold mt-3 cursor-pointer" style={{ color: "var(--green)" }}>
            Open first data sheet
          </button>
        ) : null}
      </div>
    );
  }

  if (key === "SUMMARY") {
    const kpis = report.sections.flatMap((s) => s.kpis ?? []).slice(0, 4);
    return (
      <div className="max-w-4xl">
        <SheetHeader title={`Summary - ${report.companyName}`} subtitle={sub} />
        {kpis.length ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
            {kpis.map((k) => (
              <div key={`${k.label}-${k.value}`} className="rounded-md p-2.5" style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)", borderTop: `2px solid ${toneVar(k.tone)}` }}>
                <p className="text-[9.5px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-4)" }}>{k.label}</p>
                <p className="text-[16px] font-bold tabular-nums mt-0.5" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>{k.value}</p>
              </div>
            ))}
          </div>
        ) : null}
        {report.commentary ? (
          <div className="mb-4">
            {report.commentary.text.split(/\n+/).filter(Boolean).map((para, i) => (
              <p key={i} className="text-[11.5px] leading-relaxed mb-1.5" style={{ color: "var(--text-2)" }}>{para}</p>
            ))}
            <p className="text-[9.5px]" style={{ color: "var(--text-4)" }}>Commentary by {report.commentary.model}</p>
          </div>
        ) : (
          <p className="text-[11.5px] mb-4" style={{ color: "var(--text-3)" }}>No whole-report commentary was generated for this run.</p>
        )}
        <DataTable
          headers={["Section", "Cut", "Rows", "Status"]}
          rightAlign={[2]}
          rows={report.sections.map((s, i) => [
            misReportTabName(s, i),
            `${s.metric.replace(/_/g, " ")} / ${s.dimension.replace(/_/g, " ")}`,
            s.rows.length,
            s.error ? "Error" : s.note ? "Empty" : "Built",
          ])}
        />
        {report.unsupported.length ? (
          <div className="mt-4">
            <SheetHeader title="Unsupported requests" subtitle="Shown honestly instead of estimated." />
            <DataTable headers={["Request", "Reason", "Alternative"]} rows={report.unsupported.map((u) => [u.request, u.reason, u.alternative ?? ""])} />
          </div>
        ) : null}
      </div>
    );
  }

  if (key === "ASSUMPTIONS") {
    return (
      <div>
        <SheetHeader title="Here's what I assumed" subtitle={sub} />
        <ul className="text-[11.5px] leading-relaxed pl-4 flex flex-col gap-1.5" style={{ color: "var(--text-2)" }}>
          {liveMisReportAssumptions(report).map((a, i) => (
            <li key={i} style={{ listStyle: "disc" }}>{a}</li>
          ))}
        </ul>
      </div>
    );
  }

  const section = report.sections.find((s, i) => tabKey(misReportTabName(s, i)) === key);
  return section ? (
    <MisReportSectionView section={section} />
  ) : (
    <div className="max-w-2xl">
      <SheetHeader title={tabName} subtitle="No MIS section was registered for this sheet." />
    </div>
  );
}

function MisLiveSheet({
  tabName,
  live,
  onJumpTab,
}: {
  tabName: string;
  live: LiveMis;
  onJumpTab: (name: string) => void;
}) {
  const key = tabKey(tabName);
  const F = (v: number) => formatINR(v);
  const FS = (v: number) => formatINR(v, { showSign: true });
  const p = live.pnlMonth;
  const q = live.pnlPrev;
  const t12 = live.pnlTrailing12;
  const sub = `${live.companyName} · ${live.anchorLabel ?? "latest month"} · read live at ${live.generatedAt} from RDS`;

  if (key === "INDEX") {
    return (
      <div>
        <SheetHeader title="Workbook index" subtitle={sub} />
        <DataTable
          headers={["Sheet", "What it carries", "Source"]}
          rows={[
            ["SUMMARY", "KPIs for the reporting month", clientSafe("get_profit_and_loss_statement · get_cash_bank_breakdown", "Tally — read-only")],
            ["P&L", `${live.anchorLabel} vs ${live.prevLabel ?? "prior"} vs trailing 12`, clientSafe("get_profit_and_loss_statement", "Tally — read-only")],
            ["REVENUE TREND", `last ${live.monthlySeries.length} months`, clientSafe("get_monthly_sales_data", "Tally — read-only")],
            ["WORKING CAPITAL", "cash · receivables · payables · 90d cash flow", clientSafe("get_cash_bank_breakdown · get_*_from_ledger · get_cash_flow_summary", "Tally — read-only")],
            ["TOP CUSTOMERS", "trailing 12 months, top 5", clientSafe("get_top_customers_by_sales", "Tally — read-only")],
            ["ASSUMPTIONS", "what Riko assumed + data gaps", "—"],
          ]}
        />
        <p className="text-[12px] mt-3" style={{ color: "var(--text-4)" }}>
          CM1/CM2/EBITDA bridges and trial-balance tie-outs are not in this workbook: the
          current Tally extract has no spend-classification or trial-balance function, so
          those sheets would be fabricated. Flagged, not estimated.
        </p>
      </div>
    );
  }

  if (key === "SUMMARY") {
    const mom = p && q && q.revenue > 0 ? Math.round(((p.revenue - q.revenue) / q.revenue) * 100) : null;
    return (
      <div>
        <SheetHeader title={`Summary — ${live.companyName}`} subtitle={sub} />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
          {[
            { label: `Revenue · ${live.anchorLabel}`, value: p ? F(p.revenue) : "—", s: mom !== null ? `${mom >= 0 ? "+" : ""}${mom}% vs ${live.prevLabel}` : undefined, c: mom !== null && mom < 0 ? "var(--orange)" : "var(--green)" },
            { label: "Gross margin", value: p ? `${p.grossMarginPct}%` : "—", s: p ? `gross ${FS(p.grossProfit)}` : undefined, c: "var(--text-4)" },
            { label: "Net profit", value: p ? FS(p.netProfit) : "—", s: p ? `${p.netMarginPct}% net margin` : undefined, c: p && p.netProfit < 0 ? "var(--red)" : "var(--green)" },
            { label: "Working capital", value: live.workingCapital !== null ? FS(live.workingCapital) : "—", s: live.cash ? `cash & bank ${F(live.cash.total)}` : undefined, c: live.workingCapital !== null && live.workingCapital < 0 ? "var(--red)" : "var(--green)" },
          ].map((k) => (
            <div key={k.label} className="rounded-md p-2.5" style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)", borderTop: `2px solid ${k.c}` }}>
              <p className="text-[12px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-4)" }}>{k.label}</p>
              <p className="text-[16px] font-bold tabular-nums mt-0.5" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>{k.value}</p>
              {k.s && <p className="text-[12px] mt-0.5" style={{ color: "var(--text-3)" }}>{k.s}</p>}
            </div>
          ))}
        </div>
        {live.commentary && (
          <p className="text-[12px] leading-relaxed" style={{ color: "var(--text-2)" }}>
            {live.commentary.text.split(/\n+/)[0]}
            <span style={{ color: "var(--text-4)" }}> — {live.commentary.model} · full commentary in the memo (docx).</span>
          </p>
        )}
        <button onClick={() => onJumpTab("P&L")} className="text-[12px] font-semibold mt-3 cursor-pointer" style={{ color: "var(--green)" }}>
          Open the P&L sheet →
        </button>
      </div>
    );
  }

  if (key === "P&L") {
    return (
      <div>
        <SheetHeader title={`P&L — ${live.anchorLabel} vs ${live.prevLabel ?? "prior month"} vs trailing 12`} subtitle={sub} />
        <DataTable
          headers={["Line", live.anchorLabel ?? "Month", live.prevLabel ?? "Prior", "Trailing 12m"]}
          rightAlign={[1, 2, 3]}
          rows={[
            ["Revenue", p ? F(p.revenue) : "—", q ? F(q.revenue) : "—", t12 ? F(t12.revenue) : "—"],
            ["Sales vouchers", p ? String(p.revenueTxns) : "—", q ? String(q.revenueTxns) : "—", t12 ? String(t12.revenueTxns) : "—"],
            ["COGS (purchases + direct expenses)", p ? F(p.cogs) : "—", q ? F(q.cogs) : "—", t12 ? F(t12.cogs) : "—"],
            ["Gross profit", p ? { value: FS(p.grossProfit), tone: p.grossProfit >= 0 ? "good" : "bad" } : "—", q ? FS(q.grossProfit) : "—", t12 ? FS(t12.grossProfit) : "—"],
            ["Gross margin", p ? `${p.grossMarginPct}%` : "—", q ? `${q.grossMarginPct}%` : "—", t12 ? `${t12.grossMarginPct}%` : "—"],
            ["Indirect expenses", p ? F(p.indirectExpenses) : "—", q ? F(q.indirectExpenses) : "—", t12 ? F(t12.indirectExpenses) : "—"],
            ["Net profit", p ? { value: FS(p.netProfit), tone: p.netProfit >= 0 ? "good" : "bad" } : "—", q ? FS(q.netProfit) : "—", t12 ? FS(t12.netProfit) : "—"],
            ["Net margin", p ? `${p.netMarginPct}%` : "—", q ? `${q.netMarginPct}%` : "—", t12 ? `${t12.netMarginPct}%` : "—"],
          ]}
        />
        <p className="text-[12px] mt-3" style={{ color: "var(--text-4)" }}>
          {clientSafe(
            "Source: get_profit_and_loss_statement — revenue/COGS from voucher (voucher_type_name, invoice_date, total_amount); expenses from voucher_ledger_entries (group_name, debit, credit). Revenue is voucher-gross (GST not netted) — faithful to the source system.",
            "Source: Profit & Loss, read live from your Tally (read-only). Revenue is voucher-gross (GST not netted).",
          )}
        </p>
      </div>
    );
  }

  if (key === "REVENUE TREND") {
    const max = Math.max(...live.monthlySeries.map((s) => s.total), 1);
    return (
      <div>
        <SheetHeader title={`Revenue trend — last ${live.monthlySeries.length} months`} subtitle={sub} />
        <DataTable
          headers={["Month", "Revenue", ""]}
          rightAlign={[1]}
          rows={live.monthlySeries.map((s) => [s.label, F(s.total), "▰".repeat(Math.max(1, Math.round((s.total / max) * 18)))])}
        />
      </div>
    );
  }

  if (key === "WORKING CAPITAL") {
    return (
      <div>
        <SheetHeader title="Working capital & liquidity" subtitle={sub} />
        <DataTable
          headers={["Item", "Amount"]}
          rightAlign={[1]}
          rows={[
            [`Cash & bank${live.cash ? ` (in hand ${F(live.cash.inHand)} · bank ${F(live.cash.bank)})` : ""}`, live.cash ? F(live.cash.total) : "—"],
            [`Receivables — ${live.receivables?.parties ?? 0} parties${live.receivables?.top[0] ? ` · largest ${live.receivables.top[0].party_name}` : ""}`, live.receivables ? F(live.receivables.total) : "—"],
            [`Payables — ${live.payables?.parties ?? 0} creditors${live.payables?.top[0] ? ` · largest ${live.payables.top[0].party_name}` : ""}`, live.payables ? { value: `(${F(live.payables.total)})`, tone: "warn" } : "—"],
            ["Net working capital", live.workingCapital !== null ? { value: FS(live.workingCapital), tone: live.workingCapital < 0 ? "bad" : "good" } : "—"],
          ]}
        />
        {live.flow90 && (
          <p className="text-[12px] mt-3" style={{ color: "var(--text-2)" }}>
            Cash flow, 90 days to {live.anchorLabel}: {F(live.flow90.receipts)} in · {F(live.flow90.payments)} out — net {FS(live.flow90.net)} across {live.flow90.txns.toLocaleString("en-IN")} receipt/payment vouchers.
          </p>
        )}
      </div>
    );
  }

  if (key === "TOP CUSTOMERS") {
    return (
      <div>
        <SheetHeader title="Top customers — trailing 12 months" subtitle={sub} />
        <DataTable
          headers={["Customer", "Sales", "Invoices"]}
          rightAlign={[1, 2]}
          rows={live.topCustomers.map((c) => [c.party_name, F(c.total_sales), String(c.invoice_count)])}
        />
        <p className="text-[12px] mt-3" style={{ color: "var(--text-4)" }}>
          {clientSafe(
            "Source: get_top_customers_by_sales — includes Sales Order / Delivery Note voucher types, so pre-invoice documents can inflate a customer's total.",
            "Source: Top customers, read live from your Tally. Includes Sales Order / Delivery Note types, so pre-invoice documents can inflate a customer's total.",
          )}
        </p>
      </div>
    );
  }

  // ASSUMPTIONS (and any unknown tab)
  return (
    <div>
      <SheetHeader title="Here's what I assumed" subtitle={sub} />
      <ul className="text-[12px] leading-relaxed pl-4 flex flex-col gap-1.5" style={{ color: "var(--text-2)" }}>
        {liveMisAssumptions(live).map((a, i) => (
          <li key={i} style={{ listStyle: "disc" }}>{a}</li>
        ))}
      </ul>
    </div>
  );
}

/* Live Cash Runway Scenarios — real figures from the gateway, rendered
   the same whether the deliverable is the workbook or the memo (the
   download produces a real .xls / .doc from the same data). */
function RunwayLivePreview({ live, memo }: { live: CashRunwayLive; memo: boolean }) {
  const money = (n: number) => {
    const s = n < 0 ? "-" : "";
    const a = Math.abs(n);
    if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(2)}Cr`;
    if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(2)}L`;
    return `${s}₹${Math.round(a).toLocaleString("en-IN")}`;
  };
  const runway = (m: number | null) => (m == null ? "cash-positive" : `${m.toFixed(1)} mo`);

  /* DOCX → a written Founder's Recommendation memo (prose, bullets, sign-off,
     serif/letter styling) — reads like a document, not a spreadsheet. */
  if (memo) {
    return (
      <div className="px-8 py-7 mx-auto" style={{ background: "#ffffff", color: "#1f2937", maxWidth: 720, fontFamily: "Georgia, 'Times New Roman', serif", lineHeight: 1.65 }}>
        <p className="text-[12px] uppercase tracking-[0.2em] text-gray-400">Founder&rsquo;s Recommendation — Cash Runway</p>
        <h1 className="text-[22px] font-bold text-gray-900 mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>{live.companyName}</h1>
        <p className="text-[12px] text-gray-500 mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>
          Live from your Tally · {live.windowFrom} → {live.windowTo}
        </p>
        <hr className="my-4" style={{ borderColor: "#e5e7eb" }} />
        <p className="text-[14px]">
          You&rsquo;re holding <strong>{money(live.baseCash)}</strong> in cash and bank. Over the recent window your net cash has run at{" "}
          <strong>{money(live.baseMonthlyNet)}/month</strong>, which puts your runway at <strong>{runway(live.baseRunwayMonths)}</strong> at the current burn.
        </p>
        <div className="rounded-lg p-3 my-4" style={{ background: "#ecfdf5", border: "1px solid #a7f3d0", fontFamily: "'DM Sans', sans-serif" }}>
          <p className="text-[12px] font-bold uppercase tracking-wider mb-1" style={{ color: "#065f46" }}>Recommendation</p>
          <p className="text-[14px]" style={{ color: "#064e3b" }}>{live.recommendation}</p>
        </div>
        <h2 className="text-[12px] font-bold uppercase tracking-wider text-gray-500 mt-5 mb-2" style={{ fontFamily: "'DM Sans', sans-serif" }}>The levers I modelled</h2>
        <ul className="space-y-2 list-disc pl-5 text-[13.5px]">
          {live.scenarios.map((s) => (
            <li key={s.name}>
              <strong>{s.name}</strong> ({s.lever}) — net <strong>{money(s.monthlyNetAfter)}/mo</strong>, runway <strong>{runway(s.runwayAfterMonths)}</strong>
              {s.deltaVsBaseMonths != null && s.deltaVsBaseMonths !== 0
                ? ` (${s.deltaVsBaseMonths > 0 ? "+" : ""}${s.deltaVsBaseMonths.toFixed(1)} mo vs today)`
                : ""}.{" "}
              <em className="text-gray-500">{s.basis === "computed" ? "From your real figures." : "Assumption — confirm before acting."}</em>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-[12px] text-gray-500" style={{ fontFamily: "'DM Sans', sans-serif" }}>
          Computed levers use your real recent figures; assumption levers (hires, price elasticity) are flagged above. Read-only on Tally — nothing posts. Download generates a real .doc with these numbers.
        </p>
        <p className="mt-5 text-[14px]">— Riko, for {live.companyName}</p>
      </div>
    );
  }

  /* XLSX → the workbook: sheet tabs + base-position cards + the full
     scenarios grid (reads like a spreadsheet, not a memo). */
  return (
    <div className="p-6" style={{ background: "#ffffff", color: "#111827" }}>
      <div className="text-center pb-4 mb-4 border-b" style={{ borderColor: "#e5e7eb" }}>
        <p className="text-xs uppercase tracking-widest text-gray-400 mb-1">Cash Runway Scenarios</p>
        <p className="text-lg font-bold text-gray-900">{live.companyName}</p>
        <span className="inline-flex items-center gap-1 text-[12px] font-bold px-2 py-0.5 rounded-full mt-1" style={{ color: "#15803d", background: "#dcfce7" }}>
          Live from your Tally · {live.windowFrom} → {live.windowTo}
        </span>
      </div>

      {/* sheet tabs — workbook affordance */}
      <div className="flex items-center gap-1 mb-4">
        {["BASE", "SCENARIOS", "ASSUMPTIONS"].map((t, i) => (
          <span key={t} className="text-[12px] font-bold px-2 py-1 rounded-t" style={{ background: i === 1 ? "#16a34a" : "#f3f4f6", color: i === 1 ? "#fff" : "#6b7280", border: "1px solid #e5e7eb", borderBottom: "none" }}>
            {t}
          </span>
        ))}
      </div>

      <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-2">Base position</p>
      <div className="grid grid-cols-3 gap-2 mb-5">
        {[
          { l: "Cash on hand", v: money(live.baseCash) },
          { l: "Net cash / month", v: money(live.baseMonthlyNet) },
          { l: "Runway", v: runway(live.baseRunwayMonths) },
        ].map((c) => (
          <div key={c.l} className="rounded-lg px-3 py-2 bg-gray-50 border border-gray-100 text-center">
            <p className="text-[12px] text-gray-400 uppercase">{c.l}</p>
            <p className="text-sm font-bold text-gray-900 mt-0.5 tabular-nums">{c.v}</p>
          </div>
        ))}
      </div>

      <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-2">Scenarios</p>
      <table className="w-full text-sm mb-5">
        <thead>
          <tr className="border-b border-gray-200 text-gray-400 text-[12px]">
            <th className="text-left py-1.5 font-medium">Scenario</th>
            <th className="text-left py-1.5 font-medium">Lever</th>
            <th className="text-right py-1.5 font-medium">Net / mo</th>
            <th className="text-right py-1.5 font-medium">Runway</th>
            <th className="text-right py-1.5 font-medium">Δ</th>
            <th className="text-center py-1.5 font-medium">Basis</th>
          </tr>
        </thead>
        <tbody>
          {live.scenarios.map((s) => (
            <tr key={s.name} className="border-b" style={{ borderColor: "#f3f4f6" }}>
              <td className="py-1.5 text-gray-800 text-xs font-medium">{s.name}</td>
              <td className="py-1.5 text-gray-500 text-[12px]">{s.lever}</td>
              <td className="py-1.5 text-right font-mono text-gray-900 text-xs tabular-nums">{money(s.monthlyNetAfter)}</td>
              <td className="py-1.5 text-right text-gray-700 text-xs">{runway(s.runwayAfterMonths)}</td>
              <td className="py-1.5 text-right text-xs" style={{ color: (s.deltaVsBaseMonths ?? 0) >= 0 ? "#16a34a" : "#dc2626" }}>
                {s.deltaVsBaseMonths == null ? "—" : `${s.deltaVsBaseMonths >= 0 ? "+" : ""}${s.deltaVsBaseMonths.toFixed(1)}`}
              </td>
              <td className="py-1.5 text-center">
                <span className="text-[12px] font-semibold px-1.5 py-0.5 rounded" style={{ background: s.basis === "computed" ? "#dcfce7" : "#fef3c7", color: s.basis === "computed" ? "#15803d" : "#92400e" }}>
                  {s.basis}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="rounded-lg p-3 mb-4" style={{ background: "#ecfdf5", border: "1px solid #a7f3d0" }}>
        <p className="text-[12px] font-bold uppercase tracking-wider mb-1" style={{ color: "#065f46" }}>Recommendation</p>
        <p className="text-sm" style={{ color: "#064e3b" }}>{live.recommendation}</p>
      </div>

      <p className="text-[12px] text-gray-400">
        Computed levers use your real recent figures; assumption levers (hires, price elasticity) are flagged and stated below. Download generates a real .{memo ? "doc" : "xls"} with these numbers.
      </p>
    </div>
  );
}

function tabsForLiveProcedure(live: LiveProcedureResult): ProcedureXlsxTab[] {
  const colors: ProcedureXlsxTab["color_group"][] = ["teal", "green", "purple", "amber"];
  return [
    { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
    { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
    ...live.tables.map((t, i) => ({
      name: t.name,
      color_group: colors[i % colors.length],
      order: i + 3,
      sheet_purpose: "supporting" as const,
    })),
    {
      name: "ASSUMPTIONS",
      color_group: "amber",
      order: live.tables.length + 3,
      sheet_purpose: "review_only",
    },
  ];
}

function GenericLiveSheet({
  tabName,
  tabs,
  live,
  onJumpTab,
}: {
  tabName: string;
  tabs: ProcedureXlsxTab[];
  live: LiveProcedureResult;
  onJumpTab: (name: string) => void;
}) {
  const key = tabKey(tabName);
  const sub = `${live.companyName} · ${live.anchorLabel ?? "live run"} · read live at ${live.generatedAt}`;

  if (key === "INDEX") {
    return (
      <div className="max-w-2xl">
        <SheetHeader title="Workbook index" subtitle={sub} />
        <DataTable
          headers={["Sheet", "What it carries"]}
          rows={[
            ["SUMMARY", live.summary],
            ...live.tables.map((t) => [t.name, t.note ?? `${t.rows.length} rows`]),
            ["ASSUMPTIONS", "Data source and limitations"],
          ]}
        />
      </div>
    );
  }

  if (key === "SUMMARY") {
    return (
      <div className="max-w-2xl">
        <SheetHeader title={`Summary - ${live.companyName}`} subtitle={`${live.procedureName} · ${live.anchorLabel ?? "live run"}`} />
        <SummaryKpiGrid items={live.keyResults} />
        <p className="text-[11.5px] leading-relaxed mb-4" style={{ color: "var(--text-2)" }}>
          {live.summary}
        </p>
        <div className="flex flex-col gap-1">
          {tabs
            .filter((t) => !["INDEX", "SUMMARY", "ASSUMPTIONS"].includes(tabKey(t.name)))
            .map((t) => (
              <button
                key={t.name}
                onClick={() => onJumpTab(t.name)}
                className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded text-[11.5px] cursor-pointer hover:opacity-80"
                style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}
              >
                <span style={{ color: "var(--text-2)" }}>{t.name}</span>
                <span className="text-[9px] uppercase tracking-wider font-semibold" style={{ color: COLOR_BY_GROUP[t.color_group] }}>
                  Open
                </span>
              </button>
            ))}
        </div>
      </div>
    );
  }

  if (key === "ASSUMPTIONS") {
    return (
      <div className="max-w-2xl">
        <SheetHeader title="Assumptions" subtitle={sub} />
        <ul className="flex flex-col gap-2 text-[11.5px] leading-relaxed">
          {live.assumptions.map((a, i) => (
            <li
              key={i}
              className="flex items-start gap-2 px-3 py-2 rounded"
              style={{
                background: "color-mix(in srgb, var(--blue) 5%, transparent)",
                border: "1px solid color-mix(in srgb, var(--blue) 22%, transparent)",
              }}
            >
              <span style={{ color: "var(--blue)" }}>•</span>
              <span style={{ color: "var(--text-2)" }}>{a}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const table = live.tables.find((t) => tabKey(t.name) === key);
  if (!table) {
    return (
      <div className="max-w-2xl">
        <SheetHeader title={tabName} subtitle="No live table was registered for this sheet." />
      </div>
    );
  }
  const rightAlign = table.columns
    .map((_, i) => i)
    .filter((i) => i > 0 && table.rows.some((r) => typeof r[i] === "number" || /^[₹\d,().\-\s]+$/.test(String(r[i] ?? ""))));

  return (
    <div className="max-w-3xl">
      <SheetHeader title={table.name} subtitle={table.note ?? sub} />
      <DataTable headers={table.columns} rows={table.rows} rightAlign={rightAlign} />
    </div>
  );
}

function XlsxWorkbookPreview({
  job,
  deliverable,
}: {
  job: Job;
  deliverable: JobDeliverable;
}) {
  const procedure = getProcedure(job.procedure_slug) ?? null;
  const liveProcedure = getLiveProcedure(job.id);
  const liveMisReport = job.procedure_slug === "monthly-mis" ? getLiveMisReport(job.id) : undefined;
  const liveMis = job.procedure_slug === "monthly-mis" ? getLiveMis(job.id) : undefined;
  const liveGstr1 = job.procedure_slug === "gstr-1-outward-prep" ? getLiveGstr1(job.id) : undefined;
  const liveGstr2b = job.procedure_slug === "gstr-2b-recon" ? getLiveGstr2b(job.id) : undefined;
  const tabs = liveMisReport
    ? tabsForMisReport(liveMisReport)
    : liveProcedure
    ? tabsForLiveProcedure(liveProcedure)
    : liveMis
    ? MIS_LIVE_TABS
    : liveGstr1
    ? GSTR1_LIVE_TABS
    : liveGstr2b
    ? GSTR2B_LIVE_TABS
    : tabsForDeliverable(procedure, deliverable);
  const editing = useContext(EditModeContext);

  // Default to SUMMARY if present, otherwise first non-INDEX tab,
  // otherwise the first tab. Resets when the deliverable changes.
  const initialTab = (() => {
    const summary = tabs.find((t) => tabKey(t.name) === "SUMMARY");
    if (summary) return summary.name;
    const nonIndex = tabs.find((t) => tabKey(t.name) !== "INDEX");
    return (nonIndex ?? tabs[0]).name;
  })();
  const [chosenTab, setChosenTab] = useState<string | null>(null);
  const activeTab = tabs.some((t) => t.name === chosenTab) ? chosenTab! : initialTab;

  return (
    <div className="flex flex-col h-full">
      {/* Workbook header strip (mimics Excel cell-meta band) */}
      <WorkbookHeaderStrip job={job} liveMisReport={liveMisReport} live={liveMis} liveG={liveGstr1} liveB2b={liveGstr2b} />

      {/* Sheet body — becomes a single editable region in edit mode so
          any cell, label, or number can be corrected in place. Works
          uniformly across every sheet renderer (DataTable, stat cards,
          custom P&L / bridge layouts). */}
      <div
        className="flex-1 overflow-y-auto p-4"
        {...(editing
          ? { contentEditable: true, suppressContentEditableWarning: true, spellCheck: false }
          : {})}
        style={editing ? EDITABLE_RING : undefined}
      >
        {liveMisReport ? (
          <MisReportSheet
            tabName={activeTab}
            report={liveMisReport}
            onJumpTab={(name) => setChosenTab(name)}
          />
        ) : liveProcedure ? (
          <GenericLiveSheet
            tabName={activeTab}
            tabs={tabs}
            live={liveProcedure}
            onJumpTab={(name) => setChosenTab(name)}
          />
        ) : liveMis ? (
          <MisLiveSheet
            tabName={activeTab}
            live={liveMis}
            onJumpTab={(name) => setChosenTab(name)}
          />
        ) : liveGstr1 ? (
          <Gstr1LiveSheet
            tabName={activeTab}
            live={liveGstr1}
            onJumpTab={(name) => setChosenTab(name)}
          />
        ) : liveGstr2b ? (
          <Gstr2bLiveSheet
            tabName={activeTab}
            live={liveGstr2b}
            onJumpTab={(name) => setChosenTab(name)}
          />
        ) : (
          <SheetRouter
            tabName={activeTab}
            tabs={tabs}
            job={job}
            deliverable={deliverable}
            onJumpTab={(name) => setChosenTab(name)}
          />
        )}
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
              onClick={() => setChosenTab(t.name)}
              className="text-[12px] font-medium px-3 py-2 whitespace-nowrap cursor-pointer flex items-center gap-1.5"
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

function WorkbookHeaderStrip({
  job,
  liveMisReport,
  live,
  liveG,
  liveB2b,
}: {
  job: Job;
  liveMisReport?: LiveMisReport;
  live?: LiveMis;
  liveG?: LiveGstr1;
  liveB2b?: LiveGstr2b;
}) {
  // Live jobs carry REAL meta; no fabricated GSTIN / sync-age strings.
  const cells = liveB2b
    ? [
        { h: "Taxpayer", v: liveB2b.companyName },
        { h: "GSTIN", v: "— (not in extract)" },
        { h: "Period", v: liveB2b.periodLabel },
        { h: "Preparer", v: "Riko · agent" },
        { h: "Reviewer", v: "Required" },
        { h: "Type", v: job.procedure_name },
        { h: "Status", v: job.status.replace(/_/g, " ") },
        { h: "Read at", v: liveB2b.generatedAt },
        { h: "Source", v: "RDS · live (books)" },
      ]
    : liveG
    ? [
        { h: "Taxpayer", v: liveG.companyName },
        { h: "GSTIN", v: "— (not in extract)" },
        { h: "Period", v: liveG.periodLabel },
        { h: "Preparer", v: "Riko · agent" },
        { h: "Reviewer", v: "Required" },
        { h: "Type", v: job.procedure_name },
        { h: "Status", v: job.status.replace(/_/g, " ") },
        { h: "Read at", v: liveG.generatedAt },
        { h: "Source", v: "RDS · live" },
      ]
    : liveMisReport
    ? [
        { h: "Company", v: liveMisReport.companyName },
        { h: "GSTIN", v: "not in extract" },
        { h: "Period", v: liveMisReport.spec.period.label },
        { h: "Preparer", v: "Riko agent" },
        { h: "Reviewer", v: "Required" },
        { h: "Type", v: "MIS" },
        { h: "Status", v: job.status.replace(/_/g, " ") },
        { h: "Read at", v: liveMisReport.generatedAt },
        { h: "Source", v: "RDS live" },
      ]
    : live
    ? [
        { h: "Company", v: live.companyName },
        { h: "GSTIN", v: "— (not in extract)" },
        { h: "Period", v: live.anchorLabel ?? "latest month" },
        { h: "Preparer", v: "Riko · agent" },
        { h: "Reviewer", v: "Required" },
        { h: "Type", v: job.procedure_name },
        { h: "Status", v: job.status.replace(/_/g, " ") },
        { h: "Read at", v: live.generatedAt },
        { h: "Source", v: "RDS · live" },
      ]
    : [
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
      className="grid text-[12px] font-semibold uppercase tracking-wider"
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
   Build slice 1 sheets — Month-End Close, Runway Scenarios, CMA.
   Validated content per NEW_SKILLS_VALIDATION.md.
   ─────────────────────────────────────────────────────────── */

function CloseCalendarSheet() {
  return (
    <div>
      <SheetHeader
        title="Close Calendar · May 2026"
        subtitle="Built backwards from the statutory anchors — TDS 7th · GSTR-1 11th · PF/ESI 15th · GSTR-3B 20th. T+N targets are the firm's SLA."
      />
      <DataTable
        headers={["Day", "Date", "Tasks", "Status"]}
        rows={[
          ["T+1", "Mon 1 Jun", "Bank recs (4) · payroll tie-out", { value: "3/4 DONE", tone: "warn" }],
          ["T+2", "Tue 2 Jun", "AR / AP control = sub-ledger · inventory tie", { value: "DONE", tone: "good" }],
          ["T+3", "Wed 3 Jun", "Recurring JEs · depreciation · prepaids · provisions", { value: "1 PENDING", tone: "warn" }],
          ["T+4", "Thu 4 Jun", "GST registers = books · flux review", { value: "GAP ₹40K", tone: "bad" }],
          ["T+5", "Fri 5 Jun", "Sign-offs · lock period · MIS out", { value: "ON TRACK", tone: "good" }],
          ["Stat", "Sun 7 Jun", "TDS deposit (May deductions)", { value: "PAID 6 Jun", tone: "good" }],
          ["Stat", "Thu 11 Jun", "GSTR-1 filing", { value: "READY", tone: "good" }],
          ["Stat", "Mon 15 Jun", "PF + ESI contributions", { value: "QUEUED", tone: "warn" }],
          ["Stat", "Sat 20 Jun", "GSTR-3B filing", { value: "DRAFT", tone: "warn" }],
        ]}
      />
      <TotalRow label="Close status" value="9 / 12 green · T+5 achievable" tone="warn" />
    </div>
  );
}

function CloseTaskStatusSheet() {
  return (
    <div>
      <SheetHeader
        title="Task Status · tie-outs"
        subtitle="An item is green only when its tie-out is green — not when marked done. Maker ≠ checker on every sign-off."
      />
      <DataTable
        headers={["Area", "Item", "Owner", "Tie-out", "Status"]}
        rows={[
          ["Banks", "HDFC 4521 rec", "Priya", "Diff ₹0", { value: "GREEN", tone: "good" }],
          ["Banks", "ICICI rec", "Priya", "₹1.2L unexplained Cr", { value: "OPEN", tone: "bad" }],
          ["Banks", "Axis + Kotak recs", "Rohan", "Diff ₹0", { value: "GREEN", tone: "good" }],
          ["AR", "Debtors control = sub-ledger", "Rohan", "Tied", { value: "GREEN", tone: "good" }],
          ["AP", "Creditors control = sub-ledger", "Priya", "Tied", { value: "GREEN", tone: "good" }],
          ["JEs", "May depreciation", "Rohan", "Drafted · awaiting approval", { value: "PENDING", tone: "warn" }],
          ["JEs", "Prepaid insurance amortisation", "Rohan", "Posted", { value: "GREEN", tone: "good" }],
          ["GST", "GSTR-1 register vs books", "Sunil", "CN gap ₹40K", { value: "OPEN", tone: "bad" }],
          ["GST", "ITC register vs 2B", "Sunil", "Tied", { value: "GREEN", tone: "good" }],
          ["Payroll", "Salary JE + PF/ESI tie", "Priya", "Tied", { value: "GREEN", tone: "good" }],
        ]}
      />
      <TotalRow label="Open exceptions" value="3 · owners assigned" tone="warn" />
    </div>
  );
}

function RunwayScenariosSheet() {
  return (
    <div>
      <SheetHeader
        title="Runway Scenarios"
        subtitle="Base: ₹86L cash ÷ ₹20.4L avg net burn (trailing 3 months) = 4.2 months. Directional — inputs stated per scenario; re-derivable with a calculator."
      />
      <DataTable
        headers={["Scenario", "Net burn / mo", "Runway", "Δ vs base", "Note"]}
        rightAlign={[1, 2, 3]}
        rows={[
          ["Base case", "₹20.4L", "4.2 mo", "—", "Trailing 3-month average"],
          [{ value: "Marketing −20%", tone: "good" }, "₹18.8L", "4.5 mo", "+0.3 mo", "Durable · from next month"],
          ["Marketing −50%", "₹16.4L", "5.2 mo", "+1.0 mo", "Durable · growth trade-off"],
          [{ value: "Hire +2 (₹12L CTC each)", tone: "warn" }, "₹22.4L", "3.8 mo", "−0.4 mo", "Full CTC load · from joining month"],
          ["Price +5%", "₹19.2L", "4.5 mo", "+0.3 mo", "No elasticity assumed"],
          ["Defer payables 15d (non-MSME)", "₹20.4L", "4.6 mo", "+0.4 mo", "One-time · strains vendor terms"],
          [{ value: "Combined · mktg −20% + 2 hires", tone: "warn" }, "₹20.8L", "4.1 mo", "−0.1 mo", "Labelled — never silently stacked"],
        ]}
      />
      <TotalRow label="Recommendation" value="Trim marketing now · hires after the ICICI renewal" tone="good" />
    </div>
  );
}

function MpbfSheet() {
  return (
    <div>
      <SheetHeader
        title="Form V · MPBF Computation"
        subtitle="Tandon framework — working-capital gap = current assets − current liabilities other than bank borrowings. Method II operative (the stricter, commonly applied basis)."
      />
      <DataTable
        headers={["Line", "FY26-27 (est)", "Basis"]}
        rightAlign={[1]}
        rows={[
          ["Total current assets (CA)", "₹3.42Cr", "Stock + book debts + other CA"],
          ["Current liabilities other than bank borrowings (OCL)", "₹0.86Cr", "Creditors + provisions"],
          ["Working-capital gap (CA − OCL)", "₹2.56Cr", "What needs financing"],
          ["Method I · 75% of the gap", "₹1.92Cr", "Margin = 25% of the gap"],
          [{ value: "Method II · 75% of CA − OCL", tone: "warn" }, "₹1.71Cr", "Margin = 25% of TOTAL CA · operative"],
          ["Facility ask", "₹2.00Cr", "CC renewal · ICICI"],
          [{ value: "Gap vs ask", tone: "bad" }, "−₹29L", "Creditor days 38 → 51 shrinks the gap"],
        ]}
      />
      <TotalRow label="MPBF · Method II (operative)" value="₹1.71Cr vs ₹2Cr ask" tone="warn" />
      <p className="text-[12px] mt-2 leading-snug" style={{ color: "var(--text-3)" }}>
        Indicative — every bank applies its own CMA template and margin norms; the sanction letter
        governs. Justify the creditor build-up or trim the ask before submission.
      </p>
    </div>
  );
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
  const k = tabKey(tabName);

  // Slug-aware routing for tab names that are shared across procedures
  // (the generic switch can't tell them apart). Fixes: bank-statement
  // imports rendering the GST matched/unmatched sheets, and the sales
  // channel memo's "B2B" rendering the GST B2B schedule.
  if (job.procedure_slug === "bank-statement-import") {
    if (k === "MATCHED") return <BankMatchedSheet />;
    if (k === "UNMATCHED") return <BankUnmatchedSheet />;
  }
  if (job.procedure_slug === "channel-performance-memo") {
    if (["D2C", "MARKETPLACE", "B2B", "INFLUENCER", "CAC PAYBACK"].includes(k)) {
      return <EnhancedPlaceholder name={tabName} purpose={tabs.find((t) => t.name === tabName)?.sheet_purpose ?? "primary_statement"} slug={job.procedure_slug} />;
    }
  }
  // Banking & Credit (ICICI demo) — bespoke sheets with real numbers.
  if (job.procedure_slug === "icici-stock-book-debt" || job.procedure_slug === "drawing-power-monitor") {
    if (k === "STOCK & BOOK-DEBT") return <StockBookDebtSheet />;
    if (k === "DRAWING POWER") return <DrawingPowerSheet />;
    if (k === "BOOK-DEBT AGEING") return <BookDebtAgeingSheet />;
  }
  if (job.procedure_slug === "icici-credit-pack") {
    if (k === "RATIOS") return <CreditRatiosSheet />;
    if (k === "RECONCILIATION") return <CreditReconSheet />;
    if (k === "CONCENTRATION") return <CreditConcentrationSheet />;
    if (k === "RISK SCORE") return <CreditRiskScoreSheet />;
  }
  // Build slice 1 — Month-End Close, Runway Scenarios, CMA (validated).
  if (job.procedure_slug === "month-end-close") {
    if (k === "CLOSE CALENDAR") return <CloseCalendarSheet />;
    if (k === "TASK STATUS") return <CloseTaskStatusSheet />;
  }
  if (job.procedure_slug === "cash-runway-scenarios" && k === "SCENARIOS")
    return <RunwayScenariosSheet />;
  if (job.procedure_slug === "cma-data-prep" && k === "FORM V MPBF")
    return <MpbfSheet />;

  switch (k) {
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

    // Addendum E: GST sheets
    case "OUTPUT TAX":
      return <GstOutputTaxSheet />;
    case "ITC CLAIMED":
      return <GstItcClaimedSheet />;
    case "NET PAYABLE":
      return <GstNetPayableSheet />;
    case "RECON 2B VS 3B":
      return <GstRecon2bvs3bSheet />;
    case "B2B":
      return <Gstr1B2bSheet />;
    case "B2C":
      return <Gstr1B2cSheet />;
    case "CDNR":
      return <Gstr1CdnrSheet />;
    case "HSN":
      return <Gstr1HsnSheet />;
    case "EXPORTS":
      return <Gstr1ExportsSheet />;
    case "VALID":
      return <VendorGstinValidSheet />;
    case "INVALID":
      return <VendorGstinInvalidSheet />;
    case "SUGGESTED CORRECTIONS":
      return <VendorGstinCorrectionsSheet />;

    // Addendum E: TDS sheets
    case "SECTIONS":
      return <TdsSectionsSheet />;
    case "DEDUCTEES":
      return <TdsDeducteesSheet />;
    case "CHALLAN":
      return <TdsChallanSheet />;
    case "VALIDATIONS":
      return <TdsValidationsSheet />;
    case "CERTIFICATES":
      return <Form16aCertificatesSheet />;

    // Addendum E: Bank Recon sheets
    case "SKIPPED":
      return <BankAdjustmentsSkippedSheet />;
    case "PER BANK":
      return <TreasuryPerBankSheet />;
    case "RECEIPTS TODAY":
      return <TreasuryReceiptsTodaySheet />;
    case "PAYABLES TODAY":
      return <TreasuryPayablesTodaySheet />;
    case "WEEK FORECAST":
      return <TreasuryWeekForecastSheet />;

    // Addendum E: Voucher Anomaly Scan sheets
    case "DUPLICATES":
      return <VoucherDuplicatesSheet />;
    case "OUTLIERS":
      return <VoucherOutliersSheet />;
    case "GST GAPS":
      return <VoucherGstGapsSheet />;
    case "RULES APPLIED":
      return <VoucherRulesAppliedSheet />;

    // Addendum E: Report Consistency Audit sheets
    case "FLAGGED LINES":
      return <ReportFlaggedLinesSheet />;

    // Addendum F: Upload feature sheets
    case "SOURCE PREVIEW":
      return <SourcePreviewSheet />;
    case "DETECTED COLUMNS":
      return <DetectedColumnsSheet />;
    case "MAPPING":
      return <MappingSheet />;
    case "EXTRACTED ROWS":
      return <ExtractedRowsSheet />;
    case "LAYOUT DETECTED":
      return <LayoutDetectedSheet />;
    case "EXTRACTED LINES":
      return <ExtractedLinesSheet />;
    case "MATCHED":
      return <BankMatchedSheet />;
    case "UNMATCHED":
      return <BankUnmatchedSheet />;
    case "EXTRACTED INVOICES":
      return <ExtractedInvoicesSheet />;
    case "FAILED":
      return <FailedFilesSheet />;
    case "DUPLICATES":
      // Already used by voucher-anomaly-scan; voucher version is more
      // specific (covers same-day re-entry), but the upload duplicate
      // is different — for spreadsheet/batch imports, this is the
      // batch-vs-existing-vouchers dup detection. Same renderer works
      // because both show a list of suspect rows.
      return <VoucherDuplicatesSheet />;

    case "ASSUMPTIONS":
      return <AssumptionsSheet job={job} />;

    default:
      return (
        <EnhancedPlaceholder
          name={tabName}
          purpose={
            tabs.find((t) => t.name === tabName)?.sheet_purpose ?? "supporting"
          }
          slug={job.procedure_slug}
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
          className="text-[12px] mt-0.5"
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
  // `trace` (optional) makes the cell click-through to its provenance.
  rows: (string | number | { value: string; tone?: string; trace?: string })[][];
  /** Column indices that should be right-aligned tabular nums. */
  rightAlign?: number[];
}) {
  const right = new Set(rightAlign ?? []);
  return (
    <div
      className="rounded-md overflow-hidden"
      style={{ border: "1px solid var(--border)" }}
    >
      <table className="w-full text-[12px]">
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
                const traceId = isObj ? cell.trace : undefined;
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
                    {traceId ? (
                      <TraceableValue value={String(v)} traceId={traceId} />
                    ) : (
                      v
                    )}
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
                className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded text-[12px] cursor-pointer hover:opacity-80"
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
                    className="text-[12px] uppercase tracking-wider font-semibold px-1.5 py-0.5 rounded"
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

/* Per-procedure SUMMARY content — KPIs + a headline read. Used so the
   SUMMARY tab (the workbook's default/first sheet) is substantive even
   for chat-spawned jobs, which carry no key_results. Procedures not
   listed here derive a summary from the job + the procedure definition
   (narrative + workbook contents + steps), so SUMMARY is never empty. */
const PROCEDURE_SUMMARY: Record<
  string,
  { headline: string; kpis: { label: string; value: string; trace?: string }[] }
> = {
  "icici-stock-book-debt": {
    headline:
      "Drawing power is ₹1.82Cr against your ₹2Cr ICICI CC/OD limit — ₹18L of headroom. The statement is in ICICI format, ready to submit. ₹38L of book debt is about to cross 90 days; once it does, DP falls to ₹1.54Cr.",
    kpis: [
      { label: "Drawing power", value: "₹1.82Cr", trace: "gross-dp" },
      { label: "Sanctioned limit", value: "₹2.00Cr" },
      { label: "Headroom", value: "₹18L" },
      { label: "DP next cycle", value: "₹1.54Cr", trace: "dp-projected" },
    ],
  },
  "drawing-power-monitor": {
    headline:
      "Alert — ₹38L of book debt is about to cross 90 days. Once it does, only <90-day book debt backs DP, so drawing power slips from ₹1.82Cr to ₹1.54Cr — the ₹38L backs ~₹28L of DP after the 25% margin — against the ₹2Cr limit. Chase that ₹38L or expect tighter headroom on your next drawdown.",
    kpis: [
      { label: "DP now", value: "₹1.82Cr", trace: "gross-dp" },
      { label: "DP next cycle", value: "₹1.54Cr", trace: "dp-projected" },
      { label: "Sanctioned limit", value: "₹2.00Cr" },
      { label: "Aging out (<90d)", value: "₹38L", trace: "bookdebt-aging" },
    ],
  },
  "icici-credit-pack": {
    headline:
      "Honest underwriting read: strong gross margin (73.5%) and clean compliance, but the company is loss-making (EBITDA −₹20.4L) — DSCR below 1, interest cover negative. Risk 39/100 (B−). The fit is buyer-backed bill discounting, not unsecured exposure.",
    kpis: [
      { label: "Risk score", value: "39/100" },
      { label: "DSCR", value: "0.0x", trace: "dscr" },
      { label: "Interest cover", value: "−3.1x" },
      { label: "Gross margin", value: "73.5%" },
    ],
  },
  "monthly-payables": {
    headline:
      "Prioritised the payables run to clear MSME dues first while keeping HDFC above your cash floor. 14 vendors selected for this batch; the rest deferred to next cycle.",
    kpis: [
      { label: "Total payable", value: "₹38.78L" },
      { label: "Pay this run", value: "₹24.60L" },
      { label: "MSME due (45d)", value: "₹6.18L" },
      { label: "HDFC after run", value: "₹11.20L" },
    ],
  },
  "monthly-mis": {
    headline:
      "Revenue grew 8% but the month went EBITDA-negative — marketing outran contribution. Tie-outs are clean (delta ₹0).",
    kpis: [
      { label: "Net revenue", value: "₹59.08L" },
      { label: "Gross margin", value: "73.5%" },
      { label: "CM2", value: "15.4%" },
      { label: "EBITDA", value: "−₹20.40L", trace: "ebitda" },
    ],
  },
  "monthly-receivables-dunning": {
    headline:
      "₹2.4Cr outstanding across 47 parties. Drafted 23 reminders; 3 escalations need a call. DSO down 9 days.",
    kpis: [
      { label: "Outstanding", value: "₹2.40Cr" },
      { label: "Overdue >90d", value: "₹38.6L", trace: "overdue-90" },
      { label: "Reminders drafted", value: "23" },
      { label: "DSO", value: "49 days" },
    ],
  },
  "gstr-2b-recon": {
    headline:
      "Reconciled your purchase register against GSTR-2B. ₹4.61L of ITC confirmed; ₹0.94L sits in partial/unmatched and needs review before the 3B.",
    kpis: [
      { label: "Matched", value: "₹6.62L" },
      { label: "Partial match", value: "₹0.61L" },
      { label: "Unmatched", value: "₹0.33L" },
      { label: "ITC at risk", value: "₹0.94L" },
    ],
  },
  "bank-recon": {
    headline:
      "Reconciled the HDFC feed against the book. 124 lines matched, 23 exceptions, 1 high-value (₹12.4L) needs your call before posting.",
    kpis: [
      { label: "Lines", value: "142" },
      { label: "Matched", value: "124" },
      { label: "Exceptions", value: "18" },
      { label: "Needs your call", value: "₹12.4L" },
    ],
  },
  "top-customer-health-scan": {
    headline:
      "Ranked your top 20 customers. 4 are at churn risk (₹19.4L LTV); 6 have upsell headroom worth ₹14.2L. The call list is on SUGGESTED ACTIONS.",
    kpis: [
      { label: "Top-20 revenue", value: "₹2.18Cr" },
      { label: "At churn risk", value: "4" },
      { label: "Upsell headroom", value: "₹14.2L" },
      { label: "AOV trend", value: "+6% QoQ" },
    ],
  },
  "reorder-recommendations": {
    headline:
      "Flagged SKUs below reorder point against 90-day velocity and supplier lead times. Order now to avoid stock-outs on 3 fast movers.",
    kpis: [
      { label: "SKUs to reorder", value: "11" },
      { label: "Order value", value: "₹8.40L" },
      { label: "Stock-out risk", value: "3 SKUs" },
      { label: "Avg lead time", value: "14 days" },
    ],
  },
  "dead-stock-liquidation": {
    headline:
      "47 SKUs with 90+ days of no movement, ₹34.2L of capital locked. A liquidation plan recovers an estimated ₹19.8L over 6 weeks.",
    kpis: [
      { label: "Dead SKUs", value: "47" },
      { label: "Capital locked", value: "₹34.2L" },
      { label: "Est. recovery", value: "₹19.8L" },
      { label: "Weeks to clear", value: "6" },
    ],
  },
  "gstr-3b-summary-prep": {
    headline:
      "Drafted the filing-ready 3B summary. Output tax ₹10.6L, ITC ₹6.62L, net cash payable ₹3.98L. Due 20 Jun.",
    kpis: [
      { label: "Output tax", value: "₹10.62L" },
      { label: "ITC claimed", value: "₹6.62L" },
      { label: "Net payable", value: "₹3.98L" },
      { label: "Due date", value: "20 Jun" },
    ],
  },
  "gstr-1-outward-prep": {
    headline:
      "Mapped your sales invoices to the GSTR-1 schedules. 142 invoices: B2B, B2CS, credit notes and HSN summary all tie to the sales register.",
    kpis: [
      { label: "Invoices", value: "142" },
      { label: "B2B value", value: "₹38.4L" },
      { label: "B2C value", value: "₹20.7L" },
      { label: "Taxable total", value: "₹59.08L" },
    ],
  },
  "multi-bank-treasury": {
    headline:
      "Daily treasury snapshot across HDFC, ICICI, Axis and Kotak. Net position positive today; one account dips below floor by Thursday on the forecast.",
    kpis: [
      { label: "Total cash", value: "₹64.2L" },
      { label: "Banks", value: "4" },
      { label: "Net today", value: "+₹5.7L" },
      { label: "Floor breach", value: "Thu (ICICI)" },
    ],
  },
  "voucher-anomaly-scan": {
    headline:
      "Scanned 214 posted vouchers. 2 duplicates, 3 amount outliers, 5 missing-GST flags — all listed with the rule that fired.",
    kpis: [
      { label: "Vouchers scanned", value: "214" },
      { label: "Duplicates", value: "2" },
      { label: "Outliers", value: "3" },
      { label: "GST gaps", value: "5" },
    ],
  },
  "channel-performance-memo": {
    headline:
      "D2C is carrying the month (+15%) while B2B offline slipped 22% on one reorder. Marketplace returns are creeping. CAC payback is healthy on D2C and marketplace, watch on influencer.",
    kpis: [
      { label: "D2C revenue", value: "₹32.20L" },
      { label: "Marketplace (net)", value: "₹18.40L" },
      { label: "B2B offline", value: "₹4.52L" },
      { label: "Blended CAC", value: "₹312" },
    ],
  },
  "send-bulk-reminders": {
    headline:
      "Picked an approved template per overdue party by bucket + context, drafted the batch, and logged the reasoning. 23 ready to send; nothing posts without your approval.",
    kpis: [
      { label: "Parties", value: "23" },
      { label: "WhatsApp", value: "14" },
      { label: "Email", value: "9" },
      { label: "Avg fit score", value: "8.1 / 10" },
    ],
  },
  "weekly-sales-pulse": {
    headline:
      "Revenue is tracking 12% below the May plan with 5 days left. D2C up on the Holi push, B2B down on a slipped reorder, and Vetiver returns spiked — three things to watch.",
    kpis: [
      { label: "Revenue MTD", value: "₹59.08L" },
      { label: "vs plan", value: "−12%" },
      { label: "WoW", value: "+4%" },
      { label: "Anomalies", value: "3" },
    ],
  },
  "cash-flow-13w": {
    headline:
      "13-week rolling cash forecast. Two weeks dip toward the floor (W2 and W4) on payable timing. Pulling one collection forward or deferring a payable batch keeps every week positive.",
    kpis: [
      { label: "Opening cash", value: "₹14.2L" },
      { label: "Lowest week", value: "₹7.7L (W4)" },
      { label: "13-wk inflows", value: "₹2.1Cr" },
      { label: "13-wk outflows", value: "₹2.0Cr" },
    ],
  },
  "receivables-risk-scoring": {
    headline:
      "Scored every open party for recovery risk from aging, payment history, and promise track record. 5 high-risk parties hold ₹38.6L; the watchlist is where to focus the calls.",
    kpis: [
      { label: "Parties scored", value: "47" },
      { label: "High risk", value: "5" },
      { label: "At-risk value", value: "₹38.6L" },
      { label: "Avg days overdue", value: "41" },
    ],
  },
  "tds-working": {
    headline:
      "Section-wise TDS working tied to the deductee ledger. 18 deductees across 194C/194J/194Q; one 194Q threshold crossed this quarter. Challan and validations are in the workbook.",
    kpis: [
      { label: "Deductees", value: "18" },
      { label: "TDS deducted", value: "₹2.30L" },
      { label: "Sections", value: "3" },
      { label: "194Q crossed", value: "1" },
    ],
  },
  "three-way-match": {
    headline:
      "Matched POs to GRNs to invoices. 38 clean three-way matches; 4 exceptions (missing GRN or invoice) need a buyer's confirmation before the bill can be paid.",
    kpis: [
      { label: "POs checked", value: "42" },
      { label: "Clean matches", value: "38" },
      { label: "Exceptions", value: "4" },
      { label: "Value held", value: "₹6.4L" },
    ],
  },
  "rev-rec-memo": {
    headline:
      "Revenue recognised vs deferred per contract under the matching principle. ₹6.0L of subscription revenue deferred across the year; setup fees recognised on delivery.",
    kpis: [
      { label: "Contracts", value: "6" },
      { label: "Recognised", value: "₹12.4L" },
      { label: "Deferred", value: "₹6.0L" },
      { label: "This month", value: "₹2.1L" },
    ],
  },
  "payroll-je": {
    headline:
      "Payroll journal entry, gross to net, with statutory deductions split out (PF, ESI, TDS). Balanced and ready to post; net pay ties to the bank transfer batch.",
    kpis: [
      { label: "Headcount", value: "24" },
      { label: "Gross", value: "₹8.40L" },
      { label: "Statutory", value: "₹1.63L" },
      { label: "Net pay", value: "₹6.77L" },
    ],
  },
};

function SummaryKpiGrid({
  items,
}: {
  items: { label: string; value: string; trace?: string }[];
}) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
      {items.map((kr) => (
        <div
          key={kr.label}
          className="rounded-md px-3 py-2.5"
          style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}
        >
          <p className="text-[12px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-4)" }}>
            {kr.label}
          </p>
          <p className="text-[15px] font-bold tabular-nums mt-0.5" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>
            {kr.trace ? <TraceableValue value={kr.value} traceId={kr.trace} /> : kr.value}
          </p>
        </div>
      ))}
    </div>
  );
}

/* ─── Banking & Credit (ICICI demo) sheets ───────────────────── */

function StockBookDebtSheet() {
  const s = STOCK_STATEMENT;
  return (
    <div>
      <SheetHeader title="Stock & Book-Debt Statement" subtitle={`ICICI format · as on ${s.asOf} · for ${s.submitFor} submission`} />
      <DataTable
        headers={["Particulars", "Value (₹)", "Margin", "Drawing value (₹)"]}
        rightAlign={[1, 2, 3]}
        rows={[
          ...s.rows.map((r, i) => [
            r.particular,
            fmtINR(r.value),
            `${Math.round(r.margin * 100)}%`,
            { value: fmtINR(r.drawing), trace: i === 0 ? "dp-stock-leg" : "dp-bookdebt-leg" },
          ]),
          [{ value: "Gross drawing power", tone: "good" }, "", "", { value: fmtINR(s.grossDP), tone: "good", trace: "gross-dp" }],
          ["Sanctioned limit", "", "", fmtINR(s.limit)],
          [{ value: "Unused headroom", tone: "good" }, "", "", { value: fmtINR(s.headroom), tone: "good" }],
        ]}
      />
      <p className="text-[12px] mt-3 leading-relaxed" style={{ color: "var(--text-4)" }}>
        Drawing power against the ICICI CC/OD limit. 25% margin on both paid-for stock and eligible (&lt;90-day) book debts. Indicative, subject to ICICI review.
      </p>
    </div>
  );
}

function DrawingPowerSheet() {
  const f = ICICI_FACILITY;
  const s = STOCK_STATEMENT;
  return (
    <div>
      <SheetHeader title="Drawing Power" subtitle="₹2Cr limit · headroom watch" />
      <DataTable
        headers={["Metric", "Value"]}
        rightAlign={[1]}
        rows={[
          ["Sanctioned limit", fmtINR(f.limit)],
          [{ value: "Current drawing power", tone: "good" }, { value: fmtINR(f.currentDP), tone: "good", trace: "gross-dp" }],
          ["Utilisation", "91%"],
          ["Unused headroom", fmtINR(s.headroom)],
          [{ value: "Book debt crossing 90 days", tone: "warn" }, { value: fmtINR(f.agingBookDebt), tone: "warn", trace: "bookdebt-aging" }],
          [{ value: "Projected DP next cycle", tone: "warn" }, { value: fmtINR(f.projectedDP), tone: "warn", trace: "dp-projected" }],
        ]}
      />
      <p className="text-[12px] mt-3 leading-relaxed" style={{ color: "var(--text-4)" }}>
        As ₹38L of book debt ages past 90 days it drops out of eligibility — drawing power falls from ₹1.82Cr to ₹1.54Cr. Submit June&apos;s statement and chase that ₹38L before the cut-off. Indicative, subject to ICICI review.
      </p>
    </div>
  );
}

function BookDebtAgeingSheet() {
  return (
    <div>
      <SheetHeader title="Book-Debt Ageing" subtitle="Only book debts under 90 days back drawing power" />
      <DataTable
        headers={["Ageing bucket", "Amount (₹)", "DP eligible?"]}
        rightAlign={[1]}
        rows={[
          ["0–30 days", "₹1.10Cr", { value: "Eligible", tone: "good" }],
          ["31–60 days", "₹21.00L", { value: "Eligible", tone: "good" }],
          ["61–90 days", { value: "₹38.00L", trace: "bookdebt-aging" }, { value: "Eligible · ageing out", tone: "warn" }],
          ["Over 90d / disputed / aggregated", "₹71.00L", { value: "Excluded", tone: "bad" }],
          ["Total book debts", "₹2.40Cr", ""],
        ]}
      />
      <p className="text-[12px] mt-3 leading-relaxed" style={{ color: "var(--text-4)" }}>
        Eligible (&lt;90-day) book debts total ₹1.69Cr today. The ₹38L in the 61–90 bucket is about to cross 90 days; the ₹71L excluded tail is the old Nykaa dispute, the aggregated website ledger and 90+ items. Indicative, subject to ICICI review.
      </p>
    </div>
  );
}

function CreditRatiosSheet() {
  return (
    <div>
      <SheetHeader title="Key Ratios" subtitle={CREDIT_PACK.basis} />
      <DataTable
        headers={["Ratio", "Value", "Read"]}
        rightAlign={[1]}
        rows={CREDIT_PACK.ratios.map((r) => [
          r.label,
          { value: r.value, tone: r.tone, trace: r.label === "DSCR" ? "dscr" : undefined },
          r.note,
        ])}
      />
      <p className="text-[12px] mt-3 leading-relaxed" style={{ color: "var(--text-4)" }}>
        Honest read on a loss-making borrower — negative EBITDA drives DSCR below 1 and interest cover negative. Indicative, subject to ICICI review.
      </p>
    </div>
  );
}

function CreditReconSheet() {
  return (
    <div>
      <SheetHeader title="Reconciliation" subtitle="GST vs books · bank vs books" />
      <DataTable
        headers={["Check", "Result"]}
        rows={[
          ["GST vs books", CREDIT_PACK.recon.gstVsBooks],
          ["Bank vs books", CREDIT_PACK.recon.bankVsBooks],
        ]}
      />
    </div>
  );
}

function CreditConcentrationSheet() {
  return (
    <div>
      <SheetHeader title="Debtor Concentration" subtitle="Buyer mix of the receivable book" />
      <DataTable
        headers={["Buyer", "% of book"]}
        rightAlign={[1]}
        rows={CREDIT_PACK.concentration.rows.map((c) => [c.name, `${c.pct}%`])}
      />
      <p className="text-[12px] mt-3 leading-relaxed" style={{ color: "var(--text-4)" }}>{CREDIT_PACK.concentration.note}</p>
    </div>
  );
}

function CreditRiskScoreSheet() {
  const sc = CREDIT_PACK.score;
  return (
    <div>
      <SheetHeader title="Risk Score" subtitle={`${sc.total} / 100 · ${sc.grade} · higher = safer`} />
      <DataTable
        headers={["Factor", "Raw /100", "Weight", "Contribution"]}
        rightAlign={[1, 2, 3]}
        rows={[
          ...sc.components.map((c) => [c.factor, String(c.raw), `${Math.round(c.weight * 100)}%`, c.contribution.toFixed(1)]),
          [{ value: "Weighted score", tone: "warn" }, "", "", { value: sc.total.toFixed(1), tone: "warn" }],
        ]}
      />
      <p className="text-[12px] mt-3 leading-relaxed" style={{ color: "var(--text-2)" }}>
        <strong>Recommendation:</strong> {CREDIT_PACK.recommendation}
      </p>
    </div>
  );
}

function SummarySheet({ job, tabs, onJumpTab }: SheetCtx) {
  const proc = getProcedure(job.procedure_slug);
  const bespoke = PROCEDURE_SUMMARY[job.procedure_slug];
  const kpis =
    bespoke?.kpis ??
    (job.key_results ?? []).map((k) => ({ label: k.label, value: k.value }));
  const narrative =
    bespoke?.headline ?? job.summary_paragraph ?? proc?.description ?? null;
  const contentTabs = tabs.filter(
    (t) => !["INDEX", "SUMMARY", "ASSUMPTIONS", "DATA"].includes(tabKey(t.name)),
  );
  const steps = proc?.step_plan ?? [];

  return (
    <div className="max-w-2xl">
      <SheetHeader
        title={`Summary — ${job.client_name}`}
        subtitle={`${job.procedure_name} · ${extractPeriodFromJob(job)}`}
      />

      {kpis.length > 0 && <SummaryKpiGrid items={kpis} />}

      {narrative && (
        <p className="text-[12px] leading-relaxed mb-4" style={{ color: "var(--text-2)" }}>
          {narrative}
        </p>
      )}

      {/* Inside this workbook — every procedure gets a real contents
          list (clickable to jump), so SUMMARY is an overview even when
          there are no headline KPIs for this run. */}
      {contentTabs.length > 0 && (
        <div className="mb-4">
          <h4 className="text-[12px] font-bold uppercase tracking-wider mb-1.5" style={{ color: "var(--text-3)" }}>
            Inside this workbook
          </h4>
          <div className="flex flex-col gap-1">
            {contentTabs.map((t) => {
              const color = COLOR_BY_GROUP[t.color_group];
              return (
                <button
                  key={t.name}
                  onClick={() => onJumpTab(t.name)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded text-[12px] cursor-pointer hover:opacity-80"
                  style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}
                >
                  <span style={{ color: "var(--text-2)" }}>{t.name.replace(/\s*-->\s*$/, "")}</span>
                  <span className="text-[12px] uppercase tracking-wider font-semibold px-1.5 py-0.5 rounded" style={{ color, background: `color-mix(in srgb, ${color} 10%, transparent)` }}>
                    {sheetPurposeLabel(t.sheet_purpose)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* What Riko ran — the step plan, so the workpaper shows its work. */}
      {steps.length > 0 && (
        <div>
          <h4 className="text-[12px] font-bold uppercase tracking-wider mb-1.5" style={{ color: "var(--text-3)" }}>
            What Riko ran
          </h4>
          <ol className="flex flex-col gap-1 text-[12px]" style={{ color: "var(--text-3)" }}>
            {steps.map((s, i) => (
              <li key={s.step_key} className="flex items-start gap-2">
                <span className="tabular-nums flex-shrink-0" style={{ color: "var(--text-4)" }}>{i + 1}.</span>
                <span>{s.title}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

function AssumptionsSheet({ job }: { job: Job }) {
  const list = job.assumptions ?? [
    "I worked from the latest Tally sync; any voucher posted after the sync isn't reflected here.",
    "I excluded cancelled vouchers from all calculations.",
  ];
  return (
    <div className="max-w-2xl">
      <SheetHeader
        title="Assumptions"
        subtitle="What I checked and where the data thinned out · first-person Riko voice"
      />
      <ul className="flex flex-col gap-2 text-[12px] leading-relaxed">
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

/* Realistic content for tabs that don't have a dedicated renderer, so
   the long tail of sheets shows task-relevant data instead of blank
   "Row 1 · —". Keyed by the uppercased tab name. */
const TAB_SAMPLE: Record<
  string,
  { headers: string[]; rows: (string | { value: string; tone?: string })[][]; right?: number[]; note?: string }
> = {
  "VALIDATION FLAGS": {
    headers: ["Row", "Field", "Issue", "Action"],
    right: [],
    rows: [
      ["Row 7", "GSTIN", "15-char check failed (14 chars)", { value: "Fix before draft", tone: "warn" }],
      ["Row 12", "Invoice date", "Ambiguous DD/MM vs MM/DD", { value: "Confirmed DD/MM", tone: "good" }],
      ["Row 19", "Amount", "Line-item sum ≠ total (₹2 gap)", { value: "Within tolerance", tone: "good" }],
      ["Row 23", "Party", "No match in Tally master", { value: "Needs party", tone: "warn" }],
      ["Row 31", "HSN", "Missing on taxable line", { value: "Lookup queued", tone: "warn" }],
    ],
    note: "Per-row pre-flight checks. High-severity rows block the draft until resolved.",
  },
  "SEND RECORDS": {
    headers: ["Party", "Channel", "Template", "Status", "Sent"],
    rows: [
      ["Maharashtra-Pune-Premium", "WhatsApp", "firm-structured-wa-v2", { value: "Queued", tone: "warn" }, "—"],
      ["Smytten", "Email", "final-escalation-em-v1", { value: "Queued", tone: "warn" }, "—"],
      ["Nykaa E-Retail", "WhatsApp", "polite-nudge-wa-v3", { value: "Sent", tone: "good" }, "9:14 AM"],
      ["Amazon Seller", "Email", "first-touch-em-v1", { value: "Sent", tone: "good" }, "9:14 AM"],
    ],
    note: "Every send is template-bound (approved IDs only) with party + variables logged for audit.",
  },
  "TEMPLATE PICKS": {
    headers: ["Party", "Bucket", "Template picked", "Score", "Why"],
    right: [3],
    rows: [
      ["Smytten", "31-60d", "firm-structured-wa-v2", "8.4", "Promise broken modifier"],
      ["Maharashtra-Pune", "91+d", "final-escalation-wa", "9.1", "Pre-action tone"],
      ["Nykaa", "0-30d", "polite-nudge-wa-v3", "7.2", "2nd reminder, top-tier"],
    ],
    note: "Riko scored every approved template per party and picked the top match.",
  },
  "RUNNERS-UP": {
    headers: ["Party", "Template considered", "Score", "Rejected because"],
    right: [2],
    rows: [
      ["Smytten", "polite-nudge-wa-v3", "5.1", "Promise-broken outweighs tone"],
      ["Maharashtra-Pune", "firm-structured-wa-v2", "6.8", "91+ needs final, not firm"],
    ],
    note: "The next-best template per party, with why it lost — the selection is auditable.",
  },
  D2C: {
    headers: ["Metric", "This month", "Last month", "Δ"],
    right: [1, 2, 3],
    rows: [
      ["Revenue", "₹32.20L", "₹28.00L", { value: "+15%", tone: "good" }],
      ["Orders", "821", "713", "+15%"],
      ["AOV", "₹3,922", "₹3,927", "−0.1%"],
      ["Gross margin", "76.2%", "75.8%", "+40 bps"],
      ["CAC", "₹410", "₹360", { value: "+14%", tone: "warn" }],
    ],
    note: "Website D2C channel. Margin holding; watch CAC creep from the Holi push.",
  },
  MARKETPLACE: {
    headers: ["Metric", "This month", "Last month", "Δ"],
    right: [1, 2, 3],
    rows: [
      ["Revenue (net of commission)", "₹18.40L", "₹19.10L", { value: "−3.7%", tone: "warn" }],
      ["Gross revenue", "₹22.90L", "₹23.60L", "−3.0%"],
      ["Commission", "₹4.50L", "₹4.50L", "flat"],
      ["Returns rate", "6.1%", "4.9%", { value: "+1.2pp", tone: "warn" }],
    ],
    note: "Amazon + Flipkart + Nykaa, netted of commission. Returns ticking up.",
  },
  INFLUENCER: {
    headers: ["Metric", "This month", "Last month", "Δ"],
    right: [1, 2, 3],
    rows: [
      ["Attributed revenue", "₹4.80L", "₹3.10L", { value: "+55%", tone: "good" }],
      ["Spend", "₹2.10L", "₹1.40L", "+50%"],
      ["ROAS", "2.3x", "2.2x", "+0.1x"],
    ],
    note: "Influencer / affiliate channel. Scaling, ROAS roughly steady.",
  },
  B2B: {
    headers: ["Metric", "This month", "Last month", "Δ"],
    right: [1, 2, 3],
    rows: [
      ["Revenue", "₹4.52L", "₹5.80L", { value: "−22%", tone: "warn" }],
      ["Active accounts", "8", "9", "−1"],
      ["Avg order value", "₹56,500", "₹64,400", "−12%"],
      ["Reorder slipped", "1 (₹1.3L)", "0", { value: "watch", tone: "warn" }],
    ],
    note: "B2B / offline distributor channel. Down on one large reorder slipping to next week.",
  },
  "CAC PAYBACK": {
    headers: ["Channel", "CAC", "Contribution / order", "Payback", "Verdict"],
    right: [1, 2],
    rows: [
      ["D2C", "₹410", "₹298", "1.4 orders", { value: "Healthy", tone: "good" }],
      ["Marketplace", "₹190", "₹120", "1.6 orders", { value: "Healthy", tone: "good" }],
      ["Influencer", "₹620", "₹240", "2.6 orders", { value: "Watch", tone: "warn" }],
    ],
    note: "Payback in orders, not months — the question that decides next month's budget.",
  },

  /* ── 13-week cash flow ── */
  "13-WEEK FORECAST": {
    headers: ["Week", "Opening", "Inflows", "Outflows", "Closing"],
    right: [1, 2, 3, 4],
    rows: [
      ["W1 (2-8 Jun)", "₹14.2L", "₹18.6L", "₹16.1L", "₹16.7L"],
      ["W2 (9-15 Jun)", "₹16.7L", "₹12.3L", "₹19.4L", { value: "₹9.6L", tone: "warn" }],
      ["W3 (16-22 Jun)", "₹9.6L", "₹22.1L", "₹14.8L", "₹16.9L"],
      ["W4 (23-29 Jun)", "₹16.9L", "₹11.0L", "₹20.2L", { value: "₹7.7L", tone: "warn" }],
      ["W5 (30-6 Jul)", "₹7.7L", "₹19.4L", "₹15.2L", "₹11.9L"],
    ],
    note: "Weeks 2 and 4 dip toward the floor. Pull one collection forward or defer a payable batch to stay clear.",
  },
  INFLOWS: {
    headers: ["Source", "Next 4 weeks", "Confidence"],
    right: [1],
    rows: [
      ["Receivables (aged, FIFO)", "₹47.0L", { value: "High", tone: "good" }],
      ["Marketplace settlements", "₹18.4L", { value: "High", tone: "good" }],
      ["New D2C orders (run-rate)", "₹16.8L", { value: "Medium", tone: "warn" }],
    ],
    note: "Modelled from receivables ageing + settlement cadence + recurring run-rate.",
  },
  OUTFLOWS: {
    headers: ["Use", "Next 4 weeks", "Timing"],
    right: [1],
    rows: [
      ["Vendor payables (MSME first)", "₹24.6L", "W2 batch"],
      ["Payroll", "₹8.4L", "W1 + W3"],
      ["GST + TDS", "₹4.6L", "W3 (by 20th)"],
      ["Marketing (Meta/Amazon)", "₹26.3L", "spread"],
    ],
    note: "Statutory and payroll are fixed-date; marketing is the lever if a week gets tight.",
  },
  SCENARIOS: {
    headers: ["Lever", "Lowest week", "Δ vs base"],
    right: [1, 2],
    rows: [
      ["Base case", "₹7.7L (W4)", "—"],
      ["Marketing −20%", "₹12.9L", { value: "+₹5.2L", tone: "good" }],
      ["Defer W2 payable batch", "₹14.1L", { value: "+₹6.4L", tone: "good" }],
      ["Hire +2 now", "₹4.1L", { value: "−₹3.6L", tone: "warn" }],
    ],
    note: "What-if levers on the lowest week. Two of these keep every week comfortably positive.",
  },

  /* ── Receivables risk scoring ── */
  "RISK SCORES": {
    headers: ["Party", "Outstanding", "Risk score", "Driver"],
    right: [1],
    rows: [
      ["Maharashtra-Pune-Premium", "₹12.0L", { value: "82 / High", tone: "warn" }, "91+ days, 1st time"],
      ["Smytten", "₹8.84L", { value: "76 / High", tone: "warn" }, "Promise broken"],
      ["LLC Olimpiya", "₹4.52L", { value: "61 / Med", tone: "warn" }, "Export, LUT pending"],
      ["Nykaa E-Retail", "₹4.82L", { value: "31 / Low", tone: "good" }, "Pays 9d early avg"],
    ],
    note: "Recovery-risk score per party from aging + payment history + promise track record.",
  },
  WATCHLIST: {
    headers: ["Party", "Why on watch", "Suggested move"],
    rows: [
      ["Maharashtra-Pune-Premium", "Just tipped 91+", "Call today, not a reminder"],
      ["Smytten", "Promise broken 24 May", "Escalate to Final tone"],
      ["LLC Olimpiya", "Export terms unclear", "Confirm LUT before next invoice"],
    ],
    note: "The 5 highest-risk parties, ranked — where to spend the collection effort this week.",
  },
  "SCORING MODEL": {
    headers: ["Factor", "Weight", "How it's measured"],
    right: [1],
    rows: [
      ["Days overdue", "40%", "Current bucket vs terms"],
      ["Payment history", "30%", "On-time rate, trailing 12m"],
      ["Promise track record", "20%", "Kept vs broken commitments"],
      ["Exposure", "10%", "Outstanding ÷ credit limit"],
    ],
    note: "Transparent, heuristic model — not a black box. Override any weight in Settings.",
  },

  /* ── Three-way match ── */
  "THREE-WAY MATCHES": {
    headers: ["PO", "GRN", "Invoice", "Status"],
    rows: [
      ["PO-1042", "GRN-887", "INV-2026-04-122", { value: "Matched", tone: "good" }],
      ["PO-1043", "GRN-888", "INV-2026-04-125", { value: "Matched", tone: "good" }],
      ["PO-1051", "GRN-895", "INV-2026-04-141", { value: "Matched", tone: "good" }],
    ],
    note: "Clean three-way matches — PO qty/price = GRN = invoice. Safe to pay.",
  },
  "MATCH EXCEPTIONS": {
    headers: ["PO", "Leg that disagrees", "Detail", "Action"],
    rows: [
      ["PO-1044", "Price", "Invoice ₹1.2L vs PO ₹1.05L", { value: "Buyer to confirm", tone: "warn" }],
      ["PO-1047", "Quantity", "GRN 480 vs invoice 500", { value: "Short receipt", tone: "warn" }],
    ],
    note: "Where a leg disagrees beyond tolerance — needs a buyer's confirmation before payment.",
  },
  "MISSING DOCS": {
    headers: ["PO", "Missing", "Value held", "Since"],
    right: [2],
    rows: [
      ["PO-1044", "Invoice", "₹2.4L", "12 days"],
      ["PO-1048", "GRN", "₹1.8L", "6 days"],
    ],
    note: "Open commitments missing a leg — payment is held until the document arrives.",
  },

  /* ── Rev-rec ── */
  "REV SCHEDULE": {
    headers: ["Contract", "Total", "Recognised", "Deferred"],
    right: [1, 2, 3],
    rows: [
      ["Annual subscription · Acme", "₹6.00L", "₹1.50L", "₹4.50L"],
      ["Setup + license · LLC Olimpiya", "₹4.52L", "₹4.52L", "—"],
      ["Retainer · NXTLVL", "₹3.60L", "₹1.20L", "₹2.40L"],
    ],
    note: "Per-contract recognition under Ind AS 115 — performance obligations and timing.",
  },
  DEFERRED: {
    headers: ["Contract", "Deferred", "Release over"],
    right: [1],
    rows: [
      ["Annual subscription · Acme", "₹4.50L", "9 months"],
      ["Retainer · NXTLVL", "₹2.40L", "8 months"],
    ],
    note: "Deferred revenue and the period it unwinds over — the balance-sheet liability.",
  },

  /* ── Payroll JE ── */
  JOURNAL: {
    headers: ["Ledger", "Debit", "Credit"],
    right: [1, 2],
    rows: [
      ["Salaries & wages", "₹8.40L", "—"],
      ["Employer PF", "₹0.50L", "—"],
      ["PF payable", "—", "₹1.01L"],
      ["ESI payable", "—", "₹0.24L"],
      ["TDS on salary", "—", "₹0.62L"],
      ["Net pay (bank)", "—", "₹6.77L"],
    ],
    note: "Balanced payroll journal — gross to net with employer + employee statutory split.",
  },
  STATUTORY: {
    headers: ["Head", "Amount", "Due", "Challan"],
    right: [1],
    rows: [
      ["PF (EPFO)", "₹1.51L", "15 Jun", "ECR ready"],
      ["ESI", "₹0.24L", "15 Jun", "Ready"],
      ["TDS (192)", "₹0.62L", "7 Jul", "Ready"],
    ],
    note: "Statutory dues with due dates and challan readiness — nothing slips past the deadline.",
  },
};

/* Per-procedure DATA sheet for procedures that declare an xlsx output
   without an explicit template (they fall back to a single DATA tab). */
const DATA_BY_SLUG: Record<string, { headers: string[]; rows: (string | { value: string; tone?: string })[][]; right?: number[]; note?: string }> = {
  "cash-flow-13w": {
    headers: ["Week", "Opening", "Inflows", "Outflows", "Closing"],
    right: [1, 2, 3, 4],
    rows: [
      ["W1 (2-8 Jun)", "₹14.2L", "₹18.6L", "₹16.1L", "₹16.7L"],
      ["W2 (9-15 Jun)", "₹16.7L", "₹12.3L", "₹19.4L", { value: "₹9.6L", tone: "warn" }],
      ["W3 (16-22 Jun)", "₹9.6L", "₹22.1L", "₹14.8L", "₹16.9L"],
      ["W4 (23-29 Jun)", "₹16.9L", "₹11.0L", "₹20.2L", { value: "₹7.7L", tone: "warn" }],
    ],
    note: "13-week rolling cash forecast. W2 and W4 dip toward the floor — collect early or defer a payable batch.",
  },
  "receivables-risk-scoring": {
    headers: ["Party", "Outstanding", "Risk score", "Driver"],
    right: [1, 2],
    rows: [
      ["Maharashtra-Pune-Premium", "₹12.0L", { value: "82 / High", tone: "warn" }, "91+ days, 1st time"],
      ["Smytten", "₹8.84L", { value: "76 / High", tone: "warn" }, "Promise broken"],
      ["Nykaa E-Retail", "₹4.82L", { value: "31 / Low", tone: "good" }, "Pays 9d early avg"],
    ],
    note: "Recovery-risk score per party from aging + payment history + promise track record.",
  },
  "tds-working": {
    headers: ["Section", "Deductees", "Amount", "TDS"],
    right: [1, 2, 3],
    rows: [
      ["194C (contractor)", "9", "₹14.20L", "₹14,200"],
      ["194J (professional)", "5", "₹6.80L", "₹68,000"],
      ["194Q (goods)", "4", "₹52.00L", "₹5,200"],
    ],
    note: "Section-wise TDS working tied to the deductee ledger.",
  },
  "three-way-match": {
    headers: ["PO", "GRN", "Invoice", "Status"],
    rows: [
      ["PO-1042", "GRN-887", "INV-2026-04-122", { value: "Matched", tone: "good" }],
      ["PO-1044", "GRN-889", "—", { value: "No invoice", tone: "warn" }],
      ["PO-1048", "—", "INV-2026-04-130", { value: "No GRN", tone: "warn" }],
    ],
    note: "PO ↔ GRN ↔ Invoice three-way match. Exceptions need a buyer's confirmation before payment.",
  },
  "rev-rec-memo": {
    headers: ["Contract", "Total", "Recognised", "Deferred"],
    right: [1, 2, 3],
    rows: [
      ["Annual subscription · Acme", "₹6.00L", "₹1.50L", "₹4.50L"],
      ["Setup + license · LLC Olimpiya", "₹4.52L", "₹4.52L", "—"],
    ],
    note: "Revenue recognised vs deferred per contract under the matching principle.",
  },
  "payroll-je": {
    headers: ["Component", "Debit", "Credit"],
    right: [1, 2],
    rows: [
      ["Salaries & wages", "₹8.40L", "—"],
      ["PF payable", "—", "₹1.01L"],
      ["TDS on salary", "—", "₹62,000"],
      ["Net pay (bank)", "—", "₹6.77L"],
    ],
    note: "Payroll journal entry — gross to net, with statutory deductions split out.",
  },
};

function EnhancedPlaceholder({
  name,
  purpose,
  slug,
}: {
  name: string;
  purpose: ProcedureXlsxTab["sheet_purpose"];
  slug?: string;
}) {
  const key = tabKey(name);
  // Prefer a named-tab sample; for a generic DATA tab, use per-procedure
  // content; otherwise fall back to a purpose-shaped table.
  const sample =
    TAB_SAMPLE[key] ?? (key === "DATA" && slug ? DATA_BY_SLUG[slug] : undefined);
  if (sample) {
    return (
      <div className="max-w-2xl">
        <SheetHeader
          title={name.replace(/\s*-->\s*$/, "")}
          subtitle={`${sheetPurposeLabel(purpose)} sheet`}
        />
        <DataTable headers={sample.headers} rows={sample.rows} rightAlign={sample.right ?? [sample.headers.length - 1]} />
        {sample.note && (
          <p className="text-[12px] mt-3" style={{ color: "var(--text-3)" }}>
            {sample.note}
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="max-w-2xl">
      <SheetHeader
        title={name.replace(/\s*-->\s*$/, "")}
        subtitle={`${sheetPurposeLabel(purpose)} sheet · sample structure shown`}
      />
      <DataTable
        headers={["Item", "Value", "Source", "Notes"]}
        rows={Array.from({ length: 6 }, (_, i) => [
          `Line ${i + 1}`,
          "—",
          "Pulled from Tally",
          "—",
        ])}
        rightAlign={[1]}
      />
      <p className="text-[12px] mt-3 italic" style={{ color: "var(--text-4)" }}>
        Mockup placeholder. The real {name} sheet renders live-formula data
        from the procedure run.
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
      <table className="w-full text-[12px]">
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
      <p className="text-[12px] mt-2" style={{ color: "var(--text-4)" }}>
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
      <p className="text-[12px] mt-2" style={{ color: "var(--text-4)" }}>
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
      <p className="text-[12px] mt-2" style={{ color: "var(--text-4)" }}>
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
      <p className="text-[12px] mt-3 italic" style={{ color: "var(--text-4)" }}>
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
                className="text-[12px] font-bold"
                style={{ color: "var(--text-1)" }}
              >
                {d.party}
              </span>
              <div className="flex items-center gap-1.5">
                <span
                  className="text-[12px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded"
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
                  className="text-[12px] font-bold tabular-nums"
                  style={{ color: "var(--text-1)" }}
                >
                  {d.amt}
                </span>
              </div>
            </div>
            <p
              className="text-[12px] leading-relaxed mb-1.5 italic"
              style={{ color: "var(--text-2)" }}
            >
              &ldquo;{d.copy}&rdquo;
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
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
      <p className="text-[12px] mt-3" style={{ color: "var(--text-4)" }}>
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
        className="text-[12px] font-bold uppercase tracking-wider mb-2 mt-1"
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
        className="text-[12px] font-bold uppercase tracking-wider mb-2 mt-4"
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
        className="text-[12px] font-bold uppercase tracking-wider mb-2 mt-4"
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
      <p className="text-[12px] mt-3" style={{ color: "var(--text-4)" }}>
        AUTO-POST = under ₹500 bank charges, no approval needed.
        AUTO-MATCH PROPOSED = high-confidence match suggestion, one-click confirm.
        NEEDS YOUR CALL = escalated to chat for resolution.
      </p>
    </div>
  );
}

function ProposedVouchersSheet() {
  // Maker != checker + amount thresholds gate "Post to Tally" — these
  // are agent-drafted vouchers, so the current role acts as checker;
  // RBAC decides whether they can post. Without this the card defaulted
  // to canPost=true, letting any role post (an honesty gap).
  const { role } = useRbac();
  const voucherType = (
    title: string,
  ): "purchase" | "sales" | "receipt" | "payment" | "journal" | "contra" =>
    /purchase/i.test(title)
      ? "purchase"
      : /sales/i.test(title)
        ? "sales"
        : /receipt/i.test(title)
          ? "receipt"
          : /payment/i.test(title)
            ? "payment"
            : /contra/i.test(title)
              ? "contra"
              : "journal";
  const voucherAmount = (impact: LedgerImpact[]) =>
    impact.reduce((s, l) => s + (l.debit ?? 0), 0);
  const canPostVoucher = (v: { title: string; impact: LedgerImpact[] }) =>
    canEntryAction(role, voucherType(v.title), "post") &&
    canApproveAmount(role, voucherAmount(v.impact));

  // Posting stages the voucher as a PENDING Entry for review — it does
  // NOT write to Tally (read-only today). Riko is the maker
  // (junior-accounts tier); the entry routes to the right approver by
  // amount, so the correct person sees it in their Entries queue.
  const partyFromTitle = (t: string) => t.split("·").pop()?.trim() || t;
  const stageEntry = (v: {
    id: string;
    title: string;
    why: string;
    impact: LedgerImpact[];
  }) => {
    const amount = voucherAmount(v.impact);
    const approver = requiredApproverForAmount(amount);
    const now = new Date().toISOString();
    addPendingEntry({
      id: `e-chat-${Date.now()}-${v.id}`,
      type: voucherType(v.title),
      state: "pending",
      amount,
      partyName: partyFromTitle(v.title),
      particulars: v.why,
      createdBy: "Riko · agent",
      createdByRole: "junior-accounts",
      createdAt: now,
      source: "chat",
      date: now,
      ledgerImpact: v.impact,
      requiredApprover: approver,
      history: [
        {
          at: now,
          actor: "Riko · agent",
          actorRole: "junior-accounts",
          action: "Drafted by Riko · staged for your review",
        },
      ],
    });
    return approver;
  };

  const vouchers: {
    id: string;
    title: string;
    why: string;
    impact: LedgerImpact[];
  }[] = [
    {
      id: "V-PROP-001",
      title: "Purchase voucher · Patel Traders Pvt Ltd",
      why: "Bill INV-2026-04-122 · OCR 0.96 · ITC eligible · GSTIN matched",
      impact: [
        { ledger: "Purchases — Raw Material", debit: 1050848 },
        { ledger: "Input CGST 9%", debit: 94576 },
        { ledger: "Input SGST 9%", debit: 94576 },
        { ledger: "Patel Traders Pvt Ltd (Creditors)", credit: 1240000 },
      ],
    },
    {
      id: "V-PROP-002",
      title: "Receipt voucher · Nykaa E-Retail",
      why: "INV-1204 settlement · UTR matched on the HDFC feed",
      impact: [
        { ledger: "HDFC Bank", debit: 482000 },
        { ledger: "Nykaa E-Retail (Debtors)", credit: 482000 },
      ],
    },
    {
      id: "V-PROP-003",
      title: "Payment voucher · Klaviyo",
      why: "May subscription · auto-debit on card",
      impact: [
        { ledger: "Software Subscription", debit: 84000 },
        { ledger: "HDFC Bank", credit: 84000 },
      ],
    },
    {
      id: "V-PROP-004",
      title: "Journal voucher · Bank Charges",
      why: "HDFC service charge for May · GST split into ITC",
      impact: [
        { ledger: "Bank Charges", debit: 620 },
        { ledger: "Input CGST + SGST", debit: 112 },
        { ledger: "HDFC Bank", credit: 732 },
      ],
    },
  ];
  const canPostAll = vouchers.every(canPostVoucher);
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Proposed Vouchers · 4 ready to post"
        subtitle="Review-only · nothing posts to Tally without your one-click confirm. Each entry shows the balanced Dr/Cr and why Riko coded it."
      />
      <div className="flex flex-col gap-2">
        {vouchers.map((v, i) => (
          <ReasoningEntryCard
            key={v.id}
            title={v.title}
            why={v.why}
            impact={v.impact}
            voucherNo={v.id}
            canPost={canPostVoucher(v)}
            onPost={() => {
              const a = stageEntry(v);
              paneToast(
                `Posted ${v.id} to Entries · awaiting ${approverLabel(a)} review`,
              );
            }}
            defaultOpen={i === 0}
          />
        ))}
      </div>
      <div
        className="mt-3 rounded-md p-3 flex items-center justify-between gap-2"
        style={{
          background: "color-mix(in srgb, var(--green) 6%, transparent)",
          border: "1px solid color-mix(in srgb, var(--green) 26%, transparent)",
        }}
      >
        <span className="text-[12px]" style={{ color: "var(--text-2)" }}>
          {canPostAll
            ? "All 4 vouchers are within your posting rights. Staging posts a labelled preview to Tally."
            : "Some vouchers are above your posting limit — Riko has staged them for your accounts-head/admin to post."}
        </span>
        <button
          disabled={!canPostAll}
          onClick={() => {
            if (!canPostAll) return;
            vouchers.forEach(stageEntry);
            paneToast(
              `Staged ${vouchers.length} vouchers in Entries · routed to the right approver for review`,
            );
          }}
          className="text-[12px] font-semibold px-3 py-1.5 rounded cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          style={{ background: "var(--green)", color: "white" }}
          title={canPostAll ? "Stage all 4 for Tally" : "Needs a higher approval level"}
        >
          {canPostAll ? "Post all 4 → Tally" : "Needs approval"}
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
      <p className="text-[12px] mt-2 italic" style={{ color: "var(--text-4)" }}>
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
      <p className="text-[12px] mt-3 italic" style={{ color: "var(--text-4)" }}>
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
      <p className="text-[12px] mt-2 italic" style={{ color: "var(--text-4)" }}>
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
      <p className="text-[12px] mt-3 italic" style={{ color: "var(--text-4)" }}>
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
      <p className="text-[12px] mt-3 italic" style={{ color: "var(--text-4)" }}>
        Owner suggestions are derived from your team's existing party-relationship map in Tally. Override on any row.
      </p>
    </div>
  );
}

/* ═════════════════════════════════════════════════════════════
   Addendum E sheet renderers
   GST · TDS · Bank Recon · Day Book · Reports
   ═════════════════════════════════════════════════════════════ */

/* ─── GSTR-3B Summary Prep ─── */
function GstOutputTaxSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Output Tax · May 2026"
        subtitle="By rate slab · CGST + SGST + IGST breakdown"
      />
      <DataTable
        headers={["Rate slab", "Taxable value", "CGST", "SGST", "IGST", "Total tax"]}
        rightAlign={[1, 2, 3, 4, 5]}
        rows={[
          ["18% (regular)", "₹62,40,000", "₹5,61,600", "₹5,61,600", "₹0", "₹11,23,200"],
          ["18% (interstate)", "₹18,20,000", "₹0", "₹0", "₹3,27,600", "₹3,27,600"],
          ["12% (essentials)", "₹4,80,000", "₹28,800", "₹28,800", "₹0", "₹57,600"],
          ["5% (FMCG)", "₹2,40,000", "₹6,000", "₹6,000", "₹0", "₹12,000"],
          ["0% (exports)", "₹64,00,000", "₹0", "₹0", "₹0", "₹0"],
        ]}
      />
      <TotalRow label="Total output tax" value="₹2,18,400" />
    </div>
  );
}

function GstItcClaimedSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="ITC Claimed · May 2026"
        subtitle="Matched against GSTR-2B · partial matches flagged"
      />
      <DataTable
        headers={["Source", "Invoices", "CGST", "SGST", "IGST", "Total ITC"]}
        rightAlign={[1, 2, 3, 4, 5]}
        rows={[
          ["B2B regular (matched)", "187", "₹2,98,400", "₹2,98,400", "₹0", "₹5,96,800"],
          ["Imports (paid IGST)", "8", "₹0", "₹0", "₹62,400", "₹62,400"],
          ["Reverse charge (eligible)", "4", "₹10,000", "₹10,000", "₹0", "₹20,000"],
          [
            { value: "B2B partial-match (held)", tone: "warn" },
            { value: "3", tone: "warn" },
            { value: "₹8,400", tone: "warn" },
            { value: "₹8,400", tone: "warn" },
            { value: "₹0", tone: "warn" },
            { value: "₹16,800", tone: "warn" },
          ],
        ]}
      />
      <TotalRow label="Total ITC claimed" value="₹6,79,200" tone="good" />
      <p className="text-[12px] mt-3 italic" style={{ color: "var(--text-4)" }}>
        Partial matches (Sandalwood Suppliers 3 invoices) held back pending vendor confirmation.
      </p>
    </div>
  );
}

function GstNetPayableSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Net Payable · May 2026"
        subtitle="Output tax − ITC claimed = net position"
      />
      <DataTable
        headers={["Line", "Amount"]}
        rightAlign={[1]}
        rows={[
          ["Output tax (Output > ITC = pay)", "₹2,18,400"],
          ["ITC claimed", "− ₹6,79,200"],
          [{ value: "Net refund eligible", tone: "good" }, { value: "₹4,60,800", tone: "good" }],
        ]}
      />
      <TotalRow label="Net position" value="₹4,60,800 refund" tone="good" />
      <p className="text-[12px] mt-3 italic" style={{ color: "var(--text-4)" }}>
        Refund window: file Form RFD-01 within 2 years of period end. File 3B first, refund claim after.
      </p>
    </div>
  );
}

function GstRecon2bvs3bSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="2B vs 3B Reconciliation"
        subtitle="Tying our ITC claim back to portal's 2B match results"
      />
      <StatCardRow
        className="mb-4"
        cards={[
          { label: "Claimable ITC", value: "₹6.79L", sub: "matched + RCM", accent: "var(--green)" },
          { label: "Fully matched", value: "₹5.97L", sub: "187 inv · 88%", accent: "var(--green)" },
          { label: "Held", value: "₹16,800", sub: "3 inv · GSTIN typo", accent: "var(--orange)" },
          { label: "Excluded", value: "₹4,200", sub: "2 inv · supplier unfiled", accent: "var(--red)" },
        ]}
      />
      <DataTable
        headers={["Match status", "Invoices", "ITC value", "% of claim"]}
        rightAlign={[1, 2, 3]}
        rows={[
          [{ value: "Fully matched", tone: "good" }, "187", "₹5,96,800", "88%"],
          ["Imports + reverse-charge", "12", "₹82,400", "12%"],
          [{ value: "Partial-match (held)", tone: "warn" }, "3", "₹16,800", "Held"],
          [{ value: "Unmatched (excluded)", tone: "bad" }, "2", "₹4,200", "0%"],
        ]}
      />
      <p className="text-[12px] mt-3" style={{ color: "var(--text-3)" }}>
        <strong>Partial matches:</strong> Sandalwood Suppliers GSTIN on portal appears slightly different (typo in supplier's portal entry). Following up before file.
      </p>
      <p className="text-[12px] mt-2" style={{ color: "var(--text-3)" }}>
        <strong>Unmatched:</strong> 2 invoices ≤₹500 from cash-and-carry vendors who haven't uploaded GSTR-1. Excluded from claim per safety policy.
      </p>
    </div>
  );
}

/* ─── GSTR-1 Outward Supplies Prep ─── */
function Gstr1B2bSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="B2B · 142 invoices"
        subtitle="Sales to registered businesses · CGST + SGST or IGST"
      />
      <DataTable
        headers={["Customer", "GSTIN", "Invoices", "Taxable value", "Total tax"]}
        rightAlign={[2, 3, 4]}
        rows={[
          ["Nykaa E-Retail", "27ABCNK1234N1Z5", "38", "₹52,40,000", "₹9,43,200"],
          ["Smytten Pvt Ltd", "27ABSMY5678S1Z2", "24", "₹38,60,000", "₹6,94,800"],
          ["Reliance Retail", "27AABCR8910R1Z9", "18", "₹28,40,000", "₹5,11,200"],
          ["Maharashtra-Pune-Premium", "27ABCMH3456P1Z4", "12", "₹18,20,000", "₹3,27,600"],
          ["Amazon India Pvt Ltd", "29AABCA8765A1Z8", "8", "₹14,80,000", "₹2,66,400"],
          ["+ 137 more customers", "—", "42", "₹26,00,000", "₹4,68,000"],
        ]}
      />
      <TotalRow label="Total B2B" value="₹1,78,40,000 · ₹32,11,200 tax" />
    </div>
  );
}

function Gstr1B2cSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="B2C · 38 invoices"
        subtitle="Sales to unregistered persons · CGST + SGST or IGST"
      />
      <DataTable
        headers={["State", "Place of supply", "Invoices", "Taxable value", "Total tax"]}
        rightAlign={[2, 3, 4]}
        rows={[
          ["Maharashtra (intra)", "Mumbai · Pune · Nagpur", "24", "₹58,40,000", "₹10,51,200"],
          ["Delhi (inter)", "Delhi NCR", "8", "₹14,20,000", "₹2,55,600"],
          ["Karnataka (inter)", "Bengaluru", "4", "₹6,80,000", "₹1,22,400"],
          ["Tamil Nadu (inter)", "Chennai", "2", "₹4,60,000", "₹82,800"],
        ]}
      />
      <TotalRow label="Total B2C" value="₹84,00,000 · ₹15,12,000 tax" />
    </div>
  );
}

function Gstr1CdnrSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="CDNR · Credit + Debit Notes"
        subtitle="Adjustments to prior invoices · 0 this period"
      />
      <DataTable
        headers={["Note type", "Reference invoice", "Reason", "Amount"]}
        rightAlign={[3]}
        rows={[
          ["—", "No credit / debit notes posted this period", "—", "—"],
        ]}
      />
    </div>
  );
}

function Gstr1HsnSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="HSN Summary · By code"
        subtitle="Required for filers above ₹1.5Cr aggregate turnover"
      />
      <DataTable
        headers={["HSN", "Description", "UQC", "Quantity", "Value", "Tax"]}
        rightAlign={[3, 4, 5]}
        rows={[
          ["340119", "Skin soap / body wash", "PCS", "12,400", "₹62,40,000", "₹11,23,200"],
          ["330499", "Beauty preparations · attars", "PCS", "3,200", "₹18,20,000", "₹3,27,600"],
          ["330741", "Pre-shave preparations", "PCS", "4,800", "₹4,80,000", "₹57,600"],
          ["330510", "Hair care · shampoos", "BTL", "1,600", "₹2,40,000", "₹12,000"],
          ["—", "Export to UAE + Singapore", "PCS", "8,400", "₹64,00,000", "₹0"],
        ]}
      />
      <TotalRow label="Total HSN value" value="₹1,51,80,000" />
    </div>
  );
}

function Gstr1ExportsSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Exports · 12 invoices · ₹64L"
        subtitle="0% rated · LUT bond on file · refund eligible on inputs"
      />
      <DataTable
        headers={["Destination", "Invoices", "Value", "LUT ref", "Status"]}
        rightAlign={[1, 2]}
        rows={[
          ["UAE (Dubai)", "8", "₹48,40,000", "LUT-2026-001", "Cleared"],
          ["Singapore", "3", "₹12,80,000", "LUT-2026-001", "Cleared"],
          ["Saudi Arabia", "1", "₹2,80,000", "LUT-2026-001", "In transit"],
        ]}
      />
      <TotalRow label="Total exports" value="₹64,00,000 · 0% tax" />
    </div>
  );
}

/* ── LIVE GSTR-1 Outward workbook ────────────────────────────────
   When the job carries live data (get_gstr1_outward_detail, registered
   per job id), these tabs render the REAL B2B / B2C / CDNR / HSN /
   Exports schedules for the picked month instead of the mock above. */
const GSTR1_LIVE_TABS: ProcedureXlsxTab[] = [
  { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
  { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
  { name: "B2B", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
  { name: "B2C", color_group: "green", order: 4, sheet_purpose: "supporting" },
  { name: "CDNR", color_group: "amber", order: 5, sheet_purpose: "supporting" },
  { name: "HSN", color_group: "green", order: 6, sheet_purpose: "supporting" },
  { name: "EXPORTS", color_group: "purple", order: 7, sheet_purpose: "supporting" },
  { name: "ASSUMPTIONS", color_group: "amber", order: 8, sheet_purpose: "review_only" },
];

function Gstr1LiveSheet({
  tabName,
  live,
  onJumpTab,
}: {
  tabName: string;
  live: LiveGstr1;
  onJumpTab: (name: string) => void;
}) {
  const key = tabKey(tabName);
  const F = (v: number) => formatINR(v);
  const s = live.summary;

  if (!live.hasData && key !== "ASSUMPTIONS") {
    return (
      <div className="max-w-3xl">
        <SheetHeader
          title={`No outward supplies · ${live.periodLabel}`}
          subtitle={`${live.companyName} has no sales, credit notes or exports on the books for this month.`}
        />
        <p className="text-[12px] leading-relaxed" style={{ color: "var(--text-3)" }}>
          Nothing is shown that isn&apos;t on the books — no sample data fills an empty month.
          Re-run the skill and pick a month with sales from the dropdown.
        </p>
      </div>
    );
  }

  switch (key) {
    case "INDEX":
      return (
        <div className="max-w-3xl">
          <SheetHeader
            title={`GSTR-1 · ${live.periodLabel}`}
            subtitle={`${live.companyName} · outward supplies · read live at ${live.generatedAt}`}
          />
          <DataTable
            headers={["Sheet", "What's on it"]}
            rows={[
              [{ value: "SUMMARY", tone: "good" }, "Outward tax position for the month"],
              [{ value: "B2B", tone: "good" }, `${s.b2b_invoices} invoices to registered customers`],
              [{ value: "B2C", tone: "good" }, `${s.b2c_invoices} invoices to consumers, by state`],
              [{ value: "CDNR", tone: "good" }, `${s.cdnr_count} credit note${s.cdnr_count === 1 ? "" : "s"}`],
              [{ value: "HSN", tone: "good" }, `${live.hsn.length} HSN code${live.hsn.length === 1 ? "" : "s"} (goods lines)`],
              [{ value: "EXPORTS", tone: "good" }, s.export_invoices ? `${s.export_invoices} export invoices` : "None this month"],
              [{ value: "ASSUMPTIONS", tone: "good" }, "What Riko assumed"],
            ]}
          />
        </div>
      );
    case "SUMMARY":
      return (
        <div className="max-w-3xl">
          <SheetHeader
            title={`Outward summary · ${live.periodLabel}`}
            subtitle="Everything you file in GSTR-1, tied to your sales register"
          />
          <DataTable
            headers={["Schedule", "Invoices", "Taxable value", "Tax"]}
            rightAlign={[1, 2, 3]}
            rows={[
              ["B2B (registered)", String(s.b2b_invoices), F(s.b2b_taxable), F(s.b2b_tax)],
              ["B2C (consumers)", String(s.b2c_invoices), F(s.b2c_taxable), F(s.b2c_tax)],
              ...(s.export_invoices
                ? [["Exports (zero-rated)", String(s.export_invoices), F(s.export_taxable), "₹0"]]
                : []),
              [{ value: "Credit notes (CDNR)", tone: "warn" as const }, String(s.cdnr_count), "—", `(${F(s.cdnr_value)})`],
            ]}
          />
          <TotalRow label={`Total outward · ${live.periodLabel}`} value={`${F(s.sales_taxable)} taxable · ${F(s.sales_tax)} GST`} />
          {s.dn_count > 0 && (
            <p className="text-[12px] mt-3" style={{ color: "var(--text-3)" }}>
              <strong>Excluded:</strong> {s.dn_count} Debit-Note voucher{s.dn_count === 1 ? "" : "s"} ({F(s.dn_value)}) are
              Tally purchase returns (inward) — not part of GSTR-1 outward.{" "}
              <button onClick={() => onJumpTab("ASSUMPTIONS")} className="underline cursor-pointer" style={{ color: "var(--text-2)" }}>
                Why
              </button>
            </p>
          )}
        </div>
      );
    case "B2B":
      return (
        <div className="max-w-3xl">
          <SheetHeader title={`B2B · ${s.b2b_invoices} invoices`} subtitle="Sales to registered businesses · recipient GSTIN on file" />
          <DataTable
            headers={["Customer", "GSTIN", "Invoices", "Taxable value", "Total tax"]}
            rightAlign={[2, 3, 4]}
            rows={live.b2b.map((r) => [r.party_name, r.gstin, String(r.invoices), F(r.taxable), F(r.tax)])}
          />
          <TotalRow label="Total B2B" value={`${F(s.b2b_taxable)} · ${F(s.b2b_tax)} tax`} />
        </div>
      );
    case "B2C":
      return (
        <div className="max-w-3xl">
          <SheetHeader title={`B2C · ${s.b2c_invoices} invoices`} subtitle="Sales to consumers (no GSTIN) · by place of supply" />
          <DataTable
            headers={["State (place of supply)", "Invoices", "Taxable value", "Total tax"]}
            rightAlign={[1, 2, 3]}
            rows={live.b2c.map((r) => [r.state, String(r.invoices), F(r.taxable), F(r.tax)])}
          />
          <TotalRow label="Total B2C" value={`${F(s.b2c_taxable)} · ${F(s.b2c_tax)} tax`} />
        </div>
      );
    case "CDNR":
      return (
        <div className="max-w-3xl">
          <SheetHeader
            title={`CDNR · ${s.cdnr_count} credit note${s.cdnr_count === 1 ? "" : "s"}`}
            subtitle="Sales-side credit notes (adjustments to outward supplies)"
          />
          {live.cdnr.length ? (
            <DataTable
              headers={["Party", "GSTIN", "Notes", "Value", "Tax"]}
              rightAlign={[2, 3, 4]}
              rows={live.cdnr.map((r) => [r.party_name, r.gstin ?? "—", String(r.notes), F(r.value), F(r.tax)])}
            />
          ) : (
            <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
              No credit notes posted against sales this period.
            </p>
          )}
        </div>
      );
    case "HSN":
      return (
        <div className="max-w-3xl">
          <SheetHeader title="HSN summary · by code" subtitle="From invoice goods lines · service / non-inventory sales carry no HSN" />
          <DataTable
            headers={["HSN", "Quantity", "Taxable value", "Tax"]}
            rightAlign={[1, 2, 3]}
            rows={live.hsn.map((r) => [r.hsn, r.qty.toLocaleString("en-IN"), F(r.taxable), F(r.tax)])}
          />
          <TotalRow label="HSN taxable (goods lines)" value={`${F(s.hsn_taxable)} · ${F(s.hsn_tax)} tax`} />
        </div>
      );
    case "EXPORTS":
      return (
        <div className="max-w-3xl">
          <SheetHeader
            title={`Exports · ${s.export_invoices} invoice${s.export_invoices === 1 ? "" : "s"}`}
            subtitle="Zero-rated outward supplies to a non-India buyer"
          />
          {live.exports.length ? (
            <DataTable
              headers={["Party", "Country", "Invoices", "Taxable value", "Tax"]}
              rightAlign={[2, 3, 4]}
              rows={live.exports.map((r) => [r.party_name, r.country, String(r.invoices), F(r.taxable), F(r.tax)])}
            />
          ) : (
            <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
              No export invoices this period — all outward supplies are domestic.
            </p>
          )}
        </div>
      );
    case "ASSUMPTIONS":
      return (
        <div className="max-w-3xl">
          <SheetHeader title="Here's what I assumed" subtitle="Stated before the numbers — review before you file" />
          <ul className="flex flex-col gap-2">
            {liveGstr1Assumptions(live).map((a, i) => (
              <li key={i} className="text-[12px] leading-relaxed flex items-start gap-2" style={{ color: "var(--text-2)" }}>
                <span style={{ color: "var(--orange)" }}>•</span>
                <span>{a}</span>
              </li>
            ))}
          </ul>
        </div>
      );
    default:
      return (
        <div className="max-w-3xl">
          <SheetHeader title={tabName} subtitle={`GSTR-1 · ${live.periodLabel}`} />
        </div>
      );
  }
}

/* ── LIVE GSTR-2B (books / ITC side) ─────────────────────────────
   The purchase-register ITC position from get_gstr2b_books_detail.
   The portal-2B match is NOT computed (Riko has no GSTN feed) — the
   "2B RECON" tab says so honestly instead of fabricating a match. */
const GSTR2B_LIVE_TABS: ProcedureXlsxTab[] = [
  { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
  { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
  { name: "ITC BY VENDOR", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
  { name: "HSN", color_group: "green", order: 4, sheet_purpose: "supporting" },
  { name: "NO GSTIN", color_group: "amber", order: 5, sheet_purpose: "review_only" },
  { name: "2B RECON", color_group: "purple", order: 6, sheet_purpose: "review_only" },
  { name: "ASSUMPTIONS", color_group: "amber", order: 7, sheet_purpose: "review_only" },
];

function Gstr2bLiveSheet({
  tabName,
  live,
  onJumpTab,
}: {
  tabName: string;
  live: LiveGstr2b;
  onJumpTab: (name: string) => void;
}) {
  const key = tabKey(tabName);
  const F = (v: number) => formatINR(v);
  const s = live.summary;

  if (!live.hasData && key !== "ASSUMPTIONS" && key !== "2B RECON") {
    return (
      <div className="max-w-3xl">
        <SheetHeader
          title={`No purchases · ${live.periodLabel}`}
          subtitle={`${live.companyName} has no purchase vouchers on the books for this month.`}
        />
        <p className="text-[12px] leading-relaxed" style={{ color: "var(--text-3)" }}>
          Nothing is shown that isn&apos;t on the books — no sample data fills an empty month.
          Re-run and pick a month with activity from the dropdown.
        </p>
      </div>
    );
  }

  switch (key) {
    case "INDEX":
      return (
        <div className="max-w-3xl">
          <SheetHeader
            title={`GSTR-2B (books) · ${live.periodLabel}`}
            subtitle={`${live.companyName} · inward / ITC · read live at ${live.generatedAt}`}
          />
          <DataTable
            headers={["Sheet", "What's on it"]}
            rows={[
              [{ value: "SUMMARY", tone: "good" }, "Your ITC position per the purchase register"],
              [{ value: "ITC BY VENDOR", tone: "good" }, `${s.gstin_vouchers} invoices from ${live.b2b.length} registered vendors`],
              [{ value: "HSN", tone: "good" }, `${live.hsn.length} HSN code${live.hsn.length === 1 ? "" : "s"} (inward goods)`],
              [{ value: "NO GSTIN", tone: "good" }, `${s.no_gstin_vouchers} purchase${s.no_gstin_vouchers === 1 ? "" : "s"} without a GSTIN (no ITC)`],
              [{ value: "2B RECON", tone: "good" }, "Match vs the GST portal's 2B — needs your GSTN feed"],
              [{ value: "ASSUMPTIONS", tone: "good" }, "What Riko assumed"],
            ]}
          />
        </div>
      );
    case "SUMMARY":
      return (
        <div className="max-w-3xl">
          <SheetHeader title={`ITC summary · ${live.periodLabel}`} subtitle="Input tax credit per your purchase register (the books side of 2B)" />
          <DataTable
            headers={["Source", "Invoices", "Taxable", "ITC"]}
            rightAlign={[1, 2, 3]}
            rows={[
              ["Registered (GSTIN)", String(s.gstin_vouchers), F(s.registered_taxable), F(s.registered_itc)],
              [{ value: "No GSTIN (no ITC)", tone: "warn" as const }, String(s.no_gstin_vouchers), F(s.unregistered_value), "—"],
            ]}
          />
          <TotalRow
            label={`ITC claimable · ${live.periodLabel}`}
            value={`${F(s.registered_itc)} (CGST ${F(s.cgst_itc)} · SGST ${F(s.sgst_itc)} · IGST ${F(s.igst_itc)})`}
          />
          <p className="text-[12px] mt-3" style={{ color: "var(--text-3)" }}>
            Total input tax recorded is {F(s.total_itc)}; {F(s.total_itc - s.registered_itc)} of it sits on purchases without a vendor GSTIN, so it isn&apos;t claimable. The match against the portal&apos;s 2B isn&apos;t run —{" "}
            <button onClick={() => onJumpTab("2B RECON")} className="underline cursor-pointer" style={{ color: "var(--text-2)" }}>why</button>.
          </p>
        </div>
      );
    case "ITC BY VENDOR":
      return (
        <div className="max-w-3xl">
          <SheetHeader title={`ITC by vendor · ${s.gstin_vouchers} invoices`} subtitle="Registered suppliers (GSTIN on file) — what you'd match against the portal 2B" />
          <DataTable
            headers={["Vendor", "GSTIN", "Invoices", "Taxable", "ITC"]}
            rightAlign={[2, 3, 4]}
            rows={live.b2b.map((r) => [r.vendor_name, r.gstin, String(r.invoices), F(r.taxable), F(r.itc)])}
          />
          <TotalRow label="Total claimable ITC" value={F(s.registered_itc)} />
        </div>
      );
    case "HSN":
      return (
        <div className="max-w-3xl">
          <SheetHeader title="HSN summary · inward goods" subtitle="From purchase goods lines · service / non-inventory purchases carry no HSN" />
          <DataTable
            headers={["HSN", "Quantity", "Taxable", "Tax"]}
            rightAlign={[1, 2, 3]}
            rows={live.hsn.map((r) => [r.hsn, r.qty.toLocaleString("en-IN"), F(r.taxable), F(r.tax)])}
          />
          <TotalRow label="HSN taxable (goods lines)" value={`${F(s.hsn_taxable)} · ${F(s.hsn_tax)} tax`} />
        </div>
      );
    case "NO GSTIN":
      return (
        <div className="max-w-3xl">
          <SheetHeader title={`No GSTIN · ${s.no_gstin_vouchers} purchases`} subtitle="Vendors without a GSTIN on record — no ITC claimable on these" />
          {live.nogstin.length ? (
            <DataTable
              headers={["Vendor", "Invoices", "Value"]}
              rightAlign={[1, 2]}
              rows={live.nogstin.map((r) => [r.vendor_name, String(r.invoices), F(r.value)])}
            />
          ) : (
            <p className="text-[12px]" style={{ color: "var(--text-3)" }}>Every purchase this period carries a vendor GSTIN.</p>
          )}
        </div>
      );
    case "2B RECON":
      return (
        <div className="max-w-3xl">
          <SheetHeader title="Portal 2B reconciliation" subtitle="Your books vs the GST portal's GSTR-2B — needs your portal feed" />
          <div
            className="rounded-md p-4 flex flex-col gap-2 text-[12px] leading-relaxed"
            style={{
              background: "color-mix(in srgb, var(--orange) 7%, transparent)",
              border: "1px solid color-mix(in srgb, var(--orange) 28%, transparent)",
              color: "var(--text-2)",
            }}
          >
            <p>
              Riko has your <strong>books side</strong> in full — ITC {F(s.registered_itc)} across {s.gstin_vouchers} invoices from {live.b2b.length} registered vendors.
            </p>
            <p>
              A real GSTR-2B reconciliation matches that against the GST portal&apos;s auto-drafted 2B — your suppliers&apos; filed GSTR-1s — which isn&apos;t part of your Tally data. Riko won&apos;t fabricate that match.
            </p>
            <p style={{ color: "var(--text-3)" }}>
              Next step to make this a full recon: upload your GSTR-2B JSON (the portal download). Riko then reports matched · missing-in-2B (supplier hasn&apos;t filed) · missing-in-books · tax mismatch.
            </p>
          </div>
        </div>
      );
    case "ASSUMPTIONS":
      return (
        <div className="max-w-3xl">
          <SheetHeader title="Here's what I assumed" subtitle="Stated before the numbers — review before claiming ITC" />
          <ul className="flex flex-col gap-2">
            {liveGstr2bAssumptions(live).map((a, i) => (
              <li key={i} className="text-[12px] leading-relaxed flex items-start gap-2" style={{ color: "var(--text-2)" }}>
                <span style={{ color: "var(--orange)" }}>•</span>
                <span>{a}</span>
              </li>
            ))}
          </ul>
        </div>
      );
    default:
      return (
        <div className="max-w-3xl">
          <SheetHeader title={tabName} subtitle={`GSTR-2B · ${live.periodLabel}`} />
        </div>
      );
  }
}

/* ─── Vendor GSTIN Validation ─── */
function VendorGstinValidSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Valid · 47 vendors"
        subtitle="GSTIN matches portal master · active status · no flags"
      />
      <DataTable
        headers={["Vendor", "GSTIN", "Portal status", "Last invoice"]}
        rows={[
          ["Pinehill Construction", "27AABCP1234C1Z5", { value: "Active", tone: "good" }, "12 May 2026"],
          ["BoxFit Logistics", "27AABCB5678B1Z2", { value: "Active", tone: "good" }, "18 May 2026"],
          ["Razorpay Software", "27AABCR8901R1Z9", { value: "Active", tone: "good" }, "20 May 2026"],
          ["+ 44 more vendors", "—", { value: "Active", tone: "good" }, "Various"],
        ]}
      />
    </div>
  );
}

function VendorGstinInvalidSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Invalid · 5 vendors flagged"
        subtitle="Format issues, portal status mismatches, or wrong legal name"
      />
      <DataTable
        headers={["Vendor", "GSTIN in Tally", "Issue", "Severity"]}
        rows={[
          ["Sandalwood Suppliers", "27AB CDE 1234 F1Z 5", { value: "Format invalid (spaces)", tone: "warn" }, { value: "Medium", tone: "warn" }],
          ["Maharashtra Distributors", "27ABCDE9999A1Z3", { value: "Portal status: Cancelled", tone: "bad" }, { value: "High", tone: "bad" }],
          ["Punjab Trading Co", "03ABCDE1234F1Z5", { value: "Legal name mismatch", tone: "bad" }, { value: "High", tone: "bad" }],
          ["Kerala Spice Mart", "32ABCDE5678F1Z9", { value: "Format invalid (12 chars)", tone: "warn" }, { value: "Medium", tone: "warn" }],
          ["Local Print Shop", "—", { value: "No GSTIN on file", tone: "warn" }, { value: "Low (sub-₹50K)", tone: "warn" }],
        ]}
      />
    </div>
  );
}

function VendorGstinCorrectionsSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Suggested Corrections"
        subtitle="Action items to clear before next filing"
      />
      <DataTable
        headers={["Vendor", "Suggested action", "Owner", "Impact if not corrected"]}
        rows={[
          ["Sandalwood Suppliers", "Strip spaces, save · re-validate", "Accounts", "ITC denied on ₹16.8K"],
          ["Maharashtra Distributors", "Stop accepting invoices · ask for active GSTIN", "Procurement", "ITC denied + filing rejection"],
          ["Punjab Trading Co", "Confirm legal name vs portal · update one of the two", "Accounts", "ITC denied on ₹8.4K"],
          ["Kerala Spice Mart", "Re-request GSTIN from vendor", "Accounts", "ITC denied on ₹4.2K"],
          ["Local Print Shop", "Treat as unregistered (no ITC) · OK if under threshold", "Accounts", "None (already unclaimed)"],
        ]}
      />
    </div>
  );
}

/* ─── Quick TDS Return ─── */
function TdsSectionsSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Sections · Q4 FY 2025-26"
        subtitle="Section-wise summary across 18 deductees"
      />
      <DataTable
        headers={["Section", "Description", "Deductees", "Gross payment", "TDS deducted"]}
        rightAlign={[2, 3, 4]}
        rows={[
          ["192", "Salaries", "8", "₹14,08,000", "₹1,40,800"],
          ["194Q", "Purchase of goods (>₹50L)", "1", "₹52,40,000", "₹52,400"],
          ["194J", "Professional fees", "5", "₹2,82,000", "₹28,200"],
          ["194C", "Contractor / works contract", "3", "₹80,000", "₹8,000"],
          ["194I", "Rent (>₹2.4L p.a.)", "1", "₹2,00,000", "₹4,000"],
        ]}
      />
      <TotalRow label="Total TDS" value="₹2,32,400" />
    </div>
  );
}

function TdsDeducteesSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Deductees · 18 entries"
        subtitle="With PAN validation status"
      />
      <DataTable
        headers={["Deductee", "PAN", "Section", "TDS deducted", "Status"]}
        rightAlign={[3]}
        rows={[
          ["Yogesh Patel (CEO)", "ABCPP1234D", "192", "₹38,400", { value: "Valid", tone: "good" }],
          ["Bhaskara Seth (co-founder)", "BCDPP5678E", "192", "₹34,200", { value: "Valid", tone: "good" }],
          ["Harsh Khanna (co-founder)", "CDEPP9012F", "192", "₹34,200", { value: "Valid", tone: "good" }],
          ["Reliance Retail Ltd", "AABCR8910R", "194Q", "₹52,400", { value: "Valid", tone: "good" }],
          ["Rajesh Kumar (consultant)", "DEFPK3456G", "194J", "₹14,000", { value: "Format flag (O vs 0?)", tone: "warn" }],
          ["Priya Sharma (designer)", "—", "194J (sub-50K)", "₹4,200", { value: "Missing PAN", tone: "warn" }],
          ["+ 12 more deductees", "Various", "Mixed", "₹54,900", "Various"],
        ]}
      />
    </div>
  );
}

function TdsChallanSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Challan-wise · Deposit schedule"
        subtitle="By due date · already deposited vs pending"
      />
      <DataTable
        headers={["Challan", "Sections", "Amount", "Due date", "Status"]}
        rightAlign={[2]}
        rows={[
          ["CIN-2026-04-001", "192", "₹38,400", "07 May 2026", { value: "Deposited", tone: "good" }],
          ["CIN-2026-04-002", "194Q", "₹52,400", "07 May 2026", { value: "Deposited", tone: "good" }],
          ["CIN-2026-04-003", "194J + 194C + 194I", "₹40,200", "07 May 2026", { value: "Deposited", tone: "good" }],
          ["CIN-2026-05-001", "192", "₹68,400", "07 Jun 2026", { value: "Pending", tone: "warn" }],
          ["CIN-2026-05-002", "194J", "₹14,000", "07 Jun 2026", { value: "Pending", tone: "warn" }],
        ]}
      />
      <TotalRow label="Total Q4 challans" value="₹2,32,400 · 3 deposited / 2 pending" />
    </div>
  );
}

function TdsValidationsSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Validations · 3 flags"
        subtitle="Issues to resolve before filing"
      />
      <DataTable
        headers={["Flag", "Deductee", "Issue", "Resolution"]}
        rows={[
          [{ value: "PAN", tone: "warn" }, "Rajesh Kumar", "Has 'O' character — likely should be '0' (zero)", "Confirm with deductee"],
          [{ value: "PAN", tone: "warn" }, "Priya Sharma", "No PAN on file (sub-₹50K · 27Q exempt)", "OK as-is"],
          [{ value: "Section", tone: "warn" }, "Reliance Retail", "194Q threshold first-time crossed this FY · verify 0.1% rate applied", "Cross-check"],
        ]}
      />
    </div>
  );
}

/* ─── Batch Form 16A ─── */
function Form16aCertificatesSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Certificates · Q4 FY 2025-26"
        subtitle="Per-deductee Form 16A · ready for batch dispatch"
      />
      <DataTable
        headers={["Deductee", "PAN", "Sections", "TDS total", "Cert status"]}
        rightAlign={[3]}
        rows={[
          ["Reliance Retail Ltd", "AABCR8910R", "194Q", "₹52,400", { value: "Generated", tone: "good" }],
          ["Yogesh Patel", "ABCPP1234D", "192", "₹38,400", { value: "Generated", tone: "good" }],
          ["Bhaskara Seth", "BCDPP5678E", "192", "₹34,200", { value: "Generated", tone: "good" }],
          ["Harsh Khanna", "CDEPP9012F", "192", "₹34,200", { value: "Generated", tone: "good" }],
          ["+ 14 more deductees", "Various", "Mixed", "₹73,200", { value: "Generated", tone: "good" }],
        ]}
      />
      <p className="text-[12px] mt-3 italic" style={{ color: "var(--text-4)" }}>
        Batch ZIP includes 18 individual PDFs. Recommended dispatch: email to deductees with delivery confirmation.
      </p>
    </div>
  );
}

/* ─── Quick Post Bank Adjustments ─── */
function BankAdjustmentsSkippedSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Skipped · 15 entries"
        subtitle="Need your review before posting"
      />
      <DataTable
        headers={["Date", "Description", "Amount", "Reason skipped"]}
        rightAlign={[2]}
        rows={[
          ["22 May", "Unknown remitter via UPI", "₹12,40,000", { value: "High-value · no invoice match", tone: "bad" }],
          ["23 May", "PAYTM POS settlement", "₹2,10,000", { value: "Amount outlier vs party history", tone: "warn" }],
          ["20 May", "HDFC monthly charges", "₹462", { value: "Auto-charge rule OFF · enable globally?", tone: "warn" }],
          ["18 May", "HDFC RTGS charges", "₹240", { value: "Auto-charge rule OFF · enable globally?", tone: "warn" }],
          ["+ 11 more", "Various", "₹3,16,000", { value: "Partial match (score 5-7/10)", tone: "warn" }],
        ]}
      />
    </div>
  );
}

/* ─── Multi-Bank Treasury Snapshot ─── */
function TreasuryPerBankSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Per Bank · As of 26 May 2026"
        subtitle="Live balances across all 4 banks"
      />
      <DataTable
        headers={["Bank", "Account", "Balance", "% of total", "Last sync"]}
        rightAlign={[2, 3]}
        rows={[
          ["HDFC", "Current 4521", "₹8,42,000", "59%", "1d ago"],
          ["ICICI", "Current 8912", "₹3,80,000", "27%", "1d ago"],
          ["Axis", "Current 1245", "₹1,42,000", "10%", "1d ago"],
          ["Kotak", "Current 6783", "₹56,000", "4%", "2d ago"],
        ]}
      />
      <TotalRow label="Total bank balance" value="₹14,20,000" />
    </div>
  );
}

function TreasuryReceiptsTodaySheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Receipts Today · Confirmed"
        subtitle="UTR generated · ledger updated"
      />
      <DataTable
        headers={["Time", "From", "Bank", "Amount", "UTR"]}
        rightAlign={[3]}
        rows={[
          ["09:42 AM", "Nykaa E-Retail", "HDFC 4521", "₹5,24,000", "AXIS24052612345"],
          ["11:18 AM", "Amazon India Pvt Ltd", "HDFC 4521", "₹1,80,000", "AMZN26052678901"],
          ["02:24 PM", "Smytten Pvt Ltd", "ICICI 8912", "₹84,000", "ICIC25052652345"],
        ]}
      />
      <TotalRow label="Today's confirmed receipts" value="₹7,88,000" tone="good" />
    </div>
  );
}

function TreasuryPayablesTodaySheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Payables Today · Scheduled"
        subtitle="Cheques + RTGS / NEFT scheduled for today"
      />
      <DataTable
        headers={["To", "Bank", "Amount", "Type", "Status"]}
        rightAlign={[2]}
        rows={[
          ["Sandalwood Suppliers (MSME)", "HDFC 4521", "₹6,18,000", "RTGS", { value: "Scheduled", tone: "good" }],
          ["Pinehill Construction", "HDFC 4521", "₹3,42,000", "NEFT", { value: "Scheduled", tone: "good" }],
          ["BoxFit Logistics", "ICICI 8912", "₹84,000", "IMPS", { value: "Scheduled", tone: "good" }],
        ]}
      />
      <TotalRow label="Today's scheduled payables" value="₹10,44,000" />
    </div>
  );
}

function TreasuryWeekForecastSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="7-day Forecast · 26 May → 02 Jun"
        subtitle="Receivables aging + payables schedule + recurring patterns"
      />
      <DataTable
        headers={["Day", "Receipts (forecast)", "Payables (scheduled)", "Net flow"]}
        rightAlign={[1, 2, 3]}
        rows={[
          ["26 May (today)", "₹7,88,000", "₹10,44,000", { value: "-₹2,56,000", tone: "warn" }],
          ["27 May", "₹4,80,000", "₹2,40,000", { value: "+₹2,40,000", tone: "good" }],
          ["28 May", "₹2,40,000", "₹6,18,000", { value: "-₹3,78,000", tone: "warn" }],
          ["29 May", "₹3,20,000", "₹84,000", { value: "+₹2,36,000", tone: "good" }],
          ["30 May", "₹4,60,000", "₹0", { value: "+₹4,60,000", tone: "good" }],
          ["31 May (close)", "₹2,40,000", "₹2,32,400 (TDS)", { value: "+₹7,600", tone: "good" }],
          ["02 Jun", "₹3,80,000", "₹4,20,000", { value: "-₹40,000", tone: "warn" }],
        ]}
      />
      <TotalRow label="Net week cash flow" value="+₹2,69,600" tone="good" />
      <p className="text-[12px] mt-3 italic" style={{ color: "var(--text-4)" }}>
        Closing balance projection: ₹16,89,600. Subject to actual receipts landing on forecast days.
      </p>
    </div>
  );
}

/* ─── Voucher Anomaly Scan ─── */
function VoucherDuplicatesSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Duplicates · 1 detected"
        subtitle="Same party + amount within ±10% + same week"
      />
      <DataTable
        headers={["Voucher", "Party", "Amount", "Posted by", "Time"]}
        rightAlign={[2]}
        rows={[
          [
            { value: "RV-2026-05-1842", tone: "bad" },
            "Nykaa E-Retail",
            "₹5,24,000",
            "Sunil",
            "22-May 09:14",
          ],
          [
            { value: "RV-2026-05-1849", tone: "bad" },
            "Nykaa E-Retail",
            "₹5,24,000",
            "Sunil",
            "22-May 09:23",
          ],
        ]}
      />
      <p className="text-[12px] mt-3" style={{ color: "var(--text-3)" }}>
        <strong>Likely cause:</strong> Re-entry slip after a save error. Both posted by Sunil within 9 minutes. Recommend keeping RV-2026-05-1842 (earliest), deleting RV-2026-05-1849.
      </p>
    </div>
  );
}

function VoucherOutliersSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Outliers · 1 detected"
        subtitle="Amount &gt;2σ from this party's 90-day rolling mean"
      />
      <DataTable
        headers={["Voucher", "Party", "Amount", "Party 90d mean", "σ from mean"]}
        rightAlign={[2, 3, 4]}
        rows={[
          [
            { value: "RV-2026-05-1857", tone: "warn" },
            "Paytm Payments Bank",
            { value: "₹2,10,000", tone: "warn" },
            "₹64,000",
            { value: "3.3σ", tone: "warn" },
          ],
        ]}
      />
      <p className="text-[12px] mt-3" style={{ color: "var(--text-3)" }}>
        Paytm typically receipts ₹50-80K. This entry is 3.3σ from normal — worth confirming whether it's a real bulk settlement or an accounting error.
      </p>
    </div>
  );
}

function VoucherGstGapsSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="GST Gaps · 5 vouchers"
        subtitle="Sales to GSTIN-registered parties · CGST/SGST/IGST lines missing"
      />
      <DataTable
        headers={["Voucher", "Party", "Amount", "Missing", "Posted"]}
        rightAlign={[2]}
        rows={[
          [
            { value: "SV-2026-05-2841", tone: "warn" },
            "Smytten Pvt Ltd",
            { value: "₹8,84,000", tone: "warn" },
            "CGST + SGST",
            "22-May",
          ],
          [
            { value: "SV-2026-05-2856", tone: "warn" },
            "Reliance Retail Ltd",
            { value: "₹5,20,000", tone: "warn" },
            "IGST",
            "23-May",
          ],
          [
            { value: "SV-2026-05-2871", tone: "warn" },
            "Maharashtra-Pune-Premium",
            { value: "₹2,40,000", tone: "warn" },
            "CGST + SGST",
            "24-May",
          ],
          [
            { value: "SV-2026-05-2882", tone: "warn" },
            "Foxy.in Pvt Ltd",
            { value: "₹1,42,000", tone: "warn" },
            "CGST + SGST",
            "24-May",
          ],
          [
            { value: "SV-2026-05-2891", tone: "warn" },
            "Amazon India Pvt Ltd",
            { value: "₹54,000", tone: "warn" },
            "CGST + SGST",
            "25-May",
          ],
        ]}
      />
      <TotalRow label="Revenue at risk" value="₹18,40,000" tone="bad" />
      <p className="text-[12px] mt-3 italic" style={{ color: "var(--text-4)" }}>
        Fix before next GSTR-1 filing (10 Jun). Missing tax lines will block ITC for the buyer + create reconciliation pain.
      </p>
    </div>
  );
}

function VoucherRulesAppliedSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Rules Applied"
        subtitle="Detection rules + thresholds used for this scan"
      />
      <DataTable
        headers={["Rule", "Threshold", "Vouchers checked", "Flagged"]}
        rightAlign={[2, 3]}
        rows={[
          ["Duplicate detection", "Same party + ±10% amount + ±7d", "214", "2 (1 pair)"],
          ["Per-party outlier", ">2σ from 90d mean", "214", "1"],
          ["GST tag missing", "Registered party · no CGST/SGST/IGST line", "98 sales", "5"],
          ["Negative balance check", "Voucher creates negative cash", "214", "0"],
          ["Round-number suspicion", "Exact 10K multiples >₹1L", "214", "0 (within tolerance)"],
        ]}
      />
    </div>
  );
}

/* ─── Report Consistency Audit ─── */
function ReportFlaggedLinesSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Flagged Lines · 1 of 12"
        subtitle="Delta exceeds ₹25K threshold · investigate before circulating"
      />
      <DataTable
        headers={["Line", "MIS", "P&L", "Delta", "Likely correct"]}
        rightAlign={[1, 2, 3]}
        rows={[
          [
            { value: "COGS", tone: "warn" },
            "₹4,42,00,000",
            "₹4,37,00,000",
            { value: "₹50,000", tone: "warn" },
            "MIS (month-end inventory valuation)",
          ],
          ["Revenue", "₹6,02,00,000", "₹6,02,00,000", "₹0", "Both tie"],
          ["Gross Profit", "₹1,60,00,000", "₹1,65,00,000", "Tied via COGS delta", "MIS"],
          ["OpEx", "₹56,40,000", "₹56,40,000", "₹0", "Both tie"],
          ["EBITDA", "₹1,03,60,000", "₹1,08,60,000", "Tied via COGS delta", "MIS"],
        ]}
      />
      <p className="text-[12px] mt-3" style={{ color: "var(--text-3)" }}>
        <strong>Root cause:</strong> MIS uses inventory-valuation-at-month-end whereas P&L uses moving average. May's Holi Edition campaign caused significant inventory turnover, which makes these diverge by ₹50K. MIS is the more accurate read for this month.
      </p>
    </div>
  );
}

/* ═════════════════════════════════════════════════════════════
   Addendum F sheet renderers
   Upload feature: spreadsheet-import + bank-statement-import +
   bulk-invoice-extraction deliverables.
   ═════════════════════════════════════════════════════════════ */

/* ─── Spreadsheet Import ─── */
function SourcePreviewSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Source Preview · First 5 rows"
        subtitle="What I saw when I opened the file · header row + sample data"
      />
      <DataTable
        headers={["Order ID", "Order Date", "Customer Name", "GSTIN", "SKU", "Qty", "Total Amount"]}
        rightAlign={[5, 6]}
        rows={[
          ["NYK-2026-05-1842", "22/05/2026", "Priya Sharma",    "29ABCPS1234N1Z2", "BS-SOAP-100", "2", "₹540"],
          ["NYK-2026-05-1843", "22/05/2026", "Rohan Mehta",     "27ABCRM5678P1Z9", "BS-ATTAR-50", "1", "₹680"],
          ["NYK-2026-05-1844", "22/05/2026", "Anjali Verma",    "06ABCAV9012Q1Z4", "BS-SOAP-100", "3", "₹810"],
          ["NYK-2026-05-1845", "23/05/2026", "Karthik Iyer",    "33ABCKI3456R1Z7", "BS-WASH-250", "1", "₹420"],
          ["NYK-2026-05-1846", "23/05/2026", "Sneha Reddy",     "36ABCSR7890S1Z1", "BS-ATTAR-50", "2", "₹1,360"],
        ]}
      />
      <p className="text-[12px] mt-3 italic" style={{ color: "var(--text-4)" }}>
        Header row detected on line 1. 126 total data rows · no merged cells · single sheet.
      </p>
    </div>
  );
}

function DetectedColumnsSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Detected Columns · 14 found"
        subtitle="Type-inference per column · sample values"
      />
      <DataTable
        headers={["#", "Source column", "Inferred type", "Sample value"]}
        rows={[
          ["1",  "Order ID",          "string",   "NYK-2026-05-1842"],
          ["2",  "Order Date",        "date",     "22/05/2026"],
          ["3",  "Customer Name",     "string",   "Priya Sharma"],
          ["4",  "GSTIN",             "string",   "29ABCPS1234N1Z2"],
          ["5",  "Place of Supply",   "string",   "Karnataka"],
          ["6",  "SKU",               "string",   "BS-SOAP-100"],
          ["7",  "HSN",               "string",   "340119"],
          ["8",  "Qty",               "integer",  "2"],
          ["9",  "Selling Price",     "currency", "₹270"],
          ["10", "Taxable Value",     "currency", "₹457.63"],
          ["11", "CGST",              "currency", "₹41.18"],
          ["12", "SGST",              "currency", "₹41.18"],
          ["13", "IGST",              "currency", "₹0.00"],
          ["14", "Total Amount",      "currency", "₹540.00"],
        ]}
      />
    </div>
  );
}

function MappingSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Mapping · Source columns → Canonical fields"
        subtitle="Auto-applied from saved template 'Bandra Soap × Nykaa Settlement CSV' (v3)"
      />
      <DataTable
        headers={["Source column", "Canonical field", "Confidence"]}
        rows={[
          ["Order ID",          "invoice_no",       { value: "0.95 high", tone: "good" }],
          ["Order Date",        "invoice_date",     { value: "0.98 high", tone: "good" }],
          ["Customer Name",     "party_name",       { value: "0.96 high", tone: "good" }],
          ["GSTIN",             "party_gstin",      { value: "1.00 high", tone: "good" }],
          ["Place of Supply",   "party_state",      { value: "0.92 high", tone: "good" }],
          ["SKU",               "sku_id",           { value: "0.99 high", tone: "good" }],
          ["HSN",               "hsn_code",         { value: "1.00 high", tone: "good" }],
          ["Qty",               "quantity",         { value: "1.00 high", tone: "good" }],
          ["Selling Price",     "rate",             { value: "0.97 high", tone: "good" }],
          ["Taxable Value",     "taxable_amount",   { value: "0.98 high", tone: "good" }],
          ["CGST",              "cgst_amount",      { value: "0.99 high", tone: "good" }],
          ["SGST",              "sgst_amount",      { value: "0.99 high", tone: "good" }],
          ["IGST",              "igst_amount",      { value: "0.99 high", tone: "good" }],
          ["Total Amount",      "total_amount",     { value: "1.00 high", tone: "good" }],
        ]}
      />
      <p className="text-[12px] mt-3 italic" style={{ color: "var(--text-4)" }}>
        Template auto-applied · saved on 2026-02-14 · used 4 times · 98% historical accuracy.
      </p>
    </div>
  );
}

function ExtractedRowsSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Extracted Rows · 124 drafted (2 flagged)"
        subtitle="Each row becomes a Sales voucher · queued for one-click approve in Entries"
      />
      <DataTable
        headers={["Inv #", "Date", "Party", "Total", "Status"]}
        rightAlign={[3]}
        rows={[
          ["NYK-2026-05-1842", "22 May 2026", "Priya Sharma",      "₹540",   { value: "Draft ready", tone: "good" }],
          ["NYK-2026-05-1843", "22 May 2026", "Rohan Mehta",       "₹680",   { value: "Draft ready", tone: "good" }],
          ["NYK-2026-05-1844", "22 May 2026", "Anjali Verma",      "₹810",   { value: "Draft ready", tone: "good" }],
          ["NYK-2026-05-1845", "23 May 2026", "Karthik Iyer",      "₹420",   { value: "Draft ready", tone: "good" }],
          ["NYK-2026-05-1846", "23 May 2026", "Sneha Reddy",       "₹1,360", { value: "Draft ready", tone: "good" }],
          ["+ 119 more drafts", "—",          "—",                  "—",      { value: "Draft ready", tone: "good" }],
          ["NYK-2026-05-1840", "22 May 2026", "Priya Sharma",      "₹540",   { value: "Duplicate", tone: "warn" }],
          ["NYK-2026-05-1851", "24 May 2026", "(GSTIN missing)",   "₹2,840", { value: "Missing GSTIN", tone: "warn" }],
        ]}
      />
      <TotalRow label="Total gross extracted" value="₹38,42,000" />
    </div>
  );
}

/* ─── Bank Statement Import ─── */
function LayoutDetectedSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Layout Detected · HDFC Current Account v2"
        subtitle="Auto-matched from 7 saved bank layouts · 98.2% confidence"
      />
      <DataTable
        headers={["Field", "Source column", "Format"]}
        rows={[
          ["Date",       "Date",                 "DD/MM/YY"],
          ["Narration",  "Narration",            "free text"],
          ["Reference",  "Chq/Ref No",           "alphanumeric"],
          ["Debit",      "Withdrawal Amt",       "paired (always positive)"],
          ["Credit",     "Deposit Amt",          "paired (always positive)"],
          ["Balance",    "Closing Balance",      "running total"],
        ]}
      />
      <p className="text-[12px] mt-3" style={{ color: "var(--text-3)" }}>
        <strong>Match score:</strong> Header signature matched 'HDFC BANK Statement of Account' (regex match). 18 prior detections of this layout in your business — all auto-applied successfully.
      </p>
    </div>
  );
}

function ExtractedLinesSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Extracted Lines · 142 transactions"
        subtitle="Every line from the statement, parsed in order"
      />
      <DataTable
        headers={["Date", "Narration", "Ref", "Debit", "Credit", "Balance"]}
        rightAlign={[3, 4, 5]}
        rows={[
          ["01 May",   "Opening balance",                   "—",          "—",         "—",          "₹14,42,000"],
          ["02 May",   "NYKAA E-RETAIL · settlement",       "AXIS24050201","—",         "₹5,24,000",  "₹19,66,000"],
          ["03 May",   "SANDALWOOD SUPP · RTGS",            "RTGS245001",  "₹6,18,000", "—",          "₹13,48,000"],
          ["05 May",   "AMAZON IND PVT · POS settlement",   "AMZN26050501","—",         "₹1,80,000",  "₹15,28,000"],
          ["05 May",   "PAYTM BANK · UPI inflow",           "UPI51234567", "—",         "₹14,200",    "₹15,42,200"],
          ["… +136 more lines …", "—",                     "—",          "—",         "—",          "—"],
          ["31 May",   "Closing balance",                   "—",          "—",         "—",          "₹8,42,000"],
        ]}
      />
    </div>
  );
}

function BankMatchedSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Matched · 124 of 142 lines"
        subtitle="UTR-first, then amount + date + party-history match"
      />
      <StatCardRow
        className="mb-4"
        cards={[
          { label: "Matched", value: "124 / 142", sub: "lines · UTR-first", accent: "var(--green)" },
          { label: "Matched value", value: "₹54.82L", sub: "drafts ready", accent: "var(--blue)" },
          { label: "Unmatched", value: "18", sub: "need your call", accent: "var(--orange)" },
          { label: "High-value flag", value: "₹12.4L", sub: "unknown 22-May credit", urgent: true },
        ]}
      />
      <DataTable
        headers={["Date", "Narration", "Amount", "Matched to", "Voucher"]}
        rightAlign={[2]}
        rows={[
          ["02 May", "NYKAA settlement",       "₹5,24,000", "INV-2026-04-2841 (Nykaa)",     { value: "Receipt drafted", tone: "good" }],
          ["03 May", "SANDALWOOD SUPP RTGS",   "₹6,18,000", "BILL-2026-04-0087",            { value: "Payment drafted", tone: "good" }],
          ["05 May", "AMAZON settlement",      "₹1,80,000", "INV-2026-04-2856 (Amazon)",    { value: "Receipt drafted", tone: "good" }],
          ["+ 121 more matched", "—",          "—",         "—",                            { value: "Drafts ready", tone: "good" }],
        ]}
      />
      <TotalRow label="Total matched value" value="₹54,82,000" tone="good" />
    </div>
  );
}

function BankUnmatchedSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Unmatched · 18 lines need your call"
        subtitle="12 bank charges (auto-postable if you enable the rule) · 6 unknown remitters"
      />
      <DataTable
        headers={["Date", "Narration", "Amount", "Reason"]}
        rightAlign={[2]}
        rows={[
          ["08 May", "HDFC ACH CHARGES",                 "₹118",       { value: "Bank charge · auto-post off", tone: "warn" }],
          ["12 May", "RTGS Charges 12 May",              "₹462",       { value: "Bank charge · auto-post off", tone: "warn" }],
          ["+10 more charges", "—",                       "₹3,240",     { value: "Bank charge · auto-post off", tone: "warn" }],
          ["15 May", "UPI · UNKNOWN REMITTER",           "₹1,40,000",  { value: "No party match", tone: "bad" }],
          ["18 May", "NEFT · INWARD · MASK****",         "₹84,000",    { value: "Masked remitter", tone: "bad" }],
          ["22 May", "CREDIT · UNKNOWN REF",             "₹12,40,000", { value: "Large · needs your call", tone: "bad" }],
          ["+3 more unknowns", "—",                       "₹1,96,000",  { value: "No party match", tone: "bad" }],
        ]}
      />
      <p className="text-[12px] mt-3" style={{ color: "var(--text-3)" }}>
        <strong>Recommendation:</strong> The ₹12.4L unknown credit on 22-May is the largest — likely a customer not yet in your party master. Add the party and re-run, OR ask in chat for help identifying.
      </p>
    </div>
  );
}

/* ─── Bulk Invoice Extraction ─── */
function ExtractedInvoicesSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Extracted Invoices · 45 of 47 files"
        subtitle="Per-file extraction · confidence chip · vendor + ledger memory applied"
      />
      <DataTable
        headers={["File", "Vendor", "Amount", "Date", "Confidence"]}
        rightAlign={[2]}
        rows={[
          ["Patel-Traders-INV-2026-04-122.pdf",        "Patel Traders Pvt Ltd",         "₹12,40,000", "12 Apr",  { value: "0.96 high", tone: "good" }],
          ["Sandalwood-Suppliers-Bill-887.pdf",         "Sandalwood Suppliers Pvt Ltd",  "₹6,18,000",  "14 Apr",  { value: "0.95 high", tone: "good" }],
          ["Jio-Fiber-Apr-2026.pdf",                    "Reliance Jio Infocomm Ltd",     "₹2,124",     "01 May",  { value: "0.98 high", tone: "good" }],
          ["Razorpay-Software-Invoice-Q4.pdf",          "Razorpay Software Pvt Ltd",     "₹2,18,000",  "10 May",  { value: "0.94 high", tone: "good" }],
          ["BoxFit-Logistics-INV-04.pdf",               "BoxFit Logistics",              "₹84,000",    "18 May",  { value: "0.97 high", tone: "good" }],
          ["+ 36 more high-confidence",                  "—",                              "—",          "—",       { value: "all ≥ 0.90", tone: "good" }],
          ["Photo-Unknown-Vendor.heic",                 "Unknown vendor (review)",       "₹14,800",    "—",       { value: "0.81 med", tone: "warn" }],
          ["Petty-Cash-Receipt-Apr-22.jpg",             "(no party detected)",           "₹1,240",     "22 Apr",  { value: "0.84 med", tone: "warn" }],
          ["+ 2 more medium-confidence",                "—",                              "—",          "—",       { value: "0.78-0.89", tone: "warn" }],
        ]}
      />
      <TotalRow label="Total extracted value" value="₹37,62,000" />
    </div>
  );
}

function FailedFilesSheet() {
  return (
    <div className="max-w-3xl">
      <SheetHeader
        title="Failed · 2 files"
        subtitle="Re-upload these to retry · the rest of the batch is unaffected"
      />
      <DataTable
        headers={["File", "Failure reason", "Suggested action"]}
        rows={[
          [
            { value: "Scanned-Bill-Corrupt.pdf", tone: "bad" },
            "PDF file structure appears corrupted",
            "Re-export from the source app or re-scan",
          ],
          [
            { value: "IMG_2841-blurry.jpg", tone: "bad" },
            "OCR signal below confidence threshold (text not readable)",
            "Re-photograph with better lighting · steady hands · plain background",
          ],
        ]}
      />
    </div>
  );
}

function DocxMemoPreview({ job }: { job: Job }) {
  const editing = useContext(EditModeContext);
  return (
    <article
      {...(editing
        ? { contentEditable: true, suppressContentEditableWarning: true, spellCheck: false }
        : {})}
      className="max-w-2xl mx-auto p-8 my-6 rounded"
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
        ...(editing
          ? {
              outline: "1.5px dashed color-mix(in srgb, var(--green) 50%, transparent)",
              outlineOffset: 4,
              cursor: "text",
            }
          : {}),
      }}
    >
      <p
        className="text-[12px] uppercase tracking-wider font-semibold mb-1"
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
      <p className="text-[12px] mb-5" style={{ color: "var(--text-3)" }}>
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
            className="text-[12px] uppercase tracking-wider font-bold mb-1.5"
            style={{ color: "var(--blue)" }}
          >
            Here&apos;s what I assumed
          </p>
          <ul className="text-[12px] leading-relaxed pl-4" style={{ color: "var(--text-2)" }}>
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
