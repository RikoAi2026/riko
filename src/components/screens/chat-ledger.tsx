"use client";

/* ═══════════════════════════════════════════════════════════════
   ChatLedger — the "Ledger" chat variant from the design handoff
   (riko-chat-ux / variants/01-ledger.jsx, claude.ai/design exploration
   18 Apr 2026).

   This is the chat surface that mirrors the four-agent architecture's
   load-bearing principle: every number on screen traces to a SQL row,
   never a token prediction. The LLM writes prose; the numbers come
   from the evidence table on the right.

   Visual grammar (per design):
   - Topic pills at top — Ratio / Runway / Margin
   - User query rendered as italic serif lede
   - Riko avatar + verdict headline (Instrument Serif italic, large)
   - Status pill (Healthy / Critical / Mixed) + benchmark mono caption
   - Answer prose in body weight, with inline numbered citation chips
     that hover-highlight the corresponding row in the sources rail
   - TAKE rule — green caps label + bold takeaway
   - Action buttons (Export, Send to CA, Pin, Copy)
   - Follow-ups list with → glyph
   - Right sources rail (desktop only): numbered evidence rows with
     tool/ledger source path and a live-sync indicator
   - Mobile drops the sources rail; inline citations become tappable
     chips that scroll to a bottom-sheet sources list

   Adapted to Riko brand v1.0 (light surfaces, Riko Green #16A34A,
   Instrument Serif for the verdict headline).
   ═══════════════════════════════════════════════════════════════ */

import { useState, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Download,
  Pin,
  Copy as CopyIcon,
  MessageCircle,
  ArrowRight,
  Database,
  Mic,
  Send,
  Sparkles,
  ChevronDown,
} from "lucide-react";
import { R, K, COMPANY, formatINR } from "@/lib/data";
import { useRbac } from "@/lib/rbac-context";

/** Runway (months) — derived, since data.ts K doesn't carry it as a field. */
const RUNWAY_MONTHS = R.cash / K.burn;

/* ──────────────────────────────────────────────────────────────────
   Topic content — each topic is a self-contained Q&A with the
   evidence chain. In production this would come from the tool
   library + LLM synthesizer; here it's authored to demonstrate
   the grammar.
   ────────────────────────────────────────────────────────────────── */

type StatusTone = "good" | "warn" | "bad";

interface SourceRow {
  id: string;
  field: string;
  value: string;
  tool: string;
  deepLink: string;
}

interface Topic {
  key: string;
  pillLabel: string;
  question: string;
  verdict: string;
  status: string;
  statusTone: StatusTone;
  benchmark: string;
  /** Body is rendered as JSX so we can interpolate Cite components. */
  body: (cite: (id: string) => React.ReactNode) => React.ReactNode;
  takeaway: string;
  followUps: string[];
  sources: SourceRow[];
}

function formatL(value: number): string {
  return `₹${(Math.abs(value) / 1e5).toFixed(1)}L`;
}

const fL = (v: number) => (Math.abs(v) / 1e5).toFixed(1);
void formatINR; // imported for parity; not all topics use it inline

