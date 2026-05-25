"use client";

/* ═══════════════════════════════════════════════════════════════
   WorkScreen — the Riko Procedures surface.

   Library / Jobs / Files three-tab strip with internal state for:
   - active sub-tab
   - selected procedure (for intake modal)
   - selected job (for detail view)
   - selected deliverable (for preview pane)

   Per PRD §2.2 the surface lives at /work — but this codebase uses
   single-page tab-swap (not URL routes), so we manage all sub-state
   inside this component and slot into the existing tab system.
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import { LibraryView } from "../work/library-view";
import { JobsKanban } from "../work/jobs-kanban";
import { FilesView } from "../work/files-view";
import { JobDetail } from "../work/job-detail";
import { ProcedureIntakeModal } from "../work/procedure-intake-modal";
import { DeliverablePreviewPane } from "../work/deliverable-preview-pane";
import { getProcedure, getJob } from "@/lib/procedures";

type SubTab = "library" | "jobs" | "files";

const SUB_TABS: { id: SubTab; label: string }[] = [
  { id: "library", label: "Library" },
  { id: "jobs", label: "Jobs" },
  { id: "files", label: "Files" },
];

export function WorkScreen() {
  const [sub, setSub] = useState<SubTab>("library");
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [intakeSlug, setIntakeSlug] = useState<string | null>(null);
  const [previewJobId, setPreviewJobId] = useState<string | null>(null);
  const [previewKey, setPreviewKey] = useState<string | null>(null);

  const activeJob = activeJobId ? (getJob(activeJobId) ?? null) : null;
  const intakeProcedure = intakeSlug ? (getProcedure(intakeSlug) ?? null) : null;

  // When a procedure starts from the Library, drop the user into the Jobs tab
  // and simulate a new in-progress job by pinning job-001 (the live MIS run).
  const handleStartProcedure = (slug: string) => {
    setIntakeSlug(null);
    setSub("jobs");
    // In a real implementation, this would POST to procedure-run and return
    // a new job id. For the mockup we just navigate to Jobs and pretend.
    void slug;
  };

  return (
    <div className="flex flex-col h-full">
      {/* If a job is open, render the detail view full-bleed */}
      {activeJob ? (
        <JobDetail
          job={activeJob}
          onBack={() => setActiveJobId(null)}
          onOpenDeliverable={(jobId, key) => {
            setPreviewJobId(jobId);
            setPreviewKey(key);
          }}
        />
      ) : (
        <>
          {/* Sub-tab strip */}
          <div
            className="flex items-center gap-1 mb-5 flex-shrink-0"
            style={{ borderBottom: "1px solid var(--border)" }}
          >
            {SUB_TABS.map((t) => {
              const active = sub === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setSub(t.id)}
                  className="text-[13px] font-semibold px-3 py-2 cursor-pointer relative"
                  style={{
                    color: active ? "var(--text-1)" : "var(--text-3)",
                  }}
                >
                  {t.label}
                  {active && (
                    <span
                      className="absolute left-0 right-0 bottom-[-1px] h-[2px]"
                      style={{ background: "var(--text-1)" }}
                    />
                  )}
                </button>
              );
            })}
            <div className="flex-1" />
            <span
              className="hidden sm:inline text-[10px] italic ml-2"
              style={{ color: "var(--text-4)" }}
            >
              Riko does accounting.
            </span>
          </div>

          {/* Sub-tab content */}
          {sub === "library" && (
            <LibraryView onStartProcedure={(slug) => setIntakeSlug(slug)} />
          )}
          {sub === "jobs" && <JobsKanban onOpenJob={(id) => setActiveJobId(id)} />}
          {sub === "files" && (
            <FilesView
              onOpenDeliverable={(jobId, key) => {
                setPreviewJobId(jobId);
                setPreviewKey(key);
              }}
            />
          )}
        </>
      )}

      {/* Intake modal */}
      <ProcedureIntakeModal
        procedure={intakeProcedure}
        onClose={() => setIntakeSlug(null)}
        onStart={handleStartProcedure}
      />

      {/* Deliverable preview pane */}
      <DeliverablePreviewPane
        jobId={previewJobId}
        deliverableKey={previewKey}
        onClose={() => {
          setPreviewJobId(null);
          setPreviewKey(null);
        }}
      />
    </div>
  );
}
