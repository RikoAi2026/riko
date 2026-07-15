"use client";

/* ═══════════════════════════════════════════════════════════════
   Entries — Tally write-back list view (Phase 1 UX)
   ═══════════════════════════════════════════════════════════════
   Displays all draft / pending / approved / posted / rejected
   entries with state tabs, type filter, source filter, role-aware
   actions. Clicking an entry opens EntryDetail.

   Approval queue = Pending tab, additionally filtered by what the
   current role can approve (via canApproveAmount + canEntryAction).
   ═══════════════════════════════════════════════════════════════ */

import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  FileText,
  Filter,
  Upload,
  Plus,
  CheckCircle2,
  Clock,
  XCircle,
  ChevronRight,
  ChevronDown,
  Check,
  Search,
  UserCircle2,
  Zap,
} from "lucide-react";
import { ROLES } from "@/lib/rbac";
import {
  ENTRIES,
  ENTRY_STATE_META,
  ENTRY_TYPE_LABELS,
  ENTRY_SOURCE_LABELS,
  type Entry,
  type EntryState,
  type EntryType,
  type EntrySource,
} from "@/lib/data";
import { useRbac } from "@/lib/rbac-context";
import { NewEntryModal } from "@/components/entries/new-entry-modal";
import { canApproveAmount, canEntryAction } from "@/lib/rbac";
import { EntryDetail } from "@/components/ui/entry-detail";
import { OcrUpload } from "@/components/ui/ocr-upload";
import { StatCard } from "@/components/ui/stat-card";
import {
  AgentInResidence,
  type AgentInResidenceConfig,
} from "@/components/screens-shared/agent-in-residence";
import { usePendingEntries, addPendingEntry } from "@/lib/use-pending-entries";
import { useOcrDrafts } from "@/lib/use-ocr-drafts";

/* ── Format money compactly ─────────────────────────────────── */
function fmt(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(1)}L`;
  if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(0)}K`;
  return `${sign}₹${abs.toLocaleString("en-IN")}`;
}

const TABS: { key: EntryState | "all"; label: string; icon: typeof FileText }[] = [
  { key: "all", label: "All", icon: FileText },
  { key: "pending", label: "Pending", icon: Clock },
  { key: "draft", label: "Drafts", icon: FileText },
  { key: "posted", label: "Posted", icon: CheckCircle2 },
  { key: "rejected", label: "Rejected", icon: XCircle },
];

/* Entries agent — the operational agent that lives on this screen. Most
   actions here post to Tally, so the agent's job is to read documents /
   bank feed / spreadsheets and draft the balanced voucher for review.
   Collapsed to a one-line summary by default (maxProposals 2), matching
   every other operational screen. Each proposal carries a procedure_slug
   so its "Run procedure" CTA launches the full draft -> review -> post
   workflow through chat. */
const ENTRIES_AGENT_CONFIG: AgentInResidenceConfig = {
  header: {
    icon: FileText,
    title: "Entries agent",
    subtitle:
      "Reads your bills, bank feed and spreadsheets · drafts the voucher with a balanced Dr/Cr so you just review and post.",
  },
  proposalIds: ["p-ent-001", "p-ent-003", "p-ent-002", "p-wb-001"],
  procedureSlugs: [
    "voucher-proposal",
    "bank-statement-import",
    "spreadsheet-import",
  ],
};

