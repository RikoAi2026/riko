"use client";

/* ═══════════════════════════════════════════════════════════════
   JobCard — kanban tile.

   Lock icon, age timestamp, title, client subtitle, 2-line preview,
   file chips with type-color indicators, overflow menu — straight
   port of Basis's job card.
   ═══════════════════════════════════════════════════════════════ */

import { Lock, Unlock, MoreHorizontal, FileSpreadsheet, FileText, FileType, Clock, MessageCircle } from "lucide-react";
import { motion } from "framer-motion";
import { type Job, DELIVERABLE_COLORS, jobPeriod } from "@/lib/procedures";

interface JobCardProps {
  job: Job;
  onClick: (jobId: string) => void;
}

export function JobCard({ job, onClick }: JobCardProps) {
  const period = jobPeriod(job);
  return (
    <motion.button
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16 }}
      whileHover={{ y: -1 }}
      onClick={() => onClick(job.id)}
      className="w-full text-left rounded-md flex flex-col cursor-pointer"
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
        padding: 12,
      }}
    >
      {/* Top row — lock + age + overflow */}
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          {job.locked ? (
            <Lock size={10} style={{ color: "var(--text-4)", flexShrink: 0 }} />
          ) : (
            <Unlock size={10} style={{ color: "var(--text-4)", flexShrink: 0 }} />
          )}
          <span className="text-[9.5px]" style={{ color: "var(--text-4)" }}>
            {job.age}
          </span>
          {job.triggered_by === "schedule" && (
            <span
              className="text-[8.5px] uppercase tracking-wider font-semibold px-1 py-0.5 rounded inline-flex items-center gap-0.5"
              style={{
                color: "var(--text-3)",
                background: "var(--bg-primary)",
              }}
              title="Started by a scheduled cron run"
            >
              <Clock size={8} />
              Cron
            </span>
          )}
          {job.triggered_by === "whatsapp" && (
            <span
              className="text-[8.5px] uppercase tracking-wider font-semibold px-1.5 py-0.5 rounded inline-flex items-center gap-0.5"
              style={{
                color: "#075E54",
                background: "color-mix(in srgb, #25D366 18%, transparent)",
                border: "1px solid color-mix(in srgb, #25D366 32%, transparent)",
              }}
              title="Started from a WhatsApp message"
            >
              <MessageCircle size={8} />
              WhatsApp
            </span>
          )}
        </div>
        <MoreHorizontal size={12} style={{ color: "var(--text-4)", flexShrink: 0 }} />
      </div>

      {/* Title */}
      <h4
        className="text-[12px] font-bold leading-tight mb-0.5"
        style={{ color: "var(--text-1)" }}
      >
        {job.procedure_name}
      </h4>

      {/* Client + period */}
      <div className="flex items-center gap-1.5 mb-2 min-w-0">
        <p className="text-[10.5px] truncate" style={{ color: "var(--text-3)" }}>
          {job.client_name}
        </p>
        {period && (
          <span
            className="text-[8.5px] font-semibold px-1.5 py-0.5 rounded flex-shrink-0"
            style={{
              color: "var(--text-3)",
              background: "var(--bg-primary)",
              border: "1px solid var(--border)",
            }}
            title="Period this job covers"
          >
            {period}
          </span>
        )}
      </div>

      {/* 2-line preview */}
      <p
        className="text-[10.5px] leading-snug mb-2.5"
        style={{
          color: "var(--text-2)",
          display: "-webkit-box",
          WebkitLineClamp: 2,
          WebkitBoxOrient: "vertical",
          overflow: "hidden",
        }}
      >
        {job.preview}
      </p>

      {/* File chips */}
      {job.deliverables.length > 0 && (
        <div className="flex items-center gap-1 flex-wrap">
          {job.deliverables.map((d) => {
            const Icon =
              d.type === "xlsx" ? FileSpreadsheet : d.type === "docx" ? FileText : FileType;
            return (
              <span
                key={d.key}
                className="inline-flex items-center gap-1 text-[9.5px] font-medium px-1.5 py-0.5 rounded"
                style={{
                  background: `color-mix(in srgb, ${DELIVERABLE_COLORS[d.type]} 10%, transparent)`,
                  color: DELIVERABLE_COLORS[d.type],
                  border: `1px solid color-mix(in srgb, ${DELIVERABLE_COLORS[d.type]} 28%, transparent)`,
                }}
              >
                <Icon size={9} />
                {d.type.toUpperCase()}
              </span>
            );
          })}
        </div>
      )}
    </motion.button>
  );
}
