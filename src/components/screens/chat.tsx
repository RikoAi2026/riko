"use client";

/* ═══════════════════════════════════════════════════════════════
   Chat — intent-routed, chart-rich, with inline GST recon
   ═══════════════════════════════════════════════════════════════
   • Functional input: keyword-routed to an intent renderer
   • Library of graphs used in responses (bar/line/donut/forecast/waterfall)
   • GST 2B reconciliation works inline in chat (no page switch)
   • Categorized empty-state prompts (Cash/Compliance/Growth/Ops)
   • Follow-up chips dispatch new user messages
   • Desktop: right "Insights" panel (recent topics + related prompts)
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import { motion, AnimatePresence, MotionConfig } from "framer-motion";
import { useCompany } from "@/lib/company-context";
import {
  ChatProcedureLaunch,
  type ChatProcedureSpec,
} from "@/components/ui/chat-procedure-launch";
import { getProcedure } from "@/lib/procedures";
import { ChatFinancingFlow } from "@/components/ui/chat-financing-flow";
import { ChatHistoryPanel } from "@/components/chat/chat-history-panel";
import { ChatContextStrip } from "@/components/chat/chat-context-strip";
import {
  getConversation,
  newConversationId,
  getActiveId,
  setActiveId,
  saveConversation,
  extractSessionAttachmentsFromMessages,
} from "@/lib/use-chat-history";
import {
  ChatEntryLaunch,
  type ChatVoucherSpec,
} from "@/components/ui/chat-entry-launch";
import { ChatPostToTally } from "@/components/ui/chat-post-to-tally";
import RikoBrainCard from "@/components/ui/riko-brain-card";
import { AgentChatCard, type AgentCardResult } from "@/components/agent/agent-chat-card";
import { AGENT_CHAT_ENABLED } from "@/lib/feature-flags";
import { presignAndUpload, pollOcrStatus, type OcrStatus } from "@/lib/ocr-live";
import { resolveLiveCompany } from "@/lib/founder-briefing-live";
import { ocrToPurchaseEntry } from "@/lib/ocr-to-entry";
import { addPendingEntry } from "@/lib/use-pending-entries";
import { useRbac } from "@/lib/rbac-context";
import BrainResultPanel from "@/components/ui/brain-result-panel";
import { BRAIN_RESULT_EVENT, BRAIN_OPEN_PANEL_EVENT, getLastBrainResult, publishBrainResult, type BrainResultDetail } from "@/components/ui/brain-visuals";
import { detectExportIntent, downloadBrainExport, buildBrainWorkbookHtml, buildBrainDocHtml } from "@/lib/brain-export";
import { useLiveMode, useLiveCompanyName } from "@/lib/live-data";
import { useAuth } from "@/lib/auth-context";
import { useCredits, CREDIT_COSTS, trackEngagementAction } from "@/lib/credits";
import {
  Send,
  Square,
  ChevronRight,
  ChevronDown,
  Wallet,
  TrendingUp,
  Sparkles,  Download,
  Share2,
  CheckCircle2,
  Paperclip,
  FileText,
  FileSpreadsheet,
  X,
  AlertTriangle,
  Plus,
  Upload,
  Files,
  Cloud,
  HardDrive,
  List,
  ScanLine,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { UPLOAD_KIND_ICON } from "@/components/upload/upload-kind-icon";
import {
  RECEIVABLES,
  PAYABLES,
  R,
  K,
  MONTHS,
  TOP_CUSTOMERS,
  CASH_FORECAST_WEEKS,
  CASH_FORECAST_SCENARIOS,
  DEAD_STOCK,
  DEAD_STOCK_SUMMARY,
  GST_HEALTH,
  RECONCILIATION,
  RETURNS_SUMMARY,
  RETURNS_BY_CHANNEL,
  WATERFALL,
  HEALTH_SCORES,
  fL,
} from "@/lib/data";
import { Pill } from "@/components/ui/pill";
import { RikoMark } from "@/components/ui/riko-mark";
import { ExportBar } from "@/components/ui/export-bar";
import {
  ChatBarChart,
  ChatLineChart,
  ChatDonut,
  ChatStackedBar,
  ChatWaterfall,
  ChatForecastChart,
  ChatKpi,
} from "@/components/ui/chat-charts";
import { ChatGstRecon } from "@/components/ui/chat-gst-recon";
import { Gauge } from "@/components/ui/gauge";
import dynamic from "next/dynamic";
import { ChartRenderer, type DataShape } from "@/components/ui/chart-switcher";
import { MoneyMachineFlow } from "@/components/ui/money-machine-flow";

// DeadStockTreemap is ECharts-powered; defer its load so asking anything
// other than "dead stock" doesn't pay the ECharts cost.
const DeadStockTreemap = dynamic(
  () =>
    import("@/components/ui/dead-stock-treemap").then(
      (m) => m.DeadStockTreemap
    ),
  {
    ssr: false,
    loading: () => (
      <div
        className="rounded-md animate-pulse"
        style={{
          height: 480,
          background: "color-mix(in srgb, var(--bg-hover) 50%, transparent)",
        }}
      />
    ),
  }
);
import {
  downloadChartsAsPdf,
  downloadTableAsPdf,
  shareToWhatsApp,
  slugify,
} from "@/components/ui/chart-export";
import {
  COHORT_RETENTION,
  CYCLIC_TRANSACTIONS,
  RELATED_PARTY_SALES,
  RELATED_PARTY_PURCHASES,
  RECURRING_REVENUE,
  HSN_WISE_SALES,
  STATE_WISE_SALES,
  FILING_DELAYS,
  FILING_STATS,
  ENTRIES,
  ENTRY_TYPE_LABELS,
  ENTRY_STATE_META,
  UPLOAD_KIND_META,
  BATCH_UPLOAD_SAMPLES,
  BANK_STATEMENT_UPLOAD,
  CHAT_BILL_UPLOAD,
  CHAT_INVOICE_UPLOAD,
  classifyUpload,
  type UploadKind,
} from "@/lib/data";
import type { BrainAnswer } from "@/lib/riko-brain";
/* ═══════════════════════════════════════════════════════════════
   Intents — what a message can be about
   ═══════════════════════════════════════════════════════════════ */
export type Intent =
  | "current-ratio"
  | "receivables"
  | "payables"
  | "mis"
  | "revenue-trend"
  | "cash-flow"
  | "runway"
  | "expense-breakdown"
  | "waterfall"
  | "gst-recon"
  | "gst-health"
  | "top-customers"
  | "health-score"
  | "inventory-dead"
  | "returns"
  | "cohort-retention"
  | "money-flow"
  | "customer-ltv"
  // GST API parity additions (sourced from consented GST provider)
  | "cyclic-transactions"
  | "related-party"
  | "recurring-revenue"
  | "hsn-wise"
  | "state-wise"
  | "filing-delay"
  | "create-entry"
  // File-upload intents — user attaches a file in the chat and Riko
  // routes it to the right Tally voucher type. Not triggered by text;
  // set directly by handleSendFile based on filename classification.
  | "upload-bill"
  | "upload-invoice"
  | "upload-bank-recon"
  | "upload-batch-sales"
  | "upload-batch-purchase"
  | "upload-batch-receipt"
  | "upload-batch-expense"
  | "upload-batch-inventory"
  // Procedure invocation — kicks off a Job in the Work surface.
  // Always carries a `procedureSpec` on the message (slug + period).
  | "run-procedure"
  // Voucher creation — "create a sales invoice", "record a payment".
  // Carries a `voucherSpec` (core 6 type) → renders ChatEntryLaunch.
  | "create-voucher"
  // Post to Tally — "post the approved vouchers to Tally". Renders the
  // ChatPostToTally batch (group by type → pre-flight → stage to queue).
  | "post-to-tally"
  // Working-capital / lending nudge — renders ChatFinancingFlow.
  | "financing"
  // Live brain answer — questions no mock intent covers, answered from
  // real Tally data + the knowledge base via riko-brain. Live mode only.
  | "riko-brain"
  // Live OCR scan — a document attached via "Scan with live OCR";
  // renders ChatOcrLiveCard against the riko-ocr-dev pipeline.
  | "ocr-live"
  | "unknown";

export type ChatMessage =
  | {
      id: string;
      role: "user";
      text: string;
      intent?: Intent;
      /** Set when this user message represents a file attachment (single-file
       *  legacy path). New multi-file sends use `attachments` (plural) below —
       *  this stays for backward compat with persisted messages. */
      attachment?: { fileName: string; kind: UploadKind };
      /** Plural: set when this user message attached one OR MORE files. Preferred
       *  over the singular `attachment` above. Renderers should prefer this if
       *  present. */
      attachments?: Array<{ fileName: string; kind: UploadKind }>;
      /** Set when this user message is a procedure invocation
       *  ("run MIS for May"). The assistant's reply will render a
       *  ChatProcedureLaunch widget keyed by this spec. */
      procedureSpec?: ChatProcedureSpec;
      /** Set when this user message is a voucher-creation request
       *  ("create a sales invoice"). Renders ChatEntryLaunch. */
      voucherSpec?: ChatVoucherSpec;
      /** OCR extraction results, snapshotted onto the user turn that
       *  attached the file (see MVP-1 UX-redesign in plan). Same shape as
       *  the assistant-side field below — brain reads either. Singular form kept
       *  for backward compat with pre-multi-file messages. */
      ocrDocumentId?: string;
      /** Plural: multi-file sends persist all extracts here (one per attached
       *  file). Preferred over the singular `ocrExtract` for reading. */
      ocrExtracts?: Array<{
        documentId?: string;
        fileName: string;
        documentType?: string | null;
        confidence?: number | null;
        /** Read-anything rebuild: a bounded slice of the document's full OCR text
         *  (lets the brain answer arbitrary questions — IFSC, signatory, etc.), the
         *  LLM's one-line purpose, and money direction (in/out). */
        rawText?: string | null;
        purpose?: string | null;
        direction?: string | null;
        finance: {
          counterpartyName: string | null;
          documentNumber: string | null;
          documentDate: string | null;
          dueDate: string | null;
          currency: string | null;
          subtotal: string | null;
          taxAmount: string | null;
          totalAmount: string | null;
        };
        lineItems: Array<{
          description: string | null;
          quantity: string | null;
          unitPrice: string | null;
          totalAmount: string | null;
        }>;
        extractedAt: number;
      }>;
      ocrExtract?: {
        /** Textract's classification (invoice/receipt/bill/unknown). Below is
         *  a template-fit — untrustworthy when this isn't invoice-shaped. */
        documentType?: string | null;
        /** OCR pipeline's confidence 0..1 (score set by the processor). */
        confidence?: number | null;
        finance: {
          counterpartyName: string | null;
          documentNumber: string | null;
          documentDate: string | null;
          dueDate: string | null;
          currency: string | null;
          subtotal: string | null;
          taxAmount: string | null;
          totalAmount: string | null;
        };
        lineItems: Array<{
          description: string | null;
          quantity: string | null;
          unitPrice: string | null;
          totalAmount: string | null;
        }>;
        extractedAt: number;
      };
    }
  | {
      id: string;
      role: "assistant";
      intent: Intent;
      typing?: boolean;
      /** How long Riko "thought" (fake but feels real — used to render
       *  the "Analyzed in X.Xs ▸" chip at the top of the response). */
      thinkingDurationMs?: number;
      /** Mirrors the upstream user message's procedure spec so the
       *  ChatProcedureLaunch widget renders the right run. */
      procedureSpec?: ChatProcedureSpec;
      /** When set, a matched skill is OFFERED (run it vs. keep chatting)
       *  instead of auto-launching: the offer card clears this to run, or
       *  flips intent to "riko-brain" to just answer the question in chat. */
      offer?: boolean;
      /** Which offer card to show: "ask" (keyword classifier — no answer yet,
       *  so "Run vs. just answer in chat") or "also" (after a live brain answer
       *  — so "Run vs. No thanks"). Defaults to "ask". */
      offerMode?: "ask" | "also";
      /** Mirrors the upstream user message's attachment so the
       *  Exchange renderer + desktop result panel can read it. */
      attachment?: { fileName: string; kind: UploadKind };
      /** Mirrors the upstream user message's voucher spec so the
       *  ChatEntryLaunch widget renders the right voucher flow. */
      voucherSpec?: ChatVoucherSpec;
      /** Live-brain answer: the question riko-brain should run. */
      brainQuestion?: string;
      /** Force a DATA answer (skip skill routing) — set when the user picks
       *  "Just answer in chat" so a run-command resolves to data, not a stall. */
      brainDataOnly?: boolean;
      /** Live OCR scan: the attached file's name (the File object
       *  itself is stashed non-persistently, keyed by message id). */
      ocrFileName?: string;
      /** Live OCR scan: server document id, set once the upload lands. Persisted
       *  in the chat message so a page reload can re-hydrate the card via the
       *  OCR status endpoint (the File object itself does not survive reload). */
      ocrDocumentId?: string;
      /** Live OCR scan: the extracted fields, snapshotted into the message once
       *  Textract completes. Read by riko-brain to inject a compact "attachment
       *  context" block scoped to THIS chat session only (see plan §MVP-1).
       *  Kept small — vendor/date/totals + a few line items — so persisting the
       *  whole conversation in localStorage stays cheap. */
      ocrExtract?: {
        /** Textract's classification (invoice/receipt/bill/unknown). Below is
         *  a template-fit — untrustworthy when this isn't invoice-shaped. */
        documentType?: string | null;
        /** OCR pipeline's confidence 0..1 (score set by the processor). */
        confidence?: number | null;
        finance: {
          counterpartyName: string | null;
          documentNumber: string | null;
          documentDate: string | null;
          dueDate: string | null;
          currency: string | null;
          subtotal: string | null;
          taxAmount: string | null;
          totalAmount: string | null;
        };
        lineItems: Array<{
          description: string | null;
          quantity: string | null;
          unitPrice: string | null;
          totalAmount: string | null;
        }>;
        extractedAt: number;
      };
      /** "make a spreadsheet/document of this" → a real .xls/.doc was
       *  generated from the prior live answer; render a confirmation. */
      exportConfirm?: { filename: string; format: "xlsx" | "docx"; title: string; previewHtml: string };
      brainResult?: BrainAnswer;
      /** cached agentic-chat answer (when AGENT_CHAT_ENABLED) — parity with brainResult. */
      agentResult?: AgentCardResult;
    };

/** Map the detected UploadKind → which chat Intent should fire. */
function intentForUploadKind(kind: UploadKind): Intent {
  switch (kind) {
    case "bill": return "upload-bill";
    case "invoice": return "upload-invoice";
    case "bank-statement": return "upload-bank-recon";
    case "batch-sales": return "upload-batch-sales";
    case "batch-purchase": return "upload-batch-purchase";
    case "batch-receipt": return "upload-batch-receipt";
    case "batch-expense": return "upload-batch-expense";
    case "batch-inventory": return "upload-batch-inventory";
    /* Addendum F — new kinds default to the closest existing intent
       so the prototype renders ChatProcedureLaunch without breaking.
       Per RIKO_UPLOAD_CAPABILITIES.md, production routes each kind to
       a dedicated extraction pipeline. */
    case "purchase-order": return "upload-bill";        // closest existing renderer
    case "gr-note": return "upload-bill";               // ditto
    case "salary-slip": return "upload-batch-expense";  // payroll → expense flow
    case "scanned-bill-photo": return "upload-bill";    // same target as PDF bill
  }
}

/* ═══════════════════════════════════════════════════════════════
   Procedure-invocation classifier — runs BEFORE classifyIntent.

   "run MIS for May" / "start dunning" / "kick off bank recon" →
   { slug, period } that launches a ChatProcedureLaunch widget.
   Strict imperative gate keeps "how is MIS looking" routing to
   the existing analytical chart intent (no launch).
   ═══════════════════════════════════════════════════════════════ */

const IMPERATIVE_RX =
  /^(run|start|kick.?off|kickoff|do|fire|launch|generate|build|create|prep|prepare|draft|send|escalate|give|show|get|make|pull|compile|fetch|produce)\b/i;

const PROCEDURE_PATTERNS: { slug: string; rx: RegExp }[] = [
  // Build slice 1 — five validated skills (checked early; specific phrases).
  { slug: "month-end-close", rx: /month.?end.*close|close.*(the\s+)?books|close.*checklist|ready.*to.*close/i },
  { slug: "ca-review-signoff", rx: /ca.*(review|sign.?off)|sign.?off.*(note|pack|review)|review.*and.*sign|udin/i },
  { slug: "customer-statement", rx: /statement.*of.*account|customer.*statement|party.*statement|ledger.*statement|statement.*(for|of)\s+\w/i },
  { slug: "cash-runway-scenarios", rx: /runway.*scenario|cash.*scenario|scenario.*(runway|cash)|afford.*(hire|hiring)|what.?if.*(hire|marketing|runway)/i },
  { slug: "cma-data-prep", rx: /cma.*(data|report|prep)|prepare.*cma|credit.*monitoring.*arrangement|mpbf/i },
  // Founder + customer-health (must match before broader patterns).
  // These cover Today's primary suggestions — failing to match here
  // was the "doesn't go beyond a certain point" mobile bug.
  { slug: "daily-founder-briefing", rx: /daily.*(briefing|brief)|founder.*(briefing|brief)|morning.*brief/i },
  { slug: "top-customer-health-scan", rx: /top.*customer.*health|customer.*health.*scan|top.*customer.*scan|top.?20.*customer|top-customer-health/i },
  // Sales procedures.
  { slug: "weekly-sales-pulse", rx: /weekly.*sales|sales.*pulse|weekly.*pulse/i },
  { slug: "channel-performance-memo", rx: /channel.*performance|channel.*memo|performance.*memo/i },
  { slug: "sales-forecast-update", rx: /sales.*forecast|forecast.*update|forecast.*refresh/i },
  // Banking & Credit (ICICI demo).
  { slug: "icici-stock-book-debt", rx: /stock.*book.?debt|book.?debt.*statement|cc.?\/?.?od.*statement|drawing.?power.*statement|stock.*statement/i },
  { slug: "icici-credit-pack", rx: /credit.*pack|underwriting.*pack|credit.*memo|icici.*(credit|underwrit)/i },
  { slug: "drawing-power-monitor", rx: /drawing.?power.*monitor|dp.*monitor|monitor.*drawing/i },
  { slug: "portfolio-early-warning", rx: /portfolio.*(early.?warning|stress|monitor)|early.?warning.*monitor/i },
  // Original procedures missing patterns.
  { slug: "cash-flow-13w", rx: /13.?week.*cash|cash.*flow.*projection|rolling.*cash|cash.*forecast.*13/i },
  { slug: "monthly-mis", rx: /\bmis\b|monthly.*report|board.*deck|month.?end/i },
  { slug: "gstr-2b-recon", rx: /gstr.?2b|2b\b|gst.*recon|gst.*reconcil/i },
  // Send-pipeline procedures (Addendum D / Phase 3) — MUST run before
  // monthly-receivables-dunning since "remind" / "reminder" would
  // otherwise match the broader dunning pattern first.
  { slug: "send-bulk-reminders", rx: /send.*(bulk|batch).*reminders|reminders.*to all|batch.*reminders/i },
  { slug: "send-single-reminder", rx: /send (a |single )?reminder|reminder.*to.*[A-Z]\w+/i },
  { slug: "monthly-receivables-dunning", rx: /receivab|dunning|overdue|chase/i },
  { slug: "monthly-payables", rx: /payab|vendor.*pay|payables/i },
  { slug: "bank-recon", rx: /bank.*recon|bank.*reconcil|bank.*match/i },
  { slug: "cash-flow-13w", rx: /13.?week|cash.*flow.*projection|rolling.*cash/i },
  { slug: "voucher-proposal", rx: /voucher.*propos|read.*invoice|extract.*voucher/i },
  { slug: "year-end-audit-pack", rx: /year.?end|audit.*pack|anomaly.*scan/i },
  { slug: "tds-working", rx: /\btds\b.*(working|return|filing)/i },
  { slug: "three-way-match", rx: /three.?way|3.?way.*match/i },
  { slug: "rev-rec-memo", rx: /(rev|revenue).*rec|ind.?as.?115|asc.?606/i },
  { slug: "payroll-je", rx: /payroll.*(je|journal|entry)/i },
  // Stock procedures — reorder + dead-stock commands
  { slug: "reorder-recommendations", rx: /reorder|po.*draft|purchase.*order.*draft|restock/i },
  { slug: "dead-stock-liquidation", rx: /dead.?stock|liquidat|slow.?moving|stock.*clear|stock.*write.?off/i },
  // Light internal-document procedures (Addendum D / Phase 2)
  { slug: "draft-call-script", rx: /(draft|prep).*call.*script|call.*script.*for/i },
  { slug: "meeting-prep-brief", rx: /meeting.*prep|prep.*for.*meeting|brief.*for.*(meeting|qbr|review)/i },
  { slug: "schedule-follow-up", rx: /schedule.*follow.?up|log.*follow.?up|follow.?up.*with/i },
  { slug: "customer-health-snapshot", rx: /(customer|client).*health.*snapshot|snapshot.*(of|for).*(customer|client)|how.*is.*(nykaa|amazon|reliance|smytten)/i },
  { slug: "account-manager-handover-brief", rx: /handover.*brief|am.*handover|transition.*(account|customer)/i },
  // Addendum E procedures (GST / TDS / Bank Recon / Day Book / Reports)
  { slug: "gstr-3b-summary-prep", rx: /gstr.?3b|3b.*prep|3b.*draft|3b.*summary|gstr.?3.?b/i },
  { slug: "gstr-1-outward-prep", rx: /gstr.?1|outward.*supplies|gstr.?1.*prep/i },
  { slug: "vendor-gstin-validation", rx: /vendor.*gstin|validate.*gstin|gstin.*validat/i },
  { slug: "quick-tds-return", rx: /tds.*return|file.*tds|24q|26q|27q/i },
  { slug: "batch-form-16a", rx: /form.*16a|16a.*batch|tds.*certificate/i },
  { slug: "quick-post-adjustments", rx: /post.*adjustments|bank.*adjustments|post.*bank|quick.*post/i },
  { slug: "multi-bank-treasury", rx: /treasury.*snapshot|multi.?bank|treasury.*position/i },
  { slug: "voucher-anomaly-scan", rx: /voucher.*anomaly|scan.*vouchers|anomaly.*scan|unusual.*voucher/i },
  { slug: "report-consistency-audit", rx: /report.*consistency|audit.*report|p&l.*vs.*mis|mis.*vs.*p&l/i },
  /* ─── Addendum F upload procedures ─── */
  { slug: "spreadsheet-import", rx: /spreadsheet.*import|import.*spreadsheet|import.*csv|import.*excel|read.*(my|the).*(csv|excel|xlsx)/i },
  { slug: "bank-statement-import", rx: /bank.*statement.*import|import.*bank.*statement|read.*(bank).*statement/i },
  { slug: "bulk-invoice-extraction", rx: /bulk.*invoice|extract.*invoices|extract.*(my|the).*bills|read.*(folder|batch).*(bills|invoices)|process.*folder/i },
];

