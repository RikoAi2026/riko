# Riko Communication Templates — HTML Build Spec

**Status:** v1 spec. Source of truth for the parallel session that will build the actual HTML email templates, WhatsApp template submissions, and SMS DLT entries.
**Owner:** Bhaskara
**Reviewers:** Harsh (product), Susse (tech)
**Last updated:** 2026-05-26

---

## 1. Why this document exists

Riko cannot draft free-text customer-facing messages and send them through any service provider in India. Every channel is template-bound:

- **WhatsApp** via Meta (WABA) — every business template must be pre-approved by Meta. Free-text reply is allowed only inside a 24-hour conversation window started by the customer.
- **SMS** in India — every transactional / promotional template must be registered with TRAI under the DLT (Distributed Ledger Technology) regime, with a Header / Entity / Template ID issued by your operator.
- **Email** at volume — Resend, SendGrid, MSG91, and equivalents want pre-approved templates to maintain sender-domain reputation and pass DKIM/SPF/DMARC checks. Free-text outbound at scale flags as spam fast.

**Therefore, Riko's agent value is not in drafting — it's in *picking and parameterising*.** Given a party in a state, the agent calls a typed RPC function:

```ts
send_reminder_firm_structured({
  party_id: "PRTY-002",
  contact_name: "Mehul",
  invoice_no: "INV-2026-03-0182",
  amount: "₹8,84,000",
  days_overdue: 47,
  commit_by_date: "31 May 2026",
});
```

The gateway:
1. Looks up the pre-approved template by its provider ID
2. Renders the body with the supplied parameters
3. Dispatches via the provider
4. Writes an audit row (party, template, params, send time, delivery status)

**This document is the catalog of every template Riko needs to support, with the parameter schema, triggers, preconditions, and rendered output for each.** It is the source of truth for:

- The HTML author who builds the actual `.html` files for email templates
- The compliance / ops person who submits WABA templates for Meta approval
- The SMS lead who registers DLT entries with the operator
- Future Riko engineers who add new RPC bindings

---

## 2. The architecture in one paragraph

Every outbound message goes through this path:

```
Trigger event   →   Agent picks template   →   Variables filled from Tally + config
       │                       │                              │
       ▼                       ▼                              ▼
"invoice_due       "tmpl-first-touch-      contact_name: "Mehul",
 _passed_3d"        wa-v2"                 amount: "₹8.84L",
                                           invoice_no: "INV-...",
                                                          │
                                                          ▼
                                                  RPC function call
                                                          │
                                                          ▼
                                                  Provider gateway
                                                  (MSG91 / Resend / etc.)
                                                          │
                                                          ▼
                                                  Audit row written
```

No step in this chain involves Riko writing prose. Riko's job is reasoning ("this party crossed 91 days, is a top-tier customer, broke a promise to pay 5 days ago — pick the right template"). The send itself is a function call.

---

## 3. How to read each template entry

Each template in this document has the following structure:

```
### {id}

**Label:** Human-readable name
**Category:** Receivables / Payables / Reorder / Inventory / Internal / Customer service / Compliance / Marketplace
**Channel:** WhatsApp / Email / SMS
**Tone:** Friendly / Neutral / Firm / Final
**Provider:** MSG91 (WABA) / MSG91 (SMS) / Resend (Email)
**Approval status:** Approved / Submitted / Draft (with provider template ID once approved)

**Subject** (email only): `...with {variables}...`

**Body:**
> Full body text with {variable_name} placeholders.

**Parameters:**
| Name | Type | Required | Source | Description |
|---|---|---|---|---|
| ... | ... | ... | ... | ... |

**Triggers:** `event_name_one`, `event_name_two`
**Preconditions:** Bulleted list of safety checks the agent runs before calling.
**Rate limits:** "1 per party per 7 days", "200 per gateway per day"
**Audit fields:** What gets written to the audit log on every send.

**RPC signature:**
```ts
function_name(params: { ... }): SendResult
```

**Sample rendered output:** The actual message a real customer / vendor / team member would receive after parameters are filled in.

**Notes for HTML author:** Channel-specific design constraints (e.g. WABA character limits, dark mode considerations, mobile preview requirements).
```

---

## 4. Provider constraints

### 4.1 WhatsApp via Meta (WABA)

- **Approval:** Every template submitted via MSG91 WABA portal → Meta review (24-72 hours typical). Reject reasons: promotional language inside transactional category, unclear variable placement, prohibited industry use (gambling, alcohol, etc.).
- **Categories:** Templates fall into MARKETING / UTILITY / AUTHENTICATION. Riko's templates are almost all UTILITY (transactional). MARKETING templates have stricter rules and require opt-in.
- **Format:** Plain text + minimal markdown (bold via `*asterisks*`). No HTML. No inline images. Header media (image / video / document) is optional and submitted separately.
- **Character limits:** Body up to 1024 characters. Variables: max 10 per template.
- **Variable rules:** Variables use `{{1}}`, `{{2}}` numeric placeholders in WABA submission. Riko maps our internal `{contact_name}` / `{amount}` to these on send.
- **Forbidden content:** No URLs in the body except those allow-listed by Meta. No phone numbers in variables (use them in static body only).
- **Buttons:** Quick-reply (max 3) or call-to-action (max 2) can be attached to template at submission. Once approved, the structure is locked.
- **Opt-out:** Recipients can stop messages by replying STOP. Riko's gateway must respect this and stop sending to opted-out numbers.

### 4.2 SMS (TRAI DLT)

- **Registration:** Every sender registers a Header (6 characters, e.g. BNDRSP for Bandra Soap) + Entity ID + per-template Template ID with the DLT platform of their chosen operator (Jio, Airtel, Vi, BSNL).
- **Approval window:** 1-2 weeks typical for DLT submission → operator approval → header / template activation.
- **Categories:** TRANSACTIONAL / PROMOTIONAL / SERVICE-IMPLICIT / SERVICE-EXPLICIT. Riko's templates are TRANSACTIONAL (sent in response to a customer event, no opt-in required) or SERVICE-IMPLICIT (related to a service the customer signed up for).
- **Character limits:** SMS message up to 160 characters per part (160 chars = 1 SMS unit; longer messages segment). DLT-registered templates can be up to 1000 characters but get billed as multiple parts.
- **Variable rules:** Variables submitted as `{#var#}` or `{var_name}` depending on operator. Each variable's pattern must be specified (alphanumeric, numeric, etc.). Variable content cannot match the registered pattern's negation (e.g., promotional content in a transactional template).
- **Sender ID:** SMS will display the 6-char header (e.g. BNDRSP-S where -S suffix denotes promotional, -T for transactional).
- **Operator portal:** MSG91 / TextLocal / Gupshup. Riko routes via MSG91 SMS gateway.

### 4.3 Email (Resend / SendGrid / MSG91)

- **Setup:** Sender domain (e.g. `accounts@bandrasoap.com`) needs SPF + DKIM + DMARC records configured. BIMI is optional but improves logo display in some inbox UIs.
- **Templates:** Not formally required to be pre-approved by providers, BUT volume-tier ramps (>10k/month) require demonstrating low bounce rates + low spam complaint rates. Custom HTML templates with pre-defined structure protect against spam-trigger word collisions.
- **Format:** HTML body with plain-text fallback. Inline CSS only (most email clients strip `<style>` blocks). Limited CSS subset — flexbox + grid have inconsistent support.
- **Dark mode:** Major clients (Apple Mail iOS/macOS, Outlook iOS/Android) support dark mode. Use `@media (prefers-color-scheme: dark)` for explicit overrides; otherwise design for both light + dark.
- **Mobile:** 70%+ of B2C email opens are mobile. Single-column, large tap targets (min 44×44px), no horizontal scroll.
- **Spam triggers:** Avoid ALL CAPS subject lines, excessive punctuation (`!!!`), spam keywords ("free", "winner", "guaranteed", "limited time" in payment-related contexts), shortened URLs (bit.ly), large image-to-text ratios.

### 4.4 Common constraints across channels

