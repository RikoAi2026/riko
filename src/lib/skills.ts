/* ═══════════════════════════════════════════════════════════════
   Skills — Procedures viewed as editable SOPs (Addendum J).

   A Skill IS a Procedure. Ramp Stack's confirmed 9-section blueprint
   (Addendum H) maps onto our existing Procedure shape: description,
   input_schema (pre-execution questions), and step_plan (core
   workflow) are already there; the SkillDoc block carries the rest
   (trigger scope, key rules, not-supported, examples, known issues,
   per-client variants).

   getSkill(slug) returns a fully-resolved Skill: hand-authored when
   the procedure carries a `skill` block, otherwise a derived baseline
   so every procedure reads as a Skill and the library is never empty.

   Pure data + read helpers. No React, no side effects.
   ═══════════════════════════════════════════════════════════════ */

import {
  PROCEDURES,
  type Procedure,
  type Practice,
  type SkillExample,
  type SkillClientNote,
} from "./procedures";

/* ── The 9 sections, in display order ─────────────────────────── */

export type SkillSectionKey =
  | "description"
  | "scope" // use_when + do_not_use_when
  | "questions" // input_schema — the pre-execution HITL gate
  | "workflow" // step_plan — the core procedure
  | "key_rules"
  | "not_supported"
  | "examples"
  | "done_when" // output_schema / done_when
  | "known_issues";

export interface SkillSectionMeta {
  key: SkillSectionKey;
  title: string;
  /** One-line, directive-style explainer shown under the heading. */
  blurb: string;
  /** Lucide icon name — resolved to a component in the UI layer. */
  icon: string;
}

export const SKILL_SECTIONS: SkillSectionMeta[] = [
  { key: "description", title: "Description", blurb: "What this skill does.", icon: "FileText" },
  { key: "scope", title: "When to use", blurb: "When Riko should run this — and when it should not.", icon: "Target" },
  { key: "questions", title: "Questions before running", blurb: "What Riko confirms with you before it touches anything.", icon: "MessageCircleQuestion" },
  { key: "workflow", title: "Core workflow", blurb: "The steps Riko follows, in order.", icon: "ListChecks" },
  { key: "key_rules", title: "Key rules", blurb: "The constraints and thresholds Riko enforces.", icon: "Scale" },
  { key: "not_supported", title: "What's not supported", blurb: "Boundaries Riko won't cross.", icon: "Ban" },
  { key: "examples", title: "Example conversations", blurb: "How a run sounds in practice.", icon: "MessagesSquare" },
  { key: "done_when", title: "When it's done", blurb: "The deliverables that mean it's complete.", icon: "CheckCircle2" },
  { key: "known_issues", title: "Known issues", blurb: "Edges to watch. This list grows over time.", icon: "TriangleAlert" },
];

/* ── Resolved shape the UI consumes ───────────────────────────── */

export interface SkillQuestion {
  label: string;
  /** The resolved / default value (mock — pulled from Tally). */
  value: string;
  required: boolean;
}

export interface SkillWorkflowStep {
  title: string;
  kind: "tally_pull" | "compute" | "compose" | "render";
}

export interface ResolvedSkill {
  slug: string;
  name: string;
  practice: Practice;
  tags: string[];
  description: string;
  use_when: string[];
  do_not_use_when: string[];
  composes_with: string[];
  questions: SkillQuestion[];
  workflow: SkillWorkflowStep[];
  key_rules: string[];
  not_supported: string[];
  examples: SkillExample[];
  done_when: string[];
  known_issues: string[];
  client_notes: SkillClientNote[];
  source: "riko-default" | "firm-custom";
  edited_by?: string;
  edited_at?: string;
  /** True when a SkillDoc was hand-authored; false for a derived baseline. */
  authored: boolean;
}

/* ── Helpers ──────────────────────────────────────────────────── */

const PRACTICE_LABELS: Record<Practice, string> = {
  cas: "Accounting",
  tax: "Tax",
  audit: "Audit",
  compliance: "Compliance",
  fpa: "FP&A",
  banking: "Banking & Credit",
  other: "General",
};

export function practiceLabel(p: Practice): string {
  return PRACTICE_LABELS[p] ?? "General";
}