function extractPeriod(text: string): string {
  const q=text.trim();
  const lc=q.toLowerCase();
  const fyLabel = (startYear: number) =>
  `FY ${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
  const explicitRange =
    q.match(/\b(?:from|between)\s+(\d{4}-\d{2}-\d{2})\s+(?:to|and)\s+(\d{4}-\d{2}-\d{2})\b/i) ||
    q.match(/\b(\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4})\s+(?:to|and|-)\s+(\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4})\b/i);
  if (explicitRange) return `${explicitRange[1]} to ${explicitRange[2]}`;
  const fyPair = lc.match(/\b(?:fy|f\.?y\.?|financial\s+year)\s*'?(\d{4}|\d{2})\s*[-/]\s*'?(\d{4}|\d{2})\b/) ||
    lc.match(/\b(20\d{2})\s*[-/]\s*(\d{4}|\d{2})\b/) ||
    lc.match(/\b(\d{2})\s*-\s*(\d{2})\b/);
  if(fyPair){
      const norm=(v:number)=> (v<100?v+2000:v);
      const startYear=norm(parseInt(fyPair[1]));
      const endYear=norm(parseInt(fyPair[2]));
      if(endYear=== startYear+1 && startYear>=2000) return fyLabel(startYear);
    }
  const fySingle = lc.match(/\b(?:fy|f\.?y\.?|financial\s+year)\s*'?(\d{4}|\d{2})\b/);
  if (fySingle) {
    let startYear = Number(fySingle[1]);
    if (startYear < 100) startYear += 2000;
    return fyLabel(startYear);
  }

  const demoToday = new Date(2026, 4, 26);
  const currentFyStart =
    demoToday.getMonth() >= 3 ? demoToday.getFullYear() : demoToday.getFullYear() - 1;

  if (/\b(last|previous)\s+(fy|financial\s+year)\b/.test(lc)) {
    return fyLabel(currentFyStart - 1);
  }

  if (/\b(this|current)\s+(fy|financial\s+year)\b/.test(lc)) {
    return fyLabel(currentFyStart);
  }

  const monthRx =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b(?:\s+(\d{4}))?/i;

  const m = text.match(monthRx);
  if (m) {
    const monthShort = m[1].slice(0, 3).toLowerCase();
    const fullMonth =
      ({ jan: "January", feb: "February", mar: "March", apr: "April", may: "May", jun: "June",
         jul: "July", aug: "August", sep: "September", oct: "October", nov: "November", dec: "December" } as Record<string, string>)[monthShort];
    const year = m[2] ?? "2026";
    return `${fullMonth} ${year}`;
  }

  if (/last\s+month/i.test(text)) return "April 2026";
  if (/this\s+month/i.test(text)) return "May 2026";

  const qm = text.match(/\bQ([1-4])(?:\s+(\d{4}))?/i);
  if (qm) return `Q${qm[1]} ${qm[2] ?? "2026"}`;

  return "May 2026";
}


/* Only the 8 live-wired skills are reachable from chat for now — the customer
   sees only what actually runs on their data. A matched-but-not-yet-live skill
   falls through to a normal chat answer instead of launching a mock. As the
   🟡/🔴 skills go live (wired in startLiveRunFetch / LIVE_ONLY_SLUGS), add their
   slug here to surface them in chat too. */
const CHAT_LIVE_SLUGS = new Set<string>([
  "daily-founder-briefing",
  "monthly-mis",
  "cash-runway-scenarios",
  "gstr-1-outward-prep",
  "gstr-2b-recon",
  "gstr-3b-summary-prep",
  "top-customer-health-scan",
  "monthly-receivables-dunning",
]);

function classifyProcedureIntent(
  text: string,
): { slug: string; period: string } | null {
  const q = text.trim();
  if (!q) return null;
  // Require either an imperative verb at the start OR a trailing "for <period>"
  const hasImperative = IMPERATIVE_RX.test(q);
 const hasForPeriod = /\bfor\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|q[1-4]|this|last|next|fy|f\.?y\.?|financial\s+year|\d{2,4}\s*[-/]\s*\d{2,4})/i.test(q);
  // Request phrasings where the verb isn't at the start ("i want an MIS report",
  // "can you make …", "please prepare …"). A procedure PATTERN must still match,
  // so analytical questions are unaffected.
  const hasRequest = /\b(i\s+(?:want|need|would\s+like)|can\s+you|could\s+you|please)\b/i.test(q);
  if (!hasImperative && !hasForPeriod && !hasRequest) return null;
  for (const p of PROCEDURE_PATTERNS) {
    if (p.rx.test(q)) {
      // Gate: only the live-wired skills are offered in chat right now, so the
      // customer sees only what actually runs on their data. A matched-but-not-
      // yet-live skill returns null → falls through to a normal chat answer.
      if (!CHAT_LIVE_SLUGS.has(p.slug)) return null;
      // Drawing Power is a point-in-time snapshot, not a monthly statement —
      // stamp it with the as-of date so it doesn't read like a period report.
      const period =
        p.slug === "drawing-power-monitor" ? "as of 9 Jun" : extractPeriod(q);
      return { slug: p.slug, period };
    }
  }
  return null;
}

/* Pull the counterparty the user named ("...for Amazon", "...to
   Klaviyo") so it carries through the whole flow instead of a hardcoded
   party. Returns undefined when there's no clear party or it's actually
   a period ("for May"). Preserves ALL-CAPS words (HDFC), title-cases
   the rest (amazon → Amazon). */
function extractVoucherParty(text: string): string | undefined {
  const m = text.match(/\b(?:for|to|from)\s+(.+?)[.?!]*\s*$/i);
  if (!m) return undefined;
  let p = m[1].trim().replace(/\s+(of|worth)\s+.*$/i, "").trim();
  if (!p || p.length > 48) return undefined;
  if (/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|q[1-4]|this|last|next|today|tomorrow|the\s)/i.test(p))
    return undefined;
  return p.replace(/\b([a-z])(\w*)/g, (_, a, b) => a.toUpperCase() + b);
}

/* Like extractVoucherParty, but tuned for the proposal/command strings
   that launch a procedure ("Draft a call script for Buy More
   (Counfreedise Retail Services LTD) — ₹5.7L outstanding"). Strips a
   trailing "— …" / "· …" separator clause and any ₹-amount tail before
   taking the party, so the named counterparty (not the procedure's
   hardcoded default) carries into the intake wizard. Already-cased
   source, so no re-title-casing (keeps "LTD"). Returns undefined for
   period-only commands ("…for May"). */
function extractProcedureParty(text: string): string | undefined {
  const m = text.match(/\b(?:for|to|from)\s+(.+)$/i);
  if (!m) return undefined;
  const p = m[1]
    .replace(/\s+[—–·]\s.*$/u, "") // " — ₹5.7L outstanding", " · 91+ days"
    .replace(/\s+-\s.*$/u, "") //     " - <clause>" (hyphen as separator)
    .replace(/[,:]?\s*₹.*$/u, "") //  trailing ₹ amount
    .replace(/[.?!]+\s*$/, "")
    .trim();
  if (!p || p.length > 60) return undefined;
  if (/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|q[1-4]|this|last|next|today|tomorrow|the\s)/i.test(p))
    return undefined;
  return p;
}

/* Voucher-creation classifier — runs AFTER the procedure gate and
   BEFORE classifyIntent. Detects which of the core 6 Tally voucher
   types the user wants to create (and the party), so chat can ask the
   RIGHT questions per type. Returns type:null for a generic "create an
   entry" so the widget shows a type picker. Requires an imperative verb
   so analytical questions don't trip it. */
function classifyVoucherIntent(text: string): ChatVoucherSpec | null {
  const q = text.toLowerCase().trim();
  if (!q) return null;
  if (!/^(create|record|make|enter|draft|raise|book|add|generate|post)\b/.test(q))
    return null;
  const party = extractVoucherParty(text);
  // Most specific first. Receipt before payment so "payment received"
  // routes to a receipt (money in), not a payment (money out).
  if (/\bcontra\b|transfer\s+.*(bank|hdfc|icici|kotak|account)|move\s+(funds|money)/.test(q))
    return { type: "contra", party };
  if (/\b(journal|depreciation|accrual|provision|write[-\s]?off|adjustment entry)\b/.test(q))
    return { type: "journal", party };
  if (/\b(purchase|vendor bill|supplier bill)\b/.test(q)) return { type: "purchase", party };
  if (/\breceipt\b|received from|payment received|money (in|received)|collection from/.test(q))
    return { type: "receipt", party };
  if (/\bpayment\b|\bpay(ing)?\b|paid to|remit/.test(q)) return { type: "payment", party };
  if (/\b(sales? invoice|tax invoice|invoice|sales voucher|sale to|invoice to)\b/.test(q))
    return { type: "sales", party };
  // Generic "create an entry / new voucher" with no type → show picker.
  if (/\b(entry|voucher)\b/.test(q)) return { type: null, party };
  return null;
}

/* Post to Tally — the runnable write-back batch. "post the approved
   vouchers to Tally", "stage the pending vouchers", "run post to tally".
   Needs a batch/Tally cue so a single-voucher draft ("post a receipt
   from Nykaa") stays a draft and isn't swallowed here. Checked BEFORE
   classifyVoucherIntent in the send handler (both lead with "post"). */
function isPostBatchIntent(text: string): boolean {
  const q = text.toLowerCase().trim();
  if (!q) return false;
  if (/^run\s+post\s+to\s+tally\b/.test(q)) return true;
  if (!/\b(post|stage|write[-\s]?back|push)\b/.test(q)) return false;
  return /to\s+tally|approved.*voucher|pending.*voucher|all.*voucher|voucher.*to\s+tally|write[-\s]?back\b/.test(q);
}

/* Data-question intents that must answer from LIVE Tally (riko-brain),
   never the legacy hardcoded demo renderers. When live mode is on, any of
   these routes to the brain — which returns real figures where a Tally RPC
   exists and an honest "not available from your data" where one doesn't.
   No mock data is shown for these on the live box. Action/flow intents
   (run-procedure, create-voucher, post-to-tally, financing, ocr-live,
   upload-*) are deliberately NOT here — they keep their own handlers. */
const BRAIN_DATA_INTENTS = new Set<Intent>([
  "current-ratio", "receivables", "payables", "mis", "revenue-trend",
  "cash-flow", "runway", "expense-breakdown", "waterfall", "gst-recon",
  "gst-health", "top-customers", "health-score", "inventory-dead", "returns",
  "cohort-retention", "money-flow", "customer-ltv", "cyclic-transactions",
  "related-party", "recurring-revenue", "hsn-wise", "state-wise", "filing-delay",
]);

/* ═══════════════════════════════════════════════════════════════
   Intent classifier — matches user text to an intent
   ═══════════════════════════════════════════════════════════════ */
function classifyIntent(text: string): Intent {
  const q = text.toLowerCase().trim();
  if (!q) return "unknown";

  // Order matters — more specific first

  // Question-shaped asks are ANALYTICAL, never a create-command. Skip the
  // create-entry regex when the message opens with an interrogative — otherwise
  // "how much tax did I pay on invoice 12 to Google" trips `invoice.*to\b`.
  const isQuestion = /^(how|what|which|when|where|why|who|whose|did|does|do|is|are|was|were|has|have|had|can|could|should|would|will|show me|tell me|give me|list|find)\b/.test(q);

  // Tally write-back: create-entry takes priority so "create invoice"
  // doesn't fall into "revenue" or "customers" intents.
  // Loose branches (`bill.*from`, `invoice.*to\b`) are anchored to the start
  // so a question mentioning an invoice-to-vendor doesn't trip them.
  if (!isQuestion && /create.*(sales.*)?invoice|create.*voucher|record.*(payment|receipt)|^bill\s+from\b|^invoice\s+to\b|draft.*(entry|voucher)|new.*(entry|voucher)/.test(q))
    return "create-entry";

  // Banking/lending intent — checked EARLY so a financing query that also
  // mentions "receivable"/"invoice"/"cash" (e.g. "financing against my
  // Amazon receivable") routes here, not to the receivables/cash intents
  // below. Match the LENDING sense (financing/finance/loan/lend/…) but NOT
  // "financial" — "financial year 2025-26" is a period, not a loan request.
  // \b on loan/lend so "downLOAD" (load) and "caLENDar" don't match.
  if (/financing|\bfinance\b|\bloan|\blend|working.?capital|cash.?gap|bill.?discount|discount.*(bill|invoice)|unlock.*cash/.test(q))
    return "financing";

  // GST API parity intents checked before the more generic ones
  if (/cyclic|round.?trip|same.*party.*(customer|supplier)|both.*customer.*supplier/.test(q))
    return "cyclic-transactions";
  if (/related.*party|sister.*concern|group.*company|rpt\b|40a.?2/.test(q))
    return "related-party";
  if (/recurring.*revenue|repeat.*customer|sticky|stickiness|customer.*retention.*\$|revenue.*quality/.test(q))
    return "recurring-revenue";
  if (/\bhsn\b|product.*mix|service.*code|sac.*code|hsn.*wise/.test(q))
    return "hsn-wise";
  if (/state.?wise|geo.*split|geographic|regional.*sales|by.*state|interstate.*revenue/.test(q))
    return "state-wise";
  if (/filing.*delay|late.*filing|filing.*calendar|delay.*day|filing.*history/.test(q))
    return "filing-delay";

  if (/recon|gstr.?2b|2b\b|match.*invoice|itc.*risk/.test(q)) return "gst-recon";
  if (/gst.*health|gst.*score|filing.*streak|compliance.*health/.test(q))
    return "gst-health";
  if (/cash.*flow|forecast|week.*cash|6.?week|projection|weekly.*cash/.test(q))
    return "cash-flow";
  if (/runway|months.*left|how.*long.*survive|cash.*runway/.test(q)) return "runway";
  if (/waterfall|p&l|profit.*loss|loss.*why|losing.*money/.test(q))
    return "waterfall";
  if (/money.*flow|sankey|where.*cash.*goes|cash.*flow.*diagram|p&l.*flow/.test(q))
    return "money-flow";
  if (/cohort|retention|repeat.*purchas|customer.*retention|sticky/.test(q))
    return "cohort-retention";
  if (/customer.*segment|customer.*value|whales|ltv.*vs|ltv.*scatter|customer.*recency/.test(q))
    return "customer-ltv";
  if (/expens.*break|where.*money|spend.*break|cost.*break/.test(q))
    return "expense-breakdown";
  if (/(current|quick|cash).*ratio|liquidity/.test(q)) return "current-ratio";
  if (/owe.*me|receivab|debtor|collect|overdue/.test(q)) return "receivables";
  if (/\bi.*owe|pay.*vendor|payabl|creditor|msme/.test(q)) return "payables";
  if (/top.*customer|best.*customer|biggest.*client|\bltv\b/.test(q))
    return "top-customers";
  if (/dead.*stock|slow.*moving|obsolete.*sku|expiring/.test(q))
    return "inventory-dead";
  if (/return|refund|cancel.*order|credit.*note/.test(q)) return "returns";
  if (/revenue.*trend|sales.*trend|revenue.*month|monthly.*revenue|growth/.test(q))
    return "revenue-trend";
  if (/health.*score|business.*health/.test(q)) return "health-score";
  if (/\bmis\b|report|board.*deck|investor|how.*business|business.*(month|doing|going)|how.*we.*doing/.test(q)) return "mis";
  return "unknown";
}

/* ═══════════════════════════════════════════════════════════════
   Shared UI helpers
   ═══════════════════════════════════════════════════════════════ */
/* Always-visible insight callout. Previously this was a click-to-expand
 * disclosure, but the insight IS the value — collapsing it hid the
 * reasoning behind a click. Now flat: icon + title + body always shown.
 * Keeps the existing Layer name so call sites don't change. */
function Layer({
  color,
  icon,
  title,
  children,
}: {
  color: string;
  icon: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className="rounded-lg overflow-hidden my-1.5"
      style={{ border: `1px solid color-mix(in srgb, ${color} 40%, transparent)` }}
    >
      <div
        className="flex items-center gap-2 px-3 py-2 text-xs font-semibold"
        style={{
          background: `color-mix(in srgb, ${color} 10%, transparent)`,
          color,
        }}
      >
        <span aria-hidden>{icon}</span>
        <span className="flex-1 text-left">{title}</span>
      </div>
      <div
        className="px-3 py-2.5 text-xs leading-relaxed"
        style={{ color: "var(--text-2)" }}
      >
        {children}
      </div>
    </div>
  );
}

function Chips({
  items,
  onPick,
}: {
  items: string[];
  onPick: (q: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5 mt-2">
      {items.map((t) => (
        <button
          key={t}
          onClick={() => onPick(t)}
          className="text-[12px] px-3 py-2 min-h-[36px] md:min-h-0 md:py-1 rounded-full cursor-pointer transition-colors hover:opacity-80"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border)",
            color: "var(--text-2)",
          }}
        >
          {t}
        </button>
      ))}
    </div>
  );
}

function UserBubble({
  text,
  attachment,
  attachments,
}: {
  text: string;
  attachment?: { fileName: string; kind: UploadKind };
  attachments?: Array<{ fileName: string; kind: UploadKind }>;
}) {
  // Prefer plural if present; fall back to singular for pre-multi-file messages.
  const list = attachments && attachments.length > 0 ? attachments : attachment ? [attachment] : [];
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="flex justify-end mb-3"
    >
      <div
        className="max-w-[80%] rounded-lg rounded-br-md text-sm overflow-hidden"
        style={{
          background: "var(--bg-hover)",
          color: "var(--text-1)",
        }}
      >
        {list.length > 0 && (
          <div
            className="flex flex-col gap-1 px-3 py-2"
            style={{
              background: "color-mix(in srgb, var(--green) 10%, transparent)",
              borderBottom: "1px solid color-mix(in srgb, var(--green) 20%, transparent)",
            }}
          >
            {list.map((a, i) => (
              <div key={`${a.fileName}-${i}`} className="flex items-center gap-2">
                <FileText size={14} style={{ color: "var(--green)", flexShrink: 0 }} />
                <p className="text-[12px] font-semibold truncate" style={{ color: "var(--text-2)" }}>
                  {a.fileName}
                </p>
              </div>
            ))}
          </div>
        )}
        <div className="px-4 py-2.5">{text}</div>
      </div>
    </motion.div>
  );
}

/** Skill offer — when a message matches a skill, ask whether to run it instead
 *  of auto-launching. Two modes:
 *   - "ask"  (keyword classifier, no answer yet): Run vs. "Just answer in chat".
 *   - "also" (after a live brain answer): Run vs. "No thanks" (dismiss). */
function ChatSkillOffer({
  skillName,
  mode = "ask",
  onRun,
  onChat,
  onDismiss,
}: {
  skillName: string;
  mode?: "ask" | "also";
  onRun: () => void;
  onChat?: () => void;
  onDismiss?: () => void;
}) {
  return (
    <div
      className="rounded-lg p-3"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <div className="flex items-start gap-2">
        <Sparkles size={14} style={{ color: "var(--green)", flexShrink: 0, marginTop: 1 }} />
        <p className="text-[13px] leading-relaxed" style={{ color: "var(--text-1)" }}>
          {mode === "also" ? (
            <>
              Want the full <span style={{ fontWeight: 700 }}>{skillName}</span> skill for
              this too? I&apos;ll run it and produce the workpapers — or just carry on in chat.
            </>
          ) : (
            <>
              This looks like a job for the{" "}
              <span style={{ fontWeight: 700 }}>{skillName}</span> skill. Want me to run it,
              or just answer here in chat?
            </>
          )}
        </p>
      </div>
      <div className="flex items-center gap-2 mt-3 flex-wrap">
        <button
          onClick={onRun}
          className="text-[12px] font-semibold px-3 py-1.5 rounded-md cursor-pointer"
          style={{ background: "var(--green)", color: "#fff" }}
        >
          Run {skillName} →
        </button>
        {onChat && (
          <button
            onClick={onChat}
            className="text-[12px] font-semibold px-3 py-1.5 rounded-md cursor-pointer"
            style={{
              background: "var(--bg-primary)",
              color: "var(--text-2)",
              border: "1px solid var(--border)",
            }}
          >
            Just answer in chat
          </button>
        )}
        {onDismiss && (
          <button
            onClick={onDismiss}
            className="text-[12px] font-semibold px-3 py-1.5 rounded-md cursor-pointer"
            style={{
              background: "var(--bg-primary)",
              color: "var(--text-3)",
              border: "1px solid var(--border)",
            }}
          >
            No thanks
          </button>
        )}
      </div>
    </div>
  );
}

function RikoMsg({ children }: { children: React.ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="flex gap-2 mb-5"
    >
      <div className="flex-shrink-0 mt-0.5">
        <RikoMark size={28} mode="idle" />
      </div>
      <div className="flex-1 min-w-0">{children}</div>
    </motion.div>
  );
}

/* ── ThinkingLive — shown WHILE Riko is "thinking" (fake delay).
   Counts up in real-time so the user sees "Analyzing · 0.3s / 0.7s / 1.2s".
   Replaces the old 3-dot typing indicator.
   `label` overrides the default "Analyzing" — used for e.g. "Reading the file…"
   while a paperclip PDF is being uploaded + OCR'd (see plan §MVP-1 UX-redesign). */
function ThinkingLive({ startedAt, label }: { startedAt: number; label?: string }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => {
      setElapsed(Date.now() - startedAt);
    }, 80);
    return () => window.clearInterval(id);
  }, [startedAt]);

  const seconds = (elapsed / 1000).toFixed(1);
  return (
    <RikoMsg>
      <div
        className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-md text-[12px] font-medium"
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border)",
          color: "var(--text-3)",
        }}
      >
        <motion.span
          className="w-1.5 h-1.5 rounded-full flex-shrink-0"
          style={{ background: "var(--green)" }}
          animate={{ opacity: [0.35, 1, 0.35] }}
          transition={{ duration: 1.1, repeat: Infinity, ease: "easeInOut" }}
        />
        <span>{label ?? "Analyzing"}</span>
        <span
          className="tabular-nums"
          style={{ fontFamily: "'Space Grotesk', sans-serif", color: "var(--text-2)" }}
        >
          {seconds}s
        </span>
      </div>
    </RikoMsg>
  );
}

/* ── ThinkingChip (done state) — persists at the top of every
   assistant response as "✨ Analyzed in 1.2s ▸". Expands on click
   to reveal what Riko "looked at" — fake-plausible per intent. */
function ThinkingChip({
  durationMs,
  reasoning,
}: {
  durationMs: number;
  reasoning?: string;
}) {
  const [open, setOpen] = useState(false);
  const seconds = (durationMs / 1000).toFixed(1);
  return (
    <div>
      <button
        type="button"
        onClick={() => reasoning && setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors hover:opacity-80"
        style={{
          background: "color-mix(in srgb, var(--green) 8%, transparent)",
          border: "1px solid color-mix(in srgb, var(--green) 22%, transparent)",
          color: "var(--text-2)",
          cursor: reasoning ? "pointer" : "default",
        }}
        aria-expanded={open}
      >
        <Sparkles size={11} style={{ color: "var(--green)" }} />
        <span>Analyzed in </span>
        <span
          className="tabular-nums"
          style={{ fontFamily: "'Space Grotesk', sans-serif", color: "var(--text-1)" }}
        >
          {seconds}s
        </span>
        {reasoning && (
          open ? <ChevronDown size={11} /> : <ChevronRight size={11} />
        )}
      </button>
      <AnimatePresence initial={false}>
        {open && reasoning && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeInOut" }}
            className="overflow-hidden"
          >
            <div
              className="mt-1.5 px-3 py-2 rounded-md text-[12px] leading-relaxed"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border)",
                color: "var(--text-3)",
              }}
            >
              {reasoning}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ── GeneratedBadge — small "✦ Generated · {intent label}" stamp
   next to the thinking chip, showing what Riko actually produced. */
function GeneratedBadge({ label }: { label: string }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-medium"
      style={{
        background: "color-mix(in srgb, var(--purple) 10%, transparent)",
        border: "1px solid color-mix(in srgb, var(--purple) 25%, transparent)",
        color: "var(--text-2)",
      }}
    >
      <span aria-hidden style={{ color: "var(--purple)" }}>
        ✦
      </span>
      <span style={{ color: "var(--text-4)" }}>Generated ·</span>
      <span style={{ color: "var(--text-1)" }}>{label}</span>
    </span>
  );
}

/* ── ThinkingRow — renders the chip row above an assistant response.
   Aligned with the message body (offset past the avatar) so the
   chips sit where the content would start. */
function ThinkingRow({
  intent,
  durationMs,
}: {
  intent: Intent;
  durationMs: number;
}) {
  // A no-output fallback ("I didn't quite catch that") isn't a produced
  // result — don't stamp it with "Analyzed in Xs" / "Generated ·" chrome.
  if (intent === "unknown") return null;
  return (
    <div className="ml-9 mb-2 flex items-center gap-2 flex-wrap">
      <ThinkingChip durationMs={durationMs} reasoning={INTENT_REASONING[intent]} />
      <GeneratedBadge label={INTENT_LABELS[intent]} />
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   Exchange renderers — one per intent
   ═══════════════════════════════════════════════════════════════ */

/* ── Current ratio (preserved, includes charts) ── */
function ExchangeCurrentRatio({ onFollowup }: { onFollowup: (q: string) => void }) {
  const ca = K.ca;
  const cl = K.cl;
  const ratio = K.cr;

  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-center gap-3 mb-2 flex-wrap">
          <span
            className="text-2xl font-bold"
            style={{ color: "var(--green)", fontFamily: "'Space Grotesk', sans-serif" }}
          >
            Current Ratio: {ratio.toFixed(2)}
          </span>
          <Pill color="var(--green)">Healthy</Pill>
        </div>
        <p className="text-xs mb-3" style={{ color: "var(--text-3)" }}>
          Current assets cover liabilities {ratio.toFixed(1)}x. Above 2.0 is healthy for D2C.
        </p>
        <div className="grid grid-cols-3 gap-2">
          <ChatKpi label="Assets" value={`${fL(ca)}L`} />
          <ChatKpi label="Liabilities" value={`${fL(cl)}L`} />
          <ChatKpi label="Ratio" value={ratio.toFixed(2)} deltaColor="var(--green)" />
        </div>
      </div>

      {/* Composition donut — inline on mobile, moves to Result panel on desktop */}
      <div className="md:hidden">
        <ChatDonut
          title="Current Assets composition"
          data={[
            { label: "Inventory", value: R.stkC, color: "var(--purple)" },
            { label: "Debtors", value: R.debtors, color: "var(--blue)" },
            { label: "Cash", value: R.cash, color: "var(--green)" },
            { label: "Other CA", value: 1410000, color: "var(--text-4)" },
          ]}
          centerValue={`${fL(ca)}L`}
          centerLabel="Total CA"
        />
      </div>

      <Layer color="var(--blue)" icon="📐" title="Calculation">
        <div className="space-y-1">
          <p>CA = Cash ({fL(R.cash)}L) + Debtors ({fL(R.debtors)}L) + Stock ({fL(R.stkC)}L) + Other (14.1L) = {fL(ca)}L</p>
          <p>CL = Creditors ({fL(R.cred)}L) + Provisions ({fL(R.prov)}L) = {fL(cl)}L</p>
          <p className="pt-1 font-semibold" style={{ color: "var(--blue)" }}>
            CR = {fL(ca)}L / {fL(cl)}L = {ratio.toFixed(2)}
          </p>
        </div>
      </Layer>

      <Layer color="var(--yellow)" icon="💡" title="Riko's take">
        <p>
          Inventory at <strong>{fL(R.stkC)}L</strong> is ~83% of current assets. Your{" "}
          <strong>Quick Ratio ({K.qr.toFixed(2)})</strong> tells a different story — if stock
          doesn&apos;t convert fast, liquidity tightens. Review slow-moving SKUs.
        </p>
      </Layer>

      <div className="md:hidden mt-2">
        <ExportBar />
      </div>
      <Chips
        items={["Show quick ratio", "Where is my cash stuck?", "Dead stock SKUs"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Receivables ── */
function ExchangeReceivables({ onFollowup }: { onFollowup: (q: string) => void }) {
  const top5 = RECEIVABLES.slice(0, 5);
  const total = RECEIVABLES.reduce((s, r) => s + r.amount, 0);
  const bucket0_30 = 170000;
  const bucket30_90 = 340000;
  const bucket90_365 = 510000;
  const bucket365 = total - bucket0_30 - bucket30_90 - bucket90_365;

  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-start justify-between mb-3 gap-3">
          <div>
            <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
              Top Receivables
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
              Total outstanding: ₹{(total / 1e7).toFixed(2)}Cr · DSO {K.dso.toFixed(0)} days
            </p>
          </div>
          <Pill color="var(--red)">5 overdue</Pill>
        </div>
        <div className="space-y-2">
          {top5.map((r, i) => (
            <div
              key={r.name}
              className="flex items-center gap-3 rounded-lg px-3 py-2"
              style={{ background: "var(--bg-hover)" }}
            >
              <span
                className="text-xs font-bold w-5 text-center"
                style={{ color: "var(--text-4)" }}
              >
                {i + 1}
              </span>
              <div className="flex-1 min-w-0">
                <p
                  className="text-xs font-medium truncate"
                  style={{ color: "var(--text-1)" }}
                >
                  {r.name}
                </p>
                <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
                  {r.days} days overdue · {r.bills} bills
                </p>
              </div>
              <span
                className="text-sm font-bold flex-shrink-0 tabular-nums"
                style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
              >
                ₹{(r.amount / 1e5).toFixed(1)}L
              </span>
              <button
                className="text-[12px] font-semibold px-2 py-1 rounded-md flex-shrink-0 cursor-pointer"
                style={{
                  background: "var(--bg-hover)",
                  color: "var(--green)",
                  border: "1px solid color-mix(in srgb, var(--green) 30%, transparent)",
                }}
              >
                Remind
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="md:hidden">
        <ChatStackedBar
          title="Aging buckets"
          subtitle={`₹${(total / 1e7).toFixed(2)}Cr receivable across 4 buckets`}
          segments={[
            { label: "0-30d", value: bucket0_30, color: "var(--green)" },
            { label: "30-90d", value: bucket30_90, color: "var(--blue)" },
            { label: "90-365d", value: bucket90_365, color: "var(--yellow)" },
            { label: "365+d", value: bucket365, color: "var(--red)" },
          ]}
        />
      </div>

      <Layer color="var(--green)" icon="💡" title="Recommended action">
        <p>
          Batch-send WhatsApp reminders to all 5 overdue parties — recover up to ₹34L. The
          365+ day bucket (₹{(bucket365 / 1e5).toFixed(1)}L) likely needs write-off review.
        </p>
      </Layer>

      <div className="md:hidden">
        <ExportBar />
      </div>
      <Chips
        items={["Who do I owe?", "Send WhatsApp reminders", "Aging older than 365 days"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Payables ── */
function ExchangePayables({ onFollowup }: { onFollowup: (q: string) => void }) {
  const top5 = PAYABLES.slice(0, 5);
  const total = PAYABLES.reduce((s, p) => s + p.amount, 0);
  const msmeTotal = PAYABLES.filter((p) => p.msme).reduce((s, p) => s + p.amount, 0);

  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-center justify-between mb-3 gap-3">
          <div>
            <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
              Vendors you owe
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
              ₹{(total / 1e7).toFixed(2)}Cr payable · ₹{(msmeTotal / 1e5).toFixed(1)}L MSME
            </p>
          </div>
          <Pill color="var(--orange)">MSME rule: 45d</Pill>
        </div>

        <div className="space-y-2">
          {top5.map((p, i) => (
            <div
              key={p.name}
              className="flex items-center gap-3 rounded-lg px-3 py-2"
              style={{ background: "var(--bg-hover)" }}
            >
              <span
                className="text-xs font-bold w-5 text-center"
                style={{ color: "var(--text-4)" }}
              >
                {i + 1}
              </span>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  <p
                    className="text-xs font-medium truncate"
                    style={{ color: "var(--text-1)" }}
                  >
                    {p.name}
                  </p>
                  {p.msme && (
                    <span
                      className="text-[12px] font-bold px-1 py-0.5 rounded"
                      style={{
                        background: "color-mix(in srgb, var(--orange) 15%, transparent)",
                        color: "var(--orange)",
                      }}
                    >
                      MSME
                    </span>
                  )}
                </div>
                <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
                  {p.days}d aged · {p.category}
                </p>
              </div>
              <span
                className="text-sm font-bold flex-shrink-0 tabular-nums"
                style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
              >
                ₹{(p.amount / 1e5).toFixed(1)}L
              </span>
            </div>
          ))}
        </div>
      </div>

      <Layer color="var(--orange)" icon="⚠️" title="MSME 45-day compliance">
        <p>
          Under the MSME Development Act, payments to registered Micro &amp; Small enterprises
          must clear within 45 days. Delay = disallowance under Section 43B(h) + interest.
        </p>
      </Layer>

      <div className="md:hidden">
        <ExportBar />
      </div>
      <Chips
        items={["Who owes me?", "Cash flow next 6 weeks", "Generate MIS"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── MIS ── */
function ExchangeMIS({ onFollowup }: { onFollowup: (q: string) => void }) {
  const previews = [
    { label: "P&L", icon: "📉" },
    { label: "Balance Sheet", icon: "🏦" },
    { label: "Ratios", icon: "📊" },
    { label: "Receivables", icon: "📋" },
  ];

  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-center gap-2 mb-3">
          <span className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
            MIS Report Ready
          </span>
          <Pill color="var(--blue)">10 sections</Pill>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {previews.map((p) => (
            <div
              key={p.label}
              className="rounded-lg px-3 py-3 flex flex-col items-center gap-1 cursor-pointer"
              style={{ background: "var(--bg-hover)", border: "1px solid var(--border)" }}
            >
              <span className="text-lg">{p.icon}</span>
              <span className="text-[12px] font-medium" style={{ color: "var(--text-3)" }}>
                {p.label}
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className="md:hidden">
        <ExportBar />
      </div>
      <Chips
        items={["Add branding", "Schedule monthly", "Send to CA"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Revenue trend ── */
function ExchangeRevenueTrend({ onFollowup }: { onFollowup: (q: string) => void }) {
  const maxIdx = R.ms.reduce((m, v, i) => (v > R.ms[m] ? i : m), 0);
  const minIdx = R.ms.reduce((m, v, i) => (v < R.ms[m] ? i : m), 0);

  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-center justify-between gap-3 mb-2 flex-wrap">
          <div>
            <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
              FY{" "}
              {new Date().getFullYear() - 1}-{String(new Date().getFullYear()).slice(-2)}{" "}
              revenue
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
              Total: ₹{(R.rev / 1e7).toFixed(2)}Cr · YoY {K.yoy.toFixed(0)}%
            </p>
          </div>
          <Pill color={K.yoy >= 0 ? "var(--green)" : "var(--red)"}>
            {K.yoy >= 0 ? "↑" : "↓"} {Math.abs(K.yoy).toFixed(0)}% YoY
          </Pill>
        </div>
      </div>

      <div className="md:hidden">
        <ChatLineChart
          title="Monthly revenue"
          data={MONTHS.map((m, i) => ({ x: m, y: R.ms[i] }))}
          color="var(--green)"
          highlight={{
            index: maxIdx,
            label: `${MONTHS[maxIdx]} ₹${fL(R.ms[maxIdx])}L`,
          }}
        />
      </div>

      <Layer color="var(--yellow)" icon="💡" title="Riko's take">
        <p>
          Best month was <strong>{MONTHS[maxIdx]}</strong> (₹{fL(R.ms[maxIdx])}L), worst{" "}
          <strong>{MONTHS[minIdx]}</strong> (₹{fL(R.ms[minIdx])}L). The{" "}
          <strong>{Math.abs(K.yoy).toFixed(0)}% YoY decline</strong> is driven by
          marketplace returns (Amazon 32%) and inventory issues. Focus on D2C channel
          which is growing fastest.
        </p>
      </Layer>

      <div className="md:hidden">
        <ExportBar />
      </div>
      <Chips
        items={[
          "Top customers this year",
          "Why am I losing money?",
          "Returns by channel",
        ]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Cash flow forecast ── */
function ExchangeCashFlow({ onFollowup }: { onFollowup: (q: string) => void }) {
  const base = CASH_FORECAST_SCENARIOS[0];
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-center justify-between gap-3 mb-2 flex-wrap">
          <div>
            <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
              Next 6 weeks cash forecast
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
              Based on confirmed invoices + recurring expenses
            </p>
          </div>
          <Pill color="var(--red)">Cash negative by W4</Pill>
        </div>
      </div>

      <div className="md:hidden">
        <ChatForecastChart title="Inflow vs outflow · running balance" weeks={CASH_FORECAST_WEEKS} />
      </div>

      <div
        className="rounded-md p-4 my-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <p className="text-xs font-bold mb-2" style={{ color: "var(--text-1)" }}>
          What changes the outcome
        </p>
        <div className="space-y-1.5">
          {CASH_FORECAST_SCENARIOS.map((s) => (
            <div
              key={s.label}
              className="flex items-center justify-between text-[12px] gap-2"
            >
              <span style={{ color: "var(--text-3)" }}>{s.label}</span>
              <div className="flex items-center gap-2">
                <span
                  className="tabular-nums font-semibold"
                  style={{ color: s.color, fontFamily: "'Space Grotesk', sans-serif" }}
                >
                  {s.runwayDays}d runway
                </span>
                <span
                  className="text-[12px] px-1.5 py-0.5 rounded tabular-nums"
                  style={{
                    background: `color-mix(in srgb, ${s.color} 10%, transparent)`,
                    color: s.color,
                  }}
                >
                  ₹{(s.endCash30d / 1e5).toFixed(1)}L @ 30d
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <Layer color="var(--red)" icon="⚠️" title="Critical">
        <p>
          Base case: you run out of cash by <strong>W4 (May 9-15)</strong>. Chasing Nykaa
          (₹12.6L outstanding) alone would extend runway to{" "}
          <strong>{CASH_FORECAST_SCENARIOS[1].runwayDays} days</strong> — {base.runwayDays}
          → {CASH_FORECAST_SCENARIOS[1].runwayDays}.
        </p>
      </Layer>

      <div className="md:hidden">
        <ExportBar />
      </div>
      <Chips
        items={["Who owes me?", "Cut marketing 30%", "Show runway gauge"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Runway gauge ── */
function ExchangeRunway({ onFollowup }: { onFollowup: (q: string) => void }) {
  const months = R.cash / K.burn;
  const days = Math.round(months * 30);
  const dangerColor = days < 30 ? "var(--red)" : "var(--yellow)";
  return (
    <RikoMsg>
      {/* Mobile: full hero with gauge + KPI grid */}
      <div
        className="md:hidden rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-center gap-4">
          <Gauge
            value={Math.min(days, 180)}
            min={0}
            max={180}
            thresholds={{ red: 30, yellow: 90 }}
            size={140}
            label="days"
          />
          <div className="flex-1">
            <p
              className="text-3xl font-bold"
              style={{ color: dangerColor, fontFamily: "'Space Grotesk', sans-serif" }}
            >
              {days} days
            </p>
            <p className="text-xs mb-2" style={{ color: "var(--text-3)" }}>
              At current burn rate of ₹{fL(K.burn)}L/month
            </p>
            <div className="grid grid-cols-2 gap-2">
              <ChatKpi label="Cash" value={`₹${fL(R.cash)}L`} />
              <ChatKpi label="Burn/mo" value={`₹${fL(K.burn)}L`} deltaColor="var(--red)" />
            </div>
          </div>
        </div>
      </div>

      {/* Desktop: compact summary (gauge + KPIs live in Result panel) */}
      <div
        className="hidden md:block rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <p className="text-[12px] uppercase tracking-wider font-medium" style={{ color: "var(--text-4)" }}>
          Cash runway
        </p>
        <p
          className="text-3xl font-bold leading-none mt-1"
          style={{ color: dangerColor, fontFamily: "'Space Grotesk', sans-serif" }}
        >
          {days} days
        </p>
        <p className="text-xs mt-1.5" style={{ color: "var(--text-3)" }}>
          At current burn of ₹{fL(K.burn)}L/month · see full breakdown →
        </p>
      </div>

      <Layer color="var(--red)" icon="🚨" title="This is urgent">
        <p>
          You have {days} days of cash. The actions that extend runway fastest: (1) collect
          Nykaa ₹12.6L, (2) file ITC refund ₹4.6L, (3) cut marketing 30%. Combined = ~60+
          days added.
        </p>
      </Layer>

      <div className="md:hidden">
        <ExportBar />
      </div>
      <Chips
        items={["Show cash forecast", "Who owes me?", "Cut costs ideas"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Expense breakdown ── */
function ExchangeExpenses({ onFollowup }: { onFollowup: (q: string) => void }) {
  const totalExp =
    R.mkt + R.emp + R.cac + R.ful + R.orc + R.ovh + R.interest + R.cogs;
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <p className="text-sm font-bold mb-1" style={{ color: "var(--text-1)" }}>
          Where your money goes
        </p>
        <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
          Total spend this FY: ₹{(totalExp / 1e7).toFixed(2)}Cr
        </p>
      </div>

      <div className="md:hidden space-y-2">
        <ChatDonut
          title="Expense composition"
          data={[
            { label: "Marketing", value: R.mkt, color: "var(--red)" },
            { label: "Employees", value: R.emp, color: "var(--blue)" },
            { label: "CAC", value: R.cac, color: "var(--orange)" },
            { label: "COGS", value: R.cogs, color: "var(--purple)" },
            { label: "Fulfilment", value: R.ful, color: "var(--yellow)" },
            { label: "Overheads", value: R.ovh + R.orc, color: "var(--text-4)" },
          ]}
          centerValue={`₹${(totalExp / 1e7).toFixed(1)}Cr`}
          centerLabel="Total"
        />

        <ChatBarChart
          title="Top expense categories"
          data={[
            { label: "Marketing", value: R.mkt, color: "var(--red)" },
            { label: "Employees", value: R.emp, color: "var(--blue)" },
            { label: "CAC", value: R.cac, color: "var(--orange)" },
            { label: "COGS", value: R.cogs, color: "var(--purple)" },
            { label: "Fulfilment", value: R.ful, color: "var(--yellow)" },
          ]}
        />
      </div>

      <Layer color="var(--yellow)" icon="💡" title="Riko's take">
        <p>
          Marketing (₹{(R.mkt / 1e7).toFixed(2)}Cr) + CAC (₹{(R.cac / 1e7).toFixed(2)}Cr)
          = <strong>₹{((R.mkt + R.cac) / 1e7).toFixed(2)}Cr</strong> on customer acquisition —
          larger than your gross profit. If you cut 30% here, you save ~₹
          {(((R.mkt + R.cac) * 0.3) / 1e5).toFixed(1)}L/mo and buy months of runway.
        </p>
      </Layer>

      <div className="md:hidden">
        <ExportBar />
      </div>
      <Chips
        items={["Show P&L waterfall", "Cash flow forecast", "Dead stock"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── P&L waterfall ── */
function ExchangeWaterfall({ onFollowup }: { onFollowup: (q: string) => void }) {
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
          P&amp;L waterfall
        </p>
        <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
          Revenue → EBITDA: how each cost eats into profit
        </p>
      </div>
      <div className="md:hidden">
        <ChatWaterfall data={WATERFALL} />
      </div>
      <Layer color="var(--red)" icon="💡" title="Why you're losing money">
        <p>
          Gross profit is healthy (82.5%) but operating costs are{" "}
          <strong>₹{(R.indExp / 1e7).toFixed(2)}Cr</strong> against GP of ₹
          {(R.gp / 1e7).toFixed(2)}Cr. Marketing + CAC alone exceed GP. EBITDA burn is ₹
          {fL(K.burn)}L/mo.
        </p>
      </Layer>
      <div className="md:hidden">
        <ExportBar />
      </div>
      <Chips
        items={["Where can I cut costs?", "Expense breakdown", "Cash forecast"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── GST reconciliation (inline widget!) ── */
function ExchangeGstRecon({ onFollowup }: { onFollowup: (q: string) => void }) {
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
          Reconciling Tally purchases with GSTR-2B
        </p>
        <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
          {RECONCILIATION.totalTallyInvoices} Tally invoices · {RECONCILIATION.totalPortalInvoices}{" "}
          on portal · Last run {RECONCILIATION.lastRunAt}
        </p>
      </div>

      <div className="md:hidden">
        <ChatGstRecon period={RECONCILIATION.period} />
      </div>

      <Chips
        items={[
          "How's my GST health?",
          "Generate GSTR-3B",
          "Excess ITC — how to claim?",
        ]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── GST health — reflects INFINI's compliance rating verbatim ── */
function ExchangeGstHealth({ onFollowup }: { onFollowup: (q: string) => void }) {
  const rating = GST_HEALTH.complianceRating;
  const ratingColor =
    rating === "A+" || rating === "A" ? "var(--green)"
    : rating === "B"                   ? "var(--blue)"
    : rating === "C"                   ? "var(--yellow)"
    :                                    "var(--red)";
  return (
    <RikoMsg>
      {/* Mobile: compliance rating badge + 4-row metric list */}
      <div
        className="md:hidden rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-center gap-4">
          <div
            className="flex flex-col items-center justify-center rounded-full flex-shrink-0"
            style={{
              width: 100,
              height: 100,
              background: `color-mix(in srgb, ${ratingColor} 14%, transparent)`,
              border: `3px solid ${ratingColor}`,
            }}
          >
            <span
              className="text-4xl font-bold leading-none"
              style={{ color: ratingColor, fontFamily: "'Space Grotesk', sans-serif" }}
            >
              {rating}
            </span>
            <span className="text-[12px] uppercase tracking-wider mt-1" style={{ color: "var(--text-4)" }}>
              rating
            </span>
          </div>
          <div className="flex-1 space-y-1.5">
            <div className="flex items-center justify-between text-[12px]">
              <span style={{ color: "var(--text-3)" }}>Filing streak</span>
              <span
                className="font-bold tabular-nums"
                style={{ color: "var(--green)", fontFamily: "'Space Grotesk', sans-serif" }}
              >
                {GST_HEALTH.filingStreak} months
              </span>
            </div>
            <div className="flex items-center justify-between text-[12px]">
              <span style={{ color: "var(--text-3)" }}>Avg days early</span>
              <span
                className="font-bold tabular-nums"
                style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
              >
                {GST_HEALTH.avgDaysBeforeDue} days
              </span>
            </div>
            <div className="flex items-center justify-between text-[12px]">
              <span style={{ color: "var(--text-3)" }}>ITC match rate</span>
              <span
                className="font-bold tabular-nums"
                style={{ color: "var(--blue)", fontFamily: "'Space Grotesk', sans-serif" }}
              >
                {GST_HEALTH.itcMatchRate}%
              </span>
            </div>
            <div className="flex items-center justify-between text-[12px]">
              <span style={{ color: "var(--text-3)" }}>Excess ITC unclaimed</span>
              <span
                className="font-bold tabular-nums"
                style={{
                  color: "var(--yellow)",
                  fontFamily: "'Space Grotesk', sans-serif",
                }}
              >
                ₹{(GST_HEALTH.excessItcUnclaimed / 1e5).toFixed(1)}L
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Desktop: compact summary */}
      <div
        className="hidden md:block rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <p className="text-[12px] uppercase tracking-wider font-medium" style={{ color: "var(--text-4)" }}>
          Compliance rating · from INFINI
        </p>
        <p
          className="text-3xl font-bold leading-none mt-1"
          style={{ color: ratingColor, fontFamily: "'Space Grotesk', sans-serif" }}
        >
          {rating}
        </p>
        <p className="text-xs mt-1.5" style={{ color: "var(--text-3)" }}>
          {GST_HEALTH.filingStreak}-month filing streak · ₹
          {(GST_HEALTH.excessItcUnclaimed / 1e5).toFixed(1)}L ITC to refund
        </p>
      </div>

      <Layer color="var(--yellow)" icon="💡" title="One thing to fix">
        <p>
          You have <strong>₹{(GST_HEALTH.excessItcUnclaimed / 1e5).toFixed(1)}L</strong> of
          unused ITC. File an <strong>RFD-01</strong> refund application after your next
          3B — this lands cash in your bank in 60-90 days.
        </p>
      </Layer>

      <div className="md:hidden">
        <ExportBar />
      </div>
      <Chips
        items={["Reconcile March 2B", "Generate GSTR-3B", "ITC refund process"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Top customers ── */
function ExchangeTopCustomers({ onFollowup }: { onFollowup: (q: string) => void }) {
  const top = TOP_CUSTOMERS.slice(0, 8);
  const total = TOP_CUSTOMERS.reduce((s, c) => s + c.revenue, 0);
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
          Top customers by revenue
        </p>
        <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
          Top 10 = ₹{(total / 1e7).toFixed(2)}Cr of ₹{(R.rev / 1e7).toFixed(2)}Cr total revenue
        </p>
      </div>

      <div className="md:hidden">
        <ChatBarChart
          data={top.map((c) => ({
            label: c.name,
            value: c.revenue,
            color:
              c.channel === "Marketplace"
                ? "var(--blue)"
                : c.channel === "D2C"
                ? "var(--green)"
                : "var(--purple)",
            caption: `${c.orders} orders · LTV ₹${(c.ltv / 1e5).toFixed(1)}L · ${c.channel}`,
          }))}
        />
      </div>

      <Layer color="var(--green)" icon="💡" title="Riko's take">
        <p>
          <strong>Nykaa + Amazon + Website D2C</strong> = ~70% of revenue. Website D2C has the
          highest LTV (₹{(TOP_CUSTOMERS[3].ltv / 1e5).toFixed(1)}L) and lowest return rate
          (5.7%) — double down here.
        </p>
      </Layer>

      <div className="md:hidden">
        <ExportBar />
      </div>
      <Chips
        items={["Returns by channel", "Revenue trend", "Biggest receivables"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Health score ── */
function ExchangeHealthScore({ onFollowup }: { onFollowup: (q: string) => void }) {
  const avg =
    HEALTH_SCORES.reduce((s, h) => s + h.score, 0) / HEALTH_SCORES.length;
  const scoreColor =
    avg < 40 ? "var(--red)" : avg < 70 ? "var(--yellow)" : "var(--green)";
  const weakest = HEALTH_SCORES.reduce((w, h) => (h.score < w.score ? h : w));
  return (
    <RikoMsg>
      {/* Mobile: full gauge + 4 dimension bars */}
      <div
        className="md:hidden rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-center gap-4 mb-3">
          <Gauge
            value={avg}
            min={0}
            max={100}
            thresholds={{ red: 40, yellow: 70 }}
            size={120}
            label="Overall"
          />
          <div className="flex-1 space-y-2">
            {HEALTH_SCORES.map((h) => (
              <div key={h.label}>
                <div className="flex justify-between text-[12px] mb-0.5">
                  <span style={{ color: "var(--text-2)" }}>{h.label}</span>
                  <span
                    className="tabular-nums font-bold"
                    style={{ color: h.color, fontFamily: "'Space Grotesk', sans-serif" }}
                  >
                    {h.score}
                  </span>
                </div>
                <div
                  className="h-1.5 rounded-full overflow-hidden"
                  style={{ background: "var(--bg-hover)" }}
                >
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${h.score}%` }}
                    transition={{ duration: 0.6 }}
                    className="h-full rounded-full"
                    style={{ background: h.color }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Desktop: compact summary (full gauge + bars in Result panel) */}
      <div
        className="hidden md:block rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <p className="text-[12px] uppercase tracking-wider font-medium" style={{ color: "var(--text-4)" }}>
          Business health
        </p>
        <p
          className="text-3xl font-bold leading-none mt-1"
          style={{ color: scoreColor, fontFamily: "'Space Grotesk', sans-serif" }}
        >
          {avg.toFixed(0)}<span className="text-lg" style={{ color: "var(--text-4)" }}>/100</span>
        </p>
        <p className="text-xs mt-1.5" style={{ color: "var(--text-3)" }}>
          Weakest dimension:{" "}
          <span style={{ color: weakest.color, fontWeight: 600 }}>
            {weakest.label} ({weakest.score})
          </span>
        </p>
      </div>

      <Layer color="var(--red)" icon="💡" title="Growth is your biggest weakness">
        <p>
          Growth (15/100) is dragging the score. Revenue is down{" "}
          <strong>{Math.abs(K.yoy).toFixed(0)}% YoY</strong>. Focus on the Website D2C
          channel (+95%) to rebuild momentum.
        </p>
      </Layer>

      <div className="md:hidden">
        <ExportBar />
      </div>
      <Chips
        items={["Revenue trend", "Cash runway", "Top customers"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Dead stock ── */
function ExchangeDeadStock({ onFollowup }: { onFollowup: (q: string) => void }) {
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-center justify-between gap-3 mb-1 flex-wrap">
          <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
            Dead stock
          </p>
          <Pill color="var(--red)">
            {DEAD_STOCK_SUMMARY.pctOfInventory.toFixed(1)}% of inventory
          </Pill>
        </div>
        <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
          {DEAD_STOCK_SUMMARY.totalSkus} SKUs · ₹
          {(DEAD_STOCK_SUMMARY.totalValue / 1e5).toFixed(1)}L locked · avg age{" "}
          {DEAD_STOCK_SUMMARY.avgAge} months
        </p>
      </div>

      <div className="md:hidden space-y-2">
        <ChatDonut
          title="By category"
          data={DEAD_STOCK_SUMMARY.categoryBreakdown.map((c, i) => ({
            label: c.category,
            value: c.value,
            color: ["var(--red)", "var(--orange)", "var(--yellow)"][i],
          }))}
          centerValue={`₹${(DEAD_STOCK_SUMMARY.totalValue / 1e5).toFixed(1)}L`}
          centerLabel="Locked"
        />

        <ChatBarChart
          title="Top 5 dead SKUs"
          data={DEAD_STOCK.slice(0, 5).map((s) => ({
            label: s.name,
            value: s.value,
            color: "var(--red)",
            caption: `${s.qty} units · last sold ${s.lastSold}`,
          }))}
        />
      </div>

      <Layer color="var(--green)" icon="💡" title="Cash recovery play">
        <p>
          Liquidating even <strong>50%</strong> of dead stock at 40% off would unlock ~₹
          {((DEAD_STOCK_SUMMARY.totalValue * 0.5 * 0.6) / 1e5).toFixed(1)}L of cash and free
          warehouse space.
        </p>
      </Layer>

      <div className="md:hidden">
        <ExportBar />
      </div>
      <Chips
        items={[
          "Show inventory health",
          "Cash flow impact",
          "Returns by channel",
        ]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Returns ── */
function ExchangeReturns({ onFollowup }: { onFollowup: (q: string) => void }) {
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-center justify-between gap-3 mb-1 flex-wrap">
          <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
            Returns &amp; refunds
          </p>
          <Pill color="var(--red)">{RETURNS_SUMMARY.returnRate.toFixed(1)}% of gross</Pill>
        </div>
        <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
          ₹{(RETURNS_SUMMARY.totalReturns / 1e7).toFixed(2)}Cr returned ·{" "}
          {RETURNS_SUMMARY.returnCount} orders · trending{" "}
          {RETURNS_SUMMARY.trendDirection} {RETURNS_SUMMARY.trendPct}%
        </p>
      </div>

      <div className="md:hidden">
        <ChatBarChart
          title="Return rate by channel"
          data={RETURNS_BY_CHANNEL.map((c) => ({
            label: c.channel,
            value: c.returns,
            color:
              c.rate > 20
                ? "var(--red)"
                : c.rate > 10
                ? "var(--orange)"
                : "var(--yellow)",
            caption: `${c.rate.toFixed(1)}% rate · ${c.count} credit notes`,
          }))}
        />
      </div>

      <Layer color="var(--red)" icon="💡" title="Amazon vs D2C gap">
        <p>
          Amazon has a <strong>32.5%</strong> return rate — 5.7× your Website D2C channel (5.7%).
          Returns by channel are grouped from credit notes on the sales ledger.
        </p>
      </Layer>

      <div className="md:hidden">
        <ExportBar />
      </div>
      <Chips
        items={["Top returned SKUs", "Dead stock", "Top customers"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Cohort retention ── */
function ExchangeCohortRetention({ onFollowup }: { onFollowup: (q: string) => void }) {
  // Approximate repeat rate: how much of the earliest cohort is still active now.
  const oldest = COHORT_RETENTION[0];
  const stillActive = oldest.retention[oldest.retention.length - 1];
  const avgQ2Retention =
    COHORT_RETENTION
      .filter((c) => c.retention.length >= 2)
      .reduce((s, c) => s + c.retention[1], 0) /
    COHORT_RETENTION.filter((c) => c.retention.length >= 2).length;

  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
              Customer retention cohorts
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
              {COHORT_RETENTION.length} quarterly cohorts · avg Q2 retention{" "}
              {avgQ2Retention.toFixed(0)}%
            </p>
          </div>
          <Pill color="var(--blue)">{stillActive}% of FY23 Q1 still active</Pill>
        </div>
      </div>

      <Layer color="var(--yellow)" icon="💡" title="Riko's take">
        <p>
          Q2 retention improved from <strong>68%</strong> (FY23 Q1) to{" "}
          <strong>82%</strong> (FY24 Q2) — product is getting stickier. But
          long-tail retention (Q8) is only <strong>{stillActive}%</strong>.
          Subscription or refill-reminder WhatsApp flow could unlock the dormant
          half.
        </p>
      </Layer>

      <Chips
        items={["Top customers by LTV", "Customer LTV scatter", "Revenue trend"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Money flow (animated particle stream) ── */
function ExchangeMoneyFlow({ onFollowup }: { onFollowup: (q: string) => void }) {
  const leakAmount = R.mkt + R.cac;
  const leakPct = (leakAmount / R.indExp) * 100;
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
          Where your money flows
        </p>
        <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
          Revenue → expense buckets · particle density tracks rupee volume · Marketing &amp; CAC glow brightest
        </p>
      </div>

      {/* The money machine — animated SVG, runs on both mobile & desktop */}
      <div
        className="rounded-md mb-2 overflow-hidden"
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border)",
          padding: "12px 8px",
        }}
      >
        <MoneyMachineFlow height={320} />
      </div>

      {/* Read-out strip — every ₹100 of revenue */}
      <div
        className="rounded-md p-3 mb-2 text-[12px] flex flex-wrap items-center gap-x-3 gap-y-1"
        style={{
          background: "color-mix(in srgb, var(--bg-surface) 60%, transparent)",
          border: "1px solid var(--border)",
          color: "var(--text-3)",
          fontFamily: "'Space Grotesk', sans-serif",
        }}
      >
        <span style={{ color: "var(--text-4)", textTransform: "uppercase", letterSpacing: "0.06em", fontSize: 9 }}>
          Every ₹100 of revenue
        </span>
        <span>
          ₹100 in →{" "}
          <span style={{ color: "#94A3B8" }}>₹{((R.cogs / R.rev) * 100).toFixed(0)} COGS</span>{" "}
          ·{" "}
          <span style={{ color: "#EF4444", fontWeight: 700 }}>
            ₹{((R.mkt / R.rev) * 100).toFixed(0)} Marketing
          </span>{" "}
          ·{" "}
          <span style={{ color: "#F97316", fontWeight: 700 }}>
            ₹{((R.cac / R.rev) * 100).toFixed(0)} CAC
          </span>{" "}
          ·{" "}
          <span style={{ color: "#A78BFA" }}>₹{((R.emp / R.rev) * 100).toFixed(0)} Employees</span>{" "}
          ·{" "}
          <span style={{ color: "#EAB308" }}>₹{((R.ful / R.rev) * 100).toFixed(0)} Fulfilment</span>{" "}
          ·{" "}
          <span style={{ color: "#64748B" }}>
            ₹{(((R.ovh + R.orc) / R.rev) * 100).toFixed(0)} Overheads
          </span>{" "}
          ={" "}
          <span style={{ color: "#EF4444", fontWeight: 700 }}>
            −₹{((Math.abs(R.ebitda) / R.rev) * 100).toFixed(0)} loss
          </span>
        </span>
      </div>

      <Layer color="var(--red)" icon="💡" title="Riko's take">
        <p>
          Marketing + CAC together are the thickest outflow at{" "}
          <strong>₹{(leakAmount / 1e7).toFixed(2)}Cr</strong> — {leakPct.toFixed(0)}% of total spend.
          That&apos;s the single biggest lever for getting to profitability. Cut CAC 30% and halve
          Marketing → you&apos;re cash-flow neutral.
        </p>
      </Layer>

      <Chips
        items={[
          `Halve Marketing → +₹${(R.mkt / 2 / 1e7).toFixed(2)}Cr to EBITDA`,
          `Cut CAC 30% → +₹${((R.cac * 0.3) / 1e5).toFixed(0)}L`,
          "P&L waterfall",
          "Cash runway",
        ]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Customer LTV scatter ── */
function ExchangeCustomerLtv({ onFollowup }: { onFollowup: (q: string) => void }) {
  const top = TOP_CUSTOMERS.slice(0, 5);
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
              Customer LTV vs recency
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
              Each dot = one customer · size = order count · color = channel
            </p>
          </div>
          <Pill color="var(--green)">
            Top LTV: ₹{(top[0].ltv / 1e5).toFixed(1)}L
          </Pill>
        </div>
      </div>

      <Layer color="var(--yellow)" icon="💡" title="Riko's take">
        <p>
          Amazon has the highest LTV customer (₹
          {(TOP_CUSTOMERS[1].ltv / 1e5).toFixed(1)}L, 298 orders) but their
          return rate is 32%. Website D2C has lower LTV per customer but better
          margins and repeat rate — double down on D2C marketing.
        </p>
      </Layer>

      <Chips
        items={["Cohort retention", "Top customers by revenue", "Returns by channel"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Cyclic transactions (round-trip flag) ── */
function ExchangeCyclicTransactions({ onFollowup }: { onFollowup: (q: string) => void }) {
  const highSev = CYCLIC_TRANSACTIONS.filter((c) => c.severity === "high").length;
  const totalSales = CYCLIC_TRANSACTIONS.reduce((s, c) => s + c.totalSales, 0);
  const totalPurchases = CYCLIC_TRANSACTIONS.reduce((s, c) => s + c.totalPurchases, 0);
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
              Cyclic transactions (round-trip flag)
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
              {CYCLIC_TRANSACTIONS.length} parties appear as BOTH customer and supplier · {highSev} high severity
            </p>
          </div>
          <Pill color={highSev > 0 ? "var(--red)" : "var(--yellow)"}>
            ₹{(Math.min(totalSales, totalPurchases) / 1e5).toFixed(1)}L at risk
          </Pill>
        </div>
      </div>

      <Layer color="var(--red)" icon="⚠️" title="Why this matters">
        <p>
          When the same PAN is both customer and supplier, the tax officer
          flags it as potential round-tripping. <strong>Patel Traders</strong>{" "}
          is 70% cycled (purchases nearly match sales). Explain this with
          genuine business rationale before GST scrutiny — or restructure.
        </p>
      </Layer>

      <Chips
        items={["Related party transactions", "Biggest receivables", "Top suppliers"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Related-party transactions ── */
function ExchangeRelatedParty({ onFollowup }: { onFollowup: (q: string) => void }) {
  const salesTotal = RELATED_PARTY_SALES.reduce((s, r) => s + r.invoiceValue, 0);
  const purchTotal = RELATED_PARTY_PURCHASES.reduce((s, r) => s + r.invoiceValue, 0);
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
              Related-party transactions
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
              Sales ₹{(salesTotal / 1e5).toFixed(1)}L · Purchases ₹{(purchTotal / 1e5).toFixed(1)}L · {RELATED_PARTY_SALES.length + RELATED_PARTY_PURCHASES.length} parties flagged
            </p>
          </div>
          <Pill color="var(--orange)">Section 40A(2)</Pill>
        </div>
      </div>

      <Layer color="var(--yellow)" icon="💡" title="Compliance angle">
        <p>
          Related-party transactions must be at arm&apos;s-length or face
          Section 40A(2) disallowance. Keep: (1) third-party price benchmarks
          for each SKU sold to sister concerns, (2) a signed transfer-pricing
          policy, (3) board minutes documenting the commercial rationale.
        </p>
      </Layer>

      <Chips
        items={["Cyclic transactions", "Top customers", "Biggest payables"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Recurring revenue quality ── */
function ExchangeRecurringRevenue({ onFollowup }: { onFollowup: (q: string) => void }) {
  const r = RECURRING_REVENUE;
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
              Recurring revenue quality
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
              ₹{(r.recurringRevenue / 1e7).toFixed(2)}Cr of ₹{(r.totalRevenue / 1e7).toFixed(2)}Cr total · {r.recurringPartyCount} of {r.totalCustomerCount} customers repeat
            </p>
          </div>
          <Pill color={r.recurringPct > 80 ? "var(--green)" : "var(--yellow)"}>
            {r.recurringPct.toFixed(0)}% recurring
          </Pill>
        </div>
      </div>

      <Layer color="var(--green)" icon="💡" title="Why this is your best metric">
        <p>
          <strong>{r.recurringPct.toFixed(0)}% recurring revenue</strong> is
          excellent — the business is sticky. {r.newCustomerCount} new customers
          acquired this FY, {r.lostCustomerCount} lost. Net customer growth:{" "}
          <strong>+{r.newCustomerCount - r.lostCustomerCount}</strong>. The
          monthly mix shows repeat % climbing from 68% (Apr) → 92% (Dec) —
          product-market fit is improving.
        </p>
      </Layer>

      <Chips
        items={["Cohort retention", "Top customers", "Customer LTV scatter"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── HSN-wise sales ── */
function ExchangeHsnWise({ onFollowup }: { onFollowup: (q: string) => void }) {
  const totalTaxable = HSN_WISE_SALES.reduce((s, h) => s + h.taxableValue, 0);
  const topHsn = HSN_WISE_SALES[0];
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
              Sales by HSN code
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
              {HSN_WISE_SALES.length} HSN codes · ₹{(totalTaxable / 1e7).toFixed(2)}Cr taxable · GSTR-1 Table 12 summary
            </p>
          </div>
          <Pill color="var(--purple)">HSN</Pill>
        </div>
      </div>

      <Layer color="var(--yellow)" icon="💡" title="Riko's take">
        <p>
          Top HSN is <strong>{topHsn.hsn}</strong> ({topHsn.particulars}) at ₹
          {(topHsn.taxableValue / 1e7).toFixed(2)}Cr —{" "}
          {((topHsn.taxableValue / totalTaxable) * 100).toFixed(0)}% of taxable
          turnover. For GSTR-1 Table 12, the GST portal requires HSN summary
          for all B2B invoices when turnover {">"} ₹5Cr. You&apos;re already compliant.
        </p>
      </Layer>

      <Chips
        items={["State-wise sales", "Top customers", "GST 2B reconciliation"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── State-wise sales ── */
function ExchangeStateWise({ onFollowup }: { onFollowup: (q: string) => void }) {
  const total = STATE_WISE_SALES.reduce((s, st) => s + st.taxableValue, 0);
  const top3 = STATE_WISE_SALES.slice(0, 3);
  const top3Share = (top3.reduce((s, st) => s + st.taxableValue, 0) / total) * 100;
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
              Sales by state
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
              {STATE_WISE_SALES.length} states with material volume · ₹{(total / 1e7).toFixed(2)}Cr taxable
            </p>
          </div>
          <Pill color="var(--blue)">{top3Share.toFixed(0)}% in top 3</Pill>
        </div>
      </div>

      <Layer color="var(--yellow)" icon="💡" title="Riko's take">
        <p>
          {top3[0].state}, {top3[1].state}, and {top3[2].state} drive{" "}
          <strong>{top3Share.toFixed(0)}%</strong> of taxable sales. If you&apos;re
          paying IGST on all interstate shipments, consider registering in a
          consumption state (UP or Haryana) to collect CGST+SGST locally and
          cut your interstate share.
        </p>
      </Layer>

      <Chips
        items={["HSN-wise sales", "Top customers", "Returns by channel"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Filing delay calendar ── */
function ExchangeFilingDelay({ onFollowup }: { onFollowup: (q: string) => void }) {
  const onTimePct = (FILING_STATS.onTimeMonths / FILING_STATS.totalMonthsTracked) * 100;
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
              Filing delay calendar (24 months)
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
              {FILING_STATS.onTimeMonths} of {FILING_STATS.totalMonthsTracked} filings on time · best streak {FILING_STATS.maxStreakMonths} months
            </p>
          </div>
          <Pill color={onTimePct > 90 ? "var(--green)" : onTimePct > 75 ? "var(--yellow)" : "var(--red)"}>
            {onTimePct.toFixed(0)}% on time
          </Pill>
        </div>
      </div>

      <Layer color="var(--yellow)" icon="💡" title="Late pattern">
        <p>
          Average delay when late: <strong>{FILING_STATS.avgDelayWhenLate.toFixed(1)} days</strong>.
          Most slippages are in GSTR-3B not GSTR-1 — the filing happens once
          you have cash to pay the liability. Consider setting a reminder on
          the 15th of every month to prepare 3B even before funds are
          available — you can file with zero-cash-pay if ITC covers the
          liability.
        </p>
      </Layer>

      <Chips
        items={["GST Health score", "Reconcile March 2B", "Generate GSTR-3B"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Create entry (Tally write-back from chat) ──────────────
   User says "Create sales invoice to Nykaa for ₹12.6L" → Riko parses,
   drafts a voucher, and shows this inline card with "open in Entries".
   The first pending entry in ENTRIES is used as the fake-drafted result. */
function ExchangeCreateEntry({ onFollowup }: { onFollowup: (q: string) => void }) {
  // Pick the first pending sales entry as the "just-drafted" one for demo.
  const drafted = ENTRIES.find((e) => e.state === "pending" && e.source === "chat")
    ?? ENTRIES.find((e) => e.state === "pending")
    ?? ENTRIES[0];
  const typeLabel = ENTRY_TYPE_LABELS[drafted.type];
  const approverLabelFor = (req: string) => ({
    any: "any approver",
    accounts: "Accounts team",
    "accounts-head": "Accounts Head",
    admin: "Admin",
  } as const)[req as "any" | "accounts" | "accounts-head" | "admin"] ?? req;
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{
          background: "color-mix(in srgb, var(--green) 8%, var(--bg-surface))",
          border: "1px solid color-mix(in srgb, var(--green) 25%, transparent)",
        }}
      >
        <div className="flex items-center gap-2 mb-2 flex-wrap">
          <span
            className="text-[12px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded"
            style={{
              background: "var(--bg-hover)",
              color: "var(--green)",
            }}
          >
            ✦ Drafted
          </span>
          <span className="text-xs font-semibold" style={{ color: "var(--text-1)" }}>
            {typeLabel}
          </span>
          <span style={{ color: "var(--text-4)" }}>·</span>
          <span className="text-[12px]" style={{ color: "var(--text-3)" }}>
            Not yet in Tally
          </span>
        </div>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
              {drafted.partyName}
            </p>
            {drafted.partyGstin && (
              <p className="text-[12px] font-mono" style={{ color: "var(--text-4)" }}>
                {drafted.partyGstin}
              </p>
            )}
            <p className="text-[12px] mt-1" style={{ color: "var(--text-3)" }}>
              {drafted.particulars}
            </p>
          </div>
          <p
            className="text-xl font-bold tabular-nums"
            style={{
              color: "var(--green)",
              fontFamily: "'Space Grotesk', sans-serif",
            }}
          >
            ₹{(drafted.amount / 1e5).toFixed(1)}L
          </p>
        </div>

        <div
          className="mt-3 pt-3 grid grid-cols-2 gap-3"
          style={{ borderTop: "1px solid color-mix(in srgb, var(--green) 18%, transparent)" }}
        >
          <div>
            <p
              className="text-[12px] uppercase tracking-wider font-medium"
              style={{ color: "var(--text-4)" }}
            >
              Ledger cascade
            </p>
            <p className="text-[12px] mt-0.5" style={{ color: "var(--text-2)" }}>
              {drafted.ledgerImpact.length} accounts · GST register · inventory
            </p>
          </div>
          <div>
            <p
              className="text-[12px] uppercase tracking-wider font-medium"
              style={{ color: "var(--text-4)" }}
            >
              Routes to
            </p>
            <p className="text-[12px] mt-0.5 font-semibold" style={{ color: "var(--text-1)" }}>
              {approverLabelFor(drafted.requiredApprover)}
            </p>
          </div>
        </div>
      </div>

      <Layer color="var(--yellow)" icon="💡" title="Riko's take">
        <p>
          Parsed your request as a <strong>{typeLabel.toLowerCase()}</strong> to{" "}
          <strong>{drafted.partyName}</strong> for{" "}
          <strong>₹{(drafted.amount / 1e5).toFixed(1)}L</strong>. Tax computed at 18%
          IGST since {drafted.partyName} is outside your home state. The draft is
          in your Entries queue — click through to review before it goes to{" "}
          {approverLabelFor(drafted.requiredApprover)}.
        </p>
      </Layer>

      <div className="md:hidden">
        <ExportBar />
      </div>
      <Chips
        items={[
          "Open in Entries",
          "Edit the draft",
          "Cancel draft",
        ]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ═══════════════════════════════════════════════════════════════
   Upload exchanges — rendered when the user attaches a file
   (PDF single-doc or CSV/Excel batch) and sends it through chat.
   Each kind routes to a specific Tally voucher type via the
   existing Entries approval workflow.
   ═══════════════════════════════════════════════════════════════ */

/** Shared helper: compact "drafted" pill used at the top of every
 *  upload exchange card. */
function UploadDraftedPill({ label }: { label: string }) {
  return (
    <span
      className="text-[12px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded"
      style={{
        background: "var(--bg-hover)",
        color: "var(--green)",
      }}
    >
      ✦ {label}
    </span>
  );
}

/** Shared row used inside the batch-upload card to preview the
 *  first handful of rows Riko parsed from the file. */
function BatchPreviewRow({
  partyName,
  particulars,
  amount,
  status,
  note,
}: {
  partyName: string;
  particulars: string;
  amount: number;
  status: "ok" | "warning" | "error";
  note?: string;
}) {
  const color =
    status === "ok" ? "var(--green)" : status === "warning" ? "var(--yellow)" : "var(--red)";
  const Icon = status === "ok" ? CheckCircle2 : AlertTriangle;
  return (
    <div
      className="flex items-start gap-2 px-2.5 py-1.5 rounded-md"
      style={{ background: "var(--bg-primary)" }}
    >
      <Icon size={12} style={{ color, flexShrink: 0, marginTop: 2 }} />
      <div className="flex-1 min-w-0">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-[12px] font-semibold truncate" style={{ color: "var(--text-1)" }}>
            {partyName}
          </p>
          <p
            className="text-[12px] tabular-nums"
            style={{ color: amount < 0 ? "var(--red)" : "var(--text-2)", fontFamily: "'Space Grotesk', sans-serif" }}
          >
            {amount === 0 ? "—" : `₹${Math.abs(amount).toLocaleString("en-IN")}`}
          </p>
        </div>
        <p className="text-[12px] truncate" style={{ color: "var(--text-4)" }}>
          {particulars}
        </p>
        {note && (
          <p className="text-[12px] mt-0.5" style={{ color }}>
            {note}
          </p>
        )}
      </div>
    </div>
  );
}

/** Single purchase bill PDF → drafted Purchase voucher. */
function ExchangeUploadBill({ onFollowup }: { onFollowup: (q: string) => void }) {
  const b = CHAT_BILL_UPLOAD;
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{
          background: "color-mix(in srgb, var(--green) 8%, var(--bg-surface))",
          border: "1px solid color-mix(in srgb, var(--green) 25%, transparent)",
        }}
      >
        <div className="flex items-center gap-2 mb-2 flex-wrap">
          <UploadDraftedPill label="Drafted from bill" />
          <span className="text-xs font-semibold" style={{ color: "var(--text-1)" }}>
            Purchase voucher
          </span>
          <span style={{ color: "var(--text-4)" }}>·</span>
          <span className="text-[12px]" style={{ color: "var(--text-3)" }}>
            OCR {Math.round(b.confidence * 100)}% avg
          </span>
        </div>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
              {b.vendorName}
            </p>
            <p className="text-[12px] font-mono" style={{ color: "var(--text-4)" }}>
              {b.gstin} · {b.invoiceNumber} · {b.invoiceDate}
            </p>
            <p className="text-[12px] mt-1" style={{ color: "var(--text-3)" }}>
              Freight & logistics · CGST 9% + SGST 9% (intra-state)
            </p>
          </div>
          <p
            className="text-xl font-bold tabular-nums"
            style={{ color: "var(--green)", fontFamily: "'Space Grotesk', sans-serif" }}
          >
            ₹{b.total.toLocaleString("en-IN")}
          </p>
        </div>
        <div
          className="mt-3 pt-3 grid grid-cols-2 gap-3"
          style={{ borderTop: "1px solid color-mix(in srgb, var(--green) 18%, transparent)" }}
        >
          <div>
            <p className="text-[12px] uppercase tracking-wider font-medium" style={{ color: "var(--text-4)" }}>
              Ledger cascade
            </p>
            <p className="text-[12px] mt-0.5" style={{ color: "var(--text-2)" }}>
              {b.ledgerImpact.length} accounts · GST register
            </p>
          </div>
          <div>
            <p className="text-[12px] uppercase tracking-wider font-medium" style={{ color: "var(--text-4)" }}>
              Routes to
            </p>
            <p className="text-[12px] mt-0.5 font-semibold" style={{ color: "var(--text-1)" }}>
              Accounts team
            </p>
          </div>
        </div>
      </div>
      <Layer color="var(--yellow)" icon="💡" title="Riko's take">
        <p>
          Read <strong>{b.fileName}</strong> and extracted vendor, GSTIN, invoice
          number, and tax split at <strong>{Math.round(b.confidence * 100)}% confidence</strong>.
          {b.lowConfidenceFields.length > 0 && (
            <> Flagged <strong>{b.lowConfidenceFields.join(", ")}</strong> for review before posting.</>
          )}{" "}
          The draft is in your Entries queue — it routes to Accounts since ₹{(b.total / 1e3).toFixed(0)}K falls in the ₹10K – ₹1L band.
        </p>
      </Layer>
      <div className="md:hidden">
        <ExportBar />
      </div>
      <Chips
        items={["Open in Entries", "Upload another bill", "Edit the draft"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/** Single outward invoice PDF → drafted Sales voucher. */
function ExchangeUploadInvoice({ onFollowup }: { onFollowup: (q: string) => void }) {
  const inv = CHAT_INVOICE_UPLOAD;
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{
          background: "color-mix(in srgb, var(--green) 8%, var(--bg-surface))",
          border: "1px solid color-mix(in srgb, var(--green) 25%, transparent)",
        }}
      >
        <div className="flex items-center gap-2 mb-2 flex-wrap">
          <UploadDraftedPill label="Drafted from invoice" />
          <span className="text-xs font-semibold" style={{ color: "var(--text-1)" }}>
            Sales voucher
          </span>
          <span style={{ color: "var(--text-4)" }}>·</span>
          <span className="text-[12px]" style={{ color: "var(--text-3)" }}>
            OCR {Math.round(inv.confidence * 100)}% avg
          </span>
        </div>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
              {inv.buyerName}
            </p>
            <p className="text-[12px] font-mono" style={{ color: "var(--text-4)" }}>
              {inv.gstin} · {inv.invoiceNumber} · {inv.invoiceDate}
            </p>
            <p className="text-[12px] mt-1" style={{ color: "var(--text-3)" }}>
              Marketplace sale · IGST 18% (inter-state · buyer in 27 MH)
            </p>
          </div>
          <p
            className="text-xl font-bold tabular-nums"
            style={{ color: "var(--green)", fontFamily: "'Space Grotesk', sans-serif" }}
          >
            ₹{(inv.total / 1e5).toFixed(1)}L
          </p>
        </div>
        <div
          className="mt-3 pt-3 grid grid-cols-2 gap-3"
          style={{ borderTop: "1px solid color-mix(in srgb, var(--green) 18%, transparent)" }}
        >
          <div>
            <p className="text-[12px] uppercase tracking-wider font-medium" style={{ color: "var(--text-4)" }}>
              Ledger cascade
            </p>
            <p className="text-[12px] mt-0.5" style={{ color: "var(--text-2)" }}>
              {inv.ledgerImpact.length} accounts · GST register
            </p>
          </div>
          <div>
            <p className="text-[12px] uppercase tracking-wider font-medium" style={{ color: "var(--text-4)" }}>
              Routes to
            </p>
            <p className="text-[12px] mt-0.5 font-semibold" style={{ color: "var(--text-1)" }}>
              Accounts Head
            </p>
          </div>
        </div>
      </div>
      <Layer color="var(--yellow)" icon="💡" title="Riko's take">
        <p>
          Read <strong>{inv.fileName}</strong> and matched the buyer against the
          debtor master. Tax applied as IGST since the buyer is outside
          Maharashtra. Value ₹{(inv.total / 1e5).toFixed(1)}L falls in the
          ₹1L-₹10L band — routed to Accounts Head for approval.
        </p>
      </Layer>
      <div className="md:hidden">
        <ExportBar />
      </div>
      <Chips
        items={["Open in Entries", "Upload another invoice", "Edit the draft"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/** Bank statement PDF → matched receipts/payments + unmatched flagged. */
function ExchangeUploadBankRecon({ onFollowup }: { onFollowup: (q: string) => void }) {
  const s = BANK_STATEMENT_UPLOAD;
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{
          background: "color-mix(in srgb, var(--blue) 8%, var(--bg-surface))",
          border: "1px solid color-mix(in srgb, var(--blue) 25%, transparent)",
        }}
      >
        <div className="flex items-center gap-2 mb-2 flex-wrap">
          <UploadDraftedPill label="Bank recon" />
          <span className="text-xs font-semibold" style={{ color: "var(--text-1)" }}>
            {s.accountNumber}
          </span>
          <span style={{ color: "var(--text-4)" }}>·</span>
          <span className="text-[12px]" style={{ color: "var(--text-3)" }}>
            {s.period}
          </span>
        </div>

        {/* Summary row: matched vs unmatched */}
        <div className="grid grid-cols-3 gap-2 mb-3">
          <div
            className="rounded-lg p-2.5"
            style={{ background: "color-mix(in srgb, var(--green) 12%, transparent)" }}
          >
            <p className="text-[12px] uppercase tracking-wider" style={{ color: "var(--green)" }}>
              Auto-matched
            </p>
            <p className="text-lg font-bold tabular-nums" style={{ color: "var(--green)" }}>
              {s.matched}
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
              of {s.totalLines} lines
            </p>
          </div>
          <div
            className="rounded-lg p-2.5"
            style={{ background: "color-mix(in srgb, var(--yellow) 12%, transparent)" }}
          >
            <p className="text-[12px] uppercase tracking-wider" style={{ color: "var(--yellow)" }}>
              Unmatched
            </p>
            <p className="text-lg font-bold tabular-nums" style={{ color: "var(--yellow)" }}>
              {s.unmatched}
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
              need review
            </p>
          </div>
          <div className="rounded-lg p-2.5" style={{ background: "var(--bg-primary)" }}>
            <p className="text-[12px] uppercase tracking-wider" style={{ color: "var(--text-4)" }}>
              Net flow
            </p>
            <p
              className="text-lg font-bold tabular-nums"
              style={{
                color: s.netFlow >= 0 ? "var(--green)" : "var(--red)",
                fontFamily: "'Space Grotesk', sans-serif",
              }}
            >
              {s.netFlow >= 0 ? "+" : ""}
              ₹{(s.netFlow / 1e5).toFixed(1)}L
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
              for the period
            </p>
          </div>
        </div>

        {/* Mini preview — first 4 unmatched lines */}
        <p
          className="text-[12px] uppercase tracking-wider font-medium mb-2"
          style={{ color: "var(--text-4)" }}
        >
          Needs review
        </p>
        <div className="space-y-1">
          {s.lines
            .filter((l) => !l.match)
            .slice(0, 4)
            .map((l, i) => (
              <div
                key={i}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md"
                style={{ background: "var(--bg-primary)" }}
              >
                <div className="min-w-0">
                  <p className="text-[12px] font-semibold truncate" style={{ color: "var(--text-1)" }}>
                    {l.description}
                  </p>
                  <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
                    {l.date} · {l.type}
                  </p>
                </div>
                <p
                  className="text-[12px] tabular-nums"
                  style={{
                    color: l.type === "credit" ? "var(--green)" : "var(--red)",
                    fontFamily: "'Space Grotesk', sans-serif",
                  }}
                >
                  {l.type === "credit" ? "+" : "-"}₹{l.amount.toLocaleString("en-IN")}
                </p>
              </div>
            ))}
        </div>
      </div>

      <Layer color="var(--yellow)" icon="💡" title="Riko's take">
        <p>
          Parsed {s.totalLines} lines from <strong>{s.fileName}</strong>. Auto-matched{" "}
          <strong>{s.matched}</strong> against open receivables/payables and drafted
          corresponding Receipt and Payment vouchers.{" "}
          <strong>{s.unmatched} lines need review</strong> — mostly cash deposits and
          unknown UPI credits. Open Bank Recon to resolve them; once matched, the
          drafts move into the Entries queue for approval.
        </p>
      </Layer>

      <div className="md:hidden">
        <ExportBar />
      </div>

      <Chips
        items={["Open in Bank Recon", "Open in Entries", "Upload another statement"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/** Generic batch-upload exchange, parameterized by UploadKind. Used
 *  for all 5 batch voucher types (sales/purchase/receipt/expense/inventory). */
function ExchangeUploadBatch({
  kind,
  onFollowup,
}: {
  kind: UploadKind;
  onFollowup: (q: string) => void;
}) {
  // Narrow to batch kinds — TypeScript guard. New Addendum F kinds
  // route to other renderers; this batch renderer only handles
  // CSV/Excel-derived multi-row batches.
  if (
    kind === "bill" ||
    kind === "invoice" ||
    kind === "bank-statement" ||
    kind === "purchase-order" ||
    kind === "gr-note" ||
    kind === "salary-slip" ||
    kind === "scanned-bill-photo"
  ) {
    return null;
  }
  const sample = BATCH_UPLOAD_SAMPLES[kind];
  const meta = UPLOAD_KIND_META[kind];
  const typeLabel = ENTRY_TYPE_LABELS[meta.voucherType];

  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{
          background: "color-mix(in srgb, var(--green) 8%, var(--bg-surface))",
          border: "1px solid color-mix(in srgb, var(--green) 25%, transparent)",
        }}
      >
        <div className="flex items-center gap-2 mb-2 flex-wrap">
          <UploadDraftedPill label={`${sample.okCount + sample.warnCount} drafts`} />
          <span className="text-xs font-semibold" style={{ color: "var(--text-1)" }}>
            {meta.label}
          </span>
          <span style={{ color: "var(--text-4)" }}>·</span>
          <span className="text-[12px]" style={{ color: "var(--text-3)" }}>
            → {typeLabel}
          </span>
        </div>

        <div className="flex items-start justify-between gap-3 flex-wrap mb-3">
          <div className="min-w-0">
            <p className="text-sm font-bold truncate" style={{ color: "var(--text-1)" }}>
              {sample.fileName}
            </p>
            <p className="text-[12px] mt-0.5" style={{ color: "var(--text-3)" }}>
              {sample.totalRows} rows · {sample.columns.length} columns detected
            </p>
          </div>
          <p
            className="text-xl font-bold tabular-nums"
            style={{
              color: sample.totalValue < 0 ? "var(--red)" : "var(--green)",
              fontFamily: "'Space Grotesk', sans-serif",
            }}
          >
            ₹
            {Math.abs(sample.totalValue) >= 1e7
              ? `${(Math.abs(sample.totalValue) / 1e7).toFixed(2)}Cr`
              : `${(Math.abs(sample.totalValue) / 1e5).toFixed(1)}L`}
          </p>
        </div>

        {/* Processing summary — 3 chips */}
        <div className="grid grid-cols-3 gap-2 mb-3">
          <div
            className="rounded-lg p-2"
            style={{ background: "color-mix(in srgb, var(--green) 12%, transparent)" }}
          >
            <p className="text-[12px] uppercase tracking-wider" style={{ color: "var(--green)" }}>
              Auto-drafted
            </p>
            <p className="text-base font-bold tabular-nums" style={{ color: "var(--green)" }}>
              {sample.okCount}
            </p>
          </div>
          <div
            className="rounded-lg p-2"
            style={{ background: "color-mix(in srgb, var(--yellow) 12%, transparent)" }}
          >
            <p className="text-[12px] uppercase tracking-wider" style={{ color: "var(--yellow)" }}>
              Needs review
            </p>
            <p className="text-base font-bold tabular-nums" style={{ color: "var(--yellow)" }}>
              {sample.warnCount}
            </p>
          </div>
          <div
            className="rounded-lg p-2"
            style={{ background: "color-mix(in srgb, var(--red) 12%, transparent)" }}
          >
            <p className="text-[12px] uppercase tracking-wider" style={{ color: "var(--red)" }}>
              Skipped
            </p>
            <p className="text-base font-bold tabular-nums" style={{ color: "var(--red)" }}>
              {sample.errorCount}
            </p>
          </div>
        </div>

        {/* Row previews — first 4 to stay compact */}
        <p
          className="text-[12px] uppercase tracking-wider font-medium mb-1.5"
          style={{ color: "var(--text-4)" }}
        >
          First rows
        </p>
        <div className="space-y-1">
          {sample.rows.slice(0, 4).map((r, i) => (
            <BatchPreviewRow key={i} {...r} />
          ))}
        </div>
      </div>

      <Layer color="var(--yellow)" icon="💡" title="Riko's take">
        <p>
          Parsed <strong>{sample.totalRows} rows</strong> from{" "}
          <strong>{sample.fileName}</strong> and mapped them to{" "}
          <strong>{typeLabel.toLowerCase()}</strong> entries.{" "}
          {sample.warnCount > 0 && (
            <>
              <strong>{sample.warnCount}</strong> need review (unclear HSN, missing
              GSTIN, or amounts above threshold){" "}
            </>
          )}
          {sample.errorCount > 0 && (
            <>
              and <strong>{sample.errorCount}</strong> were skipped (missing required fields){" "}
            </>
          )}
          — open Entries to approve and post. Each row becomes an individual
          voucher in Tally, not one bulk entry.
        </p>
      </Layer>

      <div className="md:hidden">
        <ExportBar />
      </div>

      <Chips
        items={["Open in Entries", `Upload another ${meta.label.toLowerCase()}`, "Show column mapping"]}
        onPick={onFollowup}
      />
    </RikoMsg>
  );
}

/* ── Unknown fallback ── */
function ExchangeUnknown({ onFollowup }: { onFollowup: (q: string) => void }) {
  return (
    <RikoMsg>
      <div
        className="rounded-md p-4 mb-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <p className="text-sm font-semibold mb-1" style={{ color: "var(--text-1)" }}>
          I didn&apos;t quite catch that.
        </p>
        <p className="text-xs mb-3" style={{ color: "var(--text-3)" }}>
          Try one of these — I can answer questions or kick off a Skill.
        </p>

        {/* Action chip — runs a Procedure end-to-end. Visually
            distinguished from the analytical chips below so users
            learn "chat starts work, not just answers questions." */}
        <button
          onClick={() => onFollowup("Run Monthly MIS for May")}
          className="w-full flex items-center gap-2 px-3 py-2.5 mb-2 rounded-lg cursor-pointer transition-opacity hover:opacity-90"
          style={{
            background: "color-mix(in srgb, var(--green) 12%, transparent)",
            border: "1px solid color-mix(in srgb, var(--green) 35%, transparent)",
          }}
        >
          <span
            className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[12px] font-bold"
            style={{ background: "var(--green)", color: "white" }}
          >
            ▶
          </span>
          <span
            className="text-[12px] font-semibold flex-1 text-left"
            style={{ color: "var(--text-1)" }}
          >
            Run Monthly MIS for May
          </span>
          <span className="text-[12px] uppercase tracking-wider font-bold" style={{ color: "var(--green)" }}>
            Skill
          </span>
        </button>

        <div className="grid grid-cols-2 gap-2">
          {[
            { icon: "💰", q: "What's my cash runway?" },
            { icon: "🏛️", q: "Reconcile March 2B" },
            { icon: "📈", q: "Revenue trend this year" },
            { icon: "📦", q: "Show dead stock" },
          ].map((s) => (
            <button
              key={s.q}
              onClick={() => onFollowup(s.q)}
              className="flex items-center gap-2 px-3 py-3 md:py-2 min-h-[44px] md:min-h-0 rounded-lg text-left cursor-pointer transition-colors hover:opacity-80"
              style={{
                background: "var(--bg-hover)",
                border: "1px solid var(--border)",
              }}
            >
              <span className="text-sm">{s.icon}</span>
              <span className="text-[12px]" style={{ color: "var(--text-2)" }}>
                {s.q}
              </span>
            </button>
          ))}
        </div>
      </div>
    </RikoMsg>
  );
}

/* ═══════════════════════════════════════════════════════════════
   Intent → renderer map
   ═══════════════════════════════════════════════════════════════ */
const EXCHANGE_RENDERERS: Record<
  Intent,
  (props: { onFollowup: (q: string) => void }) => JSX.Element
> = {
  "current-ratio": ExchangeCurrentRatio,
  receivables: ExchangeReceivables,
  payables: ExchangePayables,
  mis: ExchangeMIS,
  "revenue-trend": ExchangeRevenueTrend,
  "cash-flow": ExchangeCashFlow,
  runway: ExchangeRunway,
  "expense-breakdown": ExchangeExpenses,
  waterfall: ExchangeWaterfall,
  "gst-recon": ExchangeGstRecon,
  "gst-health": ExchangeGstHealth,
  "top-customers": ExchangeTopCustomers,
  "health-score": ExchangeHealthScore,
  "inventory-dead": ExchangeDeadStock,
  returns: ExchangeReturns,
  "cohort-retention": ExchangeCohortRetention,
  "money-flow": ExchangeMoneyFlow,
  "customer-ltv": ExchangeCustomerLtv,
  "cyclic-transactions": ExchangeCyclicTransactions,
  "related-party": ExchangeRelatedParty,
  "recurring-revenue": ExchangeRecurringRevenue,
  "hsn-wise": ExchangeHsnWise,
  "state-wise": ExchangeStateWise,
  "filing-delay": ExchangeFilingDelay,
  "create-entry": ExchangeCreateEntry,
  "upload-bill": ExchangeUploadBill,
  "upload-invoice": ExchangeUploadInvoice,
  "upload-bank-recon": ExchangeUploadBankRecon,
  "upload-batch-sales": ({ onFollowup }) => (
    <ExchangeUploadBatch kind="batch-sales" onFollowup={onFollowup} />
  ),
  "upload-batch-purchase": ({ onFollowup }) => (
    <ExchangeUploadBatch kind="batch-purchase" onFollowup={onFollowup} />
  ),
  "upload-batch-receipt": ({ onFollowup }) => (
    <ExchangeUploadBatch kind="batch-receipt" onFollowup={onFollowup} />
  ),
  "upload-batch-expense": ({ onFollowup }) => (
    <ExchangeUploadBatch kind="batch-expense" onFollowup={onFollowup} />
  ),
  "upload-batch-inventory": ({ onFollowup }) => (
    <ExchangeUploadBatch kind="batch-inventory" onFollowup={onFollowup} />
  ),
  // Special-cased in the render loop (consumes assistant message's
  // procedureSpec); this entry exists only to satisfy the Record type.
  "run-procedure": () => null as unknown as JSX.Element,
  // Likewise special-cased — renders ChatEntryLaunch from voucherSpec.
  "create-voucher": () => null as unknown as JSX.Element,
  // Special-cased in the render loop — renders ChatPostToTally.
  "post-to-tally": () => null as unknown as JSX.Element,
  // Special-cased in the render loop — renders ChatFinancingFlow.
  financing: () => null as unknown as JSX.Element,
  // Special-cased in the render loop — RikoBrainCard / ChatOcrLiveCard.
  "riko-brain": () => null as unknown as JSX.Element,
  "ocr-live": () => null as unknown as JSX.Element,
  unknown: ExchangeUnknown,
};

/* ═══════════════════════════════════════════════════════════════
   Result renderers — standalone chart/widget for the desktop
   Result panel. The same chart is hidden inline in the chat
   (via md:hidden wrappers inside each Exchange) and instead
   rendered full-width here by intent.
   ═══════════════════════════════════════════════════════════════ */
/** Per-intent reasoning text shown when the user expands the
 *  "Analyzed in X.Xs" chip. Keep each to 1-2 crisp sentences — this
 *  reads as authentic AI thinking, not a verbose log. Tune for
 *  authority, not exhaustiveness. */
const INTENT_REASONING: Record<Intent, string> = {
  "current-ratio":
    "Pulled current assets (cash, debtors, closing stock, other CA) and current liabilities (creditors, provisions) from the latest Balance Sheet. Divided to compute the ratio.",
  receivables:
    "Scanned the debtor ledger across 10 parties + 298 bills. Aged each bill into 0-30, 30-90, 90-365, and 365+ day buckets. Ranked by amount + days.",
  payables:
    "Pulled creditor ledger, flagged MSME-registered vendors per the MSME Development Act, and computed days aged for each.",
  mis:
    "Compiled P&L, Balance Sheet, Key Ratios, Receivables, and GST summary into the standard MIS format your CA expects.",
  "revenue-trend":
    "Pulled monthly revenue from the Sales ledger across April 2024 – March 2025. Computed YoY vs FY23-24 and identified the best/worst months.",
  "cash-flow":
    "Forecasted 6 weeks of cash using confirmed receivables + recurring expenses. Ran 5 scenarios varying Nykaa collection, GST refund, and marketing spend.",
  runway:
    "Divided current cash (₹5.6L) by average monthly burn (₹18.6L) to get runway in months, then converted to days for urgency framing.",
  "expense-breakdown":
    "Aggregated indirect expenses by category from the P&L: Marketing, CAC, Employees, Fulfilment, COGS, and Overheads.",
  waterfall:
    "Walked through the P&L line items — Revenue → Gross Profit → EBITDA — showing each deduction and its magnitude.",
  "gst-recon":
    "Fetched GSTR-2B for March 2026 from the portal. Matched 147 Tally purchase invoices against 143 portal records. Flagged 7 value mismatches and 12 missing entries.",
  "gst-health":
    "Pulled 18 months of filing history. Computed ITC match rate vs GSTR-2A, average filing delay, excess unused ITC, and the filing streak.",
  "top-customers":
    "Pulled customer master and grouped sales by PAN across all channels. Ranked by revenue, computed LTV, orders, and return rate per customer.",
  "health-score":
    "Ran 4 dimension scores — Profitability, Liquidity, Efficiency, Growth — from the latest financials and took the mean for the overall.",
  "inventory-dead":
    "Cross-referenced the SKU master with 90+ day sales data. Computed locked capital per SKU, days since last sale, and grouped by category.",
  returns:
    "Pulled credit notes across channels for FY24-25. Computed return rate per channel and identified the top return reasons.",
  "cohort-retention":
    "Grouped customers by acquisition quarter. Tracked how many from each cohort continued to buy in subsequent quarters.",
  "money-flow":
    "Traced rupees from revenue channels through each deduction to Net P&L. Flow widths proportional to the amount flowing through.",
  "customer-ltv":
    "Computed days-since-last-order per customer. Plotted against lifetime value with order count driving bubble size and channel driving color.",
  "cyclic-transactions":
    "Cross-matched customer PANs against supplier PANs. Flagged parties appearing on both sides and ranked by the cycled amount.",
  "related-party":
    "Flagged parties with common directors, 20%+ common ownership, or explicit group relationships. Pulled sales + purchases per party.",
  "recurring-revenue":
    "Identified PANs with 2+ months of purchases in the FY. Computed recurring revenue share and monthly new-vs-repeat split.",
  "hsn-wise":
    "Grouped GSTR-1 outward supplies by HSN code. Ranked by taxable value. Cross-checked HSN coverage for Table 12 compliance.",
  "state-wise":
    "Grouped GSTR-1 sales by buyer state code. Computed per-state share and flagged the home state (Maharashtra) separately.",
  "filing-delay":
    "Pulled 24 months of GSTR-1 and GSTR-3B filing dates. Computed delay days vs each return's statutory due date.",
  "create-entry":
    "Parsed the voucher type, party, amount, and tax from your request. Matched the party against Tally ledger master. Routed to the correct approver based on the value threshold.",
  "upload-bill":
    "OCR'd the PDF and extracted vendor, GSTIN, invoice number, date, and line-item tax split. Matched the vendor against the creditor master and drafted a Purchase voucher with the correct expense ledger.",
  "upload-invoice":
    "OCR'd the outward invoice, matched the buyer against the debtor master, applied CGST+SGST or IGST based on the buyer's state, and drafted a Sales voucher with the full ledger cascade.",
  "upload-bank-recon":
    "Parsed all credit/debit lines from the bank statement. Matched each against open receipts + payments using UTR, amount, and date tolerance. Drafted Receipt/Payment vouchers for matched lines; flagged unmatched for review.",
  "upload-batch-sales":
    "Parsed the CSV rows and mapped columns to order_id, customer_name, HSN, qty, rate, and tax split. Created one Sales voucher per row. Flagged rows with missing HSN or unknown customers for review.",
  "upload-batch-purchase":
    "Parsed the vendor-bill sheet. Cross-checked each GSTIN against the GSTN lookup. Drafted one Purchase voucher per row, matching against the creditor master. Flagged rows with unregistered GSTINs.",
  "upload-batch-receipt":
    "Read the payment-gateway settlement file. Each settlement maps to a Receipt voucher against the relevant Debtor ledger, net of fees + tax on fees split separately per Section 194H.",
  "upload-batch-expense":
    "Parsed the expense sheet and grouped by category. Drafted one Payment voucher per line with the matched expense ledger. Flagged rows above ₹10K without bill references.",
  "upload-batch-inventory":
    "Read SKU-level adjustments. Each row becomes a Stock Journal — writeoffs debit Cost of Goods, transfers hit the destination godown, new SKUs require Item Master creation before posting.",
  "run-procedure":
    "Matched the request to a Library skill. Resolving period boundaries, pulling source ledgers from Tally, and queueing the deliverable build.",
  "create-voucher":
    "Matched the request to a Tally voucher type. Asking the per-type questions needed to post correctly, then drafting a balanced Dr/Cr for your review.",
  "post-to-tally":
    "Gathering the approved, unposted vouchers. Grouping by type, checking masters exist, stamping each with a unique REMOTEID, and pre-flighting Dr = Cr before staging.",
  financing:
    "Spotted a working-capital gap. Sizing the receivable, computing an indicative advance from your own books, and matching it to a buyer-backed instrument.",
  "riko-brain":
    "Routed the question to live data: planned the right read-only Tally pulls, verified every figure against the tool results, and consulted the knowledge base where rules were involved.",
  "ocr-live":
    "Uploaded the document to secure storage and ran the live extraction pipeline (Textract). Every field shown comes from the document itself — nothing is inferred.",
  unknown:
    "Couldn't confidently map your query to a known topic. Showing starter questions across cash and growth.",
};

const INTENT_LABELS: Record<Intent, string> = {
  "current-ratio": "Current ratio",
  receivables: "Receivables",
  payables: "Payables",
  mis: "MIS report",
  "revenue-trend": "Revenue trend",
  "cohort-retention": "Cohort retention",
  "money-flow": "Money flow",
  "customer-ltv": "Customer LTV",
  "cyclic-transactions": "Cyclic transactions",
  "related-party": "Related-party transactions",
  "recurring-revenue": "Recurring revenue",
  "hsn-wise": "HSN-wise sales",
  "state-wise": "State-wise sales",
  "filing-delay": "Filing delay calendar",
  "create-entry": "Drafted Tally voucher",
  "upload-bill": "Purchase bill draft",
  "upload-invoice": "Sales invoice draft",
  "upload-bank-recon": "Bank statement reconciled",
  "upload-batch-sales": "Sales batch drafted",
  "upload-batch-purchase": "Purchase batch drafted",
  "upload-batch-receipt": "Receipts batch drafted",
  "upload-batch-expense": "Expense batch drafted",
  "upload-batch-inventory": "Inventory batch drafted",
  "run-procedure": "Skill run",
  "create-voucher": "Voucher draft",
  "post-to-tally": "Post to Tally",
  financing: "Financing",
  "cash-flow": "Cash flow forecast",
  runway: "Runway",
  "expense-breakdown": "Expense breakdown",
  waterfall: "P&L waterfall",
  "gst-recon": "GST 2B reconciliation",
  "gst-health": "GST health",
  "top-customers": "Top customers",
  "health-score": "Business health",
  "inventory-dead": "Dead stock",
  returns: "Returns",
  "riko-brain": "Live answer",
  "ocr-live": "Document scan",
  unknown: "Suggestions",
};

/** Context each Result renderer receives. Currently just an onAsk
 *  callback so renderers can dispatch chat queries from interactive
 *  chart elements (e.g. click a treemap tile → ask about it). */
interface ResultCtx {
  onAsk: (q: string) => void;
}

/* Desktop Result panel for a chat procedure run. Listens to the
   lifecycle the useChatProcedureJob hook broadcasts (riko:chat-procedure-
   state) so it resolves from "running" to a real Done state with an
   Open-Job CTA, instead of staying frozen on "running" (Tier 0 polish).
   Module-scoped last-state lets a remounted panel pick up where it was. */
type RunProcState = {
  state: "working" | "needs_attention" | "done" | "idle";
  procedureName: string;
  period: string;
  deliverableCount: number;
  jobId: string | null;
};
let _lastRunProcState: RunProcState = {
  state: "working",
  procedureName: "",
  period: "",
  deliverableCount: 0,
  jobId: null,
};
function RunProcedureResultPane() {
  const [st, setSt] = useState<RunProcState>(_lastRunProcState);
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent<RunProcState>).detail;
      if (d) {
        _lastRunProcState = d;
        setSt(d);
      }
    };
    window.addEventListener("riko:chat-procedure-state", h as EventListener);
    return () =>
      window.removeEventListener("riko:chat-procedure-state", h as EventListener);
  }, []);

  if (st.state === "done") {
    return (
      <div
        className="rounded-md p-5 text-center"
        style={{
          background: "var(--bg-surface)",
          border: "1px solid color-mix(in srgb, var(--green) 30%, transparent)",
        }}
      >
        <div
          className="w-9 h-9 rounded-full flex items-center justify-center mx-auto mb-2"
          style={{ background: "color-mix(in srgb, var(--green) 15%, transparent)" }}
        >
          <Sparkles size={18} style={{ color: "var(--green)" }} />
        </div>
        <p className="text-sm font-semibold" style={{ color: "var(--text-1)" }}>
          Done · {st.procedureName || "Skill"}
        </p>
        <p className="text-xs mt-1" style={{ color: "var(--text-3)" }}>
          {st.deliverableCount} deliverable{st.deliverableCount === 1 ? "" : "s"}{" "}
          ready in the thread.
        </p>
        {st.jobId && (
          <button
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent("riko:open-job", { detail: st.jobId }),
              )
            }
            className="mt-3 text-[12px] font-semibold px-3 py-1.5 rounded-md cursor-pointer"
            style={{ background: "var(--green)", color: "#fff" }}
          >
            Open Job →
          </button>
        )}
      </div>
    );
  }

  if (st.state === "needs_attention") {
    return (
      <div
        className="rounded-md p-5 text-center"
        style={{
          background: "var(--bg-surface)",
          border: "1px solid color-mix(in srgb, var(--orange) 30%, transparent)",
        }}
      >
        <Sparkles size={20} className="mx-auto mb-2" style={{ color: "var(--orange)" }} />
        <p className="text-sm font-semibold" style={{ color: "var(--text-1)" }}>
          Paused — needs your input
        </p>
        <p className="text-xs mt-1" style={{ color: "var(--text-3)" }}>
          Answer the question in the chat thread to resume.
        </p>
      </div>
    );
  }

  return (
    <div
      className="rounded-md p-5 text-center"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <Sparkles
        size={20}
        className="mx-auto mb-2 animate-pulse"
        style={{ color: "var(--green)" }}
      />
      <p className="text-sm font-semibold" style={{ color: "var(--text-1)" }}>
        Running in the chat thread
      </p>
      <p className="text-xs mt-1" style={{ color: "var(--text-3)" }}>
        Watch the named steps tick through on the left. Or open the Job in Work.
      </p>
    </div>
  );
}

const RESULT_RENDERERS: Record<Intent, (ctx: ResultCtx) => JSX.Element> = {
  // Current ratio: migrated to ChartRenderer — switches between
  // donut / bar / treemap for the 4 components of current assets.
  "current-ratio": () => {
    const shape: DataShape = {
      kind: "composition",
      title: "Current Assets composition",
      subtitle: `Total CA ₹${fL(K.ca)}L · CR ${K.cr.toFixed(2)}`,
      insight:
        "Current Ratio 2.60 reads healthy, but 83% of current assets are inventory. Your Quick Ratio (0.46) tells the truer story — liquidity depends on selling that stock.",
      total: K.ca,
      parts: [
        { label: "Inventory", value: R.stkC, color: "var(--purple)" },
        { label: "Debtors", value: R.debtors, color: "var(--blue)" },
        { label: "Cash", value: R.cash, color: "var(--green)" },
        { label: "Other CA", value: 1410000, color: "var(--text-4)" },
      ],
    };
    return <ChartRenderer shape={shape} defaultType="donut" />;
  },
  receivables: () => {
    const total = RECEIVABLES.reduce((s, r) => s + r.amount, 0);
    const b030 = 170000;
    const b3090 = 340000;
    const b90365 = 510000;
    const b365 = total - b030 - b3090 - b90365;
    return (
      <div className="space-y-3">
        <ChatStackedBar
          title="Aging buckets"
          subtitle={`₹${(total / 1e7).toFixed(2)}Cr receivable across 4 buckets`}
          segments={[
            { label: "0-30d", value: b030, color: "var(--green)" },
            { label: "30-90d", value: b3090, color: "var(--blue)" },
            { label: "90-365d", value: b90365, color: "var(--yellow)" },
            { label: "365+d", value: b365, color: "var(--red)" },
          ]}
        />
        <ChatBarChart
          title="Top 5 overdue parties"
          data={RECEIVABLES.slice(0, 5).map((r) => ({
            label: r.name,
            value: r.amount,
            color: r.days > 365 ? "var(--red)" : "var(--yellow)",
            caption: `${r.days} days overdue · ${r.bills} bills`,
          }))}
        />
      </div>
    );
  },
  // Payables: migrated to ChartRenderer — switch bar / donut / treemap.
  // MSME vendors get orange color (45-day compliance); others red.
  payables: () => {
    const total = PAYABLES.reduce((s, p) => s + p.amount, 0);
    const msmeTotal = PAYABLES.filter((p) => p.msme).reduce((s, p) => s + p.amount, 0);
    const shape: DataShape = {
      kind: "categorical",
      title: "Top vendors you owe",
      subtitle: `₹${(total / 1e7).toFixed(2)}Cr payable · ₹${(msmeTotal / 1e5).toFixed(1)}L to MSMEs`,
      insight: `₹${(total / 1e7).toFixed(2)}Cr payable across vendors. ₹${(msmeTotal / 1e5).toFixed(1)}L is owed to MSME-registered suppliers — those must clear within 45 days per the MSME Development Act, or Section 43B(h) disallows the expense.`,
      entries: PAYABLES.slice(0, 8).map((p) => ({
        label: p.name,
        value: p.amount,
        color: p.msme ? "var(--orange)" : "var(--red)",
        caption: `${p.days}d aged${p.msme ? " · MSME (45d rule)" : ""} · ${p.category}`,
      })),
    };
    return <ChartRenderer shape={shape} defaultType="bar" />;
  },
  mis: () => (
    <div
      className="rounded-md overflow-hidden"
      style={{ background: "#fff", border: "1px solid var(--border)" }}
    >
      <div className="p-6" style={{ color: "#0F172A" }}>
        <p className="text-[12px] uppercase tracking-widest font-bold mb-1" style={{ color: "#64748B" }}>
          Management Information System
        </p>
        <p className="text-xl font-bold">Monthly MIS Report</p>
        <p className="text-xs mt-0.5" style={{ color: "#64748B" }}>
          Bandra Soap Pvt Ltd · March 2026
        </p>
        <hr className="my-4" style={{ borderColor: "#E2E8F0" }} />
        <p className="text-sm font-bold mb-3" style={{ color: "#0F172A" }}>P&amp;L Summary</p>
        <table className="w-full text-xs mb-4">
          <tbody>
            {[
              { label: "Revenue", value: `₹${(R.rev / 1e7).toFixed(2)} Cr`, bold: true },
              { label: "COGS", value: `₹${(R.cogs / 1e7).toFixed(2)} Cr` },
              { label: `Gross Profit (${K.gm.toFixed(0)}%)`, value: `₹${(R.gp / 1e7).toFixed(2)} Cr`, bold: true, color: "#16A34A" },
              { label: "OpEx", value: `₹${(R.indExp / 1e7).toFixed(2)} Cr` },
              { label: "EBITDA", value: `-₹${(Math.abs(R.ebitda) / 1e7).toFixed(2)} Cr`, bold: true, color: "#DC2626" },
              { label: "Net Loss", value: `-₹${(Math.abs(R.netPL) / 1e7).toFixed(2)} Cr`, bold: true, color: "#DC2626" },
            ].map((r) => (
              <tr key={r.label} style={{ borderTop: "1px solid #F1F5F9" }}>
                <td
                  className="py-1.5"
                  style={{ color: r.color || (r.bold ? "#0F172A" : "#475569"), fontWeight: r.bold ? 600 : 400 }}
                >
                  {r.label}
                </td>
                <td
                  className="py-1.5 text-right tabular-nums"
                  style={{
                    color: r.color || "#0F172A",
                    fontWeight: r.bold ? 700 : 500,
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
    </div>
  ),
  // Revenue trend: migrated to ChartRenderer — user can switch
  // between line / area / bar representations of the same 12-month data.
  "revenue-trend": () => {
    const maxIdx = R.ms.reduce((m, v, i) => (v > R.ms[m] ? i : m), 0);
    const shape: DataShape = {
      kind: "timeseries",
      title: "Monthly revenue · FY 2024-25",
      subtitle: `Total ₹${(R.rev / 1e7).toFixed(2)}Cr · ${K.yoy.toFixed(0)}% YoY`,
      insight:
        "Revenue peaked in April (₹16.8L) before a steady Q2-Q3 decline. Website D2C is growing 95% YoY while marketplaces returned heavily — D2C is the comeback lever.",
      points: MONTHS.map((m, i) => ({ x: m, y: R.ms[i] })),
      color: "var(--green)",
      highlight: {
        index: maxIdx,
        label: `${MONTHS[maxIdx]} ₹${fL(R.ms[maxIdx])}L`,
      },
    };
    return <ChartRenderer shape={shape} defaultType="line" />;
  },
  "cash-flow": () => (
    <ChatForecastChart
      title="Inflow vs outflow · running balance · next 6 weeks"
      weeks={CASH_FORECAST_WEEKS}
    />
  ),
  runway: () => {
    const months = R.cash / K.burn;
    const days = Math.round(months * 30);
    return (
      <div
        className="rounded-md p-5"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex flex-col items-center mb-4">
          <Gauge
            value={Math.min(days, 180)}
            min={0}
            max={180}
            thresholds={{ red: 30, yellow: 90 }}
            size={200}
            label="days of runway"
          />
          <p
            className="text-3xl font-bold mt-2"
            style={{
              color: days < 30 ? "var(--red)" : "var(--yellow)",
              fontFamily: "'Space Grotesk', sans-serif",
            }}
          >
            {days} days
          </p>
          <p className="text-xs" style={{ color: "var(--text-3)" }}>
            at current burn of ₹{fL(K.burn)}L/month
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <ChatKpi label="Cash on hand" value={`₹${fL(R.cash)}L`} />
          <ChatKpi
            label="Monthly burn"
            value={`₹${fL(K.burn)}L`}
            deltaColor="var(--red)"
          />
        </div>
      </div>
    );
  },
  // Expense breakdown: migrated to ChartRenderer — switch between
  // donut / bar / treemap for the same 6 expense categories.
  "expense-breakdown": () => {
    const totalExp =
      R.mkt + R.emp + R.cac + R.ful + R.orc + R.ovh + R.interest + R.cogs;
    const shape: DataShape = {
      kind: "composition",
      title: "Expense composition",
      subtitle: `Total spend FY 2024-25: ₹${(totalExp / 1e7).toFixed(2)}Cr`,
      insight: `Marketing + CAC together are ₹${((R.mkt + R.cac) / 1e7).toFixed(2)}Cr — larger than your Gross Profit. Cutting 30% here saves ~₹${((R.mkt + R.cac) * 0.3 / 12 / 1e5).toFixed(1)}L/mo and buys months of runway.`,
      total: totalExp,
      parts: [
        { label: "Marketing", value: R.mkt, color: "var(--red)" },
        { label: "Employees", value: R.emp, color: "var(--blue)" },
        { label: "CAC", value: R.cac, color: "var(--orange)" },
        { label: "COGS", value: R.cogs, color: "var(--purple)" },
        { label: "Fulfilment", value: R.ful, color: "var(--yellow)" },
        { label: "Overheads", value: R.ovh + R.orc, color: "var(--text-4)" },
      ],
    };
    return <ChartRenderer shape={shape} defaultType="donut" />;
  },
  waterfall: () => (
    <ChatWaterfall data={WATERFALL} title="P&L waterfall · Revenue to EBITDA" />
  ),
  "gst-recon": () => <ChatGstRecon period={RECONCILIATION.period} />,
  "gst-health": () => {
    const rating = GST_HEALTH.complianceRating;
    const ratingColor =
      rating === "A+" || rating === "A" ? "var(--green)"
      : rating === "B"                   ? "var(--blue)"
      : rating === "C"                   ? "var(--yellow)"
      :                                    "var(--red)";
    return (
    <div
      className="rounded-md p-5"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <div className="flex flex-col items-center mb-4">
        <div
          className="flex flex-col items-center justify-center rounded-full"
          style={{
            width: 180,
            height: 180,
            background: `color-mix(in srgb, ${ratingColor} 14%, transparent)`,
            border: `4px solid ${ratingColor}`,
          }}
        >
          <span
            className="text-6xl font-bold leading-none"
            style={{ color: ratingColor, fontFamily: "'Space Grotesk', sans-serif" }}
          >
            {rating}
          </span>
          <span className="text-[12px] uppercase tracking-wider mt-2" style={{ color: "var(--text-4)" }}>
            Compliance rating
          </span>
          <span className="text-[12px] mt-0.5" style={{ color: "var(--text-4)" }}>
            from INFINI
          </span>
        </div>
      </div>
      <div className="space-y-2">
        {[
          { label: "Filing streak", value: `${GST_HEALTH.filingStreak} months`, color: "var(--green)" },
          { label: "Avg days early", value: `${GST_HEALTH.avgDaysBeforeDue} days`, color: "var(--text-1)" },
          { label: "ITC match rate", value: `${GST_HEALTH.itcMatchRate}%`, color: "var(--blue)" },
          { label: "Excess ITC unclaimed", value: `₹${(GST_HEALTH.excessItcUnclaimed / 1e5).toFixed(1)}L`, color: "var(--yellow)" },
        ].map((m) => (
          <div
            key={m.label}
            className="flex items-center justify-between px-3 py-2 rounded-lg"
            style={{ background: "var(--bg-hover)" }}
          >
            <span className="text-xs" style={{ color: "var(--text-3)" }}>
              {m.label}
            </span>
            <span
              className="text-sm font-bold tabular-nums"
              style={{ color: m.color, fontFamily: "'Space Grotesk', sans-serif" }}
            >
              {m.value}
            </span>
          </div>
        ))}
      </div>
    </div>
    );
  },
  // Top customers: migrated to ChartRenderer — switch between
  // bar / donut / treemap for top 10 customers by revenue.
  "top-customers": () => {
    const total = TOP_CUSTOMERS.reduce((s, c) => s + c.revenue, 0);
    const shape: DataShape = {
      kind: "categorical",
      title: "Top customers by revenue",
      subtitle: `Top 10 = ₹${(total / 1e7).toFixed(2)}Cr of ₹${(R.rev / 1e7).toFixed(2)}Cr`,
      insight:
        "Nykaa, Amazon, and Website D2C drive ~70% of revenue. D2C has the highest LTV (₹98L) and lowest return rate (5.7%) — double down on direct acquisition.",
      entries: TOP_CUSTOMERS.slice(0, 10).map((c) => ({
        label: c.name,
        value: c.revenue,
        color:
          c.channel === "Marketplace"
            ? "var(--blue)"
            : c.channel === "D2C"
            ? "var(--green)"
            : "var(--purple)",
        caption: `${c.orders} orders · LTV ₹${(c.ltv / 1e5).toFixed(1)}L · ${c.channel}`,
      })),
    };
    return <ChartRenderer shape={shape} defaultType="bar" />;
  },
  // Health score: migrated to ChartRenderer — switches between
  // radar (default, shows shape at a glance) and bar (ranked dimensions).
  "health-score": () => {
    const avg =
      HEALTH_SCORES.reduce((s, h) => s + h.score, 0) / HEALTH_SCORES.length;
    const shape: DataShape = {
      kind: "radar",
      title: "Business health dimensions",
      subtitle: `Overall ${avg.toFixed(0)}/100 · weakest dimension drags the rest`,
      insight:
        "Growth (15/100) is dragging the overall score. Revenue is -55% YoY — rebuilding via Website D2C (+95%) is the fastest single lever.",
      axes: HEALTH_SCORES.map((h) => ({ name: h.label, max: 100 })),
      values: HEALTH_SCORES.map((h) => h.score),
      seriesName: "Bandra Soap",
      color: "var(--green)",
    };
    return <ChartRenderer shape={shape} defaultType="radar" />;
  },
  // Cohort retention heatmap. Rows = cohort quarters, cols = tenure periods.
  "cohort-retention": () => {
    const cols = ["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8"];
    const rows = COHORT_RETENTION.map((c) => c.cohort);
    // Pad each row to 8 cols with NaN for missing (future) quarters.
    const values = COHORT_RETENTION.map((c) => {
      const row: number[] = [];
      for (let i = 0; i < 8; i++) {
        row.push(c.retention[i] ?? NaN);
      }
      return row;
    });
    const shape: DataShape = {
      kind: "matrix",
      title: "Customer retention by cohort",
      subtitle: "Rows = acquisition quarter · cols = tenure · color = % still active",
      insight:
        "Q2 retention climbed from 68% (FY23 Q1) to 82% (FY24 Q2) — the product is getting stickier. Long-tail retention (Q8) is still only 21%, so refill-reminder WhatsApp flows could unlock the dormant half.",
      rows,
      cols,
      values,
      format: "percent",
      colorDirection: "higher-better",
    };
    return <ChartRenderer shape={shape} defaultType="heatmap" />;
  },
  // Money flow — Bridgewater-style animated particle stream.
  // Same component as the inline message; sized larger for the result pane.
  "money-flow": () => (
    <div
      className="rounded-lg p-4"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <p className="text-sm font-bold mb-1" style={{ color: "var(--text-1)" }}>
        Money flow · Revenue to Net P&amp;L
      </p>
      <p className="text-[12px] mb-3" style={{ color: "var(--text-4)" }}>
        Particle density = rupee volume · Marketing &amp; CAC pulse loudest
      </p>
      <MoneyMachineFlow height={460} />
    </div>
  ),
  // Customer LTV vs recency scatter.
  "customer-ltv": () => {
    // "Today" = April 15 2026 for computing days-since-last-order
    const TODAY = new Date("2026-04-15").getTime();
    const parseDate = (s: string): number => {
      const t = new Date(s).getTime();
      return Number.isNaN(t) ? TODAY : t;
    };
    const shape: DataShape = {
      kind: "scatter",
      title: "Customer LTV vs recency",
      subtitle: "Dot size = order count · color = channel · top-left is the ideal zone",
      insight:
        "Amazon has the highest LTV customer (₹112L over 298 orders) but 32% of those orders come back as returns. Website D2C has lower LTV per customer but cleaner margins — cheaper to grow.",
      points: TOP_CUSTOMERS.map((c) => {
        const daysSince = Math.max(
          0,
          Math.round((TODAY - parseDate(c.lastOrder)) / (1000 * 60 * 60 * 24))
        );
        return {
          x: daysSince,
          y: c.ltv,
          label: c.name,
          size: c.orders,
          category: c.channel,
        };
      }),
      xLabel: "Days since last order",
      yLabel: "Lifetime value",
      xIsCurrency: false,
      yIsCurrency: true,
    };
    return <ChartRenderer shape={shape} defaultType="bubble" />;
  },
  // Dead stock: ECharts treemap on desktop Result panel. Clicks dispatch
  // a liquidation question into Chat via the context's onAsk.
  "inventory-dead": ({ onAsk }) => (
    <DeadStockTreemap height={480} onAsk={onAsk} />
  ),
  // Returns: migrated to ChartRenderer — switch bar / donut / treemap.
  // Color by rate: red >20%, orange >10%, yellow otherwise.
  returns: () => {
    const shape: DataShape = {
      kind: "categorical",
      title: "Returns by channel",
      subtitle: `₹${(RETURNS_SUMMARY.totalReturns / 1e7).toFixed(2)}Cr returned · ${RETURNS_SUMMARY.returnRate.toFixed(1)}% of gross sales`,
      insight:
        "Amazon's return rate is 32.5% — 5.7× your Website D2C channel's 5.7%. Total returns this year: ₹1.62Cr across 847 credit notes.",
      entries: RETURNS_BY_CHANNEL.map((c) => ({
        label: c.channel,
        value: c.returns,
        color:
          c.rate > 20
            ? "var(--red)"
            : c.rate > 10
            ? "var(--orange)"
            : "var(--yellow)",
        caption: `${c.rate.toFixed(1)}% rate · ${c.count} credit notes`,
      })),
    };
    return <ChartRenderer shape={shape} defaultType="bar" />;
  },
  // Cyclic transactions: categorical bar sized by min(sales,purchases).
  // The min side is the "cycled amount" — that's what's actually at risk.
  "cyclic-transactions": () => {
    const shape: DataShape = {
      kind: "categorical",
      title: "Cyclic transactions · same party as buyer + seller",
      subtitle:
        "Bar = cycled amount (min of sales, purchases) · color = severity",
      insight:
        "Patel Traders is 70% cycled — their purchases from you nearly match your purchases from them. GST officers flag this as potential round-tripping. Document the business rationale before scrutiny or restructure.",
      entries: CYCLIC_TRANSACTIONS.map((c) => ({
        label: c.partyName,
        value: Math.min(c.totalSales, c.totalPurchases),
        color:
          c.severity === "high"
            ? "var(--red)"
            : c.severity === "medium"
            ? "var(--orange)"
            : "var(--yellow)",
        caption: `Sold ₹${(c.totalSales / 1e5).toFixed(1)}L · Bought ₹${(c.totalPurchases / 1e5).toFixed(1)}L · ${c.flag}`,
      })),
    };
    return <ChartRenderer shape={shape} defaultType="bar" />;
  },
  // Related-party: combined sales + purchases view as composition.
  "related-party": () => {
    const entries = [
      ...RELATED_PARTY_SALES.map((r) => ({
        label: `(Sale) ${r.partyName}`,
        value: r.invoiceValue,
        color: "var(--green)",
        caption: `${r.relationship} · ${r.invoiceCount} invoices`,
      })),
      ...RELATED_PARTY_PURCHASES.map((r) => ({
        label: `(Purchase) ${r.partyName}`,
        value: r.invoiceValue,
        color: "var(--red)",
        caption: `${r.relationship} · ${r.invoiceCount} invoices`,
      })),
    ];
    const shape: DataShape = {
      kind: "categorical",
      title: "Related-party transactions",
      subtitle: "Green = outward (sales) · red = inward (purchases)",
      insight:
        "₹74L in related-party transactions flagged. Keep third-party price benchmarks + a signed transfer-pricing policy + board minutes on file — that's your Section 40A(2) defense if the AO asks.",
      entries,
    };
    return <ChartRenderer shape={shape} defaultType="bar" />;
  },
  // Recurring revenue: monthly new vs repeat as a composition-over-time.
  // Using the timeseries shape with repeat % — cleaner than stacked bars.
  "recurring-revenue": () => {
    const shape: DataShape = {
      kind: "timeseries",
      title: "Repeat customer revenue %",
      subtitle: `Sticky-revenue trend · FY total: ${RECURRING_REVENUE.recurringPct.toFixed(0)}% recurring`,
      insight:
        "85% of revenue is recurring — the business is genuinely sticky. Monthly repeat % climbed from 68% (Apr) to 92% (Dec). Product-market fit is tightening even while total revenue slipped.",
      points: RECURRING_REVENUE.monthly.map((m) => ({
        x: m.month,
        y: m.repeatPct,
      })),
      color: "var(--green)",
      highlight: {
        index: RECURRING_REVENUE.monthly.reduce(
          (best, m, i, arr) =>
            m.repeatPct > arr[best].repeatPct ? i : best,
          0
        ),
        label: "",
      },
    };
    return <ChartRenderer shape={shape} defaultType="area" />;
  },
  // HSN-wise sales: categorical bar of top 8 HSN codes by taxable value.
  "hsn-wise": () => {
    const shape: DataShape = {
      kind: "categorical",
      title: "Sales by HSN code",
      subtitle: `${HSN_WISE_SALES.length} codes · GSTR-1 Table 12`,
      insight:
        "Hair oil (HSN 33059011) is 37% of taxable turnover — ₹3.42Cr. Your GSTR-1 Table 12 summary is compliant. All codes sit at 18% GST, so no rate-misclassification risk.",
      entries: HSN_WISE_SALES.map((h) => ({
        label: `${h.hsn} · ${h.particulars.slice(0, 30)}${h.particulars.length > 30 ? "…" : ""}`,
        value: h.taxableValue,
        color: "var(--purple)",
        caption: `${h.invoiceCount} invoices · ${h.avgRate}% rate`,
      })),
    };
    return <ChartRenderer shape={shape} defaultType="bar" />;
  },
  // State-wise sales: categorical bar of top 14 states.
  "state-wise": () => {
    const shape: DataShape = {
      kind: "categorical",
      title: "Sales by state",
      subtitle: "Taxable value per state · colors reflect home state vs outside",
      insight:
        "Maharashtra, Karnataka, and Delhi drive 62% of taxable sales. If you register in UP or Haryana, you convert IGST on those shipments into local CGST+SGST — better ITC utilisation.",
      entries: STATE_WISE_SALES.map((s) => ({
        label: s.state,
        value: s.taxableValue,
        // Maharashtra (home) in green; other major destinations in blue
        color: s.stateCode === "27" ? "var(--green)" : "var(--blue)",
        caption: `${s.invoiceCount} invoices · tax ₹${(s.tax / 1e5).toFixed(1)}L`,
      })),
    };
    return <ChartRenderer shape={shape} defaultType="bar" />;
  },
  // Filing delay: 2-row matrix (return type × month), heatmap colors.
  // colorDirection=higher-worse because higher delay-days = worse.
  "filing-delay": () => {
    const shape: DataShape = {
      kind: "matrix",
      title: "Filing delay days · 24 months",
      subtitle: "Green = on time · red = late · rows are GSTR-1 and GSTR-3B",
      insight: `${FILING_STATS.onTimeMonths} of ${FILING_STATS.totalMonthsTracked} filings on time (${((FILING_STATS.onTimeMonths / FILING_STATS.totalMonthsTracked) * 100).toFixed(0)}%). Slippages cluster in GSTR-3B, not GSTR-1 — meaning the data is ready but the cash to pay liability isn't. Prep 3B on the 15th anyway; ITC often covers the payable and you can file zero-cash.`,
      rows: [...FILING_DELAYS.returnTypes],
      cols: FILING_DELAYS.months,
      values: FILING_DELAYS.delayDays,
      format: "number",
      colorDirection: "higher-worse",
    };
    return <ChartRenderer shape={shape} defaultType="heatmap" />;
  },
  // Create-entry result panel: mini EntryDetail preview showing what
  // Riko has drafted — ledger impact + routing + next step.
  "create-entry": () => {
    const drafted = ENTRIES.find((e) => e.state === "pending" && e.source === "chat")
      ?? ENTRIES.find((e) => e.state === "pending")
      ?? ENTRIES[0];
    const typeLabel = ENTRY_TYPE_LABELS[drafted.type];
    const stateMeta = ENTRY_STATE_META[drafted.state];
    const approverLbl = ({
      any: "Any approver",
      accounts: "Accounts team",
      "accounts-head": "Accounts Head",
      admin: "Admin / Owner",
    } as const)[drafted.requiredApprover as "any" | "accounts" | "accounts-head" | "admin"];

    return (
      <div className="space-y-3">
        <div
          className="rounded-md p-5"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border)",
            borderLeft: `4px solid ${stateMeta.color}`,
          }}
        >
          <div className="flex items-center gap-2 mb-2 flex-wrap">
            <span
              className="text-[12px] font-bold uppercase tracking-widest"
              style={{ color: "var(--text-4)" }}
            >
              {typeLabel}
            </span>
            <span
              className="text-[12px] font-semibold px-2 py-0.5 rounded-md"
              style={{ background: stateMeta.bgColor, color: stateMeta.color }}
            >
              {stateMeta.label}
            </span>
          </div>
          <h2 className="text-lg font-bold" style={{ color: "var(--text-1)" }}>
            {drafted.partyName}
          </h2>
          <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
            {drafted.particulars}
          </p>
          <p
            className="text-3xl font-bold mt-3 tabular-nums"
            style={{
              color: "var(--green)",
              fontFamily: "'Space Grotesk', sans-serif",
            }}
          >
            ₹{drafted.amount.toLocaleString("en-IN")}
          </p>
        </div>

        <div
          className="rounded-md p-4"
          style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
        >
          <p
            className="text-[12px] uppercase tracking-wider font-bold mb-2"
            style={{ color: "var(--text-4)" }}
          >
            Ledger cascade on post
          </p>
          <table className="w-full text-[12px]">
            <tbody>
              {drafted.ledgerImpact.map((l, i) => (
                <tr
                  key={i}
                  style={{
                    borderTop: i > 0 ? "1px solid var(--border)" : "none",
                  }}
                >
                  <td className="py-1.5" style={{ color: "var(--text-1)" }}>
                    {l.ledger}
                  </td>
                  <td
                    className="py-1.5 text-right tabular-nums"
                    style={{
                      color: l.debit ? "var(--text-2)" : "var(--text-4)",
                      fontFamily: "'Space Grotesk', sans-serif",
                    }}
                  >
                    Dr {l.debit ? `₹${l.debit.toLocaleString("en-IN")}` : "—"}
                  </td>
                  <td
                    className="py-1.5 text-right tabular-nums"
                    style={{
                      color: l.credit ? "var(--text-2)" : "var(--text-4)",
                      fontFamily: "'Space Grotesk', sans-serif",
                    }}
                  >
                    Cr {l.credit ? `₹${l.credit.toLocaleString("en-IN")}` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div
          className="rounded-md p-4 flex items-center gap-3"
          style={{
            background: "color-mix(in srgb, var(--yellow) 10%, transparent)",
            border: "1px solid color-mix(in srgb, var(--yellow) 25%, transparent)",
          }}
        >
          <div
            className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0"
            style={{ background: "color-mix(in srgb, var(--yellow) 20%, transparent)" }}
          >
            <span style={{ color: "var(--yellow)", fontSize: 16 }}>⚡</span>
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[12px] font-bold" style={{ color: "var(--text-1)" }}>
              Next: approval from {approverLbl}
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
              Value band ₹{(drafted.amount / 1e5).toFixed(1)}L routes to {approverLbl.toLowerCase()}.
              They&apos;ll see this in their queue; rejected drafts return with a reason.
            </p>
          </div>
        </div>
      </div>
    );
  },
  // ── Upload result renderers ────────────────────────────────────
  // Desktop-only rich views. Each mirrors the left-side Exchange
  // card but goes deeper (full ledger cascade, full row preview).
  "upload-bill": () => <UploadBillResult />,
  "upload-invoice": () => <UploadInvoiceResult />,
  "upload-bank-recon": () => <UploadBankReconResult />,
  "upload-batch-sales": () => <UploadBatchResult kind="batch-sales" />,
  "upload-batch-purchase": () => <UploadBatchResult kind="batch-purchase" />,
  "upload-batch-receipt": () => <UploadBatchResult kind="batch-receipt" />,
  "upload-batch-expense": () => <UploadBatchResult kind="batch-expense" />,
  "upload-batch-inventory": () => <UploadBatchResult kind="batch-inventory" />,
  // Procedure launches render their full UX in the chat thread itself
  // (the ChatProcedureLaunch widget). The right-side result panel
  // shows a stand-in pointer instead of duplicating the working state.
  "run-procedure": () => <RunProcedureResultPane />,
  // Voucher creation renders inline (ChatEntryLaunch); no canvas pane.
  "create-voucher": () => null as unknown as JSX.Element,
  // Post to Tally renders inline (ChatPostToTally); no canvas pane.
  "post-to-tally": () => null as unknown as JSX.Element,
  financing: () => null as unknown as JSX.Element,
  // Live cards render inline in the thread; no desktop result panel.
  "riko-brain": () => null as unknown as JSX.Element,
  "ocr-live": () => null as unknown as JSX.Element,
  unknown: () => (
    <div
      className="rounded-md p-5 text-center"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <Sparkles
        size={20}
        className="mx-auto mb-2"
        style={{ color: "var(--green)" }}
      />
      <p className="text-sm font-semibold" style={{ color: "var(--text-1)" }}>
        Ask Riko a question to see the result here
      </p>
      <p className="text-xs mt-1" style={{ color: "var(--text-3)" }}>
        Try the categorized prompts on the left.
      </p>
    </div>
  ),
};

/* ═══════════════════════════════════════════════════════════════
   Result components for upload intents — desktop right-panel views.
   More detail than the left-panel Exchange cards (full ledger
   cascade, full-file row table, column mapping).
   ═══════════════════════════════════════════════════════════════ */

function UploadResultHero({
  icon: Icon,
  filename,
  subtitle,
  headline,
  headlineColor = "var(--green)",
  accentColor = "var(--green)",
}: {
  icon: LucideIcon;
  filename: string;
  subtitle: string;
  headline: string;
  headlineColor?: string;
  accentColor?: string;
}) {
  return (
    <div
      className="rounded-md p-5"
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
        borderLeft: `4px solid ${accentColor}`,
      }}
    >
      <div className="flex items-center gap-2 mb-2">
        <Icon size={20} style={{ color: accentColor, flexShrink: 0 }} />
        <div className="min-w-0">
          <p className="text-xs font-semibold truncate" style={{ color: "var(--text-2)" }}>
            {filename}
          </p>
          <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
            {subtitle}
          </p>
        </div>
      </div>
      <p
        className="text-3xl font-bold mt-2 tabular-nums"
        style={{ color: headlineColor, fontFamily: "'Space Grotesk', sans-serif" }}
      >
        {headline}
      </p>
    </div>
  );
}

function LedgerCascadeTable({
  impacts,
}: {
  impacts: { ledger: string; debit?: number; credit?: number }[];
}) {
  return (
    <div
      className="rounded-md p-4"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <p
        className="text-[12px] uppercase tracking-wider font-bold mb-2"
        style={{ color: "var(--text-4)" }}
      >
        Ledger cascade on post
      </p>
      <table className="w-full text-[12px]">
        <tbody>
          {impacts.map((l, i) => (
            <tr
              key={i}
              style={{ borderTop: i > 0 ? "1px solid var(--border)" : "none" }}
            >
              <td className="py-1.5" style={{ color: "var(--text-1)" }}>
                {l.ledger}
              </td>
              <td
                className="py-1.5 text-right tabular-nums"
                style={{
                  color: l.debit ? "var(--text-2)" : "var(--text-4)",
                  fontFamily: "'Space Grotesk', sans-serif",
                }}
              >
                Dr {l.debit ? `₹${l.debit.toLocaleString("en-IN")}` : "—"}
              </td>
              <td
                className="py-1.5 text-right tabular-nums"
                style={{
                  color: l.credit ? "var(--text-2)" : "var(--text-4)",
                  fontFamily: "'Space Grotesk', sans-serif",
                }}
              >
                Cr {l.credit ? `₹${l.credit.toLocaleString("en-IN")}` : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function UploadBillResult() {
  const b = CHAT_BILL_UPLOAD;
  return (
    <div className="space-y-3">
      <UploadResultHero
        icon={UPLOAD_KIND_ICON["bill"]}
        filename={b.fileName}
        subtitle={`${b.vendorName} · ${b.gstin} · ${b.invoiceDate}`}
        headline={`₹${b.total.toLocaleString("en-IN")}`}
      />
      <LedgerCascadeTable impacts={b.ledgerImpact} />
      <div
        className="rounded-md p-4"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <p
          className="text-[12px] uppercase tracking-wider font-bold mb-2"
          style={{ color: "var(--text-4)" }}
        >
          OCR confidence
        </p>
        <div className="flex items-center gap-3">
          <div className="flex-1">
            <div
              className="h-2 rounded-full overflow-hidden"
              style={{ background: "var(--bg-hover)" }}
            >
              <div
                style={{
                  width: `${b.confidence * 100}%`,
                  height: "100%",
                  background: "var(--green)",
                }}
              />
            </div>
          </div>
          <p
            className="text-sm font-bold tabular-nums"
            style={{ color: "var(--green)", fontFamily: "'Space Grotesk', sans-serif" }}
          >
            {Math.round(b.confidence * 100)}%
          </p>
        </div>
        {b.lowConfidenceFields.length > 0 && (
          <p className="text-[12px] mt-2" style={{ color: "var(--yellow)" }}>
            ⚠ Low confidence: {b.lowConfidenceFields.join(", ")}
          </p>
        )}
      </div>
    </div>
  );
}

function UploadInvoiceResult() {
  const inv = CHAT_INVOICE_UPLOAD;
  return (
    <div className="space-y-3">
      <UploadResultHero
        icon={UPLOAD_KIND_ICON["invoice"]}
        filename={inv.fileName}
        subtitle={`${inv.buyerName} · ${inv.gstin} · ${inv.invoiceDate}`}
        headline={`₹${(inv.total / 1e5).toFixed(1)}L`}
      />
      <LedgerCascadeTable impacts={inv.ledgerImpact} />
      <div
        className="rounded-md p-4"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <p
          className="text-[12px] uppercase tracking-wider font-bold mb-2"
          style={{ color: "var(--text-4)" }}
        >
          Tax applied
        </p>
        <div className="grid grid-cols-2 gap-3 text-[12px]">
          <div>
            <p style={{ color: "var(--text-4)" }}>Taxable value</p>
            <p
              className="text-sm font-bold tabular-nums"
              style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
            >
              ₹{inv.taxable.toLocaleString("en-IN")}
            </p>
          </div>
          <div>
            <p style={{ color: "var(--text-4)" }}>IGST 18%</p>
            <p
              className="text-sm font-bold tabular-nums"
              style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
            >
              ₹{inv.igst.toLocaleString("en-IN")}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function UploadBankReconResult() {
  const s = BANK_STATEMENT_UPLOAD;
  return (
    <div className="space-y-3">
      <UploadResultHero
        icon={UPLOAD_KIND_ICON["bank-statement"]}
        filename={s.fileName}
        subtitle={`${s.accountNumber} · ${s.period}`}
        headline={`${s.matched}/${s.totalLines} matched`}
        headlineColor="var(--blue)"
        accentColor="var(--blue)"
      />

      {/* Per-line table */}
      <div
        className="rounded-md overflow-hidden"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="px-4 py-2.5" style={{ borderBottom: "1px solid var(--border)" }}>
          <p className="text-[12px] uppercase tracking-wider font-bold" style={{ color: "var(--text-4)" }}>
            Transaction lines
          </p>
        </div>
        <div className="divide-y" style={{ borderColor: "var(--border)" }}>
          {s.lines.map((l, i) => (
            <div
              key={i}
              className="flex items-start gap-3 px-4 py-2"
              style={{ borderTop: i > 0 ? "1px solid var(--border)" : "none" }}
            >
              <div className="min-w-[76px]">
                <p className="text-[12px] font-mono" style={{ color: "var(--text-3)" }}>
                  {l.date.slice(5)}
                </p>
                <span
                  className="text-[12px] uppercase tracking-wider font-bold"
                  style={{ color: l.type === "credit" ? "var(--green)" : "var(--red)" }}
                >
                  {l.type}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[12px] font-semibold truncate" style={{ color: "var(--text-1)" }}>
                  {l.description}
                </p>
                <p
                  className="text-[12px]"
                  style={{ color: l.match ? "var(--green)" : "var(--yellow)" }}
                >
                  {l.match ?? "⚠ No auto-match — needs review"}
                </p>
              </div>
              <p
                className="text-[12px] tabular-nums font-semibold"
                style={{
                  color: l.type === "credit" ? "var(--green)" : "var(--red)",
                  fontFamily: "'Space Grotesk', sans-serif",
                }}
              >
                {l.type === "credit" ? "+" : "-"}₹{l.amount.toLocaleString("en-IN")}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function UploadBatchResult({ kind }: { kind: UploadKind }) {
  if (
    kind === "bill" ||
    kind === "invoice" ||
    kind === "bank-statement" ||
    kind === "purchase-order" ||
    kind === "gr-note" ||
    kind === "salary-slip" ||
    kind === "scanned-bill-photo"
  ) return null;
  const sample = BATCH_UPLOAD_SAMPLES[kind];
  const meta = UPLOAD_KIND_META[kind];
  return (
    <div className="space-y-3">
      <UploadResultHero
        icon={UPLOAD_KIND_ICON[kind]}
        filename={sample.fileName}
        subtitle={`${sample.totalRows} rows · ${sample.columns.length} columns · → ${ENTRY_TYPE_LABELS[meta.voucherType]}`}
        headline={
          sample.totalValue < 0
            ? `-₹${(Math.abs(sample.totalValue) / 1e5).toFixed(1)}L`
            : sample.totalValue >= 1e7
            ? `₹${(sample.totalValue / 1e7).toFixed(2)}Cr`
            : `₹${(sample.totalValue / 1e5).toFixed(1)}L`
        }
      />

      {/* Column mapping card */}
      <div
        className="rounded-md p-4"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <p
          className="text-[12px] uppercase tracking-wider font-bold mb-2"
          style={{ color: "var(--text-4)" }}
        >
          Column mapping
        </p>
        <div className="flex flex-wrap gap-1.5">
          {sample.columns.map((c) => (
            <span
              key={c}
              className="text-[12px] font-mono px-2 py-1 rounded-md"
              style={{
                background: "var(--bg-hover)",
                color: "var(--text-2)",
                border: "1px solid var(--border)",
              }}
            >
              {c}
            </span>
          ))}
        </div>
      </div>

      {/* Full row preview */}
      <div
        className="rounded-md overflow-hidden"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="px-4 py-2.5 flex items-center justify-between" style={{ borderBottom: "1px solid var(--border)" }}>
          <p className="text-[12px] uppercase tracking-wider font-bold" style={{ color: "var(--text-4)" }}>
            First {sample.rows.length} of {sample.totalRows} rows
          </p>
          <div className="flex items-center gap-3 text-[12px]">
            <span style={{ color: "var(--green)" }}>✓ {sample.okCount} ok</span>
            <span style={{ color: "var(--yellow)" }}>⚠ {sample.warnCount} review</span>
            <span style={{ color: "var(--red)" }}>✗ {sample.errorCount} skipped</span>
          </div>
        </div>
        <div className="p-2 space-y-1">
          {sample.rows.map((r, i) => (
            <BatchPreviewRow key={i} {...r} />
          ))}
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   Empty state — categorized prompts
   ═══════════════════════════════════════════════════════════════ */
/* Empty-state prompts that are backed by REAL gateway data — these
 *  skip the mock classifier and fire the live brain (when live mode is
 *  on), so the demo's flagship questions show actual Tally figures.
 *  Verified on company 77: receivables ₹14.05L, payables ₹37.68L,
 *  monthly sales series, top customers. The rest stay mock until their
 *  RPCs exist (2B recon, filing, cyclic, recurring %, state-wise, …). */
const LIVE_PROMPTS = new Set<string>([
  "Who owes me money?",
  "Who do I owe?",
  "Revenue trend this year",
  "Top customers by revenue",
  // Round 2 — backed by real RPCs (cash + monthly burn / expense
  // ledgers / top-customer LTV+recency). Dead stock stays mock: the
  // inventory fn returns no last-sale/value data for this company.
  "What's my cash runway?",
  "Money flow diagram",
  "Customer LTV vs recency",
]);

/* Only prompts that return a real, gateway-backed answer are shown (every
   one is in LIVE_PROMPTS above). The earlier Compliance + Operations prompts
   (2B recon, filing calendar, cyclic, related-party, recurring %, state-wise
   sales, dead stock, create-invoice) are PARKED until their RPCs exist — we'd
   rather show fewer working chips than dead-end the user. Re-add a category
   here once its prompts are LIVE-backed. "Money flow diagram" (a cash-flow
   viz) sits under Cash & runway. */
const PROMPT_CATEGORIES = [
  {
    title: "Cash & runway",
    Icon: Wallet,
    color: "var(--green)",
    prompts: [
      "What's my cash runway?",
      "Who owes me money?",
      "Who do I owe?",
      "Money flow diagram",
    ],
  },
  {
    title: "Growth",
    Icon: TrendingUp,
    color: "var(--purple)",
    prompts: [
      "Revenue trend this year",
      "Top customers by revenue",
      "Customer LTV vs recency",
    ],
  },
];

/* ═══════════════════════════════════════════════════════════════
   Input bar
   ═══════════════════════════════════════════════════════════════
   Mobile keyboard handling: on iOS the virtual keyboard shrinks
   the visual viewport but doesn't fire window resize. We listen
   to window.visualViewport so the sticky input stays visible above
   the keyboard instead of vanishing behind it. */
/** One row in the "+" add-source menu. */
function AddSourceItem({
  icon: Icon,
  label,
  sub,
  badge,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  sub?: string;
  badge?: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="w-full flex items-center gap-2.5 px-3 py-2 text-left cursor-pointer transition-colors"
      style={{ background: "transparent" }}
      onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-hover)")}
      onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
    >
      <Icon size={15} style={{ color: "var(--text-2)", flexShrink: 0 }} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>
            {label}
          </span>
          {badge && (
            <span
              className="text-[12px] font-bold uppercase tracking-wider px-1 py-0.5 rounded"
              style={{ color: "var(--text-4)", background: "var(--bg-primary)", border: "1px solid var(--border)" }}
            >
              {badge}
            </span>
          )}
        </div>
        {sub && (
          <p className="text-[12px] mt-0.5 truncate" style={{ color: "var(--text-4)" }}>
            {sub}
          </p>
        )}
      </div>
    </button>
  );
}

/** ChatGPT-style attachment: filename + classified kind + the actual File.
 *  The File is only used transiently in the parent's send handler (for the
 *  real OCR upload). The rest survives in the persisted message shape as
 *  `attachment: {fileName, kind}` — File objects don't serialize. */
export interface ChatAttachment {
  fileName: string;
  kind: UploadKind;
  file: File;
}

function InputBar({
  value,
  onChange,
  onSend,
  onSendFile,
  onStageFile,
  onUnstageFile,
  placeholder = "Ask Riko anything...",
  busy = false,
  onStop,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  /** True while an agentic run is in flight — the Send button becomes a Stop button. */
  busy?: boolean;
  /** Stop the in-flight run (wired to the active AgentChatCard). */
  onStop?: () => void;
  /** Send a file (PDF / CSV / Excel / image) with the currently-typed message.
   *  Parent kicks off the real upload flow (OCR for PDF/image; CSV path is the
   *  legacy mock for now). Called with the staged attachment + typed text. */
  onSendFile?: (attachments: ChatAttachment[], text: string) => void;
  /** Fired the moment a PDF/image is attached, so the parent can start OCR while
   *  the user is still typing — the read finishes behind the typing, not after Send. */
  onStageFile?: (file: File) => void;
  /** Fired when a chip is removed, so the parent can cancel a not-yet-started prefetch. */
  onUnstageFile?: (file: File) => void;
  placeholder?: string;
}) {
  // Track keyboard inset. On desktop this stays 0.
  const [kbInset, setKbInset] = useState(0);
  // Pending attachments (0..N) waiting for the user to hit send.
  // Each includes the actual File — needed for the OCR upload in the parent's
  // handleSendFile. Files are dropped at send time (not persisted in the message).
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  // Drag-over visual state
  const [dragOver, setDragOver] = useState(false);
  // "+" add-source menu (upload / connect Drive / Tally)
  const [menuOpen, setMenuOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!vv) return;
    const update = () => {
      // How much of the bottom is covered by the virtual keyboard.
      // vv.height shrinks when the keyboard opens; layout viewport doesn't.
      const inset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      setKbInset(inset);
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);

  // When keyboard is open (inset > 0), sit directly above it.
  // When closed, keep our default sticky position above the 60px bottom nav.
  const bottomStyle =
    kbInset > 0
      ? { bottom: `${kbInset}px` }
      : undefined;

  const pickFile = (f: File) => {
    const name = f.name || "uploaded-file";
    const kind = classifyUpload(name);
    const isDoc = f.type === "application/pdf" || f.type.startsWith("image/");
    // Multi-file batching is doc-only (PDF/image) — spreadsheets still ride the
    // single-file legacy mock (MVP-2 wires real spreadsheet upload). If the user
    // tries to mix, toast a warning and keep the current selection.
    if (attachments.length > 0) {
      const batchIsDocs = attachments.every(
        (a) => a.file.type === "application/pdf" || a.file.type.startsWith("image/"),
      );
      if (!batchIsDocs || !isDoc) {
        window.dispatchEvent(new CustomEvent("riko:toast", {
          detail: "Multi-file attach supports PDF/image only. Send the current file first, then attach the other one.",
        }));
        return;
      }
    }
    setAttachments((prev) => [...prev, { fileName: name, kind, file: f }]);
    // Prefetch: start OCR immediately for docs so it overlaps the user's typing.
    if (isDoc) onStageFile?.(f);
  };

  const removeAttachment = (idx: number) => {
    const f = attachments[idx]?.file;
    if (f) onUnstageFile?.(f);
    setAttachments((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSendLocal = () => {
    if (busy) return; // a run is in flight — the button is Stop, not Send
    if (attachments.length > 0 && onSendFile) {
      onSendFile(attachments, value);
      setAttachments([]);
      onChange("");
      return;
    }
    onSend();
  };

  const canSend = attachments.length > 0 || value.trim().length > 0;

  return (
    <div
      // Mobile: pinned above the bottom-nav via fixed positioning so it
      // never floats inside the message column when the scroll context
      // gets confused by nested flex layouts (Mobile Safari especially).
      // Desktop (md+): inside the two-pane column, sticky to its bottom.
      className="fixed bottom-[calc(60px+env(safe-area-inset-bottom,0px))] left-0 right-0 z-30 md:static md:bottom-auto md:left-auto md:right-auto md:z-auto px-4 py-3"
      style={{
        background: "var(--bg-primary)",
        borderTop: "1px solid var(--border)",
        ...bottomStyle,
      }}
      onDragOver={(e) => {
        if (!onSendFile) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        if (!onSendFile) return;
        e.preventDefault();
        setDragOver(false);
        const files = Array.from(e.dataTransfer.files ?? []);
        for (const f of files) pickFile(f);
      }}
    >
      {/* Pending attachment chips — one row per file, each removable. */}
      {attachments.length > 0 && (
        <div className="mb-2 flex flex-col gap-1.5">
          {attachments.map((a, idx) => {
            const Icon = UPLOAD_KIND_ICON[a.kind];
            const isDoc = a.file.type === "application/pdf" || a.file.type.startsWith("image/");
            const sub = isDoc
              ? "Riko will read this and answer your question"
              : `Detected as ${UPLOAD_KIND_META[a.kind].label}`;
            return (
              <div
                key={`${a.fileName}-${idx}`}
                className="flex items-center gap-2 rounded-lg px-3 py-2"
                style={{
                  background: "color-mix(in srgb, var(--green) 10%, var(--bg-surface))",
                  border: "1px solid color-mix(in srgb, var(--green) 30%, transparent)",
                }}
              >
                <span className="inline-flex items-center" aria-hidden>
                  <Icon size={16} style={{ color: "var(--text-2)" }} />
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-[12px] font-semibold truncate" style={{ color: "var(--text-1)" }}>
                    {a.fileName}
                  </p>
                  <p className="text-[12px]" style={{ color: "var(--text-3)" }}>{sub}</p>
                </div>
                <button
                  onClick={() => removeAttachment(idx)}
                  className="rounded-md cursor-pointer p-1 transition-colors hover:opacity-70"
                  aria-label={`Remove ${a.fileName}`}
                  style={{ color: "var(--text-3)" }}
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Drag-over overlay hint */}
      {dragOver && (
        <div
          className="mb-2 flex items-center justify-center rounded-lg py-3 border-2 border-dashed"
          style={{
            background: "color-mix(in srgb, var(--green) 8%, transparent)",
            borderColor: "var(--green)",
            color: "var(--green)",
          }}
        >
          <Paperclip size={14} className="mr-2" />
          <span className="text-[12px] font-semibold">Drop to attach — Riko will draft the entries</span>
        </div>
      )}

      <div
        className="riko-composer flex items-center gap-2 rounded-2xl px-2.5 py-2"
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border)",
          transition: "border-color .15s, box-shadow .15s",
        }}
      >
        {/* "+" add-source menu (only shown if onSendFile is wired in).
            Upload from device, batch upload, or connect a source —
            the Claude / Ramp pattern. */}
        {onSendFile && (
          <div className="relative flex-shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              accept=".pdf,.csv,.xls,.xlsx,image/*"
              multiple
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                for (const f of files) pickFile(f);
                // Reset so picking the same file twice still fires
                e.target.value = "";
              }}
            />
            <button
              onClick={() => setMenuOpen((o) => !o)}
              className="rounded-lg cursor-pointer transition-colors flex items-center justify-center flex-shrink-0"
              style={{
                width: 36,
                height: 36,
                color: attachments.length > 0 || menuOpen ? "var(--green)" : "var(--text-3)",
                background:
                  attachments.length > 0 || menuOpen
                    ? "color-mix(in srgb, var(--green) 12%, transparent)"
                    : "transparent",
              }}
              aria-label="Add a file or connect a source"
              title="Upload a file or connect a source"
            >
              <Plus
                size={18}
                style={{
                  transform: menuOpen ? "rotate(45deg)" : "none",
                  transition: "transform 150ms",
                }}
              />
            </button>

            {menuOpen && (
              <>
                {/* click-away catcher */}
                <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
                <div
                  className="absolute left-0 z-50 rounded-lg py-1"
                  style={{
                    bottom: "calc(100% + 8px)",
                    minWidth: 248,
                    background: "var(--bg-surface)",
                    border: "1px solid var(--border)",
                    boxShadow: "0 12px 32px rgba(0,0,0,0.32)",
                  }}
                >
                  <AddSourceItem
                    icon={Upload}
                    label="Upload from device"
                    sub="PDF bill, bank statement, CSV / Excel"
                    onClick={() => {
                      setMenuOpen(false);
                      fileInputRef.current?.click();
                    }}
                  />
                  <AddSourceItem
                    icon={Files}
                    label="Upload a batch"
                    sub="A whole folder of bills or receipts"
                    onClick={() => {
                      setMenuOpen(false);
                      window.dispatchEvent(new CustomEvent("riko:open-batch-tray"));
                    }}
                  />
                  <div className="my-1 h-px" style={{ background: "var(--border)" }} />
                  <AddSourceItem
                    icon={Cloud}
                    label="Connect Google Drive"
                    sub="Pull statements + invoices"
                    badge="Demo"
                    onClick={() => {
                      setMenuOpen(false);
                      window.dispatchEvent(
                        new CustomEvent("riko:toast", {
                          detail: "Google Drive connects in Settings — demo only",
                        }),
                      );
                    }}
                  />
                  <AddSourceItem
                    icon={HardDrive}
                    label="Browse Tally documents"
                    sub="Riko already reads your Tally"
                    badge="Demo"
                    onClick={() => {
                      setMenuOpen(false);
                      window.dispatchEvent(
                        new CustomEvent("riko:toast", {
                          detail: "Riko reads Tally today — write-back is a labelled preview",
                        }),
                      );
                    }}
                  />
                </div>
              </>
            )}
          </div>
        )}

        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSendLocal();
            }
          }}
          placeholder={attachments.length > 0 ? "Add a note (optional)..." : placeholder}
          aria-label="Ask Riko a question"
          className="flex-1 bg-transparent text-sm min-w-0 py-2"
          style={{ color: "var(--text-1)" }}
        />
        {busy ? (
          <button
            onClick={() => onStop?.()}
            className="rounded-lg cursor-pointer transition-opacity flex items-center justify-center"
            style={{ background: "var(--red)", width: 40, height: 40 }}
            aria-label="Stop"
            title="Stop"
          >
            <Square size={14} color="white" fill="white" />
          </button>
        ) : (
          <button
            onClick={handleSendLocal}
            disabled={!canSend}
            className="rounded-lg cursor-pointer transition-opacity disabled:opacity-40 flex items-center justify-center"
            style={{
              background: canSend ? "var(--green)" : "var(--bg-hover)",
              width: 40,
              height: 40,
            }}
            aria-label="Send message"
          >
            <Send
              size={16}
              color={canSend ? "white" : "var(--text-4)"}
            />
          </button>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   ChatOutline — a "jump to" navigator for long conversations.
   Modeled on the session-chapter table-of-contents pattern: each
   user turn is a chapter heading you can jump straight to. Floats at
   the top-right of the thread and only appears once the conversation
   is long enough to be worth navigating (>= 4 turns).
   ═══════════════════════════════════════════════════════════════ */
function ChatOutline({
  turns,
  onJump,
}: {
  turns: { id: string; text: string }[];
  onJump: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (turns.length < 4) return null;
  return (
    <div className="absolute top-2 right-2 z-20">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 rounded-full cursor-pointer transition-opacity hover:opacity-90 px-2.5 py-1.5"
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border)",
          color: "var(--text-2)",
          boxShadow: "0 2px 10px rgba(0,0,0,0.08)",
        }}
        aria-label="Jump to a question in this conversation"
        aria-expanded={open}
        title="Jump to a question"
      >
        <List size={14} />
        <span className="text-[12px] font-semibold hidden sm:inline">Jump to</span>
        <span
          className="text-[12px] font-mono rounded-full px-1.5 tabular-nums"
          style={{ background: "var(--bg-hover)", color: "var(--text-3)" }}
        >
          {turns.length}
        </span>
      </button>

      {open && (
        <>
          {/* click-away catcher */}
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            className="absolute right-0 z-50 mt-2 rounded-xl overflow-hidden"
            style={{
              top: "100%",
              width: 300,
              maxWidth: "80vw",
              background: "var(--bg-surface)",
              border: "1px solid var(--border)",
              boxShadow: "0 16px 44px rgba(0,0,0,0.22)",
            }}
          >
            <div
              className="px-3 py-2 text-[12px] font-bold uppercase tracking-widest"
              style={{ color: "var(--text-4)", borderBottom: "1px solid var(--border)" }}
            >
              In this conversation
            </div>
            <div className="max-h-[52vh] overflow-y-auto py-1">
              {turns.map((t, i) => (
                <button
                  key={t.id}
                  onClick={() => {
                    onJump(t.id);
                    setOpen(false);
                  }}
                  className="flex items-start gap-2.5 w-full px-3 py-2 text-left cursor-pointer transition-colors"
                  style={{ color: "var(--text-2)" }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-hover)")}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                >
                  <span
                    className="text-[12px] font-mono mt-0.5 flex-shrink-0 tabular-nums"
                    style={{ color: "var(--text-4)" }}
                  >
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span className="text-[12px] leading-snug line-clamp-2">{t.text}</span>
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   Result panel (desktop) — renders the active assistant message's
   chart/widget full-width, with demo-quality action icons in the
   header (edit/download/share are decorative). When conversation
   is empty, shows an onboarding state with category prompts.
   ═══════════════════════════════════════════════════════════════ */
/** Side-panel preview of a chat-answer export ("make a spreadsheet of this").
 *  Renders the exact generated .xls/.doc (same HTML the download carries) in
 *  an isolated iframe, so the user sees the file content in the canvas like
 *  any other deliverable — and can re-download it from here. */
function ExportPreviewPanel({
  preview,
  onClose,
}: {
  preview: { filename: string; format: "xlsx" | "docx"; html: string };
  onClose: () => void;
}) {
  const download = () => {
    const mime = preview.format === "xlsx" ? "application/vnd.ms-excel" : "application/msword";
    const blob = new Blob(["﻿", preview.html], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = preview.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div
        className="sticky top-0 z-10 flex items-center justify-between px-5 py-3"
        style={{ background: "var(--bg-secondary)", borderBottom: "1px solid var(--border)" }}
      >
        <div className="flex items-center gap-2 min-w-0">
          {preview.format === "xlsx"
            ? <FileSpreadsheet size={14} style={{ color: "var(--green)", flexShrink: 0 }} />
            : <FileText size={14} style={{ color: "var(--blue)", flexShrink: 0 }} />}
          <span className="text-sm font-semibold truncate font-mono" style={{ color: "var(--text-1)" }}>{preview.filename}</span>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <button onClick={download} className="p-1.5 rounded-md cursor-pointer transition-opacity hover:opacity-70" style={{ color: "var(--text-3)" }} title="Download the file" aria-label="Download the file">
            <Download size={14} />
          </button>
          <button onClick={onClose} className="p-1.5 rounded-md cursor-pointer transition-opacity hover:opacity-70" style={{ color: "var(--text-3)" }} title="Close preview" aria-label="Close preview">
            <X size={15} />
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-hidden" style={{ background: "#fff" }}>
        <iframe title={preview.filename} srcDoc={preview.html} className="w-full h-full" style={{ border: "none", background: "#fff" }} />
      </div>
      <div className="px-5 py-2 text-[12px]" style={{ color: "var(--text-4)", borderTop: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
        Live figures from your Tally books · {preview.format === "xlsx" ? "opens in Excel / Sheets" : "opens in Word / Docs"} · this is the file that downloaded.
      </div>
    </div>
  );
}

function ResultPanel({
  currentIntent,
  hasMessages,
  onAsk,
  onClose,
  forceBrain = false,
}: {
  currentIntent: Intent | null;
  hasMessages: boolean;
  onAsk: (q: string) => void;
  /** Desktop only — collapse the canvas back to a single-column thread. */
  onClose?: () => void;
  /** Render the brain result panel regardless of the latest intent — set when
   *  the user clicked an older card's "in the side panel" pill. */
  forceBrain?: boolean;
}) {
  const intent = currentIntent;
  // When force-opened from an old card, show the brain panel even if the latest
  // turn's intent isn't riko-brain.
  const showBrain = intent === "riko-brain" || forceBrain;
  const active = !!intent || forceBrain;
  const Renderer = intent && !forceBrain ? RESULT_RENDERERS[intent] : null;
  const label = showBrain ? (INTENT_LABELS["riko-brain"] ?? "Live answer") : intent ? INTENT_LABELS[intent] : "Result";

  // Ref to the scrollable content area — passed to exporters so they
  // can find the chart's canvas or svg and rasterize it.
  const contentRef = useRef<HTMLDivElement | null>(null);
  // Tiny inline toast for export feedback (no toast library dep).
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(t);
  }, [toast]);

  // The full tables come from the last published brain result (the panel body
  // renders them too). Read at click time so the button reflects live state.
  const [tableCount, setTableCount] = useState(0);
  useEffect(() => {
    const sync = () => setTableCount(getLastBrainResult()?.tables?.length ?? 0);
    sync();
    window.addEventListener(BRAIN_RESULT_EVENT, sync as EventListener);
    return () => window.removeEventListener(BRAIN_RESULT_EVENT, sync as EventListener);
  }, []);

  const stamp = () => new Date().toISOString().slice(0, 10);

  const handleDownloadCharts = async () => {
    if (!active) return;
    const filename = `riko-${slugify(label)}-charts-${stamp()}.pdf`;
    const ok = await downloadChartsAsPdf(contentRef.current, filename, label);
    setToast(ok ? `Downloaded ${filename}` : "No charts to export for this view");
  };

  const handleDownloadTable = async () => {
    if (!active) return;
    const tables = getLastBrainResult()?.tables ?? [];
    const filename = `riko-${slugify(label)}-table-${stamp()}.pdf`;
    const ok = await downloadTableAsPdf(tables, filename);
    setToast(ok ? `Downloaded ${filename}` : "No table to export for this view");
  };

  const handleShare = () => {
    if (!active) return;
    shareToWhatsApp(
      `Sharing from Riko · ${label}\n\nBandra Soap Pvt Ltd · FY 2024-25\nOpen Riko to see the live chart.`
    );
    setToast("Opening WhatsApp to share");
  };

  return (
    <div className="flex flex-col h-full overflow-hidden relative">
      {/* Header bar */}
      <div
        className="sticky top-0 z-10 flex items-center justify-between px-5 py-3"
        style={{
          background: "var(--bg-secondary)",
          borderBottom: "1px solid var(--border)",
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="text-[12px] font-bold tracking-widest uppercase flex-shrink-0"
            style={{ color: "var(--text-4)" }}
          >
            Result
          </span>
          {active && (
            <>
              <span style={{ color: "var(--text-4)" }}>·</span>
              <span
                className="text-sm font-semibold truncate"
                style={{ color: "var(--text-1)" }}
              >
                {label}
              </span>
            </>
          )}
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          {active && (
            <>
              <button
                onClick={handleDownloadCharts}
                className="p-1.5 rounded-md cursor-pointer transition-opacity hover:opacity-70"
                style={{ color: "var(--text-3)" }}
                title="Download charts as PDF"
                aria-label="Download charts as PDF"
              >
                <Download size={14} />
              </button>
              {tableCount > 0 && (
                <button
                  onClick={handleDownloadTable}
                  className="p-1.5 rounded-md cursor-pointer transition-opacity hover:opacity-70"
                  style={{ color: "var(--text-3)" }}
                  title="Download full table as PDF"
                  aria-label="Download full table as PDF"
                >
                  <FileSpreadsheet size={14} />
                </button>
              )}
              <button
                onClick={handleShare}
                className="p-1.5 rounded-md cursor-pointer transition-opacity hover:opacity-70"
                style={{ color: "var(--text-3)" }}
                title="Share via WhatsApp"
                aria-label="Share result via WhatsApp"
              >
                <Share2 size={14} />
              </button>
            </>
          )}
          {onClose && (
            <button
              onClick={onClose}
              className="p-1.5 rounded-md cursor-pointer transition-opacity hover:opacity-70"
              style={{ color: "var(--text-3)" }}
              title="Hide result"
              aria-label="Hide result panel"
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      {/* Main content — scrollable. No suggested-follow-up chips here;
         follow-ups live in the chat on the left as <Chips>, avoiding
         duplication across panels. */}
      <div ref={contentRef} className="flex-1 overflow-y-auto px-5 py-4">
        {showBrain ? (
          <BrainResultPanel />
        ) : Renderer ? (
          <div>
            <Renderer onAsk={onAsk} />
          </div>
        ) : (
          // Empty state — no active result
          <div className="h-full flex flex-col items-center justify-center text-center gap-4">
            <div
              className="w-14 h-14 rounded-full flex items-center justify-center"
              style={{
                background: "color-mix(in srgb, var(--green) 12%, transparent)",
              }}
            >
              <Sparkles size={22} style={{ color: "var(--green)" }} />
            </div>
            <div>
              <p
                className="text-sm font-semibold"
                style={{ color: "var(--text-1)" }}
              >
                {hasMessages
                  ? "No result for this message"
                  : "Ask Riko something"}
              </p>
              <p
                className="text-xs mt-1 max-w-xs"
                style={{ color: "var(--text-3)" }}
              >
                {hasMessages
                  ? "Your answer will appear here when Riko responds."
                  : "Your chart, table, or recon widget will show up here full-width."}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Inline toast for export feedback */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.2 }}
            className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 px-3 py-2 rounded-lg text-[12px] font-medium flex items-center gap-2"
            style={{
              background: "var(--green)",
              color: "white",
              boxShadow: "0 6px 20px rgba(0,0,0,0.25)",
            }}
          >
            <CheckCircle2 size={14} />
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   Main chat
   ═══════════════════════════════════════════════════════════════ */

/* Monotonic message-id counter at MODULE scope (no Date.now — purity).
   It must outlive the component: tab-switch remounts restore the
   conversation from the use-chat-history store, so a component-local
   counter resets to 0 and re-issues ids already present in the restored
   thread (duplicate React keys u-1 / a-2 when the same skill is
   launched twice). The store and this counter share a lifetime: both
   reset on a full page load, so ids stay unique for any thread. */
let chatIdSeq = 0;
const nextId = (role: "u" | "a") => `${role}-${++chatIdSeq}`;

interface ChatScreenProps {
  /** Optional: a question pre-seeded from another screen (e.g. Dashboard
   *  Causal Chain click). Auto-dispatches on mount if set, then calls
   *  onQuestionConsumed so the parent can clear it. */
  initialQuestion?: string | null;
  /** When the pre-seeded question must answer from the live brain (e.g. a
   *  "Riko noticed" data card), forces the live route + bypasses procedure
   *  matching so it can't land in a canned workflow. */
  initialForceLive?: boolean;
  onQuestionConsumed?: () => void;
  /** Optional: chips like "Open in Entries" navigate cross-tab via this. */
  onOpenTab?: (tabId: string) => void;
}

export function ChatScreen({
  initialQuestion,
  initialForceLive,
  onQuestionConsumed,
  onOpenTab,
}: ChatScreenProps = {}) {
  const { current: COMPANY } = useCompany();
  const { role: rbacRole } = useRbac();
  // Agentic-run busy state (AGENT_CHAT): while a run is in flight the chat input's Send
  // button becomes a Stop button. The active AgentChatCard registers its stop handler
  // here via onBusyChange; the InputBar reads agentBusy + calls agentStopRef.
  const [agentBusy, setAgentBusy] = useState(false);
  const agentStopRef = useRef<(() => void) | null>(null);
  // Chat opens on the empty state (greeting + example-query prompts).
  // The proactive working-capital nudge is rendered INSIDE that empty
  // state (see below) rather than seeded as a message — so the banking
  // flow is one tap away on open WITHOUT swallowing the example prompts.
  // Conversation history (use-chat-history.ts): a tab-switch remount
  // restores the active conversation (the store module outlives this
  // component); a full page load starts a fresh, empty chat.
  const [activeConvoId, setActiveConvoId] = useState<string>(
    () => getActiveId() ?? newConversationId(),
  );
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const id = getActiveId();
    return id ? getConversation(id)?.messages ?? [] : [];
  });
  const [historyCollapsed, setHistoryCollapsed] = useState(false);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);
  const [input, setInput] = useState("");
  // Track WHEN thinking started so we can show a live timer AND compute
  // the final duration to persist on the assistant message for the
  // "Analyzed in X.Xs" chip. Null = not thinking.
  const [thinkingStartedAt, setThinkingStartedAt] = useState<number | null>(null);
  // Optional override for the thinking bubble text. Default is "Analyzing"; the
  // OCR-attached-file flow flips this to "Reading the file…" during upload+extract.
  const [thinkingLabel, setThinkingLabel] = useState<string | undefined>(undefined);
  const scrollerRef = useRef<HTMLDivElement>(null);
  // "Jump to latest" button — shown only when the user has scrolled up
  // away from the newest message.
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const scrollToBottom = () => {
    const el = scrollerRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };
  const handleThreadScroll = () => {
    const el = scrollerRef.current;
    if (!el) return;
    setShowScrollBtn(el.scrollHeight - el.scrollTop - el.clientHeight > 200);
  };
  // Live mode (one /api/riko/health probe per page load). When true,
  // questions no mock intent covers route to riko-brain instead of the
  // "I didn't quite catch that" dead end, and the + menu offers a live
  // document scan. When false (Vercel), the pure mock is untouched.
  const liveMode = useLiveMode();
  // The selected live company's real name (undefined in mock mode) — so a
  // procedure/job names the SAME company as the header, not the mock default.
  const liveCompanyName = useLiveCompanyName();
  // Credit wallet, keyed to the signed-in account (old-app parity).
  // Every AI question spends 1 AI_CHAT credit; at zero the send is
  // blocked and the user is bounced to the Credits page to top up.
  const { user } = useAuth();
  const credits = useCredits(user?.id ?? null);

  /* Auto-scroll only when user is near the bottom already.
     If they've scrolled up to re-read something, don't hijack their position. */
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBtn(distanceFromBottom > 200);
    if (distanceFromBottom < 120) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, thinkingStartedAt]);

  /** Per-intent delay feel. Complex queries (recon, forecasts, cohort)
   *  take longer so the "Analyzed in X.Xs" feels earned. Simpler ones
   *  resolve fast. Tune these as the feel evolves. */
  const delayFor = (intent: Intent): number => {
    switch (intent) {
      // File uploads feel like OCR is actually running.
      case "upload-bill":
      case "upload-invoice":
      case "upload-bank-recon":
      case "upload-batch-sales":
      case "upload-batch-purchase":
      case "upload-batch-receipt":
      case "upload-batch-expense":
      case "upload-batch-inventory":
        return 1800;
      case "gst-recon":
      case "cash-flow":
      case "cohort-retention":
      case "money-flow":
      case "filing-delay":
        return 1600;
      case "revenue-trend":
      case "customer-ltv":
      case "top-customers":
      case "inventory-dead":
      case "waterfall":
      case "state-wise":
      case "hsn-wise":
        return 1200;
      case "runway":
      case "current-ratio":
      case "gst-health":
      case "health-score":
      case "recurring-revenue":
      case "cyclic-transactions":
      case "related-party":
        return 900;
      // Procedure launch — chat handoff is fast; the widget itself
      // animates the long-running step list.
      case "run-procedure":
        return 500;
      // Voucher creation — the ChatEntryLaunch widget runs its own
      // confirm → draft → done flow, so the handoff is quick.
      case "create-voucher":
        return 500;
      // Post to Tally — the ChatPostToTally batch animates its own
      // review → staging → done, so the handoff is quick.
      case "post-to-tally":
        return 500;
      case "financing":
        return 400;
      default:
        return 700;
    }
  };

  /* Append the assistant message that launches a procedure (the
     ChatProcedureLaunch widget). Used by the LLM router's action hand-off from
     RikoBrainCard so a typo'd/rephrased report request still reaches the real
     pipeline (e.g. monthly-mis → fetchLiveMis). */
  const launchProcedure = (slug: string, period: string, question?: string) => {
    // Same gate as the classifier: never surface a not-yet-live skill in chat,
    // even via the brain's action hand-off. A non-live slug is a no-op — the
    // brain's text answer already stands on its own. (Add slugs to
    // CHAT_LIVE_SLUGS as the 🟡/🔴 skills go live.)
    if (!CHAT_LIVE_SLUGS.has(slug)) return;
    const procedureSpec: ChatProcedureSpec = { slug, period, company: liveCompanyName ?? COMPANY.shortName };
    // Don't auto-launch — the brain already answered in chat, so OFFER the full
    // skill (Run vs. No thanks) instead of forcing the job on the user. "Run"
    // flips the offer off → the launcher; "No thanks" removes the card.
    setMessages((prev) => [
      ...prev,
      {
        id: nextId("a"),
        role: "assistant",
        intent: "run-procedure",
        procedureSpec,
        offer: true,
        offerMode: "also",
        brainQuestion: question,
      },
    ]);
  };

  const handleSend = (raw?: string, opts?: { forceLive?: boolean }) => {
    const text = (raw ?? input).trim();
    if (!text) return;
    // Credit gate (old-app parity) — a real AI question costs 1 AI_CHAT
    // credit. Pure cross-tab / upload shortcuts below are free. At zero,
    // block the send, toast, and bounce to Credits so the user tops up.
    const NAV_ONLY = /^(open in (entries|day ?book|bank ?recon)|upload another)/i;
    if (!NAV_ONLY.test(text)) {
      if (!credits.hasEnough(CREDIT_COSTS.AI_CHAT)) {
        window.dispatchEvent(
          new CustomEvent("riko:toast", {
            detail: { message: "You're out of credits. Top up to keep chatting with Riko." },
          }),
        );
        window.dispatchEvent(new CustomEvent("riko:navigate", { detail: "credits" }));
        return;
      }
      credits.spendFeature("AI_CHAT");
      // Engagement bonuses — a real AI question counts toward First AI Chat and
      // Daily Chats; Power User counts distinct days, so it's once-per-day.
      void trackEngagementAction("first_ai_chat");
      void trackEngagementAction("daily_5_chats");
      void trackEngagementAction("weekly_power_user", true);
    }
    // A new question closes any export preview that was open in the canvas
    // (the export gate below re-opens it for an export request).
    setExportPreview(null);
    // Force-live chips: backed empty-state questions skip the mock
    // classifier and go straight to the live brain so the demo's
    // flagship questions return REAL Tally data, not canned mock. When
    // live mode is off (Vercel), fall through to the normal mock path.
    if (opts?.forceLive && liveMode !== false) {
      const uId = nextId("u");
      const aId = nextId("a");
      setMessages((prev) => [
        ...prev,
        { id: uId, role: "user", text, intent: "riko-brain" },
        { id: aId, role: "assistant", intent: "riko-brain", brainQuestion: text },
      ]);
      setInput("");
      return;
    }
    // Cross-tab shortcut chips — intercept before classification so they
    // don't get routed through the normal intent pipeline.
    if (/^open in entries$/i.test(text)) {
      onOpenTab?.("entries");
      return;
    }
    if (/^open in day ?book$/i.test(text)) {
      onOpenTab?.("daybook");
      return;
    }
    if (/^open in bank recon$/i.test(text)) {
      onOpenTab?.("bankrecon");
      return;
    }
    // "Upload another bill/invoice/statement" chips — trigger the
    // hidden file input by synthesizing a click. Users typing this
    // as plain text also lands here. No intent fires; the attachment
    // flow takes over once a file is picked.
    if (/^upload another/i.test(text)) {
      setInput("");
      // The InputBar owns the <input type="file" /> ref; since we
      // can't dispatch into it from here, fall back to surfacing a
      // helper hint via a synthetic user message.
      setMessages((prev) => [
        ...prev,
        { id: nextId("u"), role: "user", text },
      ]);
      window.setTimeout(() => {
        setMessages((prev) => [
          ...prev,
          {
            id: nextId("a"),
            role: "assistant",
            intent: "unknown",
            thinkingDurationMs: 400,
          },
        ]);
      }, 400);
      return;
    }
    // Procedure-invocation gate runs first — "run MIS for May" → launch.
    // Falls through to the analytical classifier if no procedure matches.
    const procedureMatch = classifyProcedureIntent(text);
    if (procedureMatch) {
      const procedureSpec: ChatProcedureSpec = {
        slug: procedureMatch.slug,
        period: procedureMatch.period,
        company: liveCompanyName ?? COMPANY.shortName,
        party: extractProcedureParty(text),
        // The full typed command — monthly-mis decomposes this into a tailored
        // section spec ("MIS with month-on-month revenue and top customers each month").
        prompt: text,
      };
      const uId = nextId("u");
      const aId = nextId("a");
      setMessages((prev) => [
        ...prev,
        { id: uId, role: "user", text, intent: "run-procedure", procedureSpec },
      ]);
      setInput("");
      const startedAt = performance.now();
      setThinkingStartedAt(Date.now());
      window.setTimeout(() => {
        const elapsed = Math.round(performance.now() - startedAt);
        setThinkingStartedAt(null);
        setMessages((prev) => [
          ...prev,
          {
            id: aId,
            role: "assistant",
            intent: "run-procedure",
            thinkingDurationMs: elapsed,
            procedureSpec,
            // Offer the skill (run vs. just answer in chat) instead of
            // auto-launching. brainQuestion carries the original command so
            // "Just answer in chat" can run riko-brain on it.
            offer: true,
            brainQuestion: text,
          },
        ]);
      }, delayFor("run-procedure"));
      return;
    }

    // Post-to-Tally gate — "post the approved vouchers to Tally" → the
    // runnable ChatPostToTally batch (group by type → pre-flight → stage
    // to the Entries queue). Runs BEFORE the voucher-creation gate because
    // both lead with "post"; this needs a batch/Tally cue so a single
    // voucher draft ("post a receipt from Nykaa") still routes to drafting.
    if (isPostBatchIntent(text)) {
      const uId = nextId("u");
      const aId = nextId("a");
      setMessages((prev) => [
        ...prev,
        { id: uId, role: "user", text, intent: "post-to-tally" },
      ]);
      setInput("");
      const startedAt = performance.now();
      setThinkingStartedAt(Date.now());
      window.setTimeout(() => {
        const elapsed = Math.round(performance.now() - startedAt);
        setThinkingStartedAt(null);
        setMessages((prev) => [
          ...prev,
          {
            id: aId,
            role: "assistant",
            intent: "post-to-tally",
            thinkingDurationMs: elapsed,
          },
        ]);
      }, delayFor("post-to-tally"));
      return;
    }

    // Voucher-creation gate — "create a sales invoice", "record a
    // payment" → render ChatEntryLaunch (type-aware questions → output
    // → Post to Tally → Entries review). Runs before the analytical
    // classifier so it isn't swallowed by the generic create-entry.
    const voucherMatch = classifyVoucherIntent(text);
    if (voucherMatch) {
      const uId = nextId("u");
      const aId = nextId("a");
      setMessages((prev) => [
        ...prev,
        { id: uId, role: "user", text, intent: "create-voucher", voucherSpec: voucherMatch },
      ]);
      setInput("");
      const startedAt = performance.now();
      setThinkingStartedAt(Date.now());
      window.setTimeout(() => {
        const elapsed = Math.round(performance.now() - startedAt);
        setThinkingStartedAt(null);
        setMessages((prev) => [
          ...prev,
          {
            id: aId,
            role: "assistant",
            intent: "create-voucher",
            thinkingDurationMs: elapsed,
            voucherSpec: voucherMatch,
          },
        ]);
      }, delayFor("create-voucher"));
      return;
    }

    // Export-the-answer gate — runs AFTER the procedure / post / voucher
    // gates so an explicit "generate MIS report" still launches the
    // procedure. "make a spreadsheet", "make a doc of this" → turn the
    // LAST live answer into a real downloadable .xls / .doc (built from the
    // figures Riko already showed). Only fires when a brain answer exists
    // to export; otherwise falls through to the classifier / brain.
    const exportFmt = detectExportIntent(text);
    if (exportFmt) {
      const last = getLastBrainResult();
      if (last) {
        const filename = downloadBrainExport(last, exportFmt);
        const previewHtml = exportFmt === "xlsx" ? buildBrainWorkbookHtml(last) : buildBrainDocHtml(last);
        setMessages((prev) => [
          ...prev,
          { id: nextId("u"), role: "user", text },
          {
            id: nextId("a"),
            role: "assistant",
            intent: "unknown",
            exportConfirm: { filename, format: exportFmt, title: last.question, previewHtml },
          },
        ]);
        // Open the generated file in the side canvas right away, the same
        // way a brain chart / deliverable opens — the user can also re-open
        // it by clicking the card.
        setExportPreview({ filename, format: exportFmt, html: previewHtml });
        setCanvasDismissed(false);
        setInput("");
        return;
      }
    }

    const intent = classifyIntent(text);
    const uId = nextId("u");
    const aId = nextId("a");
    const delay = delayFor(intent);

    /* Live-brain route: every data question (matched OR unmatched) answers
       from real Tally + the KB via riko-brain when live mode is on — no
       legacy mock renderers. The brain returns real figures where a Tally
       RPC exists and an honest "not available from your data" otherwise.
       The card runs the pipeline itself, so the assistant message lands
       immediately (no fake thinking delay). Action/flow intents (handled
       earlier in this function) never reach here.

       Guard is `liveMode !== false` (NOT `=== true`): in the live build the
       health probe is briefly `null` on load, and gating on `=== true` let a
       data question slip through to the hardcoded mock renderers during that
       window (the "Cash flow forecast" fiction). Treating null/pending as
       live means the live build NEVER shows canned data — the legacy mock
       only renders when live mode is CONFIRMED off (the env-less demo build),
       where the brain RPCs would 404 anyway. */
    if ((intent === "unknown" || BRAIN_DATA_INTENTS.has(intent)) && liveMode !== false) {
      setMessages((prev) => [
        ...prev,
        { id: uId, role: "user", text, intent: "riko-brain" },
        { id: aId, role: "assistant", intent: "riko-brain", brainQuestion: text },
      ]);
      setInput("");
      return;
    }

    setMessages((prev) => [
      ...prev,
      { id: uId, role: "user", text, intent },
    ]);
    setInput("");
    // Snapshot start time; ThinkingLive reads this via a ref-stable constant
    const startedAt = performance.now();
    // Using performance.now is a write to an external resource rather than
    // a render-side read; the lint rule allows this.
    setThinkingStartedAt(Date.now());

    window.setTimeout(() => {
      const elapsed = Math.round(performance.now() - startedAt);
      setThinkingStartedAt(null);
      setMessages((prev) => [
        ...prev,
        {
          id: aId,
          role: "assistant",
          intent,
          thinkingDurationMs: elapsed,
        },
      ]);
    }, delay);
  };

  /** Speculative OCR: keyed by the File object, holds the in-flight (or done)
   *  status started the moment the file was attached. handleSendFile awaits these
   *  instead of uploading at send time, so the read overlaps the user's typing. */
  const ocrPrefetch = useRef<Map<File, Promise<OcrStatus | null>>>(new Map());
  const ocrStageTimers = useRef<Map<File, ReturnType<typeof setTimeout>>>(new Map());

  // The actual presign→upload→poll, memoised per File.
  const startOcr = (file: File) => {
    if (ocrPrefetch.current.has(file)) return;
    ocrPrefetch.current.set(file, (async (): Promise<OcrStatus | null> => {
      try {
        const company = await resolveLiveCompany();
        if (!company) return null;
        const docId = await presignAndUpload(company.id, file, () => {}, {
          companyId: company.id,
          conversationId: activeConvoId,
        });
        const st = await pollOcrStatus(docId, () => {});
        return st.document.processing_status === "failed" ? null : st;
      } catch {
        return null;
      }
    })());
  };

  // Debounced stage: only begin OCR if the file stays attached >1.2s, so an
  // instant attach-then-remove misclick doesn't spend a Textract call.
  const stageFileForOcr = (file: File) => {
    if (ocrPrefetch.current.has(file) || ocrStageTimers.current.has(file)) return;
    const t = setTimeout(() => {
      ocrStageTimers.current.delete(file);
      startOcr(file);
    }, 1200);
    ocrStageTimers.current.set(file, t);
  };

  // Cancel a not-yet-started prefetch when the chip is removed before the debounce.
  const unstageFile = (file: File) => {
    const t = ocrStageTimers.current.get(file);
    if (t) {
      clearTimeout(t);
      ocrStageTimers.current.delete(file);
    }
  };

  /** File-attachment path. Called by InputBar when the user picks a file
   *  and hits send with (optional) text.
   *  - PDF / image → real OCR + brain flow: presign → poll Textract →
   *    persist extract onto the USER message → auto-save summary to customer
   *    RAG + auto-draft a purchase Entry → hand off to riko-brain, which
   *    reads the extract via getSessionAttachments() and answers using both
   *    the file and any relevant Tally data.
   *  - CSV / xlsx → legacy mock (MVP-2 will replace with real spreadsheet parse). */
  const handleSendFile = (attaches: ChatAttachment[], text: string) => {
    if (attaches.length === 0) return;
    const isDocAttach = (a: ChatAttachment) =>
      a.file.type === "application/pdf" || a.file.type.startsWith("image/");

    // Single non-doc file → legacy CSV/xlsx mock (MVP-2 rewires).
    if (attaches.length === 1 && !isDocAttach(attaches[0])) {
      const { fileName, kind } = attaches[0];
      const intent = intentForUploadKind(kind);
      const uId = nextId("u");
      const aId = nextId("a");
      const delay = delayFor(intent);
      const meta = UPLOAD_KIND_META[kind];
      const userText = text.trim()
        ? `${text.trim()} · Attached ${fileName}`
        : `Uploaded ${fileName} · ${meta.label}`;
      setMessages((prev) => [
        ...prev,
        { id: uId, role: "user", text: userText, intent, attachment: { fileName, kind } },
      ]);
      setInput("");
      const startedAt = performance.now();
      setThinkingStartedAt(Date.now());
      window.setTimeout(() => {
        const elapsed = Math.round(performance.now() - startedAt);
        setThinkingStartedAt(null);
        setMessages((prev) => [
          ...prev,
          { id: aId, role: "assistant", intent, thinkingDurationMs: elapsed, attachment: { fileName, kind } },
        ]);
      }, delay);
      return;
    }

    // All-docs batch (1..N PDFs/images). One user turn with all chips; parallel OCR;
    // each extract lands into the message's ocrExtracts array; brain fires once
    // with all attachments in session context so it can pick the relevant one(s)
    // from the user's prompt.
    const uId = nextId("u");
    const messageAttachments = attaches.map((a) => ({ fileName: a.fileName, kind: a.kind }));
    setMessages((prev) => [
      ...prev,
      { id: uId, role: "user", text, attachments: messageAttachments },
    ]);
    setInput("");
    setThinkingLabel(attaches.length > 1 ? `Reading ${attaches.length} files…` : "Reading the file…");
    setThinkingStartedAt(Date.now());

    (async () => {
      try {
        const company = await resolveLiveCompany();
        if (!company) throw new Error("live mode not connected");

        // Parallel presign+poll per file. A failure of one file doesn't sink the
        // whole batch — its slot in `results` stays null and the brain sees just
        // the ones that succeeded.
        const results = await Promise.all(
          attaches.map(async (a, idx) => {
            try {
              const progress = () =>
                setThinkingLabel(
                  attaches.length > 1
                    ? `Reading ${attaches.length} files… (${idx + 1}/${attaches.length})`
                    : "Reading the document…",
                );
              // Send cancels the debounce: clear a still-pending timer so it can't
              // double-fire later. Then prefer the prefetch (OCR already ran behind
              // the user's typing); fall back to uploading now if absent/failed.
              const pending = ocrStageTimers.current.get(a.file);
              if (pending) {
                clearTimeout(pending);
                ocrStageTimers.current.delete(a.file);
              }
              let st = await (ocrPrefetch.current.get(a.file) ?? Promise.resolve(null));
              ocrPrefetch.current.delete(a.file);
              if (!st) {
                progress();
                const docId = await presignAndUpload(company.id, a.file, progress, {
                  companyId: company.id,
                  conversationId: activeConvoId,
                });
                st = await pollOcrStatus(docId, () => {});
              }
              if (!st || st.document.processing_status === "failed") return null;
              return { attach: a, status: st };
            } catch {
              return null;
            }
          }),
        );

        const successes = results.filter(
          (r): r is { attach: ChatAttachment; status: OcrStatus } => r !== null,
        );

        // Build the ocrExtracts array from every successful extract, then persist
        // it onto the SAME user message. Side effects (RAG index + auto-draft)
        // fire per file, filtered by real document_type.
        const extractsForMsg: NonNullable<Extract<ChatMessage, { role: "user" }>["ocrExtracts"]> = [];
        for (const { attach: a, status: st } of successes) {
          // A finance row is always present, but its fields may be null for a
          // non-financial doc (report/contract). Keep the extract regardless — the
          // raw-text + purpose channel still lets the brain answer about it.
          const fin = st.financeDocument;
          extractsForMsg.push({
            documentId: st.document.id,
            fileName: a.fileName,
            documentType: st.document.document_type,
            confidence: st.document.confidence_score != null
              ? Number(st.document.confidence_score) : null,
            // Cap the persisted OCR text so localStorage stays cheap; the brain
            // slices it further when rendering.
            rawText: st.document.raw_ocr_text ? st.document.raw_ocr_text.slice(0, 4000) : null,
            purpose: st.document.purpose ?? null,
            direction: st.document.direction ?? null,
            finance: {
              counterpartyName: fin?.counterparty_name ?? null,
              documentNumber: fin?.document_number ?? null,
              documentDate: fin?.document_date ?? null,
              dueDate: fin?.due_date ?? null,
              currency: fin?.currency ?? null,
              subtotal: fin?.subtotal ?? null,
              taxAmount: fin?.tax_amount ?? null,
              totalAmount: fin?.total_amount ?? null,
            },
            lineItems: st.lineItems.slice(0, 20).map((li) => ({
              description: li.description,
              quantity: li.quantity,
              unitPrice: li.unit_price,
              totalAmount: li.total_amount,
            })),
            extractedAt: Date.now(),
          });

          // NOTE: uploads previously indexed into the legacy pgvector customer KB
          // via saveToCustomerKb — a dead-end write (chat retrieves from KB v2, not
          // this store), so it burned embedding cost for data nothing reads. Removed
          // (legacy-RAG teardown, Stage 1). The in-session attachment channel already
          // carries the extract to the brain; durable cross-session recall is the
          // separate KB-v2 customer-KB persistence work.

          // Per-file auto-draft — a purchase entry only for purchase-side docs
          // (invoice/bill/receipt, matched free-form now that the type is the
          // document's own title, e.g. "Tax Invoice"). Debit/credit notes, vouchers,
          // statements etc. are NOT auto-drafted as purchases.
          const docType = st.document.document_type ?? "";
          if (/\b(invoice|bill|receipt)\b/i.test(docType) && !/\b(debit|credit)\s*note\b/i.test(docType)) {
            const draft = ocrToPurchaseEntry(st, { createdByRole: rbacRole, fileName: a.fileName });
            if (draft.ok && draft.entry) addPendingEntry(draft.entry);
          }
        }

        if (extractsForMsg.length > 0) {
          setMessages((prev) => prev.map((m) => (
            m.id === uId && m.role === "user" ? { ...m, ocrExtracts: extractsForMsg } : m
          )));
        }

        // Hand off to riko-brain. Empty user text → summarize-and-prompt default.
        setThinkingStartedAt(null);
        setThinkingLabel(undefined);
        const aId = nextId("a");
        const brainQ = text.trim() || (
          attaches.length > 1
            ? "Give me a short summary of each attached document (one line per file) and ask what I'd like to know."
            : "Give me a short 1-2 sentence summary of this attached document and ask what I'd like to know."
        );
        setMessages((prev) => [
          ...prev,
          { id: aId, role: "assistant", intent: "riko-brain", brainQuestion: brainQ },
        ]);
      } catch (err) {
        setThinkingStartedAt(null);
        setThinkingLabel(undefined);
        const aId = nextId("a");
        const msg = err instanceof Error ? err.message : "scan failed";
        setMessages((prev) => [
          ...prev,
          { id: aId, role: "assistant", intent: "unknown", brainResult: { answer: `Couldn't read the file: ${msg}. Try re-uploading, or check that live mode is connected.`, deterministic: true, insights: [], visuals: [], trace: undefined as unknown as BrainAnswer["trace"] } as BrainAnswer },
        ]);
      }
    })();
  };

  /* Consume initialQuestion from parent (e.g. Dashboard → Causal Chain node
     click). Auto-dispatch on mount only when the question changes from null. */
  const consumedQuestionRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      initialQuestion &&
      initialQuestion !== consumedQuestionRef.current
    ) {
      consumedQuestionRef.current = initialQuestion;
      handleSend(initialQuestion, { forceLive: initialForceLive });
      onQuestionConsumed?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuestion]);

  const handleNewChat = () => {
    // The current conversation is already persisted (save effect below),
    // so it stays in History; just start a fresh, empty one.
    setActiveConvoId(newConversationId());
    setMessages([]);
    setInput("");
    setThinkingStartedAt(null);
  };

  const loadConversation = (id: string) => {
    const c = getConversation(id);
    if (!c) return;
    setActiveConvoId(id);
    setMessages(c.messages);
    setInput("");
    setThinkingStartedAt(null);
  };

  // Keep the store's "active conversation" pointer in sync (survives a
  // tab-switch) and persist the thread on every turn (no-op while empty).
  useEffect(() => {
    setActiveId(activeConvoId);
  }, [activeConvoId]);
  useEffect(() => {
    saveConversation(activeConvoId, COMPANY.shortName, messages);
  }, [activeConvoId, messages, COMPANY.shortName]);

  // Current intent = last assistant message intent
  const currentIntent: Intent | null = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === "assistant") return m.intent;
    }
    return null;
  }, [messages]);

  /* riko-brain publishes its result (with visuals) on BRAIN_RESULT_EVENT
     once R1 resolves. We track which questions produced visuals so the
     right canvas opens ONLY when there's a chart to show — a pure
     concept/KB answer has no visuals → no canvas. */
  const [brainVizQuestions, setBrainVizQuestions] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail as { question?: string; hasVisuals?: boolean } | undefined;
      if (d?.question && d.hasVisuals) {
        setBrainVizQuestions((prev) => {
          if (prev.has(d.question!)) return prev;
          const next = new Set(prev);
          next.add(d.question!);
          return next;
        });
      }
    };
    window.addEventListener(BRAIN_RESULT_EVENT, h as EventListener);
    return () => window.removeEventListener(BRAIN_RESULT_EVENT, h as EventListener);
  }, []);
  const latestBrainQuestion: string | null = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === "assistant") {
        return m.intent === "riko-brain" ? m.brainQuestion ?? null : null;
      }
    }
    return null;
  }, [messages]);
  const brainReady =
    currentIntent === "riko-brain" &&
    !!latestBrainQuestion &&
    brainVizQuestions.has(latestBrainQuestion);

  /* ── On-demand result canvas ──
     The right canvas is NOT a permanent column. It appears only when the
     latest answer actually produced a result (a chart / widget / job
     state), the way Ramp opens a workpaper panel. Conversational or
     "I didn't catch that" turns leave the thread as a single centered
     column. The canvas auto-opens on a fresh result and can be dismissed.
     On mobile there's no canvas — output renders inline in the thread. */
  // Inline-output intents are excluded: their whole flow lives inline in
  // the chat thread, so their RESULT_RENDERERS are null and a separate
  // canvas would open EMPTY. run-procedure = confirm wizard → steps →
  // deliverables; create-voucher = entry launcher; financing = the
  // working-capital nudge → offer card.
  const currentHasOutput =
    currentIntent != null &&
    currentIntent !== "unknown" &&
    currentIntent !== "run-procedure" &&
    currentIntent !== "create-voucher" &&
    currentIntent !== "post-to-tally" &&
    currentIntent !== "financing" &&
    currentIntent !== "ocr-live" &&
    (currentIntent === "riko-brain"
      ? brainReady
      : !!RESULT_RENDERERS[currentIntent]);
  const [canvasDismissed, setCanvasDismissed] = useState(false);
  // Force the canvas open on demand — set when the user clicks a chat card's
  // "in the side panel" pill (even for an OLDER card whose answer is no longer
  // the latest, so currentHasOutput would be false). The click re-publishes that
  // card's result so the panel shows its charts + full table.
  const [manualPanelOpen, setManualPanelOpen] = useState(false);
  // Mirror the live canvas-visible state into a ref so the pill's toggle handler
  // (registered once, below) can read it without going stale.
  const canvasVisibleRef = useRef(false);
  useEffect(() => {
    // The pill on a chat card TOGGLES the panel: if the canvas is already open
    // showing THIS card's result → close it; otherwise open it with this card's
    // result (switching from another card counts as "open this one", not close).
    const toggle = (e: Event) => {
      const detail = (e as CustomEvent).detail as BrainResultDetail | undefined;
      if (!detail) return;
      const showingThis = canvasVisibleRef.current && getLastBrainResult()?.question === detail.question;
      if (showingThis) {
        setCanvasDismissed(true);
        setManualPanelOpen(false);
      } else {
        publishBrainResult(detail); // repaint the panel with this card's result
        setCanvasDismissed(false);
        setManualPanelOpen(true);
      }
    };
    window.addEventListener(BRAIN_OPEN_PANEL_EVENT, toggle as EventListener);
    return () => window.removeEventListener(BRAIN_OPEN_PANEL_EVENT, toggle as EventListener);
  }, []);
  // A chat-answer export ("make a spreadsheet of this") opened in the side
  // canvas — the rendered .xls/.doc, previewed like any other deliverable.
  const [exportPreview, setExportPreview] = useState<{ filename: string; format: "xlsx" | "docx"; html: string } | null>(null);
  const prevIntentRef = useRef<Intent | null>(null);
  useEffect(() => {
    if (currentIntent !== prevIntentRef.current) {
      prevIntentRef.current = currentIntent;
      // A new turn supersedes a manual open — the panel should track the fresh
      // answer (or close for a conversational turn), not the clicked-open one.
      setManualPanelOpen(false);
      // A fresh result re-opens the canvas even if the user had hidden it.
      // riko-brain opens via its own effect below (visuals arrive async).
      if (
        currentIntent &&
        currentIntent !== "unknown" &&
        currentIntent !== "run-procedure" &&
        currentIntent !== "create-voucher" &&
        currentIntent !== "post-to-tally" &&
        currentIntent !== "financing" &&
        currentIntent !== "ocr-live" &&
        currentIntent !== "riko-brain" &&
        RESULT_RENDERERS[currentIntent]
      ) {
        setCanvasDismissed(false);
      }
    }
  }, [currentIntent]);
  // Brain visuals land after R1 finishes (several seconds) — open the
  // canvas the moment they're ready, even though the intent didn't change.
  useEffect(() => {
    if (brainReady) setCanvasDismissed(false);
  }, [brainReady]);
  const canvasVisible = (currentHasOutput || manualPanelOpen || !!exportPreview) && !canvasDismissed;
  // Keep the pill's toggle handler (registered once) reading the live value.
  useEffect(() => {
    canvasVisibleRef.current = canvasVisible;
  }, [canvasVisible]);
  const currentLabel = currentIntent ? INTENT_LABELS[currentIntent] : "Result";

  /* Outline of user turns for the long-conversation "jump to" navigator.
     Each user message is a chapter; clicking one smooth-scrolls the
     thread to that turn (anchored by its `chat-msg-<id>` element). */
  const userTurns = useMemo(
    () =>
      messages
        .filter(
          (m): m is Extract<ChatMessage, { role: "user" }> => m.role === "user",
        )
        .map((m) => ({ id: m.id, text: m.text })),
    [messages],
  );
  const jumpToTurn = (id: string) => {
    const scroller = scrollerRef.current;
    const el =
      typeof document !== "undefined"
        ? document.getElementById(`chat-msg-${id}`)
        : null;
    if (!scroller || !el) return;
    const top =
      el.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop -
      12;
    scroller.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  };


  /* History rail + company-context strip wrap both chat states. */
  const historyPanel = (
    <ChatHistoryPanel
      activeId={activeConvoId}
      onSelect={loadConversation}
      onNew={handleNewChat}
      collapsed={historyCollapsed}
      onToggleCollapsed={() => setHistoryCollapsed((v) => !v)}
      mobileOpen={mobileHistoryOpen}
      onCloseMobile={() => setMobileHistoryOpen(false)}
    />
  );
  const contextStrip = (
    <ChatContextStrip onOpenHistory={() => setMobileHistoryOpen(true)} />
  );

  /* ── Empty state ── */
  if (messages.length === 0) {
    return (
      <MotionConfig reducedMotion="user">
      <div className="flex flex-1 min-h-0 w-full">
      {historyPanel}
      <div className="flex flex-col flex-1 min-w-0">
      {contextStrip}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.4 }}
        className="flex flex-col flex-1 min-h-0 min-w-0"
      >
        {/* pb-[140px] on mobile leaves room for the fixed InputBar
            (~70px) sitting above the 60px bottom-nav. Desktop keeps
            zero bottom padding since InputBar sits inside the column. */}
        <div className="flex-1 overflow-y-auto pb-[140px] md:pb-0">
          <div className="max-w-2xl mx-auto w-full px-4 py-8 md:py-10">
            {/* Avatar */}
            <div className="flex flex-col items-center text-center mb-8">
              <div className="mb-4">
                <RikoMark size={72} mode="idle" />
              </div>
              <h2
                className="font-serif-accent text-2xl md:text-[28px] mb-1"
                style={{ color: "var(--text-1)", letterSpacing: "-0.01em" }}
              >
                Kya jaanna hai?
              </h2>
              <p className="text-sm" style={{ color: "var(--text-3)" }}>
                Ask about cash, compliance, growth, or operations — in English, Hindi, or Hinglish.
              </p>
            </div>

            {/* Categorized prompts */}
            <div className="grid gap-3 md:grid-cols-2">
              {PROMPT_CATEGORIES.map((cat) => (
                <div
                  key={cat.title}
                  className="rounded-md p-4"
                  style={{
                    background: "var(--bg-surface)",
                    border: "1px solid var(--border)",
                  }}
                >
                  <div className="flex items-center gap-2 mb-3">
                    <span
                      className="w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0"
                      style={{
                        background: `color-mix(in srgb, ${cat.color} 15%, transparent)`,
                      }}
                    >
                      <cat.Icon size={14} style={{ color: cat.color }} />
                    </span>
                    <span
                      className="text-xs font-bold uppercase tracking-wider"
                      style={{ color: cat.color }}
                    >
                      {cat.title}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {cat.prompts.map((p) => {
                      const isLive = liveMode === true && LIVE_PROMPTS.has(p);
                      return (
                        <button
                          key={p}
                          onClick={() => handleSend(p, { forceLive: LIVE_PROMPTS.has(p) })}
                          className="flex items-center justify-between gap-2 w-full px-3 py-3 md:py-2 min-h-[44px] md:min-h-0 rounded-lg text-left cursor-pointer transition-colors hover:opacity-80"
                          style={{
                            background: "var(--bg-hover)",
                            color: "var(--text-2)",
                          }}
                        >
                          <span className="text-[12px] flex-1">{p}</span>
                          {isLive && (
                            <span
                              className="text-[12px] font-bold px-1.5 py-0.5 rounded flex-shrink-0"
                              style={{
                                background: "color-mix(in srgb, var(--green) 15%, transparent)",
                                color: "var(--green)",
                              }}
                            >
                              LIVE
                            </span>
                          )}
                          <ChevronRight
                            size={12}
                            style={{ color: cat.color, flexShrink: 0 }}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {/* Hint */}
            <p
              className="text-center text-[12px] mt-6"
              style={{ color: "var(--text-4)" }}
            >
              Or type your own question below — Riko understands plain English.
            </p>

            {/* Upload hint — tie the new attach button to the empty state
                so users discover it without scrolling through prompts. */}
            <div
              className="mt-4 flex items-center justify-center gap-2 text-[12px] flex-wrap px-2"
              style={{ color: "var(--text-3)" }}
            >
              <Paperclip size={12} style={{ color: "var(--green)" }} />
              <span>
                Or attach a file —{" "}
                <strong>PDF bills, bank statements</strong>, or{" "}
                <strong>CSV/Excel batches</strong> of invoices, receipts, expenses,
                inventory → Riko drafts the Tally entries.
              </span>
            </div>
          </div>
        </div>

        <InputBar
          value={input}
          onChange={setInput}
          onSend={() => handleSend()}
          onSendFile={handleSendFile}
          onStageFile={stageFileForOcr}
          onUnstageFile={unstageFile}
          busy={agentBusy}
          onStop={() => agentStopRef.current?.()}
        />
      </motion.div>
      </div>
      </div>
      </MotionConfig>
    );
  }

  /* ── Conversation state ──
     Single centered thread by default. The result canvas (right) is
     on-demand: it only mounts when the latest answer produced a result,
     and it's dismissible. When it's closed the thread re-centers. */
  const threadMax = canvasVisible ? "md:max-w-2xl" : "md:max-w-3xl";
  return (
    <MotionConfig reducedMotion="user">
    <div className="flex flex-1 min-h-0 w-full">
    {historyPanel}
    <div className="flex flex-col flex-1 min-w-0">
    {contextStrip}
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.3 }}
      className="flex flex-1 min-h-0 min-w-0"
    >
      {/* Thread — single column, content centered. Right border only
          appears when the canvas is open. */}
      <div
        className={`relative flex flex-col flex-1 min-w-0 ${canvasVisible ? "md:border-r" : ""}`}
        style={{ borderColor: "var(--border)" }}
      >
        <ChatOutline turns={userTurns} onJump={jumpToTurn} />
        <div
          ref={scrollerRef}
          onScroll={handleThreadScroll}
          role="log"
          aria-live="polite"
          aria-label="Chat conversation with Riko"
          // pb-[140px] on mobile so the last message doesn't render
          // underneath the fixed InputBar (see InputBar comment).
          className="flex-1 overflow-y-auto px-4 pt-4 pb-[140px] md:pb-4"
        >
          <div
            className={`mx-auto w-full ${threadMax} ${
              userTurns.length >= 4 ? "pt-11" : ""
            }`}
          >
            {messages.map((m) => {
              if (m.role === "user") {
                return (
                  <div key={m.id} id={`chat-msg-${m.id}`}>
                    <UserBubble text={m.text} attachment={m.attachment} attachments={m.attachments} />
                  </div>
                );
              }
              // Procedure runs render their own widget. Skip the thinking
              // chip + analytical exchange renderer — the widget is the
              // whole response.
              if (m.intent === "run-procedure" && m.procedureSpec) {
                // Ask first — run the skill, or just answer in chat — instead
                // of auto-launching. "Run" clears the offer (→ the launcher);
                // "Just answer in chat" switches the message to a live brain
                // answer so the user can keep the conversation going.
                if (m.offer) {
                  const mode = m.offerMode ?? "ask";
                  return (
                    <RikoMsg key={m.id}>
                      <ChatSkillOffer
                        skillName={getProcedure(m.procedureSpec.slug)?.name ?? "this skill"}
                        mode={mode}
                        onRun={() =>
                          setMessages((prev) =>
                            prev.map((x) => (x.id === m.id ? { ...x, offer: false } : x)),
                          )
                        }
                        // "ask" (keyword classifier — no answer yet): route the
                        // question to a live brain answer instead of the skill.
                        onChat={
                          mode === "ask"
                            ? () =>
                                setMessages((prev) =>
                                  prev.map((x) =>
                                    x.id === m.id
                                      ? { ...x, intent: "riko-brain", offer: false, brainDataOnly: true }
                                      : x,
                                  ),
                                )
                            : undefined
                        }
                        // "also" (after a brain answer): just dismiss the offer.
                        onDismiss={
                          mode === "also"
                            ? () => setMessages((prev) => prev.filter((x) => x.id !== m.id))
                            : undefined
                        }
                      />
                    </RikoMsg>
                  );
                }
                return (
                  <RikoMsg key={m.id}>
                    <ChatProcedureLaunch spec={m.procedureSpec} />
                  </RikoMsg>
                );
              }
              // Voucher creation renders its own confirm → draft → done
              // widget (the whole response), like a procedure run.
              if (m.intent === "create-voucher" && m.voucherSpec) {
                return (
                  <RikoMsg key={m.id}>
                    <ChatEntryLaunch spec={m.voucherSpec} />
                  </RikoMsg>
                );
              }
              // Post to Tally renders its own inline batch (review →
              // staging → done), like a procedure run.
              if (m.intent === "post-to-tally") {
                return (
                  <RikoMsg key={m.id}>
                    <ChatPostToTally />
                  </RikoMsg>
                );
              }
              // Working-capital / lending flow renders its own inline
              // nudge → offer card → lead-modal trigger.
              if (m.intent === "financing") {
                return (
                  <RikoMsg key={m.id}>
                    <ChatFinancingFlow />
                  </RikoMsg>
                );
              }
              // Export confirmation — a real .xls/.doc was generated from
              // the prior live answer and is downloading.
              if (m.exportConfirm) {
                const ec = m.exportConfirm;
                const openPreview = () => {
                  setExportPreview({ filename: ec.filename, format: ec.format, html: ec.previewHtml });
                  setCanvasDismissed(false);
                };
                return (
                  <RikoMsg key={m.id}>
                    <div className="rounded-xl px-4 py-3" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
                      <p className="text-[13px]" style={{ color: "var(--text-1)" }}>
                        Done — exported as a {ec.format === "xlsx" ? "spreadsheet" : "document"}. It&rsquo;s downloaded, and open in the panel.
                      </p>
                      {/* Clickable file chip — opens the rendered file in the
                          side panel (like any other deliverable), and is the
                          one the browser downloaded. */}
                      <button
                        onClick={openPreview}
                        className="mt-2 w-full flex items-center gap-2 rounded-lg px-3 py-2 cursor-pointer transition-colors text-left hover:opacity-90"
                        style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}
                        title="Open in the side panel"
                      >
                        {ec.format === "xlsx"
                          ? <FileSpreadsheet size={14} style={{ color: "var(--green)", flexShrink: 0 }} />
                          : <FileText size={14} style={{ color: "var(--blue)", flexShrink: 0 }} />}
                        <span className="text-[12px] font-mono truncate" style={{ color: "var(--text-1)" }}>{ec.filename}</span>
                        <span className="text-[12px] font-semibold px-1.5 py-0.5 rounded-full ml-auto flex-shrink-0" style={{ color: "var(--green)", background: "color-mix(in srgb, var(--green) 12%, transparent)" }}>
                          real file · live figures
                        </span>
                        <ChevronRight size={14} style={{ color: "var(--text-3)", flexShrink: 0 }} />
                      </button>
                      <p className="text-[12px] mt-2" style={{ color: "var(--text-3)" }}>
                        Built from &ldquo;{ec.title}&rdquo; — <button onClick={openPreview} className="underline cursor-pointer" style={{ color: "var(--green)" }}>view it here</button> or open the download in {ec.format === "xlsx" ? "Excel / Sheets" : "Word / Docs"}.
                      </p>
                    </div>
                  </RikoMsg>
                );
              }
              // Live brain answer — real Tally data + KB. Runs once; the finished
              // result is cached on the message (brainResult) so reopening/refresh
              // re-renders it instead of re-running the brain.
              if (m.intent === "riko-brain" && m.brainQuestion) {
                const q = m.brainQuestion;
                // NEW agentic chat path (flag on) — themed AgentChatCard over the
                // riko-agent service; reuses this same canvas. Legacy path unchanged
                // when the flag is off (default), so merges stay behavior-neutral.
                if (AGENT_CHAT_ENABLED) {
                  return (
                    <RikoMsg key={m.id}>
                      <AgentChatCard
                        question={q}
                        initialResult={m.agentResult ?? null}
                        onResult={(result) => {
                          setMessages((prev) =>
                            prev.map((msg) => (msg.id === m.id ? { ...msg, agentResult: result } : msg)),
                          );
                        }}
                        onBusyChange={(busy, stop) => {
                          agentStopRef.current = stop;
                          setAgentBusy(busy);
                        }}
                      />
                    </RikoMsg>
                  );
                }
                // Compute session attachments from THIS render's messages array
                // (bypasses the module cache race — see extractSessionAttachmentsFromMessages).
                const sessionAttachments = extractSessionAttachmentsFromMessages(messages);
                return (
                  <RikoMsg key={m.id}>
                    <RikoBrainCard
                      question={q}
                      // Always answer in chat — never let the router hand off to a
                      // (hanging) skill from a chat answer. Skills launch from the
                      // classifier offer / Library instead. This is the graceful
                      // fallback: a run-command that isn't caught by the classifier
                      // resolves to a real data answer, not a dead "Starting…".
                      dataOnly={true}
                      sessionAttachments={sessionAttachments}
                      initialResult={m.brainResult ?? null}
                      onResult={(result) => {
                        setMessages((prev) =>
                          prev.map((msg) =>
                            msg.id === m.id ? { ...msg, brainResult: result } : msg,
                          ),
                        );
                      }}
                      onAction={(a) => {
                        // Brain recognised a run-command. Don't auto-launch (and don't
                        // leave a dead "Starting…"): turn THIS message into the same
                        // Run / Just-answer offer the classifier shows. Not-yet-live
                        // skills aren't offered in chat (8-only gate) — re-run the brain
                        // in data-only mode (new id forces a remount) so it answers
                        // instead of stalling.
                        if (a.type !== "procedure") return;
                        setMessages((prev) =>
                          prev.map((msg) => {
                            if (msg.id !== m.id) return msg;
                            if (CHAT_LIVE_SLUGS.has(a.slug)) {
                              return {
                                ...msg,
                                intent: "run-procedure",
                                procedureSpec: {
                                  slug: a.slug,
                                  period: a.period || extractPeriod(q),
                                  company: liveCompanyName ?? COMPANY.shortName,
                                },
                                offer: true,
                                offerMode: "ask",
                                brainQuestion: q,
                              };
                            }
                            return { ...msg, id: nextId("a"), brainDataOnly: true, brainResult: undefined };
                          }),
                        );
                      }}
                    />
                  </RikoMsg>
                );
              }
              const Renderer = EXCHANGE_RENDERERS[m.intent];
              return (
                <div key={m.id}>
                  <ThinkingRow
                    intent={m.intent}
                    durationMs={m.thinkingDurationMs ?? 1000}
                  />
                  <Renderer onFollowup={handleSend} />
                </div>
              );
            })}
            {thinkingStartedAt !== null && (
              <ThinkingLive startedAt={thinkingStartedAt} label={thinkingLabel} />
            )}
            {/* Reopen affordance — there's a result, but the user hid the
                canvas (desktop only; mobile shows output inline). Skipped for
                riko-brain: each brain card carries its own "in the side panel"
                pill (PanelPointer) that reopens the canvas AND re-publishes that
                card's charts + table, so this global button would just duplicate
                it. Kept for the legacy mock renderers, which have no pill. */}
            {currentHasOutput && canvasDismissed && currentIntent !== "riko-brain" && (
              <div className="hidden md:flex justify-center mt-3">
                <button
                  onClick={() => setCanvasDismissed(false)}
                  className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-full cursor-pointer transition-opacity hover:opacity-80"
                  style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", color: "var(--text-2)" }}
                >
                  Show {currentLabel} panel
                  <ChevronRight size={12} />
                </button>
              </div>
            )}
          </div>
        </div>
        {/* Jump-to-latest — floats above the composer while scrolled up. */}
        {showScrollBtn && (
          <button
            onClick={scrollToBottom}
            aria-label="Scroll to latest message"
            title="Scroll to latest"
            className="absolute left-1/2 -translate-x-1/2 z-20 bottom-[150px] md:bottom-[84px] inline-flex items-center justify-center w-9 h-9 rounded-full cursor-pointer transition-opacity hover:opacity-90"
            style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", color: "var(--text-2)", boxShadow: "0 2px 8px rgba(0,0,0,0.15)" }}
          >
            <ChevronDown size={18} />
          </button>
        )}
        <div className={`mx-auto w-full ${threadMax}`}>
          <InputBar
            value={input}
            onChange={setInput}
            onSend={() => handleSend()}
            onSendFile={handleSendFile}
            onStageFile={stageFileForOcr}
            onUnstageFile={unstageFile}
            busy={agentBusy}
            onStop={() => agentStopRef.current?.()}
            />
        </div>
      </div>

      {/* Result canvas — desktop only, on-demand. Mounts only when the
          latest answer produced a result (Ramp-style: the panel opens
          for an artifact, it isn't a permanent column). Dismissible. */}
      <AnimatePresence>
        {canvasVisible && (
          <motion.div
            key="result-canvas"
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 24 }}
            transition={{ duration: 0.22 }}
            className="hidden md:flex md:flex-col min-w-0"
            style={{ flexBasis: "46%", background: "var(--bg-secondary)" }}
          >
            {exportPreview ? (
              <ExportPreviewPanel
                preview={exportPreview}
                onClose={() => setExportPreview(null)}
              />
            ) : (
              <ResultPanel
                currentIntent={currentIntent}
                hasMessages={messages.length > 0}
                onAsk={handleSend}
                forceBrain={manualPanelOpen && currentIntent !== "riko-brain"}
                onClose={() => {
                  setCanvasDismissed(true);
                  setManualPanelOpen(false);
                }}
              />
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobile: no side column, so the export preview opens as a full-screen
          sheet (the desktop canvas is hidden below md). */}
      {exportPreview && (
        <div className="md:hidden fixed inset-0 z-50" style={{ background: "var(--bg-primary)" }}>
          <ExportPreviewPanel preview={exportPreview} onClose={() => setExportPreview(null)} />
        </div>
      )}
    </motion.div>
    </div>
    </div>
    </MotionConfig>
  );
}
