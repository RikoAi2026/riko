"use client";

/* ═══════════════════════════════════════════════════════════════
   ChatFinancingFlow — the working-capital nudge → bill-discounting offer.

   Self-contained inline chat widget (rendered inside a Riko message):
     nudge  → Riko flags the WC gap, offers to chase + explore financing
     offer  → tap "explore financing" reveals the LendingOfferCard
     opened → tap the CTA opens the global FinancingLeadModal

   The offer is derived from the founder's OWN books — the largest overdue
   receivable pulled live via useOutstandingData() (the same Tally-backed
   layer the Outstanding panel uses). No figures are fabricated: when there
   is no qualifying overdue receivable (or live data isn't connected), the
   funnel shows an honest "nothing to finance right now" state instead of a
   canned offer.
   ═══════════════════════════════════════════════════════════════ */

import { useState, useMemo } from "react";
import { TrendingDown, ArrowRight, PhoneCall, Check } from "lucide-react";
import { LendingOfferCard, type LendingOffer } from "@/components/banking/lending-offer-card";
import { useOutstandingData } from "@/lib/outstanding-live";

/** 85% advance is the standard bill-discounting head-room; the rate/terms are
 *  indicative product terms (stated as such), not a figure about the company. */
const ADVANCE_RATE = 0.85;

/** Compact ₹ formatter — Cr / L / plain, matching the rest of chat. */
function fmtINR(n: number): string {
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2)}Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(1)}L`;
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

function toast(msg: string) {
  try { window.dispatchEvent(new CustomEvent("riko:toast", { detail: msg })); } catch { /* ignore */ }
}

export function ChatFinancingFlow() {
  const [stage, setStage] = useState<"nudge" | "offer" | "opened">("nudge");
  const accent = "var(--banking)";
  const { receivables, loading } = useOutstandingData();

  // The largest overdue receivable is the financeable signal. `receivables` is
  // already sorted descending by amount; require a positive, past-due balance.
  const top = useMemo(
    () => receivables.find((r) => r.amount > 0 && r.days > 0) ?? null,
    [receivables],
  );

  // Total value sitting in overdue receivables — drives the nudge line.
  const totalOverdue = useMemo(
    () => receivables.filter((r) => r.days > 0).reduce((s, r) => s + r.amount, 0),
    [receivables],
  );

  // Offer built entirely from the real receivable — no hardcoded party/amount.
  const offer: LendingOffer | null = useMemo(() => {
    if (!top) return null;
    const advance = top.amount * ADVANCE_RATE;
    const billsNote = top.bills ? ` · ${top.bills} open bill${top.bills === 1 ? "" : "s"}` : "";
    return {
      signal: `${fmtINR(top.amount)} receivable from ${top.name} · ${top.days} days overdue${billsNote}`,
      instrument: "Bill Discounting (ICICI)",
      indicativeHeadline: `Unlock ~${fmtINR(advance)} now`,
      indicativeSub: "~10.5% p.a. · indicative · subject to ICICI review",
      eligibilityNote: `Eligibility rests on ${top.name}'s credit as the buyer, not your P&L — so this can clear even with tight cash.`,
      computedNote: `Computed from your own party ledger — ${Math.round(ADVANCE_RATE * 100)}% advance on a ${fmtINR(top.amount)} outstanding receivable from ${top.name}.`,
      ctaLabel: "Check eligibility with ICICI",
    };
  }, [top]);

  const openLead = () => {
    window.dispatchEvent(new CustomEvent("riko:open-financing-lead"));
    setStage("opened");
  };

  // Live fetch still in flight — show the frame without any numbers yet.
  if (loading && !top) {
    return (
      <div className="rounded-lg px-3.5 py-3" style={{ maxWidth: 420, background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        <div className="flex items-center gap-1.5 mb-1.5">
          <TrendingDown size={13} style={{ color: "var(--orange)" }} />
          <span className="text-[12px] font-bold uppercase tracking-wider" style={{ color: "var(--orange)" }}>
            Working capital
          </span>
        </div>
        <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--text-3)" }}>
          Checking your outstanding receivables…
        </p>
      </div>
    );
  }

  // No qualifying overdue receivable (or live data not connected) — be honest
  // rather than show a fabricated offer.
  if (!top) {
    return (
      <div className="rounded-lg px-3.5 py-3" style={{ maxWidth: 420, background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        <div className="flex items-center gap-1.5 mb-1.5">
          <TrendingDown size={13} style={{ color: "var(--orange)" }} />
          <span className="text-[12px] font-bold uppercase tracking-wider" style={{ color: "var(--orange)" }}>
            Working capital
          </span>
        </div>
        <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--text-1)" }}>
          I don&apos;t see an overdue receivable large enough to finance right now. When a big invoice ages past its terms, I&apos;ll flag it here and can explore bill discounting against it.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3" style={{ maxWidth: 420 }}>
      {/* Proactive nudge — figures pulled from live receivables */}
      <div className="rounded-lg px-3.5 py-3" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        <div className="flex items-center gap-1.5 mb-1.5">
          <TrendingDown size={13} style={{ color: "var(--orange)" }} />
          <span className="text-[12px] font-bold uppercase tracking-wider" style={{ color: "var(--orange)" }}>
            Working-capital gap
          </span>
        </div>
        <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--text-1)" }}>
          {fmtINR(totalOverdue)} is stuck in overdue receivables — your largest is {fmtINR(top.amount)} from {top.name} ({top.days} days past due). Want me to chase the top parties — and explore financing to bridge the gap?
        </p>

        {stage === "nudge" && (
          <div className="flex items-center gap-2 mt-3 flex-wrap">
            <button
              onClick={() => setStage("offer")}
              className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-md cursor-pointer"
              style={{ background: accent, color: "#fff" }}
            >
              Explore financing
              <ArrowRight size={13} />
            </button>
            <button
              onClick={() => toast("Queued reminders for the top overdue parties")}
              className="flex items-center gap-1.5 text-[12px] font-medium px-3 py-1.5 rounded-md cursor-pointer"
              style={{ color: "var(--text-2)", border: "1px solid var(--border)", background: "var(--bg-primary)" }}
            >
              <PhoneCall size={12} />
              Chase overdue
            </button>
          </div>
        )}
      </div>

      {/* Offer card — appears after "explore financing" */}
      {(stage === "offer" || stage === "opened") && offer && (
        <LendingOfferCard offer={offer} onCta={openLead} />
      )}

      {/* Opened confirmation */}
      {stage === "opened" && (
        <button
          onClick={() => window.dispatchEvent(new CustomEvent("riko:open-financing-lead"))}
          className="flex items-center gap-1.5 text-[12px] font-medium self-start cursor-pointer"
          style={{ color: accent }}
        >
          <Check size={12} />
          Opened your ICICI eligibility check · reopen
        </button>
      )}
    </div>
  );
}
