# Outstanding & reminders — AR/AP and getting paid

> Status: Living · Last verified: 2026-08-01 · Code: `src/components/screens/outstandings.tsx`,
> `src/lib/{outstanding-live,auto-reminder-nudge-dispatch,auto-reminder-nudge-email}.ts`,
> `src/app/shared/[token]/`, `docs/email-templates/auto-reminder-nudge.html`

## What it does

Receivables and payables from bill-wise Tally data: paginated party lists (15/page),
ageing, days-overdue, drill-down to bills. Payables exclude Purchase Orders from the
aggregate (and don't double-subtract them). Chat questions about "who owes me / overdue
bills" route to the bill-wise `overdue_bills` tooling, not raw ledger reads.

## Reminder machinery

- **Manual**: per-party reminder email ("Send email now") + selectable frequency; manual
  send no longer disables auto-reminders. Party 360's contact-card email is wired to the
  live reminder email.
- **Auto-reminder nudge**: fires **client-side on Outstanding mount**, once per 7 days
  per company, POSTs `/api/riko/reminders/send-batch` → backend MSG91 template → **real
  customer email**. The HTML template beside this doc tree
  (`docs/email-templates/auto-reminder-nudge.html`) is imported by the nudge libs — it is
  load-bearing code, not documentation.
- **Shared statement links**: `/shared/[token]` — a public, login-less party statement
  (token-gated aggregate with per-voucher fallback), each bill opening its full tax
  invoice; read-only on the public link. This is what reminder emails link to.

## Limitations

- **Nudge dedup is localStorage-only.** A cleared browser, incognito window, or second
  device re-sends real email. Known, flagged at launch; needs a server-side send ledger.
- Parties with no bill-wise data fall back to ledger balance on the shared statement —
  ageing detail is absent for them.
- WhatsApp reminders exist as a send path, but the Templates catalog behind richer comms
  is still mock ([features/compliance](compliance.md) neighborhood — dev-only).
- No auto-escalation ladder (gentle → firm); frequency is the only knob.
