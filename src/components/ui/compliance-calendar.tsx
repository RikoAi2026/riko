"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { Calendar, AlertTriangle, Clock, CircleDot, ArrowRight, Users, ChevronDown } from "lucide-react";
import { COMPLIANCE_ITEMS } from "@/lib/data";
import { askRiko } from "@/components/screens-shared/run-dropdown";

/** How many items show when collapsed. Top N most-urgent. */
const DEFAULT_VISIBLE = 3;

/* ------------------------------------------------------------------ */
/*  Severity color map                                                */
/* ------------------------------------------------------------------ */
const severityColor: Record<string, string> = {
  urgent: "var(--red)",
  soon: "var(--yellow)",
  upcoming: "var(--blue)",
};

const severityIcon: Record<string, React.ReactNode> = {
  urgent: <AlertTriangle size={12} />,
  soon: <Clock size={12} />,
  upcoming: <CircleDot size={12} />,
};

/* ------------------------------------------------------------------ */
/*  ComplianceCalendar                                                */
/* ------------------------------------------------------------------ */
export function ComplianceCalendar() {
  const [expanded, setExpanded] = useState(false);
  const visibleItems = expanded
    ? COMPLIANCE_ITEMS
    : COMPLIANCE_ITEMS.slice(0, DEFAULT_VISIBLE);
  const hiddenCount = COMPLIANCE_ITEMS.length - DEFAULT_VISIBLE;

  return (
    <div
      className="rounded-md p-4"
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
      }}
    >
      {/* Header */}
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        <Calendar size={16} style={{ color: "var(--text-2)" }} />
        <h3
          className="text-sm font-bold"
          style={{ color: "var(--text-1)" }}
        >
          Compliance Calendar
        </h3>
        <span
          className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
          style={{
            background: "color-mix(in srgb, var(--blue) 15%, transparent)",
            color: "var(--blue)",
          }}
        >
          Next {COMPLIANCE_ITEMS.length} deadlines
        </span>
      </div>

      {/* Urgency Legend */}
      <div className="flex flex-wrap items-center gap-3 mb-4">
        {[
          { label: "Urgent (\u22647 days)", color: "var(--red)" },
          { label: "Soon (\u226414 days)", color: "var(--yellow)" },
          { label: "Upcoming", color: "var(--blue)" },
        ].map((l) => (
          <span
            key={l.label}
            className="flex items-center gap-1.5 text-[10px]"
            style={{ color: "var(--text-4)" }}
          >
            <span
              className="w-2 h-2 rounded-full flex-shrink-0"
              style={{ background: l.color }}
            />
            {l.label}
          </span>
        ))}
      </div>

      {/* Calendar Items — top 3 by default, expand to see all.
          Most-urgent first thanks to the data being already sorted
          by upcoming date. */}
      <div className="flex flex-col gap-2">
        {visibleItems.map((item, i) => {
          const color = severityColor[item.severity] ?? "var(--text-4)";
          const [day, month] = item.dateShort.split(" ");

          return (
            <motion.div
              key={`${item.title}-${i}`}
              initial={{ opacity: 0, x: -12 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.35, delay: i * 0.04, ease: "easeOut" }}
              className="group flex items-stretch gap-3 rounded-md overflow-hidden cursor-pointer transition-all hover:translate-x-0.5"
              style={{
                background: "var(--bg-surface)",
                borderLeft: `2px solid ${color}`,
                borderTop: "1px solid var(--border)",
                borderRight: "1px solid var(--border)",
                borderBottom: "1px solid var(--border)",
              }}
            >
              {/* Date badge */}
              <div
                className="flex flex-col items-center justify-center py-2.5 px-3 flex-shrink-0"
                style={{ minWidth: 64 }}
              >
                <span
                  className="text-lg font-semibold leading-none tabular-nums"
                  style={{
                    color: "var(--text-1)",
                    fontFamily: "'Space Grotesk', sans-serif",
                    letterSpacing: "-0.02em",
                  }}
                >
                  {day}
                </span>
                <span
                  className="text-[10px] uppercase font-semibold tracking-wider mt-0.5"
                  style={{ color: "var(--text-4)" }}
                >
                  {month}
                </span>
              </div>

              {/* Middle: title + meta */}
              <div className="flex-1 min-w-0 py-2 pr-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span style={{ color }}>
                    {severityIcon[item.severity]}
                  </span>
                  <p
                    className="text-sm font-semibold leading-tight"
                    style={{ color: "var(--text-1)" }}
                  >
                    {item.title}
                  </p>
                </div>
                <p
                  className="text-[10px] mt-0.5 uppercase tracking-wider font-medium"
                  style={{ color: "var(--text-4)" }}
                >
                  {item.section}
                </p>
                <p
                  className="text-xs mt-1 leading-snug"
                  style={{ color: "var(--text-3)" }}
                >
                  {item.description}
                </p>
              </div>

              {/* Right: clients, amount, CTA */}
              <div className="flex flex-col items-end justify-between py-2 pr-3 pl-1 flex-shrink-0 gap-1">
                <div className="flex items-center gap-1.5 flex-wrap justify-end">
                  <span
                    className="inline-flex items-center gap-1 text-[10px] font-medium tabular-nums"
                    style={{ color: "var(--text-3)" }}
                  >
                    <Users size={10} />
                    {item.clients} {item.clients === 1 ? "client" : "clients"}
                  </span>
                  {item.amount && item.amount !== "\u2014" && (
                    <span
                      className="text-[10px] font-semibold tabular-nums"
                      style={{
                        color,
                        fontFamily: "'Space Grotesk', sans-serif",
                      }}
                    >
                      {item.amount}
                    </span>
                  )}
                </div>

                <button
                  className="inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer transition-opacity hover:opacity-80 whitespace-nowrap"
                  style={{ color }}
                  onClick={() => {
                    /* If the item is wired to a Riko procedure, fire the
                       chat-launch flow. Otherwise it's a deadline without
                       a procedure (e.g., Advance Tax) — open chat with a
                       generic question so the user can ask Riko to draft
                       a plan. */
                    if (item.procedure_slug) {
                      const period = item.procedure_period ?? "this period";
                      askRiko(
                        `Run ${item.procedure_slug.replace(/-/g, " ")} for ${period}`,
                      );
                    } else {
                      askRiko(
                        `Help me prepare for ${item.title} (due ${item.dateShort})`,
                      );
                    }
                  }}
                >
                  Prepare
                  <ArrowRight size={10} />
                </button>
              </div>
            </motion.div>
          );
        })}
      </div>

      {/* Expand / collapse toggle.
         Default-collapsed keeps Reports landing focused on top-3
         most-urgent. Expand shows the full forward calendar. */}
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-3 flex items-center gap-1 text-[11px] font-semibold cursor-pointer hover:underline"
          style={{ color: "var(--text-3)" }}
        >
          <ChevronDown
            size={11}
            style={{
              transform: expanded ? "rotate(180deg)" : "rotate(0deg)",
              transition: "transform 0.18s",
            }}
          />
          {expanded
            ? `Show top ${DEFAULT_VISIBLE} only`
            : `See all ${COMPLIANCE_ITEMS.length} deadlines`}
        </button>
      )}

      {/* Footer note */}
      <p
        className="text-[10px] mt-3 leading-relaxed italic"
        style={{ color: "var(--text-4)" }}
      >
        Auto-generated from your client portfolio · Prepare hands off to chat with the right procedure.
      </p>
    </div>
  );
}
