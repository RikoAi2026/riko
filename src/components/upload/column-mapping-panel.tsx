"use client";

/* ═══════════════════════════════════════════════════════════════
   ColumnMappingPanel — the heart of the spreadsheet-import UX.

   Renders inside the ChatProcedureLaunch confirm card when the
   user is about to launch the `spreadsheet-import` procedure.
   Shows: detected source columns ↔ canonical Riko fields, with
   per-row confidence chips and a "Save as template" toggle.

   For the mockup, the matched template + auto-mapping is
   pre-resolved against the Nykaa Settlement CSV scenario.
   In production the panel would re-render whenever the user
   overrides a mapping.

   Spec: RIKO_UPLOAD_CAPABILITIES.md §5
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import {
  Sparkles,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Save,
} from "lucide-react";
import { SAVED_COLUMN_MAPPINGS, type ColumnMappingTemplate } from "@/lib/data";

interface ColumnMappingPanelProps {
  /** Which saved template auto-matched (if any). Defaults to the
   *  first Nykaa template for the demo. */
  template?: ColumnMappingTemplate;
}

export function ColumnMappingPanel({
  template = SAVED_COLUMN_MAPPINGS[0],
}: ColumnMappingPanelProps) {
  const [saveAsTemplate, setSaveAsTemplate] = useState(false);

  return (
    <div
      className="rounded-md overflow-hidden flex flex-col"
      style={{
        background: "color-mix(in srgb, var(--green) 4%, transparent)",
        border: "1px solid color-mix(in srgb, var(--green) 24%, transparent)",
      }}
    >
      {/* Header: matched template */}
      <div
        className="flex items-center justify-between gap-2 px-2.5 py-1.5"
        style={{
          borderBottom: "1px solid color-mix(in srgb, var(--green) 18%, transparent)",
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles size={11} style={{ color: "var(--green)", flexShrink: 0 }} />
          <span
            className="text-[10px] uppercase tracking-wider font-bold"
            style={{ color: "var(--green)" }}
          >
            Template matched
          </span>
          <span style={{ color: "var(--text-4)" }}>·</span>
          <span
            className="text-[11px] font-semibold truncate"
            style={{ color: "var(--text-2)" }}
          >
            {template.label}
          </span>
        </div>
        <span
          className="text-[9.5px] font-bold tabular-nums px-1.5 py-0.5 rounded"
          style={{
            color: "var(--green)",
            background: "color-mix(in srgb, var(--green) 12%, transparent)",
          }}
          title={`Used ${template.use_count} times · ${Math.round(((template.accuracy.rows_processed - template.accuracy.rows_corrected) / template.accuracy.rows_processed) * 100)}% historical accuracy`}
        >
          {template.use_count}× used
        </span>
      </div>

      {/* Mapping table */}
      <div
        className="flex flex-col gap-0 max-h-[180px] overflow-y-auto"
        style={{
          background: "var(--bg-surface)",
          borderBottom: "1px solid color-mix(in srgb, var(--green) 18%, transparent)",
        }}
      >
        <div
          className="grid grid-cols-[1fr,1fr,auto] gap-2 px-2.5 py-1.5"
          style={{
            background: "var(--bg-primary)",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <span
            className="text-[9.5px] uppercase tracking-wider font-bold"
            style={{ color: "var(--text-4)" }}
          >
            Source column
          </span>
          <span
            className="text-[9.5px] uppercase tracking-wider font-bold"
            style={{ color: "var(--text-4)" }}
          >
            Canonical field
          </span>
          <span
            className="text-[9.5px] uppercase tracking-wider font-bold"
            style={{ color: "var(--text-4)" }}
          >
            Conf
          </span>
        </div>
        {template.mappings.slice(0, 8).map((m, i) => {
          const conf = m.confidence_at_save;
          const tone =
            conf >= 0.9
              ? { color: "var(--green)", Icon: CheckCircle2 }
              : conf >= 0.78
                ? { color: "var(--orange)", Icon: AlertCircle }
                : { color: "var(--red)", Icon: HelpCircle };
          const Icon = tone.Icon;
          return (
            <div
              key={i}
              className="grid grid-cols-[1fr,1fr,auto] gap-2 px-2.5 py-1.5 items-center"
              style={{
                borderBottom:
                  i < template.mappings.length - 1
                    ? "1px solid var(--border)"
                    : undefined,
              }}
            >
              <span
                className="text-[10.5px] font-medium truncate"
                style={{ color: "var(--text-2)" }}
                title={m.source_column}
              >
                {m.source_column}
              </span>
              <span
                className="text-[10.5px] truncate"
                style={{ color: "var(--text-1)" }}
                title={m.canonical_field}
              >
                <code
                  className="text-[10px] px-1 py-0.5 rounded"
                  style={{
                    background: "color-mix(in srgb, var(--purple) 10%, transparent)",
                    color: "var(--purple)",
                  }}
                >
                  {m.canonical_field}
                </code>
              </span>
              <span
                className="inline-flex items-center gap-1 text-[9.5px] font-bold tabular-nums"
                style={{ color: tone.color }}
                title={`${Math.round(conf * 100)}% confidence`}
              >
                <Icon size={9} />
                {Math.round(conf * 100)}%
              </span>
            </div>
          );
        })}
        {template.mappings.length > 8 && (
          <div
            className="px-2.5 py-1.5 text-[10px] italic text-center"
            style={{ color: "var(--text-4)" }}
          >
            + {template.mappings.length - 8} more columns mapped (all high-confidence)
          </div>
        )}
      </div>

      {/* Save-as-template + footer note */}
      <div
        className="px-2.5 py-1.5 flex items-center justify-between gap-2"
        style={{
          background: "color-mix(in srgb, var(--green) 4%, transparent)",
        }}
      >
        <label className="flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={saveAsTemplate}
            onChange={(e) => setSaveAsTemplate(e.target.checked)}
            className="cursor-pointer"
          />
          <Save size={10} style={{ color: "var(--text-3)" }} />
          <span className="text-[10.5px] font-medium" style={{ color: "var(--text-3)" }}>
            Update template if I overrode any mapping
          </span>
        </label>
        <button
          type="button"
          className="text-[10.5px] font-semibold cursor-pointer hover:underline"
          style={{ color: "var(--text-3)" }}
          title="Open Upload Templates Library"
          onClick={() =>
            window.dispatchEvent(
              new CustomEvent("riko:navigate", { detail: "upload-templates" }),
            )
          }
        >
          View all templates →
        </button>
      </div>
    </div>
  );
}
