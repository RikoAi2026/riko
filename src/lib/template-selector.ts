/* ═══════════════════════════════════════════════════════════════
   Template selector — the brain of Riko's send-pipeline.

   Given a party and their state, score every approved template
   in the catalog and pick the best match. The transparency
   moment is the score breakdown — Riko explains *why* it picked
   this template, with the runner-up listed too. That reasoning
   block is what makes a template-pick feel agentic instead of
   automated.

   No backend, no provider calls. Pure scoring function over
   the catalog defined in `templates.ts`.
   ═══════════════════════════════════════════════════════════════ */

import {
  TEMPLATES,
  type ReminderTemplate,
  type TemplateChannel,
  type AgingBucket,
  type PartyTier,
  type ContextModifier,
} from "./templates";

/* The context a party brings into the selector — what the
   selector needs to score appropriately. In production these
   fields would be derived from Tally + the parties table.
   In mock-mode the per-row "Send reminder" dropdown sets them. */
export interface PartyContext {
  partyId: string;
  partyName: string;
  /** Resolved invoice for this send (single-invoice sends). */
  invoiceNo?: string;
  amount: string;
  /** Days past due. Drives bucket selection. */
  daysOverdue: number;
  /** Which attempt this is — 1 = first touch, 4 = final. */
  reminderCycle: number;
  /** Channel the user picked / inferred. */
  preferredChannel: TemplateChannel;
  /** Tier inferred from revenue + relationship history. */
  partyTier: PartyTier;
  /** Context modifiers that fired for this party right now. */
  contextModifiers: ContextModifier[];
}

export interface TemplateScore {
  template: ReminderTemplate;
  /** 0-10, higher is better. */
  score: number;
  /** Reasons, each tagged with the points they contributed. */
  reasons: { tag: string; points: number }[];
}

export interface TemplateSelection {
  /** The picked template. */
  pick: TemplateScore;
  /** Runner-up template — shown in the reasoning panel. */
  runnerUp?: TemplateScore;
  /** All scored candidates (for the chooser UI). */
  allCandidates: TemplateScore[];
}

/* ─── Aging bucket helper ─────────────────────────────────── */
function agingBucketFor(daysOverdue: number): AgingBucket {
  if (daysOverdue <= 30) return "0-30";
  if (daysOverdue <= 60) return "31-60";
  if (daysOverdue <= 90) return "61-90";
  if (daysOverdue <= 180) return "91-180";
  return "180+";
}

/* ─── Scoring ─────────────────────────────────────────────────
   Hard filters first (channel, approval) — they zero a template
   out. Then additive scoring across:
   - aging bucket match     +2.0
   - reminder cycle match   +1.5
   - party tier match       +1.5
   - per-modifier match     +2.0 each (modifiers carry the most
                                       weight — promise-broken
                                       outweighs tone preference)

   Two extra bumps:
   - top-tier template overrides everything for top-tier parties
   - context-modifier-templated entries win when modifier present
   ─────────────────────────────────────────────────────────── */

const POINTS = {
  agingMatch: 2.0,
  reminderCycleMatch: 1.5,
  partyTierMatch: 1.5,
  contextModifierEach: 2.0,
  topTierOverride: 3.0,
  approvedTemplate: 0.5,
};

function scoreTemplate(
  t: ReminderTemplate,
  ctx: PartyContext,
): TemplateScore | null {
  // Hard filters: wrong channel or not approved → drop
  if (t.channel !== ctx.preferredChannel) return null;
  if (t.approval.status !== "approved") return null;

  const reasons: { tag: string; points: number }[] = [];
  let score = POINTS.approvedTemplate;
  reasons.push({ tag: "approved by provider", points: POINTS.approvedTemplate });

  // Aging bucket
  const bucket = agingBucketFor(ctx.daysOverdue);
  if (
    !t.appliesWhen.agingBuckets ||
    t.appliesWhen.agingBuckets.includes(bucket)
  ) {
    score += POINTS.agingMatch;
    reasons.push({
      tag: `bucket fit (${bucket})`,
      points: POINTS.agingMatch,
    });
  } else {
    // Wrong bucket — strong signal this isn't the right template
    return null;
  }

  // Reminder cycle
  if (
    !t.appliesWhen.reminderCycle ||
    t.appliesWhen.reminderCycle.length === 0 ||
    t.appliesWhen.reminderCycle.includes(ctx.reminderCycle)
  ) {
    score += POINTS.reminderCycleMatch;
    reasons.push({
      tag: `cycle ${ctx.reminderCycle} fit`,
      points: POINTS.reminderCycleMatch,
    });
  }

  // Party tier
  if (
    !t.appliesWhen.partyTiers ||
    t.appliesWhen.partyTiers.includes(ctx.partyTier)
  ) {
    score += POINTS.partyTierMatch;
    reasons.push({
      tag: `${ctx.partyTier} tier`,
      points: POINTS.partyTierMatch,
    });
  } else {
    // Wrong tier — drop. Top-tier templates should ONLY apply to
    // top-tier parties; standard templates should not apply to
    // distress/top.
    return null;
  }

  // Top-tier override bonus
  if (
    ctx.partyTier === "top" &&
    t.appliesWhen.partyTiers?.includes("top")
  ) {
    score += POINTS.topTierOverride;
    reasons.push({
      tag: "top-tier relationship preserved",
      points: POINTS.topTierOverride,
    });
  }

  // Context modifiers — each match adds significantly. This is
  // where promise-broken / festive / AM-changed beat the default
  // template even when the rest of the score is similar.
  const templateMods = new Set(t.appliesWhen.contextModifiers ?? []);
  for (const mod of ctx.contextModifiers) {
    if (templateMods.has(mod)) {
      score += POINTS.contextModifierEach;
      reasons.push({
        tag: `${mod} modifier matched`,
        points: POINTS.contextModifierEach,
      });
    }
  }

  // Penalty: template requires a modifier the party doesn't have.
  // If a template applies ONLY to promise-broken parties, don't
  // pick it for a non-promise-broken party.
  if (templateMods.size > 0) {
    const noMatch = [...templateMods].every(
      (m) => !ctx.contextModifiers.includes(m),
    );
    if (noMatch) return null;
  }

  return { template: t, score: Math.round(score * 10) / 10, reasons };
}

