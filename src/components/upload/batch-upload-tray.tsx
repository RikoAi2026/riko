"use client";

/* ═══════════════════════════════════════════════════════════════
   BatchUploadTray — the "drop a folder of bills" UX.

   Modal that opens on `riko:open-batch-tray` event. Shows the
   bulk-invoice-extraction batch as a streaming progress list:
   per-file row with status, confidence chip, and quick actions.
   Footer aggregates the per-file results and offers a "Open all
   in Entries" CTA.

   In production this would consume real upload progress events
   via WebSocket / SSE. The prototype iterates the static mock.

   Spec: RIKO_UPLOAD_CAPABILITIES.md §10
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  Upload,
  FileText,
  Image,
  CheckCircle2,
  AlertCircle,
  XCircle,
  Loader2,
  ArrowRight,
} from "lucide-react";
import {
  BULK_INVOICE_BATCH,
  BULK_INVOICE_BATCH_SUMMARY,
  type BatchUploadFile,
} from "@/lib/data";

interface BatchUploadTrayProps {
  open: boolean;
  onClose: () => void;
}

export function BatchUploadTray({ open, onClose }: BatchUploadTrayProps) {
  const [files] = useState<BatchUploadFile[]>(BULK_INVOICE_BATCH);
  const summary = BULK_INVOICE_BATCH_SUMMARY;

  /* Esc-to-close */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-[100]"
            style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(4px)" }}
            onClick={onClose}
          />

          {/* Tray modal */}
          <motion.div
            initial={{ y: 24, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 24, opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-[110] flex items-center justify-center p-4"
          >
            <div
              className="rounded-xl flex flex-col w-full overflow-hidden"
              style={{
                maxWidth: 760,
                maxHeight: "85vh",
                background: "var(--bg-secondary)",
                border: "1px solid var(--border)",
                boxShadow: "0 24px 64px rgba(0,0,0,0.32)",
              }}
            >
              {/* Header */}
              <div
                className="flex items-center justify-between gap-3 px-5 py-4"
                style={{
                  borderBottom: "1px solid var(--border)",
                  background:
                    "color-mix(in srgb, var(--green) 5%, var(--bg-secondary))",
                }}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="w-9 h-9 rounded-md flex items-center justify-center flex-shrink-0"
                    style={{
                      background: "color-mix(in srgb, var(--green) 14%, transparent)",
                    }}
                  >
                    <Upload size={18} style={{ color: "var(--green)" }} />
                  </div>
                  <div className="min-w-0">
                    <h3
                      className="text-[14px] font-bold leading-tight"
                      style={{
                        color: "var(--text-1)",
                        fontFamily: "'Space Grotesk', sans-serif",
                      }}
                    >
                      Batch upload — {summary.total} files
                    </h3>
                    <p
                      className="text-[11px] mt-0.5"
                      style={{ color: "var(--text-3)" }}
                    >
                      {summary.extracted_high} high-confidence ·{" "}
                      {summary.extracted_medium} need review · {summary.failed} failed ·{" "}
                      <strong style={{ color: "var(--green)" }}>
                        {summary.total_amount_extracted}
                      </strong>{" "}
                      total extracted
                    </p>
                  </div>
                </div>
                <button
                  onClick={onClose}
                  className="flex items-center justify-center w-8 h-8 rounded-md cursor-pointer transition-colors"
                  style={{ color: "var(--text-3)" }}
                  aria-label="Close"
                  onMouseEnter={(e) =>
                    ((e.currentTarget as HTMLElement).style.background =
                      "var(--bg-hover)")
                  }
                  onMouseLeave={(e) =>
                    ((e.currentTarget as HTMLElement).style.background =
                      "transparent")
                  }
                >
                  <X size={16} />
                </button>
              </div>

              {/* Progress bar */}
              <div
                className="px-5 py-3 flex flex-col gap-1.5"
                style={{
                  borderBottom: "1px solid var(--border)",
                  background: "var(--bg-secondary)",
                }}
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span style={{ color: "var(--text-3)" }}>
                    <strong className="tabular-nums" style={{ color: "var(--text-1)" }}>
                      {summary.extracted_high + summary.extracted_medium}
                    </strong>{" "}
                    of {summary.total} extracted
                  </span>
                  <span style={{ color: "var(--text-3)" }}>
                    {Math.round(
                      ((summary.extracted_high + summary.extracted_medium) /
                        summary.total) *
                        100,
                    )}
                    %
                  </span>
                </div>
                <div
                  className="h-1.5 rounded-full overflow-hidden"
                  style={{ background: "var(--bg-primary)" }}
                >
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${
                        ((summary.extracted_high + summary.extracted_medium) /
                          summary.total) *
                        100
                      }%`,
                      background:
                        "linear-gradient(90deg, var(--green) 0%, color-mix(in srgb, var(--green) 70%, var(--orange)) 100%)",
                    }}
                  />
                </div>
                <div className="flex items-center gap-2 text-[10px] mt-0.5" style={{ color: "var(--text-4)" }}>
                  <Distribution color="var(--green)" label={`${summary.extracted_high} high`} />
                  <Distribution color="var(--orange)" label={`${summary.extracted_medium} medium`} />
                  <Distribution color="var(--red)" label={`${summary.failed} failed`} />
                </div>
              </div>

              {/* File list — scrollable */}
              <div className="flex-1 overflow-y-auto px-2 py-2 min-h-[200px]">
                {files.map((f) => (
                  <FileRow key={f.id} file={f} />
                ))}
                {summary.total > summary.shown && (
                  <div
                    className="px-3 py-2.5 text-[11px] text-center italic"
                    style={{ color: "var(--text-4)" }}
                  >
                    + {summary.total - summary.shown} more files extracted off-screen ·
                    open in Entries to see them all
                  </div>
                )}
              </div>

              {/* Footer */}
              <div
                className="flex items-center justify-between gap-3 px-5 py-3"
                style={{
                  borderTop: "1px solid var(--border)",
                  background: "var(--bg-secondary)",
                }}
              >
                <span className="text-[11px]" style={{ color: "var(--text-4)" }}>
                  Drafts queue in Entries · approve in one click
                </span>
                <button
                  onClick={() => {
                    window.dispatchEvent(
                      new CustomEvent("riko:navigate", { detail: "entries" }),
                    );
                    onClose();
                  }}
                  className="flex items-center gap-1.5 text-[12px] font-semibold px-4 py-2 rounded-md cursor-pointer"
                  style={{ background: "var(--text-1)", color: "var(--bg-surface)" }}
                >
                  Open all {summary.extracted_high + summary.extracted_medium} in Entries
                  <ArrowRight size={12} />
                </button>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

/* ─── Sub-components ──────────────────────────────────────── */

function Distribution({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span
        className="inline-block rounded-full"
        style={{ width: 6, height: 6, background: color }}
      />
      {label}
    </span>
  );
}

function FileRow({ file }: { file: BatchUploadFile }) {
  const isImage = /\.(jpe?g|png|heic|webp)$/i.test(file.fileName);
  const Icon = isImage ? Image : FileText;
  const statusMeta = getStatusMeta(file.status);
  return (
    <div
      className="flex items-center gap-3 px-3 py-2 rounded-md"
      style={{
        background: "transparent",
      }}
      onMouseEnter={(e) =>
        ((e.currentTarget as HTMLElement).style.background = "var(--bg-hover)")
      }
      onMouseLeave={(e) =>
        ((e.currentTarget as HTMLElement).style.background = "transparent")
      }
    >
      <Icon size={14} style={{ color: "var(--text-3)", flexShrink: 0 }} />
      <div className="flex-1 min-w-0">
        <p
          className="text-[11.5px] font-medium truncate"
          style={{ color: "var(--text-1)" }}
          title={file.fileName}
        >
          {file.fileName}
        </p>
        <p className="text-[10px] mt-0.5" style={{ color: "var(--text-4)" }}>
          {file.party_extracted || (file.failure_reason ?? `${file.size_kb} KB`)}
          {file.amount_extracted && (
            <>
              {" · "}
              <span style={{ color: "var(--text-3)" }}>
                {file.amount_extracted}
              </span>
            </>
          )}
        </p>
      </div>
      <div className="flex items-center gap-1.5 flex-shrink-0">
        {file.confidence !== undefined && (
          <span
            className="text-[9.5px] font-bold tabular-nums px-1.5 py-0.5 rounded"
            style={{
              color: file.confidence >= 0.9 ? "var(--green)" : "var(--orange)",
              background: `color-mix(in srgb, ${
                file.confidence >= 0.9 ? "var(--green)" : "var(--orange)"
              } 12%, transparent)`,
            }}
          >
            {Math.round(file.confidence * 100)}%
          </span>
        )}
        <span
          className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full whitespace-nowrap"
          style={{
            color: statusMeta.color,
            background: `color-mix(in srgb, ${statusMeta.color} 12%, transparent)`,
            border: `1px solid color-mix(in srgb, ${statusMeta.color} 28%, transparent)`,
          }}
        >
          <statusMeta.Icon size={9} />
          {statusMeta.label}
        </span>
      </div>
    </div>
  );
}

function getStatusMeta(status: BatchUploadFile["status"]) {
  switch (status) {
    case "queued":
      return { color: "var(--text-3)", label: "Queued", Icon: Loader2 };
    case "extracting":
      return { color: "var(--blue)", label: "Extracting", Icon: Loader2 };
    case "mapped":
      return { color: "var(--blue)", label: "Mapped", Icon: CheckCircle2 };
    case "extracted":
      return { color: "var(--green)", label: "Ready", Icon: CheckCircle2 };
    case "review":
      return { color: "var(--orange)", label: "Review", Icon: AlertCircle };
    case "failed":
      return { color: "var(--red)", label: "Failed", Icon: XCircle };
  }
}
