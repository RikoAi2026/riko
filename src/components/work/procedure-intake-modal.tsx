"use client";

/* ═══════════════════════════════════════════════════════════════
   ProcedureIntakeModal — direct port of Basis's intake pattern.

   Two-column Required | Value table. accepts:'file' slots show a
   drop-zone affordance; accepts:'tally' slots show a green
   "Pulled from Tally" auto-fill chip; accepts:'value' slots show
   a small inline value with an Edit affordance.

   Mockup-only — Start Job does not actually run anything yet.
   Calls onStart with the slug; caller decides what happens next.
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  X,
  Sparkles,
  Database,
  Upload,
  CheckCircle2,
  Edit2,
  Plus,
  CalendarClock,
  ChevronDown as ChevronDownIcon,
} from "lucide-react";
import {
  type Procedure,
  type ProcedureInputSlot,
  PRACTICE_LABELS,
  PRACTICE_COLORS,
} from "@/lib/procedures";
import { useLiveCompanyName } from "@/lib/live-data";

interface ProcedureIntakeModalProps {
  procedure: Procedure | null;
  onClose: () => void;
  onStart: (slug: string) => void;
}

export function ProcedureIntakeModal({
  procedure,
  onClose,
  onStart,
}: ProcedureIntakeModalProps) {
  const open = !!procedure;

  return (
    <AnimatePresence>
      {open && procedure && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-[80]"
            style={{
              background: "rgba(0,0,0,0.55)",
              backdropFilter: "blur(2px)",
            }}
            onClick={onClose}
          />

          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="fixed inset-0 z-[90] flex items-center justify-center p-4 pointer-events-none"
          >
            <div
              className="w-full max-w-2xl rounded-lg overflow-hidden pointer-events-auto flex flex-col"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border)",
                boxShadow: "0 24px 60px rgba(0,0,0,0.5)",
                maxHeight: "92vh",
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div
                className="px-6 py-4 flex items-start justify-between gap-3"
                style={{ borderBottom: "1px solid var(--border)" }}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <Sparkles
                    size={16}
                    style={{ color: "var(--text-2)", flexShrink: 0, marginTop: 2 }}
                  />
                  <div className="min-w-0">
                    <h3
                      className="text-[14px] font-bold leading-snug"
                      style={{ color: "var(--text-1)" }}
                    >
                      {procedure.name}
                    </h3>
                    <p
                      className="text-[11.5px] mt-1 leading-relaxed"
                      style={{ color: "var(--text-3)" }}
                    >
                      {procedure.description}
                    </p>
                    <div className="flex items-center gap-1 flex-wrap mt-2">
                      <span
                        className="text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full"
                        style={{
                          color: PRACTICE_COLORS[procedure.practice],
                          background: `color-mix(in srgb, ${PRACTICE_COLORS[procedure.practice]} 12%, transparent)`,
                          border: `1px solid color-mix(in srgb, ${PRACTICE_COLORS[procedure.practice]} 30%, transparent)`,
                        }}
                      >
                        {PRACTICE_LABELS[procedure.practice]}
                      </span>
                      {procedure.tags.map((t) => (
                        <span
                          key={t}
                          className="text-[9.5px] font-semibold px-1.5 py-0.5 rounded"
                          style={{
                            background: "var(--bg-primary)",
                            color: "var(--text-3)",
                            border: "1px solid var(--border)",
                          }}
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
                <button
                  onClick={onClose}
                  className="p-1.5 rounded-md cursor-pointer flex-shrink-0"
                  style={{ color: "var(--text-3)" }}
                  aria-label="Close"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Body — Required | Value table + Schedule picker */}
              <div className="flex-1 overflow-y-auto px-6 py-4">
                <SchedulePicker />
                {procedure.input_schema.length === 0 ? (
                  <div className="py-8 text-center">
                    <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
                      This skill takes no inputs.
                    </p>
                  </div>
                ) : (
                  <>
                    <div
                      className="grid mb-1"
                      style={{
                        gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.4fr)",
                      }}
                    >
                      <p
                        className="text-[10px] uppercase tracking-wider font-bold px-3 pb-1"
                        style={{ color: "var(--text-4)" }}
                      >
                        Required
                      </p>
                      <p
                        className="text-[10px] uppercase tracking-wider font-bold px-3 pb-1"
                        style={{ color: "var(--text-4)" }}
                      >
                        Value
                      </p>
                    </div>
                    <div
                      className="rounded-md overflow-hidden"
                      style={{ border: "1px solid var(--border)" }}
                    >
                      {procedure.input_schema.map((slot, i) => (
                        <IntakeSlotRow
                          key={slot.slot_key}
                          slot={slot}
                          isFirst={i === 0}
                        />
                      ))}
                    </div>
                  </>
                )}
              </div>

              {/* Footer */}
              <div
                className="px-6 py-3 flex items-center justify-end gap-2"
                style={{ borderTop: "1px solid var(--border)" }}
              >
                <button
                  onClick={onClose}
                  className="text-[12px] font-semibold px-4 py-2 rounded-md cursor-pointer"
                  style={{
                    color: "var(--text-3)",
                    background: "var(--bg-hover, var(--bg-primary))",
                  }}
                >
                  Cancel
                </button>
                <button
                  onClick={() => onStart(procedure.slug)}
                  className="text-[12px] font-semibold px-4 py-2 rounded-md cursor-pointer"
                  style={{
                    background: "var(--text-1)",
                    color: "var(--bg-surface)",
                  }}
                >
                  Start Job
                </button>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

