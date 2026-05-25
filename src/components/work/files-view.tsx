"use client";

/* ═══════════════════════════════════════════════════════════════
   FilesView — /work/files equivalent.

   Per PRD §2.17 — v1 just lists files attached to jobs, sorted by
   recency. No full document management. Clicking a file opens the
   parent job's deliverable preview.
   ═══════════════════════════════════════════════════════════════ */

import {
  FileSpreadsheet,
  FileText,
  FileType,
  Search,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  DELIVERABLE_COLORS,
  type JobDeliverable,
  type Job,
} from "@/lib/procedures";
import { useAllJobs } from "@/lib/use-chat-procedure-job";

interface FilesViewProps {
  onOpenDeliverable: (jobId: string, deliverableKey: string) => void;
}

interface FileRow {
  job: Job;
  deliverable: JobDeliverable;
}

export function FilesView({ onOpenDeliverable }: FilesViewProps) {
  const [query, setQuery] = useState("");
  const allJobs = useAllJobs();

  const rows: FileRow[] = useMemo(() => {
    const all: FileRow[] = [];
    for (const j of allJobs) {
      for (const d of j.deliverables) {
        all.push({ job: j, deliverable: d });
      }
    }
    const q = query.trim().toLowerCase();
    return all.filter((r) => {
      if (!q) return true;
      return (
        r.deliverable.filename.toLowerCase().includes(q) ||
        r.job.client_name.toLowerCase().includes(q) ||
        r.job.procedure_name.toLowerCase().includes(q)
      );
    });
  }, [query, allJobs]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2
            className="text-[18px] font-bold leading-tight"
            style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
          >
            Files
          </h2>
          <p className="text-[12px] mt-0.5" style={{ color: "var(--text-3)" }}>
            All deliverables Riko has produced, most recent first
          </p>
        </div>
        <div
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md flex-shrink-0"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border)",
            minWidth: 220,
          }}
        >
          <Search size={12} style={{ color: "var(--text-4)" }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by filename or client"
            className="text-[11.5px] bg-transparent outline-none flex-1 min-w-0"
            style={{ color: "var(--text-1)" }}
          />
        </div>
      </div>

      <div
        className="rounded-md overflow-hidden"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        {rows.map((row, i) => {
          const Icon =
            row.deliverable.type === "xlsx"
              ? FileSpreadsheet
              : row.deliverable.type === "docx"
              ? FileText
              : FileType;
          return (
            <button
              key={`${row.job.id}-${row.deliverable.key}`}
              onClick={() => onOpenDeliverable(row.job.id, row.deliverable.key)}
              className="w-full flex items-center gap-3 px-4 py-3 cursor-pointer text-left"
              style={{
                borderTop: i === 0 ? "none" : "1px solid var(--border)",
              }}
            >
              <Icon
                size={18}
                style={{
                  color: DELIVERABLE_COLORS[row.deliverable.type],
                  flexShrink: 0,
                }}
              />
              <div className="flex-1 min-w-0">
                <p
                  className="text-[12px] font-semibold truncate"
                  style={{ color: "var(--text-1)" }}
                >
                  {row.deliverable.filename}
                </p>
                <p className="text-[10.5px]" style={{ color: "var(--text-3)" }}>
                  {row.job.client_name} · {row.job.procedure_name}
                </p>
              </div>
              <div className="text-right flex-shrink-0">
                <p className="text-[10.5px]" style={{ color: "var(--text-4)" }}>
                  {row.job.age}
                </p>
                <p className="text-[10px] tabular-nums" style={{ color: "var(--text-4)" }}>
                  {row.deliverable.size_kb} KB
                </p>
              </div>
            </button>
          );
        })}
        {rows.length === 0 && (
          <p
            className="text-[12px] italic text-center py-8"
            style={{ color: "var(--text-4)" }}
          >
            No files match — try a different search.
          </p>
        )}
      </div>
    </div>
  );
}