const TOPICS: Topic[] = [
  {
    key: "ratio",
    pillLabel: "Current ratio",
    question: "Calculate my current ratio",
    verdict: "Current ratio = 2.60",
    status: "Healthy",
    statusTone: "good",
    benchmark: "> 2.0 considered healthy for D2C",
    body: (cite) => (
      <>
        Your current assets of <b>{formatL(K.ca)}</b>
        {cite("1")} cover your current liabilities of <b>{formatL(K.cl)}</b>
        {cite("2")} by <b>{K.cr.toFixed(2)}×</b>. That sits above the healthy
        zone of 2.0 — short term, you can pay your bills.
        <br />
        <br />
        But the signal is softer than it looks: closing stock{cite("3")} is{" "}
        <b>83%</b> of your current assets, so{" "}
        <b>Quick Ratio ({K.qr.toFixed(2)})</b> falls below 1.0. If inventory
        doesn&apos;t move, cash on hand won&apos;t cover what you owe.
      </>
    ),
    takeaway:
      "Watch the stock. If SKUs don't turn, your real cushion is much thinner than 2.6× suggests.",
    followUps: [
      "Why is inventory 83% of current assets?",
      "Compare Q3 vs Q4 liquidity",
      "Quick Ratio breakdown by ledger",
    ],
    sources: [
      {
        id: "1",
        field: "Current Assets",
        value: formatL(K.ca),
        tool: "balance_sheet › Σ current_assets",
        deepLink: "ledger/31/ca",
      },
      {
        id: "2",
        field: "Current Liabilities",
        value: formatL(K.cl),
        tool: "balance_sheet › Σ current_liabilities",
        deepLink: "ledger/31/cl",
      },
      {
        id: "3",
        field: "Closing Stock",
        value: formatL(R.stkC),
        tool: "stock_items › closing_value",
        deepLink: "ledger/31/stk",
      },
    ],
  },
  {
    key: "runway",
    pillLabel: "Runway",
    question: "How long can I survive?",
    verdict: `${RUNWAY_MONTHS.toFixed(1)} months of runway`,
    status: "Critical",
    statusTone: "bad",
    benchmark: `Cash ${formatL(R.cash)} · burn ${formatL(K.burn)}/month`,
    body: (cite) => (
      <>
        At current burn of <b>{formatL(K.burn)}/month</b>
        {cite("4")}, cash on hand of <b>{formatL(R.cash)}</b>
        {cite("5")} gives you <b>{RUNWAY_MONTHS.toFixed(1)} months</b>. Zero
        date: mid-May. This is urgent.
        <br />
        <br />
        The fastest levers are sitting in the books already:{" "}
        <b>{formatL(R.debtors)}</b>
        {cite("6")} stuck in receivables (70% over 365 days), and{" "}
        <b>{formatL(K.itcEx)}</b> excess ITC{cite("7")} sitting as a
        refund the government owes you.
      </>
    ),
    takeaway:
      "Chase Nykaa first — they alone owe ₹12.6L across 298 bills. Then file GSTR-3B to claim the refund before 20 Apr.",
    followUps: [
      "Send WhatsApp reminders to all P1 parties",
      "Draft GSTR-3B for filing",
      "Scenario: +₹10L cash injection",
    ],
    sources: [
      {
        id: "4",
        field: "Monthly Burn",
        value: formatL(K.burn),
        tool: "pnl › net_loss ÷ 12",
        deepLink: "pnl/fy25/burn",
      },
      {
        id: "5",
        field: "Cash & Bank",
        value: formatL(R.cash),
        tool: "ledger › Cash + HDFC 0287",
        deepLink: "ledger/31/cash",
      },
      {
        id: "6",
        field: "Total Receivables",
        value: formatL(R.debtors),
        tool: "ledger › Sundry Debtors",
        deepLink: "ledger/31/ar",
      },
      {
        id: "7",
        field: "Excess ITC",
        value: formatL(K.itcEx),
        tool: "gstr_2b › itc_available",
        deepLink: "gst/2b/mar26",
      },
    ],
  },
  {
    key: "margin",
    pillLabel: "SKU margin",
    question: "Which SKUs are killing my margin?",
    verdict: "6 SKUs · 2 drag margin",
    status: "Mixed",
    statusTone: "warn",
    benchmark: "Blended GM 82% — skew on packaging SKUs",
    body: (cite) => (
      <>
        Top earner is <b>Sunscreen SPF50</b>
        {cite("8")} at ₹29.1L revenue / 52% margin. The drag is from packaging
        SKUs — <b>100 Gm Riko Jar</b> (22% margin) and{" "}
        <b>150 Gm Jar Tube</b> (14%){cite("9")}.
        <br />
        <br />
        These two are barely paying for themselves after overhead. Repricing
        by 15% or discontinuing would add roughly <b>₹18L</b> to the bottom
        line over the next year.
      </>
    ),
    takeaway:
      "Reprice or discontinue the two low-margin jar SKUs. Test a 15% increase on 100 Gm Jar first.",
    followUps: [
      "Model a 15% price increase scenario",
      "Channel-wise unit economics",
      "Compare margin vs competitors on Nykaa",
    ],
    sources: [
      {
        id: "8",
        field: "Sunscreen SPF50",
        value: "₹29.1L · 52%",
        tool: "sales_items › margin_calc",
        deepLink: "sku/010",
      },
      {
        id: "9",
        field: "Riko Jar SKUs",
        value: "22% / 14%",
        tool: "sales_items › packaging",
        deepLink: "sku/001,006",
      },
    ],
  },
];

