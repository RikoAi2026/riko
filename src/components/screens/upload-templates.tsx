"use client";

/* ═══════════════════════════════════════════════════════════════
   Upload Templates Library — Addendum F.

   The library of saved column-mapping templates (per-business,
   per-source-pattern) AND saved bank-statement layouts. Parallel
   to the existing /templates screen which is for outbound sends.

   Spec: RIKO_UPLOAD_CAPABILITIES.md §5.4 + §6
   ═══════════════════════════════════════════════════════════════ */

import { motion } from "framer-motion";
import {
  FileSpreadsheet,
  Building,
  Edit2,
  Copy as CopyIcon,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Settings2,
} from "lucide-react";
import {
  SAVED_COLUMN_MAPPINGS,
  BANK_LAYOUT_TEMPLATES,
  UPLOAD_KIND_META,
} from "@/lib/data";
import { RikoMark } from "@/components/ui/riko-mark";
import { UPLOAD_KIND_ICON } from "@/components/upload/upload-kind-icon";

export function UploadTemplatesScreen() {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      className="flex flex-col gap-6 max-w-6xl"
    >
      {/* Header */}
      <header className="flex items-start justify-between gap-3">
        <div>
          <p
            className="text-[10px] uppercase tracking-wider font-bold mb-1"
            style={{ color: "var(--text-4)" }}
          >
            Upload pipeline
          </p>
          <h1
            className="text-[22px] font-bold leading-tight"
            style={{
              color: "var(--text-1)",
              fontFamily: "'Space Grotesk', sans-serif",
            }}
          >
            Import templates.
            <span style={{ color: "var(--text-3)" }}>
              {" "}Riko's memory of how YOUR files are shaped.
            </span>
          </h1>
          <p
            className="text-[12.5px] mt-1.5 leading-relaxed max-w-3xl"
            style={{ color: "var(--text-3)" }}
          >
            Every spreadsheet supplier (Nykaa, Amazon, your CA's salary register) has
            its own column names. Every bank statement has its own layout. Riko
            remembers — the first upload's a one-time confirm; everything after
            auto-applies.
          </p>
        </div>
        <div style={{ color: "var(--text-1)", flexShrink: 0 }}>
          <RikoMark size={44} mode="idle" />
        </div>
      </header>

      {/* Upload defaults panel — what's normally in Settings, surfaced
         here so the user sees their config alongside their templates.
         Static for the prototype; the production version writes these
         to per-business config. */}
      <section
        className="rounded-md p-4 flex flex-col gap-3"
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border)",
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Settings2 size={14} style={{ color: "var(--text-3)" }} aria-hidden />
            <h2
              className="text-[13px] font-bold leading-tight"
              style={{
                color: "var(--text-1)",
                fontFamily: "'Space Grotesk', sans-serif",
              }}
            >
              Upload defaults
            </h2>
          </div>
          <button
            className="text-[10.5px] font-semibold cursor-pointer hover:underline"
            style={{ color: "var(--text-3)" }}
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent("riko:navigate", { detail: "settings" }),
              )
            }
          >
            Open in Settings →
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <SettingRow
            label="Auto-post threshold"
            value="₹5,00,000 per voucher"
            sub="High-confidence drafts ≤ this auto-post to Tally"
          />
          <SettingRow
            label="Default ledger (purchase)"
            value="Sundry Creditors"
            sub="Used when vendor memory doesn't match"
          />
          <SettingRow
            label="Default ledger (sales)"
            value="Sundry Debtors"
            sub="Used when buyer memory doesn't match"
          />
          <SettingRow
            label="Default party (unknown)"
            value="Cash"
            sub="Last-resort party for unclassified extractions"
          />
          <SettingRow
            label="OCR engine"
            value="Google Cloud Vision"
            sub="High-accuracy mode · 3-8s per page"
          />
          <SettingRow
            label="Source file retention"
            value="7 years"
            sub="Income Tax Act minimum · audit-defence ready"
          />
        </div>
      </section>

      {/* Section 1 — Column mapping templates */}
      <section>
        <div className="flex items-center gap-2 mb-3">
          <FileSpreadsheet size={14} style={{ color: "var(--green)" }} />
          <h2
            className="text-[14px] font-bold leading-tight"
            style={{
              color: "var(--text-1)",
              fontFamily: "'Space Grotesk', sans-serif",
            }}
          >
            Column mapping templates — {SAVED_COLUMN_MAPPINGS.length}
          </h2>
          <span
            className="text-[10px]"
            style={{ color: "var(--text-4)" }}
          >
            · how I read your spreadsheets
          </span>
        </div>
        <div
          className="grid gap-3"
          style={{
            gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
          }}
        >
          {SAVED_COLUMN_MAPPINGS.map((t) => {
            const accuracyPct = Math.round(
              ((t.accuracy.rows_processed - t.accuracy.rows_corrected) /
                t.accuracy.rows_processed) *
                100,
            );
            const meta = UPLOAD_KIND_META[t.upload_kind];
            return (
              <div
                key={t.id}
                className="rounded-lg overflow-hidden flex flex-col"
                style={{
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border)",
                }}
              >
                <div
                  className="flex items-center gap-2 px-3 py-2"
                  style={{
                    borderBottom: "1px solid var(--border)",
                    background: "color-mix(in srgb, var(--green) 4%, transparent)",
                  }}
                >
                  <span aria-hidden className="inline-flex items-center">
                    {(() => {
                      const Icon = UPLOAD_KIND_ICON[t.upload_kind];
                      return (
                        <Icon size={14} style={{ color: "var(--text-3)" }} />
                      );
                    })()}
                  </span>
                  <span
                    className="text-[10px] font-semibold uppercase tracking-wider"
                    style={{ color: "var(--text-3)" }}
                  >
                    {meta.label}
                  </span>
                  <span style={{ color: "var(--text-4)" }}>·</span>
                  <span
                    className="inline-flex items-center gap-1 text-[10px] font-bold tabular-nums px-1.5 py-0.5 rounded-full"
                    style={{
                      color: accuracyPct >= 95 ? "var(--green)" : "var(--orange)",
                      background: `color-mix(in srgb, ${
                        accuracyPct >= 95 ? "var(--green)" : "var(--orange)"
                      } 12%, transparent)`,
                    }}
                  >
                    {accuracyPct >= 95 ? (
                      <CheckCircle2 size={9} />
                    ) : (
                      <AlertCircle size={9} />
                    )}
                    {accuracyPct}%
                  </span>
                </div>
                <div className="flex flex-col gap-2 p-3 flex-1">
                  <div>
                    <p
                      className="text-[12.5px] font-bold leading-tight"
                      style={{ color: "var(--text-1)" }}
                    >
                      {t.label}
                    </p>
                    <p
                      className="text-[10.5px] mt-0.5 truncate"
                      style={{ color: "var(--text-4)" }}
                      title={t.source_pattern}
                    >
                      Matches:{" "}
                      <code
                        className="text-[10px] px-1 py-0.5 rounded"
                        style={{
                          background:
                            "color-mix(in srgb, var(--text-3) 6%, transparent)",
                          color: "var(--text-3)",
                        }}
                      >
                        {t.source_pattern}
                      </code>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-[10px]">
                    <span style={{ color: "var(--text-3)" }}>
                      <strong className="tabular-nums" style={{ color: "var(--text-1)" }}>
                        {t.mappings.length}
                      </strong>{" "}
                      columns
                    </span>
                    <span style={{ color: "var(--text-4)" }}>·</span>
                    <span style={{ color: "var(--text-3)" }}>
                      <strong className="tabular-nums" style={{ color: "var(--text-1)" }}>
                        {t.use_count}
                      </strong>{" "}
                      uses
                    </span>
                    <span style={{ color: "var(--text-4)" }}>·</span>
                    <span style={{ color: "var(--text-3)" }}>
                      last {relativeFrom(t.last_used_at)}
                    </span>
                  </div>
                  <p
                    className="text-[10px] italic"
                    style={{ color: "var(--text-4)" }}
                  >
                    {t.accuracy.rows_processed} rows processed ·{" "}
                    {t.accuracy.rows_corrected} corrected
                  </p>
                </div>
                <div
                  className="flex items-center justify-end gap-1 px-3 py-2"
                  style={{ borderTop: "1px solid var(--border)" }}
                >
                  <CardAction icon={Edit2} label="Edit" />
                  <CardAction icon={CopyIcon} label="Clone" />
                  <CardAction icon={Trash2} label="Delete" tone="bad" />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 2 — Bank statement layouts */}
      <section>
        <div className="flex items-center gap-2 mb-3">
          <Building size={14} style={{ color: "var(--orange)" }} />
          <h2
            className="text-[14px] font-bold leading-tight"
            style={{
              color: "var(--text-1)",
              fontFamily: "'Space Grotesk', sans-serif",
            }}
          >
            Bank statement layouts — {BANK_LAYOUT_TEMPLATES.length}
          </h2>
          <span
            className="text-[10px]"
            style={{ color: "var(--text-4)" }}
          >
            · how I read your bank statements
          </span>
        </div>
        <div
          className="grid gap-3"
          style={{
            gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
          }}
        >
          {BANK_LAYOUT_TEMPLATES.map((b) => (
            <div
              key={b.id}
              className="rounded-lg overflow-hidden flex flex-col"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border)",
              }}
            >
              <div
                className="flex items-center justify-between gap-2 px-3 py-2"
                style={{
                  borderBottom: "1px solid var(--border)",
                  background:
                    "color-mix(in srgb, var(--orange) 4%, transparent)",
                }}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Building size={11} style={{ color: "var(--orange)", flexShrink: 0 }} />
                  <span
                    className="text-[11.5px] font-bold truncate"
                    style={{ color: "var(--text-1)" }}
                  >
                    {b.bank}
                  </span>
                </div>
                <span
                  className="text-[9.5px] uppercase tracking-wider font-semibold"
                  style={{ color: "var(--text-4)" }}
                >
                  {b.formats.join(" / ")}
                </span>
              </div>
              <div className="flex flex-col gap-1.5 p-3 flex-1">
                <p
                  className="text-[11px]"
                  style={{ color: "var(--text-3)" }}
                >
                  {b.product}
                </p>
                <div className="flex items-center gap-2 text-[10px]" style={{ color: "var(--text-4)" }}>
                  <span>
                    <strong
                      className="tabular-nums"
                      style={{ color: "var(--text-2)" }}
                    >
                      {b.match_count}
                    </strong>{" "}
                    matches
                  </span>
                  {b.last_detected_at && (
                    <>
                      <span>·</span>
                      <span>last {relativeFrom(b.last_detected_at)}</span>
                    </>
                  )}
                </div>
                <p
                  className="text-[10px] italic truncate"
                  style={{ color: "var(--text-4)" }}
                  title={b.header_signature}
                >
                  Signature:{" "}
                  <code
                    style={{
                      color: "var(--text-3)",
                      fontFamily: "monospace",
                    }}
                  >
                    {b.header_signature.slice(0, 36)}
                    {b.header_signature.length > 36 ? "…" : ""}
                  </code>
                </p>
              </div>
              <div
                className="flex items-center justify-end gap-1 px-3 py-2"
                style={{ borderTop: "1px solid var(--border)" }}
              >
                <CardAction icon={Edit2} label="Edit" />
                <CardAction icon={CopyIcon} label="Clone" />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Footer */}
      <p
        className="text-[10.5px] italic text-center pt-2 leading-relaxed"
        style={{ color: "var(--text-4)" }}
      >
        Templates are per-business · stored encrypted · accuracy updates after every
        upload · prune unused entries from Settings.
      </p>
    </motion.div>
  );
}

function CardAction({
  icon: Icon,
  label,
  tone,
}: {
  icon: React.ComponentType<{ size?: number; style?: React.CSSProperties }>;
  label: string;
  tone?: "bad";
}) {
  const color = tone === "bad" ? "var(--red)" : "var(--text-3)";
  return (
    <button
      className="flex items-center gap-1 text-[10.5px] font-medium px-2 py-1 rounded cursor-pointer"
      style={{ color }}
    >
      <Icon size={10} />
      {label}
    </button>
  );
}

function SettingRow({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <div
      className="rounded-md p-2.5"
      style={{
        background: "var(--bg-primary)",
        border: "1px solid var(--border)",
      }}
    >
      <p
        className="text-[10px] uppercase tracking-wider font-bold mb-1"
        style={{ color: "var(--text-4)" }}
      >
        {label}
      </p>
      <p
        className="text-[12.5px] font-bold tabular-nums"
        style={{
          color: "var(--text-1)",
          fontFamily: "'Space Grotesk', sans-serif",
        }}
      >
        {value}
      </p>
      <p
        className="text-[10px] mt-0.5"
        style={{ color: "var(--text-4)" }}
      >
        {sub}
      </p>
    </div>
  );
}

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

export default UploadTemplatesScreen;
