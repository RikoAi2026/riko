"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  MessageCircle,
  Mail,
  MessageSquare as MessageSquareIcon,
  AlertTriangle,
  X,
  Phone,
  ArrowRight,
  BellRing,
  BellOff,
  CheckCircle2,
  FileText,
  Send,
  CalendarClock,
  Activity,
  Workflow,
  ArrowLeftRight,
  ChevronDown,
  Database,
  Search,
  Sparkles,
} from "lucide-react";
import { Pill } from "@/components/ui/pill";
import { WhatsAppModal } from "@/components/ui/whatsapp-modal";
import { Party360Drawer } from "@/components/ui/party-360-drawer";
import { AutoReminderCatchUpModal } from "@/components/ui/auto-reminder-catchup-modal";
import { SetAutoReminderModal } from "@/components/ui/set-auto-reminder-modal";
import { FollowUpModal } from "@/components/ui/follow-up-modal";
import { LedgerPickerModal } from "@/components/ui/ledger-picker-modal";
import {
  K,
  fLC,
  type Receivable,
  formatINR,
  formatDate,
  getPartyContact,
  lastRemindedLabel,
  agingColor5,
  REMINDER_LIST_FILTERS,
  REMINDER_AUTOMATION_DEFAULTS,
  computePartyEligibility,
  computeReminderAttribution,
  computeCatchUpBuckets,
  computePayableCashImpact,
  type ReminderListFilter,
  getPartyReminderHistory,
} from "@/lib/data";
import { useOutstandingData, logLiveFollowup, type CollectionInsight, type Advisory } from "@/lib/outstanding-live";
import { RiskMatrixGrid } from "@/components/ui/live-insights";
import dynamic from "next/dynamic";
import type { DataShape } from "@/components/ui/chart-switcher";
import type { ScatterPoint } from "@/components/ui/chart-scatter";

/* Risk Matrix "Plot" view — lazy so ECharts stays out of the initial
   Outstanding chunk and the canvas only mounts when the user opens it. */
const ChartRenderer = dynamic(
  () => import("@/components/ui/chart-switcher").then((m) => m.ChartRenderer),
  {
    ssr: false,
    loading: () => (
      <div style={{ height: 300 }} className="rounded-md animate-pulse" />
    ),
  },
);
import { useLiveCompany, useLiveCompanyName } from "@/lib/live-data";
import { useAuth } from "@/lib/auth-context";
import { useAutoReminderEnabled, usePartyEnrollmentMap, isPartyAutoReminderOn } from "@/lib/use-auto-reminder";
import { useLiveReminderEnabledSet } from "@/lib/reminders-live";
import { usePartyFollowUpMap, resolveFollowUp } from "@/lib/use-party-followup";
import { useFollowUpDueDispatch } from "@/lib/followup-reminder-dispatch";
import { useAutoReminderNudgeDispatch } from "@/lib/auto-reminder-nudge-dispatch";
import { usePartyPriorityMap, PRIORITY_OPTIONS, type Priority } from "@/lib/use-party-priority";
import { AgentInResidence } from "@/components/screens-shared/agent-in-residence";
import { RunDropdown as SharedRunDropdown, askRiko } from "@/components/screens-shared/run-dropdown";
import { IS_CLIENT_MODE } from "@/lib/feature-flags";
import { blockIfLocked } from "@/lib/subscription-lock";

/** Party name search bar — sits on top of the receivables/payables table.
 *  Module-level (not defined inside the screen) so it keeps focus across
 *  keystrokes instead of remounting. */
function PartySearchBar({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <div className="relative w-full sm:max-w-xs">
      <Search
        size={14}
        className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
        style={{ color: "var(--text-4)" }}
      />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="w-full text-[13px] rounded-lg pl-9 pr-8 outline-none"
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border)",
          color: "var(--text-1)",
          minHeight: 40,
        }}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear search"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
          style={{ color: "var(--text-4)" }}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}
import { approvedTemplateCount } from "@/lib/templates";

/* Stable "today" for the demo — keeps filters purity-safe (React 19's
   purity rule forbids Date.now() in useMemo/render). Aligned with the
   demo dataset which centers on 20 Apr 2026. */
const DEMO_TODAY_MS = new Date("2026-04-20T23:59:59+05:30").getTime();
const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/* ------------------------------------------------------------------ */
/*  Desktop enrichment data (receivables)                             */
/* ------------------------------------------------------------------ */
/* agingDetailed / collectionInsights / riskMatrix are computed from the
   ACTIVE row set (live or mock) in computeOutstandingStats \u2014 no more
   hardcoded sample figures. See src/lib/outstanding-live.ts. */

/* ------------------------------------------------------------------ */
/*  Helpers                                                           */
/* ------------------------------------------------------------------ */
const fmt = (v: number) =>
  "\u20B9" + v.toLocaleString("en-IN", { maximumFractionDigits: 0 });

const priorityColor: Record<string, string> = {
  P0: "var(--red)",
  P1: "var(--orange)",
  P2: "var(--yellow)",
  P3: "var(--text-4)",
};

/* aging + payable stats (totals, MSME, DPO, cash slices, buckets) are
   computed from the ACTIVE row set in computeOutstandingStats. */

function daysColorPayable(d: number): string {
  // For payables: >60 is red (overdue or near-overdue), 30-60 blue, <30 green/text-2
  if (d > 60) return "var(--red)";
  if (d > 30) return "var(--blue)";
  return "var(--green)";
}

/* payableBuckets: computed in computeOutstandingStats. */

/* ------------------------------------------------------------------ */
/*  Row animation stagger                                             */
/* ------------------------------------------------------------------ */
const rowVariants = {
  hidden: { opacity: 0, y: 12 },
  visible: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.3, delay: i * 0.04, ease: "easeOut" as const },
  }),
};

/* ------------------------------------------------------------------ */
/*  Auto-Reminder Hero card                                           */
/*                                                                    */
/*  Replaces the old chip-shaped "Auto reminder Off →" pill that      */
/*  was jammed inline with the filter chips. That pill conflated      */
/*  "filter the table" with "toggle a feature on for the whole AR     */
/*  collection" — same visual weight, totally different jobs.         */
/*                                                                    */
/*  This card pulls Auto Reminders out of the chip row and gives      */
/*  it appropriate prominence: dedicated row, accent border, real     */
/*  CTA button, and at-a-glance numbers that motivate setup           */
/*  (parties ready, ₹ recoverable) or report impact (sent / paid /    */
/*  recovered, when reminders are on).                                */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
/*  RunDropdown (receivables variant) — Addendum D / Phase 4.          */
/*  Thin wrapper around the shared <RunDropdown> in screens-shared/    */
/*  that supplies the receivables-specific option list. Extracted to   */
/*  shared in Addendum E so GST / TDS / Bank Recon / Day Book can      */
/*  use the same dropdown shape with their own option sets.            */
/* ------------------------------------------------------------------ */
function RunDropdown({ partyName }: { partyName: string }) {
  // Per-row Run dropdown is WIP for clients — dev only (hidden on new.rikoai.in).
  if (IS_CLIENT_MODE) return null;
  return (
    <SharedRunDropdown
      entityName={partyName}
      // Locked trial → surface the upgrade paywall instead of opening the menu.
      interceptOpen={() => blockIfLocked()}
      options={[
        {
          icon: FileText,
          label: "Draft call script",
          sub: "1-page · party history + opener",
          onClick: () => askRiko(`Draft call script for ${partyName}`),
        },
        {
          icon: Send,
          label: "Send reminder",
          sub: "Picks approved template · shows reasoning",
          onClick: () => askRiko(`Send single reminder to ${partyName}`),
        },
        {
          icon: CalendarClock,
          label: "Schedule follow-up",
          sub: "Logs a commitment · 3-day default",
          onClick: () => askRiko(`Schedule follow-up with ${partyName}`),
        },
        {
          icon: Activity,
          label: "Health snapshot",
          sub: "Cadence · risk · suggested action",
          onClick: () =>
            askRiko(`Run customer health snapshot for ${partyName}`),
        },
        {
          icon: Workflow,
          label: "Run full Receivables Skill",
          sub: "Heavy · all parties · drafts the batch",
          onClick: () =>
            askRiko("Run monthly receivables dunning for May 2026"),
        },
      ]}
    />
  );
}