- **Audit trail:** Every send must write {`sent_at`, `template_id`, `party_id`, `rendered_body`, `parameters_used`, `delivery_status`, `gateway_response_id`, `user_id_if_explicit`}. Required for GST / RBI scrutiny defence.
- **Rate limiting:** Implement at gateway level. Per-party limits prevent spam. Per-day limits prevent runaway costs.
- **Opt-out:** Every channel honours opt-out signals. Email: List-Unsubscribe header. SMS: STOP keyword. WhatsApp: STOP keyword.
- **Localisation:** Support English + Hindi + Hinglish. Each language variant is a separate approved template; the agent picks based on party's language preference.

---

## 5. Variable naming conventions

To make the catalog scannable and reduce HTML author confusion, all templates use the same variable names where applicable. This means the HTML author needs to support ~40 unique variable names across all categories, not 200+ unique-per-template ones.

### Party / contact variables
| Name | Type | Notes |
|---|---|---|
| `contact_name` | string | Full name or salutation-appropriate first name |
| `vendor_contact` | string | For payables templates |
| `supplier_contact` | string | For purchasing templates |
| `customer_first_name` | string | Casual first-name address |
| `buyer_contact` | string | For wholesale buyers |
| `our_company` | string | Sending company name (Bandra Soap, etc.) |
| `our_phone` | phone | Sending company's support number |
| `founder_first_name` | string | For internal templates |
| `approver_first_name` | string | For approval-flow templates |
| `team_emails` | email | Recipient list for internal notifications |
| `team_member_id` | string | For per-team-member alerts |
| `prior_am_name` | string | When AM has changed |
| `new_am_name` | string | When AM has changed |

### Invoice / transaction variables
| Name | Type | Notes |
|---|---|---|
| `invoice_no` | string | "INV-2026-03-0182" |
| `vendor_bill_no` | string | "BILL-2026-0034" |
| `order_no` | string | "ORD-2026-05-1024" |
| `po_number` | string | "PO-2026-0078" |
| `amount` | currency | Indian format "₹12,40,000" or "₹8.84L" |
| `payment_amount` | currency | Same format |
| `refund_amount` | currency | Same format |
| `invoice_date` | date | "12 Mar 2026" |
| `bill_date` | date | Same format |
| `due_date` | date | Same format |
| `days_overdue` | integer | Raw integer "47" |
| `commit_by_date` | date | "31 May 2026" |
| `final_date` | date | Last-attempt deadline |
| `received_date` | date | When payment received |
| `processed_date` | date | When refund/payment processed |
| `scheduled_date` | date | When payment scheduled |
| `msme_deadline` | date | MSMED 45-day deadline |
| `utr_number` | string | "AXIS24052612345678" |

### Inventory / SKU variables
| Name | Type | Notes |
|---|---|---|
| `sku_name` | string | "Sandalwood Oil Soap 100g" |
| `sku_id` | string | "SKU-001" |
| `quantity` | integer | "240" |
| `godown` | string | "Mumbai Central Godown" |
| `lead_time_days` | integer | "14" |
| `demand_forecast` | integer | Units expected next 7d |
| `months_to_expiry` | integer | "6" |
| `discount_pct` | integer | "40" |
| `rate_per_unit` | currency | Per-unit price |
| `delivery_eta` | date | Expected delivery |
| `delivery_address` | string | Multi-line address |
| `line_items_block` | string | Pre-formatted SKU+qty+rate table |
| `sku_list` | string | Comma-separated SKU names |
| `sku_count` | integer | Number of SKUs in batch |

### Bank / payment variables
| Name | Type | Notes |
|---|---|---|
| `bank_name` | string | "HDFC Bank" |
| `account_last4` | string | "4521" |
| `ifsc_code` | string | "HDFC0001234" |

### Context variables
| Name | Type | Notes |
|---|---|---|
| `festival` | string | "Diwali" / "Holi" / "Eid" |
| `promise_date` | date | When committed promise was made |
| `committed_due` | date | What date was committed to |
| `discount_date` | date | When discount was granted |
| `quarter` | enum | "Q1" / "Q2" / "Q3" / "Q4" |
| `fy` | string | "FY 2026-27" |
| `period` | string | "May 2026" |
| `period_start` | date | "01 Apr 2026" |
| `period_end` | date | "30 Jun 2026" |
| `invoice_count` | integer | Number of invoices in period |
| `balance_amount` | currency | Outstanding balance |

### System / agent variables
| Name | Type | Notes |
|---|---|---|
| `riko_job_url` | url | Deep link to relevant Riko job |
| `riko_approval_url` | url | Deep link to approval queue |
| `cash_balance` | currency | Current cash position |
| `cash_delta_7d` | currency | Week-over-week change |
| `runway_days` | integer | Days of runway remaining |
| `action_1`, `action_2`, `action_3` | string | Top-3 action items |
| `pending_count` | integer | Items waiting on user |
| `revenue` | currency | Period revenue |
| `gross_margin` | string | "73.5%" |
| `ebitda` | currency | Period EBITDA |
| `filing_type` | enum | "GSTR-1" / "GSTR-3B" / "GSTR-9" / "GSTR-2B-Recon" |
| `deadline_date` | date | Filing deadline |
| `days_remaining` | integer | Days until deadline |
| `filing_status` | enum | "not_started" / "in_progress" / "ready_to_file" / "filed" |
| `next_action_text` | string | One-line action |
| `voucher_type` | enum | "Payment" / "Receipt" / "Journal" / "Sales" / "Purchase" |
| `threshold_amount` | currency | Approver's authorisation limit |

---

## 6. The templates

The catalog is organised by category. Each category begins with a 1-paragraph overview and a list of all templates in that category. Then each template gets its own section.

---

### Category 1 · Receivables

**What it covers:** Outbound to customers about money they owe us. The deepest category — most variants because the relationship + aging + cycle + tone matrix is genuinely 4-dimensional.

**Templates (15):**

1. `tmpl-first-touch-wa-v2` — First-touch · WhatsApp · Friendly
2. `tmpl-first-touch-em-v1` — First-touch · Email · Friendly
3. `tmpl-first-touch-sm-v1` — First-touch · SMS · Friendly
4. `tmpl-polite-nudge-wa-v3` — Polite nudge · WhatsApp · Friendly
5. `tmpl-polite-nudge-em-v1` — Polite nudge · Email · Friendly
6. `tmpl-firm-structured-wa-v2` — Firm structured · WhatsApp · Firm
7. `tmpl-firm-structured-em-v2` — Firm structured · Email · Firm
8. `tmpl-firm-structured-sm-v1` — Firm structured · SMS · Firm
9. `tmpl-final-escalation-wa-v1` — Final escalation · WhatsApp · Final
10. `tmpl-final-escalation-em-v1` — Final escalation · Email · Final
11. `tmpl-festive-wa-v1` — Festive timing · WhatsApp · Friendly
12. `tmpl-festive-em-v1` — Festive timing · Email · Friendly
13. `tmpl-promise-broken-wa-v1` — Promise broken · WhatsApp · Firm
14. `tmpl-promise-broken-em-v1` — Promise broken · Email · Firm
15. `tmpl-am-changed-wa-v1` — AM changed · WhatsApp · Friendly
16. `tmpl-post-discount-em-v1` — Post-discount · Email · Neutral
17. `tmpl-top-tier-wa-v1` — Top-tier · WhatsApp · Friendly
18. `tmpl-top-tier-em-v1` — Top-tier · Email · Friendly
19. `tmpl-long-silent-wa-v1` — Long-silent · WhatsApp · Neutral
20. `tmpl-payment-receipt-wa-v1` — Payment receipt · WhatsApp · Neutral
21. `tmpl-payment-receipt-em-v1` — Payment receipt · Email · Neutral
22. `tmpl-promise-ack-wa-v1` — Promise-to-pay ack · WhatsApp · Neutral
23. `tmpl-festive-sm-v1` — Festive timing · SMS · Friendly
24. `tmpl-distress-wa-v1` — Distress party · WhatsApp · Neutral
25. `tmpl-hinglish-first-touch-wa-v1` — First-touch · WhatsApp · Hinglish · Friendly (draft)
26. `tmpl-distributor-net60-em-v1` — Distributor Net-60 nudge · Email · Neutral (draft)
27. `tmpl-quarterly-statement-em-v1` — Quarterly statement · Email · Neutral (draft)

