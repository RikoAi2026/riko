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

import { useEffect, useState } from "react";
import { LibraryView } from "../work/library-view";
import { JobsKanban } from "../work/jobs-kanban";
import { FilesView } from "../work/files-view";
import { JobDetail } from "../work/job-detail";
import { ProcedureIntakeModal } from "../work/procedure-intake-modal";
import { KnowledgeScreen } from "./knowledge";
import { getProcedure } from "@/lib/procedures";
import {
  findJobAcrossSources,
  useChatJobsList,
  spawnProcedureJob,
} from "@/lib/use-chat-procedure-job";

/** Fire the global open-deliverable event. The preview pane is
 *  mounted in page.tsx and listens for this so it can be opened from
 *  any surface — chat thread, Today, Work, Files. */
function openDeliverable(jobId: string, deliverableKey: string) {
  window.dispatchEvent(
    new CustomEvent("riko:open-deliverable", {
      detail: { jobId, deliverableKey },
    }),
  );
}

type SubTab = "library" | "skills" | "jobs" | "files";

const SUB_TABS: { id: SubTab; label: string }[] = [
  { id: "jobs", label: "Board" },
  { id: "library", label: "Procedures" },
  { id: "skills", label: "Skills" },
  { id: "files", label: "Files" },
];

export function WorkScreen() {
  const [sub, setSub] = useState<SubTab>("jobs");
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [intakeSlug, setIntakeSlug] = useState<string | null>(null);
  // NOTE: deliverable preview state lives in page.tsx now (global) so
  // chat / Today / Files can all open it. WorkScreen just dispatches.

  // Subscribe to chat-spawned jobs so the kanban / detail re-render
  // when a new job lands from chat.
  useChatJobsList();

  // riko:open-job — fired from ChatProcedureLaunch's "Open Job ▸" chip
  // and from JobDetail's "Re-run" CTA. Lands us on the kanban with the
  // specific Job opened.
  useEffect(() => {
    const handler = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (typeof id !== "string") return;
      setActiveJobId(id);
      setSub("jobs");
    };
    window.addEventListener("riko:open-job", handler as EventListener);
    return () => window.removeEventListener("riko:open-job", handler as EventListener);
  }, []);

  // riko:open-skills — Skills merged into this hub. Anything that used
  // to navigate to the standalone "knowledge" route (e.g. Job detail's
  // "Edit in Skills") now lands here and we switch to the Skills sub-tab.
  useEffect(() => {
    const handler = () => {
      setActiveJobId(null);
      setSub("skills");
    };
    window.addEventListener("riko:open-skills", handler);
    return () => window.removeEventListener("riko:open-skills", handler);
  }, []);

  // riko:open-procedures — the reverse cross-link, fired from the Skills
  // hero so the two surfaces point at each other (run vs edit).
  useEffect(() => {
    const handler = () => {
      setActiveJobId(null);
      setSub("library");
    };
    window.addEventListener("riko:open-procedures", handler);
    return () => window.removeEventListener("riko:open-procedures", handler);
  }, []);

  const activeJob = activeJobId ? (findJobAcrossSources(activeJobId) ?? null) : null;
  const intakeProcedure = intakeSlug ? (getProcedure(intakeSlug) ?? null) : null;

  // Starting a procedure from the Library spawns a real job into the
  // shared store and animates it through to ready_for_review with
  // deliverables (the same lifecycle the chat path drives), then opens
  // the job detail so the user watches it run to the output — instead
  // of the old no-op that just flipped to the board and stalled.
  const handleStartProcedure = (slug: string) => {
    setIntakeSlug(null);
    const proc = getProcedure(slug);
    const periodSlot = proc?.input_schema.find((s) =>
      /period|as[_-]?of|week|quarter|month|fy|date/i.test(s.slot_key),
    );
    const period = periodSlot?.tally_resolved ?? "May 2026";
    const id = spawnProcedureJob({ slug, period, company: "Bandra Soap" });
    setSub("jobs");
    if (id) setActiveJobId(id);
  };

  return (
    <div className="flex flex-col h-full">
      {/* If a job is open, render the detail view full-bleed */}
      {activeJob ? (
        <JobDetail
          job={activeJob}
          onBack={() => setActiveJobId(null)}
          onOpenDeliverable={openDeliverable}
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
          {sub === "skills" && (
            <KnowledgeScreen
              onAskRiko={(q) =>
                window.dispatchEvent(
                  new CustomEvent("riko:ask-riko", { detail: q }),
                )
              }
            />
          )}
          {sub === "jobs" && <JobsKanban onOpenJob={(id) => setActiveJobId(id)} />}
          {sub === "files" && (
            <FilesView onOpenDeliverable={openDeliverable} />
          )}
        </>
      )}

      {/* Intake modal — preview pane lives globally in page.tsx */}
      <ProcedureIntakeModal
        procedure={intakeProcedure}
        onClose={() => setIntakeSlug(null)}
        onStart={handleStartProcedure}
      />
    </div>
  );
}
