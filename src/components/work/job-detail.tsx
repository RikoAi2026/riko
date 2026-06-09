"use client";

/* ═══════════════════════════════════════════════════════════════
   JobDetail — body pane + right-side Steps drawer.

   Per PRD §1.6 / §2.6. Two-pane desktop layout, single-pane mobile
   with the drawer accessible via "Steps · N" button.

   States:
   - in_progress → centered Working… checklist (PRD §1.7 / §2.7)
   - needs_attention → body shows pending_question banner
   - ready_for_review / viewed → full narrative body + deliverables
   ═══════════════════════════════════════════════════════════════ */

import { useI18n } from "@/lib/i18n-context";
import { getSkillFollowUps } from "@/lib/skill-followups";
import {
  ArrowLeft,
  Pencil,
  Plus,
  MoreHorizontal,
  ThumbsUp,
  ThumbsDown,
  Copy,
  ExternalLink,
  Sparkles,
  FileSpreadsheet,
  FileText,
  FileType,
  Loader2,
  MessageCircle,
  RotateCw,
  Activity,
  Database,
  Banknote,
  Landmark,
  HardDrive,
  Cpu,
  CheckCircle2,
  GraduationCap,
  type LucideIcon,
} from "lucide-react";
import {
  type Job,
  type JobActivity,
  STATUS_LABELS,
  STATUS_COLORS,
  DELIVERABLE_COLORS,
} from "@/lib/procedures";
import { RikoMark } from "@/components/ui/riko-mark";

interface JobDetailProps {
  job: Job;
  onBack: () => void;
  onOpenDeliverable: (jobId: string, deliverableKey: string) => void;
}

/** Fire a global app event (navigate / ask-riko / toast). */
function fireEvent(name: string, detail?: unknown) {
  try {
    window.dispatchEvent(new CustomEvent(name, { detail }));
  } catch {
    /* ignore */
  }
}

