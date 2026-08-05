"use client";

/* ═══════════════════════════════════════════════════════════════
   RunDropdown — Addendum D / Phase 4, generalised for Addendum E.

   Per-row Run trigger that opens a menu of light + heavy
   procedures Riko can run for a specific entity (party / vendor /
   deductee / SKU / bank entry / voucher / report).

   Each option dispatches `riko:ask-riko` with a synthesised
   command via its onClick — chat picks it up and routes to the
   appropriate ChatProcedureLaunch card (or for "Explain this X"
   options, the analytical exchange renderer).

   Originally lived inline in outstandings.tsx; extracted here
   when the pattern landed on 4 more screens (GST, TDS, Bank
   Recon, Day Book) per Addendum E.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useRef, useState, type ComponentType, type CSSProperties } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Sparkles, ChevronDown } from "lucide-react";

export interface RunDropdownOption {
  /** Lucide icon component (or any component matching {size, style}). */
  icon: ComponentType<{ size?: number; style?: CSSProperties }>;
  label: string;
  /** Smaller second-line copy. Usually the carrier text describing what runs. */
  sub: string;
  onClick: () => void;
}

interface RunDropdownProps {
  /** Display name of the entity this dropdown acts on (party / vendor /
   *  invoice / etc). Used in the trigger title attribute + the menu
   *  header. */
  entityName: string;
  /** Override the menu header (defaults to "Run for {entityName}"). */
  menuTitle?: string;
  /** Options to render in the menu. Each fires its own onClick. */
  options: RunDropdownOption[];
  /** Override the trigger label (defaults to "Run"). Useful when the
   *  entity is a voucher and "Ask" reads better than "Run". */
  triggerLabel?: string;
  /** Override accent colour for the trigger pill. Defaults to green. */
  accentColor?: string;
  /** Optional gate run when the trigger is clicked. Return true to SUPPRESS the
   *  menu (the interceptor handled the click — e.g. a locked account opened the
   *  upgrade paywall instead). Returning false/undefined opens the menu as usual. */
  interceptOpen?: () => boolean;
}

export function RunDropdown({
  entityName,
  menuTitle,
  options,
  triggerLabel = "Run",
  accentColor = "var(--green)",
  interceptOpen,
}: RunDropdownProps) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  /* Close on outside click + Escape. */
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!wrapperRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrapperRef} className="relative inline-block">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          // A gate (e.g. subscription lock) may claim the click — if it does,
          // don't open the menu.
          if (!open && interceptOpen?.()) return;
          setOpen((v) => !v);
        }}
        className="inline-flex items-center gap-1 text-[12px] font-semibold px-2 py-1 rounded-md transition-all cursor-pointer"
        style={{
          color: accentColor,
          background: `color-mix(in srgb, ${accentColor} 10%, transparent)`,
          border: `1px solid color-mix(in srgb, ${accentColor} 28%, transparent)`,
        }}
        title={`Run a Riko skill for ${entityName}`}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Sparkles size={11} />
        {triggerLabel}
        <ChevronDown size={10} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.12 }}
            role="menu"
            className="absolute right-0 mt-1 z-30 rounded-md overflow-hidden"
            style={{
              background: "var(--bg-surface)",
              border: "1px solid var(--border)",
              boxShadow: "0 8px 24px rgba(0,0,0,0.18)",
              minWidth: 260,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="px-3 py-2"
              style={{
                borderBottom: "1px solid var(--border)",
                background: `color-mix(in srgb, ${accentColor} 4%, transparent)`,
              }}
            >
              <p
                className="text-[12px] uppercase tracking-wider font-bold"
                style={{ color: "var(--text-4)" }}
              >
                {menuTitle ?? `Run for ${entityName}`}
              </p>
            </div>
            {options.map((o, i) => {
              const Icon = o.icon;
              return (
                <button
                  key={i}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    o.onClick();
                    setOpen(false);
                  }}
                  className="w-full flex items-start gap-2 px-3 py-2 text-left cursor-pointer transition-colors"
                  style={{ background: "transparent" }}
                  onMouseEnter={(e) => {
                    (e.currentTarget as HTMLElement).style.background =
                      "var(--bg-hover)";
                  }}
                  onMouseLeave={(e) => {
                    (e.currentTarget as HTMLElement).style.background =
                      "transparent";
                  }}
                >
                  <Icon
                    size={13}
                    style={{
                      color: "var(--text-3)",
                      marginTop: 2,
                      flexShrink: 0,
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <p
                      className="text-[12px] font-semibold leading-tight"
                      style={{ color: "var(--text-1)" }}
                    >
                      {o.label}
                    </p>
                    <p
                      className="text-[12px] mt-0.5"
                      style={{ color: "var(--text-4)" }}
                    >
                      {o.sub}
                    </p>
                  </div>
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Convenience helper: dispatch riko:ask-riko with a question string. */
export function askRiko(question: string) {
  window.dispatchEvent(
    new CustomEvent("riko:ask-riko", { detail: question }),
  );
}