export function pickTemplate(ctx: PartyContext): TemplateSelection | null {
  const candidates: TemplateScore[] = [];
  for (const t of TEMPLATES) {
    const s = scoreTemplate(t, ctx);
    if (s) candidates.push(s);
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return {
    pick: candidates[0],
    runnerUp: candidates[1],
    allCandidates: candidates,
  };
}

/* ─── Variable filling ────────────────────────────────────────
   Render the picked template with the party context filled in.
   Variables that aren't present in the context render as the
   placeholder text — keeps the preview faithful to what the
   send would actually look like.
   ─────────────────────────────────────────────────────────── */

export interface RenderedTemplate {
  templateId: string;
  channel: TemplateChannel;
  subject?: string;
  body: string;
  /** Variables that were filled vs left as placeholders. */
  filled: Record<string, string>;
  /** Variable names that weren't filled (need attention). */
  unfilled: string[];
}

export function renderTemplate(
  template: ReminderTemplate,
  vars: Record<string, string>,
): RenderedTemplate {
  const fill = (s: string): string =>
    s.replace(/\{([a-z_]+)\}/g, (_, key: string) =>
      vars[key] !== undefined ? vars[key] : `{${key}}`,
    );
  const filled: Record<string, string> = {};
  const unfilled: string[] = [];
  for (const v of template.variables) {
    if (vars[v] !== undefined) filled[v] = vars[v];
    else unfilled.push(v);
  }
  return {
    templateId: template.id,
    channel: template.channel,
    subject: template.subject ? fill(template.subject) : undefined,
    body: fill(template.body),
    filled,
    unfilled,
  };
}

/* ─── Demo-data fillers ───────────────────────────────────────
   For the mock prototype, we want the preview to show concrete
   text — not "{contact_name}" placeholders. These fillers
   generate realistic values from a PartyContext + your own
   company config. Real product would pull from Tally party
   master + voucher data.
   ─────────────────────────────────────────────────────────── */

export function defaultVariableFill(
  ctx: PartyContext,
  ourCompany = "Bandra Soap",
  ourPhone = "+91 98201 12345",
): Record<string, string> {
  const today = new Date("2026-05-26T09:00:00+05:30");
  const fmtDate = (d: Date) =>
    d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  const fivedays = new Date(today);
  fivedays.setDate(today.getDate() + 5);
  const invoiceDate = new Date(today);
  invoiceDate.setDate(today.getDate() - ctx.daysOverdue - 1);
  const dueDate = new Date(today);
  dueDate.setDate(today.getDate() - ctx.daysOverdue);

  return {
    contact_name: ctx.partyName.split(" ")[0],
    invoice_no: ctx.invoiceNo ?? "INV-2026-04-0142",
    amount: ctx.amount,
    days_overdue: String(ctx.daysOverdue),
    invoice_date: fmtDate(invoiceDate),
    due_date: fmtDate(dueDate),
    commit_by_date: fmtDate(fivedays),
    final_date: fmtDate(fivedays),
    our_company: ourCompany,
    our_phone: ourPhone,
    festival: "Diwali",
    promise_date: "20 May 2026",
    committed_due: "23 May 2026",
    prior_am_name: "Sunil Kumar",
    new_am_name: "Priya Sharma",
    payment_amount: ctx.amount,
    received_date: fmtDate(today),
    discount_pct: "8",
    discount_date: fmtDate(invoiceDate),
    vendor_contact: ctx.partyName,
    vendor_bill_no: ctx.invoiceNo ?? "BILL-2026-0034",
    scheduled_date: fmtDate(fivedays),
    quarter: "1",
    period_start: "01 Apr 2026",
    period_end: "30 Jun 2026",
    invoice_count: "8",
    balance_amount: ctx.amount,
  };
}
