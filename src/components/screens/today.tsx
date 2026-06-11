"use client";

/* ═══════════════════════════════════════════════════════════════
   Today — the default landing surface.

   Morning-brief feel. Per PRD §2.2 (and TODAY-SCREEN-SPEC.docx
   referenced from the basis-ai-clone PRD). Replaces Dashboard as
   the first screen a user sees on open, so the path to their
   first Procedure run is one click and one confirm.

   Sections, top to bottom:
   1. Morning greeting + cash position
   2. Suggested procedures (2-4, picked from date + seeded mock)
   3. Jobs needing your attention
   4. Recent deliverables
   5. Ask Riko inline strip

   Dashboard does NOT go away — it stays as a separate tab for
   the deep analytical view (KPIs, causal chain, proposals).
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import { motion } from "framer-motion";
import {
  Send,
  ArrowRight,
  Sparkles,
} from "lucide-react";
import { useCompany } from "@/lib/company-context";
import { useRbac } from "@/lib/rbac-context";
import {
  PROCEDURES,
  type Procedure,
} from "@/lib/procedures";
import {
  useAllJobsByStatus,
  runStockBookDebtStatement,
} from "@/lib/use-chat-procedure-job";
import { SuggestedProcedureCard } from "@/components/today/suggested-procedure-card";
import { LiveAwsPanel } from "@/components/screens-shared/live-aws-panel";
import { JobCard } from "@/components/work/job-card";
import { RikoMark } from "@/components/ui/riko-mark";

interface TodayScreenProps {
  /** Push a question into chat (same callback Dashboard uses). */
  onAskRiko?: (q: string) => void;
}

/* ─── Today's suggested procedures ──────────────────────────────
   Picked based on the demo's stable "today" (2026-05-26). In a
   real app this is a small rule engine: month-end → MIS; before
   the 20th → GSTR-2B; high-overdue → Receivables; ageing payables
   approaching due-date → Payables; etc. For the mockup, we pick a
   fixed-but-representative slate. */
const SUGGESTIONS: { slug: string; reason: string; period: string }[] = [
  {
    slug: "daily-founder-briefing",
    reason:
      "Your 5-minute morning brief — cash, top 3 actions, what's waiting on your yes/no. Today's already ran at 6:02 AM.",
    period: "Today",
  },
  {
    slug: "monthly-mis",
    reason:
      "Month-end close is days away — last MIS was 2h ago, but you'll want a fresh one before the partners' review.",
    period: "May 2026",
  },
  {
    slug: "icici-stock-book-debt",
    reason:
      "ICICI format · drawing power ₹1.82Cr vs ₹2Cr limit · ready to submit. ₹38L of book debt is about to age past 90 days — file June's statement before it does.",
    period: "June 2026",
  },
  {
    slug: "drawing-power-monitor",
    reason:
      "Alert · ₹38L of book debt is about to cross 90 days. Once it ages out, drawing power slips from ₹1.82Cr to ₹1.54Cr — the ₹38L backs ~₹28L of DP after the 25% margin — against the ₹2Cr ICICI limit. Watch headroom before your next drawdown.",
    period: "Today",
  },
  {
    slug: "wc-gap-financing-scan",
    reason:
      "₹45L stuck in receivables >60 days and ₹30L of payables due in 15. Riko can bridge the gap with buyer-backed financing on a blue-chip invoice.",
    period: "May 2026",
  },
  {
    slug: "top-customer-health-scan",
    reason:
      "Your top 20 customers carry 89% of revenue. Six are at-risk (₹80L LTV at stake) and four are opportunity. The 'who do I call this week' workpaper.",
    period: "May 2026",
  },
  {
    slug: "meeting-prep-brief",
    reason:
      "Tomorrow's QBR with Amazon — a 1-page brief gets you 90 days of activity, open items, and three asks ready before you walk in.",
    period: "Tomorrow",
  },
  {
    slug: "monthly-receivables-dunning",
    reason:
      "₹2.4Cr outstanding, oldest invoice 124 days. 23 reminders queue up automatically.",
    period: "May 2026",
  },
  {
    slug: "gstr-2b-recon",
    reason:
      "Filing deadline is 20 Jun. Match Tally vs portal now to keep ITC clean.",
    period: "May 2026",
  },
  {
    slug: "gstr-3b-summary-prep",
    reason:
      "GSTR-3B draft ready for May — output ₹2.18L vs ITC ₹6.79L = ₹4.61L refund eligible. File before 20 Jun.",
    period: "May 2026",
  },
  {
    slug: "voucher-anomaly-scan",
    reason:
      "Weekly sweep · 214 vouchers checked, 3 anomalies flagged · catch errors before month-end close.",
    period: "Last 7 days",
  },
  {
    slug: "bank-recon",
    reason:
      "HDFC statement was synced 1d ago — reconcile while transactions are fresh.",
    period: "May 2026",
  },
];

