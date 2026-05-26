"use client";

/* ═══════════════════════════════════════════════════════════════
   Templates — the central artefact for Riko's send-pipeline.

   This screen is where the team browses the catalog of pre-
   approved reminder/confirmation templates, sees which ones
   are still pending Meta WABA / TRAI DLT / Resend approval,
   and (mock) submits drafts for review.

   Why a catalog and not free-text drafting:
   - WABA messages MUST be from Meta-approved templates.
   - SMS in India MUST use TRAI-registered DLT template IDs.
   - Email at volume needs sender-domain + template approval
     to keep deliverability scores high.

   Riko's agent value is in *picking* — given a party + their
   state, score every approved template, pick the best fit,
   and show the reasoning. See `template-selector.ts`.
   ═══════════════════════════════════════════════════════════════ */

import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  Sparkles,
  Search,
  CheckCircle2,
  Clock,
  AlertCircle,
  FileWarning,
} from "lucide-react";
import {
  TEMPLATES,
  TONE_LABELS,
  TONE_COLORS,
  CHANNEL_LABELS,
  CHANNEL_ICONS,
  APPROVAL_LABELS,
  APPROVAL_COLORS,
  CATEGORY_LABELS,
  CATEGORY_COLORS,
  CATEGORY_ICONS,
  type TemplateTone,
  type TemplateChannel,
  type ApprovalStatus,
  type MessageCategory,
} from "@/lib/templates";
import { TemplateCard } from "@/components/templates/template-card";
import { RikoMark } from "@/components/ui/riko-mark";

type ToneFilter = TemplateTone | "all";
type ChannelFilter = TemplateChannel | "all";
type StatusFilter = ApprovalStatus | "all";
type CategoryFilter = MessageCategory | "all";

const TONE_ORDER: TemplateTone[] = ["friendly", "neutral", "firm", "final"];
const CHANNEL_ORDER: TemplateChannel[] = ["whatsapp", "email", "sms"];
const STATUS_ORDER: ApprovalStatus[] = [
  "approved",
  "submitted",
  "draft",
  "rejected",
];
const CATEGORY_ORDER: MessageCategory[] = [
  "receivables",
  "payables",
  "reorder",
  "inventory",
  "internal",
  "customer-service",
  "compliance",
  "marketplace",
];

/** Existing templates created before category was added default to
 *  "receivables". Keeps filters clean without retrofitting every
 *  legacy entry. */
function effectiveCategory(
  t: (typeof TEMPLATES)[number],
): MessageCategory {
  return t.category ?? "receivables";
}

