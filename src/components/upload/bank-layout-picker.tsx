"use client";

/* ═══════════════════════════════════════════════════════════════
   BankLayoutPicker — renders inside ChatProcedureLaunch confirm
   card for the `bank-statement-import` procedure.

   Behaviour: when a statement is uploaded, Riko scores it against
   the 7 saved bank-layout templates. If a match is found above
   the 0.75 confidence threshold, the layout is auto-selected and
   the user just clicks Start. If no match, the picker shows all
   options + a Custom layout fallback.

   For the mockup the demo always matches HDFC Current Account v2.

   Spec: RIKO_UPLOAD_CAPABILITIES.md §6
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import { CheckCircle2, Sparkles, Plus } from "lucide-react";
import {
  BANK_LAYOUT_TEMPLATES,
  type BankLayoutTemplate,
} from "@/lib/data";

interface BankLayoutPickerProps {
  /** ID of the auto-detected layout (top-scoring match). Defaults
   *  to HDFC for the demo. */
  detectedLayoutId?: string;
  /** Confidence of the auto-detection (0-1). Below 0.75 → user picks. */
  detectionConfidence?: number;
}

export function BankLayoutPicker({
  detectedLayoutId = "bank-hdfc-current-v2",
  detectionConfidence = 0.982,
}: BankLayoutPickerProps) {
  const [selectedId, setSelectedId] = useState(detectedLayoutId);
  const detected = detectionConfidence >= 0.75;
  const detectedLayout = BANK_LAYOUT_TEMPLATES.find(
    (l) => l.id === detectedLayoutId,
  );

  return (
    <div
      className="rounded-md overflow-hidden flex flex-col"
      style={{
        background: detected
          ? "color-mix(in srgb, var(--green) 4%, transparent)"
          : "color-mix(in srgb, var(--orange) 4%, transparent)",
        border: `1px solid color-mix(in srgb, ${
          detected ? "var(--green)" : "var(--orange)"
        } 24%, transparent)`,
      }}
    >
      {/* Detection header */}
      <div
        className="flex items-center justify-between gap-2 px-2.5 py-1.5"
        style={{
          borderBottom: `1px solid color-mix(in srgb, ${
            detected ? "var(--green)" : "var(--orange)"
          } 18%, transparent)`,
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {detected ? (
            <>
              <CheckCircle2 size={11} style={{ color: "var(--green)", flexShrink: 0 }} />
              <span
                className="text-[10px] uppercase tracking-wider font-bold"
                style={{ color: "var(--green)" }}
              >
                Layout detected
              </span>
              <span style={{ color: "var(--text-4)" }}>·</span>
              <span
                className="text-[11px] font-semibold truncate"
                style={{ color: "var(--text-2)" }}
              >
                {detectedLayout?.bank} {detectedLayout?.product}
              </span>
            </>
          ) : (
            <>
              <Sparkles size={11} style={{ color: "var(--orange)", flexShrink: 0 }} />
              <span
                className="text-[10px] uppercase tracking-wider font-bold"
                style={{ color: "var(--orange)" }}
              >
                Layout not recognised
              </span>
              <span style={{ color: "var(--text-4)" }}>·</span>
              <span
                className="text-[11px]"
                style={{ color: "var(--text-3)" }}
              >
                Pick one below
              </span>
            </>
          )}
        </div>
        {detected && (
          <span
            className="text-[9.5px] font-bold tabular-nums px-1.5 py-0.5 rounded"
            style={{
              color: "var(--green)",
              background: "color-mix(in srgb, var(--green) 12%, transparent)",
            }}
          >
            {Math.round(detectionConfidence * 100)}%
          </span>
        )}
      </div>

      {/* Layout list */}
      <div
        className="flex flex-col gap-0 max-h-[200px] overflow-y-auto"
        style={{ background: "var(--bg-surface)" }}
      >
        {BANK_LAYOUT_TEMPLATES.map((layout) => {
          const active = selectedId === layout.id;
          const wasAutoDetected = layout.id === detectedLayoutId && detected;
          return (
            <label
              key={layout.id}
              className="flex items-center gap-2 px-2.5 py-1.5 cursor-pointer transition-colors"
              style={{
                background: active
                  ? "color-mix(in srgb, var(--green) 8%, transparent)"
                  : "transparent",
                borderBottom: "1px solid var(--border)",
              }}
              onMouseEnter={(e) => {
                if (!active)
                  (e.currentTarget as HTMLElement).style.background =
                    "var(--bg-hover)";
              }}
              onMouseLeave={(e) => {
                if (!active)
                  (e.currentTarget as HTMLElement).style.background =
                    "transparent";
              }}
            >
              <input
                type="radio"
                name="bank-layout"
                value={layout.id}
                checked={active}
                onChange={() => setSelectedId(layout.id)}
                className="cursor-pointer"
              />
              <div className="flex-1 min-w-0">
                <p
                  className="text-[11.5px] font-semibold leading-tight"
                  style={{ color: "var(--text-1)" }}
                >
                  {layout.bank} <span style={{ color: "var(--text-3)", fontWeight: 400 }}>· {layout.product}</span>
                </p>
                <p
                  className="text-[10px] mt-0.5"
                  style={{ color: "var(--text-4)" }}
                >
                  {layout.formats.join(" / ").toUpperCase()} ·{" "}
                  {layout.match_count > 0
                    ? `Used ${layout.match_count}× ${layout.last_detected_at ? `· last ${relativeFrom(layout.last_detected_at)}` : ""}`
                    : "Not used yet"}
                </p>
              </div>
              {wasAutoDetected && (
                <span
                  className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded"
                  style={{
                    color: "var(--green)",
                    background:
                      "color-mix(in srgb, var(--green) 12%, transparent)",
                  }}
                >
                  Auto
                </span>
              )}
            </label>
          );
        })}
        {/* Custom layout option */}
        <label
          className="flex items-center gap-2 px-2.5 py-1.5 cursor-pointer transition-colors"
          style={{
            background:
              selectedId === "custom"
                ? "color-mix(in srgb, var(--green) 8%, transparent)"
                : "transparent",
          }}
          onMouseEnter={(e) => {
            if (selectedId !== "custom")
              (e.currentTarget as HTMLElement).style.background =
                "var(--bg-hover)";
          }}
          onMouseLeave={(e) => {
            if (selectedId !== "custom")
              (e.currentTarget as HTMLElement).style.background = "transparent";
          }}
        >
          <input
            type="radio"
            name="bank-layout"
            value="custom"
            checked={selectedId === "custom"}
            onChange={() => setSelectedId("custom")}
            className="cursor-pointer"
          />
          <div className="flex-1 min-w-0">
            <p
              className="text-[11.5px] font-semibold leading-tight flex items-center gap-1"
              style={{ color: "var(--text-1)" }}
            >
              <Plus size={11} style={{ color: "var(--text-3)" }} />
              Define custom layout
            </p>
            <p
              className="text-[10px] mt-0.5"
              style={{ color: "var(--text-4)" }}
            >
              For banks I don't recognise · I'll walk you through one-time mapping + save it
            </p>
          </div>
        </label>
      </div>
    </div>
  );
}

/* Tiny relative-date formatter. */
function relativeFrom(iso: string): string {
  const today = new Date("2026-05-27T00:00:00+05:30").getTime();
  const then = new Date(iso).getTime();
  const days = Math.round((today - then) / (1000 * 60 * 60 * 24));
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.round(days / 30)}mo ago`;
  return `${Math.round(days / 365)}y ago`;
}