export function JobDetail({ job, onBack, onOpenDeliverable }: JobDetailProps) {
  const isWorking = job.status === "in_progress";
  const needsAttention = job.status === "needs_attention";

  return (
    <div className="flex flex-col h-full">
      {/* Header — back + title + status badge */}
      <header
        className="flex items-start justify-between gap-3 pb-3"
        style={{ borderBottom: "1px solid var(--border)" }}
      >
        <div className="flex items-start gap-2.5 min-w-0">
          <button
            onClick={onBack}
            className="p-1 rounded-md cursor-pointer flex-shrink-0"
            style={{ color: "var(--text-3)" }}
            aria-label="Back to jobs"
          >
            <ArrowLeft size={16} />
          </button>
          <div className="min-w-0">
            <h2
              className="text-[15px] font-bold leading-tight"
              style={{ color: "var(--text-1)" }}
            >
              {job.procedure_name}
              <span className="font-medium" style={{ color: "var(--text-3)" }}>
                {" "}
                · {job.client_name}
              </span>
            </h2>
            <p className="text-[10.5px] mt-0.5 flex items-center gap-1.5" style={{ color: "var(--text-3)" }}>
              <span
                className="inline-flex items-center gap-1 font-semibold uppercase tracking-wider"
                style={{ color: STATUS_COLORS[job.status] }}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ background: STATUS_COLORS[job.status] }}
                />
                {STATUS_LABELS[job.status]}
              </span>
              <span style={{ color: "var(--text-4)" }}>· {job.age}</span>
            </p>
          </div>
        </div>

        {/* Right-side actions */}
        <div className="flex items-center gap-1.5 flex-shrink-0">
          {!isWorking && (
            <>
              <button
                onClick={() =>
                  fireEvent(
                    "riko:ask-riko",
                    `Run ${job.procedure_slug.replace(/-/g, " ")} for June 2026`,
                  )
                }
                className="hidden md:flex items-center gap-1 text-[10.5px] font-semibold px-2 py-1 rounded-md cursor-pointer"
                style={{
                  background: "color-mix(in srgb, var(--green) 12%, transparent)",
                  color: "var(--green)",
                  border: "1px solid color-mix(in srgb, var(--green) 32%, transparent)",
                }}
                title="Launch this skill again for the next period via chat"
              >
                <RotateCw size={11} />
                Re-run for next period
              </button>
              <button
                onClick={() => {
                  fireEvent("riko:navigate", "knowledge");
                  fireEvent("riko:toast", `Opening the ${job.procedure_name} skill to edit`);
                }}
                className="hidden md:flex items-center gap-1 text-[10.5px] font-semibold px-2 py-1 rounded-md cursor-pointer"
                style={{
                  background: "var(--bg-surface)",
                  color: "var(--text-2)",
                  border: "1px solid var(--border)",
                }}
                title="Edit how Riko runs this — opens the skill in Knowledge"
              >
                <Pencil size={11} />
                Improve Skill
              </button>
              <button
                onClick={() => {
                  fireEvent("riko:navigate", "knowledge");
                  fireEvent("riko:toast", `Drafting a new skill from this ${job.procedure_name} job`);
                }}
                className="hidden md:flex items-center gap-1 text-[10.5px] font-semibold px-2 py-1 rounded-md cursor-pointer"
                style={{
                  background: "var(--bg-surface)",
                  color: "var(--text-2)",
                  border: "1px solid var(--border)",
                }}
                title="Turn this one-off into a reusable skill"
              >
                <Plus size={11} />
                Create Skill from Job
              </button>
            </>
          )}
          <button
            onClick={() => fireEvent("riko:toast", "Rename, archive, share — coming soon")}
            className="p-1 rounded-md cursor-pointer"
            style={{ color: "var(--text-3)" }}
            aria-label="More actions"
            title="More actions"
          >
            <MoreHorizontal size={14} />
          </button>
        </div>
      </header>

      {/* Single-column body — outcome-led, with the audit trail at the
          bottom. The old right-hand Steps drawer duplicated the Activity
          timeline (which already traces every step to its source), so
          it's gone; the page now reads top-to-bottom: what you got,
          then how Riko made it. */}
      <div className="flex-1 overflow-y-auto py-4">
        <div className="max-w-3xl mx-auto w-full">
          {isWorking ? (
            <WorkingView job={job} />
          ) : (
            <NarrativeBody
              job={job}
              onOpenDeliverable={onOpenDeliverable}
              needsAttention={needsAttention}
            />
          )}
        </div>
      </div>

      {/* Floating chat bubble — ask a follow-up about this job */}
      <button
        onClick={() =>
          fireEvent(
            "riko:ask-riko",
            `Tell me about the ${job.procedure_name} run for ${job.client_name}`,
          )
        }
        className="fixed bottom-[88px] md:bottom-6 right-4 md:right-6 z-40 flex items-center justify-center rounded-full shadow-lg cursor-pointer"
        style={{
          width: 48,
          height: 48,
          background: "var(--text-1)",
          color: "var(--bg-surface)",
        }}
        aria-label="Ask a follow-up about this job"
      >
        <MessageCircle size={20} />
      </button>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
   WorkingView — in_progress checklist
   ─────────────────────────────────────────────────────────── */

