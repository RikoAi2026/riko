"use client";

/* ═══════════════════════════════════════════════════════════════
   ReasoningEntryCard — a proposed/posted voucher shown the way Ramp
   Stack shows drafted entries: a plain-English title, the one-line
   "why" tied to the source, an expandable balanced Dr/Cr table, and a
   Post / Remove / View-in-Tally control trio (reversible once posted).

   Ramp-informed (Addendum I, item 3). Mockup-only: controls flip local
   state and emit a riko:toast. Maker ≠ checker is honoured via the
   optional canPost gate (callers pass the RBAC result).
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import {
  ChevronRight,
  ArrowRight,
  RotateCcw,
  ExternalLink,
  Trash2,
  Loader2,
} from "lucide-react";
import type { LedgerImpact } from "@/lib/data";

export interface ReasoningEntryCardProps {
  /** Plain-English title, e.g. "Receipt voucher · Nykaa E-Retail". */
  title: string;
  /** One-line reasoning tied to the source doc. */
  why?: string;
  /** Balanced double-entry lines. */
  impact: LedgerImpact[];
  /** Starting lifecycle state. */
  status?: "draft" | "posted";
  /** Voucher number shown once posted. */
  voucherNo?: string;
  /** RBAC gate. When false, Post is disabled (needs approval first). */
  canPost?: boolean;
  /** Called when Post is confirmed — in place of the default toast.
   *  Used to stage a pending Entry for review (post -> Entries queue). */
  onPost?: () => void;
  defaultOpen?: boolean;
}

const fmt = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const toast = (msg: string) => {
  try {
    window.dispatchEvent(new CustomEvent("riko:toast", { detail: msg }));
  } catch {
    /* ignore */
  }
};

export function ReasoningEntryCard({
  title,
  why,
  impact,
  status = "draft",
  voucherNo,
  canPost = true,
  onPost,
  defaultOpen = false,
}: ReasoningEntryCardProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [posted, setPosted] = useState(status === "posted");
  const [posting, setPosting] = useState(false);

  const drTotal = impact.reduce((a, l) => a + (l.debit ?? 0), 0);
  const crTotal = impact.reduce((a, l) => a + (l.credit ?? 0), 0);
  const balanced = Math.round(drTotal) === Math.round(crTotal);
  const stateColor = posted ? "var(--green)" : "var(--orange)";

  return (
    <div
      className="rounded-md overflow-hidden"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-start gap-2 px-3 py-2.5 text-left cursor-pointer"
      >
        <ChevronRight
          size={14}
          style={{
            color: "var(--text-4)",
            transform: open ? "rotate(90deg)" : "none",
            transition: "transform 150ms",
            marginTop: 2,
            flexShrink: 0,
          }}
        />
        <div className="flex-1 min-w-0">
          <p
            className="text-[12px] font-semibold leading-snug"
            style={{ color: "var(--text-1)" }}
          >
            {title}
          </p>
          {why && (
            <p
              className="text-[10.5px] mt-0.5 leading-snug"
              style={{ color: "var(--text-3)" }}
            >
              {why}
            </p>
          )}
        </div>
        <span
          className="text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full flex-shrink-0"
          style={{
            color: stateColor,
            background: `color-mix(in srgb, ${stateColor} 12%, transparent)`,
          }}
        >
          {posted ? "Posted" : "Draft"}
        </span>
      </button>

      {open && (
        <div className="px-3 pb-3" style={{ borderTop: "1px solid var(--border)" }}>
          <table
            className="w-full text-[11px] mt-2"
            style={{ borderCollapse: "collapse" }}
          >
            <thead>
              <tr style={{ color: "var(--text-4)" }}>
                <th className="text-left font-medium py-1">Ledger</th>
                <th className="text-right font-medium py-1">Debit</th>
                <th className="text-right font-medium py-1">Credit</th>
              </tr>
            </thead>
            <tbody>
              {impact.map((l, i) => (
                <tr
                  key={i}
                  style={{ borderTop: "1px solid var(--border)", color: "var(--text-2)" }}
                >
                  <td className="py-1 pr-2">{l.ledger}</td>
                  <td className="py-1 text-right tabular-nums">
                    {l.debit ? fmt(l.debit) : ""}
                  </td>
                  <td className="py-1 text-right tabular-nums">
                    {l.credit ? fmt(l.credit) : ""}
                  </td>
                </tr>
              ))}
              <tr
                style={{
                  borderTop: "1px solid var(--border)",
                  color: balanced ? "var(--text-1)" : "var(--red)",
                  fontWeight: 600,
                }}
              >
                <td className="py-1 pr-2">{balanced ? "Balanced" : "Out of balance"}</td>
                <td className="py-1 text-right tabular-nums">{fmt(drTotal)}</td>
                <td className="py-1 text-right tabular-nums">{fmt(crTotal)}</td>
              </tr>
            </tbody>
          </table>

          <div className="flex items-center gap-2 mt-3">
            {!posted ? (
              <>
                <button
                  onClick={() => {
                    if (posting) return;
                    if (!canPost) {
                      toast("Needs approval before it can post (maker ≠ checker)");
                      return;
                    }
                    setPosting(true);
                    window.setTimeout(() => {
                      setPosting(false);
                      setPosted(true);
                      if (onPost) onPost();
                      else toast(`Posted ${voucherNo ?? "voucher"} to Tally`);
                    }, 700);
                  }}
                  disabled={!canPost || posting}
                  className="flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-md cursor-pointer"
                  style={{
                    background: canPost ? "var(--green)" : "var(--bg-hover)",
                    color: canPost ? "#fff" : "var(--text-4)",
                    cursor: canPost && !posting ? "pointer" : "not-allowed",
                    opacity: posting ? 0.85 : 1,
                  }}
                >
                  {posting ? (
                    <>
                      <Loader2 size={11} className="animate-spin" />
                      Posting…
                    </>
                  ) : (
                    <>
                      Post to Tally
                      <ArrowRight size={11} />
                    </>
                  )}
                </button>
                {!posting && (
                  <button
                    onClick={() => toast("Removed from drafts")}
                    className="flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-md cursor-pointer"
                    style={{ color: "var(--text-3)", border: "1px solid var(--border)" }}
                  >
                    <Trash2 size={11} />
                    Remove
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  onClick={() => {
                    setPosted(false);
                    toast("Reversed in Tally");
                  }}
                  className="flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-md cursor-pointer"
                  style={{
                    color: "var(--red)",
                    border: "1px solid color-mix(in srgb, var(--red) 30%, transparent)",
                  }}
                >
                  <RotateCcw size={11} />
                  Remove from Tally
                </button>
                <button
                  onClick={() => toast("Opening in Tally…")}
                  className="flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-md cursor-pointer"
                  style={{ color: "var(--text-3)", border: "1px solid var(--border)" }}
                >
                  View in Tally
                  <ExternalLink size={10} />
                </button>
                {voucherNo && (
                  <span
                    className="text-[10px] tabular-nums ml-auto"
                    style={{ color: "var(--text-4)" }}
                  >
                    {voucherNo}
                  </span>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