/* ──────────────────────────────────────────────────────────────────
   Persona-aware starter prompts (when no topic is selected — empty
   state). Adapts to the active role.
   ────────────────────────────────────────────────────────────────── */

const PROMPTS_BY_ROLE: Record<string, Array<{ icon: string; q: string }>> = {
  admin: [
    { icon: "💸", q: `Why am I losing ${formatL(K.burn)} every month?` },
    { icon: "🔄", q: "Where is my cash stuck?" },
    { icon: "📈", q: "Show me the runway — kitne mahine bache?" },
    { icon: "📦", q: "Which SKUs are killing my margin?" },
  ],
  manager: [
    { icon: "💸", q: `Why am I losing ${formatL(K.burn)} every month?` },
    { icon: "🔄", q: "Where is my cash stuck?" },
    { icon: "📈", q: "Show me the runway — kitne mahine bache?" },
    { icon: "📦", q: "Which SKUs are killing my margin?" },
  ],
  accounts: [
    { icon: "🏦", q: "Reconcile HDFC 0287 vs Tally" },
    { icon: "🧾", q: "List GSTR-2B mismatches for March" },
    { icon: "📥", q: "Who owes us — send WhatsApp reminders" },
    { icon: "📤", q: "Payables due this week" },
  ],
  sales: [
    { icon: "📊", q: "Top 10 customers by revenue this month" },
    { icon: "📞", q: "Which leads are stuck in pipeline >30d?" },
    { icon: "🎯", q: "Conversion rate by channel" },
    { icon: "💳", q: "Outstanding from key accounts" },
  ],
  viewer: [
    { icon: "📊", q: "Show me the dashboard summary" },
    { icon: "📈", q: "What changed last week?" },
    { icon: "📁", q: "Export the latest MIS report" },
    { icon: "🔍", q: "Recent unusual transactions" },
  ],
};

/* ──────────────────────────────────────────────────────────────────
   Subcomponents
   ────────────────────────────────────────────────────────────────── */

function StatusPill({ status, tone }: { status: string; tone: StatusTone }) {
  const color =
    tone === "good"
      ? "var(--green)"
      : tone === "bad"
      ? "var(--red)"
      : "var(--yellow)";
  return (
    <span
      className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full"
      style={{
        background: `color-mix(in srgb, ${color} 12%, transparent)`,
        color,
        border: `1px solid color-mix(in srgb, ${color} 28%, transparent)`,
      }}
    >
      <span
        style={{
          width: 5,
          height: 5,
          borderRadius: 999,
          background: color,
        }}
      />
      {status}
    </span>
  );
}

function Citation({
  id,
  hovered,
  onHover,
  onTap,
}: {
  id: string;
  hovered: string | null;
  onHover: (id: string | null) => void;
  onTap?: (id: string) => void;
}) {
  const active = hovered === id;
  return (
    <sup
      onMouseEnter={() => onHover(id)}
      onMouseLeave={() => onHover(null)}
      onClick={() => onTap?.(id)}
      className="inline-flex items-center justify-center cursor-pointer align-top"
      style={{
        minWidth: 16,
        height: 16,
        padding: "0 4px",
        marginLeft: 2,
        background: active ? "color-mix(in srgb, var(--green) 16%, transparent)" : "var(--bg-hover)",
        border: `1px solid ${active ? "color-mix(in srgb, var(--green) 40%, transparent)" : "var(--border)"}`,
        borderRadius: 4,
        fontFamily: "var(--font-mono), JetBrains Mono, ui-monospace, monospace",
        fontSize: 9.5,
        fontWeight: 600,
        color: active ? "var(--green)" : "var(--text-3)",
        verticalAlign: "top",
        transition: "all 120ms",
      }}
    >
      {id}
    </sup>
  );
}

