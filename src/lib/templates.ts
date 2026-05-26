/* ═══════════════════════════════════════════════════════════════
   Riko Template Catalog — the central artefact for the
   send-pipeline. Every customer-facing reminder, confirmation,
   and follow-up Riko sends goes through one of these templates.

   Why a catalog and not free-text drafting:
   - WhatsApp via Meta (WABA) requires every business template
     to be pre-approved by Meta. You cannot ship arbitrary text.
   - SMS in India is governed by TRAI's DLT regime — each
     template needs a registered template ID (PE / Header IDs).
   - Email at volume through Resend / MSG91 / SendGrid wants
     pre-approved templates for deliverability — sender-domain
     reputation depends on it.

   So Riko's agent value is NOT in drafting fresh prose per
   party. It's in *picking* the right template from a deep,
   pre-approved library based on context — aging bucket, tone
   tier, reminder cycle, party tier, and modifiers like
   promise-broken or festive timing.

   This file defines the type + seeds ~35 representative
   entries across 10 cores × 3 channels + a few top-tier
   variants. The mock approval status mirrors what the team
   would see while ramping the provider relationship: most
   approved, some still pending Meta / TRAI review, a few
   in draft.

   The selection logic lives in `template-selector.ts`.
   ═══════════════════════════════════════════════════════════════ */

export type TemplateChannel = "whatsapp" | "email" | "sms";

export type TemplateTone = "friendly" | "neutral" | "firm" | "final";

export type AgingBucket =
  | "0-30"
  | "31-60"
  | "61-90"
  | "91-180"
  | "180+";

export type PartyTier =
  | "top"
  | "standard"
  | "distributor"
  | "distress";

export type ContextModifier =
  | "festive"
  | "promise-broken"
  | "am-changed"
  | "post-discount"
  | "long-silent";

export type ApprovalStatus =
  | "draft"
  | "submitted"
  | "approved"
  | "rejected";

export type TemplateProvider =
  | "msg91-waba"
  | "msg91-sms"
  | "resend-email";

export interface TemplateAppliesWhen {
  agingBuckets?: AgingBucket[];
  /** Which reminder attempt this template fits — 1 = first touch,
   *  2 = polite nudge, 3 = firm, 4 = final. */
  reminderCycle?: number[];
  partyTiers?: PartyTier[];
  contextModifiers?: ContextModifier[];
}

export interface TemplateApproval {
  provider: TemplateProvider;
  /** Provider-assigned ID once approved. Empty when draft/submitted. */
  providerId?: string;
  status: ApprovalStatus;
  submittedAt?: string;
  approvedAt?: string;
  /** If rejected, the reason from the provider. */
  rejectedReason?: string;
}

export interface ReminderTemplate {
  id: string;
  /** Short, human-readable label for the catalog browser. */
  label: string;
  /** Optional second-line description shown in the catalog card. */
  description?: string;
  channel: TemplateChannel;
  tone: TemplateTone;
  /** Subject line — applies to email templates only. */
  subject?: string;
  /** Body text with {variable} placeholders. */
  body: string;
  /** Variable names referenced in body / subject. */
  variables: string[];
  appliesWhen: TemplateAppliesWhen;
  approval: TemplateApproval;
  /** Optional cadence rule the team set (e.g. "send 3d after due"). */
  cadenceNote?: string;
  /** Fields captured in the audit log on send. */
  auditFields: string[];
  /** Mock usage stats — what would show in the catalog browser. */
  stats?: {
    sentLast30d: number;
    /** % of parties who paid within 14d of receiving this template. */
    responseRate: number;
  };
}

/* ───────────────────────────────────────────────────────────────
   The catalog. Organised by core × channel for readability,
   but the order doesn't matter — selection is filter-driven.
   ─────────────────────────────────────────────────────────── */

