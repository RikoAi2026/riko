"use client";

/* ═══════════════════════════════════════════════════════════════
   FinancingLeadModal — the pre-filled ICICI eligibility / lead screen.

   Mounted once, globally (page.tsx), and opened by a
   `riko:open-financing-lead` CustomEvent from the chat offer card.
   Everything is pre-populated from the founder's own Tally + GST +
   ledger data. Honesty: this stages a consented lead — it does NOT
   submit a real application. All figures indicative, subject to ICICI
   review.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, ShieldCheck, FileText, Building2, Database, Check } from "lucide-react";
import {
  AMAZON_INVOICE,
  BILL_DISCOUNTING,
  DATA_SHARED_WITH_ICICI,
  fmtINR,
} from "@/lib/banking-demo";

function toast(msg: string) {
  try {
    window.dispatchEvent(new CustomEvent("riko:toast", { detail: msg }));
  } catch {
    /* ignore */
  }
}

const accent = "var(--banking)";

/** One label/value row. */
function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5" style={{ borderBottom: "1px solid var(--border)" }}>
      <span className="text-[11px] flex-shrink-0" style={{ color: "var(--text-3)" }}>{label}</span>
      <span
        className="text-[11.5px] font-semibold text-right"
        style={{ color: "var(--text-1)", fontFamily: mono ? "'Space Grotesk', sans-serif" : undefined }}
      >
        {value}
      </span>
    </div>
  );
}