---

#### `tmpl-first-touch-wa-v2`

**Label:** First-touch · WhatsApp · Friendly
**Category:** Receivables
**Channel:** WhatsApp
**Tone:** Friendly
**Provider:** MSG91 · WABA · Approved as `WABA_BS_RMD_FT_V2` (approved 2026-03-14)

**Body:**
> Hi {contact_name}, hope you're well! Just a gentle reminder that invoice {invoice_no} for {amount} from {our_company} is due. Could you share an expected payment date when you get a moment? Thank you!

**Parameters:**
| Name | Type | Required | Source | Description |
|---|---|---|---|---|
| party_id | string | yes | tally:party_master | Tally party master ID |
| contact_name | string | yes | tally:party_master | Salutation-appropriate name |
| invoice_no | string | yes | tally:open_invoices | The single oldest unpaid invoice |
| amount | currency | yes | tally:open_invoices | Total outstanding for that invoice |
| our_company | string | yes | config | Sender's display name |

**Triggers:** `invoice_due_passed_3d`, `user_explicit_send`
**Preconditions:**
- `party.opted_in_whatsapp = true`
- `approval.status = approved`
- No send to this party in last 7 days
- `party.tier != distress`

**Rate limits:** 1 per party per 7 days · 200 per gateway per day
**Audit fields:** `sent_at`, `party_id`, `template_id`, `invoice_no`, `amount`, `delivery_status`, `user_id`

**RPC signature:**
```ts
send_reminder_first_touch({
  party_id: string;
  contact_name: string;
  invoice_no: string;
  amount: string;     // INR formatted
  our_company: string;
}): SendResult;
```

**Sample rendered output:**
> Hi Mehul, hope you're well! Just a gentle reminder that invoice INV-2026-03-0182 for ₹8,84,000 from Bandra Soap Pvt Ltd is due. Could you share an expected payment date when you get a moment? Thank you!

**HTML author notes:** WhatsApp body — no HTML. Submit to MSG91 with category UTILITY, language en_US (English). Variables map: `{contact_name}` → `{{1}}`, `{invoice_no}` → `{{2}}`, `{amount}` → `{{3}}`, `{our_company}` → `{{4}}`. No buttons, no header media.

---

#### `tmpl-first-touch-em-v1`

**Label:** First-touch · Email · Friendly
**Category:** Receivables
**Channel:** Email
**Tone:** Friendly
**Provider:** Resend · Approved as `RSD_FT_V1` (approved 2026-03-08)

**Subject:** Quick check on invoice {invoice_no} from {our_company}

**Body:**
> Hi {contact_name},
>
> Hope you're doing well! Just wanted to flag that invoice {invoice_no} for {amount}, dated {invoice_date}, is now due. Whenever you get a moment, could you share an expected payment date? Happy to coordinate with anyone on your accounts side if helpful.
>
> Thanks so much,
> {our_company} Accounts
> {our_phone}

**Parameters:**
| Name | Type | Required | Source | Description |
|---|---|---|---|---|
| party_id | string | yes | tally:party_master | |
| contact_name | string | yes | tally:party_master | |
| contact_email | email | yes | tally:party_master | |
| invoice_no | string | yes | tally:open_invoices | |
| amount | currency | yes | tally:open_invoices | |
| invoice_date | date | yes | tally:open_invoices | |
| our_company | string | yes | config | |
| our_phone | phone | yes | config | |

**Triggers:** `invoice_due_passed_3d`, `user_explicit_send`
**Preconditions:** `party.has_email = true` · `approval.status = approved` · `no send to this party in last 7d`
**Rate limits:** 1 per party per 7 days · 500 per gateway per day
**Audit fields:** `sent_at`, `party_id`, `template_id`, `invoice_no`, `amount`, `delivered_status`, `thread_id`, `user_id`

**RPC signature:**
```ts
send_reminder_first_touch_email({
  party_id: string;
  contact_name: string;
  contact_email: string;
  invoice_no: string;
  amount: string;
  invoice_date: string;
  our_company: string;
  our_phone: string;
}): SendResult;
```

**Sample rendered output:**
> **From:** accounts@bandrasoap.com
> **To:** mehul.shah@smytten.com
> **Subject:** Quick check on invoice INV-2026-03-0182 from Bandra Soap Pvt Ltd
>
> Hi Mehul,
>
> Hope you're doing well! Just wanted to flag that invoice INV-2026-03-0182 for ₹8,84,000, dated 12 Mar 2026, is now due. Whenever you get a moment, could you share an expected payment date? Happy to coordinate with anyone on your accounts side if helpful.
>
> Thanks so much,
> Bandra Soap Pvt Ltd Accounts
> +91 98201 12345