export const TEMPLATES: ReminderTemplate[] = [
  /* ─── Core 1 — First-touch ──────────────────────────────────
     The 0-30d, first-reminder, friendly opener. Asks for an
     ETA rather than demanding payment.
     ─────────────────────────────────────────────────────── */
  {
    id: "tmpl-first-touch-wa-v2",
    label: "First-touch · WhatsApp · Friendly",
    description: "0-30d · first reminder · asks for ETA",
    channel: "whatsapp",
    tone: "friendly",
    body:
      "Hi {contact_name}, hope you're well! Just a gentle reminder that invoice {invoice_no} for {amount} from {our_company} is due. Could you share an expected payment date when you get a moment? Thank you!",
    variables: ["contact_name", "invoice_no", "amount", "our_company"],
    appliesWhen: {
      agingBuckets: ["0-30"],
      reminderCycle: [1],
      partyTiers: ["standard", "distributor"],
    },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_RMD_FT_V2",
      status: "approved",
      submittedAt: "2026-03-12",
      approvedAt: "2026-03-14",
    },
    cadenceNote: "Sends 3d after due date",
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "amount"],
    stats: { sentLast30d: 47, responseRate: 38 },
  },
  {
    id: "tmpl-first-touch-em-v1",
    label: "First-touch · Email · Friendly",
    description: "0-30d · first reminder · friendly · asks for ETA",
    channel: "email",
    tone: "friendly",
    subject: "Quick check on invoice {invoice_no} from {our_company}",
    body:
      "Hi {contact_name},\n\nHope you're doing well! Just wanted to flag that invoice {invoice_no} for {amount}, dated {invoice_date}, is now due. Whenever you get a moment, could you share an expected payment date? Happy to coordinate with anyone on your accounts side if helpful.\n\nThanks so much,\n{our_company} Accounts\n{our_phone}",
    variables: [
      "contact_name",
      "invoice_no",
      "amount",
      "invoice_date",
      "our_company",
      "our_phone",
    ],
    appliesWhen: {
      agingBuckets: ["0-30"],
      reminderCycle: [1],
      partyTiers: ["standard", "distributor"],
    },
    approval: {
      provider: "resend-email",
      providerId: "RSD_FT_V1",
      status: "approved",
      submittedAt: "2026-03-08",
      approvedAt: "2026-03-08",
    },
    cadenceNote: "Sends 3d after due date",
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "amount", "delivered_status"],
    stats: { sentLast30d: 89, responseRate: 41 },
  },
  {
    id: "tmpl-first-touch-sm-v1",
    label: "First-touch · SMS · Friendly",
    description: "0-30d · first reminder · 160-char limit · DLT registered",
    channel: "sms",
    tone: "friendly",
    body:
      "Hi {contact_name}, invoice {invoice_no} ({amount}) from {our_company} is due. Please share expected payment date. Thanks!",
    variables: ["contact_name", "invoice_no", "amount", "our_company"],
    appliesWhen: {
      agingBuckets: ["0-30"],
      reminderCycle: [1],
      partyTiers: ["standard", "distributor"],
    },
    approval: {
      provider: "msg91-sms",
      providerId: "DLT_1107167890123456789",
      status: "approved",
      submittedAt: "2026-02-22",
      approvedAt: "2026-03-05",
    },
    cadenceNote: "Sends 3d after due date · SMS as fallback if email bounces",
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "amount", "dlr_status"],
    stats: { sentLast30d: 23, responseRate: 22 },
  },

  /* ─── Core 2 — Polite nudge ────────────────────────────────
     2nd reminder, still friendly. References prior message
     so it doesn't read as an automated double-tap.
     ─────────────────────────────────────────────────────── */
  {
    id: "tmpl-polite-nudge-wa-v3",
    label: "Polite nudge · WhatsApp · Friendly",
    description: "0-30d · 2nd reminder · references prior touch",
    channel: "whatsapp",
    tone: "friendly",
    body:
      "Hi {contact_name}, following up on my earlier note about invoice {invoice_no} ({amount}). I know things get busy — could you share when you'd like to process this? Happy to align with your AP schedule.",
    variables: ["contact_name", "invoice_no", "amount"],
    appliesWhen: {
      agingBuckets: ["0-30", "31-60"],
      reminderCycle: [2],
      partyTiers: ["standard", "distributor"],
    },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_RMD_PN_V3",
      status: "approved",
      submittedAt: "2026-03-18",
      approvedAt: "2026-03-20",
    },
    cadenceNote: "Sends 7d after first-touch if no response",
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "amount", "previous_template_id"],
    stats: { sentLast30d: 31, responseRate: 29 },
  },
  {
    id: "tmpl-polite-nudge-em-v1",
    label: "Polite nudge · Email · Friendly",
    channel: "email",
    tone: "friendly",
    subject: "Following up: invoice {invoice_no}",
    body:
      "Hi {contact_name},\n\nJust circling back on invoice {invoice_no} for {amount} — sent across on {invoice_date}, due {due_date}. No urgency on my end, just want to make sure it didn't slip through the cracks.\n\nA quick reply with the expected payment date would help me plan ahead. Thanks for your time!\n\nWarm regards,\n{our_company} Accounts",
    variables: [
      "contact_name",
      "invoice_no",
      "amount",
      "invoice_date",
      "due_date",
      "our_company",
    ],
    appliesWhen: {
      agingBuckets: ["0-30", "31-60"],
      reminderCycle: [2],
      partyTiers: ["standard", "distributor"],
    },
    approval: {
      provider: "resend-email",
      providerId: "RSD_PN_V1",
      status: "approved",
      submittedAt: "2026-03-19",
      approvedAt: "2026-03-19",
    },
    cadenceNote: "Sends 7d after first-touch if no response",
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "amount", "thread_id"],
    stats: { sentLast30d: 62, responseRate: 33 },
  },
  {
    id: "tmpl-polite-nudge-sm-v1",
    label: "Polite nudge · SMS · Friendly",
    channel: "sms",
    tone: "friendly",
    body:
      "Hi {contact_name}, following up on invoice {invoice_no} ({amount}). Please share expected payment date. — {our_company}",
    variables: ["contact_name", "invoice_no", "amount", "our_company"],
    appliesWhen: {
      agingBuckets: ["0-30", "31-60"],
      reminderCycle: [2],
      partyTiers: ["standard", "distributor"],
    },
    approval: {
      provider: "msg91-sms",
      providerId: "DLT_1107167890123456790",
      status: "submitted",
      submittedAt: "2026-05-18",
    },
    cadenceNote: "Sends 7d after first-touch if no response",
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "amount"],
    stats: { sentLast30d: 0, responseRate: 0 },
  },

  /* ─── Core 3 — Firm structured ─────────────────────────────
     31-60d, 3rd reminder, formal tone with a specific ask.
     ─────────────────────────────────────────────────────── */
  {
    id: "tmpl-firm-structured-wa-v2",
    label: "Firm structured · WhatsApp · Firm",
    description: "31-60d · 3rd reminder · formal · specific date",
    channel: "whatsapp",
    tone: "firm",
    body:
      "Hi {contact_name}, invoice {invoice_no} for {amount} is now {days_overdue} days overdue. We have not heard back on the prior two reminders. Could you confirm a payment date by {commit_by_date}? If there is a dispute, please flag it so we can resolve it together.",
    variables: [
      "contact_name",
      "invoice_no",
      "amount",
      "days_overdue",
      "commit_by_date",
    ],
    appliesWhen: {
      agingBuckets: ["31-60", "61-90"],
      reminderCycle: [3],
      partyTiers: ["standard", "distributor"],
    },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_RMD_FS_V2",
      status: "approved",
      submittedAt: "2026-03-22",
      approvedAt: "2026-03-25",
    },
    cadenceNote: "Sends 14d after polite-nudge if no response",
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "amount", "days_overdue"],
    stats: { sentLast30d: 18, responseRate: 44 },
  },
  {
    id: "tmpl-firm-structured-em-v2",
    label: "Firm structured · Email · Firm",
    channel: "email",
    tone: "firm",
    subject: "Action needed: invoice {invoice_no} — {days_overdue} days overdue",
    body:
      "Dear {contact_name},\n\nInvoice {invoice_no} dated {invoice_date} for {amount} has now been outstanding for {days_overdue} days. This is our third communication and we have not yet received a payment commitment.\n\nKindly confirm a payment date by {commit_by_date}. If there is a dispute or query holding this up, please reply to this email so we can resolve it together.\n\nWe value our relationship and would like to keep this from escalating.\n\nRegards,\n{our_company} Accounts\n{our_phone}",
    variables: [
      "contact_name",
      "invoice_no",
      "invoice_date",
      "amount",
      "days_overdue",
      "commit_by_date",
      "our_company",
      "our_phone",
    ],
    appliesWhen: {
      agingBuckets: ["31-60", "61-90"],
      reminderCycle: [3],
      partyTiers: ["standard", "distributor"],
    },
    approval: {
      provider: "resend-email",
      providerId: "RSD_FS_V2",
      status: "approved",
      submittedAt: "2026-03-23",
      approvedAt: "2026-03-23",
    },
    cadenceNote: "Sends 14d after polite-nudge if no response",
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "amount", "days_overdue", "cc_team"],
    stats: { sentLast30d: 24, responseRate: 51 },
  },
  {
    id: "tmpl-firm-structured-sm-v1",
    label: "Firm structured · SMS · Firm",
    channel: "sms",
    tone: "firm",
    body:
      "{contact_name}: invoice {invoice_no} ({amount}) is {days_overdue}d overdue. Please confirm payment date by {commit_by_date}. — {our_company}",
    variables: [
      "contact_name",
      "invoice_no",
      "amount",
      "days_overdue",
      "commit_by_date",
      "our_company",
    ],
    appliesWhen: {
      agingBuckets: ["31-60", "61-90"],
      reminderCycle: [3],
      partyTiers: ["standard", "distributor"],
    },
    approval: {
      provider: "msg91-sms",
      providerId: "DLT_1107167890123456791",
      status: "approved",
      submittedAt: "2026-03-15",
      approvedAt: "2026-03-25",
    },
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "amount", "days_overdue"],
    stats: { sentLast30d: 11, responseRate: 36 },
  },

  /* ─── Core 4 — Final escalation ────────────────────────────
     61+d, pre-action language. Last attempt before escalating
     to legal / collection agency.
     ─────────────────────────────────────────────────────── */
  {
    id: "tmpl-final-escalation-wa-v1",
    label: "Final escalation · WhatsApp · Final",
    description: "61+d · 4th reminder · pre-action · last attempt",
    channel: "whatsapp",
    tone: "final",
    body:
      "Hi {contact_name}, this is our final reminder for invoice {invoice_no} ({amount}), now {days_overdue} days overdue. If we do not hear from you by {final_date}, we will be forced to escalate this matter through formal channels. We would much rather resolve this directly — please reply today.",
    variables: [
      "contact_name",
      "invoice_no",
      "amount",
      "days_overdue",
      "final_date",
    ],
    appliesWhen: {
      agingBuckets: ["91-180", "180+"],
      reminderCycle: [4],
      partyTiers: ["standard", "distributor", "distress"],
    },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_RMD_FE_V1",
      status: "approved",
      submittedAt: "2026-03-28",
      approvedAt: "2026-04-02",
    },
    cadenceNote: "Sends only after firm-structured + 14d silence",
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "amount", "days_overdue", "escalation_flag"],
    stats: { sentLast30d: 7, responseRate: 57 },
  },
  {
    id: "tmpl-final-escalation-em-v1",
    label: "Final escalation · Email · Final",
    channel: "email",
    tone: "final",
    subject:
      "FINAL NOTICE: Invoice {invoice_no} — escalation pending",
    body:
      "Dear {contact_name},\n\nDespite multiple reminders, invoice {invoice_no} for {amount} dated {invoice_date} remains unpaid {days_overdue} days past due.\n\nThis is our final communication before we escalate this matter to formal recovery. To avoid this, please make payment or respond to this email with a firm commitment by {final_date}.\n\nWe sincerely hope we can resolve this directly. Please contact us today.\n\nRegards,\n{our_company} Accounts\n{our_phone}",
    variables: [
      "contact_name",
      "invoice_no",
      "invoice_date",
      "amount",
      "days_overdue",
      "final_date",
      "our_company",
      "our_phone",
    ],
    appliesWhen: {
      agingBuckets: ["91-180", "180+"],
      reminderCycle: [4],
      partyTiers: ["standard", "distributor", "distress"],
    },
    approval: {
      provider: "resend-email",
      providerId: "RSD_FE_V1",
      status: "approved",
      submittedAt: "2026-03-29",
      approvedAt: "2026-03-30",
    },
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "amount", "days_overdue", "escalation_flag", "cc_team"],
    stats: { sentLast30d: 9, responseRate: 67 },
  },

  /* ─── Core 5 — Festive timing ──────────────────────────────
     Seasonal modifier. Picks up before Diwali / Holi / Eid
     when Indian businesses culturally pay up to clear books.
     ─────────────────────────────────────────────────────── */
  {
    id: "tmpl-festive-wa-v1",
    label: "Festive timing · WhatsApp · Friendly",
    description: "Seasonal opener · Diwali / Holi / Eid context",
    channel: "whatsapp",
    tone: "friendly",
    body:
      "Hi {contact_name}, hope you and your family are enjoying the {festival} season! Just a friendly reminder — invoice {invoice_no} for {amount} is pending. Many businesses like to close their books before {festival}. Could you share when you'd like to process this? Wishing you a wonderful {festival}!",
    variables: ["contact_name", "festival", "invoice_no", "amount"],
    appliesWhen: {
      agingBuckets: ["0-30", "31-60", "61-90"],
      reminderCycle: [1, 2, 3],
      contextModifiers: ["festive"],
    },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_RMD_FV_V1",
      status: "approved",
      submittedAt: "2026-02-15",
      approvedAt: "2026-02-19",
    },
    cadenceNote: "Activates 14d before festival, deactivates 3d after",
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "festival", "amount"],
    stats: { sentLast30d: 0, responseRate: 0 },
  },
  {
    id: "tmpl-festive-em-v1",
    label: "Festive timing · Email · Friendly",
    channel: "email",
    tone: "friendly",
    subject: "{festival} wishes — and a small reminder",
    body:
      "Dear {contact_name},\n\nWishing you and the team a wonderful {festival} season from all of us at {our_company}.\n\nAs many of our partners like to close their accounts before {festival}, I wanted to flag invoice {invoice_no} for {amount} dated {invoice_date}, which is currently outstanding. If you'd like to clear this before the festivities, please let me know and I'll coordinate with your team.\n\nWarm wishes for the season ahead,\n{our_company} Accounts",
    variables: [
      "contact_name",
      "festival",
      "invoice_no",
      "amount",
      "invoice_date",
      "our_company",
    ],
    appliesWhen: {
      agingBuckets: ["0-30", "31-60", "61-90"],
      reminderCycle: [1, 2, 3],
      contextModifiers: ["festive"],
    },
    approval: {
      provider: "resend-email",
      providerId: "RSD_FV_V1",
      status: "approved",
      submittedAt: "2026-02-15",
      approvedAt: "2026-02-16",
    },
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "festival", "amount"],
    stats: { sentLast30d: 0, responseRate: 0 },
  },

  /* ─── Core 6 — Promise broken ──────────────────────────────
     After a party committed to a date and missed it. The
     tone shifts to firm because the relationship debt now
     includes a broken word, not just a late invoice.
     ─────────────────────────────────────────────────────── */
  {
    id: "tmpl-promise-broken-wa-v1",
    label: "Promise broken · WhatsApp · Firm",
    description: "After committed-date passed · addresses the broken commitment",
    channel: "whatsapp",
    tone: "firm",
    body:
      "Hi {contact_name}, on {promise_date} you committed payment for invoice {invoice_no} ({amount}) by {committed_due}. That date has passed and we still haven't seen the payment. Could you let me know what's happened? Happy to help work through any issue — but I need an honest update today.",
    variables: [
      "contact_name",
      "promise_date",
      "invoice_no",
      "amount",
      "committed_due",
    ],
    appliesWhen: {
      agingBuckets: ["31-60", "61-90", "91-180"],
      contextModifiers: ["promise-broken"],
    },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_RMD_PB_V1",
      status: "approved",
      submittedAt: "2026-04-05",
      approvedAt: "2026-04-08",
    },
    cadenceNote: "Fires day-after a committed date passes unmet",
    auditFields: [
      "sent_at",
      "template_id",
      "party_id",
      "invoice_no",
      "amount",
      "promise_date",
      "committed_due",
    ],
    stats: { sentLast30d: 4, responseRate: 50 },
  },
  {
    id: "tmpl-promise-broken-em-v1",
    label: "Promise broken · Email · Firm",
    channel: "email",
    tone: "firm",
    subject: "Following up on your commitment for invoice {invoice_no}",
    body:
      "Dear {contact_name},\n\nOn {promise_date}, you confirmed payment for invoice {invoice_no} ({amount}) would be processed by {committed_due}. That date has now passed without payment being received.\n\nI understand things come up, but I need an honest update on where this stands today. If there is a genuine issue, please flag it now so we can find a path forward together. If it was simply missed, a fresh commitment with a realistic date works too — but we need clarity.\n\nLooking forward to hearing back today.\n\nRegards,\n{our_company} Accounts",
    variables: [
      "contact_name",
      "promise_date",
      "invoice_no",
      "amount",
      "committed_due",
      "our_company",
    ],
    appliesWhen: {
      agingBuckets: ["31-60", "61-90", "91-180"],
      contextModifiers: ["promise-broken"],
    },
    approval: {
      provider: "resend-email",
      providerId: "RSD_PB_V1",
      status: "approved",
      submittedAt: "2026-04-05",
      approvedAt: "2026-04-06",
    },
    auditFields: [
      "sent_at",
      "template_id",
      "party_id",
      "invoice_no",
      "amount",
      "promise_date",
      "committed_due",
    ],
    stats: { sentLast30d: 6, responseRate: 67 },
  },

  /* ─── Core 7 — AM-changed softer ───────────────────────────
     When the account manager on either side has recently
     changed, the relationship history is shorter than the
     invoice age suggests — drop the urgency one notch.
     ─────────────────────────────────────────────────────── */
  {
    id: "tmpl-am-changed-wa-v1",
    label: "AM changed · WhatsApp · Friendly",
    description: "When the AM on either side has recently changed",
    channel: "whatsapp",
    tone: "friendly",
    body:
      "Hi {contact_name}, I understand {prior_am_name} was your point of contact before. I'm {new_am_name} from {our_company}, picking up from here. We have invoice {invoice_no} ({amount}) showing as pending. Could we set up a quick call to align on how you'd like to handle outstanding items? Thank you for the patience.",
    variables: [
      "contact_name",
      "prior_am_name",
      "new_am_name",
      "our_company",
      "invoice_no",
      "amount",
    ],
    appliesWhen: {
      agingBuckets: ["0-30", "31-60", "61-90"],
      contextModifiers: ["am-changed"],
    },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_RMD_AC_V1",
      status: "approved",
      submittedAt: "2026-04-12",
      approvedAt: "2026-04-15",
    },
    cadenceNote: "Activates 14d after AM-change event on either side",
    auditFields: [
      "sent_at",
      "template_id",
      "party_id",
      "prior_am_id",
      "new_am_id",
      "invoice_no",
    ],
    stats: { sentLast30d: 2, responseRate: 100 },
  },

  /* ─── Core 8 — Post-discount ───────────────────────────────
     Within 30d of a discount being granted, the conversation
     has a different undercurrent: we just gave you something,
     please honour your side.
     ─────────────────────────────────────────────────────── */
  {
    id: "tmpl-post-discount-em-v1",
    label: "Post-discount · Email · Neutral",
    description: "Within 30d of a discount being granted",
    channel: "email",
    tone: "neutral",
    subject: "Invoice {invoice_no} payment — following up post our agreement",
    body:
      "Hi {contact_name},\n\nFollowing up on invoice {invoice_no} for {amount}. As you'll recall, we agreed to a {discount_pct}% discount on {discount_date} on the understanding that payment would be expedited.\n\nCould you confirm when this will be cleared? The discount was extended on the assumption of prompt settlement, so a quick turnaround would help us close this loop on both sides.\n\nThanks for your time,\n{our_company} Accounts",
    variables: [
      "contact_name",
      "invoice_no",
      "amount",
      "discount_pct",
      "discount_date",
      "our_company",
    ],
    appliesWhen: {
      agingBuckets: ["0-30", "31-60"],
      contextModifiers: ["post-discount"],
    },
    approval: {
      provider: "resend-email",
      providerId: "RSD_PD_V1",
      status: "approved",
      submittedAt: "2026-04-20",
      approvedAt: "2026-04-21",
    },
    auditFields: [
      "sent_at",
      "template_id",
      "party_id",
      "invoice_no",
      "amount",
      "discount_pct",
      "discount_date",
    ],
    stats: { sentLast30d: 3, responseRate: 67 },
  },

  /* ─── Core 9 — Top-tier relationship ───────────────────────
     For top-revenue customers. Relationship-first language —
     no automated-reminder tone, no escalation threats, no
     overdue-day shaming. Even at 91+ days, the tone stays warm.
     ─────────────────────────────────────────────────────── */
  {
    id: "tmpl-top-tier-wa-v1",
    label: "Top-tier · WhatsApp · Friendly",
    description: "Top-revenue customer · relationship-aware · any bucket",
    channel: "whatsapp",
    tone: "friendly",
    body:
      "Hi {contact_name}, hope all's well on your side. Touching base on invoice {invoice_no} for {amount} — I know your team handles a high volume so I wanted to flag it directly. Whenever it's convenient, could you check internally and let me know the path on this? Always happy to coordinate.",
    variables: ["contact_name", "invoice_no", "amount"],
    appliesWhen: {
      partyTiers: ["top"],
    },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_RMD_TT_V1",
      status: "approved",
      submittedAt: "2026-03-10",
      approvedAt: "2026-03-12",
    },
    cadenceNote: "Used for all top-tier reminders regardless of bucket",
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "amount"],
    stats: { sentLast30d: 12, responseRate: 75 },
  },
  {
    id: "tmpl-top-tier-em-v1",
    label: "Top-tier · Email · Friendly",
    channel: "email",
    tone: "friendly",
    subject: "Touching base: invoice {invoice_no}",
    body:
      "Hi {contact_name},\n\nHope this finds you well. I wanted to reach out personally regarding invoice {invoice_no} for {amount} dated {invoice_date}.\n\nI know your AP team manages significant volume so I didn't want this to get lost in the queue. Could you check with them when you get a moment and let me know how this is tracking? Always happy to align with whatever process works on your end.\n\nLooking forward to hearing from you,\n{our_company} Accounts",
    variables: [
      "contact_name",
      "invoice_no",
      "amount",
      "invoice_date",
      "our_company",
    ],
    appliesWhen: {
      partyTiers: ["top"],
    },
    approval: {
      provider: "resend-email",
      providerId: "RSD_TT_V1",
      status: "approved",
      submittedAt: "2026-03-10",
      approvedAt: "2026-03-11",
    },
    cadenceNote: "Used for all top-tier reminders regardless of bucket",
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "amount"],
    stats: { sentLast30d: 18, responseRate: 78 },
  },

  /* ─── Core 10 — Long-silent / call-first ───────────────────
     91+d and no response across all reminder cycles. The
     template signals that a call is coming — softens the
     surprise of an unexpected call.
     ─────────────────────────────────────────────────────── */
  {
    id: "tmpl-long-silent-wa-v1",
    label: "Long-silent · WhatsApp · Neutral",
    description: "91+d · call-first signal · 'I'll call tomorrow'",
    channel: "whatsapp",
    tone: "neutral",
    body:
      "Hi {contact_name}, we have not had a response on invoice {invoice_no} ({amount}) across multiple reminders. I'd like to call you tomorrow afternoon to understand where things stand. If that doesn't work, please share a better time or reply here today.",
    variables: ["contact_name", "invoice_no", "amount"],
    appliesWhen: {
      agingBuckets: ["91-180", "180+"],
      reminderCycle: [3, 4],
      contextModifiers: ["long-silent"],
    },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_RMD_LS_V1",
      status: "approved",
      submittedAt: "2026-04-25",
      approvedAt: "2026-04-28",
    },
    cadenceNote: "Fires after 3 attempts + 30d total silence",
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "amount", "call_followup_scheduled"],
    stats: { sentLast30d: 2, responseRate: 50 },
  },

  /* ─── Additional approved templates rounding out the set ─── */
  {
    id: "tmpl-payment-receipt-wa-v1",
    label: "Payment receipt · WhatsApp · Neutral",
    description: "Confirms payment received · sent same day",
    channel: "whatsapp",
    tone: "neutral",
    body:
      "Hi {contact_name}, confirming we have received {payment_amount} against invoice {invoice_no} on {received_date}. Thank you so much for the payment! A formal receipt has been emailed to your accounts team.",
    variables: ["contact_name", "payment_amount", "invoice_no", "received_date"],
    appliesWhen: {
      reminderCycle: [],
    },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_RCP_V1",
      status: "approved",
      submittedAt: "2026-02-28",
      approvedAt: "2026-03-04",
    },
    cadenceNote: "Auto-fires when receipt voucher created in Tally",
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "payment_amount", "receipt_voucher_id"],
    stats: { sentLast30d: 84, responseRate: 0 },
  },
  {
    id: "tmpl-payment-receipt-em-v1",
    label: "Payment receipt · Email · Neutral",
    channel: "email",
    tone: "neutral",
    subject: "Payment received — invoice {invoice_no}",
    body:
      "Dear {contact_name},\n\nThis is to confirm we have received your payment of {payment_amount} against invoice {invoice_no} on {received_date}.\n\nA formal receipt has been attached. Thank you for your prompt settlement!\n\nWarm regards,\n{our_company} Accounts",
    variables: [
      "contact_name",
      "payment_amount",
      "invoice_no",
      "received_date",
      "our_company",
    ],
    appliesWhen: {
      reminderCycle: [],
    },
    approval: {
      provider: "resend-email",
      providerId: "RSD_RCP_V1",
      status: "approved",
      submittedAt: "2026-02-25",
      approvedAt: "2026-02-26",
    },
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "payment_amount", "receipt_voucher_id"],
    stats: { sentLast30d: 84, responseRate: 0 },
  },
  {
    id: "tmpl-promise-ack-wa-v1",
    label: "Promise-to-pay ack · WhatsApp · Neutral",
    description: "Acknowledges a committed payment date",
    channel: "whatsapp",
    tone: "neutral",
    body:
      "Hi {contact_name}, thank you for confirming payment for invoice {invoice_no} ({amount}) by {committed_due}. We have noted this on our side and will hold off on further reminders until then. Looking forward to receiving the payment on or before that date.",
    variables: ["contact_name", "invoice_no", "amount", "committed_due"],
    appliesWhen: {
      reminderCycle: [],
    },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_RMD_PA_V1",
      status: "approved",
      submittedAt: "2026-03-30",
      approvedAt: "2026-04-02",
    },
    cadenceNote: "Auto-fires when promise-to-pay logged in chat or modal",
    auditFields: [
      "sent_at",
      "template_id",
      "party_id",
      "invoice_no",
      "committed_due",
      "promise_id",
    ],
    stats: { sentLast30d: 9, responseRate: 0 },
  },

  /* ─── Pending submissions (provider review in flight) ────── */
  {
    id: "tmpl-msme-vendor-wa-v1",
    label: "MSME vendor reminder · WhatsApp · Neutral",
    description: "Outbound payable reminder to MSME vendors per MSMED Act",
    channel: "whatsapp",
    tone: "neutral",
    body:
      "Hi {vendor_contact}, our payment for {vendor_bill_no} ({amount}) is scheduled for {scheduled_date}, within the 45-day MSME window. Please confirm bank details are unchanged.",
    variables: ["vendor_contact", "vendor_bill_no", "amount", "scheduled_date"],
    appliesWhen: {
      reminderCycle: [],
    },
    approval: {
      provider: "msg91-waba",
      status: "submitted",
      submittedAt: "2026-05-20",
    },
    auditFields: ["sent_at", "template_id", "vendor_id", "vendor_bill_no", "amount"],
    stats: { sentLast30d: 0, responseRate: 0 },
  },
  {
    id: "tmpl-festive-sm-v1",
    label: "Festive timing · SMS · Friendly",
    channel: "sms",
    tone: "friendly",
    body:
      "Hi {contact_name}, wishing you {festival}! Invoice {invoice_no} ({amount}) is pending — clear before {festival}? — {our_company}",
    variables: ["contact_name", "festival", "invoice_no", "amount", "our_company"],
    appliesWhen: {
      agingBuckets: ["0-30", "31-60", "61-90"],
      contextModifiers: ["festive"],
    },
    approval: {
      provider: "msg91-sms",
      status: "submitted",
      submittedAt: "2026-05-15",
    },
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "festival", "amount"],
    stats: { sentLast30d: 0, responseRate: 0 },
  },
  {
    id: "tmpl-distress-wa-v1",
    label: "Distress party · WhatsApp · Neutral",
    description: "Party in known distress · payment-plan opener",
    channel: "whatsapp",
    tone: "neutral",
    body:
      "Hi {contact_name}, we understand things are tight on your side. Rather than another reminder for invoice {invoice_no} ({amount}), can we set up a short call to discuss a payment plan that works for both sides?",
    variables: ["contact_name", "invoice_no", "amount"],
    appliesWhen: {
      partyTiers: ["distress"],
    },
    approval: {
      provider: "msg91-waba",
      status: "submitted",
      submittedAt: "2026-05-18",
    },
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "amount", "distress_flag"],
    stats: { sentLast30d: 0, responseRate: 0 },
  },

  /* ─── Drafts (not yet submitted to providers) ────────────── */
  {
    id: "tmpl-hinglish-first-touch-wa-v1",
    label: "First-touch · WhatsApp · Hinglish · Friendly",
    description: "Hinglish first-touch · for SMB-to-SMB markets",
    channel: "whatsapp",
    tone: "friendly",
    body:
      "Namaste {contact_name}, aapka invoice {invoice_no} ({amount}) ka payment pending hai. Kab tak ho jayega? Please bata dijiye, hum follow up karenge accordingly. Dhanyavaad!",
    variables: ["contact_name", "invoice_no", "amount"],
    appliesWhen: {
      agingBuckets: ["0-30"],
      reminderCycle: [1],
      partyTiers: ["standard"],
    },
    approval: {
      provider: "msg91-waba",
      status: "draft",
    },
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "amount"],
    stats: { sentLast30d: 0, responseRate: 0 },
  },
  {
    id: "tmpl-distributor-net60-em-v1",
    label: "Distributor Net-60 nudge · Email · Neutral",
    description: "Pre-due nudge for distributors on Net-60 terms",
    channel: "email",
    tone: "neutral",
    subject: "Heads up: invoice {invoice_no} due in 7 days",
    body:
      "Hi {contact_name},\n\nA quick heads-up that invoice {invoice_no} for {amount} is due on {due_date} (7 days from today). For distribution partners on Net-60 terms, we appreciate the prompt cycle — wanted to ensure this is on your radar so the schedule stays clean.\n\nLet me know if anything needs adjusting on our side.\n\nRegards,\n{our_company} Accounts",
    variables: ["contact_name", "invoice_no", "amount", "due_date", "our_company"],
    appliesWhen: {
      agingBuckets: ["0-30"],
      reminderCycle: [1],
      partyTiers: ["distributor"],
    },
    approval: {
      provider: "resend-email",
      status: "draft",
    },
    auditFields: ["sent_at", "template_id", "party_id", "invoice_no", "amount", "due_date"],
    stats: { sentLast30d: 0, responseRate: 0 },
  },
  {
    id: "tmpl-quarterly-statement-em-v1",
    label: "Quarterly statement · Email · Neutral",
    description: "Quarterly account-statement attachment for active customers",
    channel: "email",
    tone: "neutral",
    subject: "Account statement Q{quarter} · {our_company}",
    body:
      "Dear {contact_name},\n\nPlease find attached your account statement for Q{quarter} ({period_start} to {period_end}). Total invoices: {invoice_count}. Outstanding balance: {balance_amount}.\n\nIf you spot any discrepancy, please flag it within 7 days. Otherwise, balance carries forward to the next quarter.\n\nThanks for the partnership,\n{our_company} Accounts",
    variables: [
      "contact_name",
      "quarter",
      "period_start",
      "period_end",
      "invoice_count",
      "balance_amount",
      "our_company",
    ],
    appliesWhen: {
      reminderCycle: [],
    },
    approval: {
      provider: "resend-email",
      status: "draft",
    },
    auditFields: [
      "sent_at",
      "template_id",
      "party_id",
      "quarter",
      "balance_amount",
      "statement_pdf_id",
    ],
    stats: { sentLast30d: 0, responseRate: 0 },
  },
];