export function FinancingLeadModal() {
  const [open, setOpen] = useState(false);
  const [consent, setConsent] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    const handler = () => {
      setConsent(false);
      setSubmitted(false);
      setOpen(true);
    };
    window.addEventListener("riko:open-financing-lead", handler);
    return () => window.removeEventListener("riko:open-financing-lead", handler);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    if (open) window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const submit = () => {
    if (!consent) return;
    setSubmitted(true);
    toast("Sent to ICICI · RM will review your eligibility (indicative)");
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-4"
          style={{ background: "rgba(0,0,0,0.72)" }}
          onClick={() => setOpen(false)}
        >
          <motion.div
            initial={{ y: 24, opacity: 0.6 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ type: "tween", duration: 0.22 }}
            className="w-full sm:max-w-[460px] flex flex-col rounded-t-2xl sm:rounded-2xl overflow-hidden"
            style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", maxHeight: "94dvh" }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div
              className="flex items-center justify-between gap-2 px-4 pt-4 pb-3 flex-shrink-0"
              style={{ background: "var(--banking-bg)", borderBottom: `1px solid color-mix(in srgb, ${accent} 25%, transparent)` }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Building2 size={16} style={{ color: accent, flexShrink: 0 }} />
                <div className="min-w-0">
                  <h2 className="text-[14px] font-bold leading-tight" style={{ color: accent, fontFamily: "'Space Grotesk', sans-serif" }}>
                    ICICI Bill Discounting
                  </h2>
                  <p className="text-[10.5px]" style={{ color: "var(--text-3)" }}>Eligibility check · pre-filled from your books</p>
                </div>
              </div>
              <button onClick={() => setOpen(false)} className="p-1 rounded-md cursor-pointer flex-shrink-0" style={{ color: "var(--text-3)" }} aria-label="Close">
                <X size={18} />
              </button>
            </div>

            {/* Scrollable body */}
            <div className="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-3.5">
              {/* Buyer-backed nuance — the credit point */}
              <div className="flex items-start gap-2 rounded-md px-2.5 py-2" style={{ background: "color-mix(in srgb, var(--banking) 8%, transparent)" }}>
                <ShieldCheck size={14} style={{ color: accent, flexShrink: 0, marginTop: 1 }} />
                <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                  Eligibility is based on the <strong>buyer&apos;s credit (Amazon)</strong>, not Bandra Soap&apos;s P&amp;L. The advance is secured by a blue-chip receivable, so a cash-tight seller still qualifies.
                </p>
              </div>

              {/* The invoice (pre-filled) */}
              <section>
                <p className="text-[9.5px] font-bold uppercase tracking-wider mb-1.5 flex items-center gap-1.5" style={{ color: "var(--text-4)" }}>
                  <FileText size={11} /> Invoice (from Tally)
                </p>
                <div className="rounded-lg px-3 py-1" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
                  <Row label="Invoice no." value={AMAZON_INVOICE.invoiceNo} mono />
                  <Row label="Buyer" value={AMAZON_INVOICE.buyer} />
                  <Row label="Buyer GSTIN" value={AMAZON_INVOICE.buyerGstin} mono />
                  <Row label="Invoice date" value={AMAZON_INVOICE.invoiceDate} />
                  <Row label="Due date" value={`${AMAZON_INVOICE.dueDate} (${AMAZON_INVOICE.termsDays}-day terms)`} />
                  <Row label="Invoice value" value={fmtINR(AMAZON_INVOICE.amount)} mono />
                </div>
              </section>

              {/* Indicative terms (computed) */}
              <section>
                <p className="text-[9.5px] font-bold uppercase tracking-wider mb-1.5" style={{ color: "var(--text-4)" }}>
                  Indicative terms (computed from your books)
                </p>
                <div className="rounded-lg px-3 py-1" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
                  <Row label="Advance (85%)" value={fmtINR(BILL_DISCOUNTING.advanceAmount)} mono />
                  <Row label="Indicative rate" value={`${BILL_DISCOUNTING.rateAnnualPct}% p.a.`} mono />
                  <Row label="Tenor" value={`${BILL_DISCOUNTING.tenorDays} days`} />
                  <Row label="Indicative interest" value={`~${fmtINR(BILL_DISCOUNTING.indicativeInterest)}`} mono />
                </div>
              </section>

              {/* Data shared on consent */}
              <section>
                <p className="text-[9.5px] font-bold uppercase tracking-wider mb-1.5 flex items-center gap-1.5" style={{ color: "var(--text-4)" }}>
                  <Database size={11} /> Shared with ICICI on your consent
                </p>
                <ul className="flex flex-col gap-1">
                  {DATA_SHARED_WITH_ICICI.map((d, i) => (
                    <li key={i} className="flex items-start gap-2 text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                      <Check size={12} style={{ color: accent, flexShrink: 0, marginTop: 2 }} />
                      <span>{d}</span>
                    </li>
                  ))}
                </ul>
              </section>

              {/* Consent toggle */}
              <button
                onClick={() => setConsent((c) => !c)}
                disabled={submitted}
                className="flex items-start gap-2.5 rounded-md px-3 py-2.5 text-left cursor-pointer"
                style={{ background: "var(--bg-primary)", border: `1px solid ${consent ? `color-mix(in srgb, ${accent} 45%, transparent)` : "var(--border)"}` }}
              >
                <span
                  className="flex items-center justify-center rounded flex-shrink-0 mt-0.5"
                  style={{ width: 18, height: 18, background: consent ? accent : "transparent", border: `1.5px solid ${consent ? accent : "var(--text-4)"}` }}
                >
                  {consent && <Check size={12} color="#fff" />}
                </span>
                <span className="text-[11.5px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                  I consent to share the data above with ICICI Bank for this eligibility check.
                </span>
              </button>
            </div>

            {/* Footer */}
            <div className="flex-shrink-0 px-4 py-3" style={{ borderTop: "1px solid var(--border)", background: "var(--bg-surface)" }}>
              {submitted ? (
                <div className="flex items-center justify-center gap-2 py-1.5">
                  <Check size={16} style={{ color: accent }} />
                  <span className="text-[12.5px] font-semibold" style={{ color: accent }}>Sent to ICICI — RM will review</span>
                </div>
              ) : (
                <button
                  onClick={submit}
                  disabled={!consent}
                  className="flex items-center justify-center gap-1.5 text-[13px] font-semibold py-2.5 rounded-md cursor-pointer w-full"
                  style={{ background: consent ? accent : "var(--bg-hover)", color: consent ? "#fff" : "var(--text-4)" }}
                >
                  Submit to ICICI
                </button>
              )}
              <p className="text-[9.5px] italic text-center mt-2" style={{ color: "var(--text-4)" }}>
                Indicative only. Riko proposes — you approve. Data shared with ICICI on your consent.
              </p>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
