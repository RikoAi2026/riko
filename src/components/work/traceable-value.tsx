"use client";

/* ═══════════════════════════════════════════════════════════════
   TraceableValue — a workpaper number you can click to see the
   vouchers / ledger lines that produced it.

   Renders the value with a dotted underline + a small trace glyph;
   click opens a focused panel with the derivation, the source rows,
   and a tie-out check. Drop it into any DataTable cell via the cell's
   `trace` id (see deliverable-preview-pane.tsx).
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { ScanSearch, X, Check } from "lucide-react";
import { getProvenance, type ProvenanceTrace } from "@/lib/provenance";

export function TraceableValue({
  value,
  traceId,
  trace: liveTrace,
}: {
  value: string;
  /** Static demo trace id (banking-demo workpapers). */
  traceId?: string;
  /** A live derivation trace (chat answers) — takes precedence over traceId. */
  trace?: ProvenanceTrace;
}) {
  const [open, setOpen] = useState(false);
  const trace = liveTrace ?? (traceId ? getProvenance(traceId) : undefined);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // Unknown id → render the plain value (graceful, never breaks the table).
  if (!trace) return <>{value}</>;

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        title="Trace this number to its source"
        className="inline-flex items-center gap-1 cursor-pointer align-baseline hover:opacity-80"
        style={{
          color: "inherit",
          font: "inherit",
          borderBottom: "1px dashed var(--text-4)",
          paddingBottom: 1,
        }}
      >
        {value}
        <ScanSearch size={11} style={{ color: "var(--text-4)", flexShrink: 0 }} />
      </button>
      {open && <ProvenanceModal trace={trace} onClose={() => setOpen(false)} />}
    </>
  );
}

function ProvenanceModal({
  trace,
  onClose,
}: {
  trace: ProvenanceTrace;
  onClose: () => void;
}) {
  const originLabel =
    trace.origin === "tally"
      ? "From your Tally"
      : trace.origin === "gst"
      ? "From the GST portal"
      : "Computed from";

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4"
      style={{ background: "rgba(0,0,0,0.55)" }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl shadow-xl overflow-hidden flex flex-col max-h-[85vh]"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        {/* Header */}
        <div
          className="flex items-start justify-between gap-2 px-4 py-3 flex-shrink-0"
          style={{ borderBottom: "1px solid var(--border)" }}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <ScanSearch size={12} style={{ color: "var(--green)" }} />
              <span
                className="text-[12px] uppercase tracking-wider font-bold"
                style={{ color: "var(--text-4)" }}
              >
                Trace to source
              </span>
            </div>
            <p className="text-[14px] font-bold mt-0.5" style={{ color: "var(--text-1)" }}>
              {trace.label} ·{" "}
              <span style={{ fontFamily: "'Space Grotesk', sans-serif" }}>{trace.value}</span>
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="p-1 rounded cursor-pointer flex-shrink-0"
            style={{ color: "var(--text-3)" }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-3">
          {/* Derivation */}
          <div
            className="rounded-md px-3 py-2"
            style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}
          >
            <p
              className="text-[12px] uppercase tracking-wider font-semibold mb-0.5"
              style={{ color: "var(--text-4)" }}
            >
              How it&apos;s derived
            </p>
            <p className="text-[12px] leading-relaxed" style={{ color: "var(--text-2)" }}>
              {trace.formula}
            </p>
          </div>

          {/* Source rows */}
          <div>
            <p
              className="text-[12px] uppercase tracking-wider font-semibold mb-1"
              style={{ color: "var(--text-4)" }}
            >
              {originLabel}
            </p>
            <div
              className="rounded-md overflow-hidden"
              style={{ border: "1px solid var(--border)" }}
            >
              {trace.sources.map((s, i) => {
                const title = s.ref ?? s.ledger ?? "";
                const sub = [s.party, s.date, s.ref ? s.ledger : undefined, s.note]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <div
                    key={i}
                    className="flex items-start justify-between gap-3 px-3 py-2"
                    style={{
                      borderTop: i ? "1px solid var(--border)" : undefined,
                      background: i % 2 ? "var(--bg-primary)" : "transparent",
                    }}
                  >
                    <div className="min-w-0">
                      <p className="text-[12px] font-medium" style={{ color: "var(--text-1)" }}>
                        {title}
                      </p>
                      {sub && (
                        <p className="text-[12px] leading-snug mt-0.5" style={{ color: "var(--text-4)" }}>
                          {sub}
                        </p>
                      )}
                    </div>
                    <span
                      className="text-[12px] tabular-nums flex-shrink-0"
                      style={{ fontFamily: "'Space Grotesk', sans-serif", color: "var(--text-1)" }}
                    >
                      {s.amount}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Tie-out */}
          <div
            className="flex items-center gap-1.5 rounded-md px-3 py-2"
            style={{
              background: "color-mix(in srgb, var(--green) 10%, transparent)",
              border: "1px solid color-mix(in srgb, var(--green) 30%, transparent)",
            }}
          >
            <Check size={13} style={{ color: "var(--green)", flexShrink: 0 }} />
            <span className="text-[12px] font-semibold" style={{ color: "var(--green)" }}>
              {trace.ratio ? `Resolves to ${trace.tiesTo}` : `Ties to ${trace.tiesTo}`}
            </span>
          </div>

          {/* Honesty */}
          <p className="text-[12px] leading-relaxed" style={{ color: "var(--text-4)" }}>
            {trace.note ? `${trace.note} ` : ""}Traced from your consented Tally + GST · read-only.
          </p>
        </div>
      </div>
    </div>
  );
}