function UserLine({ text }: { text: string }) {
  return (
    <div
      className="flex items-center gap-3 pb-3"
      style={{ borderBottom: "1px solid var(--border)" }}
    >
      <span
        className="grid place-items-center text-[10px] font-semibold flex-shrink-0"
        style={{
          width: 22,
          height: 22,
          borderRadius: 999,
          background: "var(--bg-hover)",
          border: "1px solid var(--border)",
          color: "var(--text-3)",
        }}
      >
        Y
      </span>
      <span
        className="italic text-[14px] leading-snug"
        style={{
          fontFamily: "var(--font-serif), 'Instrument Serif', Georgia, serif",
          color: "var(--text-3)",
        }}
      >
        {text}
      </span>
    </div>
  );
}

function RikoAvatar() {
  return (
    <span
      className="grid place-items-center text-[11px] font-bold text-white flex-shrink-0"
      style={{
        width: 26,
        height: 26,
        borderRadius: 999,
        background:
          "linear-gradient(135deg, var(--green), var(--green-dark))",
        boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.18)",
      }}
    >
      R
    </span>
  );
}

function ActionChip({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 text-[11.5px] font-medium px-2.5 py-1 rounded-full cursor-pointer transition-colors"
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
        color: "var(--text-2)",
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.background = "var(--bg-hover)";
        e.currentTarget.style.color = "var(--text-1)";
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = "var(--bg-surface)";
        e.currentTarget.style.color = "var(--text-2)";
      }}
    >
      {icon}
      {label}
    </button>
  );
}

