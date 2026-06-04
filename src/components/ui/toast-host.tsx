"use client";

/* ═══════════════════════════════════════════════════════════════
   ToastHost — global listener for `riko:toast` events.

   Many surfaces dispatch window CustomEvent("riko:toast", { detail }) —
   posting a voucher, saving a deliverable to Drive, editing a skill,
   etc. This is the single place that renders them as transient toasts.
   Mounted once in page.tsx, above the panes (z-200) so a toast fired
   from inside a slide-over still shows.

   detail may be a string, or { message, tone? }.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2 } from "lucide-react";

interface ToastMsg {
  id: number;
  text: string;
}

export function ToastHost() {
  const [toasts, setToasts] = useState<ToastMsg[]>([]);

  useEffect(() => {
    let seq = 0;
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      const text =
        typeof detail === "string"
          ? detail
          : detail && typeof detail === "object" && "message" in detail
          ? String((detail as { message: unknown }).message)
          : "";
      if (!text) return;
      const id = ++seq;
      setToasts((t) => [...t.slice(-2), { id, text }]); // keep at most 3
      window.setTimeout(
        () => setToasts((t) => t.filter((x) => x.id !== id)),
        2800,
      );
    };
    window.addEventListener("riko:toast", onToast as EventListener);
    return () => window.removeEventListener("riko:toast", onToast as EventListener);
  }, []);

  return (
    <div
      className="fixed left-1/2 -translate-x-1/2 bottom-[84px] md:bottom-6 z-[200] flex flex-col items-center gap-2 pointer-events-none px-4 w-full max-w-md"
      aria-live="polite"
      aria-atomic="false"
    >
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ duration: 0.2 }}
            className="flex items-center gap-2 rounded-lg px-3.5 py-2.5 pointer-events-auto w-full"
            style={{
              background: "var(--bg-surface)",
              border: "1px solid var(--border)",
              boxShadow: "0 12px 32px rgba(0,0,0,0.35)",
            }}
          >
            <CheckCircle2 size={15} style={{ color: "var(--green)", flexShrink: 0 }} />
            <span className="text-[12px] leading-snug" style={{ color: "var(--text-1)" }}>
              {t.text}
            </span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
