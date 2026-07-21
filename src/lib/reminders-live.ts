"use client";

/* ═══════════════════════════════════════════════════════════════
   reminders-live — live (RDS-backed) per-party auto-reminder state.

   Email-only by design. The daily cron (riko-{env}-cron-payment-reminders)
   drains party_reminder_settings and sends via MSG91; this hook is the UI
   that enrolls a party + records the email the cron will send to.

   Four RPCs (allowlisted in the proxy, in the rpc-api catalog):
     get_party_reminder_settings(p_company_id)   → enrollment per party
     get_party_contacts(p_company_id)            → email/phone per party
     upsert_party_reminder_settings(...)         → enable/disable (WRITE)
     upsert_party_contact(...)                   → set email          (WRITE)

   channels are NOT sent — the SQL function defaults them to ['email'],
   and the backend is REMINDER_EMAIL_ONLY too, so WhatsApp/SMS stay off.
   ═══════════════════════════════════════════════════════════════ */

import { useCallback, useEffect, useState } from "react";
import { getValidIdToken } from "./auth-context";

interface Envelope {
  success?: boolean;
  data?: unknown;
  error?: { message?: string } | string;
}

async function callRpc<T = Record<string, unknown>>(
  fn: string,
  args: Record<string, unknown>,
): Promise<T[]> {
  const token = await getValidIdToken().catch(() => null);
  const r = await fetch(`/api/riko/rpc/${fn}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { "x-riko-token": token } : {}) },
    body: JSON.stringify(args),
  });
  const j = (await r.json()) as Envelope;
  if (!r.ok || j.success === false) {
    const msg = typeof j.error === "string" ? j.error : j.error?.message ?? `HTTP ${r.status}`;
    throw new Error(msg);
  }
  return (j.data as T[]) ?? [];
}

interface SettingsRow {
  party_name: string;
  enabled: boolean;
  reminder_frequency_days: number | null;
  first_reminder_offset_days: number | null;
  reminders_sent_count: number | null;
  last_sent_at: string | null;
}
interface ContactRow {
  party_name: string;
  email: string | null;
  phone: string | null;
}

export interface LiveReminder {
  /** true once a successful load has populated state for this party. */
  ready: boolean;
  loading: boolean;
  saving: boolean;
  enabled: boolean;
  email: string | null;
  sentCount: number;
  lastSentAt: string | null;
  error: string | null;
  /** Persist an email for the party (unlocks enabling). */
  saveEmail: (email: string) => Promise<void>;
  /** Enable/disable the daily reminder for the party. */
  setEnabled: (next: boolean) => Promise<void>;
  reload: () => Promise<void>;
}

const DEFAULT_OFFSET_DAYS = 0; // first nudge the day it goes overdue
const DEFAULT_FREQUENCY_DAYS = 7; // then weekly until paid

/** Fired after a successful enable/disable write so any surface showing the
 *  aggregate enrollment set (e.g. the Outstanding table's green pills) can
 *  refetch and reflect the change immediately. */
const LIVE_REMINDER_EVENT = "riko:live-reminder-changed";

/**
 * Live per-party reminder enrollment. companyId 0 or empty partyName → inert
 * (caller decides whether to fall back to the mock). Loads on `open`.
 */
export function useLiveReminder(
  companyId: number,
  partyName: string,
  open: boolean,
): LiveReminder {
  const active = companyId > 0 && !!partyName;
  const [st, setSt] = useState<Omit<LiveReminder, "saveEmail" | "setEnabled" | "reload">>({
    ready: false,
    loading: false,
    saving: false,
    enabled: false,
    email: null,
    sentCount: 0,
    lastSentAt: null,
    error: null,
  });

  const reload = useCallback(async () => {
    if (!active) return;
    setSt((s) => ({ ...s, loading: true, error: null }));
    try {
      const [settings, contacts] = await Promise.all([
        callRpc<SettingsRow>("get_party_reminder_settings", { p_company_id: companyId }),
        callRpc<ContactRow>("get_party_contacts", { p_company_id: companyId }),
      ]);
      const s = settings.find((r) => r.party_name === partyName);
      const c = contacts.find((r) => r.party_name === partyName);
      setSt({
        ready: true,
        loading: false,
        saving: false,
        enabled: !!s?.enabled,
        email: c?.email ?? null,
        sentCount: s?.reminders_sent_count ?? 0,
        lastSentAt: s?.last_sent_at ?? null,
        error: null,
      });
    } catch (e) {
      setSt((s) => ({
        ...s,
        loading: false,
        error: e instanceof Error ? e.message : "Could not load reminder settings",
      }));
    }
  }, [active, companyId, partyName]);

  useEffect(() => {
    if (open && active) void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active, companyId, partyName]);

  const saveEmail = useCallback(
    async (email: string) => {
      if (!active) return;
      setSt((s) => ({ ...s, saving: true, error: null }));
      try {
        await callRpc("upsert_party_contact", {
          p_company_id: companyId,
          p_party_name: partyName,
          p_email: email.trim(),
        });
        setSt((s) => ({ ...s, saving: false, email: email.trim() }));
      } catch (e) {
        setSt((s) => ({
          ...s,
          saving: false,
          error: e instanceof Error ? e.message : "Could not save email",
        }));
      }
    },
    [active, companyId, partyName],
  );

  const setEnabled = useCallback(
    async (next: boolean) => {
      if (!active) return;
      setSt((s) => ({ ...s, enabled: next, saving: true, error: null })); // optimistic
      try {
        await callRpc("upsert_party_reminder_settings", {
          p_company_id: companyId,
          p_party_name: partyName,
          p_enabled: next,
          p_first_reminder_offset_days: DEFAULT_OFFSET_DAYS,
          p_reminder_frequency_days: DEFAULT_FREQUENCY_DAYS,
        });
        setSt((s) => ({ ...s, saving: false }));
        // Tell the aggregate enrollment set (Outstanding green pills) to refetch.
        try {
          window.dispatchEvent(
            new CustomEvent(LIVE_REMINDER_EVENT, { detail: { partyName, enabled: next } }),
          );
        } catch {
          /* no window (SSR) — nothing to notify */
        }
      } catch (e) {
        setSt((s) => ({
          ...s,
          enabled: !next, // revert
          saving: false,
          error: e instanceof Error ? e.message : "Could not save",
        }));
      }
    },
    [active, companyId, partyName],
  );

  return { ...st, saveEmail, setEnabled, reload };
}

export const REMINDER_CADENCE_LABEL = `every ${DEFAULT_FREQUENCY_DAYS}d after due`;

/** Company-wide set of party names with auto-reminders ENABLED in the books
 *  (party_reminder_settings). Read once for surfaces that render many parties
 *  (the Outstanding receivables table) so each row can show a green "on" pill
 *  without a per-row fetch. Refetches when any modal flips a party via the
 *  LIVE_REMINDER_EVENT, so the table reflects the change the moment it's saved.
 *  companyId 0 → empty set (mock mode; caller uses the local enrollment map). */
export function useLiveReminderEnabledSet(companyId: number): Set<string> {
  const [names, setNames] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    if (!(companyId > 0)) {
      setNames(new Set());
      return;
    }
    try {
      const rows = await callRpc<SettingsRow>("get_party_reminder_settings", {
        p_company_id: companyId,
      });
      setNames(new Set(rows.filter((r) => r.enabled).map((r) => r.party_name)));
    } catch {
      /* leave the last-known set in place on a transient error */
    }
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live-update when a party is toggled anywhere (SetAutoReminderModal).
  useEffect(() => {
    const handler = () => void load();
    window.addEventListener(LIVE_REMINDER_EVENT, handler);
    return () => window.removeEventListener(LIVE_REMINDER_EVENT, handler);
  }, [load]);

  return names;
}
