"use client";

/* ═══════════════════════════════════════════════════════════════
   BrainResultPanel — the right-hand canvas view for a live brain
   answer. Subscribes to riko:brain-result and renders the computed
   insights + the animated chart stack. It lives inside chat.tsx's
   ResultPanel, so the panel's header Download (PNG) + Share (WhatsApp)
   buttons operate on these charts for free.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import {
  TrendingUp, TrendingDown, AlertTriangle, PieChart, Clock,
  Target, CheckCircle2, Info, Sparkles,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { BrainInsight } from "@/lib/riko-brain";
import { ExportMenu } from "@/components/reports/ExportMenu";
import {
  BRAIN_RESULT_EVENT,
  BrainVisualStack,
  BrainTableStack,
  getLastBrainResult,
  type BrainResultDetail,
} from "@/components/ui/brain-visuals";

const INSIGHT_ICON: Record<BrainInsight["icon"], LucideIcon> = {
  "trend-up": TrendingUp,
  "trend-down": TrendingDown,
  alert: AlertTriangle,
  concentration: PieChart,
  clock: Clock,
  target: Target,
  check: CheckCircle2,
  info: Info,
};

const TONE_COLOR: Record<BrainInsight["tone"], string> = {
  good: "var(--green)",
  warn: "#b45309",
  bad: "var(--red)",
  neutral: "var(--text-2)",
};

export function InsightList({ insights }: { insights: BrainInsight[] }) {
  if (!insights.length) return null;
  return (
    <div className="space-y-2">
      {insights.map((it, i) => {
        const Icon = INSIGHT_ICON[it.icon] ?? Info;
        const color = TONE_COLOR[it.tone];
        return (
          <div
            key={i}
            className="flex items-start gap-2.5 rounded-lg px-3 py-2"
            style={{
              background:
                it.tone === "bad"
                  ? "color-mix(in srgb, var(--red) 8%, var(--bg-surface))"
                  : it.tone === "warn"
                    ? "color-mix(in srgb, #d97706 9%, var(--bg-surface))"
                    : it.tone === "good"
                      ? "color-mix(in srgb, var(--green) 8%, var(--bg-surface))"
                      : "var(--bg-surface)",
              border: "1px solid var(--border)",
            }}
          >
            <Icon size={14} style={{ color, marginTop: 1, flexShrink: 0 }} />
            <p className="text-[12px] leading-relaxed" style={{ color: "var(--text-1)" }}>
              {it.text}
            </p>
          </div>
        );
      })}
    </div>
  );
}

export default function BrainResultPanel() {
  // Seed from the cache — this panel mounts AFTER the event that opened
  // the canvas, so it would otherwise miss the result entirely.
  const [result, setResult] = useState<BrainResultDetail | null>(() => getLastBrainResult());

  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail as BrainResultDetail | undefined;
      if (d) setResult(d);
    };
    window.addEventListener(BRAIN_RESULT_EVENT, h as EventListener);
    return () => window.removeEventListener(BRAIN_RESULT_EVENT, h as EventListener);
  }, []);

  const tables = result?.tables ?? [];
  const reports = result?.reports ?? [];
  if (!result || (result.visuals.length === 0 && tables.length === 0 && reports.length === 0)) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center gap-3 px-6">
        <span className="inline-block w-4 h-4 rounded-full border-2 border-t-transparent animate-spin" style={{ borderColor: "var(--green)", borderTopColor: "transparent" }} />
        <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
          Building the breakdown from your live data…
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Question recap */}
      <div className="flex items-start gap-2">
        <Sparkles size={14} style={{ color: "var(--green)", marginTop: 2, flexShrink: 0 }} />
        <p className="text-[13px] font-semibold" style={{ color: "var(--text-1)" }}>
          {result.question}
        </p>
      </div>

      {/* Insights live on the chat card (riko-brain-card), so the panel is
          charts + full-table only — no duplicate "What this means" here. */}

      {/* Statements first: when the user asked for one, it IS the answer, and it is what they
          download. Each carries its own export menu (PDF / XLSX / DOCX / WhatsApp) — the same
          machinery the ledger screen uses, so a chat-built statement shares its output. */}
      {reports.map((doc) => (
        <div key={doc.id}>
          <div className="flex items-start justify-between gap-3 flex-wrap mb-1.5">
            <div>
              <p className="text-[12px] font-bold uppercase tracking-wide" style={{ color: "var(--text-3)" }}>
                {doc.title}
              </p>
              <p className="text-[11px]" style={{ color: "var(--text-4)" }}>
                {doc.company}{doc.company && doc.periodLabel ? " · " : ""}{doc.periodLabel}
              </p>
            </div>
            <ExportMenu doc={doc} />
          </div>

          {doc.summary.length > 0 && (
            <div className="flex gap-4 flex-wrap rounded-md px-2.5 py-2 mb-1.5"
              style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}>
              {doc.summary.map((k) => (
                <div key={k.label}>
                  <p className="text-[10.5px]" style={{ color: "var(--text-4)" }}>{k.label}</p>
                  <p className="text-[13px] font-mono" style={{ color: "var(--text-1)" }}>{k.value}</p>
                </div>
              ))}
            </div>
          )}

          {doc.sections.map((sec) => (
            <div key={sec.name} className="rounded-md overflow-hidden" style={{ border: "1px solid var(--border)" }}>
              <div className="overflow-x-auto">
                <table className="w-full text-[12px]" style={{ borderCollapse: "collapse" }}>
                  <thead>
                    <tr>
                      {sec.columns.map((c, i) => (
                        <th key={c} className="px-2 py-1.5"
                          style={{ background: "var(--bg-secondary)", color: "var(--text-3)", textAlign: i === 0 ? "left" : "right", whiteSpace: "nowrap" }}>
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sec.rows.map((row, ri) => {
                      /* Opening / Totals / Closing are structural rows, not data — the reference
                         statement sets them apart, and a reader scanning for the closing figure
                         needs them to stand out. */
                      const pseudo = typeof row[0] === "string" && /^(Opening Balance|Totals|Closing Balance)$/.test(row[0]);
                      return (
                        <tr key={ri} style={{ borderTop: "1px solid var(--border)", background: pseudo ? "var(--bg-secondary)" : undefined }}>
                          {row.map((cell, ci) => (
                            <td key={ci} className="px-2 py-1 font-mono"
                              style={{
                                color: pseudo ? "var(--text-1)" : "var(--text-2)",
                                textAlign: ci === 0 ? "left" : "right",
                                whiteSpace: "nowrap",
                                fontWeight: pseudo ? 600 : 400,
                              }}>
                              {cell}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
          {doc.sections[0]?.note && (
            <p className="text-[11px] mt-1" style={{ color: "var(--text-4)" }}>{doc.sections[0].note}</p>
          )}
        </div>
      ))}

      {/* Charts */}
      {result.visuals.length > 0 && (
        <div>
          <p className="text-[12px] font-bold uppercase tracking-wide mb-1.5" style={{ color: "var(--text-3)" }}>
            The numbers, visualised
          </p>
          <BrainVisualStack visuals={result.visuals} />
        </div>
      )}

      {/* Full, untruncated table(s) — the chat card shows only a top-N preview,
          so the complete data lives here (scrollable) and in the Table PDF. */}
      {tables.length > 0 && (
        <div>
          <p className="text-[12px] font-bold uppercase tracking-wide mb-1.5" style={{ color: "var(--text-3)" }}>
            Full table{tables.length === 1 ? "" : "s"}
          </p>
          <BrainTableStack tables={tables} />
        </div>
      )}

      <p className="text-[12px] leading-relaxed pt-1" style={{ color: "var(--text-4)" }}>
        Every figure is read live from your Tally books (read-only) and verified before display.
        Use the download icons above to export the charts or the full table as a PDF.
      </p>
    </div>
  );
}