export function TemplatesScreen() {
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [tone, setTone] = useState<ToneFilter>("all");
  const [channel, setChannel] = useState<ChannelFilter>("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return TEMPLATES.filter((t) => {
      if (category !== "all" && effectiveCategory(t) !== category) return false;
      if (tone !== "all" && t.tone !== tone) return false;
      if (channel !== "all" && t.channel !== channel) return false;
      if (status !== "all" && t.approval.status !== status) return false;
      if (q) {
        const hay =
          `${t.label} ${t.description ?? ""} ${t.body} ${t.rpc?.function ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [category, tone, channel, status, query]);

  /* Roll-up counts for the header summary */
  const counts = useMemo(() => {
    const total = TEMPLATES.length;
    const approved = TEMPLATES.filter((t) => t.approval.status === "approved")
      .length;
    const submitted = TEMPLATES.filter((t) => t.approval.status === "submitted")
      .length;
    const draft = TEMPLATES.filter((t) => t.approval.status === "draft").length;
    return { total, approved, submitted, draft };
  }, []);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      className="flex flex-col gap-5 max-w-6xl"
    >
      {/* ── Header ── */}
      <header className="flex items-start justify-between gap-3">
        <div>
          <p
            className="text-[10px] uppercase tracking-wider font-bold mb-1"
            style={{ color: "var(--text-4)" }}
          >
            Send pipeline
          </p>
          <h1
            className="text-[22px] font-bold leading-tight"
            style={{
              color: "var(--text-1)",
              fontFamily: "'Space Grotesk', sans-serif",
            }}
          >
            Templates
            <span style={{ color: "var(--text-3)" }}> · what Riko sends, before Riko sends.</span>
          </h1>
          <p
            className="text-[12.5px] mt-1.5 leading-relaxed max-w-3xl"
            style={{ color: "var(--text-3)" }}
          >
            WhatsApp via Meta and SMS via TRAI both require pre-approved
            templates. Riko's agent value is picking the right one based on
            tone, aging bucket, party tier, and context — not drafting fresh
            text per party. This is the library.
          </p>
        </div>
        <div style={{ color: "var(--text-1)", flexShrink: 0 }}>
          <RikoMark size={44} mode="idle" />
        </div>
      </header>

      {/* ── Roll-up stats ── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <StatTile
          label="Total"
          value={counts.total}
          color="var(--text-3)"
          Icon={Sparkles}
        />
        <StatTile
          label="Approved"
          value={counts.approved}
          color="var(--green)"
          Icon={CheckCircle2}
          subtitle="Ready for Riko to pick"
        />
        <StatTile
          label="Submitted"
          value={counts.submitted}
          color="var(--orange)"
          Icon={Clock}
          subtitle="Provider review in flight"
        />
        <StatTile
          label="Draft"
          value={counts.draft}
          color="var(--text-4)"
          Icon={FileWarning}
          subtitle="Not yet submitted"
        />
      </div>

      {/* ── Search + filters ── */}
      <div className="flex flex-col gap-2">
        <div
          className="flex items-center gap-2 rounded-md px-3 py-2"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border)",
          }}
        >
          <Search size={14} style={{ color: "var(--text-4)" }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by label, description, or body text"
            className="flex-1 text-[12px] bg-transparent outline-none"
            style={{ color: "var(--text-1)" }}
          />
        </div>

        <FilterRow label="Category">
          <Chip
            active={category === "all"}
            onClick={() => setCategory("all")}
            label={`All · ${TEMPLATES.length}`}
          />
          {CATEGORY_ORDER.map((c) => {
            const count = TEMPLATES.filter((x) => effectiveCategory(x) === c)
              .length;
            if (count === 0) return null;
            return (
              <Chip
                key={c}
                active={category === c}
                onClick={() => setCategory(c)}
                label={`${CATEGORY_ICONS[c]} ${CATEGORY_LABELS[c]} · ${count}`}
                accentColor={CATEGORY_COLORS[c]}
              />
            );
          })}
        </FilterRow>

        <FilterRow label="Tone">
          <Chip
            active={tone === "all"}
            onClick={() => setTone("all")}
            label={`All · ${TEMPLATES.length}`}
          />
          {TONE_ORDER.map((t) => {
            const count = TEMPLATES.filter((x) => x.tone === t).length;
            return (
              <Chip
                key={t}
                active={tone === t}
                onClick={() => setTone(t)}
                label={`${TONE_LABELS[t]} · ${count}`}
                accentColor={TONE_COLORS[t]}
              />
            );
          })}
        </FilterRow>

        <FilterRow label="Channel">
          <Chip
            active={channel === "all"}
            onClick={() => setChannel("all")}
            label={`All · ${TEMPLATES.length}`}
          />
          {CHANNEL_ORDER.map((c) => {
            const count = TEMPLATES.filter((x) => x.channel === c).length;
            return (
              <Chip
                key={c}
                active={channel === c}
                onClick={() => setChannel(c)}
                label={`${CHANNEL_ICONS[c]} ${CHANNEL_LABELS[c]} · ${count}`}
              />
            );
          })}
        </FilterRow>

        <FilterRow label="Status">
          <Chip
            active={status === "all"}
            onClick={() => setStatus("all")}
            label={`All · ${TEMPLATES.length}`}
          />
          {STATUS_ORDER.map((s) => {
            const count = TEMPLATES.filter((x) => x.approval.status === s)
              .length;
            if (count === 0 && s === "rejected") return null;
            return (
              <Chip
                key={s}
                active={status === s}
                onClick={() => setStatus(s)}
                label={`${APPROVAL_LABELS[s]} · ${count}`}
                accentColor={APPROVAL_COLORS[s]}
              />
            );
          })}
        </FilterRow>
      </div>

      {/* ── Catalog grid ── */}
      {filtered.length === 0 ? (
        <div
          className="rounded-lg p-8 flex flex-col items-center gap-2 text-center"
          style={{
            background: "var(--bg-surface)",
            border: "1px dashed var(--border)",
          }}
        >
          <AlertCircle size={20} style={{ color: "var(--text-4)" }} />
          <p className="text-[13px] font-medium" style={{ color: "var(--text-2)" }}>
            No templates match these filters.
          </p>
          <button
            onClick={() => {
              setTone("all");
              setChannel("all");
              setStatus("all");
              setQuery("");
            }}
            className="text-[11px] font-semibold mt-1 cursor-pointer hover:underline"
            style={{ color: "var(--green)" }}
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div
          className="grid gap-3"
          style={{
            gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
          }}
        >
          {filtered.map((t) => (
            <TemplateCard key={t.id} template={t} />
          ))}
        </div>
      )}

      {/* ── Operational footer note ── */}
      <p
        className="text-[10.5px] italic text-center pt-2 leading-relaxed"
        style={{ color: "var(--text-4)" }}
      >
        Provider approvals are managed outside Riko: Meta WABA (24–72h), TRAI
        DLT (1–2 weeks), Resend (faster). Every send is logged with template
        ID + variables + party + outcome for GST / RBI audit trail.
      </p>
    </motion.div>
  );
}

/* ─── Small sub-components ──────────────────────────────────── */

function StatTile({
  label,
  value,
  color,
  Icon,
  subtitle,
}: {
  label: string;
  value: number;
  color: string;
  Icon: React.ComponentType<{ size?: number; style?: React.CSSProperties }>;
  subtitle?: string;
}) {
  return (
    <div
      className="rounded-md p-3"
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
      }}
    >
      <div className="flex items-center gap-1.5 mb-1">
        <Icon size={12} style={{ color }} />
        <p
          className="text-[10px] uppercase tracking-wider font-bold"
          style={{ color: "var(--text-4)" }}
        >
          {label}
        </p>
      </div>
      <p
        className="text-[22px] font-bold tabular-nums leading-none"
        style={{
          color: "var(--text-1)",
          fontFamily: "'Space Grotesk', sans-serif",
        }}
      >
        {value}
      </p>
      {subtitle && (
        <p
          className="text-[10px] mt-1"
          style={{ color: "var(--text-4)" }}
        >
          {subtitle}
        </p>
      )}
    </div>
  );
}

function FilterRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span
        className="text-[10px] uppercase tracking-wider font-bold"
        style={{ color: "var(--text-4)", minWidth: 56 }}
      >
        {label}
      </span>
      <div className="flex items-center gap-1.5 flex-wrap">{children}</div>
    </div>
  );
}

function Chip({
  active,
  onClick,
  label,
  accentColor,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  accentColor?: string;
}) {
  const color = accentColor ?? "var(--text-3)";
  return (
    <button
      onClick={onClick}
      className="text-[10.5px] font-semibold px-2.5 py-1 rounded-full cursor-pointer transition-colors"
      style={{
        background: active
          ? `color-mix(in srgb, ${color} 14%, transparent)`
          : "var(--bg-surface)",
        color: active ? color : "var(--text-3)",
        border: `1px solid ${active ? color : "var(--border)"}`,
      }}
    >
      {label}
    </button>
  );
}

export default TemplatesScreen;
