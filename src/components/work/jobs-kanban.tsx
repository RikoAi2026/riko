"use client";

/* ═══════════════════════════════════════════════════════════════
   JobsKanban — the work board (the Phase 3 spine).

   Default view is the four-status lifecycle (In Progress · Needs
   Attention · Ready for Review · Viewed), per PRD §1.4 / §2.4. A single
   controls row lets you re-group by Client or Period and filter to one
   client — the Basis "close board": see all of a client's work for a
   period at a glance. Held deliberately to ONE chip row + ONE toggle so
   the board still opens calm. Mobile collapses to a vertical stack.
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import { JobCard } from "./job-card";
import {
  STATUS_LABELS,
  STATUS_COLORS,
  jobPeriod,
  type Job,
  type JobStatus,
} from "@/lib/procedures";
import { useAllJobs } from "@/lib/use-chat-procedure-job";

interface JobsKanbanProps {
  onOpenJob: (jobId: string) => void;
}

const COLUMNS: JobStatus[] = ["in_progress", "needs_attention", "ready_for_review", "viewed"];

type GroupBy = "status" | "client" | "period";
const GROUP_OPTIONS: { id: GroupBy; label: string }[] = [
  { id: "status", label: "Status" },
  { id: "client", label: "Client" },
  { id: "period", label: "Period" },
];

interface Column {
  key: string;
  label: string;
  color?: string;
  jobs: Job[];
}

export function JobsKanban({ onOpenJob }: JobsKanbanProps) {
  // Merged list — seed JOBS + chat-spawned runs (newest first)
  const allJobs = useAllJobs();
  const [groupBy, setGroupBy] = useState<GroupBy>("status");
  const [clientFilter, setClientFilter] = useState<string>("all");

  const clients = Array.from(new Set(allJobs.map((j) => j.client_name))).sort();
  const filtered =
    clientFilter === "all"
      ? allJobs
      : allJobs.filter((j) => j.client_name === clientFilter);

  // Build the columns from the active grouping. Status keeps the exact
  // four-column board; Client/Period re-bucket the same cards.
  let columns: Column[];
  if (groupBy === "status") {
    columns = COLUMNS.map((s) => ({
      key: s,
      label: STATUS_LABELS[s],
      color: STATUS_COLORS[s],
      jobs: filtered.filter((j) => j.status === s),
    }));
  } else if (groupBy === "client") {
    const names = Array.from(new Set(filtered.map((j) => j.client_name))).sort();
    columns = names.map((n) => ({
      key: n,
      label: n,
      jobs: filtered.filter((j) => j.client_name === n),
    }));
  } else {
    const periods = Array.from(
      new Set(filtered.map((j) => jobPeriod(j) ?? "Untagged")),
    );
    columns = periods.map((p) => ({
      key: p,
      label: p,
      jobs: filtered.filter((j) => (jobPeriod(j) ?? "Untagged") === p),
    }));
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Hero copy + status counts */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2
            className="text-[18px] font-bold leading-tight"
            style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
          >
            Board
          </h2>
          <p className="text-[12px] mt-0.5" style={{ color: "var(--text-3)" }}>
            Every procedure run, across your clients — grouped how you need it
          </p>
        </div>
        <div
          className="hidden sm:flex items-center gap-1.5 text-[10.5px]"
          style={{ color: "var(--text-4)" }}
        >
          {COLUMNS.map((s) => {
            const count = filtered.filter((j) => j.status === s).length;
            return (
              <span
                key={s}
                className="px-1.5 py-0.5 rounded font-medium tabular-nums"
                style={{
                  background: `color-mix(in srgb, ${STATUS_COLORS[s]} 8%, transparent)`,
                  color: STATUS_COLORS[s],
                  border: `1px solid color-mix(in srgb, ${STATUS_COLORS[s]} 25%, transparent)`,
                }}
              >
                {STATUS_LABELS[s]} {count}
              </span>
            );
          })}
        </div>
      </div>

      {/* Controls — one row: group-by toggle + client filter chips */}
      <div className="flex flex-wrap items-center gap-2">
        <div
          className="inline-flex items-center rounded-md p-0.5 flex-shrink-0"
          style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}
        >
          {GROUP_OPTIONS.map((o) => {
            const active = groupBy === o.id;
            return (
              <button
                key={o.id}
                onClick={() => setGroupBy(o.id)}
                className="text-[11px] font-semibold px-2.5 py-1 rounded cursor-pointer transition-colors"
                style={{
                  background: active ? "var(--bg-surface)" : "transparent",
                  color: active ? "var(--text-1)" : "var(--text-3)",
                  boxShadow: active ? "0 1px 2px rgba(0,0,0,0.06)" : "none",
                }}
                title={`Group the board by ${o.label.toLowerCase()}`}
              >
                {o.label}
              </button>
            );
          })}
        </div>
        <div className="w-px h-5 flex-shrink-0" style={{ background: "var(--border)" }} />
        <div className="flex flex-wrap items-center gap-1">
          {["all", ...clients].map((c) => {
            const active = clientFilter === c;
            return (
              <button
                key={c}
                onClick={() => setClientFilter(c)}
                className="text-[11px] font-medium px-2.5 py-1 rounded-full cursor-pointer transition-colors"
                style={{
                  background: active
                    ? "color-mix(in srgb, var(--green) 12%, transparent)"
                    : "var(--bg-primary)",
                  color: active ? "var(--green)" : "var(--text-3)",
                  border: `1px solid ${active ? "color-mix(in srgb, var(--green) 35%, transparent)" : "var(--border)"}`,
                }}
              >
                {c === "all" ? "All clients" : c}
              </button>
            );
          })}
        </div>
      </div>

      {/* Columns — horizontal wrap on narrow viewports */}
      <div
        className="grid gap-3"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}
      >
        {columns.map((col) => (
          <section
            key={col.key}
            className="rounded-md flex flex-col"
            style={{
              background: "var(--bg-primary)",
              border: "1px solid var(--border)",
              minHeight: 260,
            }}
          >
            <header
              className="flex items-center justify-between px-3 py-2.5 gap-2"
              style={{ borderBottom: "1px solid var(--border)" }}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                {col.color && (
                  <span
                    className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                    style={{ background: col.color }}
                  />
                )}
                <span
                  className="text-[11px] font-bold uppercase tracking-wider truncate"
                  style={{ color: "var(--text-2)" }}
                >
                  {col.label}
                </span>
              </div>
              <span
                className="text-[10px] font-semibold tabular-nums px-1.5 py-0.5 rounded flex-shrink-0"
                style={{ background: "var(--bg-surface)", color: "var(--text-3)" }}
              >
                {col.jobs.length}
              </span>
            </header>

            <div className="flex flex-col gap-2 p-2 flex-1">
              {col.jobs.map((j) => (
                <JobCard key={j.id} job={j} onClick={onOpenJob} />
              ))}
              {col.jobs.length === 0 && (
                <p
                  className="text-[10.5px] italic px-2 py-3 text-center"
                  style={{ color: "var(--text-4)" }}
                >
                  Nothing here right now
                </p>
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
