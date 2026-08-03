"use client";

/* ═══════════════════════════════════════════════════════════════
   auto-reminder-nudge-dispatch — a WEEKLY email to the OPERATOR who
   has NOT turned on the Auto-Reminder feature, nudging them that Riko
   can chase overdue receivables for them automatically. The email's
   CTA links into the app's Outstanding tab (via the ?tab= deep link
   handled in app/page.tsx), so one tap lands them where they can flip
   auto-reminders on.

   Design mirrors followup-reminder-dispatch.ts EXACTLY (same
   NO-backend-changes constraint):
   - The auto-reminder master flag lives only in localStorage
     (useAutoReminderEnabled → `riko:auto-reminder-enabled`), so there
     is nothing server-side for a cron to read. We reuse the SAME
     client-triggered send path the auto-reminder "Send now" uses
     (POST /api/riko/reminders/send-batch → MSG91). No new table, RPC,
     or cron.
   - Fires only while the app is OPEN. There is no server scheduler;
     the cadence check runs in the browser on mount. If the operator
     doesn't open the app in a given week, the nudge goes out the next
     time they open it (once ≥ 7 days have passed since the last one).

   Gating — the nudge is sent only when ALL hold:
   - live company + a known operator email (mock mode has no email
     backend; send-batch 503s there),
   - auto-reminders are OFF (if they're already on, there's nothing to
     nudge — this is the whole point),
   - there is ≥ 1 receivable with an outstanding balance (matches the parties
     the Outstanding screen lists, not only those already past due).

   Cadence + dedup: a localStorage ledger (`riko:auto-reminder-nudge-
   emailed`) stores the last-sent timestamp per company, so the nudge
   goes out at most once every 7 days even across refreshes/re-mounts.

   Backend caveat (documented for honesty, same as the follow-up
   nudge): send-batch renders a fixed, pre-approved MSG91 template with
   party/amount/dueDate vars. The bespoke "turn on auto-reminders"
   wording in AUTO_REMINDER_NUDGE_TEMPLATE below is the SPEC for a new
   MSG91 template + send-batch variant; until that ships, the delivered
   body is the existing reminder template addressed to the operator.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useRef } from "react";
import { isSubscriptionLocked } from "./subscription-lock";
import { getValidIdToken } from "./auth-context";

/** localStorage ledger: { [companyId]: lastSentIso }. */
const SENT_KEY = "riko:auto-reminder-nudge-emailed";

/** Minimum gap between nudges to one company. */
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** The nudge's copy SPEC (subject / body / CTA), mirroring the email template
 *  at docs/email-templates/auto-reminder-nudge.html. Kept in one place so it can
 *  drive an in-app preview and serve as the exact spec for the backend MSG91
 *  template. `{{...}}` are the merge vars the template fills. The MOTIVE is to
 *  tell the operator the Auto-Reminder feature exists (it auto-chases unpaid
 *  parties) and link them into the app to switch it on — NOT to dun a party. */
export const AUTO_REMINDER_NUDGE_TEMPLATE = {
  subject: "Turn on Auto-Reminders — Riko can chase your {{overdueCount}} unpaid parties for you",
  bodyLines: [
    "Hi {{operatorName}},",
    "You have {{overdueCount}} parties with unpaid bills totalling {{totalOutstanding}} — the oldest is {{maxDaysOverdue}} days overdue. Right now you're chasing them by hand.",
    "Riko has an Auto-Reminder feature that automatically sends polite payment reminders to the parties who haven't paid — on a schedule you control — so you never have to remember to follow up. You can switch it on in the app in one tap.",
  ],
  ctaLabel: "Set up Auto-Reminders",
} as const;

/** The subset of a receivable row this dispatcher needs. Matches the
 *  live-or-mock `Receivable` shape used by the Outstanding screen. */
export interface NudgeDispatchRow {
  name: string;
  amount: number;
  days: number;
}

export interface AutoReminderNudgeArgs {
  /** Live company id (0 in mock mode → dispatcher is inert). */
  companyId: number;
  /** For the email's "on behalf of" line; optional. */
  companyName?: string;
  /** The signed-in operator's own email — the recipient. */
  userEmail?: string;
  /** Whether the Auto-Reminder master toggle is ON. When true the nudge is
   *  suppressed — they've already enabled the feature. */
  autoReminderEnabled: boolean;
  /** Live-or-mock receivables (the screen's `RECEIVABLES`). */
  receivables: NudgeDispatchRow[];
}

