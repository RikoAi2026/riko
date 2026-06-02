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

import {
  type LucideIcon,
  MessageCircle,
  Mail,
  Smartphone,
  ArrowDownToLine,
  ArrowUpFromLine,
  Package,
  Factory,
  Bell,
  Headset,
  Scale,
  ShoppingCart,
} from "lucide-react";

export type TemplateChannel = "whatsapp" | "email" | "sms";

export type TemplateTone = "friendly" | "neutral" | "firm" | "final";

/* ─── Categories ──────────────────────────────────────────────
   The template catalog spans every operational area where Riko
   sends outbound communication. Each template declares its
   category so the catalog browser can group them and the agent
   can scope its picker by domain.
   ─────────────────────────────────────────────────────────── */
export type MessageCategory =
  | "receivables"      // Dunning, follow-ups, payment confirmations
  | "payables"         // Vendor scheduling, MSME compliance, payments
  | "reorder"          // PO drafts, supplier asks, lead-time enquiries
  | "inventory"        // Stock alerts, batch expiry, wholesale offers
  | "internal"         // MIS ready, approval needed, partner digest
  | "customer-service" // Onboarding, KYC, refunds, dispute ack
  | "compliance"       // GST / TDS deadlines, statutory dues
  | "marketplace";     // Nykaa / Amazon settlement, returns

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

/* ─── RPC binding ─────────────────────────────────────────────
   The agent doesn't draft prose — it calls a function with
   typed parameters. The function name + parameter schema +
   triggers + preconditions are the contract between the agent
   loop and the provider gateway.

   This is what makes the system function-call-grade. Riko
   reasons about "should I send a reminder?" then emits a
   structured call:
     send_reminder({ template_id, party_id, invoice_no, ... })
   The gateway renders the pre-approved template, dispatches
   via the provider, writes the audit row. The agent never
   touches the wire format.
   ─────────────────────────────────────────────────────────── */
export type TemplateParamType =
  | "string"
  | "currency"
  | "integer"
  | "date"
  | "phone"
  | "email"
  | "url"
  | "enum";

export interface TemplateParam {
  /** Variable name matching {placeholders} in the template body. */
  name: string;
  type: TemplateParamType;
  required: boolean;
  /** Where the agent pulls this parameter from. */
  source:
    | "tally:party_master"
    | "tally:open_invoices"
    | "tally:bank_ledger"
    | "tally:items_master"
    | "tally:voucher_history"
    | "computed"
    | "user_input"
    | "system"
    | "config";
  /** For enum types, the allowed values. */
  enumValues?: string[];
  /** Description shown to the HTML template author. */
  description?: string;
}

export interface TemplateRpc {
  /** The function name the agent calls. Stable identifier. */
  function: string;
  /** Trigger events that the agent watches for; firing any of
   *  these makes this template a candidate. */
  triggers: string[];
  /** Parameter schema the function accepts. */
  parameters: TemplateParam[];
  /** Which provider gateway this routes through. */
  gateway: TemplateProvider;
  /** Conditions the agent verifies BEFORE calling. Cheap
   *  pre-flight checks that prevent wasted gateway calls. */
  preconditions: string[];
  /** Rate-limit rules. */
  rateLimits?: {
    perParty?: string;
    perDay?: string;
    perHour?: string;
  };
  /** Audit fields captured on every call. */
  auditTrail: string[];
}

