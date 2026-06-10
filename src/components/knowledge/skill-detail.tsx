"use client";

/* ═══════════════════════════════════════════════════════════════
   SkillDetail — the editable SOP, full-screen slide-over.

   Renders the 9-section Ramp blueprint (Addendum H/J) in directive
   style. The CA can:
   - Run the skill (fires the same launch grammar as Today/Library)
   - Switch to a per-client variant (overlays client-specific notes)
   - Edit any list section inline (textarea → Save → toast)
   - Edit conversationally ("Ask or change anything about this skill")

   Mockup-only: edits live in local state and emit a riko:toast.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  ArrowRight,
  Sparkles,
  FileText,
  Target,
  MessageCircleQuestion,
  ListChecks,
  Scale,
  Ban,
  MessagesSquare,
  CheckCircle2,
  TriangleAlert,
  Check,
  Pencil,
  Users,
  ChevronDown,
  Send,
  Database,
  Cpu,
  PenLine,
  FileOutput,
  Settings2,
  type LucideIcon,
} from "lucide-react";
import { PRACTICE_LABELS, PRACTICE_COLORS } from "@/lib/procedures";
import { SKILL_SECTIONS, sourceLabel, type ResolvedSkill, type SkillSectionKey } from "@/lib/skills";
import { getSkillFlow } from "@/lib/skill-flows";
import { ProcessMap } from "./process-map";

const SECTION_ICONS: Record<string, LucideIcon> = {
  FileText,
  Target,
  MessageCircleQuestion,
  ListChecks,
  Scale,
  Ban,
  MessagesSquare,
  CheckCircle2,
  TriangleAlert,
};

const WORKFLOW_KIND_ICON: Record<string, LucideIcon> = {
  tally_pull: Database,
  compute: Cpu,
  compose: PenLine,
  render: FileOutput,
};

const WORKFLOW_KIND_LABEL: Record<string, string> = {
  tally_pull: "Pull from Tally",
  compute: "Compute",
  compose: "Draft",
  render: "Render",
};

/** List sections the user can edit inline. */
const EDITABLE: Record<string, true> = {
  description: true,
  use_when: true,
  do_not_use_when: true,
  key_rules: true,
  not_supported: true,
  done_when: true,
  known_issues: true,
};

function toast(msg: string) {
  try {
    window.dispatchEvent(new CustomEvent("riko:toast", { detail: msg }));
  } catch {
    /* ignore */
  }
}

interface SkillDetailProps {
  skill: ResolvedSkill | null;
  open: boolean;
  onClose: () => void;
  onRun: (slug: string) => void;
}

interface ChatTurn {
  who: "user" | "riko";
  text: string;
}