function SourcesRail({
  sources,
  hovered,
  onHover,
}: {
  sources: SourceRow[];
  hovered: string | null;
  onHover: (id: string | null) => void;
}) {
  return (
    <aside
      className="flex flex-col h-full overflow-hidden"
      style={{
        borderLeft: "1px solid var(--border)",
        background: "var(--bg-secondary)",
      }}
    >
      <div
        className="px-5 py-3"
        style={{ borderBottom: "1px solid var(--border)" }}
      >
        <p
          className="text-[10px] uppercase tracking-wider font-semibold mb-2 font-mono"
          style={{ color: "var(--text-4)" }}
        >
          Sources
        </p>
        <div className="flex items-center gap-1.5 flex-wrap">
          {["All", "Ledger", "P&L", "GST"].map((t, i) => (
            <span
              key={t}
              className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full"
              style={{
                background:
                  i === 0
                    ? "color-mix(in srgb, var(--green) 14%, transparent)"
                    : "var(--bg-primary)",
                color: i === 0 ? "var(--green)" : "var(--text-3)",
                border: `1px solid ${i === 0 ? "color-mix(in srgb, var(--green) 35%, transparent)" : "var(--border)"}`,
              }}
            >
              {t}
            </span>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-2">
        {sources.map((row) => {
          const active = hovered === row.id;
          return (
            <button
              key={row.id}
              type="button"
              onMouseEnter={() => onHover(row.id)}
              onMouseLeave={() => onHover(null)}
              className="w-full text-left rounded-md px-2.5 py-2.5 cursor-pointer transition-colors block"
              style={{
                background: active ? "var(--bg-hover)" : "transparent",
                borderBottom: "1px solid var(--border)",
              }}
            >
              <div className="flex items-baseline gap-2 mb-1">
                <span
                  className="font-mono text-[10.5px] font-semibold px-1 py-px rounded"
                  style={{
                    background: active
                      ? "color-mix(in srgb, var(--green) 16%, transparent)"
                      : "var(--bg-hover)",
                    color: active ? "var(--green)" : "var(--text-3)",
                    border: "1px solid var(--border)",
                  }}
                >
                  {row.id}
                </span>
                <span
                  className="text-[12.5px] font-medium"
                  style={{ color: "var(--text-1)" }}
                >
                  {row.field}
                </span>
                <span
                  className="ml-auto tabular-nums text-[13px] font-semibold"
                  style={{
                    color: "var(--text-1)",
                    fontFamily: "'Space Grotesk', sans-serif",
                  }}
                >
                  {row.value}
                </span>
              </div>
              <div
                className="flex items-center gap-1.5 text-[11px] font-mono pl-7"
                style={{ color: "var(--text-4)" }}
              >
                {row.tool}
                <span
                  style={{ color: "var(--green)", opacity: 0.7 }}
                  aria-hidden
                >
                  ↗
                </span>
              </div>
            </button>
          );
        })}
      </div>

      <div
        className="px-5 py-3 text-[10.5px] font-mono leading-snug"
        style={{
          borderTop: "1px solid var(--border)",
          background: "var(--bg-primary)",
          color: "var(--text-4)",
        }}
      >
        <div className="flex items-center gap-1.5 mb-1 font-semibold" style={{ color: "var(--text-3)" }}>
          <span
            className="inline-block"
            style={{
              width: 6,
              height: 6,
              borderRadius: 999,
              background: "var(--green)",
              boxShadow: "0 0 0 3px color-mix(in srgb, var(--green) 25%, transparent)",
            }}
          />
          Synced from Tally · 2h ago
        </div>
        All figures traced to source ledgers. Click a row to open the
        underlying voucher entry.
      </div>
    </aside>
  );
}

/* ──────────────────────────────────────────────────────────────────
   Mobile sources sheet — bottom-sheet expansion when user taps a
   citation chip. Keeps the body clean while preserving traceability.
   ────────────────────────────────────────────────────────────────── */

function MobileSourcesSheet({
  open,
  sources,
  highlightId,
  onClose,
}: {
  open: boolean;
  sources: SourceRow[];
  highlightId: string | null;
  onClose: () => void;
}) {
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40 sm:hidden"
            style={{ background: "rgba(0,0,0,0.4)" }}
            onClick={onClose}
          />
          <motion.div
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", damping: 28, stiffness: 280 }}
            className="fixed bottom-0 left-0 right-0 z-50 sm:hidden rounded-t-2xl overflow-hidden flex flex-col"
            style={{
              background: "var(--bg-surface)",
              border: "1px solid var(--border)",
              maxHeight: "70vh",
            }}
          >
            <div
              className="px-4 py-2.5 flex items-center justify-between"
              style={{ borderBottom: "1px solid var(--border)" }}
            >
              <p
                className="text-[11px] uppercase tracking-wider font-semibold font-mono"
                style={{ color: "var(--text-4)" }}
              >
                Sources · traced to ledger
              </p>
              <button
                onClick={onClose}
                className="text-[11px] cursor-pointer"
                style={{ color: "var(--text-3)" }}
              >
                Done
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-2">
              {sources.map((row) => (
                <div
                  key={row.id}
                  className="rounded-md px-2.5 py-2.5"
                  style={{
                    background:
                      highlightId === row.id
                        ? "var(--bg-hover)"
                        : "transparent",
                    borderBottom: "1px solid var(--border)",
                  }}
                >
                  <div className="flex items-baseline gap-2 mb-0.5">
                    <span
                      className="font-mono text-[10.5px] font-semibold px-1 py-px rounded"
                      style={{
                        background:
                          highlightId === row.id
                            ? "color-mix(in srgb, var(--green) 16%, transparent)"
                            : "var(--bg-hover)",
                        color:
                          highlightId === row.id ? "var(--green)" : "var(--text-3)",
                      }}
                    >
                      {row.id}
                    </span>
                    <span
                      className="text-[12.5px] font-medium"
                      style={{ color: "var(--text-1)" }}
                    >
                      {row.field}
                    </span>
                    <span
                      className="ml-auto tabular-nums text-[12.5px] font-semibold"
                      style={{ color: "var(--text-1)" }}
                    >
                      {row.value}
                    </span>
                  </div>
                  <p
                    className="text-[10.5px] font-mono pl-6"
                    style={{ color: "var(--text-4)" }}
                  >
                    {row.tool}
                  </p>
                </div>
              ))}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

/* ──────────────────────────────────────────────────────────────────
   Main screen
   ────────────────────────────────────────────────────────────────── */

export function ChatLedger({
  initialQuestion,
}: {
  initialQuestion?: string;
} = {}) {
  const { role: activeRole } = useRbac();
  const [activeTopic, setActiveTopic] = useState<string | null>(
    initialQuestion ? "runway" : null,
  );
  const [hoveredCite, setHoveredCite] = useState<string | null>(null);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [input, setInput] = useState("");
  const [showRail, setShowRail] = useState(true);

  const topic = useMemo(
    () => TOPICS.find((t) => t.key === activeTopic) ?? null,
    [activeTopic],
  );

  const starterPrompts = PROMPTS_BY_ROLE[activeRole] ?? PROMPTS_BY_ROLE.admin;

  const handlePromptPick = (q: string) => {
    // Map the chosen prompt to a topic key (poor man's intent routing).
    if (/runway|survive|cash|burn|mahine|कब/i.test(q)) {
      setActiveTopic("runway");
    } else if (/sku|margin|product|बिक/i.test(q)) {
      setActiveTopic("margin");
    } else if (/ratio|liquidity|quick/i.test(q)) {
      setActiveTopic("ratio");
    } else {
      setActiveTopic("runway"); // sensible default
    }
  };

  const cite = (id: string) => (
    <Citation
      key={id}
      id={id}
      hovered={hoveredCite}
      onHover={setHoveredCite}
      onTap={(tappedId) => {
        setHoveredCite(tappedId);
        setMobileSheetOpen(true);
      }}
    />
  );

  return (
    <div
      className="flex flex-col h-full"
      style={{ background: "var(--bg-primary)" }}
    >
      {/* ─── Layout: conversation column + (desktop) sources rail ─── */}
      <div
        className="flex-1 min-h-0 grid"
        style={{
          gridTemplateColumns:
            topic && showRail ? "minmax(0, 1fr) 380px" : "minmax(0, 1fr)",
        }}
      >
        {/* ── Conversation column ── */}
        <div className="flex flex-col h-full overflow-hidden">
          <div className="flex-1 overflow-y-auto px-4 sm:px-10 lg:px-14 pt-5 pb-2">
            {/* Topic pills — always visible at top */}
            <div className="flex items-center gap-1.5 flex-wrap mb-5">
              {TOPICS.map((t) => {
                const active = activeTopic === t.key;
                return (
                  <button
                    key={t.key}
                    onClick={() => setActiveTopic(t.key)}
                    className="text-[11px] font-medium px-2.5 py-1 rounded-full cursor-pointer transition-colors"
                    style={{
                      background: active
                        ? "color-mix(in srgb, var(--green) 12%, transparent)"
                        : "var(--bg-surface)",
                      color: active ? "var(--green)" : "var(--text-3)",
                      border: `1px solid ${active ? "color-mix(in srgb, var(--green) 38%, transparent)" : "var(--border)"}`,
                    }}
                  >
                    {t.pillLabel}
                  </button>
                );
              })}
              {topic && (
                <button
                  onClick={() => setShowRail((v) => !v)}
                  className="hidden lg:inline-flex text-[10.5px] font-medium px-2 py-0.5 rounded-full cursor-pointer ml-auto"
                  style={{
                    background: "transparent",
                    color: "var(--text-4)",
                    border: "1px solid var(--border)",
                  }}
                  title="Toggle sources rail"
                >
                  {showRail ? "Hide sources" : "Show sources"}
                </button>
              )}
            </div>

            {/* Empty state — persona-aware starter prompts */}
            {!topic && (
              <div className="max-w-[640px] mx-auto pt-6">
                <div className="flex items-center gap-2 mb-3">
                  <Sparkles size={16} style={{ color: "var(--green)" }} />
                  <p
                    className="text-[11px] uppercase tracking-wider font-semibold font-mono"
                    style={{ color: "var(--text-4)" }}
                  >
                    Riko · {COMPANY.shortName}
                  </p>
                </div>
                <h1
                  className="leading-[1.05] mb-3"
                  style={{
                    fontFamily:
                      "var(--font-serif), 'Instrument Serif', Georgia, serif",
                    fontSize: 44,
                    fontWeight: 400,
                    fontStyle: "italic",
                    letterSpacing: "-0.02em",
                    color: "var(--text-1)",
                  }}
                >
                  Ask anything.
                  <br />
                  <span style={{ color: "var(--green)" }}>
                    Every number cites its ledger.
                  </span>
                </h1>
                <p
                  className="text-[13.5px] leading-relaxed mb-6"
                  style={{ color: "var(--text-3)" }}
                >
                  Riko reads your Tally books in real time and answers in plain
                  language. Every figure traces back to a voucher — tap the
                  superscript chips in any answer to see exactly which rows
                  produced it.
                </p>

                <p
                  className="text-[10.5px] uppercase tracking-wider font-semibold font-mono mb-3"
                  style={{ color: "var(--text-4)" }}
                >
                  Try one of these
                </p>
                <div className="flex flex-col gap-2">
                  {starterPrompts.map((p, i) => (
                    <button
                      key={i}
                      onClick={() => handlePromptPick(p.q)}
                      className="flex items-center gap-3 px-3.5 py-2.5 rounded-md cursor-pointer text-left transition-colors"
                      style={{
                        background: "var(--bg-surface)",
                        border: "1px solid var(--border)",
                        color: "var(--text-2)",
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.borderColor =
                          "color-mix(in srgb, var(--green) 38%, var(--border))";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.borderColor = "var(--border)";
                      }}
                    >
                      <span className="text-base">{p.icon}</span>
                      <span className="flex-1 text-[13px]">{p.q}</span>
                      <ArrowRight
                        size={13}
                        style={{ color: "var(--green)" }}
                      />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Topic answer */}
            {topic && (
              <>
                <UserLine text={topic.question} />

                <div className="mt-4 flex gap-3 sm:gap-4">
                  <RikoAvatar />
                  <div className="flex-1 min-w-0">
                    {/* Verdict headline — serif italic */}
                    <motion.div
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.35, ease: "easeOut" }}
                      style={{
                        fontFamily:
                          "var(--font-serif), 'Instrument Serif', Georgia, serif",
                        fontSize: 36,
                        lineHeight: 1.05,
                        letterSpacing: "-0.02em",
                        color: "var(--text-1)",
                        marginBottom: 10,
                        fontStyle: "italic",
                      }}
                      className="sm:text-[44px]"
                    >
                      {topic.verdict}
                    </motion.div>

                    {/* Status + benchmark */}
                    <div className="flex items-center gap-2.5 mb-5 flex-wrap">
                      <StatusPill
                        status={topic.status}
                        tone={topic.statusTone}
                      />
                      <span
                        className="text-[11px] font-mono"
                        style={{ color: "var(--text-4)" }}
                      >
                        {topic.benchmark}
                      </span>
                    </div>

                    {/* Answer prose */}
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.4, delay: 0.08 }}
                      style={{
                        fontSize: 15,
                        lineHeight: 1.65,
                        color: "var(--text-2)",
                        maxWidth: 640,
                      }}
                    >
                      {topic.body(cite)}
                    </motion.div>

                    {/* TAKE rule — green caps label + bold takeaway */}
                    <div
                      className="mt-5 pt-4 flex gap-3 items-start"
                      style={{
                        borderTop: "1px solid var(--border)",
                        maxWidth: 640,
                      }}
                    >
                      <span
                        className="font-mono font-bold mt-0.5 flex-shrink-0"
                        style={{
                          fontSize: 10,
                          letterSpacing: "0.1em",
                          color: "var(--green)",
                        }}
                      >
                        TAKE
                      </span>
                      <p
                        className="text-[13.5px] font-medium leading-relaxed"
                        style={{ color: "var(--text-1)" }}
                      >
                        {topic.takeaway}
                      </p>
                    </div>

                    {/* Action chips */}
                    <div className="flex gap-1.5 mt-4 flex-wrap">
                      <ActionChip
                        icon={<Download size={11} />}
                        label="Export PDF"
                      />
                      <ActionChip
                        icon={<MessageCircle size={11} />}
                        label="Send to CA"
                      />
                      <ActionChip icon={<Pin size={11} />} label="Pin" />
                      <ActionChip icon={<CopyIcon size={11} />} label="Copy" />
                    </div>

                    {/* Mobile sources affordance */}
                    <button
                      type="button"
                      onClick={() => setMobileSheetOpen(true)}
                      className="lg:hidden mt-4 flex items-center gap-1.5 text-[11.5px] font-semibold cursor-pointer"
                      style={{ color: "var(--green)" }}
                    >
                      <Database size={12} />
                      View {topic.sources.length} sources
                      <ChevronDown size={11} />
                    </button>

                    {/* Follow-ups */}
                    <div
                      className="mt-6 pt-4"
                      style={{ borderTop: "1px solid var(--border)" }}
                    >
                      <p
                        className="text-[10px] uppercase tracking-wider font-mono mb-2"
                        style={{ color: "var(--text-4)" }}
                      >
                        Follow-ups
                      </p>
                      <div className="flex flex-col">
                        {topic.followUps.map((f, i) => (
                          <button
                            key={i}
                            type="button"
                            className="flex items-center gap-2.5 py-2 text-left cursor-pointer transition-colors"
                            style={{
                              color: "var(--text-2)",
                              borderBottom:
                                i < topic.followUps.length - 1
                                  ? "1px solid var(--border)"
                                  : "none",
                            }}
                            onMouseEnter={(e) => {
                              e.currentTarget.style.color = "var(--green)";
                            }}
                            onMouseLeave={(e) => {
                              e.currentTarget.style.color = "var(--text-2)";
                            }}
                          >
                            <span
                              style={{ color: "var(--text-4)", fontSize: 12 }}
                            >
                              →
                            </span>
                            <span className="flex-1 text-[13.5px]">{f}</span>
                            <span
                              className="text-[10.5px] font-mono"
                              style={{ color: "var(--text-4)" }}
                            >
                              Ask
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="h-8" />
                  </div>
                </div>
              </>
            )}
          </div>

          {/* ─── Input bar (sticky bottom of column) ─── */}
          <div
            className="px-4 sm:px-10 lg:px-14 py-3"
            style={{
              borderTop: "1px solid var(--border)",
              background:
                "color-mix(in srgb, var(--bg-primary) 92%, transparent)",
              backdropFilter: "blur(8px)",
            }}
          >
            <div
              className="flex items-center gap-2 rounded-xl px-3 py-2"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border)",
              }}
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && input.trim()) {
                    handlePromptPick(input);
                    setInput("");
                  }
                }}
                placeholder={
                  topic
                    ? "Ask a follow-up · numbers cite sources inline"
                    : "Ask Riko anything…"
                }
                className="flex-1 bg-transparent border-0 outline-0 text-[13.5px]"
                style={{ color: "var(--text-1)" }}
              />
              <span
                className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold"
                style={{
                  background: "var(--bg-primary)",
                  border: "1px solid var(--border)",
                  color: "var(--text-3)",
                }}
                title="Cycle language"
              >
                EN
              </span>
              <button
                type="button"
                className="grid place-items-center cursor-pointer rounded-md"
                style={{
                  width: 28,
                  height: 28,
                  color: "var(--text-3)",
                }}
                title="Voice input"
              >
                <Mic size={15} />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (input.trim()) {
                    handlePromptPick(input);
                    setInput("");
                  }
                }}
                disabled={!input.trim()}
                className="grid place-items-center cursor-pointer rounded-md disabled:opacity-40 disabled:cursor-not-allowed"
                style={{
                  width: 32,
                  height: 32,
                  background: "var(--green)",
                  color: "#fff",
                }}
                aria-label="Send"
              >
                <Send size={14} />
              </button>
            </div>
          </div>
        </div>

        {/* ── Desktop sources rail ── */}
        {topic && showRail && (
          <div className="hidden lg:block h-full overflow-hidden">
            <SourcesRail
              sources={topic.sources}
              hovered={hoveredCite}
              onHover={setHoveredCite}
            />
          </div>
        )}
      </div>

      {/* ── Mobile bottom-sheet sources ── */}
      {topic && (
        <MobileSourcesSheet
          open={mobileSheetOpen}
          sources={topic.sources}
          highlightId={hoveredCite}
          onClose={() => setMobileSheetOpen(false)}
        />
      )}
    </div>
  );
}