export interface ReminderTemplate {
  id: string;
  /** Short, human-readable label for the catalog browser. */
  label: string;
  /** Optional second-line description shown in the catalog card. */
  description?: string;
  /** Operational category this template belongs to. */
  category?: MessageCategory;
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
  /** RPC binding — the function the agent calls. Optional on
   *  legacy / draft entries; required for any production send. */
  rpc?: TemplateRpc;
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
    category: "receivables",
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
    rpc: {
      function: "send_reminder_first_touch",
      triggers: ["invoice_due_passed_3d", "user_explicit_send"],
      parameters: [
        { name: "party_id", type: "string", required: true, source: "tally:party_master", description: "Tally party master ID" },
        { name: "contact_name", type: "string", required: true, source: "tally:party_master" },
        { name: "invoice_no", type: "string", required: true, source: "tally:open_invoices" },
        { name: "amount", type: "currency", required: true, source: "tally:open_invoices" },
        { name: "our_company", type: "string", required: true, source: "config" },
      ],
      gateway: "msg91-waba",
      preconditions: [
        "party.opted_in_whatsapp = true",
        "approval.status = approved",
        "no send to this party in last 7d",
        "party.tier != distress",
      ],
      rateLimits: {
        perParty: "1 per 7 days",
        perDay: "200 per gateway",
      },
      auditTrail: ["sent_at", "party_id", "template_id", "invoice_no", "amount", "delivery_status", "user_id"],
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

  /* ═══════════════════════════════════════════════════════════════
     PAYABLES — outbound to vendors. Mostly WhatsApp + email.
     RPC functions are triggered by Tally events (bill posted,
     payment scheduled, MSME deadline approaching).
     ═══════════════════════════════════════════════════════════════ */
  {
    id: "tmpl-vendor-payment-scheduled-wa-v1",
    label: "Vendor payment scheduled · WhatsApp · Neutral",
    description: "Confirms a vendor's bill is scheduled for payment on a specific date",
    category: "payables",
    channel: "whatsapp",
    tone: "neutral",
    body:
      "Hi {vendor_contact}, we've scheduled payment of {amount} against your bill {vendor_bill_no} for {scheduled_date}. UTR will be shared within 1 business day of dispatch. Please confirm your bank details on file are unchanged.",
    variables: ["vendor_contact", "amount", "vendor_bill_no", "scheduled_date"],
    appliesWhen: { reminderCycle: [] },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_PAY_SCH_V1",
      status: "approved",
      submittedAt: "2026-04-02",
      approvedAt: "2026-04-05",
    },
    rpc: {
      function: "notify_vendor_payment_scheduled",
      triggers: ["payment_voucher_drafted", "user_explicit_send"],
      parameters: [
        { name: "vendor_id", type: "string", required: true, source: "tally:party_master" },
        { name: "vendor_contact", type: "string", required: true, source: "tally:party_master" },
        { name: "amount", type: "currency", required: true, source: "tally:open_invoices" },
        { name: "vendor_bill_no", type: "string", required: true, source: "tally:open_invoices" },
        { name: "scheduled_date", type: "date", required: true, source: "computed" },
      ],
      gateway: "msg91-waba",
      preconditions: [
        "vendor.opted_in_whatsapp = true",
        "approval.status = approved",
        "payment_voucher.state in (drafted, approved)",
      ],
      rateLimits: { perParty: "5 per day" },
      auditTrail: ["sent_at", "vendor_id", "template_id", "vendor_bill_no", "amount", "scheduled_date", "user_id"],
    },
    cadenceNote: "Auto-fires when payment voucher state moves to 'scheduled'",
    auditFields: ["sent_at", "template_id", "vendor_id", "vendor_bill_no", "amount"],
    stats: { sentLast30d: 14, responseRate: 0 },
  },
  {
    id: "tmpl-vendor-payment-processed-em-v1",
    label: "Vendor payment processed · Email · Neutral",
    description: "Sent after UTR generation. Includes UTR + invoice ack",
    category: "payables",
    channel: "email",
    tone: "neutral",
    subject: "Payment processed · Bill {vendor_bill_no} · UTR {utr_number}",
    body:
      "Dear {vendor_contact},\n\nWe have processed payment of {amount} against your bill {vendor_bill_no} dated {bill_date}. UTR for your reference: {utr_number}. Please acknowledge receipt and process the invoice ack at your convenience.\n\nThanks for the partnership,\n{our_company} Accounts",
    variables: [
      "vendor_contact",
      "amount",
      "vendor_bill_no",
      "bill_date",
      "utr_number",
      "our_company",
    ],
    appliesWhen: { reminderCycle: [] },
    approval: {
      provider: "resend-email",
      providerId: "RSD_PAY_PRC_V1",
      status: "approved",
      submittedAt: "2026-04-02",
      approvedAt: "2026-04-03",
    },
    rpc: {
      function: "notify_vendor_payment_processed",
      triggers: ["payment_voucher_posted", "utr_generated"],
      parameters: [
        { name: "vendor_id", type: "string", required: true, source: "tally:party_master" },
        { name: "vendor_contact", type: "email", required: true, source: "tally:party_master" },
        { name: "amount", type: "currency", required: true, source: "tally:voucher_history" },
        { name: "vendor_bill_no", type: "string", required: true, source: "tally:voucher_history" },
        { name: "bill_date", type: "date", required: true, source: "tally:voucher_history" },
        { name: "utr_number", type: "string", required: true, source: "system" },
        { name: "our_company", type: "string", required: true, source: "config" },
      ],
      gateway: "resend-email",
      preconditions: [
        "payment_voucher.state = posted",
        "utr.exists = true",
        "vendor.has_email = true",
      ],
      auditTrail: ["sent_at", "vendor_id", "template_id", "vendor_bill_no", "amount", "utr_number", "delivered_status"],
    },
    auditFields: ["sent_at", "template_id", "vendor_id", "utr_number"],
    stats: { sentLast30d: 22, responseRate: 0 },
  },
  {
    id: "tmpl-msme-compliance-wa-v1",
    label: "MSME 45-day notice · WhatsApp · Neutral",
    description: "MSMED Act: confirms payment within statutory 45-day window",
    category: "payables",
    channel: "whatsapp",
    tone: "neutral",
    body:
      "Hi {vendor_contact}, per the MSMED Act, your bill {vendor_bill_no} ({amount}) dated {bill_date} will be cleared by {msme_deadline} — within the statutory 45-day window. Please confirm bank details are unchanged.",
    variables: [
      "vendor_contact",
      "vendor_bill_no",
      "amount",
      "bill_date",
      "msme_deadline",
    ],
    appliesWhen: { reminderCycle: [] },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_MSME_V1",
      status: "approved",
      submittedAt: "2026-04-10",
      approvedAt: "2026-04-14",
    },
    rpc: {
      function: "notify_msme_compliance",
      triggers: ["msme_vendor_bill_posted_d40", "msme_quarterly_review"],
      parameters: [
        { name: "vendor_id", type: "string", required: true, source: "tally:party_master" },
        { name: "vendor_contact", type: "string", required: true, source: "tally:party_master" },
        { name: "vendor_bill_no", type: "string", required: true, source: "tally:open_invoices" },
        { name: "amount", type: "currency", required: true, source: "tally:open_invoices" },
        { name: "bill_date", type: "date", required: true, source: "tally:open_invoices" },
        { name: "msme_deadline", type: "date", required: true, source: "computed" },
      ],
      gateway: "msg91-waba",
      preconditions: [
        "vendor.msme_registered = true",
        "days_since_bill_date >= 35",
        "days_since_bill_date <= 44",
      ],
      auditTrail: ["sent_at", "vendor_id", "template_id", "vendor_bill_no", "msme_deadline", "amount"],
    },
    cadenceNote: "Auto-fires 5d before the 45-day deadline for MSME-registered vendors",
    auditFields: ["sent_at", "template_id", "vendor_id", "msme_deadline"],
    stats: { sentLast30d: 5, responseRate: 0 },
  },
  {
    id: "tmpl-vendor-bank-verify-em-v1",
    label: "Vendor bank detail verify · Email · Neutral",
    description: "Asks vendor to confirm bank details before first large payment",
    category: "payables",
    channel: "email",
    tone: "neutral",
    subject: "Quick bank detail verification before payment of {amount}",
    body:
      "Dear {vendor_contact},\n\nBefore processing your bill {vendor_bill_no} ({amount}), our policy requires we verify bank details for the first transaction or any update.\n\nOn file: {bank_name} A/C ending {account_last4}, IFSC {ifsc_code}.\n\nPlease confirm by replying YES, or share updated details if anything has changed. Payment will be processed once confirmed.\n\nRegards,\n{our_company} Accounts",
    variables: [
      "vendor_contact",
      "amount",
      "vendor_bill_no",
      "bank_name",
      "account_last4",
      "ifsc_code",
      "our_company",
    ],
    appliesWhen: { reminderCycle: [] },
    approval: {
      provider: "resend-email",
      providerId: "RSD_VBV_V1",
      status: "approved",
      submittedAt: "2026-04-15",
      approvedAt: "2026-04-16",
    },
    rpc: {
      function: "request_vendor_bank_verification",
      triggers: ["first_payment_to_vendor", "vendor_bank_changed", "amount_gt_threshold"],
      parameters: [
        { name: "vendor_id", type: "string", required: true, source: "tally:party_master" },
        { name: "vendor_contact", type: "email", required: true, source: "tally:party_master" },
        { name: "amount", type: "currency", required: true, source: "tally:open_invoices" },
        { name: "vendor_bill_no", type: "string", required: true, source: "tally:open_invoices" },
        { name: "bank_name", type: "string", required: true, source: "tally:party_master" },
        { name: "account_last4", type: "string", required: true, source: "tally:party_master" },
        { name: "ifsc_code", type: "string", required: true, source: "tally:party_master" },
        { name: "our_company", type: "string", required: true, source: "config" },
      ],
      gateway: "resend-email",
      preconditions: [
        "vendor.has_email = true",
        "(is_first_payment OR amount > 50000 OR vendor.bank_changed_last_30d)",
      ],
      auditTrail: ["sent_at", "vendor_id", "template_id", "amount", "bank_last4", "delivered_status", "response_received"],
    },
    auditFields: ["sent_at", "template_id", "vendor_id"],
    stats: { sentLast30d: 3, responseRate: 100 },
  },

  /* ═══════════════════════════════════════════════════════════════
     REORDER / PO — supplier-facing. Drives the purchasing loop.
     ═══════════════════════════════════════════════════════════════ */
  {
    id: "tmpl-po-draft-em-v1",
    label: "PO draft to supplier · Email · Neutral",
    description: "Sends a draft purchase order with quantities + expected delivery",
    category: "reorder",
    channel: "email",
    tone: "neutral",
    subject: "Draft PO {po_number} · {sku_count} SKUs · expected delivery {delivery_eta}",
    body:
      "Dear {supplier_contact},\n\nWe'd like to place the following order:\n\n{line_items_block}\n\nTotal: {total_amount}\nExpected delivery: {delivery_eta}\nDelivery address: {delivery_address}\n\nPlease confirm pricing, lead time, and any quantity adjustments by reply. We'll convert to a formal PO once confirmed.\n\nRegards,\n{our_company} Purchasing",
    variables: [
      "supplier_contact",
      "po_number",
      "sku_count",
      "line_items_block",
      "total_amount",
      "delivery_eta",
      "delivery_address",
      "our_company",
    ],
    appliesWhen: { reminderCycle: [] },
    approval: {
      provider: "resend-email",
      providerId: "RSD_PO_DR_V1",
      status: "approved",
      submittedAt: "2026-04-20",
      approvedAt: "2026-04-21",
    },
    rpc: {
      function: "send_purchase_order_draft",
      triggers: ["reorder_threshold_crossed", "user_explicit_send", "scheduled_po_batch"],
      parameters: [
        { name: "supplier_id", type: "string", required: true, source: "tally:party_master" },
        { name: "supplier_contact", type: "email", required: true, source: "tally:party_master" },
        { name: "po_number", type: "string", required: true, source: "system" },
        { name: "sku_count", type: "integer", required: true, source: "computed" },
        { name: "line_items_block", type: "string", required: true, source: "computed", description: "Pre-formatted multi-line table of SKU + qty + rate" },
        { name: "total_amount", type: "currency", required: true, source: "computed" },
        { name: "delivery_eta", type: "date", required: true, source: "computed" },
        { name: "delivery_address", type: "string", required: true, source: "config" },
        { name: "our_company", type: "string", required: true, source: "config" },
      ],
      gateway: "resend-email",
      preconditions: [
        "supplier.has_email = true",
        "po.state = drafted",
        "all_skus_have_supplier_rate = true",
      ],
      auditTrail: ["sent_at", "supplier_id", "template_id", "po_number", "total_amount", "delivered_status"],
    },
    cadenceNote: "Triggered by Bhandari when SKU dips below reorder threshold",
    auditFields: ["sent_at", "template_id", "supplier_id", "po_number"],
    stats: { sentLast30d: 6, responseRate: 67 },
  },
  {
    id: "tmpl-supplier-rate-request-em-v1",
    label: "Supplier rate request · Email · Neutral",
    description: "Quarterly rate-card refresh request to active suppliers",
    category: "reorder",
    channel: "email",
    tone: "neutral",
    subject: "Quarterly rate refresh · {quarter} {fy}",
    body:
      "Dear {supplier_contact},\n\nWe'd like to refresh your rate card for {quarter} {fy}. Please share updated quotes for the following SKUs:\n\n{sku_list}\n\nIf rates haven't changed, a one-line confirmation works. If they have, please include the effective date.\n\nAppreciate the partnership,\n{our_company} Purchasing",
    variables: ["supplier_contact", "quarter", "fy", "sku_list", "our_company"],
    appliesWhen: { reminderCycle: [] },
    approval: {
      provider: "resend-email",
      providerId: "RSD_SUP_RR_V1",
      status: "approved",
      submittedAt: "2026-04-25",
      approvedAt: "2026-04-26",
    },
    rpc: {
      function: "request_supplier_rate_refresh",
      triggers: ["quarterly_review_due", "user_explicit_send"],
      parameters: [
        { name: "supplier_id", type: "string", required: true, source: "tally:party_master" },
        { name: "supplier_contact", type: "email", required: true, source: "tally:party_master" },
        { name: "quarter", type: "enum", required: true, source: "computed", enumValues: ["Q1", "Q2", "Q3", "Q4"] },
        { name: "fy", type: "string", required: true, source: "computed" },
        { name: "sku_list", type: "string", required: true, source: "tally:items_master" },
        { name: "our_company", type: "string", required: true, source: "config" },
      ],
      gateway: "resend-email",
      preconditions: [
        "supplier.has_email = true",
        "supplier.last_active_within_180d = true",
      ],
      rateLimits: { perParty: "1 per quarter" },
      auditTrail: ["sent_at", "supplier_id", "template_id", "quarter", "fy", "sku_count"],
    },
    auditFields: ["sent_at", "template_id", "supplier_id", "quarter"],
    stats: { sentLast30d: 0, responseRate: 0 },
  },
  {
    id: "tmpl-supplier-lead-time-wa-v1",
    label: "Lead-time enquiry · WhatsApp · Neutral",
    description: "Quick lead-time check before placing an urgent PO",
    category: "reorder",
    channel: "whatsapp",
    tone: "neutral",
    body:
      "Hi {supplier_contact}, what's your current lead time for {sku_name} ({quantity} units)? Need to dispatch within {our_deadline} — checking if you can meet it before we draft the PO.",
    variables: ["supplier_contact", "sku_name", "quantity", "our_deadline"],
    appliesWhen: { reminderCycle: [] },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_LT_V1",
      status: "approved",
      submittedAt: "2026-05-01",
      approvedAt: "2026-05-03",
    },
    rpc: {
      function: "ask_supplier_lead_time",
      triggers: ["urgent_reorder_flagged", "user_explicit_send"],
      parameters: [
        { name: "supplier_id", type: "string", required: true, source: "tally:party_master" },
        { name: "supplier_contact", type: "string", required: true, source: "tally:party_master" },
        { name: "sku_name", type: "string", required: true, source: "tally:items_master" },
        { name: "quantity", type: "integer", required: true, source: "computed" },
        { name: "our_deadline", type: "date", required: true, source: "computed" },
      ],
      gateway: "msg91-waba",
      preconditions: [
        "supplier.opted_in_whatsapp = true",
        "sku.is_active = true",
      ],
      auditTrail: ["sent_at", "supplier_id", "template_id", "sku_id", "quantity"],
    },
    auditFields: ["sent_at", "template_id", "supplier_id", "sku_id"],
    stats: { sentLast30d: 4, responseRate: 100 },
  },

  /* ═══════════════════════════════════════════════════════════════
     INVENTORY — outbound to wholesale buyers + internal stock ops.
     ═══════════════════════════════════════════════════════════════ */
  {
    id: "tmpl-deadstock-offer-em-v1",
    label: "Deadstock liquidation offer · Email · Friendly",
    description: "Offers excess inventory to wholesale buyers at a discount",
    category: "inventory",
    channel: "email",
    tone: "friendly",
    subject: "{discount_pct}% off — special clearance offer · {sku_name}",
    body:
      "Hi {buyer_contact},\n\nWe have {quantity} units of {sku_name} available at a special clearance rate of {discount_pct}% off list ({rate_per_unit}/unit). Lot has {months_to_expiry} months of shelf life remaining.\n\nIf you'd like to lift the lot, reply with confirmed quantity and we'll have the lot ready for dispatch within 2 business days.\n\nThanks,\n{our_company} Sales",
    variables: [
      "buyer_contact",
      "quantity",
      "sku_name",
      "discount_pct",
      "rate_per_unit",
      "months_to_expiry",
      "our_company",
    ],
    appliesWhen: { reminderCycle: [] },
    approval: {
      provider: "resend-email",
      providerId: "RSD_DS_OFR_V1",
      status: "approved",
      submittedAt: "2026-04-28",
      approvedAt: "2026-04-29",
    },
    rpc: {
      function: "offer_deadstock_to_buyer",
      triggers: ["deadstock_threshold_crossed", "user_explicit_send"],
      parameters: [
        { name: "buyer_id", type: "string", required: true, source: "tally:party_master" },
        { name: "buyer_contact", type: "email", required: true, source: "tally:party_master" },
        { name: "sku_id", type: "string", required: true, source: "tally:items_master" },
        { name: "sku_name", type: "string", required: true, source: "tally:items_master" },
        { name: "quantity", type: "integer", required: true, source: "tally:items_master" },
        { name: "discount_pct", type: "integer", required: true, source: "user_input" },
        { name: "rate_per_unit", type: "currency", required: true, source: "computed" },
        { name: "months_to_expiry", type: "integer", required: true, source: "tally:items_master" },
        { name: "our_company", type: "string", required: true, source: "config" },
      ],
      gateway: "resend-email",
      preconditions: [
        "buyer.is_wholesale = true OR buyer.has_lifted_clearance_before = true",
        "sku.is_deadstock = true",
        "months_to_expiry >= 2",
      ],
      auditTrail: ["sent_at", "buyer_id", "template_id", "sku_id", "quantity", "discount_pct", "rate_per_unit"],
    },
    auditFields: ["sent_at", "template_id", "buyer_id", "sku_id"],
    stats: { sentLast30d: 2, responseRate: 50 },
  },
  {
    id: "tmpl-stockout-alert-wa-v1",
    label: "Stock-out alert · WhatsApp · Firm (internal)",
    description: "Internal alert to ops team when SKU hits zero",
    category: "inventory",
    channel: "whatsapp",
    tone: "firm",
    body:
      "🚨 {sku_name} has hit zero stock at {godown}. Last sale was {hours_since_last_sale}h ago. Expected demand next 7d: {demand_forecast} units. Supplier lead time: {lead_time_days}d. Urgent reorder needed.",
    variables: [
      "sku_name",
      "godown",
      "hours_since_last_sale",
      "demand_forecast",
      "lead_time_days",
    ],
    appliesWhen: { reminderCycle: [] },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_SOA_V1",
      status: "approved",
      submittedAt: "2026-05-05",
      approvedAt: "2026-05-08",
    },
    rpc: {
      function: "alert_internal_stockout",
      triggers: ["sku_stock_hit_zero", "negative_stock_detected"],
      parameters: [
        { name: "team_member_id", type: "string", required: true, source: "config" },
        { name: "sku_id", type: "string", required: true, source: "tally:items_master" },
        { name: "sku_name", type: "string", required: true, source: "tally:items_master" },
        { name: "godown", type: "string", required: true, source: "tally:items_master" },
        { name: "hours_since_last_sale", type: "integer", required: true, source: "computed" },
        { name: "demand_forecast", type: "integer", required: true, source: "computed" },
        { name: "lead_time_days", type: "integer", required: true, source: "tally:voucher_history" },
      ],
      gateway: "msg91-waba",
      preconditions: [
        "team_member.is_ops_role = true",
        "team_member.opted_in_internal_alerts = true",
        "sku.is_active = true",
      ],
      rateLimits: { perParty: "1 per SKU per day" },
      auditTrail: ["sent_at", "team_member_id", "template_id", "sku_id", "godown"],
    },
    cadenceNote: "Internal — fires once when stock hits zero, suppresses dup for 24h",
    auditFields: ["sent_at", "template_id", "sku_id", "godown", "team_member_id"],
    stats: { sentLast30d: 3, responseRate: 0 },
  },

  /* ═══════════════════════════════════════════════════════════════
     INTERNAL — team notifications. Founder briefings, MIS ready,
     approval queues, partner digests.
     ═══════════════════════════════════════════════════════════════ */
  {
    id: "tmpl-daily-brief-wa-v1",
    label: "Daily founder briefing · WhatsApp · Friendly",
    description: "Morning brief — cash, top 3 actions, what needs approval",
    category: "internal",
    channel: "whatsapp",
    tone: "friendly",
    body:
      "Good morning, {founder_first_name}! Cash position: {cash_balance} (Δ {cash_delta_7d} vs 7d ago). Runway: {runway_days}d.\n\nTop 3 today:\n1. {action_1}\n2. {action_2}\n3. {action_3}\n\nWaiting on your yes/no: {pending_count} items. Open Riko to review.",
    variables: [
      "founder_first_name",
      "cash_balance",
      "cash_delta_7d",
      "runway_days",
      "action_1",
      "action_2",
      "action_3",
      "pending_count",
    ],
    appliesWhen: { reminderCycle: [] },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_BR_V1",
      status: "approved",
      submittedAt: "2026-03-28",
      approvedAt: "2026-04-01",
    },
    rpc: {
      function: "send_daily_founder_briefing",
      triggers: ["cron_daily_0600_ist"],
      parameters: [
        { name: "founder_id", type: "string", required: true, source: "config" },
        { name: "founder_first_name", type: "string", required: true, source: "config" },
        { name: "cash_balance", type: "currency", required: true, source: "tally:bank_ledger" },
        { name: "cash_delta_7d", type: "currency", required: true, source: "computed" },
        { name: "runway_days", type: "integer", required: true, source: "computed" },
        { name: "action_1", type: "string", required: true, source: "computed" },
        { name: "action_2", type: "string", required: true, source: "computed" },
        { name: "action_3", type: "string", required: true, source: "computed" },
        { name: "pending_count", type: "integer", required: true, source: "computed" },
      ],
      gateway: "msg91-waba",
      preconditions: [
        "founder.opted_in_whatsapp = true",
        "current_time = 06:00 IST",
        "founder.has_logged_in_within_30d = true",
      ],
      rateLimits: { perParty: "1 per day" },
      auditTrail: ["sent_at", "founder_id", "template_id", "cash_balance", "runway_days"],
    },
    cadenceNote: "Auto-fires 6:00 AM IST daily",
    auditFields: ["sent_at", "template_id", "founder_id"],
    stats: { sentLast30d: 29, responseRate: 0 },
  },
  {
    id: "tmpl-mis-ready-em-v1",
    label: "MIS ready · Email · Neutral",
    description: "Notifies team when a fresh MIS workbook is ready for review",
    category: "internal",
    channel: "email",
    tone: "neutral",
    subject: "MIS ready · {period} · {company_name}",
    body:
      "Hi team,\n\nFresh MIS workbook for {period} is ready in Riko.\n\nKey numbers:\n- Net Revenue: {revenue}\n- GM: {gross_margin}\n- EBITDA: {ebitda}\n- Cash position: {cash_balance}\n\nAssumptions stated upfront — please review the ASSUMPTIONS tab before circulating externally.\n\nDirect link: {riko_job_url}\n\n— Riko",
    variables: [
      "period",
      "company_name",
      "revenue",
      "gross_margin",
      "ebitda",
      "cash_balance",
      "riko_job_url",
    ],
    appliesWhen: { reminderCycle: [] },
    approval: {
      provider: "resend-email",
      providerId: "RSD_MIS_RDY_V1",
      status: "approved",
      submittedAt: "2026-04-10",
      approvedAt: "2026-04-11",
    },
    rpc: {
      function: "notify_mis_ready",
      triggers: ["mis_job_completed"],
      parameters: [
        { name: "team_emails", type: "email", required: true, source: "config" },
        { name: "period", type: "string", required: true, source: "system" },
        { name: "company_name", type: "string", required: true, source: "config" },
        { name: "revenue", type: "currency", required: true, source: "computed" },
        { name: "gross_margin", type: "string", required: true, source: "computed" },
        { name: "ebitda", type: "currency", required: true, source: "computed" },
        { name: "cash_balance", type: "currency", required: true, source: "tally:bank_ledger" },
        { name: "riko_job_url", type: "url", required: true, source: "system" },
      ],
      gateway: "resend-email",
      preconditions: [
        "mis_job.status = ready_for_review",
        "team.has_at_least_one_recipient = true",
      ],
      auditTrail: ["sent_at", "template_id", "period", "recipient_count", "job_id"],
    },
    auditFields: ["sent_at", "template_id", "period"],
    stats: { sentLast30d: 4, responseRate: 0 },
  },
  {
    id: "tmpl-approval-needed-wa-v1",
    label: "Approval needed · WhatsApp · Firm (internal)",
    description: "Pings approver when a voucher/payment crosses their threshold",
    category: "internal",
    channel: "whatsapp",
    tone: "firm",
    body:
      "{approver_first_name}, {voucher_type} of {amount} for {party_name} needs your approval. Crossed your {threshold_amount} threshold. Review in Riko: {riko_approval_url}",
    variables: [
      "approver_first_name",
      "voucher_type",
      "amount",
      "party_name",
      "threshold_amount",
      "riko_approval_url",
    ],
    appliesWhen: { reminderCycle: [] },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_AN_V1",
      status: "approved",
      submittedAt: "2026-04-12",
      approvedAt: "2026-04-15",
    },
    rpc: {
      function: "notify_approver_pending",
      triggers: ["voucher_drafted_exceeds_threshold", "approval_queue_aged_4h"],
      parameters: [
        { name: "approver_id", type: "string", required: true, source: "config" },
        { name: "approver_first_name", type: "string", required: true, source: "config" },
        { name: "voucher_id", type: "string", required: true, source: "system" },
        { name: "voucher_type", type: "enum", required: true, source: "system", enumValues: ["Payment", "Receipt", "Journal", "Sales", "Purchase"] },
        { name: "amount", type: "currency", required: true, source: "system" },
        { name: "party_name", type: "string", required: true, source: "tally:party_master" },
        { name: "threshold_amount", type: "currency", required: true, source: "config" },
        { name: "riko_approval_url", type: "url", required: true, source: "system" },
      ],
      gateway: "msg91-waba",
      preconditions: [
        "approver.opted_in_internal_alerts = true",
        "voucher.amount > approver.threshold",
        "no ping for this voucher in last 4h",
      ],
      rateLimits: { perParty: "1 per voucher per 4h" },
      auditTrail: ["sent_at", "approver_id", "template_id", "voucher_id", "amount"],
    },
    cadenceNote: "Internal — pings approver when voucher state moves to 'pending'",
    auditFields: ["sent_at", "template_id", "approver_id", "voucher_id"],
    stats: { sentLast30d: 11, responseRate: 0 },
  },

  /* ═══════════════════════════════════════════════════════════════
     CUSTOMER SERVICE — outbound to new + existing customers.
     ═══════════════════════════════════════════════════════════════ */
  {
    id: "tmpl-welcome-onboarding-em-v1",
    label: "Welcome onboarding · Email · Friendly",
    description: "First touch after a new customer's first order",
    category: "customer-service",
    channel: "email",
    tone: "friendly",
    subject: "Welcome to {our_company} · order {order_no} confirmed",
    body:
      "Hi {customer_first_name},\n\nThank you for choosing {our_company}! Your order {order_no} for {amount} is confirmed.\n\nWhat happens next:\n- Order will be dispatched within {dispatch_eta_days} business days\n- Tracking link will be shared on dispatch\n- Invoice attached for your records\n\nIf you have any questions, just reply to this email or WhatsApp us at {our_phone}.\n\nLooking forward to serving you well!\n\n{our_company} Team",
    variables: [
      "customer_first_name",
      "our_company",
      "order_no",
      "amount",
      "dispatch_eta_days",
      "our_phone",
    ],
    appliesWhen: { reminderCycle: [] },
    approval: {
      provider: "resend-email",
      providerId: "RSD_WEL_V1",
      status: "approved",
      submittedAt: "2026-03-15",
      approvedAt: "2026-03-16",
    },
    rpc: {
      function: "send_welcome_onboarding",
      triggers: ["first_sale_voucher_posted"],
      parameters: [
        { name: "customer_id", type: "string", required: true, source: "tally:party_master" },
        { name: "customer_first_name", type: "string", required: true, source: "tally:party_master" },
        { name: "customer_email", type: "email", required: true, source: "tally:party_master" },
        { name: "our_company", type: "string", required: true, source: "config" },
        { name: "order_no", type: "string", required: true, source: "tally:voucher_history" },
        { name: "amount", type: "currency", required: true, source: "tally:voucher_history" },
        { name: "dispatch_eta_days", type: "integer", required: true, source: "config" },
        { name: "our_phone", type: "phone", required: true, source: "config" },
      ],
      gateway: "resend-email",
      preconditions: [
        "customer.is_new = true",
        "customer.has_email = true",
        "sales_voucher.is_first_for_customer = true",
      ],
      auditTrail: ["sent_at", "customer_id", "template_id", "order_no", "amount"],
    },
    auditFields: ["sent_at", "template_id", "customer_id", "order_no"],
    stats: { sentLast30d: 18, responseRate: 0 },
  },
  {
    id: "tmpl-refund-processed-wa-v1",
    label: "Refund processed · WhatsApp · Neutral",
    description: "Confirms refund has been sent to customer's account",
    category: "customer-service",
    channel: "whatsapp",
    tone: "neutral",
    body:
      "Hi {customer_first_name}, your refund of {refund_amount} for order {order_no} has been processed on {processed_date}. UTR: {utr_number}. Funds typically reflect in 2-5 business days. Reply if you have any questions.",
    variables: [
      "customer_first_name",
      "refund_amount",
      "order_no",
      "processed_date",
      "utr_number",
    ],
    appliesWhen: { reminderCycle: [] },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_RFND_V1",
      status: "approved",
      submittedAt: "2026-04-18",
      approvedAt: "2026-04-22",
    },
    rpc: {
      function: "notify_refund_processed",
      triggers: ["refund_voucher_posted", "utr_generated_for_refund"],
      parameters: [
        { name: "customer_id", type: "string", required: true, source: "tally:party_master" },
        { name: "customer_first_name", type: "string", required: true, source: "tally:party_master" },
        { name: "refund_amount", type: "currency", required: true, source: "tally:voucher_history" },
        { name: "order_no", type: "string", required: true, source: "tally:voucher_history" },
        { name: "processed_date", type: "date", required: true, source: "system" },
        { name: "utr_number", type: "string", required: true, source: "system" },
      ],
      gateway: "msg91-waba",
      preconditions: [
        "customer.opted_in_whatsapp = true",
        "refund_voucher.state = posted",
        "utr.exists = true",
      ],
      auditTrail: ["sent_at", "customer_id", "template_id", "refund_amount", "utr_number"],
    },
    auditFields: ["sent_at", "template_id", "customer_id", "utr_number"],
    stats: { sentLast30d: 7, responseRate: 0 },
  },

  /* ═══════════════════════════════════════════════════════════════
     COMPLIANCE — statutory deadline + filing reminders.
     ═══════════════════════════════════════════════════════════════ */
  {
    id: "tmpl-gst-deadline-internal-wa-v1",
    label: "GST filing deadline · WhatsApp · Firm (internal)",
    description: "Internal alert: GSTR-1 / 3B / 9 filing window closing",
    category: "compliance",
    channel: "whatsapp",
    tone: "firm",
    body:
      "⏰ {filing_type} filing for {period} is due {days_remaining} days from today ({deadline_date}). Status: {filing_status}. Open Riko to {next_action_text}.",
    variables: [
      "filing_type",
      "period",
      "days_remaining",
      "deadline_date",
      "filing_status",
      "next_action_text",
    ],
    appliesWhen: { reminderCycle: [] },
    approval: {
      provider: "msg91-waba",
      providerId: "WABA_BS_GST_V1",
      status: "approved",
      submittedAt: "2026-03-22",
      approvedAt: "2026-03-26",
    },
    rpc: {
      function: "alert_gst_filing_deadline",
      triggers: ["gst_deadline_t_minus_7d", "gst_deadline_t_minus_2d", "gst_deadline_t_minus_0d"],
      parameters: [
        { name: "team_member_id", type: "string", required: true, source: "config" },
        { name: "filing_type", type: "enum", required: true, source: "system", enumValues: ["GSTR-1", "GSTR-3B", "GSTR-9", "GSTR-2B-Recon"] },
        { name: "period", type: "string", required: true, source: "system" },
        { name: "days_remaining", type: "integer", required: true, source: "computed" },
        { name: "deadline_date", type: "date", required: true, source: "system" },
        { name: "filing_status", type: "enum", required: true, source: "system", enumValues: ["not_started", "in_progress", "ready_to_file", "filed"] },
        { name: "next_action_text", type: "string", required: true, source: "computed" },
      ],
      gateway: "msg91-waba",
      preconditions: [
        "team_member.is_accounts_or_compliance = true",
        "filing.status != filed",
        "no alert sent for this deadline in last 24h",
      ],
      rateLimits: { perParty: "3 per filing deadline (T-7, T-2, T-0)" },
      auditTrail: ["sent_at", "team_member_id", "template_id", "filing_type", "period", "days_remaining"],
    },
    cadenceNote: "Fires at T-7d, T-2d, and T-0d for each upcoming filing",
    auditFields: ["sent_at", "template_id", "filing_type", "period"],
    stats: { sentLast30d: 9, responseRate: 0 },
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

export const CHANNEL_ICONS: Record<TemplateChannel, LucideIcon> = {
  whatsapp: MessageCircle,
  email: Mail,
  sms: Smartphone,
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

export const CATEGORY_LABELS: Record<MessageCategory, string> = {
  receivables: "Receivables",
  payables: "Payables",
  reorder: "Reorder / PO",
  inventory: "Inventory",
  internal: "Internal",
  "customer-service": "Customer service",
  compliance: "Compliance",
  marketplace: "Marketplace",
};

export const CATEGORY_COLORS: Record<MessageCategory, string> = {
  receivables: "var(--green)",
  payables: "var(--blue)",
  reorder: "var(--purple)",
  inventory: "var(--orange)",
  internal: "var(--text-3)",
  "customer-service": "var(--green)",
  compliance: "var(--red)",
  marketplace: "var(--yellow)",
};

export const CATEGORY_ICONS: Record<MessageCategory, LucideIcon> = {
  receivables: ArrowDownToLine,
  payables: ArrowUpFromLine,
  reorder: Package,
  inventory: Factory,
  internal: Bell,
  "customer-service": Headset,
  compliance: Scale,
  marketplace: ShoppingCart,
};

export function templatesByCategory(
  cat: MessageCategory,
): ReminderTemplate[] {
  return TEMPLATES.filter((t) => t.category === cat);
}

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