function readSent(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(SENT_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

function persistSent(map: Record<string, string>): void {
  try {
    window.localStorage.setItem(SENT_KEY, JSON.stringify(map));
  } catch {
    /* private mode / quota — in-memory dedup within this session still holds */
  }
}

/**
 * Weekly "turn on Auto-Reminders" nudge to the operator. Inert unless live +
 * identified + auto-reminders OFF + there's something overdue, and then at
 * most once every 7 days. Reuses the existing send-batch route; the CTA link
 * deep-links into the Outstanding tab.
 */
export function useAutoReminderNudgeDispatch({
  companyId,
  companyName,
  userEmail,
  autoReminderEnabled,
  receivables,
}: AutoReminderNudgeArgs): void {
  // Guards the send from overlapping itself while awaits are in flight
  // (the effect can re-run before the ledger persists).
  const runningRef = useRef(false);

  useEffect(() => {
    // Live + identified only — mock mode has no email backend (send-batch 503s).
    if (!(companyId > 0) || !userEmail) return;
    // Subscription lapsed → no automatic emails of any kind.
    if (isSubscriptionLocked()) return;
    // If auto-reminders are already on, there is nothing to nudge.
    if (autoReminderEnabled) return;
    if (runningRef.current) return;

    // Any party with an outstanding balance is worth an auto-reminder — match
    // exactly what the Outstanding screen lists (it shows every unpaid party,
    // not only those already past due), so the email's counts/amount line up
    // with what the operator sees in the app.
    const outstanding = receivables.filter((r) => (r.amount ?? 0) > 0);
    if (outstanding.length === 0) return;

    // Weekly cadence: skip if we nudged this company within the last 7 days.
    const sent = readSent();
    const key = String(companyId);
    const last = sent[key] ? Date.parse(sent[key]) : NaN;
    if (!Number.isNaN(last) && Date.now() - last < WEEK_MS) return;

    // Summarise the outstanding book into the single row the send-batch template
    // expects: the largest debtor as the headline party, the total as the
    // amount, the worst age as daysOverdue, and the party count.
    const top = [...outstanding].sort((a, b) => b.amount - a.amount)[0];
    const totalOverdue = outstanding.reduce((s, r) => s + (r.amount || 0), 0);
    const maxDaysOverdue = outstanding.reduce((m, r) => Math.max(m, r.days || 0), 0);

    runningRef.current = true;
    void (async () => {
      try {
        const token = await getValidIdToken().catch(() => null);
        const headers: Record<string, string> = { "content-type": "application/json" };
        if (token) headers["x-riko-token"] = token;

        const origin = typeof window !== "undefined" ? window.location.origin : "";
        const res = await fetch("/api/riko/reminders/send-batch", {
          method: "POST",
          headers,
          body: JSON.stringify({
            // Recipient is the OPERATOR — this is a "turn on auto-reminders"
            // nudge to the signed-in user, not a message to the customer.
            recipients: [
              {
                email: userEmail,
                partyName: top?.name ?? "your customers",
                amount: Math.abs(totalOverdue) || 0,
                invoiceNo: "Multiple",
                daysOverdue: maxDaysOverdue,
                // Party count — forward-compat for the new operator-nudge
                // template ({{overdueCount}}); ignored by the current backend.
                overdueCount: outstanding.length,
              },
            ],
            channels: ["email"],
            companyId,
            companyName: companyName ?? "",
            tone: "standard",
            // ORIGIN ONLY — must not carry a query string. The backend builds the
            // party statement link as `${appBaseUrl}/shared/${token}`, so passing
            // "…/?tab=outstanding" here produced "…/?tab=outstanding/shared/<token>"
            // — a malformed URL, which is why the emailed button opened a blank
            // page. The nudge's own destination travels separately as `appLink`.
            appBaseUrl: origin || undefined,
            /* ── Fields the operator-nudge template needs ──────────────────
               The deployed backend renders a FIXED dunning template and ignores
               everything below, so the delivered body is still the old reminder
               email. They are sent now so that the moment the backend learns to
               branch on `kind` (see docs/email-templates/auto-reminder-nudge.html)
               dev renders the real nudge with no further frontend change. */
            kind: "auto-reminder-nudge",
            appLink: origin ? `${origin}/?tab=outstanding` : undefined,
            nudge: {
              operatorName: (userEmail ?? "").split("@")[0] || "there",
              overdueCount: outstanding.length,
              totalOutstanding: Math.abs(totalOverdue) || 0,
              maxDaysOverdue,
              companyName: companyName ?? "",
            },
          }),
        });
        const j = (await res.json().catch(() => ({}))) as {
          success?: boolean;
          summary?: { sent?: number };
        };
        if (res.ok && j.success !== false && (j.summary?.sent ?? 0) >= 1) {
          sent[key] = new Date().toISOString();
          persistSent(sent);
        }
        // A non-send (503 mock / transient) is left unmarked so it retries on
        // the next mount once still eligible.
      } catch {
        /* network hiccup — leave unmarked, retry next mount */
      } finally {
        runningRef.current = false;
      }
    })();
  }, [companyId, companyName, userEmail, autoReminderEnabled, receivables]);
}