/* ─────────────────────────────────────────────────────────────
   SchedulePicker — mock-only "Run on a schedule" affordance.
   Lets the user pick Daily / Weekly / Monthly but does not
   persist anything in v1. Per PRD §2.18 step 10.
   ─────────────────────────────────────────────────────────── */

function SchedulePicker() {
  const [open, setOpen] = useState(false);
  const [cadence, setCadence] = useState<"none" | "daily" | "weekly" | "monthly">("none");
  const [dayOfMonth, setDayOfMonth] = useState(1);

  return (
    <div
      className="rounded-md mb-4"
      style={{
        background: "var(--bg-primary)",
        border: "1px solid var(--border)",
      }}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2.5 cursor-pointer text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          <CalendarClock size={12} style={{ color: "var(--text-3)" }} />
          <span
            className="text-[11.5px] font-semibold"
            style={{ color: "var(--text-1)" }}
          >
            Run on a schedule
          </span>
          {cadence !== "none" && (
            <span
              className="text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded"
              style={{
                background: "color-mix(in srgb, var(--green) 12%, transparent)",
                color: "var(--green)",
                border: "1px solid color-mix(in srgb, var(--green) 30%, transparent)",
              }}
            >
              {cadence === "monthly" ? `Monthly · day ${dayOfMonth}` : cadence}
            </span>
          )}
        </div>
        <span
          className="text-[10px] flex items-center gap-1"
          style={{ color: "var(--text-4)" }}
        >
          {open ? "Hide" : "Set up"}
          <ChevronDownIcon
            size={11}
            style={{
              transform: open ? "rotate(0deg)" : "rotate(-90deg)",
              transition: "transform 150ms",
            }}
          />
        </span>
      </button>

      {open && (
        <div
          className="px-3 pb-3 flex flex-col gap-2"
          style={{ borderTop: "1px solid var(--border)" }}
        >
          <p
            className="text-[10.5px] mt-2.5 leading-relaxed"
            style={{ color: "var(--text-3)" }}
          >
            Set-and-forget. Riko runs this on cadence and notifies you when each
            run is ready for review.
          </p>
          <div className="flex items-center gap-1.5 flex-wrap">
            {(["none", "daily", "weekly", "monthly"] as const).map((c) => (
              <button
                key={c}
                onClick={() => setCadence(c)}
                className="text-[11px] font-semibold px-2.5 py-1 rounded-full cursor-pointer capitalize"
                style={{
                  background: cadence === c ? "var(--text-1)" : "var(--bg-surface)",
                  color: cadence === c ? "var(--bg-surface)" : "var(--text-2)",
                  border: `1px solid ${cadence === c ? "var(--text-1)" : "var(--border)"}`,
                }}
              >
                {c === "none" ? "Off" : c}
              </button>
            ))}
          </div>
          {cadence === "monthly" && (
            <div className="flex items-center gap-2 text-[11px]" style={{ color: "var(--text-3)" }}>
              <span>on day</span>
              <input
                type="number"
                min={1}
                max={28}
                value={dayOfMonth}
                onChange={(e) => setDayOfMonth(parseInt(e.target.value || "1", 10))}
                className="w-12 px-1.5 py-0.5 rounded text-center tabular-nums"
                style={{
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border)",
                  color: "var(--text-1)",
                }}
              />
              <span>of each month</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
   IntakeSlotRow — one row of the Required | Value table
   ─────────────────────────────────────────────────────────── */

function IntakeSlotRow({
  slot,
  isFirst,
}: {
  slot: ProcedureInputSlot;
  isFirst: boolean;
}) {
  return (
    <div
      className="grid"
      style={{
        gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.4fr)",
        borderTop: isFirst ? "none" : "1px solid var(--border)",
      }}
    >
      {/* Required column */}
      <div
        className="px-3 py-2.5"
        style={{
          background: "var(--bg-primary)",
          borderRight: "1px solid var(--border)",
        }}
      >
        <p className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>
          {slot.label}
          {slot.required && <span style={{ color: "var(--red)" }}> *</span>}
        </p>
        {slot.hint && (
          <p className="text-[10px] mt-0.5" style={{ color: "var(--text-4)" }}>
            {slot.hint}
          </p>
        )}
      </div>

      {/* Value column — varies by accepts */}
      <div className="px-3 py-2.5">
        <IntakeSlotValue slot={slot} />
      </div>
    </div>
  );
}

function IntakeSlotValue({ slot }: { slot: ProcedureInputSlot }) {
  // The company slot must name the live/selected company, never the
  // hardcoded mock default in the procedure definition.
  const liveCompanyName = useLiveCompanyName();
  const resolved =
    slot.slot_key === "company" ? liveCompanyName ?? slot.tally_resolved : slot.tally_resolved;
  if (slot.accepts === "tally") {
    return (
      <div
        className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-1 rounded-md"
        style={{
          background: "color-mix(in srgb, var(--green) 10%, transparent)",
          color: "var(--green)",
          border: "1px solid color-mix(in srgb, var(--green) 28%, transparent)",
        }}
      >
        <Database size={11} />
        Pulled from Tally · {resolved}
        <button
          className="ml-1 cursor-pointer hover:underline"
          style={{ color: "var(--green)" }}
          title="Edit"
        >
          <Edit2 size={9} />
        </button>
      </div>
    );
  }

  if (slot.accepts === "value") {
    return (
      <div className="flex items-center gap-2">
        <span
          className="text-[11.5px] font-semibold px-2 py-1 rounded-md inline-block"
          style={{
            background: "var(--bg-primary)",
            color: "var(--text-1)",
            border: "1px solid var(--border)",
          }}
        >
          {resolved}
        </span>
        <button
          className="text-[10.5px] flex items-center gap-1 cursor-pointer hover:underline"
          style={{ color: "var(--text-3)" }}
        >
          <Edit2 size={10} />
          Edit
        </button>
      </div>
    );
  }

  // accepts: 'file'
  return (
    <button
      className="w-full flex items-center justify-center gap-2 py-3 rounded-md cursor-pointer"
      style={{
        background: "var(--bg-primary)",
        border: "1px dashed var(--border)",
        color: "var(--text-3)",
      }}
    >
      <Upload size={12} />
      <span className="text-[11px] font-medium">
        {slot.multiple ? "Drag files or tap to attach" : "Drag a file or tap to attach"}
      </span>
      {slot.file_types && (
        <span className="text-[10px]" style={{ color: "var(--text-4)" }}>
          · {slot.file_types.map((t) => "." + t).join(" / ")}
        </span>
      )}
    </button>
  );
}