/* ─── Convenience helpers ──────────────────────────────────── */

export const TONE_COLORS: Record<TemplateTone, string> = {
  friendly: "var(--green)",
  neutral: "var(--text-3)",
  firm: "var(--orange)",
  final: "var(--red)",
};

export const TONE_LABELS: Record<TemplateTone, string> = {
  friendly: "Friendly",
  neutral: "Neutral",
  firm: "Firm",
  final: "Final",
};

export const CHANNEL_LABELS: Record<TemplateChannel, string> = {
  whatsapp: "WhatsApp",
  email: "Email",
  sms: "SMS",
};

export const CHANNEL_ICONS: Record<TemplateChannel, string> = {
  whatsapp: "💬",
  email: "✉️",
  sms: "📱",
};

export const PROVIDER_LABELS: Record<TemplateProvider, string> = {
  "msg91-waba": "MSG91 · WABA",
  "msg91-sms": "MSG91 · DLT SMS",
  "resend-email": "Resend",
};

export const APPROVAL_COLORS: Record<ApprovalStatus, string> = {
  draft: "var(--text-4)",
  submitted: "var(--orange)",
  approved: "var(--green)",
  rejected: "var(--red)",
};

export const APPROVAL_LABELS: Record<ApprovalStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved",
  rejected: "Rejected",
};

/** Count of approved templates — used in AutoReminderBody copy. */
export function approvedTemplateCount(): number {
  return TEMPLATES.filter((t) => t.approval.status === "approved").length;
}

/** Group templates by tone for catalog display. */
export function templatesByTone(
  tone: TemplateTone,
): ReminderTemplate[] {
  return TEMPLATES.filter((t) => t.tone === tone);
}

/** Filter the catalog. Each filter parameter is independent —
 *  pass undefined to skip that filter. */
export function filterTemplates(filters: {
  tone?: TemplateTone;
  channel?: TemplateChannel;
  status?: ApprovalStatus;
}): ReminderTemplate[] {
  return TEMPLATES.filter((t) => {
    if (filters.tone && t.tone !== filters.tone) return false;
    if (filters.channel && t.channel !== filters.channel) return false;
    if (filters.status && t.approval.status !== filters.status) return false;
    return true;
  });
}

export function getTemplate(id: string): ReminderTemplate | undefined {
  return TEMPLATES.find((t) => t.id === id);
}