export function SkillDetail({ skill, open, onClose, onRun }: SkillDetailProps) {
  // Local edit overrides, keyed by field id. Reset when the skill changes.
  const [overrides, setOverrides] = useState<Record<string, string[]>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [variant, setVariant] = useState<string>("all");
  const [variantOpen, setVariantOpen] = useState(false);
  const [playbookOpen, setPlaybookOpen] = useState(true);
  const [thread, setThread] = useState<ChatTurn[]>([]);
  const [chatInput, setChatInput] = useState("");
  const convoRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setOverrides({});
    setEditing(null);
    setDraft("");
    setVariant("all");
    setVariantOpen(false);
    setPlaybookOpen(true);
    setThread([]);
    setChatInput("");
  }, [skill?.slug]);

  const valueOf = useMemo(() => {
    return (field: string, base: string[]): string[] => overrides[field] ?? base;
  }, [overrides]);

  if (!skill) return null;

  const accent = PRACTICE_COLORS[skill.practice];
  const variantNote =
    variant !== "all" ? skill.client_notes.find((c) => c.client === variant) : undefined;

  const beginEdit = (field: string, current: string[]) => {
    setDraft(current.join("\n"));
    setEditing(field);
  };

  const saveEdit = (field: string) => {
    const lines = draft.split("\n").map((l) => l.trim()).filter(Boolean);
    setOverrides((o) => ({ ...o, [field]: lines }));
    setEditing(null);
    toast("Skill updated · saved to this demo");
  };

  const sendChat = () => {
    const q = chatInput.trim();
    if (!q) return;
    const reply = `Got it. I've updated this skill: "${q}". The change is saved to this demo — in production it would become your firm's version of this skill, applied on every run.`;
    setThread((t) => [...t, { who: "user", text: q }, { who: "riko", text: reply }]);
    setChatInput("");
    toast("Skill updated · saved to this demo");
  };

  /* ── per-section content renderers ──────────────────────────── */

  function EditableList({ field, items, tone }: { field: string; items: string[]; tone?: "good" | "bad" | "warn" | "neutral" }) {
    const live = valueOf(field, items);
    const isEditing = editing === field;
    const markColor =
      tone === "good" ? "var(--green)" : tone === "bad" ? "var(--red)" : tone === "warn" ? "var(--orange)" : "var(--text-4)";
    const Mark = tone === "good" ? Check : tone === "bad" ? Ban : tone === "warn" ? TriangleAlert : undefined;

    if (isEditing) {
      return (
        <div>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={Math.max(3, live.length + 1)}
            autoFocus
            className="w-full text-[12px] leading-relaxed rounded-md p-2.5 outline-none resize-y"
            style={{ background: "var(--bg-primary)", border: "1px solid var(--gold, #D4A853)", color: "var(--text-1)" }}
          />
          <p className="text-[10px] mt-1" style={{ color: "var(--text-4)" }}>One item per line.</p>
          <div className="flex items-center gap-2 mt-2">
            <button
              onClick={() => saveEdit(field)}
              className="text-[11px] font-semibold px-2.5 py-1 rounded-md cursor-pointer"
              style={{ background: "var(--text-1)", color: "var(--bg-surface)" }}
            >
              Save
            </button>
            <button
              onClick={() => setEditing(null)}
              className="text-[11px] font-medium px-2 py-1 rounded-md cursor-pointer"
              style={{ color: "var(--text-3)", border: "1px solid var(--border)" }}
            >
              Cancel
            </button>
          </div>
        </div>
      );
    }

    if (!live.length) {
      return <p className="text-[11.5px] italic" style={{ color: "var(--text-4)" }}>None logged yet.</p>;
    }

    return (
      <ul className="flex flex-col gap-1.5">
        {live.map((item, i) => (
          <li key={i} className="flex items-start gap-2 text-[12px] leading-relaxed" style={{ color: "var(--text-2)" }}>
            {Mark ? (
              <Mark size={13} style={{ color: markColor, flexShrink: 0, marginTop: 2 }} />
            ) : (
              <span className="flex-shrink-0 mt-1.5 w-1 h-1 rounded-full" style={{ background: markColor }} />
            )}
            <span>{item}</span>
          </li>
        ))}
      </ul>
    );
  }

  function SectionEditButton({ field, items }: { field: string; items: string[] }) {
    if (!EDITABLE[field] || editing === field) return null;
    return (
      <button
        onClick={() => beginEdit(field, valueOf(field, items))}
        className="flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded cursor-pointer opacity-70 hover:opacity-100"
        style={{ color: "var(--text-3)", border: "1px solid var(--border)" }}
      >
        <Pencil size={10} />
        Edit
      </button>
    );
  }

  function renderBody(key: SkillSectionKey) {
    switch (key) {
      case "description": {
        const live = valueOf("description", [skill!.description]);
        if (editing === "description") return <EditableList field="description" items={[skill!.description]} tone="neutral" />;
        return <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--text-2)" }}>{live.join(" ")}</p>;
      }
      case "scope":
        return (
          <div className="flex flex-col gap-3">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <p className="text-[10.5px] font-bold uppercase tracking-wider" style={{ color: "var(--green)" }}>Trigger when</p>
                <SectionEditButton field="use_when" items={skill!.use_when} />
              </div>
              <EditableList field="use_when" items={skill!.use_when} tone="good" />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <p className="text-[10.5px] font-bold uppercase tracking-wider" style={{ color: "var(--red)" }}>Do NOT trigger when</p>
                <SectionEditButton field="do_not_use_when" items={skill!.do_not_use_when} />
              </div>
              <EditableList field="do_not_use_when" items={skill!.do_not_use_when} tone="bad" />
            </div>
            {skill!.composes_with.length > 0 && (
              <div>
                <p className="text-[10.5px] font-bold uppercase tracking-wider mb-1.5" style={{ color: "var(--text-4)" }}>Composes with</p>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {skill!.composes_with.map((c) => (
                    <span key={c} className="text-[10.5px] font-medium px-2 py-0.5 rounded-full" style={{ background: "var(--bg-primary)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
                      {c}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      case "questions":
        return (
          <div className="flex flex-col gap-1.5">
            {skill!.questions.map((q, i) => (
              <div key={i} className="flex items-center justify-between gap-3 rounded-md px-2.5 py-2" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[12px]" style={{ color: "var(--text-2)" }}>{q.label}</span>
                  {q.required && <span className="text-[9px] font-bold uppercase" style={{ color: "var(--orange)" }}>required</span>}
                </div>
                <span className="text-[11.5px] font-medium tabular-nums text-right flex-shrink-0" style={{ color: "var(--text-1)" }}>{q.value}</span>
              </div>
            ))}
          </div>
        );
      case "workflow": {
        const flow = getSkillFlow(skill!.slug);
        if (flow) return <ProcessMap nodes={flow} />;
        return (
          <ol className="flex flex-col gap-1.5">
            {skill!.workflow.map((s, i) => {
              const Icon = WORKFLOW_KIND_ICON[s.kind] ?? Cpu;
              return (
                <li key={i} className="flex items-center gap-2.5">
                  <span className="flex items-center justify-center rounded-full text-[10px] font-bold flex-shrink-0" style={{ width: 18, height: 18, background: "var(--bg-primary)", color: "var(--text-3)", border: "1px solid var(--border)" }}>{i + 1}</span>
                  <Icon size={13} style={{ color: "var(--text-4)", flexShrink: 0 }} />
                  <span className="text-[12px] flex-1" style={{ color: "var(--text-2)" }}>{s.title}</span>
                  <span className="text-[9.5px] font-medium uppercase tracking-wide flex-shrink-0" style={{ color: "var(--text-4)" }}>{WORKFLOW_KIND_LABEL[s.kind]}</span>
                </li>
              );
            })}
          </ol>
        );
      }
      case "key_rules":
        return (
          <div>
            <EditableList field="key_rules" items={skill!.key_rules} tone="neutral" />
            {variantNote && (
              <div className="mt-3 rounded-md p-2.5" style={{ background: `color-mix(in srgb, ${accent} 8%, transparent)`, border: `1px solid color-mix(in srgb, ${accent} 30%, transparent)` }}>
                <p className="text-[10px] font-bold uppercase tracking-wider mb-1.5 flex items-center gap-1" style={{ color: accent }}>
                  <Users size={11} /> Client-specific · {variantNote.client}
                </p>
                <ul className="flex flex-col gap-1">
                  {variantNote.notes.map((n, i) => (
                    <li key={i} className="flex items-start gap-2 text-[11.5px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                      <span className="flex-shrink-0 mt-1.5 w-1 h-1 rounded-full" style={{ background: accent }} />
                      <span>{n}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {variant !== "all" && !variantNote && (
              <p className="text-[11px] italic mt-2.5" style={{ color: "var(--text-4)" }}>
                No client-specific notes for {variant} yet — Riko runs the default rules.
              </p>
            )}
          </div>
        );
      case "not_supported":
        return <EditableList field="not_supported" items={skill!.not_supported} tone="bad" />;
      case "examples":
        return (
          <div className="flex flex-col gap-2.5">
            {skill!.examples.map((ex, i) => (
              <div key={i} className="flex flex-col gap-1.5">
                <div className="self-end max-w-[85%] rounded-2xl rounded-br-sm px-3 py-1.5" style={{ background: "var(--text-1)", color: "var(--bg-surface)" }}>
                  <span className="text-[11.5px]">{ex.user}</span>
                </div>
                <div className="self-start max-w-[90%] rounded-2xl rounded-bl-sm px-3 py-2" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
                  <span className="text-[11.5px] leading-relaxed" style={{ color: "var(--text-2)" }}>{ex.riko}</span>
                </div>
              </div>
            ))}
          </div>
        );
      case "done_when":
        return <EditableList field="done_when" items={skill!.done_when} tone="good" />;
      case "known_issues":
        return <EditableList field="known_issues" items={skill!.known_issues} tone="warn" />;
      default:
        return null;
    }
  }

  // Variant dropdown options: All + clients with notes.
  const variantOptions = ["all", ...skill.client_notes.map((c) => c.client)];

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-50 flex justify-end"
          style={{ background: "rgba(0,0,0,0.45)" }}
          onClick={onClose}
        >
          <motion.div
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "tween", duration: 0.22 }}
            className="h-full w-full sm:max-w-[760px] flex flex-col"
            style={{ background: "var(--bg-primary)" }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* ── Sticky header ── */}
            <div className="flex-shrink-0 px-5 pt-4 pb-3" style={{ borderBottom: "1px solid var(--border)", background: "var(--bg-surface)" }}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[9.5px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full flex-shrink-0" style={{ color: accent, background: `color-mix(in srgb, ${accent} 12%, transparent)`, border: `1px solid color-mix(in srgb, ${accent} 30%, transparent)` }}>
                    {PRACTICE_LABELS[skill.practice]}
                  </span>
                  <span className="text-[9.5px] font-semibold px-1.5 py-0.5 rounded flex-shrink-0" style={{ background: skill.source === "firm-custom" ? "color-mix(in srgb, var(--green) 12%, transparent)" : "var(--bg-primary)", color: skill.source === "firm-custom" ? "var(--green)" : "var(--text-3)", border: "1px solid var(--border)" }}>
                    {sourceLabel(skill.source)}
                  </span>
                </div>
                <button onClick={onClose} className="p-1 rounded-md cursor-pointer flex-shrink-0" style={{ color: "var(--text-3)" }} aria-label="Close">
                  <X size={18} />
                </button>
              </div>

              <h2 className="text-[18px] font-bold leading-tight mt-2" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>
                {skill.name}
              </h2>

              {/* Lead — what it does + the primary Run action */}
              <p className="text-[12.5px] leading-relaxed mt-2" style={{ color: "var(--text-2)" }}>
                {skill.description}
              </p>
              <div className="flex items-center gap-3 flex-wrap mt-3">
                <button
                  onClick={() => onRun(skill.slug)}
                  className="flex items-center gap-1.5 text-[12px] font-semibold px-3.5 py-2 rounded-md cursor-pointer"
                  style={{ background: "var(--green)", color: "#fff" }}
                >
                  Run this skill
                  <ArrowRight size={13} />
                </button>
                <span className="text-[10.5px] leading-snug" style={{ color: "var(--text-4)", maxWidth: 280 }}>
                  Riko confirms the details first. Nothing posts to Tally without your sign-off.
                </span>
              </div>
            </div>

            {/* ── Scrollable body ── */}
            <div className="flex-1 overflow-y-auto px-5 py-4">
              <div className="flex flex-col gap-5">
                {/* What you'll get — the run-first summary */}
                <section>
                  <div className="flex items-center gap-2 mb-2">
                    <FileOutput size={15} style={{ color: accent }} />
                    <h3 className="text-[13px] font-bold" style={{ color: "var(--text-1)" }}>What you&apos;ll get</h3>
                  </div>
                  <ul className="flex flex-col gap-1.5">
                    {(skill.done_when.length ? skill.done_when : ["A reviewed deliverable, with the working shown."]).map((d, i) => (
                      <li key={i} className="flex items-start gap-2 text-[12px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                        <Check size={13} style={{ color: "var(--green)", flexShrink: 0, marginTop: 2 }} />
                        <span>{d}</span>
                      </li>
                    ))}
                  </ul>
                </section>

                {/* How Riko runs this — the editable playbook, tucked behind a disclosure */}
                <section>
                  <button
                    onClick={() => setPlaybookOpen((o) => !o)}
                    className="w-full flex items-center justify-between gap-3 rounded-lg px-3.5 py-3 cursor-pointer text-left"
                    style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <Settings2 size={16} style={{ color: accent, flexShrink: 0, marginTop: 1 }} />
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-bold" style={{ color: "var(--text-1)" }}>How Riko runs this</p>
                        <p className="text-[10.5px] leading-snug mt-0.5" style={{ color: "var(--text-4)" }}>
                          The playbook Riko follows — the questions it asks, the rules it enforces, where it stops. Edit it to change how Riko runs this, every time.
                        </p>
                      </div>
                    </div>
                    <ChevronDown
                      size={16}
                      style={{ color: "var(--text-3)", flexShrink: 0, transition: "transform 0.2s", transform: playbookOpen ? "rotate(180deg)" : "none" }}
                    />
                  </button>

                  {playbookOpen && (
                    <div className="mt-4 flex flex-col gap-5">
                      {/* Playbook actions — edit conversationally + per-client variant */}
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          onClick={() => convoRef.current?.focus()}
                          className="flex items-center gap-1.5 text-[12px] font-medium px-3 py-1.5 rounded-md cursor-pointer"
                          style={{ color: "var(--text-1)", border: "1px solid var(--border)", background: "var(--bg-surface)" }}
                        >
                          <Sparkles size={12} />
                          Edit with Riko
                        </button>

                        {/* Per-client variant dropdown */}
                        <div className="relative ml-auto">
                          <button
                            onClick={() => setVariantOpen((o) => !o)}
                            className="flex items-center gap-1.5 text-[11.5px] font-medium px-2.5 py-1.5 rounded-md cursor-pointer"
                            style={{ color: "var(--text-2)", border: "1px solid var(--border)", background: "var(--bg-surface)" }}
                          >
                            <Users size={12} />
                            {variant === "all" ? "All clients" : variant}
                            <ChevronDown size={12} />
                          </button>
                          {variantOpen && (
                            <div className="absolute right-0 mt-1 z-10 rounded-md py-1 min-w-[200px]" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", boxShadow: "0 8px 24px rgba(0,0,0,0.3)" }}>
                              {variantOptions.map((opt) => (
                                <button
                                  key={opt}
                                  onClick={() => { setVariant(opt); setVariantOpen(false); }}
                                  className="w-full text-left text-[11.5px] px-3 py-1.5 cursor-pointer flex items-center justify-between gap-2"
                                  style={{ color: opt === variant ? "var(--text-1)" : "var(--text-2)", background: opt === variant ? "var(--bg-hover)" : "transparent" }}
                                >
                                  {opt === "all" ? "All clients (default)" : opt}
                                  {opt === variant && <Check size={12} />}
                                </button>
                              ))}
                              <button
                                onClick={() => { setVariantOpen(false); toast("Client variants are configured per engagement (demo)"); }}
                                className="w-full text-left text-[11.5px] px-3 py-1.5 cursor-pointer"
                                style={{ color: "var(--text-3)", borderTop: "1px solid var(--border)" }}
                              >
                                + Add client variant
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      <p className="text-[10px] italic" style={{ color: "var(--text-4)" }}>
                        This is the firm&apos;s editable playbook. Edits here are local to this demo.
                      </p>

                      {/* The 9 sections (Description is shown in the lead above) */}
                      {SKILL_SECTIONS.filter((meta) => meta.key !== "description").map((meta, si) => {
                        const Icon = SECTION_ICONS[meta.icon] ?? FileText;
                        // Single edit button for single-list sections.
                        const singleEditField =
                          meta.key === "key_rules" ? "key_rules"
                          : meta.key === "not_supported" ? "not_supported"
                          : meta.key === "done_when" ? "done_when"
                          : meta.key === "known_issues" ? "known_issues"
                          : null;
                        const singleEditItems =
                          meta.key === "key_rules" ? skill.key_rules
                          : meta.key === "not_supported" ? skill.not_supported
                          : meta.key === "done_when" ? skill.done_when
                          : meta.key === "known_issues" ? skill.known_issues
                          : [];
                        return (
                          <section key={meta.key}>
                            <div className="flex items-center justify-between gap-2 mb-2">
                              <div className="flex items-center gap-2">
                                {/* Editorial section number — the marketing
                                    system's "01 /" eyebrow grammar. */}
                                <span className="font-label text-[10px] font-bold" style={{ color: "var(--text-4)" }}>
                                  {String(si + 1).padStart(2, "0")} /
                                </span>
                                <Icon size={15} style={{ color: accent }} />
                                <h3 className="text-[13px] font-bold" style={{ color: "var(--text-1)" }}>{meta.title}</h3>
                              </div>
                              {singleEditField && <SectionEditButton field={singleEditField} items={singleEditItems} />}
                            </div>
                            <p className="text-[10.5px] mb-2" style={{ color: "var(--text-4)" }}>{meta.blurb}</p>
                            {renderBody(meta.key)}
                          </section>
                        );
                      })}

                      {/* Conversational edit thread */}
                      {thread.length > 0 && (
                        <section>
                          <div className="flex items-center gap-2 mb-2">
                            <Sparkles size={15} style={{ color: accent }} />
                            <h3 className="text-[13px] font-bold" style={{ color: "var(--text-1)" }}>Changes you asked for</h3>
                          </div>
                          <div className="flex flex-col gap-2">
                            {thread.map((turn, i) => (
                              <div key={i} className={turn.who === "user" ? "self-end max-w-[85%]" : "self-start max-w-[90%]"}>
                                <div className="rounded-2xl px-3 py-2" style={turn.who === "user" ? { background: "var(--text-1)", color: "var(--bg-surface)", borderBottomRightRadius: 4 } : { background: "var(--bg-surface)", border: "1px solid var(--border)", color: "var(--text-2)", borderBottomLeftRadius: 4 }}>
                                  <span className="text-[11.5px] leading-relaxed">{turn.text}</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </section>
                      )}
                    </div>
                  )}
                </section>
              </div>
            </div>

            {/* ── Sticky conversational editor (only with the playbook open) ── */}
            {playbookOpen && (
              <div className="flex-shrink-0 px-5 py-3" style={{ borderTop: "1px solid var(--border)", background: "var(--bg-surface)" }}>
                <div className="flex items-center gap-2 rounded-lg px-3 py-2" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
                  <Sparkles size={14} style={{ color: "var(--text-4)", flexShrink: 0 }} />
                  <input
                    ref={convoRef}
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") sendChat(); }}
                    placeholder="Ask or change how Riko runs this…"
                    className="flex-1 text-[12px] bg-transparent outline-none min-w-0"
                    style={{ color: "var(--text-1)" }}
                  />
                  <button onClick={sendChat} disabled={!chatInput.trim()} className="p-1.5 rounded-md cursor-pointer flex-shrink-0" style={{ background: chatInput.trim() ? "var(--text-1)" : "var(--bg-hover)", color: chatInput.trim() ? "var(--bg-surface)" : "var(--text-4)" }} aria-label="Send">
                    <Send size={13} />
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
