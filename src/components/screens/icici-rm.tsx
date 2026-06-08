"use client";

/* ═══════════════════════════════════════════════════════════════
   ICICI Relationship Desk — the RM / credit-officer view.

   Gated to the `icici-rm` role (swaps in for the RM; never shows in
   owner view). Two surfaces:
   1. Borrower credit pack — the HONEST underwriting read on Bandra
      Soap (loss-making → weak DSCR, cautious score). Generate / open.
   2. Portfolio early-warning board — 3 of 5 accounts show stress.

   All credit figures indicative, subject to ICICI review.
   ═══════════════════════════════════════════════════════════════ */

import { motion } from "framer-motion";
import {
  Building2,
  Gauge,
  ShieldAlert,
  ArrowRight,
  Sparkles,
  FileText,
  TriangleAlert,
  CircleCheck,
  Eye,
} from "lucide-react";
import {
  CREDIT_PACK,
  PORTFOLIO_EARLY_WARNING,
  type EarlyWarningSeverity,
} from "@/lib/banking-demo";
import { spawnProcedureJob } from "@/lib/use-chat-procedure-job";

const accent = "var(--banking)";

function toast(msg: string) {
  try { window.dispatchEvent(new CustomEvent("riko:toast", { detail: msg })); } catch { /* ignore */ }
}

const TONE_COLOR: Record<string, string> = {
  good: "var(--green)",
  amber: "var(--orange)",
  bad: "var(--red)",
};

const SEV: Record<EarlyWarningSeverity, { label: string; color: string; Icon: typeof TriangleAlert }> = {
  stress: { label: "Early stress", color: "var(--red)", Icon: TriangleAlert },
  watch: { label: "Watch", color: "var(--orange)", Icon: ShieldAlert },
  stable: { label: "Stable", color: "var(--green)", Icon: CircleCheck },
};

