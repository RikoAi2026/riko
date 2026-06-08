"use client";

/* ═══════════════════════════════════════════════════════════════
   ChatFinancingFlow — the proactive working-capital nudge → offer.

   Self-contained inline chat widget (rendered inside a Riko message):
     nudge  → Riko flags the WC gap, offers to chase + explore financing
     offer  → tap "explore financing" reveals the LendingOfferCard
     opened → tap the CTA opens the global FinancingLeadModal

   The offer is a buyer-backed bill-discounting proposal on the Amazon
   receivable — see banking-demo.ts for the coherent numbers.
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import { motion } from "framer-motion";
import { TrendingDown, ArrowRight, PhoneCall, Check } from "lucide-react";
import { LendingOfferCard, type LendingOffer } from "@/components/banking/lending-offer-card";

const AMAZON_OFFER: LendingOffer = {
  signal: "₹18L receivable from Amazon · 60-day terms (due 11 Jul)",
  instrument: "ICICI Bill Discounting",
  indicativeHeadline: "Unlock ~₹15.3L now",
  indicativeSub: "~10.5% p.a. · 60 days · subject to ICICI review",
  eligibilityNote:
    "Eligibility is based on Amazon's credit (blue-chip buyer), not your P&L — so this clears even with tight cash and negative EBITDA.",
  computedNote:
    "Computed from your own invoice, GST e-invoice and Amazon party ledger — 85% advance on a verified ₹18L receivable.",
  ctaLabel: "Check eligibility with ICICI",
};

function toast(msg: string) {
  try { window.dispatchEvent(new CustomEvent("riko:toast", { detail: msg })); } catch { /* ignore */ }
}

export function ChatFinancingFlow() {
  const [stage, setStage] = useState<"nudge" | "offer" | "opened">("nudge");
  const accent = "var(--banking)";

  const openLead = () => {
    window.dispatchEvent(new CustomEvent("riko:open-financing-lead"));
    setStage("opened");
  };

  return (
    <div className="flex flex-col gap-3" style={{ maxWidth: 420 }}>
      {/* Proactive nudge — always shown */}
      <div className="rounded-lg px-3.5 py-3" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        <div className="flex items-center gap-1.5 mb-1.5">
          <TrendingDown size={13} style={{ color: "var(--orange)" }} />
          <span className="text-[9.5px] font-bold uppercase tracking-wider" style={{ color: "var(--orange)" }}>
            Working-capital gap
          </span>
        </div>
        <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--text-1)" }}>
          ₹45L is stuck in receivables over 60 days, and ₹30L of payables are due in 15. Want me to chase the top 5 — and explore financing to bridge the gap?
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
              onClick={() => toast("Queued reminders for the top 5 overdue parties")}
              className="flex items-center gap-1.5 text-[12px] font-medium px-3 py-1.5 rounded-md cursor-pointer"
              style={{ color: "var(--text-2)", border: "1px solid var(--border)", background: "var(--bg-primary)" }}
            >
              <PhoneCall size={12} />
              Chase top 5
            </button>
          </div>
        )}
      </div>

      {/* Offer card — appears after "explore financing" */}
      {(stage === "offer" || stage === "opened") && (
        <LendingOfferCard offer={AMAZON_OFFER} onCta={openLead} />
      )}

      {/* Opened confirmation */}
      {stage === "opened" && (
        <button
          onClick={() => window.dispatchEvent(new CustomEvent("riko:open-financing-lead"))}
          className="flex items-center gap-1.5 text-[11px] font-medium self-start cursor-pointer"
          style={{ color: accent }}
        >
          <Check size={12} />
          Opened your ICICI eligibility check · reopen
        </button>
      )}
    </div>
  );
}