function WorkingView({ job }: { job: Job }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center justify-center py-12 min-h-[400px]">
      <div className="mb-4" style={{ color: "var(--text-1)" }}>
        <RikoMark size={56} mode="thinking" />
      </div>
      <p
        className="text-[15px] font-bold mb-4"
        style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
      >
        {t.working}
      </p>
      <ul className="flex flex-col gap-2 max-w-md mx-auto w-full">
        {job.steps.map((s) => (
          <li key={s.step_key} className="flex items-center gap-2.5">
            {s.state === "done" ? (
              <span
                className="w-4 h-4 rounded-full flex items-center justify-center flex-shrink-0"
                style={{ background: "var(--text-1)", color: "var(--bg-surface)" }}
              >
                <svg width="8" height="8" viewBox="0 0 8 8" fill="none">
                  <path
                    d="M1 4l2 2 4-4"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
            ) : s.state === "in_flight" ? (
              <Loader2 size={14} className="animate-spin flex-shrink-0" style={{ color: "var(--text-1)" }} />
            ) : (
              <span
                className="w-4 h-4 rounded-full flex-shrink-0"
                style={{
                  border: "1.5px solid var(--border)",
                  background: "transparent",
                }}
              />
            )}
            <span
              className="text-[12px]"
              style={{
                color:
                  s.state === "done"
                    ? "var(--text-3)"
                    : s.state === "in_flight"
                    ? "var(--text-1)"
                    : "var(--text-4)",
                fontWeight: s.state === "in_flight" ? 600 : 400,
              }}
            >
              {s.title}
              {s.state === "in_flight" && (
                <span style={{ color: "var(--text-4)", fontWeight: 400 }}>
                  {" · "}
                  {t.stepActive}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
      <p
        className="text-[10.5px] mt-6 max-w-sm text-center"
        style={{ color: "var(--text-4)" }}
      >
        {t.workingNote}
      </p>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
   ActivityTimeline — timestamped trail of what Riko did, with the
   source each action touched. Ramp-informed (Addendum I): the audit
   trail is the trust spine. Derives from steps + deliverables when
   the Job carries no hand-authored `activity`.
   ─────────────────────────────────────────────────────────── */

const ACTIVITY_ICON: Record<NonNullable<JobActivity["source"]>, LucideIcon> = {
  tally: Database,
  bank: Banknote,
  gst: Landmark,
  drive: HardDrive,
  compute: Cpu,
  render: FileSpreadsheet,
  post: CheckCircle2,
};

function activityClock(totalMin: number): string {
  const h24 = Math.floor(totalMin / 60) % 24;
  const m = totalMin % 60;
  const h12 = ((h24 + 11) % 12) + 1;
  return `${h12}:${m.toString().padStart(2, "0")} ${h24 < 12 ? "am" : "pm"}`;
}

function activitySource(title: string): NonNullable<JobActivity["source"]> {
  const t = title.toLowerCase();
  if (/tally|day ?book|ledger|voucher|chart of accounts/.test(t)) return "tally";
  if (/bank|utr|statement|recon|feed/.test(t)) return "bank";
  if (/gst|2b|3b|itc|return|tds/.test(t)) return "gst";
  if (/drive|upload|file|csv|xlsx|sheet|workbook/.test(t)) return "drive";
  if (/render|memo|draft|compose|format|propos/.test(t)) return "render";
  if (/post|sync/.test(t)) return "post";
  return "compute";
}

function deriveActivity(job: Job): JobActivity[] {
  if (job.activity && job.activity.length > 0) return job.activity;
  const base = 9 * 60 + 50; // 09:50 IST
  const done = job.steps.filter((s) => s.state === "done");
  const rows: JobActivity[] = done.map((s, i) => ({
    ts: activityClock(base + i * 2),
    verb: s.title,
    source: activitySource(s.title),
  }));
  job.deliverables.forEach((d, i) => {
    rows.push({
      ts: activityClock(base + done.length * 2 + i),
      verb: `Created ${d.filename}`,
      source: "drive",
      file: d.filename,
    });
  });
  return rows;
}

function ActivityTimeline({ job }: { job: Job }) {
  const rows = deriveActivity(job);
  if (rows.length === 0) return null;
  return (
    <section
      className="rounded-lg p-4"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <div className="flex items-center gap-2 mb-3">
        <Activity size={14} style={{ color: "var(--text-2)" }} />
        <p className="text-[12px] font-bold" style={{ color: "var(--text-1)" }}>
          Activity
        </p>
        <span className="text-[10px]" style={{ color: "var(--text-4)" }}>
          · every step traces to its source
        </span>
      </div>
      <ul className="flex flex-col">
        {rows.map((r, i) => {
          const Icon = ACTIVITY_ICON[r.source ?? "compute"];
          return (
            <li
              key={`${r.ts}-${i}`}
              className="flex items-start gap-2.5 py-1.5"
              style={{ borderTop: i === 0 ? "none" : "1px solid var(--border)" }}
            >
              <span
                className="flex items-center justify-center rounded-md flex-shrink-0 mt-0.5"
                style={{
                  width: 22,
                  height: 22,
                  background: "color-mix(in srgb, var(--text-1) 6%, transparent)",
                }}
              >
                <Icon size={12} style={{ color: "var(--text-3)" }} />
              </span>
              <div className="flex-1 min-w-0">
                <p
                  className="text-[11.5px] leading-snug"
                  style={{ color: "var(--text-2)" }}
                >
                  {r.verb}
                </p>
                {r.file && (
                  <span
                    className="inline-flex items-center gap-1 mt-1 text-[10px] px-1.5 py-0.5 rounded"
                    style={{
                      background: "var(--bg-primary)",
                      border: "1px solid var(--border)",
                      color: "var(--text-3)",
                    }}
                  >
                    <FileSpreadsheet size={10} />
                    {r.file}
                  </span>
                )}
              </div>
              <span
                className="text-[10px] tabular-nums flex-shrink-0 mt-0.5"
                style={{
                  color: "var(--text-4)",
                  fontFamily: "'Space Grotesk', sans-serif",
                }}
              >
                {r.ts}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ─────────────────────────────────────────────────────────────
   NarrativeBody — ready_for_review / viewed / needs_attention
   ─────────────────────────────────────────────────────────── */

function NarrativeBody({
  job,
  onOpenDeliverable,
  needsAttention,
}: {
  job: Job;
  onOpenDeliverable: (jobId: string, deliverableKey: string) => void;
  needsAttention: boolean;
}) {
  return (
    <div className="flex flex-col gap-5">
      {/* Needs-attention banner */}
      {needsAttention && job.pending_question && (
        <section
          className="rounded-lg p-4"
          style={{
            background: "color-mix(in srgb, var(--orange) 10%, transparent)",
            border: "1px solid color-mix(in srgb, var(--orange) 32%, transparent)",
          }}
        >
          <p
            className="text-[10.5px] uppercase tracking-wider font-bold mb-1"
            style={{ color: "var(--orange)" }}
          >
            Needs your call
          </p>
          <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--text-1)" }}>
            {job.pending_question}
          </p>
          <div className="flex items-center gap-2 mt-3">
            <button
              className="text-[11px] font-semibold px-3 py-1.5 rounded-md cursor-pointer"
              style={{ background: "var(--text-1)", color: "var(--bg-surface)" }}
            >
              Answer
            </button>
            <button
              className="text-[11px] font-medium px-3 py-1.5 rounded-md cursor-pointer"
              style={{ background: "transparent", color: "var(--text-3)" }}
            >
              Open in chat
            </button>
          </div>
        </section>
      )}

      {/* Summary paragraph */}
      {job.summary_paragraph && (
        <section>
          <p
            className="text-[11px] uppercase tracking-wider font-bold mb-2"
            style={{ color: "var(--text-4)" }}
          >
            Summary
          </p>
          <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--text-2)" }}>
            {job.summary_paragraph}
          </p>
        </section>
      )}

      {/* Assumptions used — promoted ABOVE the numbers so the reader
          knows what to trust before they see the answer. Riko-voice
          first-person framing borrowed from the Rillet output
          grammar: "I'll tell you what I checked and what I assumed,
          then here are the numbers." */}
      {job.assumptions && job.assumptions.length > 0 && (
        <section
          className="rounded-lg p-4"
          style={{
            background: "color-mix(in srgb, var(--blue) 6%, var(--bg-surface))",
            border: "1px solid color-mix(in srgb, var(--blue) 22%, var(--border))",
          }}
        >
          <p
            className="text-[11px] uppercase tracking-wider font-bold mb-2 flex items-center gap-1.5"
            style={{ color: "var(--blue)" }}
          >
            <Sparkles size={11} />
            Here&apos;s what I assumed
          </p>
          <ul className="flex flex-col gap-1.5">
            {job.assumptions.map((a, i) => (
              <li
                key={i}
                className="text-[11.5px] leading-relaxed flex items-start gap-2"
                style={{ color: "var(--text-2)" }}
              >
                <span style={{ color: "var(--blue)" }}>•</span>
                <span>{a}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Key results — now AFTER assumptions per Rillet output order:
          interpretation → assumptions → highlights → data. */}
      {job.key_results && job.key_results.length > 0 && (
        <section>
          <p
            className="text-[11px] uppercase tracking-wider font-bold mb-2"
            style={{ color: "var(--text-4)" }}
          >
            Highlights
          </p>
          <ul className="flex flex-col gap-1">
            {job.key_results.map((kr) => (
              <li
                key={kr.label}
                className="flex items-center justify-between gap-2 py-1.5 px-3 rounded-md"
                style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
              >
                <span className="text-[11.5px]" style={{ color: "var(--text-3)" }}>
                  {kr.label}
                </span>
                <span
                  className="text-[12px] font-bold tabular-nums"
                  style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
                >
                  {kr.value}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Findings */}
      {job.findings_paragraphs && job.findings_paragraphs.length > 0 && (
        <section>
          <p
            className="text-[11px] uppercase tracking-wider font-bold mb-2"
            style={{ color: "var(--text-4)" }}
          >
            Notable findings
          </p>
          <div className="flex flex-col gap-2.5">
            {job.findings_paragraphs.map((p, i) => (
              <p key={i} className="text-[12.5px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                {p}
              </p>
            ))}
          </div>
        </section>
      )}

      {/* Deliverables */}
      {job.deliverables.length > 0 && (
        <section>
          <p
            className="text-[11px] uppercase tracking-wider font-bold mb-2"
            style={{ color: "var(--text-4)" }}
          >
            Deliverables
          </p>
          <div className="flex flex-col gap-1.5">
            {job.deliverables.map((d) => {
              const Icon =
                d.type === "xlsx" ? FileSpreadsheet : d.type === "docx" ? FileText : FileType;
              return (
                <button
                  key={d.key}
                  onClick={() => onOpenDeliverable(job.id, d.key)}
                  className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-md cursor-pointer text-left"
                  style={{
                    background: "var(--bg-surface)",
                    border: "1px solid var(--border)",
                  }}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      size={16}
                      style={{ color: DELIVERABLE_COLORS[d.type], flexShrink: 0 }}
                    />
                    <div className="min-w-0">
                      <p
                        className="text-[12px] font-semibold truncate"
                        style={{ color: "var(--text-1)" }}
                      >
                        {d.filename}
                      </p>
                      <p className="text-[10px]" style={{ color: "var(--text-4)" }}>
                        {d.label} · {d.size_kb} KB
                      </p>
                    </div>
                  </div>
                  <ExternalLink size={12} style={{ color: "var(--text-3)", flexShrink: 0 }} />
                </button>
              );
            })}
          </div>

          {/* Feedback chips */}
          <div className="flex items-center gap-2 mt-3">
            <button
              className="p-1.5 rounded-md cursor-pointer"
              style={{ color: "var(--text-3)", background: "var(--bg-surface)", border: "1px solid var(--border)" }}
              aria-label="Helpful"
            >
              <ThumbsUp size={12} />
            </button>
            <button
              className="p-1.5 rounded-md cursor-pointer"
              style={{ color: "var(--text-3)", background: "var(--bg-surface)", border: "1px solid var(--border)" }}
              aria-label="Not helpful"
            >
              <ThumbsDown size={12} />
            </button>
            <button
              className="p-1.5 rounded-md cursor-pointer"
              style={{ color: "var(--text-3)", background: "var(--bg-surface)", border: "1px solid var(--border)" }}
              aria-label="Copy summary"
            >
              <Copy size={12} />
            </button>
            <p className="text-[10px] ml-2" style={{ color: "var(--text-4)" }}>
              Verify the numbers before you act on them.
            </p>
          </div>

          {/* Continue in chat — this job is a launchpad, not a dead-end.
              Each chip carries the job's context back into the thread so
              the next task picks up where this left off. */}
          <div className="mt-4 flex flex-col gap-1.5">
            <p
              className="text-[10px] uppercase tracking-wider font-semibold"
              style={{ color: "var(--text-4)" }}
            >
              Continue in chat
            </p>
            <div className="flex items-center gap-1.5 flex-wrap">
              {getSkillFollowUps(job.procedure_slug).map((f) => (
                <button
                  key={f.label}
                  onClick={() => fireEvent("riko:ask-riko", f.query)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer transition-opacity hover:opacity-90"
                  style={{
                    background: "color-mix(in srgb, var(--green) 12%, transparent)",
                    color: "var(--green)",
                    border: "1px solid color-mix(in srgb, var(--green) 30%, transparent)",
                  }}
                >
                  {f.label}
                </button>
              ))}
              <button
                onClick={() =>
                  fireEvent(
                    "riko:ask-riko",
                    `Ask a follow-up about the ${job.procedure_name} run for ${job.client_name}`,
                  )
                }
                className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1.5 rounded-md cursor-pointer"
                style={{
                  background: "var(--bg-surface)",
                  color: "var(--text-2)",
                  border: "1px solid var(--border)",
                }}
              >
                Ask something else
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Skill — links to the editable playbook (how Riko runs this) */}
      <section
        className="rounded-lg p-4 flex items-center justify-between gap-2"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles size={14} style={{ color: "var(--text-2)", flexShrink: 0 }} />
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider font-bold" style={{ color: "var(--text-4)" }}>
              Skill
            </p>
            <p className="text-[12px] font-semibold truncate" style={{ color: "var(--text-1)" }}>
              {job.procedure_name}
            </p>
          </div>
        </div>
        <button
          onClick={() => fireEvent("riko:navigate", "knowledge")}
          className="flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer flex-shrink-0"
          style={{ color: "var(--text-2)", border: "1px solid var(--border)", background: "var(--bg-primary)" }}
          title="See and edit how Riko runs this"
        >
          <GraduationCap size={12} />
          Open in Skills
        </button>
      </section>

      {/* Activity — the audit trail, last. Every step traces to its source. */}
      <ActivityTimeline job={job} />
    </div>
  );
}

/* StepsDrawer + StepRow removed — the job detail is now a single
   column and the Activity timeline is the one audit trail. */
