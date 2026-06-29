"use client";

/* ═══════════════════════════════════════════════════════════════
   LedgerDrillSheet — slide-in panel that wraps the shared
   LedgerStatementView. Opened when a ledger line in the P&L /
   Balance Sheet statement is tapped. The inner VoucherDetailSheet
   (z-[96]/z-[97]) stacks ABOVE this panel (z-[90]/z-[91]).
   ═══════════════════════════════════════════════════════════════ */

import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { LedgerStatementView } from "./LedgerStatementView";

interface Props {
  open: boolean;
  onClose: () => void;
  cid: number;
  ledgerName: string | null;
  group?: string | null;
  side?: string | null;
  window: { label: string; from: string; to: string };
  closing: number;
  company: string;
}

export function LedgerDrillSheet({ open, onClose, cid, ledgerName, group, side, window, closing, company }: Props) {
  return (
    <AnimatePresence>
      {open && ledgerName && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-[90]"
            style={{ background: "rgba(0,0,0,0.5)", backdropFilter: "blur(2px)" }}
            onClick={onClose}
          />
          <motion.div
            initial={{ opacity: 0, x: 32 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 32 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="fixed inset-y-0 right-0 z-[91] w-full max-w-2xl flex flex-col"
            style={{ background: "#ffffff", boxShadow: "-12px 0 40px rgba(0,0,0,0.25)" }}
          >
            {/* Header */}
            <div className="px-5 py-3 flex items-center justify-between gap-3 flex-shrink-0" style={{ borderBottom: "1px solid #e5e7eb" }}>
              <h3 className="text-sm font-bold truncate" style={{ color: "#111827" }}>Ledger statement</h3>
              <button onClick={onClose} className="p-1.5 rounded-md cursor-pointer flex-shrink-0" style={{ color: "#6b7280" }} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            {/* Body */}
            <div className="px-5 py-4 overflow-y-auto flex-1" style={{ color: "#111827" }}>
              <LedgerStatementView
                cid={cid}
                ledgerName={ledgerName}
                group={group}
                side={side}
                window={window}
                closing={closing}
                company={company}
              />
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