export function TodayScreen({ onAskRiko }: TodayScreenProps = {}) {
  const { current: COMPANY } = useCompany();
  const { roleConfig } = useRbac();

  const needsAttention = useAllJobsByStatus("needs_attention");
  const readyForReview = useAllJobsByStatus("ready_for_review").slice(0, 3);

  const [askValue, setAskValue] = useState("");

  // Resolve suggested procedures against PROCEDURES catalog
  const suggestions = SUGGESTIONS.map((s) => {
    const procedure = PROCEDURES.find((p) => p.slug === s.slug);
    if (!procedure) return null;
    return { procedure, reason: s.reason, period: s.period };
  }).filter((x): x is { procedure: Procedure; reason: string; period: string } => x !== null);

  const handleRun = (slug: string, period: string) => {
    // Banking (A1): the CC/OD statement adds a ready deliverable AND an
    // approval-queue item, both visible in the lists below — no chat hop.
    if (slug === "icici-stock-book-debt") {
      runStockBookDebtStatement(COMPANY.shortName, period);
      window.dispatchEvent(
        new CustomEvent("riko:toast", {
          detail: "CC/OD statement ready · queued for your sign-off to ICICI",
        }),
      );
      return;
    }
    // WC-Gap scan (A5): route into the chat financing flow (the offer card).
    if (slug === "wc-gap-financing-scan") {
      onAskRiko?.("Explore financing to bridge the working-capital gap");
      return;
    }
    onAskRiko?.(`Run ${slug.replace(/-/g, " ")} for ${period}`);
  };

  const handleAsk = () => {
    if (!askValue.trim()) return;
    onAskRiko?.(askValue.trim());
    setAskValue("");
  };

  /* Greeting copy — keep simple, founder-voice. Time-of-day aware. */
  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      className="flex flex-col gap-6 max-w-6xl"
    >
      {/* ─── 1. Morning greeting + cash position ─── */}
      <header className="flex items-start justify-between gap-3">
        <div>
          <p className="font-label text-[10px] font-bold mb-1" style={{ color: "var(--text-4)" }}>
            Today · {new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
          </p>
          <h1
            className="text-[22px] font-bold leading-tight"
            style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
          >
            {/* The brand's serif-italic accent (Instrument Serif, green) —
                the marketing system's signature moment, on the greeting. */}
            <span className="font-serif-accent" style={{ color: "var(--green)" }}>
              {greeting}.
            </span>
            <span style={{ color: "var(--text-3)" }}> Here&apos;s where {COMPANY.shortName} stands.</span>
          </h1>
          <p className="text-[12.5px] mt-1.5" style={{ color: "var(--text-3)" }}>
            <span style={{ color: "var(--green)", fontWeight: 600 }}>₹14.2L cash</span>
            <span style={{ color: "var(--text-4)" }}> · </span>
            <span>₹2.4Cr outstanding</span>
            <span style={{ color: "var(--text-4)" }}> · </span>
            <span style={{ color: "var(--orange)" }}>Health 48</span>
            <span style={{ color: "var(--text-4)" }}> · runway 24 days</span>
          </p>
          {/* Drill-in to the deep analytical view. Today is the home;
              the full dashboard (KPIs, causal chain, ratios) is one
              click away rather than a competing second home screen. */}
          <button
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent("riko:navigate", { detail: "dashboard" }),
              )
            }
            className="inline-flex items-center gap-1 mt-2.5 text-[11.5px] font-semibold cursor-pointer transition-opacity hover:opacity-80"
            style={{ color: "var(--green)" }}
          >
            Open full dashboard
            <ArrowRight size={12} />
          </button>
        </div>
        <div style={{ color: "var(--text-1)", flexShrink: 0 }}>
          <RikoMark size={44} mode="idle" />
        </div>
      </header>

      {/* Live AWS panel — real figures when the EC2 proxy is configured;
          renders nothing on the pure-mock (Vercel) deployment. */}
      <LiveAwsPanel surface="today" />

      {/* ─── 2. Suggested procedures ─── */}
      <section>
        <div className="flex items-end justify-between gap-2 mb-3">
          <div>
            <h2
              className="text-[15px] font-bold leading-tight"
              style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
            >
              Run these today
            </h2>
            <p className="text-[11.5px] mt-0.5" style={{ color: "var(--text-3)" }}>
              Picks from Riko · one click + one confirm to start
            </p>
          </div>
          <span className="hidden sm:inline text-[10px] italic" style={{ color: "var(--text-4)" }}>
            Or say <code style={{ background: "var(--bg-surface)", padding: "1px 5px", borderRadius: 4 }}>run MIS for May</code> in chat.
          </span>
        </div>
        <div
          className="grid gap-3"
          style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}
        >
          {suggestions.map(({ procedure, reason, period }) => (
            <SuggestedProcedureCard
              key={procedure.slug}
              procedure={procedure}
              reason={reason}
              period={period}
              onRun={handleRun}
            />
          ))}
        </div>
      </section>

      {/* ─── 3. Needs your attention ─── */}
      {needsAttention.length > 0 && (
        <section>
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <span
                className="w-2 h-2 rounded-full"
                style={{ background: "var(--orange)" }}
              />
              <h2
                className="text-[14px] font-bold leading-tight"
                style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
              >
                Needs your call — {needsAttention.length}
              </h2>
            </div>
            <button
              onClick={() =>
                window.dispatchEvent(new CustomEvent("riko:navigate", { detail: "work" }))
              }
              className="text-[11px] font-medium flex items-center gap-1 cursor-pointer hover:underline"
              style={{ color: "var(--text-3)" }}
              title="Today shows the slice that needs you; the board has every job"
            >
              Open the board
              <ArrowRight size={10} />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {needsAttention.map((j) => (
              <JobCard
                key={j.id}
                job={j}
                onClick={(id) =>
                  window.dispatchEvent(new CustomEvent("riko:open-job", { detail: id }))
                }
              />
            ))}
          </div>
        </section>
      )}

      {/* ─── 4. Recent deliverables ─── */}
      {readyForReview.length > 0 && (
        <section>
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <span
                className="w-2 h-2 rounded-full"
                style={{ background: "var(--green)" }}
              />
              <h2
                className="text-[14px] font-bold leading-tight"
                style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
              >
                Fresh deliverables
              </h2>
            </div>
            <button
              onClick={() =>
                window.dispatchEvent(new CustomEvent("riko:navigate", { detail: "work" }))
              }
              className="text-[11px] font-medium flex items-center gap-1 cursor-pointer hover:underline"
              style={{ color: "var(--text-3)" }}
            >
              See all on the board
              <ArrowRight size={10} />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {readyForReview.map((j) => (
              <JobCard
                key={j.id}
                job={j}
                onClick={(id) =>
                  window.dispatchEvent(new CustomEvent("riko:open-job", { detail: id }))
                }
              />
            ))}
          </div>
        </section>
      )}

      {/* ─── 5. Ask Riko inline strip ─── */}
      <section
        className="rounded-lg p-3 flex items-center gap-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <Sparkles size={14} style={{ color: "var(--text-3)", flexShrink: 0 }} />
        <input
          value={askValue}
          onChange={(e) => setAskValue(e.target.value)}
          placeholder={`Ask Riko anything — try "run MIS for May" or "what's my cash position?"`}
          className="flex-1 text-[12px] bg-transparent outline-none"
          style={{ color: "var(--text-1)" }}
          onKeyDown={(e) => {
            if (e.key === "Enter") handleAsk();
          }}
        />
        <button
          onClick={handleAsk}
          disabled={!askValue.trim()}
          className="flex items-center justify-center w-7 h-7 rounded-md cursor-pointer disabled:opacity-40"
          style={{ background: "var(--text-1)", color: "var(--bg-surface)" }}
          aria-label="Send"
        >
          <Send size={12} />
        </button>
      </section>

      {/* Subtle footer attribution */}
      <p className="text-[10px] italic text-center pt-2" style={{ color: "var(--text-4)" }}>
        Viewing as {roleConfig.icon} {roleConfig.name} · Riko does accounting.
      </p>
    </motion.div>
  );
}

export default TodayScreen;
