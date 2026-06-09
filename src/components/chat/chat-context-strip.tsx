"use client";

/* ═══════════════════════════════════════════════════════════════
   ChatContextStrip — the "Riko knows this company + remembers"
   signal above the chat thread. A compact company line + a
   "What Riko remembers" popover (illustrative, sample data).
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { Brain, ChevronDown, Building2, History } from "lucide-react";
import { useCompany } from "@/lib/company-context";

/** Mock memory — illustrative of what a persistent agent would retain. */
const MEMORY: { label: string; items: string[] }[] = [
  {
    label: "Profile",
    items: ["D2C skincare · FY 2024-25", "Revenue ₹9.25Cr · EBITDA −₹20.4L · runway ~24 days"],
  },
  {
    label: "Knows your books",
    items: [
      "47 parties · top buyers Amazon 31% + Nykaa 24%",
      "ICICI CC/OD ····4021 · ₹2Cr limit · DP ₹1.82Cr",
      "32 SKUs across 2 godowns · ledger + HSN mappings",
    ],
  },
  {
    label: "Recent",
    items: [
      "Ran Monthly MIS, CC/OD statement & GSTR-2B this week",
      "Flagged ₹38L book debt aging past 90 days",
    ],
  },
  {
    label: "Prefers",
    items: ["Hinglish nudges · WhatsApp reminders", "Amounts in lakhs / crores"],
  },
];

export function ChatContextStrip({ onOpenHistory }: { onOpenHistory?: () => void }) {
  const { current: COMPANY } = useCompany();
  const [open, setOpen] = useState(false);

  // Esc closes the memory popover (click-away handles outside clicks).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div
      className="relative flex items-center justify-between gap-2 px-4 py-1.5 flex-shrink-0"
      style={{ borderBottom: "1px solid var(--border)", background: "var(--bg-surface)" }}
    >
      <div className="flex items-center gap-2 min-w-0">
        {onOpenHistory && (
          <button
            onClick={onOpenHistory}
            title="Chats"
            className="lg:hidden inline-flex p-1 rounded cursor-pointer flex-shrink-0"
            style={{ color: "var(--text-3)" }}
          >
            <History size={15} />
          </button>
        )}
        <Building2 size={13} style={{ color: "var(--green)", flexShrink: 0 }} />
        <span className="text-[11.5px] font-semibold truncate" style={{ color: "var(--text-1)" }}>
          {COMPANY.shortName}
        </span>
        <span className="text-[11px] hidden sm:inline truncate" style={{ color: "var(--text-3)" }}>
          · {COMPANY.fy} · reads your Tally + GST
        </span>
      </div>

      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-md cursor-pointer flex-shrink-0 transition-opacity hover:opacity-90"
        style={{ color: "var(--green)", background: "color-mix(in srgb, var(--green) 12%, transparent)" }}
        aria-expanded={open}
      >
        <Brain size={12} />
        <span className="hidden sm:inline">What Riko remembers</span>
        <span className="sm:hidden">Memory</span>
        <ChevronDown size={11} />
      </button>

      {open && (
        <>
          {/* click-away */}
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            className="absolute right-3 top-[42px] z-50 w-[300px] max-w-[90vw] rounded-xl p-3 shadow-lg"
            style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
          >
            <div className="flex items-center gap-1.5 mb-2">
              <Brain size={13} style={{ color: "var(--green)" }} />
              <span className="text-[12px] font-bold" style={{ color: "var(--text-1)" }}>
                What Riko remembers about {COMPANY.shortName}
              </span>
            </div>
            <div className="flex flex-col gap-2.5">
              {MEMORY.map((sec) => (
                <div key={sec.label}>
                  <div
                    className="text-[9.5px] font-semibold uppercase tracking-wider mb-1"
                    style={{ color: "var(--text-4)" }}
                  >
                    {sec.label}
                  </div>
                  <ul className="flex flex-col gap-0.5">
                    {sec.items.map((it, i) => (
                      <li key={i} className="text-[11.5px] leading-snug" style={{ color: "var(--text-2)" }}>
                        {it}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <p className="text-[10px] mt-2.5 pt-2" style={{ color: "var(--text-4)", borderTop: "1px solid var(--border)" }}>
              Illustrative · learned from your consented Tally + GST, local to this demo.
            </p>
          </div>
        </>
      )}
    </div>
  );
}
