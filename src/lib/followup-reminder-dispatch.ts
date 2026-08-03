"use client";

/* ═══════════════════════════════════════════════════════════════
   followup-reminder-dispatch — email the OPERATOR a day before a
   receivable's "Next follow-up" date, so they remember to contact
   the customer.

   Design constraint: NO backend/DB changes. The follow-up date lives
   only in localStorage (usePartyFollowUpMap → `riko:party-followup`),
   so there is nothing server-side for a cron to read. Instead we reuse
   the SAME client-triggered send path the auto-reminder "Send now" uses
   (reminders-live.ts sendNow → POST /api/riko/reminders/send-batch →
   MSG91). No new table, no new RPC, no cron.

   Consequences of that constraint (by design, documented for honesty):
   - Fires only while the app is OPEN. There is no server scheduler; the
     due-date check runs in the browser on mount. If the operator does
     not open the app on the day-before, the mail goes out the next time
     they open it while the follow-up is still due (date === tomorrow).
   - Uses the existing approved MSG91 reminder template (send-batch is
     locked to MSG91_EMAIL_TEMPLATE_ID with party/amount/dueDate vars),
     addressed to the operator's own inbox. A bespoke "contact your
     customer" wording would need a new backend template/route.

   Dedup: a localStorage ledger (`riko:followup-emailed`) keyed by
   company|party|date makes sure one due date emails at most once, even
   across refreshes and re-mounts.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useRef } from "react";
import { isSubscriptionLocked } from "./subscription-lock";
import { getValidIdToken } from "./auth-context";
import { resolveFollowUp, type PartyFollowUpMap } from "./use-party-followup";

/** localStorage ledger of already-sent follow-up nudges. */
const SENT_KEY = "riko:followup-emailed";

/** The subset of a receivable row this dispatcher needs. Matches the
 *  live-or-mock `Receivable` shape used by the Outstanding screen. */
export interface FollowUpDispatchRow {
  name: string;
  amount: number;
  days: number;
  nextFollowUpDate?: string;
  remark?: string;
}

export interface FollowUpDispatchArgs {
  /** Live company id (0 in mock mode → dispatcher is inert). */
  companyId: number;
  /** For the email's "on behalf of" line; optional. */
  companyName?: string;
  /** The signed-in operator's own email — the recipient. */
  userEmail?: string;
  /** Live-or-mock receivables (the screen's `RECEIVABLES`). */
  receivables: FollowUpDispatchRow[];
  /** localStorage follow-up overrides (usePartyFollowUpMap). */
  followUpMap: PartyFollowUpMap;
}

/** yyyy-mm-dd `days` from today, local time (no UTC drift) — mirrors the
 *  FollowUpModal's date math so comparisons line up exactly. */
function isoOffsetDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function readSent(): Record<string, boolean> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(SENT_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

function persistSent(map: Record<string, boolean>): void {
  try {
    window.localStorage.setItem(SENT_KEY, JSON.stringify(map));
  } catch {
    /* private mode / quota — in-memory dedup within this session still holds */
  }
}

/**
 * Watch the receivables + follow-up overrides and, when a party's
 * effective follow-up date is TOMORROW (a day before), email the operator
 * once via the existing send-batch route. Inert in mock mode or when the
 * operator's email is unknown.
 */
export function useFollowUpDueDispatch({
  companyId,
  companyName,
  userEmail,
  receivables,
  followUpMap,
}: FollowUpDispatchArgs): void {
  // Guards a send batch from overlapping itself while awaits are in flight
  // (the effect can re-run before markSent persists).
  const runningRef = useRef(false);

  useEffect(() => {
    // Live + identified only — mock mode has no email backend (send-batch 503s).
    if (!(companyId > 0) || !userEmail) return;
    // Subscription lapsed → no automatic emails of any kind.
    if (isSubscriptionLocked()) return;
    if (runningRef.current) return;

    const tomorrow = isoOffsetDays(1);
    const sent = readSent();

    const due = receivables
      .map((r) => {
        const fu = resolveFollowUp(
          { nextFollowUpDate: r.nextFollowUpDate, remark: r.remark },
          followUpMap[r.name],
        );
        return { r, date: fu.nextFollowUpDate };
      })
      .filter((x): x is { r: FollowUpDispatchRow; date: string } => x.date === tomorrow)
      .filter(({ r, date }) => !sent[`${companyId}|${r.name}|${date}`]);

    if (due.length === 0) return;

    runningRef.current = true;
    void (async () => {
      try {
        const token = await getValidIdToken().catch(() => null);
        const headers: Record<string, string> = { "content-type": "application/json" };
        if (token) headers["x-riko-token"] = token;

        for (const { r, date } of due) {
          try {
            const res = await fetch("/api/riko/reminders/send-batch", {
              method: "POST",
              headers,
              body: JSON.stringify({
                // Recipient is the OPERATOR, not the customer — this is a
                // "remember to follow up" nudge to the signed-in user.
                recipients: [
                  {
                    email: userEmail,
                    partyName: r.name,
                    amount: Math.abs(r.amount) || 0,
                    invoiceNo: "Multiple",
                    daysOverdue: r.days || 0,
                  },
                ],
                channels: ["email"],
                companyId,
                companyName: companyName ?? "",
                tone: "standard",
                appBaseUrl: typeof window !== "undefined" ? window.location.origin : undefined,
              }),
            });
            const j = (await res.json().catch(() => ({}))) as {
              success?: boolean;
              summary?: { sent?: number };
            };
            if (res.ok && j.success !== false && (j.summary?.sent ?? 0) >= 1) {
              sent[`${companyId}|${r.name}|${date}`] = true;
              persistSent(sent);
            }
            // A non-send (503 mock / transient) is left unmarked so it retries
            // on the next mount while still due.
          } catch {
            /* network hiccup — leave unmarked, retry next mount */
          }
        }
      } finally {
        runningRef.current = false;
      }
    })();
  }, [companyId, companyName, userEmail, receivables, followUpMap]);
}