**HTML author notes:**
- Single column, 600px max width
- Sender block (logo + accent line at top) + body + signature block
- Body in 16px sans-serif (Inter, SF Pro, or system stack)
- Signature: bold name, regular role, monospace phone
- Subtle background colour (#FAFAFA in light mode, #1A1A1A in dark mode)
- No images other than the (optional) sender logo at top
- Plain-text fallback must include the same content

---

#### `tmpl-firm-structured-wa-v2`

**Label:** Firm structured · WhatsApp · Firm
**Category:** Receivables
**Channel:** WhatsApp
**Tone:** Firm
**Provider:** MSG91 · WABA · Approved as `WABA_BS_RMD_FS_V2` (approved 2026-03-25)

**Body:**
> Hi {contact_name}, invoice {invoice_no} for {amount} is now {days_overdue} days overdue. We have not heard back on the prior two reminders. Could you confirm a payment date by {commit_by_date}? If there is a dispute, please flag it so we can resolve it together.

**Parameters:**
| Name | Type | Required | Source | Description |
|---|---|---|---|---|
| party_id | string | yes | tally:party_master | |
| contact_name | string | yes | tally:party_master | |
| invoice_no | string | yes | tally:open_invoices | |
| amount | currency | yes | tally:open_invoices | |
| days_overdue | integer | yes | computed | |
| commit_by_date | date | yes | computed | Today + 5d (configurable) |

**Triggers:** `aging_31_60_no_response_14d`, `user_explicit_send`, `polite_nudge_no_response_14d`
**Preconditions:** Standard set + `prior_reminder.count >= 2`
**Rate limits:** 1 per party per 14 days
**Audit fields:** Standard + `days_overdue`, `prior_template_ids`

**RPC signature:**
```ts
send_reminder_firm_structured({
  party_id: string;
  contact_name: string;
  invoice_no: string;
  amount: string;
  days_overdue: number;
  commit_by_date: string;
}): SendResult;
```

**Sample rendered output:**
> Hi Mehul, invoice INV-2026-03-0182 for ₹8,84,000 is now 47 days overdue. We have not heard back on the prior two reminders. Could you confirm a payment date by 31 May 2026? If there is a dispute, please flag it so we can resolve it together.

---

#### `tmpl-final-escalation-em-v1`

**Label:** Final escalation · Email · Final
**Category:** Receivables
**Channel:** Email
**Tone:** Final
**Provider:** Resend · Approved as `RSD_FE_V1` (approved 2026-03-30)

**Subject:** FINAL NOTICE: Invoice {invoice_no} — escalation pending

**Body:**
> Dear {contact_name},
>
> Despite multiple reminders, invoice {invoice_no} for {amount} dated {invoice_date} remains unpaid {days_overdue} days past due.
>
> This is our final communication before we escalate this matter to formal recovery. To avoid this, please make payment or respond to this email with a firm commitment by {final_date}.
>
> We sincerely hope we can resolve this directly. Please contact us today.
>
> Regards,
> {our_company} Accounts
> {our_phone}

**Parameters:** Standard receivables set + `final_date` (computed: today + 5d).
**Triggers:** `aging_91_180_no_response_14d`, `firm_structured_no_response_14d`
**Preconditions:** Standard + `escalation_authorised_by_owner = true` · `prior_template_ids contains firm_structured`
**Rate limits:** 1 per party per 30 days (this is the final attempt)
**Audit fields:** Standard + `escalation_flag = true`

**HTML author notes:**
- Subject line: "FINAL NOTICE" in CAPS at start — exception to the no-CAPS rule because this is genuinely a final notice
- Subject must NOT include phrases like "URGENT" or "ACTION REQUIRED" that are spam-flagged for non-banking senders
- Body emphasis on "final communication" via bold (use `<strong>`, not `<b>`)
- No threatening language, no specific legal terms (avoid "lawsuit", "court", "legal action" — use "escalate to formal recovery")
- Plain-text fallback critical for this template — many recipients may see only that

---

#### `tmpl-promise-broken-wa-v1`

**Label:** Promise broken · WhatsApp · Firm
**Category:** Receivables
**Channel:** WhatsApp
**Tone:** Firm
**Provider:** MSG91 · WABA · Approved as `WABA_BS_RMD_PB_V1` (approved 2026-04-08)

**Body:**
> Hi {contact_name}, on {promise_date} you committed payment for invoice {invoice_no} ({amount}) by {committed_due}. That date has passed and we still haven't seen the payment. Could you let me know what's happened? Happy to help work through any issue — but I need an honest update today.

**Parameters:** Standard set + `promise_date` (date), `committed_due` (date)
**Triggers:** `committed_due_passed_d1` (the day after a committed-by date passes unmet)
**Preconditions:** `promise_to_pay_record.exists = true` · `promise.fulfilled = false`
**Rate limits:** 1 per party per broken-promise event (no spam if promise re-broken)
**Audit fields:** Standard + `promise_date`, `committed_due`, `promise_id`

**HTML author notes:** This template doesn't need an HTML version — WhatsApp only. But the email twin `tmpl-promise-broken-em-v1` does — handle as standard receivables-firm email.

---

#### `tmpl-top-tier-wa-v1`

**Label:** Top-tier · WhatsApp · Friendly
**Category:** Receivables
**Channel:** WhatsApp
**Tone:** Friendly
**Provider:** MSG91 · WABA · Approved as `WABA_BS_RMD_TT_V1` (approved 2026-03-12)

**Body:**
> Hi {contact_name}, hope all's well on your side. Touching base on invoice {invoice_no} for {amount} — I know your team handles a high volume so I wanted to flag it directly. Whenever it's convenient, could you check internally and let me know the path on this? Always happy to coordinate.

**Parameters:** Minimal — `contact_name`, `invoice_no`, `amount`
**Triggers:** Used for all top-tier reminders regardless of aging bucket
**Preconditions:** `party.tier = top`
**Special behaviour:** This template OVERRIDES the bucket-based picker for top-tier parties. The relationship signal beats the aging signal.

---

#### `tmpl-festive-wa-v1`

**Label:** Festive timing · WhatsApp · Friendly
**Category:** Receivables
**Channel:** WhatsApp
**Tone:** Friendly
**Provider:** MSG91 · WABA · Approved as `WABA_BS_RMD_FV_V1` (approved 2026-02-19)

**Body:**
> Hi {contact_name}, hope you and your family are enjoying the {festival} season! Just a friendly reminder — invoice {invoice_no} for {amount} is pending. Many businesses like to close their books before {festival}. Could you share when you'd like to process this? Wishing you a wonderful {festival}!

**Parameters:** Standard + `festival` (enum: "Diwali" / "Holi" / "Eid" / "Christmas" / "Onam" / "Pongal" / "Ganesh Chaturthi" / "Dussehra" / "Navratri" / "Raksha Bandhan")
**Triggers:** `festive_window_start_t_minus_14d` (auto-fires 14 days before each festival)
**Preconditions:** Standard + `party.festival_preference = compatible`
**Cadence:** Activates 14d before festival, deactivates 3d after.

---

#### `tmpl-payment-receipt-em-v1`

**Label:** Payment receipt · Email · Neutral
**Category:** Receivables
**Channel:** Email
**Tone:** Neutral
**Provider:** Resend · Approved as `RSD_RCP_V1` (approved 2026-02-26)

**Subject:** Payment received — invoice {invoice_no}

**Body:**
> Dear {contact_name},
>
> This is to confirm we have received your payment of {payment_amount} against invoice {invoice_no} on {received_date}.
>
> A formal receipt has been attached. Thank you for your prompt settlement!
>
> Warm regards,
> {our_company} Accounts

**Parameters:** `party_id`, `contact_name`, `payment_amount`, `invoice_no`, `received_date`, `our_company`, `receipt_pdf_url` (attachment URL)
**Triggers:** `receipt_voucher_posted`
**Preconditions:** `receipt_voucher.state = posted` · `party.has_email = true`
**RPC signature:**
```ts
send_payment_receipt_email({
  party_id: string;
  contact_email: string;
  contact_name: string;
  payment_amount: string;
  invoice_no: string;
  received_date: string;
  our_company: string;
  receipt_pdf_url: string;
}): SendResult;
```

**Attachment:** PDF receipt voucher generated by Tally / Riko. Filename: `Receipt-{invoice_no}-{received_date}.pdf`.

**HTML author notes:** Receipts are high-trust emails — recipients open them. Keep visually clean. Optional brand banner at top. Body in a card with subtle border. Attachment icon explicitly called out below the body.

---

### Category 2 · Payables

**What it covers:** Outbound to vendors — payment scheduling, processed confirmations, MSME compliance, bank detail verification. Tone leans Neutral (transactional, factual).

**Templates (6):**

1. `tmpl-vendor-payment-scheduled-wa-v1` — Vendor payment scheduled · WhatsApp · Neutral
2. `tmpl-vendor-payment-processed-em-v1` — Vendor payment processed · Email · Neutral
3. `tmpl-msme-compliance-wa-v1` — MSME 45-day notice · WhatsApp · Neutral
4. `tmpl-vendor-bank-verify-em-v1` — Vendor bank detail verify · Email · Neutral
5. `tmpl-payment-delay-apology-wa-v1` — Payment delay apology · WhatsApp · Friendly (TBD — submit)
6. `tmpl-tds-certificate-em-v1` — TDS certificate dispatch · Email · Neutral (TBD — submit)

---

#### `tmpl-vendor-payment-scheduled-wa-v1`

**Label:** Vendor payment scheduled · WhatsApp · Neutral
**Category:** Payables
**Channel:** WhatsApp
**Tone:** Neutral
**Provider:** MSG91 · WABA · Approved as `WABA_BS_PAY_SCH_V1` (approved 2026-04-05)

**Body:**
> Hi {vendor_contact}, we've scheduled payment of {amount} against your bill {vendor_bill_no} for {scheduled_date}. UTR will be shared within 1 business day of dispatch. Please confirm your bank details on file are unchanged.

**Parameters:**
| Name | Type | Required | Source |
|---|---|---|---|
| vendor_id | string | yes | tally:party_master |
| vendor_contact | string | yes | tally:party_master |
| amount | currency | yes | tally:open_invoices |
| vendor_bill_no | string | yes | tally:open_invoices |
| scheduled_date | date | yes | computed |

**Triggers:** `payment_voucher_drafted`, `user_explicit_send`
**Preconditions:** `vendor.opted_in_whatsapp = true` · `approval.status = approved` · `payment_voucher.state in (drafted, approved)`
**Rate limits:** 5 per vendor per day
**Cadence:** Auto-fires when payment voucher state moves to "scheduled"

**Sample rendered output:**
> Hi Pinehill Construction, we've scheduled payment of ₹6,18,000 against your bill BILL-2026-0034 for 28 May 2026. UTR will be shared within 1 business day of dispatch. Please confirm your bank details on file are unchanged.

---

#### `tmpl-vendor-payment-processed-em-v1`

**Label:** Vendor payment processed · Email · Neutral
**Category:** Payables
**Channel:** Email
**Tone:** Neutral
**Provider:** Resend · Approved as `RSD_PAY_PRC_V1` (approved 2026-04-03)

**Subject:** Payment processed · Bill {vendor_bill_no} · UTR {utr_number}

**Body:**
> Dear {vendor_contact},
>
> We have processed payment of {amount} against your bill {vendor_bill_no} dated {bill_date}. UTR for your reference: {utr_number}. Please acknowledge receipt and process the invoice ack at your convenience.
>
> Thanks for the partnership,
> {our_company} Accounts

**Parameters:** vendor_id, vendor_contact (email), amount, vendor_bill_no, bill_date, utr_number, our_company
**Triggers:** `payment_voucher_posted`, `utr_generated`
**Preconditions:** `payment_voucher.state = posted` · `utr.exists = true` · `vendor.has_email = true`
**Audit fields:** Standard + `utr_number`

**HTML author notes:** UTR-related emails are commonly forwarded to vendor's accounts team. Make the UTR copy-pasteable — use a monospace `<code>` block. Subject line includes UTR so it's searchable in their inbox.

---

#### `tmpl-msme-compliance-wa-v1`

**Label:** MSME 45-day notice · WhatsApp · Neutral
**Category:** Payables
**Channel:** WhatsApp
**Tone:** Neutral
**Provider:** MSG91 · WABA · Approved as `WABA_BS_MSME_V1` (approved 2026-04-14)

**Body:**
> Hi {vendor_contact}, per the MSMED Act, your bill {vendor_bill_no} ({amount}) dated {bill_date} will be cleared by {msme_deadline} — within the statutory 45-day window. Please confirm bank details are unchanged.

**Parameters:** Standard payables set + `msme_deadline` (date)
**Triggers:** `msme_vendor_bill_posted_d40`, `msme_quarterly_review`
**Preconditions:** `vendor.msme_registered = true` · `days_since_bill_date >= 35 && <= 44`
**Cadence:** Auto-fires 5d before the 45-day deadline for MSME-registered vendors.

**Sample rendered output:**
> Hi Sandalwood Suppliers, per the MSMED Act, your bill BILL-2026-04-0087 (₹6,18,000) dated 14 Apr 2026 will be cleared by 29 May 2026 — within the statutory 45-day window. Please confirm bank details are unchanged.

---

#### `tmpl-vendor-bank-verify-em-v1`

**Label:** Vendor bank detail verify · Email · Neutral
**Category:** Payables
**Channel:** Email
**Tone:** Neutral
**Provider:** Resend · Approved as `RSD_VBV_V1` (approved 2026-04-16)

**Subject:** Quick bank detail verification before payment of {amount}

**Body:**
> Dear {vendor_contact},
>
> Before processing your bill {vendor_bill_no} ({amount}), our policy requires we verify bank details for the first transaction or any update.
>
> On file: {bank_name} A/C ending {account_last4}, IFSC {ifsc_code}.
>
> Please confirm by replying YES, or share updated details if anything has changed. Payment will be processed once confirmed.
>
> Regards,
> {our_company} Accounts

**Parameters:** Vendor + bank set
**Triggers:** `first_payment_to_vendor`, `vendor_bank_changed`, `amount_gt_threshold`
**Preconditions:** `vendor.has_email = true` · `(is_first_payment OR amount > 50000 OR vendor.bank_changed_last_30d)`

**HTML author notes:** Bank verification emails are a fraud target — recipients are taught to look for signs of phishing. Use the registered sending domain (DKIM-verified), include the EXACT party name (not initials), put bank fields in a clearly delimited box. Avoid any phrasing that could be mistaken for asking THEM to send money. Phrase clearly: "we are about to send YOU money; confirm your bank details."

---

### Category 3 · Reorder / PO

**What it covers:** Supplier-facing communications driven by the purchasing loop — PO drafts, rate-card refreshes, lead-time enquiries.

**Templates (5):**

1. `tmpl-po-draft-em-v1` — PO draft to supplier · Email · Neutral
2. `tmpl-supplier-rate-request-em-v1` — Supplier rate request · Email · Neutral
3. `tmpl-supplier-lead-time-wa-v1` — Lead-time enquiry · WhatsApp · Neutral
4. `tmpl-supplier-delivery-followup-wa-v1` — Delivery follow-up · WhatsApp · Neutral (TBD — submit)
5. `tmpl-po-cancellation-em-v1` — PO cancellation · Email · Neutral (TBD — submit)

---

#### `tmpl-po-draft-em-v1`

**Label:** PO draft to supplier · Email · Neutral
**Category:** Reorder
**Channel:** Email
**Tone:** Neutral
**Provider:** Resend · Approved as `RSD_PO_DR_V1` (approved 2026-04-21)

**Subject:** Draft PO {po_number} · {sku_count} SKUs · expected delivery {delivery_eta}

**Body:**
> Dear {supplier_contact},
>
> We'd like to place the following order:
>
> {line_items_block}
>
> Total: {total_amount}
> Expected delivery: {delivery_eta}
> Delivery address: {delivery_address}
>
> Please confirm pricing, lead time, and any quantity adjustments by reply. We'll convert to a formal PO once confirmed.
>
> Regards,
> {our_company} Purchasing

**Parameters:**
| Name | Type | Required | Source | Description |
|---|---|---|---|---|
| supplier_id | string | yes | tally:party_master | |
| supplier_contact | email | yes | tally:party_master | |
| po_number | string | yes | system | Riko-generated PO number |
| sku_count | integer | yes | computed | |
| line_items_block | string | yes | computed | Pre-formatted multi-line table of SKU + qty + rate (see formatting guide below) |
| total_amount | currency | yes | computed | |
| delivery_eta | date | yes | computed | |
| delivery_address | string | yes | config | Multi-line address |
| our_company | string | yes | config | |

**Triggers:** `reorder_threshold_crossed`, `user_explicit_send`, `scheduled_po_batch`
**Preconditions:** `supplier.has_email = true` · `po.state = drafted` · `all_skus_have_supplier_rate = true`
**Audit fields:** Standard + `po_number`, `total_amount`, `sku_count`

**`line_items_block` formatting:** A monospace-rendered text block, plain text in the email body:
```
SKU                              QTY    RATE        AMOUNT
Sandalwood Oil Soap 100g         500    ₹240/u      ₹1,20,000
Vetiver Body Wash 250ml          240    ₹180/u      ₹43,200
Rose Attar 50ml                  120    ₹680/u      ₹81,600
                                                   -----------
                                                   ₹2,44,800
```

**HTML author notes:**
- Line items block must render as a fixed-width font (mobile clients tend to wrap; that's OK if columns still align)
- Total at the bottom, bold + 18px size
- PO number in subject must be exactly as supplied — suppliers' AP systems often parse this
- Sender should include a logo if available — purchasing emails benefit from brand recognition
- "Draft PO" wording in subject is intentional — flags it as not-yet-final for both sides

---

#### `tmpl-supplier-rate-request-em-v1`

**Label:** Supplier rate request · Email · Neutral
**Category:** Reorder
**Channel:** Email
**Tone:** Neutral
**Provider:** Resend · Approved as `RSD_SUP_RR_V1` (approved 2026-04-26)

**Subject:** Quarterly rate refresh · {quarter} {fy}

**Body:**
> Dear {supplier_contact},
>
> We'd like to refresh your rate card for {quarter} {fy}. Please share updated quotes for the following SKUs:
>
> {sku_list}
>
> If rates haven't changed, a one-line confirmation works. If they have, please include the effective date.
>
> Appreciate the partnership,
> {our_company} Purchasing

**Triggers:** `quarterly_review_due`, `user_explicit_send`
**Rate limits:** 1 per supplier per quarter

---

#### `tmpl-supplier-lead-time-wa-v1`

**Label:** Lead-time enquiry · WhatsApp · Neutral
**Category:** Reorder
**Channel:** WhatsApp
**Tone:** Neutral
**Provider:** MSG91 · WABA · Approved as `WABA_BS_LT_V1` (approved 2026-05-03)

**Body:**
> Hi {supplier_contact}, what's your current lead time for {sku_name} ({quantity} units)? Need to dispatch within {our_deadline} — checking if you can meet it before we draft the PO.

**Triggers:** `urgent_reorder_flagged`, `user_explicit_send`
**Preconditions:** `supplier.opted_in_whatsapp = true` · `sku.is_active = true`

---

### Category 4 · Inventory

**What it covers:** Outbound to wholesale buyers (clearance offers) + internal stock ops alerts (stock-outs, batch expiry).

**Templates (4):**

1. `tmpl-deadstock-offer-em-v1` — Deadstock liquidation offer · Email · Friendly
2. `tmpl-stockout-alert-wa-v1` — Stock-out alert · WhatsApp · Firm (internal)
3. `tmpl-batch-expiry-warning-em-v1` — Batch expiry warning · Email · Neutral (TBD — submit)
4. `tmpl-physical-count-discrepancy-em-v1` — Physical count discrepancy · Email · Neutral (TBD — internal)

---

#### `tmpl-deadstock-offer-em-v1`

**Label:** Deadstock liquidation offer · Email · Friendly
**Category:** Inventory
**Channel:** Email
**Tone:** Friendly
**Provider:** Resend · Approved as `RSD_DS_OFR_V1` (approved 2026-04-29)

**Subject:** {discount_pct}% off — special clearance offer · {sku_name}

**Body:**
> Hi {buyer_contact},
>
> We have {quantity} units of {sku_name} available at a special clearance rate of {discount_pct}% off list ({rate_per_unit}/unit). Lot has {months_to_expiry} months of shelf life remaining.
>
> If you'd like to lift the lot, reply with confirmed quantity and we'll have the lot ready for dispatch within 2 business days.
>
> Thanks,
> {our_company} Sales

**Parameters:** Buyer set + SKU set + discount_pct (integer), rate_per_unit (currency), months_to_expiry (integer)
**Triggers:** `deadstock_threshold_crossed`, `user_explicit_send`
**Preconditions:** `buyer.is_wholesale = true OR buyer.has_lifted_clearance_before = true` · `sku.is_deadstock = true` · `months_to_expiry >= 2`

**HTML author notes:**
- Subject line discount % at front captures attention — but follow with the SKU name, not just "clearance"
- Sample-pack photo / product image at top (if available) — buyers need to recognise the SKU
- 18px primary line for the discount + per-unit rate
- Time-bound urgency ONLY if real ("expires in {days_remaining}d") — never fake urgency
- Plain-text fallback: keep the offer simple, image-free

---

#### `tmpl-stockout-alert-wa-v1`

**Label:** Stock-out alert · WhatsApp · Firm (internal)
**Category:** Inventory
**Channel:** WhatsApp
**Tone:** Firm
**Provider:** MSG91 · WABA · Approved as `WABA_BS_SOA_V1` (approved 2026-05-08)

**Body:**
> 🚨 {sku_name} has hit zero stock at {godown}. Last sale was {hours_since_last_sale}h ago. Expected demand next 7d: {demand_forecast} units. Supplier lead time: {lead_time_days}d. Urgent reorder needed.

**Note: this is an INTERNAL alert.** The recipient is a team member (typically the operations lead), not a customer. Acceptable to use 🚨 emoji and direct tone because the relationship is internal.

**Triggers:** `sku_stock_hit_zero`, `negative_stock_detected`
**Preconditions:** `team_member.is_ops_role = true` · `team_member.opted_in_internal_alerts = true`
**Rate limits:** 1 per SKU per day

---

### Category 5 · Internal

**What it covers:** Team notifications — founder daily brief, MIS ready, approval queue alerts, partner digests (CA firm).

**Templates (6):**

1. `tmpl-daily-brief-wa-v1` — Daily founder briefing · WhatsApp · Friendly
2. `tmpl-mis-ready-em-v1` — MIS ready · Email · Neutral
3. `tmpl-approval-needed-wa-v1` — Approval needed · WhatsApp · Firm (internal)
4. `tmpl-weekly-partner-digest-em-v1` — Weekly partner digest · Email · Neutral (TBD — CA firm version)
5. `tmpl-job-failed-wa-v1` — Riko job failed · WhatsApp · Firm (TBD — internal escalation)
6. `tmpl-anomaly-alert-em-v1` — Anomaly flagged · Email · Firm (TBD — submit)

---

#### `tmpl-daily-brief-wa-v1`

**Label:** Daily founder briefing · WhatsApp · Friendly
**Category:** Internal
**Channel:** WhatsApp
**Tone:** Friendly
**Provider:** MSG91 · WABA · Approved as `WABA_BS_BR_V1` (approved 2026-04-01)

**Body:**
> Good morning, {founder_first_name}! Cash position: {cash_balance} (Δ {cash_delta_7d} vs 7d ago). Runway: {runway_days}d.
>
> Top 3 today:
> 1. {action_1}
> 2. {action_2}
> 3. {action_3}
>
> Waiting on your yes/no: {pending_count} items. Open Riko to review.

**Parameters:** Founder set + cash set + actions + pending_count
**Triggers:** `cron_daily_0600_ist`
**Preconditions:** `founder.opted_in_whatsapp = true` · `current_time = 06:00 IST` · `founder.has_logged_in_within_30d = true`
**Rate limits:** 1 per founder per day
**Cadence:** Auto-fires 6:00 AM IST daily

**Sample rendered output:**
> Good morning, Bhaskara! Cash position: ₹14.2L (Δ −₹3.8L vs 7d ago). Runway: 24d.
>
> Top 3 today:
> 1. Call Maharashtra-Pune-Premium (₹12L · 94 days silent)
> 2. Approve Pinehill payable batch (14 vendors · ₹38.5L)
> 3. Review May MIS draft (ready 4h ago)
>
> Waiting on your yes/no: 3 items. Open Riko to review.

**HTML author notes:** WhatsApp only. Use a tight character budget — max 600 chars rendered. Bold the cash position and the action numbers (use `*asterisks*` for WABA bold).

---

#### `tmpl-mis-ready-em-v1`

**Label:** MIS ready · Email · Neutral
**Category:** Internal
**Channel:** Email
**Tone:** Neutral
**Provider:** Resend · Approved as `RSD_MIS_RDY_V1` (approved 2026-04-11)

**Subject:** MIS ready · {period} · {company_name}

**Body:**
> Hi team,
>
> Fresh MIS workbook for {period} is ready in Riko.
>
> Key numbers:
> - Net Revenue: {revenue}
> - GM: {gross_margin}
> - EBITDA: {ebitda}
> - Cash position: {cash_balance}
>
> Assumptions stated upfront — please review the ASSUMPTIONS tab before circulating externally.
>
> Direct link: {riko_job_url}
>
> — Riko

**Triggers:** `mis_job_completed`
**Preconditions:** `mis_job.status = ready_for_review`

**HTML author notes:**
- Key numbers in a 2-column grid, label left + value right, monospace font for values
- "Direct link" should be a real `<a>` tag with clear styling (underlined, brand color)
- This is an internal team email — formality is medium, no need for heavy branding
- Subject line scannable in inbox: "MIS ready · May 2026 · Bandra Soap"

---

#### `tmpl-approval-needed-wa-v1`

**Label:** Approval needed · WhatsApp · Firm (internal)
**Category:** Internal
**Channel:** WhatsApp
**Tone:** Firm
**Provider:** MSG91 · WABA · Approved as `WABA_BS_AN_V1` (approved 2026-04-15)

**Body:**
> {approver_first_name}, {voucher_type} of {amount} for {party_name} needs your approval. Crossed your {threshold_amount} threshold. Review in Riko: {riko_approval_url}

**Triggers:** `voucher_drafted_exceeds_threshold`, `approval_queue_aged_4h`
**Preconditions:** `approver.opted_in_internal_alerts = true` · `voucher.amount > approver.threshold` · `no ping for this voucher in last 4h`
**Rate limits:** 1 per voucher per 4h

---

### Category 6 · Customer service

**What it covers:** New customer onboarding, KYC requests, refunds, dispute acknowledgements.

**Templates (5):**

1. `tmpl-welcome-onboarding-em-v1` — Welcome onboarding · Email · Friendly
2. `tmpl-refund-processed-wa-v1` — Refund processed · WhatsApp · Neutral
3. `tmpl-kyc-request-em-v1` — KYC document request · Email · Neutral (TBD — submit)
4. `tmpl-dispute-ack-em-v1` — Dispute acknowledgement · Email · Neutral (TBD — submit)
5. `tmpl-survey-em-v1` — Satisfaction survey · Email · Friendly (TBD — submit)

---

#### `tmpl-welcome-onboarding-em-v1`

**Label:** Welcome onboarding · Email · Friendly
**Category:** Customer service
**Channel:** Email
**Tone:** Friendly
**Provider:** Resend · Approved as `RSD_WEL_V1` (approved 2026-03-16)

**Subject:** Welcome to {our_company} · order {order_no} confirmed

**Body:**
> Hi {customer_first_name},
>
> Thank you for choosing {our_company}! Your order {order_no} for {amount} is confirmed.
>
> What happens next:
> - Order will be dispatched within {dispatch_eta_days} business days
> - Tracking link will be shared on dispatch
> - Invoice attached for your records
>
> If you have any questions, just reply to this email or WhatsApp us at {our_phone}.
>
> Looking forward to serving you well!
>
> {our_company} Team

**Triggers:** `first_sale_voucher_posted`
**Preconditions:** `customer.is_new = true` · `customer.has_email = true` · `sales_voucher.is_first_for_customer = true`

**HTML author notes:**
- First impression — this template should be the most polished one in the catalog
- Brand logo + accent color at top (large, prominent)
- "What happens next" as a vertical timeline with icons (truck for dispatch, mail for tracking, doc for invoice)
- Reply-to address must be a real monitored mailbox — don't use no-reply@
- Invoice PDF attached
- Plain-text fallback emphasizes the order number + amount so the customer has key info even without HTML

---

#### `tmpl-refund-processed-wa-v1`

**Label:** Refund processed · WhatsApp · Neutral
**Category:** Customer service
**Channel:** WhatsApp
**Tone:** Neutral
**Provider:** MSG91 · WABA · Approved as `WABA_BS_RFND_V1` (approved 2026-04-22)

**Body:**
> Hi {customer_first_name}, your refund of {refund_amount} for order {order_no} has been processed on {processed_date}. UTR: {utr_number}. Funds typically reflect in 2-5 business days. Reply if you have any questions.

**Triggers:** `refund_voucher_posted`, `utr_generated_for_refund`
**Preconditions:** Standard customer service set + `refund_voucher.state = posted`

---

### Category 7 · Compliance

**What it covers:** Internal team alerts about statutory deadlines — GST filings, TDS payments, MSME reporting.

**Templates (4):**

1. `tmpl-gst-deadline-internal-wa-v1` — GST filing deadline · WhatsApp · Firm (internal)
2. `tmpl-tds-deadline-internal-em-v1` — TDS payment deadline · Email · Firm (TBD — submit)
3. `tmpl-msme-quarterly-em-v1` — MSME quarterly report due · Email · Firm (TBD — submit)
4. `tmpl-itr-advance-tax-em-v1` — Advance tax instalment reminder · Email · Firm (TBD — submit)

---

#### `tmpl-gst-deadline-internal-wa-v1`

**Label:** GST filing deadline · WhatsApp · Firm (internal)
**Category:** Compliance
**Channel:** WhatsApp
**Tone:** Firm
**Provider:** MSG91 · WABA · Approved as `WABA_BS_GST_V1` (approved 2026-03-26)

**Body:**
> ⏰ {filing_type} filing for {period} is due {days_remaining} days from today ({deadline_date}). Status: {filing_status}. Open Riko to {next_action_text}.

**Triggers:** `gst_deadline_t_minus_7d`, `gst_deadline_t_minus_2d`, `gst_deadline_t_minus_0d`
**Preconditions:** `team_member.is_accounts_or_compliance = true` · `filing.status != filed` · `no alert sent for this deadline in last 24h`
**Rate limits:** 3 per filing deadline (T-7, T-2, T-0)

**Sample rendered output:**
> ⏰ GSTR-3B filing for May 2026 is due 7 days from today (20 Jun 2026). Status: in_progress. Open Riko to upload portal credentials.

---

### Category 8 · Marketplace

**What it covers:** Marketplace-partner-specific communications — Nykaa / Amazon settlement reconciliation, return notifications.

**Templates (3):** (all TBD — submit)

1. `tmpl-nykaa-settlement-em-v1` — Nykaa settlement reconciliation · Email · Neutral
2. `tmpl-amazon-return-notification-em-v1` — Amazon return notification · Email · Neutral
3. `tmpl-marketplace-payout-confirmation-em-v1` — Payout confirmation · Email · Neutral

These follow the pattern of Receivables / Payables templates but with marketplace-specific variables (`marketplace_name`, `payout_period`, `settlement_id`, etc.). HTML author can model them on the corresponding receivables/payables templates above.

---

## 7. HTML email implementation guidance

For every email template, the HTML author should produce:

1. A `templates/<template_id>.html` file with inline CSS
2. A `templates/<template_id>.txt` plain-text fallback
3. A `templates/<template_id>.preview.png` rendered screenshot for catalog approval

### 7.1 Base layout

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="x-apple-disable-message-reformatting" />
  <title>{{subject}}</title>
  <style>
    /* Reset styles. Inline these to actual elements below — most
       email clients strip <style> blocks. This block kept only
       for clients that DO honor it. */
    body { margin: 0; padding: 0; }
    table { border-collapse: collapse; }
    img { border: 0; outline: none; text-decoration: none; }
  </style>
</head>
<body style="margin:0; padding:0; background:#f5f5f5;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tr>
      <td align="center" style="padding:24px 0;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px; background:#ffffff; border-radius:8px; overflow:hidden;">
          <!-- Brand header -->
          <tr><td style="padding:24px 24px 16px;">
            <img src="{{logo_url}}" alt="{{our_company}}" width="120" />
          </td></tr>
          <!-- Body -->
          <tr><td style="padding:8px 24px 24px; font-family:'Inter','SF Pro Text',-apple-system,sans-serif; color:#222; line-height:1.5; font-size:15px;">
            {{body_html}}
          </td></tr>
          <!-- Signature -->
          <tr><td style="padding:0 24px 24px; font-family:'Inter','SF Pro Text',-apple-system,sans-serif; color:#555; font-size:13px;">
            {{signature_html}}
          </td></tr>
          <!-- Footer -->
          <tr><td style="padding:16px 24px; background:#fafafa; border-top:1px solid #e5e5e5; font-family:'Inter','SF Pro Text',-apple-system,sans-serif; color:#888; font-size:11px;">
            <a href="{{unsubscribe_url}}" style="color:#888; text-decoration:underline;">Unsubscribe</a>
            ·
            <a href="{{preferences_url}}" style="color:#888; text-decoration:underline;">Email preferences</a>
            <br />
            {{our_company}} · {{our_address}}
          </td></tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
```

### 7.2 Dark mode

Add inside the `<head>`:

```html
<meta name="color-scheme" content="light dark" />
<meta name="supported-color-schemes" content="light dark" />
<style>
  @media (prefers-color-scheme: dark) {
    .body-bg { background:#1a1a1a !important; }
    .card-bg { background:#2a2a2a !important; }
    .text-primary { color:#f5f5f5 !important; }
    .text-secondary { color:#aaaaaa !important; }
    .border { border-color:#3a3a3a !important; }
  }
</style>
```

Add corresponding class names to the inline-styled elements above.

### 7.3 Mobile responsiveness

- Single-column layout from the base (no `<table>` columns inside the body)
- Min font size 14px (anything smaller renders illegible on mobile)
- Tap targets (buttons, links) ≥ 44×44px
- No horizontal scrolling — max-width:600px on the outer container
- Test on iPhone 13 default Mail + Outlook iOS + Gmail Android

### 7.4 BIMI / DKIM / SPF / DMARC

These are infrastructure, not template — but the HTML author should know:

- **SPF:** DNS TXT record listing servers authorised to send for the domain. Required for high deliverability.
- **DKIM:** Public-key signature inside the email header, verified against a DNS-published public key. Required.
- **DMARC:** Policy telling receiving mail servers what to do if SPF/DKIM fail (none / quarantine / reject). Start at `none`, progress to `quarantine` once stable.
- **BIMI:** Brand Indicators for Message Identification — your logo shows next to your name in supported clients (Gmail mobile, Yahoo, Apple Mail). Requires VMC (Verified Mark Certificate) which costs ~$1500/year.

### 7.5 Spam-trigger word avoidance

Avoid in subject lines and body for non-banking emails:

- ALL CAPS more than 1 word
- Multiple `!` or `?`
- `free`, `winner`, `prize`, `guaranteed`, `limited time`, `act now`
- `click here`, `click below`
- Empty subject lines
- Subject lines that mismatch body (clickbait)

Receivables templates need extra care: "overdue", "past due", "outstanding" are fine; "URGENT", "FINAL DEMAND", "LEGAL ACTION" trigger spam filters.

### 7.6 Accessibility

- `alt` text on all `<img>` tags
- Semantic HTML where possible (`<strong>` not `<b>`, `<em>` not `<i>`)
- Color contrast ≥ 4.5:1 for body text (WCAG AA)
- Don't rely on color alone to convey information — use icons + text labels too
- Plain-text fallback must be a true alternative, not a stripped-down version of the HTML

---

## 8. WhatsApp template submission guidance

For every WhatsApp template, prepare the following before submission to MSG91 WABA portal:

1. **Template name:** Internal identifier — letters / numbers / underscores only. Example: `bs_rmd_first_touch_v2`. Once approved, name cannot be changed.
2. **Language:** `en_US` for English, `hi` for Hindi, etc. Each language is a separate template.
3. **Category:** UTILITY (for transactional / account / order / payment / appointment) or MARKETING (for promotional). Wrong category = rejection.
4. **Body text:** Up to 1024 characters. Variables as `{{1}}`, `{{2}}`, ..., max 10. Document the mapping of `{{1}}` → `{contact_name}`, etc.
5. **Header (optional):** Text or media (image / video / document). Most Riko templates have no header.
6. **Footer (optional):** Up to 60 characters. Static text like "— Bandra Soap Accounts" can live here.
7. **Buttons (optional):** Up to 3 quick-reply OR up to 2 call-to-action (URL / phone). Once submitted, buttons are locked.

**Common rejection reasons:**

- Variables at the start of the body (Meta requires text before the first variable)
- Promotional language in a UTILITY template (e.g. "Buy now and save 30%")
- URLs in the body that aren't on Meta's allow-list
- Phone numbers in variables (use static body for phone numbers)
- Vague variable names without context (e.g. body just says "Hi {{1}}, {{2}}")

---

## 9. SMS DLT registration guidance

For every SMS template, prepare:

1. **Header (PE-ID):** 6-character alphanumeric sender ID, e.g. `BNDRSP`. One per legal entity. -T suffix appended for transactional, -S for service-implicit, -P for promotional.
2. **Template ID:** Unique 19-digit number assigned by DLT operator. Used in API calls.
3. **Template content:** Up to 1000 characters (longer = multiple SMS billing units). Variables as `{#var#}` or `{var_name}` depending on operator. Each variable's pattern specified (alphanumeric, numeric, max length).
4. **Category:** TRANSACTIONAL (account / order updates, no opt-in), SERVICE-IMPLICIT (related to user's signed-up service), SERVICE-EXPLICIT (related but requires opt-in), PROMOTIONAL (marketing, requires opt-in).
5. **Consent template:** Reference to the opt-in mechanism (PRIMARY for transactional, separate IDs for others).

**Common rejection reasons:**

- Variable patterns too permissive (e.g. variable allows promotional content in a transactional template)
- Header not matching company's registered entity
- Template content matching multiple categories (must pick one)
- Special characters in template content not declared

---

## 10. Audit log schema

Every send must write a row to `mm_message_audit`:

```sql
CREATE TABLE message_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- The template + RPC binding
  template_id TEXT NOT NULL,                  -- 'tmpl-first-touch-wa-v2'
  rpc_function TEXT NOT NULL,                 -- 'send_reminder_first_touch'
  parameters_json JSONB NOT NULL,             -- All params supplied to the RPC

  -- Who / what / where
  party_id TEXT,                              -- Tally party ID (nullable for internal sends)
  party_name TEXT,                            -- Denormalised for audit readability
  channel TEXT NOT NULL,                      -- 'whatsapp' | 'email' | 'sms'
  rendered_body TEXT NOT NULL,                -- The actual text sent
  rendered_subject TEXT,                      -- Email only

  -- Gateway response
  gateway TEXT NOT NULL,                      -- 'msg91-waba' etc.
  gateway_response_id TEXT,                   -- Provider-side message ID
  delivery_status TEXT,                       -- 'queued' | 'sent' | 'delivered' | 'read' | 'failed'
  failure_reason TEXT,                        -- If failed
  delivered_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ,

  -- Triggering context
  triggered_by TEXT NOT NULL,                 -- 'cron' | 'user_explicit' | 'event:<name>'
  triggered_by_user_id TEXT,                  -- If user_explicit

  -- Audit hygiene
  ip_address TEXT,
  user_agent TEXT,

  -- Indexes
  INDEX (party_id, sent_at DESC),
  INDEX (template_id, sent_at DESC),
  INDEX (gateway, delivery_status)
);
```

Retention: 7 years (matching Income Tax Act retention requirements for business correspondence).

---

## 11. Glossary

- **DLT** — Distributed Ledger Technology. The TRAI-mandated registration regime for SMS templates in India.
- **DKIM** — DomainKeys Identified Mail. Public-key email authentication.
- **DMARC** — Domain-based Message Authentication, Reporting & Conformance. Policy framework on top of SPF + DKIM.
- **MSMED** — Micro, Small and Medium Enterprises Development Act 2006. Mandates 45-day payment to MSME-registered suppliers.
- **PE-ID** — Principal Entity ID. The 6-char SMS sender header.
- **RPC** — Remote Procedure Call. The typed function the agent calls to dispatch a templated send.
- **SPF** — Sender Policy Framework. DNS-published list of authorised mail servers.
- **UTR** — Unique Transaction Reference. The bank-generated ID for an interbank transfer.
- **WABA** — WhatsApp Business API. The Meta-operated API for business messaging.

---

## Appendix · Catalog summary

| Category | Approved | Submitted | Draft | Total |
|---|---|---|---|---|
| Receivables | ~20 | ~3 | ~3 | ~27 |
| Payables | ~4 | ~1 | ~1 | ~6 |
| Reorder | ~3 | ~2 | 0 | ~5 |
| Inventory | ~2 | ~1 | ~1 | ~4 |
| Internal | ~3 | ~3 | 0 | ~6 |
| Customer service | ~2 | ~3 | 0 | ~5 |
| Compliance | ~1 | ~3 | 0 | ~4 |
| Marketplace | 0 | ~3 | 0 | ~3 |
| **Total** | **~35** | **~19** | **~6** | **~60** |

The HTML build session's first milestone: get the **~35 approved** receivables / payables / reorder / internal / customer-service templates implemented in HTML (the email subset — ~20 templates). WhatsApp + SMS are text-only and don't need HTML, just submission to providers.

---

*End of spec. Next session: build HTML for the ~20 email templates listed in this document, following sections 7.1–7.6 for layout / dark mode / mobile / spam-trigger / accessibility. Hand back a `templates/` directory with `.html`, `.txt`, and `.preview.png` per entry.*