/* ------------------------------------------------------------------ */
/*  AutoReminderBody — the same content as AutoReminderHero but        */
/*  designed to live INSIDE the <AgentInResidence> shell. Drops the    */
/*  outer rounded card chrome (AgentInResidence provides it) and the   */
/*  full-card click target. Keeps the stats line + cadence + CTAs.     */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
/*  InsightCard — a Collection Insight with its audit trail and the    */
/*  skill that acts on it. Headline → "How Riko got this" disclosure   */
/*  (rule, records, arithmetic + source citation) → action button      */
/*  that fires riko:ask-riko so chat launches the matching skill.      */
/* ------------------------------------------------------------------ */
function InsightCard({ item }: { item: CollectionInsight }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className="rounded-lg px-3 py-2.5"
      style={{
        background: "color-mix(in srgb, var(--green) 5%, var(--bg-secondary))",
        borderLeft: "3px solid var(--green)",
      }}
    >
      <div className="flex items-start gap-3">
        <span
          className="flex-shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-[12px] font-bold mt-0.5"
          style={{
            background: "color-mix(in srgb, var(--green) 20%, transparent)",
            color: "var(--green)",
          }}
        >
          {item.num}
        </span>
        <p className="text-xs leading-relaxed flex-1" style={{ color: "var(--text-2)" }}>
          {item.text}
        </p>
        {item.action && (
          <button
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent("riko:ask-riko", { detail: item.action!.ask }),
              )
            }
            className="flex-shrink-0 flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1 rounded-md cursor-pointer whitespace-nowrap"
            style={{
              color: "var(--green)",
              background: "color-mix(in srgb, var(--green) 12%, transparent)",
              border: "1px solid color-mix(in srgb, var(--green) 25%, transparent)",
            }}
            title={item.action.ask}
          >
            <Sparkles size={11} />
            {item.action.label}
          </button>
        )}
      </div>
      <div className="mt-1.5 pl-8">
        <button
          onClick={() => setOpen((o) => !o)}
          className="flex items-center gap-1.5 text-[12px] cursor-pointer"
          style={{ color: "var(--text-4)" }}
        >
          <ChevronDown
            size={11}
            style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform .15s" }}
          />
          How Riko got this
          <span
            className="flex items-center gap-1 px-1.5 py-0.5 rounded font-medium"
            style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}
          >
            <Database size={9} />
            {item.source}
          </span>
        </button>
        {open && (
          <ul className="mt-1.5 flex flex-col gap-1">
            {item.detail.map((d, i) => (
              <li
                key={i}
                className="flex items-start gap-2 text-[12px] leading-relaxed"
                style={{ color: "var(--text-3)" }}
              >
                <span
                  className="w-1 h-1 rounded-full mt-1.5 flex-shrink-0"
                  style={{ background: "var(--text-4)" }}
                />
                {d}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  AdvisoryCard — a data-quality / risk flag (split ledgers,          */
/*  concentration, aged debt) with the same "How Riko got this"        */
/*  disclosure as InsightCard. Severity drives the accent colour:      */
/*  warning → red, info → blue. Every figure is derived from the live  */
/*  rows (see computeOutstandingStats), so it's safe against real      */
/*  books — no hand-authored sample numbers.                           */
/* ------------------------------------------------------------------ */
function AdvisoryCard({ item }: { item: Advisory }) {
  const [open, setOpen] = useState(false);
  const accent = item.severity === "warning" ? "var(--red)" : "var(--blue)";
  const Icon = item.severity === "warning" ? AlertTriangle : Activity;
  return (
    <div
      className="rounded-md px-4 py-3"
      style={{
        background: `color-mix(in srgb, ${accent} 8%, transparent)`,
        border: `1px solid color-mix(in srgb, ${accent} 22%, transparent)`,
      }}
    >
      <div className="flex items-start gap-2.5">
        <Icon size={14} style={{ color: accent, marginTop: 2, flexShrink: 0 }} aria-hidden />
        <div className="flex-1 min-w-0">
          <p className="text-xs leading-relaxed" style={{ color: "var(--text-2)" }}>
            <span className="font-bold" style={{ color: accent }}>{item.title}:</span>{" "}
            {item.text}
          </p>
          <button
            onClick={() => setOpen((o) => !o)}
            className="mt-1.5 flex items-center gap-1.5 text-[10px] cursor-pointer"
            style={{ color: "var(--text-4)" }}
          >
            <ChevronDown
              size={11}
              style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform .15s" }}
            />
            How Riko got this
            <span
              className="flex items-center gap-1 px-1.5 py-0.5 rounded font-medium"
              style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}
            >
              <Database size={9} />
              {item.source}
            </span>
          </button>
          {open && (
            <ul className="mt-1.5 flex flex-col gap-1">
              {item.detail.map((d, i) => (
                <li
                  key={i}
                  className="flex items-start gap-2 text-[11px] leading-relaxed"
                  style={{ color: "var(--text-3)" }}
                >
                  <span
                    className="w-1 h-1 rounded-full mt-1.5 flex-shrink-0"
                    style={{ background: "var(--text-4)" }}
                  />
                  {d}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function AutoReminderBody({
  remindersOn,
  onManage,
  onPickParties,
}: {
  remindersOn: boolean;
  /** Called when the user clicks "Manage rules" / "Review & turn on". */
  onManage: () => void;
  /** Optional — surfaces "Pick parties" sub-action when ON. */
  onPickParties?: () => void;
}) {
  const accent = remindersOn ? "var(--green)" : "var(--orange)";
  // Live rows drive the gates; mock attribution history is hidden when
  // live (no real reminder history exists in the extract).
  const { receivables: arRows, isLive: arLive } = useOutstandingData();
  const attribution = remindersOn && !arLive ? computeReminderAttribution() : null;
  const buckets = useMemo(
    () => computeCatchUpBuckets(REMINDER_AUTOMATION_DEFAULTS, arRows),
    [arRows],
  );
  const cadenceLabel = (() => {
    const t = REMINDER_AUTOMATION_DEFAULTS;
    if (t.triggerType === "n-days-after-due") return `${t.triggerOffsetDays}d after due`;
    if (t.triggerType === "n-days-before-due") return `${t.triggerOffsetDays}d before due`;
    if (t.triggerType === "weekly") return "weekly batch";
    if (t.triggerType === "monthly") {
      const d = t.triggerDayOfMonth;
      const s = ["th", "st", "nd", "rd"];
      const v = d % 100;
      const ord = d + (s[(v - 20) % 10] ?? s[v] ?? s[0]);
      return `monthly · ${ord}`;
    }
    return "on invoice create";
  })();

  return (
    <div
      className="px-4 py-3"
      style={{ background: `color-mix(in srgb, ${accent} 4%, transparent)` }}
    >
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="flex items-start gap-3 flex-1 min-w-0">
          <span
            className="flex items-center justify-center w-8 h-8 rounded-md flex-shrink-0"
            style={{
              background: `color-mix(in srgb, ${accent} 16%, transparent)`,
              color: accent,
            }}
            aria-hidden
          >
            {remindersOn ? <BellRing size={14} /> : <BellOff size={14} />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <p className="text-[12px] font-bold" style={{ color: "var(--text-1)" }}>
                Auto reminders
              </p>
              <span
                className="text-[12px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded"
                style={{
                  background: `color-mix(in srgb, ${accent} 18%, transparent)`,
                  color: accent,
                }}
              >
                {remindersOn ? "On" : "Off"}
              </span>
            </div>
            {remindersOn && attribution ? (
              <p className="text-[12px]" style={{ color: "var(--text-2)" }}>
                <strong className="tabular-nums">{attribution.remindersSent}</strong>{" "}
                <span style={{ color: "var(--text-4)" }}>sent</span>
                <span style={{ color: "var(--text-4)" }}> · </span>
                <strong className="tabular-nums">{attribution.paymentsAttributed}</strong>{" "}
                <span style={{ color: "var(--text-4)" }}>paid</span>
                {attribution.remindersSent > 0 && (
                  <span style={{ color: "var(--text-4)" }}>
                    {" "}({Math.round((attribution.paymentsAttributed / attribution.remindersSent) * 100)}%)
                  </span>
                )}
                <span style={{ color: "var(--text-4)" }}> · </span>
                <strong className="tabular-nums" style={{ color: "var(--green)" }}>
                  {formatINR(attribution.amountAttributed)}
                </strong>{" "}
                <span style={{ color: "var(--text-4)" }}>recovered</span>
              </p>
            ) : (
              <p className="text-[12px]" style={{ color: "var(--text-2)" }}>
                <strong className="tabular-nums" style={{ color: "var(--green)" }}>
                  {buckets.totals.autoEnroll}
                </strong>{" "}
                <span style={{ color: "var(--text-4)" }}>ready</span>
                <span style={{ color: "var(--text-4)" }}> · </span>
                <strong className="tabular-nums" style={{ color: "var(--yellow)" }}>
                  {buckets.totals.needsReview}
                </strong>{" "}
                <span style={{ color: "var(--text-4)" }}>need review</span>
                <span style={{ color: "var(--text-4)" }}> · </span>
                <strong className="tabular-nums" style={{ color: "var(--text-3)" }}>
                  {buckets.totals.locked}
                </strong>{" "}
                <span style={{ color: "var(--text-4)" }}>locked</span>
              </p>
            )}
            <p className="text-[12px] mt-0.5" style={{ color: "var(--text-4)" }}>
              {remindersOn
                ? (
                  <>
                    Picking from{" "}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        window.dispatchEvent(
                          new CustomEvent("riko:navigate", { detail: "templates" }),
                        );
                      }}
                      className="cursor-pointer font-semibold hover:underline"
                      style={{ color: "var(--text-2)" }}
                      title="Open Templates catalog"
                    >
                      {approvedTemplateCount()} approved templates
                    </button>
                    {" "}· Email + SMS · sends {cadenceLabel}
                  </>
                )
                : (
                  <>
                    {formatINR(buckets.totals.collectibleAmount)} collectible ·
                    sends Email + SMS {cadenceLabel} ·{" "}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        window.dispatchEvent(
                          new CustomEvent("riko:navigate", { detail: "templates" }),
                        );
                      }}
                      className="cursor-pointer font-semibold hover:underline"
                      style={{ color: "var(--text-2)" }}
                      title="Open Templates catalog"
                    >
                      {approvedTemplateCount()} approved templates ready
                    </button>
                  </>
                )}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 w-full sm:w-auto flex-shrink-0">
          {remindersOn && onPickParties && (
            <button
              type="button"
              onClick={onPickParties}
              className="hidden sm:flex items-center gap-1 text-[12px] font-semibold px-2.5 py-2 rounded-md cursor-pointer"
              style={{
                background: "transparent",
                color: "var(--text-2)",
                border: "1px solid var(--border)",
              }}
              title="Adjust which parties are enrolled in auto-reminder"
            >
              <BellRing size={10} />
              Pick parties
            </button>
          )}
          <button
            type="button"
            onClick={onManage}
            className="flex items-center justify-center gap-1.5 text-[12px] font-semibold px-3 py-2 rounded-md w-full sm:w-auto cursor-pointer"
            style={{ background: accent, color: "#fff" }}
          >
            {remindersOn ? "Manage rules" : "Review & turn on"}
            <ArrowRight size={11} />
          </button>
        </div>
      </div>
    </div>
  );
}

function AutoReminderHero({
  remindersOn,
  onClick,
  onPickParties,
}: {
  remindersOn: boolean;
  /** Called on click. OFF → opens catch-up modal. ON → opens settings. */
  onClick: () => void;
  /** Optional — when present and reminders are ON, surfaces a "Pick
   *  parties" sub-action button so the operator can adjust enrollment
   *  without leaving Outstanding. */
  onPickParties?: () => void;
}) {
  const accent = remindersOn ? "var(--green)" : "var(--orange)";
  const { receivables: arRows, isLive: arLive } = useOutstandingData();
  const attribution = remindersOn && !arLive ? computeReminderAttribution() : null;
  // Bucket counts drive the OFF-state stats line — computed from the
  // active row set (live RDS rows or the mock fallback).
  const buckets = useMemo(
    () => computeCatchUpBuckets(REMINDER_AUTOMATION_DEFAULTS, arRows),
    [arRows],
  );

  // Cadence preview: derive a clean "1d after due" / "3d before due" / etc.
  const cadenceLabel = (() => {
    const t = REMINDER_AUTOMATION_DEFAULTS;
    if (t.triggerType === "n-days-after-due") return `${t.triggerOffsetDays}d after due`;
    if (t.triggerType === "n-days-before-due") return `${t.triggerOffsetDays}d before due`;
    if (t.triggerType === "weekly") return "weekly batch";
    if (t.triggerType === "monthly") {
      const d = t.triggerDayOfMonth;
      const s = ["th", "st", "nd", "rd"];
      const v = d % 100;
      const ord = d + (s[(v - 20) % 10] ?? s[v] ?? s[0]);
      return `monthly · ${ord}`;
    }
    return "on invoice create";
  })();

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.3 }}
      transition={{ duration: 0.3 }}
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
      className="rounded-md p-4 cursor-pointer"
      style={{
        background: `color-mix(in srgb, ${accent} 5%, var(--bg-surface))`,
        border: "1px solid var(--border)",
        borderLeft: `3px solid ${accent}`,
      }}
    >
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        {/* Left: icon + title row + stats line + cadence footer */}
        <div className="flex items-start gap-3 flex-1 min-w-0">
          <span
            className="flex items-center justify-center w-9 h-9 rounded-md flex-shrink-0"
            style={{
              background: `color-mix(in srgb, ${accent} 16%, transparent)`,
              color: accent,
            }}
            aria-hidden
          >
            {remindersOn ? <BellRing size={16} /> : <BellOff size={16} />}
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <p className="text-[13px] font-bold" style={{ color: "var(--text-1)" }}>
                Auto reminders
              </p>
              <span
                className="text-[12px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded"
                style={{
                  background: `color-mix(in srgb, ${accent} 18%, transparent)`,
                  color: accent,
                }}
              >
                {remindersOn ? "On" : "Off"}
              </span>
            </div>

            {/* Stats line: ON shows attribution, OFF shows the bucket
                breakdown — auto / review / locked. This is the headline
                differentiator vs Biz Analyst / Credflow: we surface the
                "we'll handle these, you confirm those, leave those alone"
                math up front, not buried in a configuration screen. */}
            {remindersOn && attribution ? (
              <p className="text-[12px]" style={{ color: "var(--text-2)" }}>
                <strong className="tabular-nums">{attribution.remindersSent}</strong>{" "}
                <span style={{ color: "var(--text-4)" }}>sent</span>
                <span style={{ color: "var(--text-4)" }}> · </span>
                <strong className="tabular-nums">{attribution.paymentsAttributed}</strong>{" "}
                <span style={{ color: "var(--text-4)" }}>paid</span>
                {attribution.remindersSent > 0 && (
                  <span style={{ color: "var(--text-4)" }}>
                    {" "}({Math.round((attribution.paymentsAttributed / attribution.remindersSent) * 100)}%)
                  </span>
                )}
                <span style={{ color: "var(--text-4)" }}> · </span>
                <strong className="tabular-nums" style={{ color: "var(--green)" }}>
                  {formatINR(attribution.amountAttributed)}
                </strong>{" "}
                <span style={{ color: "var(--text-4)" }}>recovered</span>
              </p>
            ) : (
              <p className="text-[12px]" style={{ color: "var(--text-2)" }}>
                <strong className="tabular-nums" style={{ color: "var(--green)" }}>
                  {buckets.totals.autoEnroll}
                </strong>{" "}
                <span style={{ color: "var(--text-4)" }}>ready</span>
                <span style={{ color: "var(--text-4)" }}> · </span>
                <strong className="tabular-nums" style={{ color: "var(--yellow)" }}>
                  {buckets.totals.needsReview}
                </strong>{" "}
                <span style={{ color: "var(--text-4)" }}>need review</span>
                <span style={{ color: "var(--text-4)" }}> · </span>
                <strong className="tabular-nums" style={{ color: "var(--text-3)" }}>
                  {buckets.totals.locked}
                </strong>{" "}
                <span style={{ color: "var(--text-4)" }}>locked</span>
              </p>
            )}

            <p className="text-[12px] mt-1" style={{ color: "var(--text-4)" }}>
              {remindersOn
                ? <>Email + SMS · sends {cadenceLabel}</>
                : (
                  <>
                    {formatINR(buckets.totals.collectibleAmount)} collectible ·
                    sends Email + SMS {cadenceLabel}
                  </>
                )}
            </p>
          </div>
        </div>

        {/* Right: CTA cluster — primary "Manage rules" + secondary
            "Pick parties" sub-action when reminders are ON. The picker
            opens the Biz Analyst-style flat-list multi-select. */}
        <div className="flex items-center gap-1.5 w-full sm:w-auto flex-shrink-0">
          {remindersOn && onPickParties && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPickParties();
              }}
              className="hidden sm:flex items-center gap-1 text-[12px] font-semibold px-3 py-2.5 rounded-md cursor-pointer"
              style={{
                background: "transparent",
                color: "var(--text-2)",
                border: "1px solid var(--border)",
              }}
              title="Adjust which parties are enrolled in auto-reminder"
            >
              <BellRing size={11} />
              Pick parties
            </button>
          )}
          <div
            className="flex items-center justify-center gap-1.5 text-[12px] font-semibold px-4 py-2.5 rounded-md w-full sm:w-auto flex-shrink-0"
            style={{ background: accent, color: "#fff" }}
            aria-hidden
          >
            {remindersOn ? "Manage rules" : "Review & turn on"}
            <ArrowRight size={12} />
          </div>
        </div>
      </div>
    </motion.div>
  );
}

/* ------------------------------------------------------------------ */
/*  MobileMetric — label/value cell used in the mobile card 4-col     */
/*  grid (Oldest Due / Avg Coll / Credit Pd / Last Pmt). Borrowed     */
/*  from Credflow's mobile UX pattern.                                */
/* ------------------------------------------------------------------ */
function MobileMetric({
  label,
  value,
  valueColor,
  muted,
}: {
  label: string;
  value: string;
  valueColor?: string;
  muted?: boolean;
}) {
  return (
    <div className="flex flex-col items-start min-w-0">
      <span
        className="text-[12px] uppercase tracking-wider truncate w-full"
        style={{ color: "var(--text-4)" }}
      >
        {label}
      </span>
      <span
        className="text-[12px] font-semibold tabular-nums truncate w-full"
        style={{
          color: muted ? "var(--text-4)" : valueColor ?? "var(--text-2)",
        }}
      >
        {value}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Component                                                         */
/* ------------------------------------------------------------------ */
type Density = "compact" | "regular" | "relaxed";
const DENSITY_PY: Record<Density, string> = { compact: "py-1.5", regular: "py-2.5", relaxed: "py-3.5" };

/** View modes for the receivables/payables table.
 *  - detailed: current table (Outstanding · Days · Bills · LastReminded · Priority · Actions)
 *  - ageing:   pivot view (0-30 · 30-90 · 90-180 · 180+ buckets · Priority · Actions)
 *  Same data, different lens. Borrowed from Credflow's tabbed pattern. */
type ViewMode = "detailed" | "ageing";

/** Aging bucket index 0-3 mapped from oldest-unpaid-days.
 *  Tuned for Indian B2B (terms run 30-90 days). */
const AGING_BUCKETS = ["0-30", "30-90", "90-180", "180+"] as const;
function agingBucketIndex(days: number): 0 | 1 | 2 | 3 {
  if (days <= 30) return 0;
  if (days <= 90) return 1;
  if (days <= 180) return 2;
  return 3;
}
const AGING_BUCKET_COLORS: Record<number, string> = {
  0: "var(--green)",
  1: "var(--yellow)",
  2: "var(--orange)",
  3: "var(--red)",
};

/** Collection priority IS the ageing bucket, oldest-first: 180+ → P0,
 *  90–180 → P1, 30–90 → P2, 0–30 → P3. Derived from bill age so it can
 *  never drift from the bucket a row sits in (same agingBucketIndex). */
const PRIORITY_BY_BUCKET = ["P3", "P2", "P1", "P0"] as const;
const priorityFromDays = (days: number): "P0" | "P1" | "P2" | "P3" =>
  PRIORITY_BY_BUCKET[agingBucketIndex(days)];

/* Editable priority — a custom pill-styled dropdown so the operator can override
   the aging-derived default per party (persisted via usePartyPriorityMap). The
   trigger is a fixed-width colored pill (so the column aligns across rows); the
   menu is portaled to <body> and fixed-positioned so it never clips inside the
   table's scroll container. Stops click propagation so interacting never toggles
   the row's selection checkbox. */
const PRIORITY_LABEL: Record<Priority, string> = {
  P0: "P0 · Critical",
  P1: "P1 · High",
  P2: "P2 · Medium",
  P3: "P3 · Low",
};

function PriorityDropdown({
  value,
  onChange,
}: {
  value: Priority;
  onChange: (p: Priority) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const color = priorityColor[value];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const onScrollResize = () => setOpen(false);
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScrollResize, true);
    window.addEventListener("resize", onScrollResize);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScrollResize, true);
      window.removeEventListener("resize", onScrollResize);
    };
  }, [open]);

  const toggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      setPos({ top: r.bottom + 4, left: r.right - 152, width: 152 });
    }
    setOpen((o) => !o);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        className="inline-flex items-center justify-between gap-1 rounded-full cursor-pointer text-[12px] font-bold uppercase tracking-wider"
        style={{
          width: 58,
          padding: "2px 8px",
          color,
          background: `color-mix(in srgb, ${color} 14%, transparent)`,
          border: `1px solid color-mix(in srgb, ${color} 30%, transparent)`,
        }}
        title="Set the collection priority for this party"
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        {value}
        <ChevronDown size={12} style={{ opacity: 0.8 }} />
      </button>
      {open && pos && createPortal(
        <div
          ref={menuRef}
          role="listbox"
          onClick={(e) => e.stopPropagation()}
          style={{
            position: "fixed",
            top: pos.top,
            left: Math.max(8, pos.left),
            width: pos.width,
            zIndex: 1000,
            background: "var(--bg-surface)",
            border: "1px solid var(--border)",
            borderRadius: 10,
            boxShadow: "0 8px 24px rgba(0,0,0,0.18)",
            padding: 4,
          }}
        >
          {PRIORITY_OPTIONS.map((p) => {
            const c = priorityColor[p];
            const active = p === value;
            return (
              <button
                key={p}
                type="button"
                role="option"
                aria-selected={active}
                onClick={(e) => { e.stopPropagation(); onChange(p); setOpen(false); }}
                className="flex items-center gap-2 w-full text-left rounded-md px-2 py-1.5 cursor-pointer text-[12px]"
                style={{ background: active ? "var(--bg-hover)" : "transparent", color: "var(--text-2)" }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-hover)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = active ? "var(--bg-hover)" : "transparent")}
              >
                <span
                  className="inline-flex items-center justify-center rounded-full text-[12px] font-bold"
                  style={{ minWidth: 26, padding: "1px 6px", color: c, background: `color-mix(in srgb, ${c} 15%, transparent)` }}
                >
                  {p}
                </span>
                <span style={{ color: "var(--text-3)" }}>{PRIORITY_LABEL[p].split(" · ")[1]}</span>
              </button>
            );
          })}
        </div>,
        document.body,
      )}
    </>
  );
}