export function EntriesScreen() {
  const { role } = useRbac();
  const [activeTab, setActiveTab] = useState<EntryState | "all">("pending");
  const [typeFilter, setTypeFilter] = useState<EntryType | "all">("all");
  const [sourceFilter, setSourceFilter] = useState<EntrySource | "all">("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showUpload, setShowUpload] = useState(false);
  const [newEntryOpen, setNewEntryOpen] = useState(false);

  // Entries Riko staged from chat (Post to Tally) sit ahead of the
  // static seed, so a freshly-posted voucher shows up in the right
  // approver's queue. Nothing is written to Tally — these are pending
  // review (maker ≠ checker carried on createdByRole).
  const pending = usePendingEntries();
  // Server-backed OCR drafts (persist across reload, unlike `pending`). See
  // plan §MVP-1 / use-ocr-drafts.ts. Dedup by id: an OCR draft the user just
  // added via chat may appear in both `pending` (in-memory) and `ocrDrafts`
  // (once the server round-trip returns); `pending` wins to preserve any
  // in-flight state changes the user made this session.
  const ocrDrafts = useOcrDrafts();
  const allEntries = useMemo(() => {
    const pendingIds = new Set(pending.map((e) => e.id));
    const ocrOnly = ocrDrafts.filter((d) => !pendingIds.has(d.id));
    return [...pending, ...ocrOnly, ...ENTRIES];
  }, [pending, ocrDrafts]);

  /* ── Filter entries by tab + type + source + search ────────── */
  const filteredEntries = useMemo(() => {
    return allEntries.filter((e) => {
      if (activeTab !== "all" && e.state !== activeTab) return false;
      if (typeFilter !== "all" && e.type !== typeFilter) return false;
      if (sourceFilter !== "all" && e.source !== sourceFilter) return false;
      if (search) {
        const q = search.toLowerCase();
        const hay = `${e.partyName} ${e.particulars} ${e.voucherNumber ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allEntries, activeTab, typeFilter, sourceFilter, search]);

  /* ── My approval queue: pending entries I can approve ─────── */
  const myApprovalQueue = useMemo(
    () =>
      allEntries.filter(
        (e) =>
          e.state === "pending" &&
          canApproveAmount(role, e.amount) &&
          canEntryAction(role, e.type, "approve") &&
          // Maker ≠ Checker: can't approve your own drafts
          e.createdByRole !== role,
      ),
    [allEntries, role],
  );

  /* ── Tab counts for badge display ──────────────────────────── */
  const tabCounts = useMemo(
    () => ({
      all: allEntries.length,
      pending: allEntries.filter((e) => e.state === "pending").length,
      draft: allEntries.filter((e) => e.state === "draft").length,
      approved: allEntries.filter((e) => e.state === "approved").length,
      posted: allEntries.filter((e) => e.state === "posted").length,
      rejected: allEntries.filter((e) => e.state === "rejected").length,
    }),
    [allEntries],
  );

  const selected = selectedId
    ? allEntries.find((e) => e.id === selectedId) ?? null
    : null;

  /* ── Summary stat cards — money + counts at a glance, each a shortcut
     to its tab. Awaiting-approval leads (yellow when there's a queue). */
  const sumAmt = (arr: Entry[]) => arr.reduce((s, e) => s + e.amount, 0);
  const postedEntries = allEntries.filter((e) => e.state === "posted");
  const statCards: {
    label: string;
    value: string;
    sub?: string;
    accent?: string;
    tab: EntryState | "all";
  }[] = [
    {
      label: "Awaiting your approval",
      value: String(myApprovalQueue.length),
      sub: myApprovalQueue.length
        ? `${fmt(sumAmt(myApprovalQueue))} to review`
        : "All clear",
      accent: myApprovalQueue.length ? "var(--yellow)" : "var(--text-4)",
      tab: "pending",
    },
    {
      label: "Drafts",
      value: String(tabCounts.draft),
      sub: tabCounts.draft ? "in progress" : "none",
      accent: "var(--text-3)",
      tab: "draft",
    },
    {
      label: "Posted to Tally",
      value: fmt(sumAmt(postedEntries)),
      sub: `${postedEntries.length} ${postedEntries.length === 1 ? "voucher" : "vouchers"}`,
      accent: "var(--green)",
      tab: "posted",
    },
    {
      label: "Rejected",
      value: String(tabCounts.rejected),
      sub: tabCounts.rejected ? "need rework" : "none",
      accent: tabCounts.rejected ? "var(--red)" : "var(--text-4)",
      tab: "rejected",
    },
  ];

  if (showUpload) {
    return (
      <OcrUpload
        onClose={() => setShowUpload(false)}
        draftKind="purchase"
        onDraft={(e) => {
          // Stage the extracted bill as a pending purchase voucher; it
          // lands in the right approver's queue (maker ≠ checker). Jump
          // to the Pending tab so the user sees it immediately.
          addPendingEntry(e);
          setShowUpload(false);
          setActiveTab("pending");
        }}
      />
    );
  }

  if (selected) {
    return (
      <EntryDetail
        entry={selected}
        onBack={() => setSelectedId(null)}
      />
    );
  }

  return (
    <div className="max-w-6xl space-y-5">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3">
        <div>
          <h1 className="text-xl md:text-2xl font-bold" style={{ color: "var(--text-1)" }}>
            Entries
          </h1>
          <p className="text-[13px] mt-0.5" style={{ color: "var(--text-3)" }}>
            Everything flowing from Riko to Tally. Draft → approve → post.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setShowUpload(true)}
            className="flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg cursor-pointer transition-opacity hover:opacity-90"
            style={{
              background: "var(--bg-surface)",
              border: "1px solid var(--border)",
              color: "var(--text-2)",
            }}
          >
            <Upload size={14} />
            Upload bill (OCR)
          </button>
          <button
            onClick={() => setNewEntryOpen(true)}
            className="flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg cursor-pointer transition-opacity hover:opacity-90"
            style={{ background: "var(--green)", color: "white" }}
          >
            <Plus size={14} />
            New entry
          </button>
          <NewEntryModal
            open={newEntryOpen}
            onClose={() => setNewEntryOpen(false)}
          />
        </div>
      </div>

      {/* Summary stat cards — lead with money + counts (like the rest of
          the app); each card is a shortcut to its tab, and the active
          tab's card gets a soft ring. Replaces the old conditional
          yellow approval banner — the urgent card now always carries the
          "awaiting your approval" signal. */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {statCards.map((c) => (
          <button
            key={c.label}
            onClick={() => setActiveTab(c.tab)}
            className="text-left cursor-pointer rounded-md transition-transform hover:-translate-y-0.5"
            style={{
              outline:
                activeTab === c.tab
                  ? "2px solid color-mix(in srgb, var(--green) 40%, transparent)"
                  : "none",
              outlineOffset: 2,
            }}
            aria-label={`${c.label}: ${c.value}. Show ${c.tab} entries.`}
          >
            <StatCard label={c.label} value={c.value} sub={c.sub} accent={c.accent} />
          </button>
        ))}
      </div>

      {/* Entries agent — collapsed one-line summary by default */}
      <AgentInResidence config={ENTRIES_AGENT_CONFIG} />

      {/* State tabs */}
      <div
        className="flex items-center gap-1 overflow-x-auto -mx-4 px-4 pb-1"
        style={{ borderBottom: "1px solid var(--border)" }}
      >
        {TABS.map((t) => {
          const active = activeTab === t.key;
          const count = tabCounts[t.key];
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              onClick={() => setActiveTab(t.key)}
              className="flex items-center gap-1.5 text-xs font-semibold px-3 py-2.5 whitespace-nowrap cursor-pointer transition-colors"
              style={{
                color: active ? "var(--text-1)" : "var(--text-3)",
                borderBottom: active ? "2px solid var(--green)" : "2px solid transparent",
                marginBottom: "-1px",
              }}
            >
              <Icon size={13} />
              <span>{t.label}</span>
              {count > 0 && (
                <span
                  className="text-[12px] font-bold px-1.5 py-0.5 rounded-full tabular-nums"
                  style={{
                    background: active
                      ? "var(--bg-hover)"
                      : "var(--bg-hover)",
                    color: active ? "var(--green)" : "var(--text-4)",
                  }}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Filter row */}
      <div className="flex items-center gap-2 flex-wrap">
        <div
          className="flex items-center gap-2 flex-1 min-w-[200px] px-3 py-2 rounded-lg"
          style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
        >
          <Search size={13} style={{ color: "var(--text-4)" }} />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by party, particulars, voucher number..."
            className="flex-1 bg-transparent text-[12px] outline-none"
            style={{ color: "var(--text-1)" }}
          />
        </div>
        <FilterSelect
          allLabel="All types"
          value={typeFilter}
          options={Object.entries(ENTRY_TYPE_LABELS).map(([k, v]) => ({ value: k, label: v }))}
          onChange={(v) => setTypeFilter(v as EntryType | "all")}
        />
        <FilterSelect
          allLabel="All sources"
          value={sourceFilter}
          options={Object.entries(ENTRY_SOURCE_LABELS).map(([k, v]) => ({ value: k, label: v }))}
          onChange={(v) => setSourceFilter(v as EntrySource | "all")}
        />
        <span
          className="flex items-center gap-1.5 text-[12px] font-medium px-2.5 py-1.5 rounded-md"
          style={{ color: "var(--text-4)" }}
        >
          <Filter size={12} />
          {filteredEntries.length} {filteredEntries.length === 1 ? "entry" : "entries"}
        </span>
      </div>

      {/* Entries list */}
      <div className="space-y-2">
        {filteredEntries.length === 0 ? (
          <div
            className="rounded-md p-8 text-center"
            style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
          >
            <FileText size={24} className="mx-auto mb-2" style={{ color: "var(--text-4)" }} />
            <p className="text-sm font-medium" style={{ color: "var(--text-2)" }}>
              No entries match your filters
            </p>
            <p className="text-[12px] mt-1" style={{ color: "var(--text-4)" }}>
              Try clearing filters or changing the tab.
            </p>
          </div>
        ) : (
          filteredEntries.map((entry) => (
            <EntryRow
              key={entry.id}
              entry={entry}
              onClick={() => setSelectedId(entry.id)}
              canApprove={
                entry.state === "pending" &&
                canApproveAmount(role, entry.amount) &&
                canEntryAction(role, entry.type, "approve") &&
                entry.createdByRole !== role
              }
            />
          ))
        )}
      </div>
    </div>
  );
}

/* ── Single entry row — click to drill into EntryDetail ────── */
/** Resolves the current actor + verb for an entry — i.e. the person whose
 *  action moved it to its current state. The drafter for draft/pending,
 *  the poster for posted, the rejector for rejected, the approver for
 *  approved. Falls back to the creator. */
function actorForEntry(entry: Entry): { verb: string; actor: string; roleName: string } {
  const roleName = (role: string) => ROLES[role as keyof typeof ROLES]?.name ?? role;
  if (entry.state === "posted" && entry.postedBy) {
    const evt = entry.history.find((h) => h.action.toLowerCase().includes("post"));
    return { verb: "Posted by", actor: entry.postedBy, roleName: roleName(evt?.actorRole ?? "accounts") };
  }
  if (entry.state === "rejected" && entry.rejectedBy) {
    const evt = entry.history.find((h) => h.action.toLowerCase().includes("reject"));
    return { verb: "Rejected by", actor: entry.rejectedBy, roleName: roleName(evt?.actorRole ?? "accounts") };
  }
  if (entry.state === "approved") {
    const evt = entry.history.find((h) => h.action.toLowerCase().includes("approv"));
    if (evt) return { verb: "Approved by", actor: evt.actor, roleName: roleName(evt.actorRole) };
  }
  return { verb: "Drafted by", actor: entry.createdBy, roleName: roleName(entry.createdByRole) };
}

function EntryRow({
  entry,
  onClick,
  canApprove,
}: {
  entry: Entry;
  onClick: () => void;
  canApprove: boolean;
}) {
  const stateMeta = ENTRY_STATE_META[entry.state];
  const typeLabel = ENTRY_TYPE_LABELS[entry.type];
  const sourceLabel = ENTRY_SOURCE_LABELS[entry.source];
  const actor = actorForEntry(entry);

  // Display date in compact form
  const displayDate = new Date(entry.date).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  return (
    <motion.button
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ y: -1 }}
      onClick={onClick}
      className="w-full flex items-center gap-3 px-4 py-3 rounded-md text-left cursor-pointer transition-colors"
      style={{
        background: "var(--bg-surface)",
        border: `1px solid ${canApprove ? "color-mix(in srgb, var(--yellow) 30%, transparent)" : "var(--border)"}`,
        borderLeft: `3px solid ${stateMeta.color}`,
      }}
    >
      {/* Left: type + party */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap mb-0.5">
          <span
            className="text-[12px] font-bold uppercase tracking-wider"
            style={{ color: "var(--text-4)" }}
          >
            {typeLabel}
          </span>
          <span style={{ color: "var(--text-4)" }}>·</span>
          <span className="text-[12px]" style={{ color: "var(--text-4)" }}>
            {sourceLabel}
          </span>
          {/* OCR confidence chip — Addendum F. Only shown for
             upload-sourced entries that carry per-field confidence.
             Averaging across fields gives the row-level read at a
             glance; 1-click drilldown into the entry shows per-field. */}
          {entry.ocr && (() => {
            const vals = Object.values(entry.ocr.confidence);
            const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
            const color =
              avg >= 0.9 ? "var(--green)" : avg >= 0.78 ? "var(--orange)" : "var(--red)";
            return (
              <span
                className="inline-flex items-center gap-0.5 text-[12px] font-bold tabular-nums px-1.5 py-0.5 rounded-full"
                style={{
                  color,
                  background: `color-mix(in srgb, ${color} 12%, transparent)`,
                  border: `1px solid color-mix(in srgb, ${color} 28%, transparent)`,
                }}
                title={`OCR confidence ${Math.round(avg * 100)}% averaged across ${vals.length} fields`}
              >
                <Zap size={9} />
                {Math.round(avg * 100)}%
              </span>
            );
          })()}
          <span style={{ color: "var(--text-4)" }}>·</span>
          <span className="text-[12px]" style={{ color: "var(--text-4)" }}>
            {displayDate}
          </span>
          {entry.voucherNumber && (
            <>
              <span style={{ color: "var(--text-4)" }}>·</span>
              <span
                className="text-[12px] font-mono font-semibold"
                style={{ color: "var(--green)" }}
              >
                {entry.voucherNumber}
              </span>
            </>
          )}
        </div>
        <p
          className="text-sm font-semibold truncate"
          style={{ color: "var(--text-1)" }}
        >
          {entry.partyName}
        </p>
        <p
          className="text-[12px] truncate"
          style={{ color: "var(--text-3)" }}
        >
          {entry.particulars}
        </p>
        <p
          className="text-[12px] truncate mt-0.5 flex items-center gap-1"
          style={{ color: "var(--text-4)" }}
        >
          <UserCircle2 size={10} className="flex-shrink-0 opacity-70" />
          {actor.verb} {actor.actor}
          <span style={{ opacity: 0.6 }}>·</span>
          <span>{actor.roleName}</span>
        </p>
      </div>

      {/* Middle: amount */}
      <div className="flex-shrink-0 text-right min-w-[80px]">
        <p
          className="text-sm font-bold tabular-nums"
          style={{
            color: entry.type === "sales" || entry.type === "receipt" ? "var(--green)" : "var(--text-1)",
            fontFamily: "'Space Grotesk', sans-serif",
          }}
        >
          {fmt(entry.amount)}
        </p>
      </div>

      {/* Right: state chip + chevron */}
      <div className="flex-shrink-0 flex items-center gap-2">
        <span
          className="text-[12px] font-semibold px-2 py-1 rounded-md whitespace-nowrap"
          style={{ background: stateMeta.bgColor, color: stateMeta.color }}
        >
          {stateMeta.label}
        </span>
        {canApprove && (
          <span
            className="text-[12px] font-bold px-2 py-1 rounded-md whitespace-nowrap"
            style={{
              background: "var(--yellow)",
              color: "white",
            }}
          >
            REVIEW
          </span>
        )}
        <ChevronRight size={14} style={{ color: "var(--text-4)" }} />
      </div>
    </motion.button>
  );
}

/* ── FilterSelect — custom dropdown replacing native <select>, so the
   filter controls match the app's control language (button + popover +
   check) instead of OS-default chrome. Same options, same behaviour. */
function FilterOption({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-2 w-full text-left px-3 py-1.5 text-[12px] cursor-pointer transition-colors"
      style={{ color: active ? "var(--green)" : "var(--text-2)" }}
      onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-hover)")}
      onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
    >
      <Check
        size={13}
        style={{ opacity: active ? 1 : 0, color: "var(--green)", flexShrink: 0 }}
      />
      <span className="truncate">{label}</span>
    </button>
  );
}

function FilterSelect({
  allLabel,
  value,
  options,
  onChange,
}: {
  allLabel: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const active = value !== "all";
  const current =
    value === "all"
      ? allLabel
      : options.find((o) => o.value === value)?.label ?? allLabel;
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 text-[12px] font-medium px-3 py-2 rounded-lg cursor-pointer transition-colors"
        style={{
          background: "var(--bg-surface)",
          border: `1px solid ${active ? "color-mix(in srgb, var(--green) 35%, transparent)" : "var(--border)"}`,
          color: active ? "var(--green)" : "var(--text-2)",
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        {current}
        <ChevronDown
          size={13}
          style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform 150ms" }}
        />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div
            className="absolute left-0 top-full mt-1 z-40 py-1 rounded-lg overflow-y-auto"
            style={{
              minWidth: 190,
              maxHeight: 320,
              background: "var(--bg-surface)",
              border: "1px solid var(--border)",
              boxShadow: "0 12px 32px rgba(0,0,0,0.18)",
            }}
            role="listbox"
          >
            <FilterOption
              active={value === "all"}
              label={allLabel}
              onClick={() => {
                onChange("all");
                setOpen(false);
              }}
            />
            {options.map((o) => (
              <FilterOption
                key={o.value}
                active={value === o.value}
                label={o.label}
                onClick={() => {
                  onChange(o.value);
                  setOpen(false);
                }}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