export function ICICIDeskScreen() {
  const openPack = () =>
    window.dispatchEvent(
      new CustomEvent("riko:open-deliverable", {
        detail: { jobId: "job-icici-pack-seed", deliverableKey: "credit_pack" },
      }),
    );

  const generate = () => {
    spawnProcedureJob({ slug: "icici-credit-pack", company: "Bandra Soap", period: "FY 2024-25" });
    toast("Generating a fresh ICICI credit pack — watch it on the board");
  };

  const stressCount = PORTFOLIO_EARLY_WARNING.filter((a) => a.severity !== "stable").length;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      className="flex flex-col gap-6 max-w-5xl"
    >
      {/* Header */}
      <header
        className="rounded-xl px-4 py-3.5"
        style={{ background: "var(--banking-bg)", border: `1px solid color-mix(in srgb, ${accent} 28%, transparent)` }}
      >
        <div className="flex items-center gap-2">
          <Building2 size={18} style={{ color: accent }} />
          <h1 className="text-[18px] font-bold leading-tight" style={{ color: accent, fontFamily: "'Space Grotesk', sans-serif" }}>
            ICICI Relationship Desk
          </h1>
        </div>
        <p className="text-[11.5px] mt-1" style={{ color: "var(--text-2)" }}>
          Credit pack generator + portfolio early-warning. Indicative, subject to ICICI review.
        </p>
      </header>

      {/* ── Borrower credit pack (honest) ── */}
      <section>
        <div className="flex items-center justify-between gap-2 mb-2">
          <h2 className="text-[14px] font-bold" style={{ color: "var(--text-1)" }}>
            Credit pack · {CREDIT_PACK.borrower}
          </h2>
          <span className="text-[10px]" style={{ color: "var(--text-4)" }}>{CREDIT_PACK.basis}</span>
        </div>

        <div className="rounded-xl overflow-hidden" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
          {/* Risk score band */}
          <div className="flex items-center gap-3 px-4 py-3" style={{ borderBottom: "1px solid var(--border)" }}>
            <Gauge size={22} style={{ color: "var(--orange)", flexShrink: 0 }} />
            <div className="flex-1 min-w-0">
              <div className="flex items-baseline gap-2">
                <span className="text-[22px] font-bold tabular-nums" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>
                  {CREDIT_PACK.score.total}<span className="text-[13px]" style={{ color: "var(--text-4)" }}> / 100</span>
                </span>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ color: "var(--orange)", background: "var(--yellow-bg)" }}>
                  {CREDIT_PACK.score.grade}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 rounded-full overflow-hidden" style={{ background: "var(--bg-hover)" }}>
                <div className="h-full rounded-full" style={{ width: `${CREDIT_PACK.score.total}%`, background: "var(--orange)" }} />
              </div>
              <p className="text-[9.5px] mt-1" style={{ color: "var(--text-4)" }}>Higher = safer. Deterministic weighted model — components in the pack.</p>
            </div>
          </div>

          {/* Ratios grid */}
          <div className="grid grid-cols-2 gap-px" style={{ background: "var(--border)" }}>
            {CREDIT_PACK.ratios.map((r) => (
              <div key={r.label} className="px-3 py-2.5" style={{ background: "var(--bg-surface)" }}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[10.5px]" style={{ color: "var(--text-3)" }}>{r.label}</span>
                  <span className="text-[13px] font-bold tabular-nums" style={{ color: TONE_COLOR[r.tone], fontFamily: "'Space Grotesk', sans-serif" }}>{r.value}</span>
                </div>
                <p className="text-[9.5px] mt-0.5 leading-snug" style={{ color: "var(--text-4)" }}>{r.note}</p>
              </div>
            ))}
          </div>

          {/* Recon + concentration */}
          <div className="px-4 py-3 flex flex-col gap-2" style={{ borderTop: "1px solid var(--border)" }}>
            <p className="text-[11px]" style={{ color: "var(--text-2)" }}><strong>GST vs books:</strong> {CREDIT_PACK.recon.gstVsBooks}</p>
            <p className="text-[11px]" style={{ color: "var(--text-2)" }}><strong>Bank vs books:</strong> {CREDIT_PACK.recon.bankVsBooks}</p>
            <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
              {CREDIT_PACK.concentration.rows.map((c) => (
                <span key={c.name} className="text-[10px] font-medium px-2 py-0.5 rounded-full" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-2)" }}>
                  {c.name} · {c.pct}%
                </span>
              ))}
            </div>
            <p className="text-[10px] italic" style={{ color: "var(--text-4)" }}>{CREDIT_PACK.concentration.note}</p>
          </div>

          {/* Recommendation */}
          <div className="px-4 py-3 flex items-start gap-2" style={{ borderTop: "1px solid var(--border)", background: "color-mix(in srgb, var(--banking) 6%, transparent)" }}>
            <ShieldAlert size={14} style={{ color: accent, flexShrink: 0, marginTop: 1 }} />
            <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>
              <strong>Riko&apos;s read:</strong> {CREDIT_PACK.recommendation}
            </p>
          </div>

          {/* Actions */}
          <div className="px-4 py-3 flex items-center gap-2 flex-wrap" style={{ borderTop: "1px solid var(--border)" }}>
            <button onClick={openPack} className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-2 rounded-md cursor-pointer" style={{ background: accent, color: "#fff" }}>
              <FileText size={13} /> Open credit pack
            </button>
            <button onClick={generate} className="flex items-center gap-1.5 text-[12px] font-medium px-3 py-2 rounded-md cursor-pointer" style={{ color: "var(--text-1)", border: "1px solid var(--border)", background: "var(--bg-primary)" }}>
              <Sparkles size={12} /> Generate fresh
            </button>
          </div>
        </div>
      </section>

      {/* ── Portfolio early-warning board ── */}
      <section>
        <div className="flex items-center justify-between gap-2 mb-2">
          <h2 className="text-[14px] font-bold" style={{ color: "var(--text-1)" }}>Portfolio early-warning</h2>
          <span className="flex items-center gap-1 text-[10.5px] font-semibold px-2 py-0.5 rounded-full" style={{ color: "var(--red)", background: "var(--red-bg)" }}>
            <TriangleAlert size={11} /> {stressCount} of {PORTFOLIO_EARLY_WARNING.length} show early stress
          </span>
        </div>

        <div className="flex flex-col gap-2">
          {PORTFOLIO_EARLY_WARNING.map((a) => {
            const sev = SEV[a.severity];
            return (
              <div key={a.name} className="rounded-lg px-3.5 py-3" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", borderLeft: `3px solid ${sev.color}` }}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[13px] font-bold leading-tight" style={{ color: "var(--text-1)" }}>{a.name}</p>
                    <p className="text-[10px]" style={{ color: "var(--text-4)" }}>{a.sector} · {a.exposure}</p>
                  </div>
                  <span className="flex items-center gap-1 text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded flex-shrink-0" style={{ color: sev.color, background: `color-mix(in srgb, ${sev.color} 12%, transparent)` }}>
                    <sev.Icon size={10} /> {sev.label}
                  </span>
                </div>
                <p className="text-[11.5px] mt-1.5 leading-relaxed" style={{ color: "var(--text-2)" }}>{a.signal}</p>
                <div className="flex items-center justify-between gap-2 mt-1.5">
                  <span className="flex items-center gap-1 text-[10.5px] font-medium" style={{ color: accent }}>
                    <ArrowRight size={11} /> {a.action}
                  </span>
                  <span className="text-[9.5px] tabular-nums" style={{ color: "var(--text-4)" }}>DP {a.utilisation}% used</span>
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-1.5 mt-3 text-[10px]" style={{ color: "var(--text-4)" }}>
          <Eye size={11} /> Banking-side view · Riko reads the client&apos;s consented Tally + GST. Indicative, subject to ICICI review.
        </div>
      </section>
    </motion.div>
  );
}