export default function OutstandingsScreen() {
  // Live AR/AP rows + derived stats (RDS via the rpc proxy) with mock
  // fallback. Locals shadow the old module-scope const names so every
  // existing usage site below reads the active data set unchanged.
  const {
    receivables: RECEIVABLES,
    payables: PAYABLES,
    isLive: arApLive,
    loading: arApLoading,
    dso: liveDso,
    stats: {
      totalOutstanding,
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
      payableBuckets,
      payAgingAvailable,
      payableInsights,
      payableAdvisories,
      payableRiskMatrix,
      payableRiskMethod,
    },
  } = useOutstandingData();
  const liveCid = useLiveCompany();
  const [activeTab, setActiveTab] = useState<"receivables" | "payables">("receivables");

  // Deep-link from other surfaces (e.g. the Dashboard Receivables / Payables
  // tiles) into the right AR/AP tab via a riko:outstanding-tab event.
  useEffect(() => {
    const onTab = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d === "receivables" || d === "payables") setActiveTab(d);
    };
    window.addEventListener("riko:outstanding-tab", onTab);
    return () => window.removeEventListener("riko:outstanding-tab", onTab);
  }, []);

  // Party Risk Matrix: "Grid" (2x2 named quadrants, default) ↔ "Plot"
  // (scatter of every party at its real days×amount position). The scatter
  // uses the SAME median-balance × 180-day split as outstanding-live.ts so
  // the two views agree and the riskMethod caption stays true. Built from
  // the in-scope RECEIVABLES rows — no new data, every bubble is a real party.
  const [riskView, setRiskView] = useState<"grid" | "plot">("grid");
  const riskShape: DataShape = useMemo(() => {
    const sorted = [...RECEIVABLES].sort((a, b) => b.amount - a.amount);
    const medianAmount = sorted[Math.floor(sorted.length / 2)]?.amount ?? 0;
    const quadColor = (r: Receivable) => {
      const hi = r.amount >= medianAmount;
      const old = r.days > 180;
      return hi && old
        ? "var(--red)"
        : hi
        ? "var(--yellow)"
        : old
        ? "var(--orange)"
        : "var(--green)";
    };
    const points: ScatterPoint[] = RECEIVABLES.map((r) => ({
      x: r.days,
      y: r.amount,
      label: r.name,
      size: r.bills || 1,
      color: quadColor(r),
    }));
    return {
      kind: "scatter",
      title: "Party Risk Matrix",
      subtitle: riskMethod,
      points,
      xLabel: "Days overdue",
      yLabel: "Outstanding",
      xIsCurrency: false,
      yIsCurrency: true,
      insight: `${points.length} parties plotted by overdue age × balance — the red zone (high balance, 180d+) is the priority.`,
    };
  }, [RECEIVABLES, riskMethod]);
  // Density was a Compact/Regular/Relaxed toggle in the toolbar. Removed
  // after the View toggle (Detailed/Ageing) covered the meaningful axis;
  // density was redundant chrome. Regular is locked as the default.
  const density: Density = "regular";
  // View mode — Detailed (default) vs Ageing pivot. Borrowed from
  // Credflow's tab pattern; same data, different columns.
  const [viewMode, setViewMode] = useState<ViewMode>("detailed");
  // Payables view mode — Detailed vs Ageing pivot, mirrors the receivables toggle.
  const [payViewMode, setPayViewMode] = useState<ViewMode>("detailed");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [hoveredRow, setHoveredRow] = useState<number | null>(null);
  const [whatsappTarget, setWhatsappTarget] = useState<{ name: string; amount: string; days: number; phone?: string } | null>(null);
  const [partyDrawer, setPartyDrawer] = useState<string | null>(null);
  // Which side the drawer was opened from — picks the payable vs receivable
  // billwise RPC + live row. openParty() always sets both, so re-opening from
  // the other side can't inherit a stale kind.
  const [drawerKind, setDrawerKind] = useState<"receivable" | "payable">("receivable");
  const openParty = (name: string, k: "receivable" | "payable" = "receivable") => {
    setDrawerKind(k);
    setPartyDrawer(name);
  };

  // Reminder-list state (PRD Priority 2 enhancements)
  const [reminderFilter, setReminderFilter] = useState<ReminderListFilter>("all");

  // Reminder enable state — persists via localStorage so flipping ON
  // on Outstanding propagates to the Settings master toggle (same hook).
  const [remindersOn, setRemindersOn] = useAutoReminderEnabled();
  // Per-party auto-reminder enrollment — read once here (rows are mapped
  // inline, so we can't call the per-party hook per row). Drives the green
  // "Auto reminder" pill when a party is actively enrolled. In LIVE mode the
  // truth is the backend enrollment set (party_reminder_settings); in mock
  // mode it's the local eligibility + override map.
  const partyEnrollment = usePartyEnrollmentMap();
  const liveReminderSet = useLiveReminderEnabledSet(arApLive ? liveCid : 0);
  const isAutoReminderOn = (party: (typeof RECEIVABLES)[number]) =>
    arApLive
      ? liveReminderSet.has(party.name)
      : isPartyAutoReminderOn(party.name, computePartyEligibility(party).verdict, remindersOn, partyEnrollment);

  // Catch-up modal — fires when user clicks the Hero with reminders OFF.
  // The first toggle ON moment is the informed-consent gate: we show
  // every party bucketed by eligibility before any reminder fires.
  const [catchUpOpen, setCatchUpOpen] = useState(false);

  // Per-party Set auto-reminder modal target. When set to a party name,
  // the modal opens for that specific party. Credflow-style simple
  // form: see the verdict, see contacts, flip the toggle, done.
  // Complements the catch-up sweep (used for first-time bulk enroll)
  // by giving operators a fast per-party flow for everything after.
  const [autoReminderTarget, setAutoReminderTarget] = useState<string | null>(null);

  // Per-party Follow-up edit modal target. Same pattern as autoReminderTarget
  // — null = closed, set = open for that party. Overrides land in
  // localStorage via usePartyFollowUpMap and overlay the static RECEIVABLES
  // mock data so user edits survive a refresh.
  const [followUpTarget, setFollowUpTarget] = useState<string | null>(null);
  const [followUpMap, setFollowUp] = usePartyFollowUpMap();
  // Day-before follow-up email nudge to the operator. Reuses the auto-reminder
  // "Send now" client path (send-batch → MSG91); fires while the app is open
  // when any party's follow-up date is tomorrow. No backend/DB changes — see
  // followup-reminder-dispatch.ts. Inert in mock mode (liveCid 0).
  const liveCompanyName = useLiveCompanyName();
  const { user } = useAuth();
  useFollowUpDueDispatch({
    companyId: liveCid,
    companyName: liveCompanyName,
    userEmail: user?.email,
    receivables: RECEIVABLES,
    followUpMap,
  });
  // Weekly "turn on Auto-Reminders" nudge to operators who HAVEN'T enabled the
  // feature. Same client-triggered send path (send-batch → MSG91); fires at
  // most once per 7 days while the app is open when auto-reminders are off and
  // there are overdue receivables. CTA deep-links back to this screen. See
  // auto-reminder-nudge-dispatch.ts. Inert in mock mode (liveCid 0).
  useAutoReminderNudgeDispatch({
    companyId: liveCid,
    companyName: liveCompanyName,
    userEmail: user?.email,
    autoReminderEnabled: remindersOn,
    receivables: RECEIVABLES,
  });
  // Manual per-party priority override (dropdown in the receivables Priority
  // column); falls back to the aging-derived priorityFromDays when unset.
  const [priorityMap, setPriority] = usePartyPriorityMap();

  // Bulk ledger picker — Biz Analyst-style flat-list multi-select.
  // Opens from the AutoReminderHero "Pick parties" sub-action when
  // reminders are ON, so the operator can adjust enrollment quickly.
  const [ledgerPickerOpen, setLedgerPickerOpen] = useState(false);

  const goToReminderSettings = () => {
    window.dispatchEvent(new CustomEvent("riko:navigate", { detail: "settings" }));
    // SettingsScreen mounts on the next tick, so defer the sub-tab
    // dispatch so the listener is registered before the event fires.
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent("riko:settings-tab", { detail: "reminders" }));
    }, 60);
  };

  /** Hero click handler — branches by state.
   *  OFF → open the catch-up modal so user reviews the buckets first.
   *  ON  → jump to Settings → Reminders to manage rules / templates. */
  const handleHeroClick = () => {
    if (remindersOn) {
      goToReminderSettings();
    } else {
      setCatchUpOpen(true);
    }
  };

  /** Called when the catch-up modal commits. Currently just flips the
   *  master toggle ON — per-party enrollment state would be persisted
   *  in a v2 (the prototype recomputes buckets each visit, which is
   *  deterministic given static data + rules). */
  const handleCatchUpCommit = (enrolledPartyNames: string[]) => {
    setRemindersOn(true);
    // Demo: log enrollment for visibility. Production would persist.
    if (enrolledPartyNames.length > 0) {
      console.info(
        `[auto-reminder] enrolled ${enrolledPartyNames.length} parties:`,
        enrolledPartyNames,
      );
    }
  };
  // Toast shown after clicking WA/Email/SMS in the bulk bar — pure demo.
  const [bulkToast, setBulkToast] = useState<string | null>(null);

  // Party name search — filters the receivables/payables tables by party name.
  const [partyQuery, setPartyQuery] = useState("");
  const nameMatches = (name: string) =>
    name.toLowerCase().includes(partyQuery.trim().toLowerCase());

  // Filtered receivables based on the active reminder chip + party search
  const filteredReceivables = useMemo(() => {
    return RECEIVABLES.filter((r) => {
      if (!nameMatches(r.name)) return false;
      if (reminderFilter === "all") return true;
      const contact = getPartyContact(r.name);
      const history = getPartyReminderHistory(r.name, 1);
      const last = history[0];
      if (reminderFilter === "never-reminded") return !last;
      if (reminderFilter === "overdue-30") return r.days > 30;
      if (reminderFilter === "no-contact") return contact.source === "none";
      if (reminderFilter === "reminded-this-week") {
        if (!last) return false;
        const ageMs = DEMO_TODAY_MS - new Date(last.sentAt).getTime();
        return ageMs < ONE_WEEK_MS;
      }
      return true;
    });
    // RECEIVABLES is in the deps: rows swap from mock → live when the
    // RDS fetch lands, and the table must recompute or it stays frozen
    // on the mount-time (mock) snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reminderFilter, RECEIVABLES, partyQuery]);

  // Pagination — 15 rows per page. Reset to page 1 whenever the filter or
  // search narrows the set so we never strand the user on an empty page.
  const RECEIVABLES_PER_PAGE = 15;
  const [recvPage, setRecvPage] = useState(1);
  useEffect(() => {
    setRecvPage(1);
  }, [reminderFilter, partyQuery]);
  const recvPageCount = Math.max(1, Math.ceil(filteredReceivables.length / RECEIVABLES_PER_PAGE));
  const recvPageSafe = Math.min(recvPage, recvPageCount);
  const pagedReceivables = filteredReceivables.slice(
    (recvPageSafe - 1) * RECEIVABLES_PER_PAGE,
    recvPageSafe * RECEIVABLES_PER_PAGE,
  );

  // Payables filtered by the party search (payables have no reminder chips).
  const filteredPayables = useMemo(
    () => PAYABLES.filter((p) => nameMatches(p.name)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [PAYABLES, partyQuery],
  );

  // Payables pagination — 15 rows per page, same as receivables.
  const PAYABLES_PER_PAGE = 15;
  const [payPage, setPayPage] = useState(1);
  useEffect(() => {
    setPayPage(1);
  }, [partyQuery]);
  const payPageCount = Math.max(1, Math.ceil(filteredPayables.length / PAYABLES_PER_PAGE));
  const payPageSafe = Math.min(payPage, payPageCount);
  const pagedPayables = filteredPayables.slice(
    (payPageSafe - 1) * PAYABLES_PER_PAGE,
    payPageSafe * PAYABLES_PER_PAGE,
  );

  /** Count helpers for the filter chip counter pills. */
  const chipCount = (f: ReminderListFilter): number => {
    return RECEIVABLES.filter((r) => {
      if (f === "all") return true;
      const contact = getPartyContact(r.name);
      const history = getPartyReminderHistory(r.name, 1);
      const last = history[0];
      if (f === "never-reminded") return !last;
      if (f === "overdue-30") return r.days > 30;
      if (f === "no-contact") return contact.source === "none";
      if (f === "reminded-this-week") {
        if (!last) return false;
        const ageMs = DEMO_TODAY_MS - new Date(last.sentAt).getTime();
        return ageMs < ONE_WEEK_MS;
      }
      return true;
    }).length;
  };

  // For the bulk bar: counts of contact coverage in the current selection.
  const selectedContactStats = useMemo(() => {
    let withPhone = 0;
    let withEmail = 0;
    let noContact = 0;
    selected.forEach((i) => {
      const r = RECEIVABLES[i];
      const c = getPartyContact(r.name);
      if (c.phone) withPhone++;
      if (c.email) withEmail++;
      if (c.source === "none") noContact++;
    });
    return { withPhone, withEmail, noContact };
  }, [selected, RECEIVABLES]);

  // Toast auto-hide
  const showBulkToast = (msg: string) => {
    setBulkToast(msg);
    window.setTimeout(() => setBulkToast(null), 2400);
  };

  // Payables-side selection state (separate from receivables)
  const [payableSelected, setPayableSelected] = useState<Set<number>>(new Set());
  const [payableHoveredRow, setPayableHoveredRow] = useState<number | null>(null);

  const toggleSelect = (i: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  };
  const toggleAll = () => {
    if (selected.size === RECEIVABLES.length) setSelected(new Set());
    else setSelected(new Set(RECEIVABLES.map((_, i) => i)));
  };

  const togglePayableSelect = (i: number) => {
    setPayableSelected((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  };
  const togglePayableAll = () => {
    if (payableSelected.size === PAYABLES.length) setPayableSelected(new Set());
    else setPayableSelected(new Set(PAYABLES.map((_, i) => i)));
  };

  return (
    <div
      className="app-min-h-screen pb-24"
      style={{ background: "var(--bg-primary)" }}
    >
      <div className="max-w-6xl px-4 py-6 flex flex-col gap-5">
        {/* -------------------------------------------------------- */}
        {/*  1. Tab Bar                                              */}
        {/* -------------------------------------------------------- */}
        <div
          className="flex rounded-lg overflow-hidden"
          style={{
            background: "var(--bg-secondary)",
            border: "1px solid var(--border)",
          }}
        >
          {(["receivables", "payables"] as const).map((tab) => {
            const active = activeTab === tab;
            return (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className="flex-1 py-2.5 text-sm font-semibold capitalize transition-colors duration-200 relative"
                style={{
                  color: active ? "var(--green)" : "var(--text-4)",
                  background: active ? "var(--bg-surface)" : "transparent",
                }}
              >
                {tab}
                {active && (
                  <motion.div
                    layoutId="tab-underline"
                    className="absolute bottom-0 left-0 right-0 h-0.5"
                    style={{ background: "var(--green)" }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {activeTab === "receivables" ? (
          <>
            {/* ========================================================== */}
            {/*  RECEIVABLES TAB                                           */}
            {/* ========================================================== */}

            {/* Summary Row */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.3 }}
              transition={{ duration: 0.4 }}
              className="rounded-md p-4"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border)",
              }}
            >
              <div className="flex items-center justify-between mb-3">
                <div>
                  <p
                    className="text-[12px] uppercase tracking-wider font-medium mb-1"
                    style={{ color: "var(--text-4)" }}
                  >
                    Total Outstanding
                  </p>
                  <p
                    className="text-2xl font-bold"
                    style={{
                      color: "var(--text-1)",
                      fontFamily: "'Space Grotesk', sans-serif",
                    }}
                  >
                    {arApLive && arApLoading ? (
                      <span
                        className="inline-block h-7 w-28 rounded-md animate-pulse align-middle"
                        style={{ background: "var(--bg-secondary)" }}
                      />
                    ) : (
                      fmt(totalOutstanding)
                    )}
                  </p>
                </div>

                <span
                  className="text-xs font-semibold px-2.5 py-1 rounded-md"
                  style={{
                    color: "var(--yellow)",
                    background:
                      "color-mix(in srgb, var(--yellow) 12%, transparent)",
                    border:
                      "1px solid color-mix(in srgb, var(--yellow) 20%, transparent)",
                  }}
                >
                  DSO {arApLive ? (liveDso !== null ? `${liveDso}d` : "NA") : `${K.dso.toFixed(0)}d`}
                </span>
              </div>

              <div className="flex gap-0.5 h-3 rounded-full overflow-hidden">
                {aging.map((a) => (
                  <div
                    key={a.label}
                    className="h-full transition-all duration-500"
                    style={{
                      width: `${a.pct}%`,
                      background: `color-mix(in srgb, ${a.color} 50%, transparent)`,
                    }}
                  />
                ))}
              </div>

              <div className="flex gap-3 mt-2">
                {aging.map((a) => (
                  <span
                    key={a.label}
                    className="flex items-center gap-1 text-[12px]"
                    style={{ color: "var(--text-4)" }}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                      style={{ background: a.color }}
                    />
                    {a.label} ({a.pct}%)
                  </span>
                ))}
              </div>
            </motion.div>

            {/* Desktop: Aging Analysis Cards */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.3 }}
              transition={{ duration: 0.4, delay: 0.1 }}
              className="hidden md:block rounded-md p-4"
              style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
            >
              <p className="text-xs font-semibold mb-3" style={{ color: "var(--text-2)" }}>
                Aging Analysis
              </p>
              {agingDetailed.length === 0 ? (
                /* Mirrors the payables card: without Tally's bill-wise trail every
                   receivable is days=0, so an ageing split would be guesswork. Say
                   so instead of rendering an empty grid (or "0-30d 100%"). */
                <div
                  className="rounded-lg p-3 text-[12px] leading-relaxed"
                  style={{
                    background: "color-mix(in srgb, var(--blue) 6%, var(--bg-secondary))",
                    border: "1px solid color-mix(in srgb, var(--blue) 22%, transparent)",
                    color: "var(--text-3)",
                  }}
                >
                  <span className="font-semibold" style={{ color: "var(--text-2)" }}>
                    Bill-level aging unavailable.
                  </span>{" "}
                  Tally&apos;s bill-wise receivable breakup isn&apos;t in this extract, so
                  Riko can&apos;t age these receivables — the totals are real ledger
                  balances, but the 0-30 / 30-90 / 90+ split would be guesswork.
                </div>
              ) : (
              <div className="grid grid-cols-4 gap-3">
                {agingDetailed.map((a) => (
                  <div
                    key={a.label}
                    className="rounded-md p-3"
                    style={{
                      background: "var(--bg-secondary)",
                      border: "1px solid var(--border)",
                    }}
                  >
                    <div className="flex items-center gap-1.5 mb-1">
                      <span
                        aria-hidden
                        className="inline-block flex-shrink-0"
                        style={{ width: 5, height: 5, borderRadius: 999, background: a.color }}
                      />
                      <p className="text-[12px] uppercase tracking-wider font-medium" style={{ color: "var(--text-4)" }}>
                        {a.label}
                      </p>
                    </div>
                    <p
                      className="text-lg font-semibold tabular-nums"
                      style={{
                        color: "var(--text-1)",
                        fontFamily: "'Space Grotesk', sans-serif",
                        letterSpacing: "-0.02em",
                      }}
                    >
                      {"\u20B9"}{a.amount}
                    </p>
                    <p className="text-[12px] font-medium mt-0.5 tabular-nums" style={{ color: "var(--text-3)" }}>
                      {a.pct}% of total
                    </p>
                  </div>
                ))}
              </div>
              )}
            </motion.div>

            {/* Auto-reminder hero — own row, accent border, real CTA.
                Replaces the previous chip-shaped pill that conflated
                "filter the table" with "toggle the whole feature on".
                OFF state shows the bucket breakdown (X ready, Y review,
                Z locked) — the headline differentiator vs competitors. */}
            {/* AR / AP agent strip — unified with Inventory's
                AgentInResidence pattern. AutoReminderBody slots into
                the strip's bodySlot region so the reminder ON/OFF +
                bucket-count + cadence grammar lives inside the agent
                shell, not as a competing surface. */}
            <AgentInResidence
              config={{
                header: {
                  icon: ArrowLeftRight,
                  title: "AR / AP agent",
                  subtitle: arApLive
                    ? arApLoading
                      ? "Reading your ledger live — tallying receivables & payables…"
                      : `Watching ${RECEIVABLES.length} debtors (${formatINR(totalOutstanding)} receivable) + ${PAYABLES.length} creditors (${formatINR(totalPayable)} payable) — live from the ledger.`
                    : "Watches every party · ranks the next calls by recoverable cash · drafts the reminders so you don't.",
                },
                bodySlot: (
                  <AutoReminderBody
                    remindersOn={remindersOn}
                    onManage={handleHeroClick}
                    onPickParties={() => setLedgerPickerOpen(true)}
                  />
                ),
                // Live mode replaces these hand-authored samples with
                // proposals derived from the real rows (liveProposals).
                proposalIds: [
                  "p-tri-001",  // Call Nykaa AR team
                  "p-chat-001", // Follow up on Nykaa's payment promise
                  "p-out-001",  // NEW — Pune-Premium tipped 91+
                  "p-out-002",  // NEW — Smytten promise broken
                  "p-out-003",  // NEW — Pinehill payable batch ready
                ],
                liveProposals: arApLive ? liveProposals : undefined,
                maxProposals: 3,
                procedureSlugs: [
                  "monthly-receivables-dunning",
                  "monthly-payables",
                  "top-customer-health-scan",
                ],
              }}
            />

            {/* Party search — on its own row above the filters. */}
            <PartySearchBar
              value={partyQuery}
              onChange={setPartyQuery}
              placeholder="Search customer by name…"
            />

            {/* Filter chips (left) + View toggle (right) on one aligned row. */}
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                {REMINDER_LIST_FILTERS.map((f) => {
                const active = reminderFilter === f.id;
                const count = chipCount(f.id);
                return (
                  <button
                    key={f.id}
                    onClick={() => setReminderFilter(f.id)}
                    className="flex items-center gap-1.5 text-[12px] font-semibold px-2.5 py-1.5 rounded-full cursor-pointer transition-colors"
                    style={{
                      background: active
                        ? "var(--bg-hover)"
                        : "var(--bg-surface)",
                      color: active ? "var(--text-1)" : "var(--text-3)",
                      border: `1px solid ${active ? "var(--text-3)" : "var(--border)"}`,
                    }}
                  >
                    {f.label}
                    <span
                      className="text-[12px] tabular-nums"
                      style={{
                        color: active ? "var(--text-3)" : "var(--text-4)",
                        minWidth: 18,
                        textAlign: "center",
                      }}
                    >
                      {count}
                    </span>
                  </button>
                );
                })}
              </div>

              {/* View toggle — Detailed vs Ageing pivot, in line with the
                  filter chips. Same data, different columns. */}
              <div className="hidden sm:flex items-center gap-1">
                <span className="text-[12px] mr-1.5" style={{ color: "var(--text-4)" }}>View:</span>
                {([
                  { id: "detailed" as const, label: "Detailed Summary" },
                  { id: "ageing"   as const, label: "Ageing Summary" },
                ]).map((v) => (
                  <button
                    key={v.id}
                    onClick={() => setViewMode(v.id)}
                    className="text-[12px] px-2.5 py-1 rounded transition-colors"
                    style={{
                      background: viewMode === v.id ? "var(--bg-hover)" : "transparent",
                      color: viewMode === v.id ? "var(--text-1)" : "var(--text-4)",
                      border: `1px solid ${viewMode === v.id ? "var(--text-3)" : "var(--border)"}`,
                    }}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Data Table (desktop) / Card List (mobile) */}
            <div
              className="rounded-md overflow-hidden relative"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border)",
              }}
            >
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr
                      className="sticky top-0 z-10"
                      style={{
                        background: "var(--bg-secondary)",
                        color: "var(--text-4)",
                        borderBottom: "1px solid var(--border)",
                      }}
                    >
                      <th className="py-2.5 px-3 text-left w-8">
                        <div
                          onClick={toggleAll}
                          className="w-3.5 h-3.5 rounded border cursor-pointer flex items-center justify-center"
                          style={{
                            borderColor: selected.size > 0 ? "var(--green)" : "var(--border)",
                            background: selected.size === RECEIVABLES.length ? "var(--green)" : "transparent",
                          }}
                        >
                          {selected.size === RECEIVABLES.length && <span className="text-[12px] text-white">✓</span>}
                        </div>
                      </th>
                      <th className="py-2.5 px-3 text-left font-medium sticky left-0" style={{ background: "var(--bg-secondary)" }}>Party</th>
                      {viewMode === "detailed" ? (
                        <>
                          <th className="py-2.5 px-3 text-right font-medium">Total Due</th>
                          <th className="py-2.5 px-3 text-right font-medium">Last Payment</th>
                          <th className="py-2.5 px-3 text-right font-medium">Avg Collection</th>
                          <th className="py-2.5 px-3 text-right font-medium">Oldest Due</th>
                          <th className="py-2.5 px-3 text-left font-medium">Next Follow-Up</th>
                          <th className="py-2.5 px-3 text-left font-medium">Remark</th>
                        </>
                      ) : (
                        <>
                          {AGING_BUCKETS.map((label) => (
                            <th key={label} className="py-2.5 px-3 text-right font-medium">{label}d</th>
                          ))}
                          <th className="py-2.5 px-3 text-right font-medium">Total</th>
                        </>
                      )}
                      <th className="py-2.5 px-3 text-center font-medium w-[92px]">Priority</th>
                      <th className="py-2.5 px-3 text-center font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedReceivables.map((r, rowIdx) => {
                      // We still need the original index into RECEIVABLES so
                      // selection (which uses original indices) works after
                      // the filter chip narrows the view.
                      const i = RECEIVABLES.indexOf(r);
                      void rowIdx;
                      const isSelected = selected.has(i);
                      const isHovered = hoveredRow === i;
                      // Effective follow-up state = static RECEIVABLES default,
                      // overlaid by any localStorage override the operator saved
                      // via the FollowUpModal. resolveFollowUp() handles the
                      // "empty string = explicitly cleared" semantic.
                      const fu = resolveFollowUp(
                        { nextFollowUpDate: r.nextFollowUpDate, remark: r.remark },
                        followUpMap[r.name],
                      );
                      // Is auto-reminder actively ON for this party? → green pill.
                      const autoOn = isAutoReminderOn(r);
                      return (
                      <motion.tr
                        key={r.name}
                        custom={i}
                        variants={rowVariants}
                        initial="hidden"
                        whileInView="visible"
                        viewport={{ once: true, amount: 0.1 }}
                        className="transition-colors duration-150 cursor-pointer"
                        style={{
                          background: isSelected
                            ? "color-mix(in srgb, var(--green) 8%, transparent)"
                            : isHovered
                            ? "color-mix(in srgb, var(--text-1) 4%, transparent)"
                            : "transparent",
                          borderBottom: "1px solid var(--border)",
                        }}
                        onMouseEnter={() => setHoveredRow(i)}
                        onMouseLeave={() => setHoveredRow(null)}
                        onClick={() => toggleSelect(i)}
                      >
                        <td className={`${DENSITY_PY[density]} px-3`}>
                          <div
                            className="w-3.5 h-3.5 rounded border flex items-center justify-center transition-opacity"
                            style={{
                              borderColor: isSelected ? "var(--green)" : "var(--border)",
                              background: isSelected ? "var(--green)" : "transparent",
                              opacity: isHovered || isSelected ? 1 : 0,
                            }}
                          >
                            {isSelected && <span className="text-[12px] text-white">✓</span>}
                          </div>
                        </td>

                        <td
                          className={`${DENSITY_PY[density]} px-3 font-medium max-w-[260px] sticky left-0`}
                          style={{ color: "var(--text-2)", background: "inherit" }}
                        >
                          <button
                            type="button"
                            data-testid="party-row-name"
                            onClick={(e) => {
                              e.stopPropagation();
                              openParty(r.name);
                            }}
                            className="text-left transition-colors cursor-pointer hover:underline whitespace-normal break-words"
                            style={{
                              color: "var(--text-2)",
                              textUnderlineOffset: 2,
                              textDecorationColor: "color-mix(in srgb, var(--green) 50%, transparent)",
                            }}
                            onMouseEnter={(e) => {
                              (e.currentTarget as HTMLElement).style.color = "var(--green)";
                            }}
                            onMouseLeave={(e) => {
                              (e.currentTarget as HTMLElement).style.color = "var(--text-2)";
                            }}
                          >
                            {r.name}
                          </button>
                          {/* On-account: unallocated receipts not matched to any
                              bill (bill-wise outstanding − ledger closing). Live
                              from get_billwise_receivables_summary.on_account. */}
                          {r.onAccount && r.onAccount > 0 ? (
                            <div
                              className="text-[10px] leading-tight mt-0.5 font-medium"
                              style={{ color: "var(--purple, #8b5cf6)" }}
                              title="On account — receipts/credits sitting unallocated against bills (Tally)"
                            >
                              On acct: {fmt(r.onAccount)}
                            </div>
                          ) : null}
                        </td>

                        {viewMode === "detailed" ? (
                          <>
                            {/* Total Due */}
                            <td
                              className={`${DENSITY_PY[density]} px-3 text-right font-bold tabular-nums`}
                              style={{
                                color: "var(--text-1)",
                                fontFamily: "'Space Grotesk', sans-serif",
                              }}
                            >
                              {fmt(r.amount)}
                            </td>

                            {/* Last Payment — null when no payment history. */}
                            <td
                              className={`${DENSITY_PY[density]} px-3 text-right text-[12px] tabular-nums`}
                              style={{
                                color: r.lastPaymentDate
                                  ? "var(--text-2)"
                                  : "var(--text-4)",
                              }}
                            >
                              {r.lastPaymentDate ? formatDate(r.lastPaymentDate) : "—"}
                            </td>

                            {/* Avg Collection (days). Null = no payment history. */}
                            <td
                              className={`${DENSITY_PY[density]} px-3 text-right text-[12px] tabular-nums`}
                              style={{
                                color: r.avgPayDays != null
                                  ? "var(--text-2)"
                                  : "var(--text-4)",
                              }}
                            >
                              {r.avgPayDays != null ? `${Math.round(r.avgPayDays)}d` : "—"}
                            </td>

                            {/* Oldest Due (renamed from "Days"). Aging color. */}
                            <td className={`${DENSITY_PY[density]} px-3 text-right`}>
                              {(() => {
                                /* Ageing comes from get_billwise_*_summary. When that
                                   returns no row for a party, `days` falls back to 0 —
                                   and a green "0d" then asserts "nothing is overdue"
                                   when the truth is "ageing unknown" (the ledger has no
                                   Tally bill references to age). Show an em dash, like
                                   Last Payment / Avg Collection already do for missing
                                   data. A party WITH bills whose oldest is genuinely not
                                   yet due still has bills > 0, so it correctly shows 0d. */
                                if (!r.bills) {
                                  return (
                                    <span
                                      className="text-[12px]"
                                      style={{ color: "var(--text-4)" }}
                                      title="No bill-wise ageing for this party — this ledger has no Tally bill references, so days overdue can't be computed."
                                    >
                                      —
                                    </span>
                                  );
                                }
                                const ag = agingColor5(r.days);
                                return (
                                  <span
                                    className="inline-flex items-center gap-1.5 text-[12px] font-semibold tabular-nums"
                                    style={{ color: ag.fg }}
                                    title={ag.label}
                                  >
                                    <span
                                      aria-hidden
                                      className="inline-block flex-shrink-0"
                                      style={{ width: 5, height: 5, borderRadius: 999, background: ag.fg }}
                                    />
                                    {r.days.toLocaleString()}d
                                  </span>
                                );
                              })()}
                            </td>

                            {/* Next Follow-Up — manually scheduled. Click to
                                edit the date (or "+ Add" placeholder when
                                unset). FollowUpModal handles both fields
                                together so the operator can capture context
                                in one flow. */}
                            <td
                              className={`${DENSITY_PY[density]} px-3 text-left text-[12px] tabular-nums`}
                            >
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setFollowUpTarget(r.name);
                                }}
                                className="hover:underline cursor-pointer tabular-nums text-left"
                                style={{
                                  color: fu.nextFollowUpDate ? "var(--text-2)" : "var(--text-4)",
                                }}
                                title={fu.nextFollowUpDate ? "Edit follow-up" : "Schedule a follow-up date"}
                              >
                                {fu.nextFollowUpDate ? formatDate(fu.nextFollowUpDate) : "+ Add"}
                              </button>
                            </td>

                            {/* Remark — free-text note, truncated. Click to
                                edit (opens the same FollowUpModal — single
                                editor for both fields keeps the surface small). */}
                            <td
                              className={`${DENSITY_PY[density]} px-3 text-left text-[12px]`}
                              style={{ color: "var(--text-3)", maxWidth: 160 }}
                            >
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setFollowUpTarget(r.name);
                                }}
                                className="hover:underline cursor-pointer text-left block w-full"
                                style={{
                                  color: fu.remark ? "var(--text-3)" : "var(--text-4)",
                                }}
                                title={fu.remark ?? "Add a remark"}
                              >
                                {fu.remark ? (
                                  <span className="truncate block">{fu.remark}</span>
                                ) : (
                                  "+ Add"
                                )}
                              </button>
                            </td>
                          </>
                        ) : (
                          <>
                            {/* Ageing pivot: party's full amount lands
                                in the bucket their oldest-unpaid-days
                                falls into. Other buckets show "—". */}
                            {AGING_BUCKETS.map((label, bucketIdx) => {
                              const partyBucket = agingBucketIndex(r.days);
                              const inThisBucket = bucketIdx === partyBucket;
                              return (
                                <td
                                  key={label}
                                  className={`${DENSITY_PY[density]} px-3 text-right tabular-nums`}
                                  style={{
                                    color: inThisBucket
                                      ? AGING_BUCKET_COLORS[bucketIdx]
                                      : "var(--text-4)",
                                    fontWeight: inThisBucket ? 700 : 400,
                                    fontFamily: inThisBucket
                                      ? "'Space Grotesk', sans-serif"
                                      : undefined,
                                  }}
                                >
                                  {inThisBucket ? fmt(r.amount) : "—"}
                                </td>
                              );
                            })}
                            <td
                              className={`${DENSITY_PY[density]} px-3 text-right font-bold tabular-nums`}
                              style={{
                                color: "var(--text-1)",
                                fontFamily: "'Space Grotesk', sans-serif",
                              }}
                            >
                              {fmt(r.amount)}
                            </td>
                          </>
                        )}

                        <td className={`${DENSITY_PY[density]} px-3 text-center`}>
                          <PriorityDropdown
                            value={priorityMap[r.name] ?? priorityFromDays(r.days)}
                            onChange={(p) => setPriority(r.name, p)}
                          />
                        </td>

                        <td className={`${DENSITY_PY[density]} px-3 text-center`}>
                          <div className="inline-flex items-center gap-1.5">
                            {/* Auto-reminder config — Credflow-style
                                per-party simple flow. Always available,
                                even if no contact (modal explains why
                                it's locked). */}
                            <button
                              className="inline-flex items-center gap-1.5 text-[12px] font-medium px-2 py-1 rounded-md transition-all cursor-pointer whitespace-nowrap"
                              style={
                                autoOn
                                  ? {
                                      color: "var(--green)",
                                      background: "color-mix(in srgb, var(--green) 10%, transparent)",
                                      border: "1px solid color-mix(in srgb, var(--green) 35%, transparent)",
                                      opacity: 1,
                                    }
                                  : {
                                      color: "var(--text-3)",
                                      background: "transparent",
                                      border: "1px solid var(--border)",
                                      opacity: isHovered || isSelected ? 1 : 0.5,
                                    }
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                if (blockIfLocked()) return;
                                setAutoReminderTarget(r.name);
                              }}
                              title={autoOn ? "Auto-reminders are ON for this party — click to adjust" : "Configure auto-reminders for this party"}
                            >
                              {autoOn ? <CheckCircle2 size={12} /> : <BellRing size={11} />}
                              Auto reminder
                            </button>
                            {/* Manual one-off Remind — opens WAMe modal. */}
                            <button
                              className="inline-flex items-center gap-1 text-[12px] font-medium px-2 py-1 rounded-md transition-all cursor-pointer"
                              style={{
                                color: "var(--text-2)",
                                background: "transparent",
                                border: "1px solid var(--border)",
                                opacity: isHovered || isSelected ? 1 : 0.6,
                              }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.background = "var(--bg-hover)";
                                e.currentTarget.style.color = "var(--text-1)";
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.background = "transparent";
                                e.currentTarget.style.color = "var(--text-2)";
                              }}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (blockIfLocked()) return;
                                setWhatsappTarget({ name: r.name, amount: fmt(r.amount), days: r.days, phone: getPartyContact(r.name).phone });
                              }}
                            >
                              <MessageSquareIcon size={11} />
                              Remind
                            </button>
                            {/* Run dropdown — Addendum D / Phase 4.
                                Per-row "what can Riko do for this party"
                                menu. Opens a list of light + heavy
                                procedures with party context preloaded. */}
                            <RunDropdown partyName={r.name} />
                          </div>
                        </td>
                      </motion.tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Floating bulk action bar — matches production UX
                  (WhatsApp/Email/SMS + contact summary + no-contact warning) */}
              <AnimatePresence>
                {selected.size > 0 && (
                  <motion.div
                    initial={{ y: 30, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: 30, opacity: 0 }}
                    transition={{ duration: 0.2 }}
                    className="hidden sm:flex sticky bottom-0 items-center justify-between px-4 py-3 rounded-b-xl z-20 gap-4"
                    style={{
                      background: "var(--bg-primary)",
                      borderTop: "1px solid var(--green)",
                      boxShadow: "0 -6px 18px rgba(0,0,0,0.28)",
                    }}
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold" style={{ color: "var(--text-1)" }}>
                        {selected.size} sel.
                      </span>
                      {selectedContactStats.noContact > 0 && (
                        <span
                          className="flex items-center gap-1 text-[12px] font-semibold px-2 py-0.5 rounded-md"
                          style={{
                            background: "color-mix(in srgb, var(--yellow) 15%, transparent)",
                            color: "var(--yellow)",
                            border: "1px solid color-mix(in srgb, var(--yellow) 30%, transparent)",
                          }}
                          title={`${selectedContactStats.noContact} parties have no contact info — will be skipped`}
                        >
                          <AlertTriangle size={10} />
                          {selectedContactStats.noContact} no contact
                        </span>
                      )}
                      <span
                        className="flex items-center gap-1 text-[12px] font-semibold px-2 py-0.5 rounded-md"
                        style={{
                          background: "color-mix(in srgb, var(--green) 12%, transparent)",
                          color: "var(--green)",
                        }}
                      >
                        <Phone size={10} />
                        {selectedContactStats.withPhone} with phone
                      </span>
                      <span
                        className="flex items-center gap-1 text-[12px] font-semibold px-2 py-0.5 rounded-md"
                        style={{
                          background: "color-mix(in srgb, var(--blue) 12%, transparent)",
                          color: "var(--blue)",
                        }}
                      >
                        <Mail size={10} />
                        {selectedContactStats.withEmail} with email
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() =>
                          showBulkToast(
                            `Opening WhatsApp for ${selectedContactStats.withPhone} parties…`
                          )
                        }
                        disabled={selectedContactStats.withPhone === 0}
                        className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-2 rounded-lg cursor-pointer disabled:opacity-40"
                        style={{
                          background: "var(--green)",
                          color: "#fff",
                        }}
                      >
                        <MessageCircle size={13} /> WhatsApp
                      </button>
                      <button
                        onClick={() =>
                          showBulkToast(
                            `Drafting emails for ${selectedContactStats.withEmail} parties…`
                          )
                        }
                        disabled={selectedContactStats.withEmail === 0}
                        className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-2 rounded-lg cursor-pointer disabled:opacity-40"
                        style={{
                          background: "var(--blue)",
                          color: "#fff",
                        }}
                      >
                        <Mail size={13} /> Email
                      </button>
                      <button
                        onClick={() =>
                          showBulkToast(
                            `Queuing SMS for ${selectedContactStats.withPhone} parties…`
                          )
                        }
                        disabled={selectedContactStats.withPhone === 0}
                        className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-2 rounded-lg cursor-pointer disabled:opacity-40"
                        style={{
                          background: "var(--text-2)",
                          color: "var(--bg-primary)",
                        }}
                      >
                        <MessageSquareIcon size={13} /> SMS
                      </button>
                      <button
                        onClick={() => setSelected(new Set())}
                        className="text-[12px] px-2 py-1.5 rounded-md cursor-pointer"
                        style={{ color: "var(--text-4)" }}
                        aria-label="Clear selection"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Toast feedback */}
              <AnimatePresence>
                {bulkToast && (
                  <motion.div
                    initial={{ y: 20, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: 20, opacity: 0 }}
                    className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-md text-[12px] font-semibold"
                    style={{
                      background: "var(--text-1)",
                      color: "var(--bg-primary)",
                      boxShadow: "0 8px 24px rgba(0,0,0,0.3)",
                    }}
                  >
                    {bulkToast}
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Mobile card layout */}
              <div className="sm:hidden flex flex-col">
                {pagedReceivables.map((r, rowIdx) => {
                  const ag = agingColor5(r.days);
                  const contact = getPartyContact(r.name);
                  // Same merge as desktop — overlay any localStorage edits
                  // on top of the static RECEIVABLES defaults.
                  const fu = resolveFollowUp(
                    { nextFollowUpDate: r.nextFollowUpDate, remark: r.remark },
                    followUpMap[r.name],
                  );
                  const autoOn = isAutoReminderOn(r);
                  return (
                    <motion.div
                      key={r.name}
                      custom={rowIdx}
                      variants={rowVariants}
                      initial="hidden"
                      whileInView="visible"
                      viewport={{ once: true, amount: 0.1 }}
                      className="p-3"
                      style={{
                        background:
                          rowIdx % 2 === 0
                            ? "var(--bg-surface)"
                            : "var(--bg-secondary)",
                        borderBottom: "1px solid var(--border)",
                      }}
                    >
                      {/* Row 1: Party name + Priority pill (Credflow-mobile pattern) */}
                      <div className="flex items-center justify-between mb-2 gap-2">
                        <button
                          type="button"
                          data-testid="party-row-name"
                          onClick={() => openParty(r.name)}
                          className="text-[13px] font-semibold truncate flex-1 text-left cursor-pointer transition-colors"
                          style={{ color: "var(--text-1)" }}
                        >
                          {r.name}
                        </button>
                        <PriorityDropdown
                          value={priorityMap[r.name] ?? priorityFromDays(r.days)}
                          onChange={(p) => setPriority(r.name, p)}
                        />
                      </div>

                      {/* Row 2: Total Due (prominent) + no-contact warning */}
                      <div className="flex items-baseline justify-between mb-2.5">
                        <div className="flex items-baseline gap-1.5">
                          <span
                            className="text-[12px] uppercase tracking-wider"
                            style={{ color: "var(--text-4)" }}
                          >
                            Due
                          </span>
                          <span
                            className="text-base font-bold tabular-nums"
                            style={{
                              color: "var(--text-1)",
                              fontFamily: "'Space Grotesk', sans-serif",
                            }}
                          >
                            {fmt(r.amount)}
                          </span>
                        </div>
                        {contact.source === "none" && (
                          <span
                            className="text-[12px] font-semibold px-1.5 py-0.5 rounded flex-shrink-0"
                            style={{
                              background: "color-mix(in srgb, var(--yellow) 18%, transparent)",
                              color: "var(--yellow)",
                            }}
                            title="No contact on file"
                          >
                            no contact
                          </span>
                        )}
                      </div>

                      {/* Row 3: 4-column metadata grid — Credflow's mobile pattern */}
                      <div
                        className="grid grid-cols-4 gap-1.5 mb-2.5 pb-2.5"
                        style={{ borderBottom: "1px solid var(--border)" }}
                      >
                        {/* "—" when there's no bill-wise ageing — see the desktop
                            Oldest Due cell for why 0d would be a false claim. */}
                        <MobileMetric
                          label="Oldest Due"
                          value={r.bills ? `${r.days}d` : "—"}
                          valueColor={r.bills ? ag.fg : "var(--text-4)"}
                        />
                        <MobileMetric
                          label="Avg Coll."
                          value={r.avgPayDays != null ? `${Math.round(r.avgPayDays)}d` : "—"}
                          muted={r.avgPayDays == null}
                        />
                        <MobileMetric
                          label="Credit Pd."
                          value={r.paymentTermsDays != null ? `${r.paymentTermsDays}d` : "—"}
                          muted={r.paymentTermsDays == null}
                        />
                        <MobileMetric
                          label="Last Pmt"
                          value={r.lastPaymentDate ? formatDate(r.lastPaymentDate, { includeYear: false }) : "—"}
                          muted={!r.lastPaymentDate}
                        />
                      </div>

                      {/* Row 4: Follow-up / promise / remark badges.
                          Always renders so the operator has a tappable
                          entry point even when nothing's set yet.
                          Follow-up + remark are clickable → opens
                          FollowUpModal pre-filled with current values. */}
                      <div className="flex items-center gap-1.5 mb-2.5 flex-wrap">
                        {fu.nextFollowUpDate ? (
                          <button
                            type="button"
                            onClick={() => setFollowUpTarget(r.name)}
                            className="text-[12px] font-semibold px-1.5 py-0.5 rounded cursor-pointer"
                            style={{
                              background: "color-mix(in srgb, var(--blue) 12%, transparent)",
                              color: "var(--blue)",
                            }}
                          >
                            Follow-up {formatDate(fu.nextFollowUpDate, { includeYear: false })}
                          </button>
                        ) : null}
                        {r.promiseAmount && r.promiseDate && (
                          <span
                            className="text-[12px] font-semibold px-1.5 py-0.5 rounded tabular-nums"
                            style={{
                              background: "color-mix(in srgb, var(--purple) 12%, transparent)",
                              color: "var(--purple)",
                            }}
                          >
                            Promise {fmt(r.promiseAmount)} by {formatDate(r.promiseDate, { includeYear: false })}
                          </span>
                        )}
                        {fu.remark ? (
                          <button
                            type="button"
                            onClick={() => setFollowUpTarget(r.name)}
                            className="text-[12px] truncate text-left cursor-pointer"
                            style={{ color: "var(--text-3)", maxWidth: 220 }}
                            title={fu.remark}
                          >
                            {fu.remark}
                          </button>
                        ) : null}
                        {!fu.nextFollowUpDate && !fu.remark && (
                          <button
                            type="button"
                            onClick={() => setFollowUpTarget(r.name)}
                            className="text-[12px] font-semibold px-1.5 py-0.5 rounded cursor-pointer"
                            style={{
                              background: "transparent",
                              color: "var(--text-4)",
                              border: "1px dashed var(--border)",
                            }}
                          >
                            + Follow-up
                          </button>
                        )}
                      </div>

                      {/* Row 5: Actions — Auto + Remind + Run */}
                      <div className="flex items-center justify-end gap-1.5 flex-wrap">
                        <button
                          className="text-[12px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
                          style={
                            autoOn
                              ? {
                                  color: "var(--green)",
                                  background: "color-mix(in srgb, var(--green) 10%, transparent)",
                                  border: "1px solid color-mix(in srgb, var(--green) 35%, transparent)",
                                }
                              : {
                                  color: "var(--text-2)",
                                  background: "transparent",
                                  border: "1px solid var(--border)",
                                }
                          }
                          onClick={() => setAutoReminderTarget(r.name)}
                        >
                          {autoOn ? <CheckCircle2 size={12} /> : <BellRing size={11} />}
                          Auto reminder
                        </button>
                        <button
                          className="text-[12px] font-semibold px-3 py-1.5 rounded-md cursor-pointer disabled:opacity-40 flex items-center gap-1.5"
                          disabled={!contact.phone}
                          style={{
                            color: "#fff",
                            background: "var(--green)",
                          }}
                          onClick={() =>
                            setWhatsappTarget({ name: r.name, amount: fmt(r.amount), days: r.days, phone: contact.phone })
                          }
                        >
                          📲 Remind
                        </button>
                        {/* Mobile: same Run dropdown as desktop.
                            Anchors right; on phones the menu pops
                            down from the trigger inside the card. */}
                        <RunDropdown partyName={r.name} />
                      </div>
                    </motion.div>
                  );
                })}
              </div>

              {/* Pagination — 15 rows per page (desktop table + mobile cards). */}
              {filteredReceivables.length > 0 && (
                <div
                  className="flex items-center justify-between gap-3 px-4 py-2.5 flex-wrap"
                  style={{ borderTop: "1px solid var(--border)" }}
                >
                  <span className="text-[12px] tabular-nums" style={{ color: "var(--text-4)" }}>
                    Showing {(recvPageSafe - 1) * RECEIVABLES_PER_PAGE + 1}–
                    {Math.min(recvPageSafe * RECEIVABLES_PER_PAGE, filteredReceivables.length)} of{" "}
                    {filteredReceivables.length}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setRecvPage((p) => Math.max(1, p - 1))}
                      disabled={recvPageSafe <= 1}
                      className="text-[12px] font-medium px-2.5 py-1 rounded-md cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      style={{ color: "var(--text-2)", background: "var(--bg-surface)", border: "1px solid var(--border)" }}
                    >
                      Prev
                    </button>
                    <span className="text-[12px] tabular-nums px-1" style={{ color: "var(--text-3)" }}>
                      {recvPageSafe} / {recvPageCount}
                    </span>
                    <button
                      type="button"
                      onClick={() => setRecvPage((p) => Math.min(recvPageCount, p + 1))}
                      disabled={recvPageSafe >= recvPageCount}
                      className="text-[12px] font-medium px-2.5 py-1 rounded-md cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      style={{ color: "var(--text-2)", background: "var(--bg-surface)", border: "1px solid var(--border)" }}
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>

            <WhatsAppModal
              open={whatsappTarget !== null}
              onClose={() => setWhatsappTarget(null)}
              partyName={whatsappTarget?.name ?? ""}
              amount={whatsappTarget?.amount ?? ""}
              days={whatsappTarget?.days ?? 0}
              phone={whatsappTarget?.phone}
            />

            {/* Party 360 drawer */}
            {/* Auto-reminder catch-up modal — fires when user clicks the
                Hero with reminders OFF. Shows the 3-bucket eligibility
                breakdown and lets them confirm before any reminder fires. */}
            <AutoReminderCatchUpModal
              open={catchUpOpen}
              onClose={() => setCatchUpOpen(false)}
              onCommit={handleCatchUpCommit}
              rows={RECEIVABLES}
            />

            {/* Per-party Set auto-reminder modal — Credflow-style
                simple flow. Opens when the user taps the auto-reminder
                button on a specific row. ~3 fields, ~10 seconds, done. */}
            <SetAutoReminderModal
              open={autoReminderTarget !== null}
              onClose={() => setAutoReminderTarget(null)}
              partyName={autoReminderTarget ?? ""}
              onAdvanced={() => {
                setAutoReminderTarget(null);
                goToReminderSettings();
              }}
            />

            {/* Per-party Follow-up modal — date + remark editor. Opens from
                the desktop "+ Add" cells, the existing-value cells, and
                the mobile follow-up chip. Saves through usePartyFollowUpMap
                so edits survive a refresh and stay in sync across rows. */}
            {(() => {
              if (followUpTarget === null) return null;
              const target = RECEIVABLES.find((x) => x.name === followUpTarget);
              const fu = resolveFollowUp(
                {
                  nextFollowUpDate: target?.nextFollowUpDate,
                  remark: target?.remark,
                },
                followUpMap[followUpTarget],
              );
              return (
                <FollowUpModal
                  open={true}
                  onClose={() => setFollowUpTarget(null)}
                  partyName={followUpTarget}
                  initial={{
                    nextFollowUpDate: fu.nextFollowUpDate,
                    remark: fu.remark,
                  }}
                  context={{
                    amount: target?.amount,
                    oldestDays: target?.days,
                  }}
                  onSave={(next) => {
                    setFollowUp(followUpTarget, next);
                    // Live mode: persist the follow-up to the REAL log on
                    // RDS (log_receivable_followup) — fire-and-forget; the
                    // localStorage echo above keeps the UI instant.
                    if (arApLive && target) {
                      const msg =
                        [
                          next.nextFollowUpDate
                            ? `Next follow-up ${next.nextFollowUpDate}`
                            : "",
                          next.remark ?? "",
                        ]
                          .filter(Boolean)
                          .join(" — ") || "Follow-up logged from Outstanding";
                      void logLiveFollowup(followUpTarget, {
                        amount: target.amount,
                        days: target.days,
                        message: msg,
                        type: "note",
                        contact: getPartyContact(followUpTarget).phone,
                      });
                    }
                    setFollowUpTarget(null);
                  }}
                />
              );
            })()}

            {/* Bulk ledger picker — Biz Analyst-style flat-list multi-select
                for adjusting auto-reminder enrollment without leaving
                the Outstanding screen. */}
            <LedgerPickerModal
              open={ledgerPickerOpen}
              onClose={() => setLedgerPickerOpen(false)}
              onSave={(count) => {
                showBulkToast(`Enrolled ${count} part${count === 1 ? "y" : "ies"} in auto-reminder.`);
              }}
              parties={RECEIVABLES}
            />

            {/* Bulk Contact Import lives in Settings → Reminders → Step 1.
                Outstanding's button now jumps there directly via Auto reminder. */}

            {/* Desktop: Collection Insights */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.3 }}
              transition={{ duration: 0.4, delay: 0.1 }}
              className="hidden md:block rounded-md p-4"
              style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
            >
              <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
                Collection Insights
              </p>
              <p className="text-[12px] mb-3" style={{ color: "var(--text-4)" }}>
                Top 3 actions to reduce DSO
              </p>
              <div className="flex flex-col gap-2">
                {collectionInsights.map((item) => (
                  <InsightCard key={item.num} item={item} />
                ))}
              </div>
            </motion.div>

            {/* Desktop: Party Risk Matrix */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.3 }}
              transition={{ duration: 0.4, delay: 0.15 }}
              className={`hidden md:block ${riskView === "grid" ? "rounded-md p-4" : ""}`}
              style={riskView === "grid" ? { background: "var(--bg-surface)", border: "1px solid var(--border)" } : undefined}
            >
              {/* Header: title (grid mode) + Grid|Plot toggle. In plot mode the
                  ChartRenderer carries its own title/subtitle/insight inside its
                  own card, so we drop the outer title + card chrome to avoid a
                  border-in-border. */}
              <div className="flex items-center justify-between gap-3 mb-1">
                {riskView === "grid" ? (
                  <p className="text-xs font-semibold" style={{ color: "var(--text-2)" }}>
                    Party Risk Matrix
                  </p>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-1">
                  {([
                    { id: "grid" as const, label: "Grid" },
                    { id: "plot" as const, label: "Plot" },
                  ]).map((v) => (
                    <button
                      key={v.id}
                      onClick={() => setRiskView(v.id)}
                      className="text-[10px] px-2.5 py-0.5 rounded transition-colors cursor-pointer"
                      style={{
                        background: riskView === v.id ? "var(--bg-hover)" : "transparent",
                        color: riskView === v.id ? "var(--text-1)" : "var(--text-4)",
                        border: `1px solid ${riskView === v.id ? "var(--text-3)" : "var(--border)"}`,
                      }}
                    >
                      {v.label}
                    </button>
                  ))}
                </div>
              </div>
              {riskView === "grid" ? (
              <>
              <p className="text-[10px] mb-3" style={{ color: "var(--text-4)" }}>
                {riskMethod}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <div
                  className="rounded-lg p-3"
                  style={{
                    background: "color-mix(in srgb, var(--yellow) 8%, var(--bg-secondary))",
                    border: "1px solid color-mix(in srgb, var(--yellow) 20%, transparent)",
                  }}
                >
                  <p className="text-[12px] font-semibold mb-1.5" style={{ color: "var(--yellow)" }}>
                    {riskMatrix.topLeft.label}
                  </p>
                  {riskMatrix.topLeft.parties.map((p) => (
                    <p key={p} className="text-xs" style={{ color: "var(--text-2)" }}>{p}</p>
                  ))}
                </div>
                <div
                  className="rounded-lg p-3"
                  style={{
                    background: "color-mix(in srgb, var(--red) 8%, var(--bg-secondary))",
                    border: "1px solid color-mix(in srgb, var(--red) 20%, transparent)",
                  }}
                >
                  <p className="text-[12px] font-semibold mb-1.5" style={{ color: "var(--red)" }}>
                    {riskMatrix.topRight.label}
                  </p>
                  {riskMatrix.topRight.parties.map((p) => (
                    <p key={p} className="text-xs" style={{ color: "var(--text-2)" }}>{p}</p>
                  ))}
                </div>
                <div
                  className="rounded-lg p-3"
                  style={{
                    background: "color-mix(in srgb, var(--green) 8%, var(--bg-secondary))",
                    border: "1px solid color-mix(in srgb, var(--green) 20%, transparent)",
                  }}
                >
                  <p className="text-[12px] font-semibold mb-1.5" style={{ color: "var(--green)" }}>
                    {riskMatrix.bottomLeft.label}
                  </p>
                  {riskMatrix.bottomLeft.parties.map((p) => (
                    <p key={p} className="text-xs" style={{ color: "var(--text-2)" }}>{p}</p>
                  ))}
                </div>
                <div
                  className="rounded-lg p-3"
                  style={{
                    background: "color-mix(in srgb, var(--orange) 8%, var(--bg-secondary))",
                    border: "1px solid color-mix(in srgb, var(--orange) 20%, transparent)",
                  }}
                >
                  <p className="text-[12px] font-semibold mb-1.5" style={{ color: "var(--orange)" }}>
                    {riskMatrix.bottomRight.label}
                  </p>
                  {riskMatrix.bottomRight.parties.map((p) => (
                    <p key={p} className="text-xs" style={{ color: "var(--text-2)" }}>{p}</p>
                  ))}
                </div>
              </div>
              </>
              ) : (
                <ChartRenderer shape={riskShape} defaultType="bubble" />
              )}
            </motion.div>

            {/* Desktop: Riko Advisories \u2014 data-quality + risk flags derived
                from the live rows (split/duplicate ledgers, concentration,
                long-overdue exposure). Replaces the old hardcoded, mock-only
                "Contra-Settlement Warning": every flag here is computed from
                the active row set in computeOutstandingStats, so it's safe to
                show against real books. Renders only when \u22651 flag fires. */}
            {advisories.length > 0 && (
              <motion.div
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.3 }}
                transition={{ duration: 0.4, delay: 0.2 }}
                className="hidden md:block rounded-md p-4"
                style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
              >
                <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
                  Riko Advisories
                </p>
                <p className="text-[10px] mb-3" style={{ color: "var(--text-4)" }}>
                  Data-quality and risk flags from your ledger
                </p>
                <div className="flex flex-col gap-2">
                  {advisories.map((a) => (
                    <AdvisoryCard key={a.id} item={a} />
                  ))}
                </div>
              </motion.div>
            )}
          </>
        ) : (
          <>
            {/* ========================================================== */}
            {/*  PAYABLES TAB                                              */}
            {/* ========================================================== */}

            {/* Total payable + aging bar — mirrors the receivables
                TOTAL OUTSTANDING card (amount + KPI badges + aging bar). */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.3 }}
              transition={{ duration: 0.4 }}
              className="rounded-md p-4"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border)",
              }}
            >
              {/* Header mirrors the receivables TOTAL OUTSTANDING card:
                  label + amount on the left, KPI badges on the right (DPO is
                  the direct DSO analog; P0 (180d+) and MSME ride alongside). */}
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <p className="text-[12px] uppercase tracking-wider font-medium mb-1" style={{ color: "var(--text-4)" }}>
                    Total Payable
                  </p>
                  <p
                    className="text-2xl font-bold"
                    style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
                  >
                    {arApLive && arApLoading ? (
                      <span
                        className="inline-block h-7 w-28 rounded-md animate-pulse align-middle"
                        style={{ background: "var(--bg-secondary)" }}
                      />
                    ) : (
                      fmt(totalPayable)
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  <span
                    className="text-xs font-semibold px-2.5 py-1 rounded-md whitespace-nowrap"
                    style={{ color: "var(--text-3)", background: "color-mix(in srgb, var(--text-4) 10%, transparent)", border: "1px solid var(--border)" }}
                  >
                    DPO {payableAvgDpo !== null ? `${payableAvgDpo}d` : "NA"}
                  </span>
                  <span
                    className="text-xs font-semibold px-2.5 py-1 rounded-md whitespace-nowrap"
                    style={{ color: "var(--red)", background: "color-mix(in srgb, var(--red) 12%, transparent)", border: "1px solid color-mix(in srgb, var(--red) 20%, transparent)" }}
                  >
                    P0 (180d+) {payableP0Count}
                  </span>
                  <span
                    className="text-xs font-semibold px-2.5 py-1 rounded-md whitespace-nowrap"
                    style={{ color: "var(--orange)", background: "color-mix(in srgb, var(--orange) 12%, transparent)", border: "1px solid color-mix(in srgb, var(--orange) 20%, transparent)" }}
                  >
                    MSME {payableMsmeCount ?? "NA"}
                  </span>
                </div>
              </div>

              {/* Aging bar — NA when no bill-wise payable trail exists */}
              {payAgingAvailable ? (
              <>
              <div className="flex gap-0.5 h-3 rounded-full overflow-hidden">
                {payableBuckets.map((b) => (
                  <div
                    key={b.label}
                    className="h-full transition-all duration-500"
                    style={{
                      width: `${b.pct}%`,
                      background: `color-mix(in srgb, ${b.color} 50%, transparent)`,
                    }}
                  />
                ))}
              </div>

              <div className="flex gap-3 mt-2 flex-wrap">
                {payableBuckets.map((b) => (
                  <span
                    key={b.label}
                    className="flex items-center gap-1 text-[12px]"
                    style={{ color: "var(--text-4)" }}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                      style={{ background: b.color }}
                    />
                    {b.label} ({b.pct}%)
                  </span>
                ))}
              </div>
              </>
              ) : (
                <div
                  className="rounded-md px-3 py-2 text-[12px] leading-relaxed"
                  style={{
                    background: "color-mix(in srgb, var(--blue) 6%, transparent)",
                    border: "1px solid color-mix(in srgb, var(--blue) 22%, transparent)",
                    color: "var(--text-3)",
                  }}
                >
                  Bill-level aging unavailable — Tally&apos;s bill-wise payable breakup
                  isn&apos;t in this extract. Showing ledger balances only.
                </div>
              )}
            </motion.div>

            {/* Desktop: Aging buckets as cards */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.3 }}
              transition={{ duration: 0.4, delay: 0.1 }}
              className="hidden md:block rounded-md p-4"
              style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
            >
              <p className="text-xs font-semibold mb-3" style={{ color: "var(--text-2)" }}>
                Aging Analysis
              </p>
              {payAgingAvailable ? (
              <div className="grid grid-cols-4 gap-3">
                {payableBuckets.map((b) => (
                  <div
                    key={b.label}
                    className="rounded-md p-3"
                    style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}
                  >
                    <div className="flex items-center gap-1.5 mb-1">
                      <span
                        aria-hidden
                        className="inline-block flex-shrink-0"
                        style={{ width: 5, height: 5, borderRadius: 999, background: b.color }}
                      />
                      <p className="text-[12px] uppercase tracking-wider font-medium" style={{ color: "var(--text-4)" }}>
                        {b.det}
                      </p>
                    </div>
                    <p
                      className="text-lg font-semibold tabular-nums"
                      style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif", letterSpacing: "-0.02em" }}
                    >
                      {"\u20B9"}{fLC(b.amount)}
                    </p>
                    <p className="text-[12px] font-medium mt-0.5 tabular-nums" style={{ color: "var(--text-3)" }}>
                      {b.pct}% of total
                    </p>
                  </div>
                ))}
              </div>
              ) : (
                <div
                  className="rounded-lg p-3 text-[12px] leading-relaxed"
                  style={{
                    background: "color-mix(in srgb, var(--blue) 6%, var(--bg-secondary))",
                    border: "1px solid color-mix(in srgb, var(--blue) 22%, transparent)",
                    color: "var(--text-3)",
                  }}
                >
                  <span className="font-semibold" style={{ color: "var(--text-2)" }}>
                    Bill-level aging unavailable.
                  </span>{" "}
                  Tally&apos;s bill-wise payable breakup isn&apos;t in this extract, so
                  Riko can&apos;t age these payables \u2014 the totals above are real ledger
                  balances, but the 0-30 / 30-60 / 60+ split would be guesswork.
                </div>
              )}
            </motion.div>

            {/* View toggle — Detailed vs Ageing pivot, mirrors the receivables
                table. Same data, different columns (desktop only). */}
            <div className="hidden sm:flex items-center gap-1 mb-2">
              <span className="text-[12px] mr-1.5" style={{ color: "var(--text-4)" }}>View:</span>
              {([
                { id: "detailed" as const, label: "Detailed Summary" },
                { id: "ageing"   as const, label: "Ageing Summary" },
              ]).map((v) => (
                <button
                  key={v.id}
                  onClick={() => setPayViewMode(v.id)}
                  className="text-[12px] px-2.5 py-1 rounded transition-colors"
                  style={{
                    background: payViewMode === v.id ? "var(--bg-hover)" : "transparent",
                    color: payViewMode === v.id ? "var(--text-1)" : "var(--text-4)",
                    border: `1px solid ${payViewMode === v.id ? "var(--text-3)" : "var(--border)"}`,
                  }}
                >
                  {v.label}
                </button>
              ))}
            </div>

            {/* Search parties by name — sits on top of the payables table. */}
            <div className="mb-2">
              <PartySearchBar
                value={partyQuery}
                onChange={setPartyQuery}
                placeholder="Search vendor by name…"
              />
            </div>

            {/* Payables table (desktop) / cards (mobile) */}
            <div
              className="rounded-md overflow-hidden relative"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border)",
              }}
            >
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr
                      className="sticky top-0 z-10"
                      style={{
                        background: "var(--bg-secondary)",
                        color: "var(--text-4)",
                        borderBottom: "1px solid var(--border)",
                      }}
                    >
                      <th className="py-2.5 px-3 text-left w-8">
                        <div
                          onClick={togglePayableAll}
                          className="w-3.5 h-3.5 rounded border cursor-pointer flex items-center justify-center"
                          style={{
                            borderColor: payableSelected.size > 0 ? "var(--green)" : "var(--border)",
                            background: payableSelected.size === PAYABLES.length ? "var(--green)" : "transparent",
                          }}
                        >
                          {payableSelected.size === PAYABLES.length && <span className="text-[12px] text-white">✓</span>}
                        </div>
                      </th>
                      <th className="py-2.5 px-3 text-left font-medium sticky left-0" style={{ background: "var(--bg-secondary)" }}>Vendor</th>
                      <th className="py-2.5 px-3 text-left font-medium">GSTIN</th>
                      {payViewMode === "detailed" ? (
                        <>
                          <th className="py-2.5 px-3 text-right font-medium">Gross</th>
                          <th className="py-2.5 px-3 text-right font-medium">Days</th>
                        </>
                      ) : (
                        <>
                          {AGING_BUCKETS.map((label) => (
                            <th key={label} className="py-2.5 px-3 text-right font-medium">{label}d</th>
                          ))}
                          <th className="py-2.5 px-3 text-right font-medium">Total</th>
                        </>
                      )}
                      <th className="py-2.5 px-3 text-center font-medium">Priority</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedPayables.map((p) => {
                      // Original index into PAYABLES so selection/hover (which
                      // key off original indices) survive the search filter.
                      const i = PAYABLES.indexOf(p);
                      const isSelected = payableSelected.has(i);
                      const isHovered = payableHoveredRow === i;
                      return (
                        <motion.tr
                          key={p.name}
                          custom={i}
                          variants={rowVariants}
                          initial="hidden"
                          whileInView="visible"
                          viewport={{ once: true, amount: 0.1 }}
                          className="transition-colors duration-150 cursor-pointer"
                          style={{
                            background: isSelected
                              ? "color-mix(in srgb, var(--green) 8%, transparent)"
                              : isHovered
                              ? "color-mix(in srgb, var(--text-1) 4%, transparent)"
                              : "transparent",
                            borderBottom: "1px solid var(--border)",
                          }}
                          onMouseEnter={() => setPayableHoveredRow(i)}
                          onMouseLeave={() => setPayableHoveredRow(null)}
                          onClick={() => togglePayableSelect(i)}
                        >
                          <td className={`${DENSITY_PY[density]} px-3`}>
                            <div
                              className="w-3.5 h-3.5 rounded border flex items-center justify-center transition-opacity"
                              style={{
                                borderColor: isSelected ? "var(--green)" : "var(--border)",
                                background: isSelected ? "var(--green)" : "transparent",
                                opacity: isHovered || isSelected ? 1 : 0,
                              }}
                            >
                              {isSelected && <span className="text-[12px] text-white">✓</span>}
                            </div>
                          </td>

                          <td
                            className={`${DENSITY_PY[density]} px-3 font-medium truncate max-w-[180px] sticky left-0`}
                            style={{ color: "var(--text-2)", background: "inherit" }}
                          >
                            <button
                              type="button"
                              data-testid="party-row-name"
                              onClick={(e) => {
                                e.stopPropagation();
                                openParty(p.name, "payable");
                              }}
                              className="text-left cursor-pointer hover:underline truncate max-w-full block"
                              style={{ color: "inherit" }}
                              title="Open Party 360 — bills, ledger & history"
                            >
                              {p.name}
                            </button>
                            {/* On-account: payments/advances to the vendor sitting
                                unallocated against bills. Live from
                                get_billwise_payables_summary.on_account. */}
                            {p.onAccount && p.onAccount > 0 ? (
                              <div
                                className="text-[10px] leading-tight mt-0.5 font-medium"
                                style={{ color: "var(--purple, #8b5cf6)" }}
                                title="On account — payments/advances sitting unallocated against bills (Tally)"
                              >
                                On acct: {fmt(p.onAccount)}
                              </div>
                            ) : null}
                          </td>

                          <td
                            className={`${DENSITY_PY[density]} px-3 font-mono text-[12px]`}
                            style={{ color: "var(--text-4)" }}
                          >
                            {p.gstin}
                          </td>

                          {payViewMode === "detailed" ? (
                            <>
                              <td
                                className={`${DENSITY_PY[density]} px-3 text-right font-bold tabular-nums`}
                                style={{
                                  color: "var(--text-1)",
                                  fontFamily: "'Space Grotesk', sans-serif",
                                }}
                              >
                                {fmt(p.amount)}
                              </td>

                              <td
                                className={`${DENSITY_PY[density]} px-3 text-right font-semibold tabular-nums`}
                                style={{ color: daysColorPayable(p.days) }}
                              >
                                {p.days}
                              </td>
                            </>
                          ) : (
                            <>
                              {/* Ageing pivot: the vendor's full amount lands in the
                                  bucket their oldest-unpaid-days falls into. */}
                              {AGING_BUCKETS.map((label, bucketIdx) => {
                                const inThisBucket = bucketIdx === agingBucketIndex(p.days);
                                return (
                                  <td
                                    key={label}
                                    className={`${DENSITY_PY[density]} px-3 text-right tabular-nums`}
                                    style={{
                                      color: inThisBucket ? AGING_BUCKET_COLORS[bucketIdx] : "var(--text-4)",
                                      fontWeight: inThisBucket ? 700 : 400,
                                      fontFamily: inThisBucket ? "'Space Grotesk', sans-serif" : undefined,
                                    }}
                                  >
                                    {inThisBucket ? fmt(p.amount) : "—"}
                                  </td>
                                );
                              })}
                              <td
                                className={`${DENSITY_PY[density]} px-3 text-right font-bold tabular-nums`}
                                style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
                              >
                                {fmt(p.amount)}
                              </td>
                            </>
                          )}

                          <td className={`${DENSITY_PY[density]} px-3 text-center`}>
                            <Pill color={priorityColor[priorityFromDays(p.days)]}>
                              {priorityFromDays(p.days)}
                            </Pill>
                          </td>
                        </motion.tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Payment Run sticky bar (Ramp-style batch pay).
                  Replaces the bare counter with a full payment-run
                  preview: gross + TDS + net + per-method routing chips.
                  Lets the operator see exactly what's about to leave
                  the bank before they commit. */}
              <AnimatePresence>
                {payableSelected.size > 0 && (() => {
                  const selectedItems = Array.from(payableSelected).map(
                    (idx) => PAYABLES[idx],
                  );
                  const runImpact = computePayableCashImpact(selectedItems);
                  const methodCounts = selectedItems.reduce(
                    (acc, p) => {
                      const m = p.suggestedPayMethod ?? "Cheque";
                      acc[m] = (acc[m] ?? 0) + 1;
                      return acc;
                    },
                    {} as Record<string, number>,
                  );
                  return (
                    <motion.div
                      initial={{ y: 30, opacity: 0 }}
                      animate={{ y: 0, opacity: 1 }}
                      exit={{ y: 30, opacity: 0 }}
                      transition={{ duration: 0.2 }}
                      className="hidden sm:flex sticky bottom-0 items-center justify-between px-4 py-3 rounded-b-xl z-20 gap-4 flex-wrap"
                      style={{
                        background: "var(--bg-primary)",
                        borderTop: "1px solid var(--green)",
                        boxShadow: "0 -6px 18px rgba(0,0,0,0.28)",
                      }}
                    >
                      <div className="flex items-center gap-3 flex-wrap">
                        <span
                          className="text-[12px] font-bold uppercase tracking-wider px-2 py-1 rounded"
                          style={{
                            background: "color-mix(in srgb, var(--green) 14%, transparent)",
                            color: "var(--green)",
                          }}
                        >
                          Payment run · {payableSelected.size}
                        </span>
                        <div className="flex flex-col">
                          <span
                            className="text-[12px] uppercase tracking-wider"
                            style={{ color: "var(--text-4)" }}
                          >
                            Net leaving bank
                          </span>
                          <span
                            className="text-[15px] font-bold tabular-nums"
                            style={{
                              color: "var(--text-1)",
                              fontFamily: "'Space Grotesk', sans-serif",
                            }}
                          >
                            {fmt(runImpact.net)}
                          </span>
                        </div>
                        <div className="flex flex-col">
                          <span
                            className="text-[12px] uppercase tracking-wider"
                            style={{ color: "var(--text-4)" }}
                          >
                            TDS withheld
                          </span>
                          <span
                            className="text-[12px] font-semibold tabular-nums"
                            style={{ color: "var(--text-2)" }}
                          >
                            {fmt(runImpact.tds)}
                          </span>
                        </div>
                        {runImpact.msmeCount > 0 && (
                          <span
                            className="text-[12px] font-semibold px-2 py-0.5 rounded flex items-center gap-1"
                            style={{
                              background:
                                "color-mix(in srgb, var(--orange) 14%, transparent)",
                              color: "var(--orange)",
                            }}
                            title="MSME bills in this run — statutory priority"
                          >
                            <AlertTriangle size={10} />
                            {runImpact.msmeCount} MSME
                          </span>
                        )}
                        <div className="flex items-center gap-1">
                          {(["UPI", "NEFT", "Cheque"] as const).map((m) =>
                            methodCounts[m] ? (
                              <span
                                key={m}
                                className="text-[12px] font-semibold px-1.5 py-0.5 rounded tabular-nums"
                                style={{
                                  color:
                                    m === "UPI"
                                      ? "var(--green)"
                                      : m === "NEFT"
                                      ? "var(--blue)"
                                      : "var(--text-3)",
                                  background:
                                    m === "UPI"
                                      ? "color-mix(in srgb, var(--green) 12%, transparent)"
                                      : m === "NEFT"
                                      ? "color-mix(in srgb, var(--blue) 12%, transparent)"
                                      : "var(--bg-hover)",
                                }}
                              >
                                {methodCounts[m]} {m}
                              </span>
                            ) : null,
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={() =>
                            showBulkToast(
                              `Scheduling payment run · ${fmt(runImpact.net)} net…`,
                            )
                          }
                          className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-2 rounded-lg cursor-pointer"
                          style={{
                            background: "var(--green)",
                            color: "#fff",
                          }}
                        >
                          💳 Schedule pay run
                        </button>
                        <button
                          onClick={() =>
                            showBulkToast(
                              `Exporting ${payableSelected.size} bills as MIS CSV…`,
                            )
                          }
                          className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-2 rounded-lg cursor-pointer"
                          style={{
                            background: "var(--blue)",
                            color: "#fff",
                          }}
                        >
                          📤 Export
                        </button>
                        <button
                          onClick={() => setPayableSelected(new Set())}
                          className="text-[12px] px-2 py-1.5 rounded-md cursor-pointer"
                          style={{ color: "var(--text-4)" }}
                          aria-label="Clear selection"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    </motion.div>
                  );
                })()}
              </AnimatePresence>

              {/* Mobile card layout (payables) */}
              <div className="sm:hidden flex flex-col">
                {pagedPayables.map((p) => {
                  const i = PAYABLES.indexOf(p);
                  return (
                    <motion.div
                      key={p.name}
                      custom={i}
                      variants={rowVariants}
                      initial="hidden"
                      whileInView="visible"
                      viewport={{ once: true, amount: 0.1 }}
                      className="p-3"
                      style={{
                        background:
                          i % 2 === 0
                            ? "var(--bg-surface)"
                            : "var(--bg-secondary)",
                        borderBottom: "1px solid var(--border)",
                      }}
                    >
                      <div className="flex items-center justify-between mb-1.5 gap-2">
                        <button
                          type="button"
                          data-testid="party-row-name"
                          onClick={() => openParty(p.name, "payable")}
                          className="text-xs font-medium truncate flex-1 text-left cursor-pointer transition-colors"
                          style={{ color: "var(--text-2)" }}
                          title="Open Party 360 — bills, ledger & history"
                        >
                          {p.name}
                        </button>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          <Pill color={priorityColor[priorityFromDays(p.days)]}>{priorityFromDays(p.days)}</Pill>
                        </div>
                      </div>

                      <p className="text-[12px] mb-1.5" style={{ color: "var(--text-4)" }}>
                        {p.gstin}
                      </p>

                      <div className="flex items-baseline justify-between mb-1.5">
                        <div className="flex flex-col">
                          <span
                            className="text-sm font-bold tabular-nums"
                            style={{
                              color: "var(--text-1)",
                              fontFamily: "'Space Grotesk', sans-serif",
                            }}
                          >
                            {fmt(p.amount)}
                          </span>
                        </div>
                        <span
                          className="text-xs font-semibold"
                          style={{ color: daysColorPayable(p.days) }}
                        >
                          {p.days} days
                        </span>
                      </div>

                      <div className="flex items-center justify-between">
                        <span
                          className="text-[12px] tabular-nums"
                          style={{ color: "var(--text-4)" }}
                        >
                          {p.bills} bills
                        </span>
                      </div>
                    </motion.div>
                  );
                })}
              </div>

              {/* Pagination — 15 rows per page (desktop table + mobile cards). */}
              {filteredPayables.length > 0 && (
                <div
                  className="flex items-center justify-between gap-3 px-4 py-2.5 flex-wrap"
                  style={{ borderTop: "1px solid var(--border)" }}
                >
                  <span className="text-[12px] tabular-nums" style={{ color: "var(--text-4)" }}>
                    Showing {(payPageSafe - 1) * PAYABLES_PER_PAGE + 1}–
                    {Math.min(payPageSafe * PAYABLES_PER_PAGE, filteredPayables.length)} of{" "}
                    {filteredPayables.length}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPayPage((p) => Math.max(1, p - 1))}
                      disabled={payPageSafe <= 1}
                      className="text-[12px] font-medium px-2.5 py-1 rounded-md cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      style={{ color: "var(--text-2)", background: "var(--bg-surface)", border: "1px solid var(--border)" }}
                    >
                      Prev
                    </button>
                    <span className="text-[12px] tabular-nums px-1" style={{ color: "var(--text-3)" }}>
                      {payPageSafe} / {payPageCount}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPayPage((p) => Math.min(payPageCount, p + 1))}
                      disabled={payPageSafe >= payPageCount}
                      className="text-[12px] font-medium px-2.5 py-1 rounded-md cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      style={{ color: "var(--text-2)", background: "var(--bg-surface)", border: "1px solid var(--border)" }}
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* MSME Alert box */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.3 }}
              transition={{ duration: 0.4 }}
              className="rounded-md px-4 py-3 text-xs leading-relaxed"
              style={{
                background: "color-mix(in srgb, var(--red) 12%, transparent)",
                border: "1px solid color-mix(in srgb, var(--red) 25%, transparent)",
                color: "var(--red)",
              }}
            >
              <span className="font-bold">⚠️ MSME Payment Rule Alert:</span>{" "}
              {payableMsmeCount !== null && payableMsmeTotal !== null ? (
                <>
                  {payableMsmeCount} MSME suppliers due under 45-day rule. {"\u20B9"}{fLC(payableMsmeTotal)} must be paid
                  by 28 Apr 2026 to avoid interest penalty under Section 15 of MSMED Act.
                </>
              ) : (
                <>
                  NA {"\u2014"} supplier MSME registration flags are not in the Tally extract, so 45-day
                  rule exposure under Section 15 of MSMED Act can{"\u2019"}t be computed.
                </>
              )}
            </motion.div>

            {/* Desktop: Payables insights — vendor actions, vendor risk
                matrix and advisories. Same pattern as Receivables, reframed
                for money we owe; every figure derives from the live payable
                rows (computeOutstandingStats). */}
            {PAYABLES.length > 0 && (
              <>
                <motion.div
                  initial={{ opacity: 0, y: 16 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.3 }}
                  transition={{ duration: 0.4, delay: 0.1 }}
                  className="hidden md:block rounded-md p-4"
                  style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
                >
                  <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
                    Payables Insights
                  </p>
                  <p className="text-[10px] mb-3" style={{ color: "var(--text-4)" }}>
                    Top 3 actions to manage what you owe
                  </p>
                  <div className="flex flex-col gap-2">
                    {payableInsights.map((item) => (
                      <InsightCard key={item.num} item={item} />
                    ))}
                  </div>
                </motion.div>

                <motion.div
                  initial={{ opacity: 0, y: 16 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.3 }}
                  transition={{ duration: 0.4, delay: 0.15 }}
                  className="hidden md:block rounded-md p-4"
                  style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
                >
                  <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
                    Vendor Risk Matrix
                  </p>
                  <RiskMatrixGrid matrix={payableRiskMatrix} method={payableRiskMethod} />
                </motion.div>

                {payableAdvisories.length > 0 && (
                  <motion.div
                    initial={{ opacity: 0, y: 16 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true, amount: 0.3 }}
                    transition={{ duration: 0.4, delay: 0.2 }}
                    className="hidden md:block rounded-md p-4"
                    style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
                  >
                    <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
                      Riko Advisories
                    </p>
                    <p className="text-[10px] mb-3" style={{ color: "var(--text-4)" }}>
                      Data-quality and risk flags from your payables
                    </p>
                    <div className="flex flex-col gap-2">
                      {payableAdvisories.map((adv) => (
                        <AdvisoryCard key={adv.id} item={adv} />
                      ))}
                    </div>
                  </motion.div>
                )}
              </>
            )}
          </>
        )}

        {/* Party 360 drawer — rendered OUTSIDE the receivables/payables tab
            ternary so it is mounted on BOTH tabs. openParty() sets
            partyDrawer + drawerKind; the drawer reads `kind` to pick the
            payable vs receivable billwise RPC + live row. Previously this
            lived inside the receivables branch, so clicking a payable name
            set state but had no drawer to render. */}
        <Party360Drawer
          open={partyDrawer !== null}
          onClose={() => setPartyDrawer(null)}
          partyName={partyDrawer ?? ""}
          cid={arApLive ? liveCid : null}
          kind={drawerKind}
          liveRow={
            arApLive && partyDrawer
              ? (() => {
                  if (drawerKind === "payable") {
                    const p = PAYABLES.find((x) => x.name === partyDrawer);
                    return p ? { amount: p.amount, days: p.days, bills: p.bills ?? 0 } : null;
                  }
                  const r = RECEIVABLES.find((x) => x.name === partyDrawer);
                  return r ? { amount: r.amount, days: r.days, bills: r.bills ?? 0 } : null;
                })()
              : null
          }
        />
      </div>
    </div>
  );
}
