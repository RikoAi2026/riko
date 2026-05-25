"use client";

/* ═══════════════════════════════════════════════════════════════
   JobsKanban — four-column lifecycle view.

   In Progress · Needs Attention · Ready for Review · Viewed
   Per PRD §1.4 / §2.4. Mobile collapses to a vertical stack of
   sections, each with its column header.
   ═══════════════════════════════════════════════════════════════ */

import { JobCard } from "./job-card";
import {
  STATUS_LABELS,
  STATUS_COLORS,
  type JobStatus,
} from "@/lib/procedures";
import { useAllJobs } from "@/lib/use-chat-procedure-job";

interface JobsKanbanProps {
  onOpenJob: (jobId: string) => void;
}

const COLUMNS: JobStatus[] = ["in_progress", "needs_attention", "ready_for_review", "viewed"];

export function JobsKanban({ onOpenJob }: JobsKanbanProps) {
  // Merged list — seed JOBS + chat-spawned runs (newest first)
  const allJobs = useAllJobs();
  const byStatus = COLUMNS.map((s) => ({
    status: s,
    jobs: allJobs.filter((j) => j.status === s),
  }));

  return (
    <div className="flex flex-col gap-4">
      {/* Hero copy */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2
            className="text-[18px] font-bold leading-tight"
            style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
          >
            Jobs
          </h2>
          <p className="text-[12px] mt-0.5" style={{ color: "var(--text-3)" }}>
            Active and recent procedure runs across your clients
          </p>
        </div>
        <div className="hidden sm:flex items-center gap-1.5 text-[10.5px]" style={{ color: "var(--text-4)" }}>
          {COLUMNS.map((s) => {
            const count = allJobs.filter((j) => j.status === s).length;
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

      {/* Kanban columns — horizontal scroll on narrow viewports */}
      <div
        className="grid gap-3"
        style={{
          gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
        }}
      >
        {byStatus.map(({ status, jobs }) => (
          <section
            key={status}
            className="rounded-md flex flex-col"
            style={{
              background: "var(--bg-primary)",
              border: "1px solid var(--border)",
              minHeight: 260,
            }}
          >
            <header
              className="flex items-center justify-between px-3 py-2.5"
              style={{ borderBottom: "1px solid var(--border)" }}
            >
              <div className="flex items-center gap-1.5">
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ background: STATUS_COLORS[status] }}
                />
                <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--text-2)" }}>
                  {STATUS_LABELS[status]}
                </span>
              </div>
              <span
                className="text-[10px] font-semibold tabular-nums px-1.5 py-0.5 rounded"
                style={{ background: "var(--bg-surface)", color: "var(--text-3)" }}
              >
                {jobs.length}
              </span>
            </header>

            {/* Cards */}
            <div className="flex flex-col gap-2 p-2 flex-1">
              {jobs.map((j) => (
                <JobCard key={j.id} job={j} onClick={onOpenJob} />
              ))}
              {jobs.length === 0 && (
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