function questionsFromSchema(p: Procedure): SkillQuestion[] {
  return p.input_schema.map((slot) => ({
    label: slot.label,
    value: slot.tally_resolved ?? (slot.accepts === "file" ? "You provide a file" : "You confirm"),
    required: slot.required,
  }));
}

function workflowFromPlan(p: Procedure): SkillWorkflowStep[] {
  return [...p.step_plan]
    .sort((a, b) => a.order - b.order)
    .map((s) => ({ title: s.title, kind: s.kind }));
}

function doneFromOutputs(p: Procedure): string[] {
  if (!p.output_schema.length) return ["The deliverable is ready to review."];
  return p.output_schema.map(
    (o) => `${o.label} (${o.type.toUpperCase()}) is ready to review.`,
  );
}

/** Baseline Skill for a procedure with no hand-authored SkillDoc.
 *  Honest and generic — enough that every procedure reads as a Skill,
 *  while the flagship six carry the rich, India-specific detail. */
function deriveSkill(p: Procedure): ResolvedSkill {
  const lead = p.tags[0] ? p.tags[0].toLowerCase() : p.practice;
  return {
    slug: p.slug,
    name: p.name,
    practice: p.practice,
    tags: p.tags,
    description: p.description,
    use_when: [
      `Run when you need ${p.name.toLowerCase()}.`,
      `Fits ${lead} work on a ${(p.tags.find((t) => /daily|weekly|monthly|quarterly/i.test(t)) ?? "as-needed").toLowerCase()} cadence.`,
    ],
    do_not_use_when: [
      "Filing or posting to a government portal — Riko drafts the figures, it does not file or post today.",
    ],
    composes_with: [],
    questions: questionsFromSchema(p),
    workflow: workflowFromPlan(p),
    key_rules: [
      "Every figure ties back to its Tally source — the working is shown, not hidden.",
      "Output is a labelled preview. Nothing posts to Tally without your one-click confirm.",
    ],
    not_supported: [
      "Posting or filing to external systems (Riko is read-only on Tally today).",
    ],
    examples: [
      {
        user: `run ${p.name.toLowerCase()}`,
        riko: `Confirms the inputs, runs the workflow, and hands back ${doneFromOutputs(p)[0].replace(" is ready to review.", "")} to review.`,
      },
    ],
    done_when: doneFromOutputs(p),
    known_issues: [],
    client_notes: [],
    source: "riko-default",
    authored: false,
  };
}

/** Resolve a procedure into a Skill — hand-authored where present,
 *  otherwise a derived baseline. */
export function getSkill(slug: string): ResolvedSkill | null {
  const p = PROCEDURES.find((proc) => proc.slug === slug);
  if (!p) return null;
  if (!p.skill) return deriveSkill(p);

  const s = p.skill;
  return {
    slug: p.slug,
    name: p.name,
    practice: p.practice,
    tags: p.tags,
    description: p.description,
    use_when: s.use_when,
    do_not_use_when: s.do_not_use_when,
    composes_with: s.composes_with ?? [],
    questions: questionsFromSchema(p),
    workflow: workflowFromPlan(p),
    key_rules: s.key_rules,
    not_supported: s.not_supported,
    examples: s.examples,
    done_when: s.done_when ?? doneFromOutputs(p),
    known_issues: s.known_issues ?? [],
    client_notes: s.client_notes ?? [],
    source: s.source ?? "riko-default",
    edited_by: s.edited_by,
    edited_at: s.edited_at,
    authored: true,
  };
}

/** Every procedure, resolved as a Skill. */
export const ALL_SKILLS: ResolvedSkill[] = PROCEDURES.map((p) => getSkill(p.slug)!).filter(Boolean);

/** How many of the 9 sections carry real content — for the card chip. */
export function sectionCount(skill: ResolvedSkill): number {
  let n = 0;
  if (skill.description) n++;
  if (skill.use_when.length || skill.do_not_use_when.length) n++;
  if (skill.questions.length) n++;
  if (skill.workflow.length) n++;
  if (skill.key_rules.length) n++;
  if (skill.not_supported.length) n++;
  if (skill.examples.length) n++;
  if (skill.done_when.length) n++;
  if (skill.known_issues.length) n++;
  return n;
}

export function sourceLabel(source: ResolvedSkill["source"]): string {
  return source === "firm-custom" ? "Firm custom" : "Riko default";
}
