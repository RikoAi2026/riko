"use client";

/* ═══════════════════════════════════════════════════════════════
   LiveAutoReminderModal — the REAL (RDS-backed) per-party reminder
   toggle. Rendered by SetAutoReminderModal whenever the live gateway
   is up and a company is selected; otherwise the mock modal renders.

   Email-only on purpose (WhatsApp/SMS disabled end-to-end):
   - the toggle is LOCKED until an email is on file for the party
     ("unlock once an email is on file");
   - flipping it on writes party_reminder_settings (enabled=true,
     channels default to ['email']); the daily cron does the sending.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { X, Mail, CheckCircle2, Lock, Loader2, AlertTriangle, Check, Send } from "lucide-react";
import { useLiveReminder } from "@/lib/reminders-live";
import { useLiveCompanyName } from "@/lib/live-data";

/** Selectable reminder cadences (days between repeats). */
const FREQUENCY_OPTIONS = [1, 3, 7, 14, 30] as const;

interface Props {
  open: boolean;
  onClose: () => void;
  partyName: string;
  companyId: number;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function LiveAutoReminderModal({ open, onClose, partyName, companyId }: Props) {
  const r = useLiveReminder(companyId, partyName, open);
  const companyName = useLiveCompanyName();
  const [editingEmail, setEditingEmail] = useState(false);
  const [draftEmail, setDraftEmail] = useState("");
  const [sendNowMsg, setSendNowMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Reseed the email editor whenever the modal opens for a new party.
  useEffect(() => {
    if (open) {
      setEditingEmail(false);
      setDraftEmail("");
      setSendNowMsg(null);
    }
  }, [open, partyName]);

  const handleSendNow = async () => {
    setSendNowMsg(null);
    const res = await r.sendNow({ companyName });
    setSendNowMsg(
      res.ok
        ? { ok: true, text: `Sent to ${r.email} ✓` }
        : { ok: false, text: res.error ?? "Couldn't send right now." },
    );
  };

  const hasEmail = !!r.email;
  const showEmailInput = editingEmail || (r.ready && !hasEmail);
  const draftValid = EMAIL_RE.test(draftEmail.trim());
  const cadence = `every ${r.frequencyDays}d after due`;

  const handleSaveEmail = async () => {
    if (!draftValid) return;
    await r.saveEmail(draftEmail);
    setEditingEmail(false);
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-[80]"
            style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(2px)" }}
            onClick={onClose}
          />
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="fixed inset-0 z-[90] flex items-center justify-center p-4 pointer-events-none"
          >
            <div
              className="w-full max-w-md rounded-lg overflow-hidden pointer-events-auto flex flex-col"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border)",
                boxShadow: "0 24px 60px rgba(0,0,0,0.5)",
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div
                className="px-5 py-3 flex items-start justify-between gap-3"
                style={{ borderBottom: "1px solid var(--border)" }}
              >
                <div className="min-w-0">
                  <h3 className="text-sm font-bold truncate" style={{ color: "var(--text-1)" }}>
                    {partyName}
                  </h3>
                  <p className="text-[12px] mt-0.5" style={{ color: "var(--text-4)" }}>
                    Email payment reminder · {cadence}
                  </p>
                </div>
                <button
                  onClick={onClose}
                  className="p-1.5 rounded-md cursor-pointer flex-shrink-0"
                  style={{ color: "var(--text-3)" }}
                  aria-label="Close"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Body */}
              <div className="px-5 py-4 flex flex-col gap-4">
                {r.loading && !r.ready ? (
                  <div className="flex items-center gap-2 py-4 justify-center" style={{ color: "var(--text-4)" }}>
                    <Loader2 size={14} className="animate-spin" />
                    <span className="text-[12px]">Loading reminder settings…</span>
                  </div>
                ) : (
                  <>
                    {r.error && (
                      <div
                        className="flex items-start gap-2 px-3 py-2 rounded-md"
                        style={{
                          background: "color-mix(in srgb, var(--red) 8%, var(--bg-primary))",
                          border: "1px solid color-mix(in srgb, var(--red) 25%, var(--border))",
                        }}
                      >
                        <AlertTriangle size={13} style={{ color: "var(--red)", flexShrink: 0, marginTop: 1 }} />
                        <p className="text-[12px]" style={{ color: "var(--text-2)" }}>{r.error}</p>
                      </div>
                    )}

                    {/* Contact email */}
                    <div>
                      <p
                        className="text-[12px] uppercase tracking-wider font-semibold mb-1.5"
                        style={{ color: "var(--text-4)" }}
                      >
                        Reminder email
                      </p>
                      {!showEmailInput ? (
                        <div
                          className="rounded-md p-2.5 flex items-center justify-between gap-2"
                          style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Mail size={12} style={{ color: "var(--text-4)", flexShrink: 0 }} />
                            <p className="text-[12px] truncate" style={{ color: "var(--text-2)" }}>
                              {r.email}
                            </p>
                          </div>
                          <button
                            onClick={() => {
                              setDraftEmail(r.email ?? "");
                              setEditingEmail(true);
                            }}
                            className="text-[12px] font-semibold cursor-pointer hover:underline flex-shrink-0"
                            style={{ color: "var(--blue)" }}
                          >
                            Change
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center gap-2">
                            <input
                              type="email"
                              inputMode="email"
                              autoFocus
                              placeholder="customer@company.com"
                              value={draftEmail}
                              onChange={(e) => setDraftEmail(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") void handleSaveEmail();
                              }}
                              className="flex-1 text-[12px] px-2.5 py-1.5 rounded-md"
                              style={{
                                background: "var(--bg-surface)",
                                color: "var(--text-1)",
                                border: "1px solid var(--border)",
                              }}
                            />
                            <button
                              onClick={handleSaveEmail}
                              disabled={!draftValid || r.saving}
                              className="text-[12px] font-semibold px-3 py-1.5 rounded-md cursor-pointer flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                              style={{ background: "var(--blue)", color: "#fff" }}
                            >
                              {r.saving ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />}
                              Save
                            </button>
                          </div>
                          <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
                            Riko sends the reminder to this address. Saved to the party&apos;s contact in Tally-linked records.
                          </p>
                        </div>
                      )}
                    </div>

                    {/* The toggle — locked until an email is on file. */}
                    <div
                      className="flex items-center justify-between gap-3 px-3 py-3 rounded-md"
                      style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}
                    >
                      <div className="min-w-0 flex-1">
                        <p
                          className="text-[12px] font-semibold flex items-center gap-1.5"
                          style={{ color: hasEmail ? "var(--text-1)" : "var(--text-4)" }}
                        >
                          {!hasEmail && <Lock size={11} />}
                          Auto-reminder · Email
                        </p>
                        <p className="text-[12px] mt-0.5" style={{ color: "var(--text-4)" }}>
                          {!hasEmail
                            ? "Add an email above to switch this on"
                            : r.enabled
                            ? `On · emails ${partyName.length > 18 ? "the party" : partyName} ${cadence}`
                            : `Off · would email ${cadence}`}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={r.enabled}
                        aria-label={r.enabled ? "Turn off auto-reminders" : "Turn on auto-reminders"}
                        disabled={!hasEmail || r.saving}
                        onClick={() => void r.setEnabled(!r.enabled)}
                        className="relative inline-flex h-6 w-11 items-center rounded-full transition-colors flex-shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                        style={{
                          background: r.enabled ? "var(--green)" : "var(--bg-hover)",
                          border: `1px solid ${
                            r.enabled ? "color-mix(in srgb, var(--green) 60%, transparent)" : "var(--border)"
                          }`,
                          cursor: !hasEmail ? "not-allowed" : "pointer",
                        }}
                      >
                        <motion.span
                          className="inline-block h-4 w-4 rounded-full shadow-md"
                          style={{ background: "#fff" }}
                          animate={{ x: r.enabled ? 22 : 2 }}
                          transition={{ type: "spring", stiffness: 500, damping: 30 }}
                        />
                      </button>
                    </div>

                    {/* Reminder frequency — how often the reminder repeats.
                        Persists immediately; disabled until an email is on file. */}
                    <div>
                      <p
                        className="text-[12px] uppercase tracking-wider font-semibold mb-1.5"
                        style={{ color: "var(--text-4)" }}
                      >
                        Repeat every
                      </p>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {FREQUENCY_OPTIONS.map((days) => {
                          const active = r.frequencyDays === days;
                          return (
                            <button
                              key={days}
                              type="button"
                              disabled={!hasEmail || r.saving}
                              onClick={() => void r.setFrequency(days)}
                              className="text-[12px] font-semibold px-3 py-1.5 rounded-md cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              style={{
                                background: active ? "color-mix(in srgb, var(--green) 14%, transparent)" : "var(--bg-primary)",
                                color: active ? "var(--green)" : "var(--text-3)",
                                border: `1px solid ${active ? "color-mix(in srgb, var(--green) 45%, transparent)" : "var(--border)"}`,
                              }}
                            >
                              {days === 1 ? "Daily" : `${days} days`}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Send now — a manual, immediate reminder outside the
                        scheduled cadence. Needs an email on file (same lock
                        as the toggle); works whether or not auto-reminder
                        is switched on. */}
                    <button
                      type="button"
                      onClick={handleSendNow}
                      disabled={!hasEmail || r.sendingNow}
                      className="flex items-center justify-center gap-1.5 text-[12px] font-semibold px-3 py-2 rounded-md cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-1)" }}
                    >
                      {r.sendingNow ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
                      {r.sendingNow ? "Sending…" : "Send email now"}
                    </button>
                    {sendNowMsg && (
                      <p
                        className="text-[12px] -mt-2"
                        style={{ color: sendNowMsg.ok ? "var(--green)" : "var(--red)" }}
                      >
                        {sendNowMsg.text}
                      </p>
                    )}

                    {/* Sent history (if any) */}
                    {r.sentCount > 0 && (
                      <div className="flex items-center gap-2" style={{ color: "var(--text-4)" }}>
                        <CheckCircle2 size={12} style={{ color: "var(--green)" }} />
                        <p className="text-[12px]">
                          {r.sentCount} reminder{r.sentCount === 1 ? "" : "s"} sent
                          {r.lastSentAt ? ` · last ${new Date(r.lastSentAt).toLocaleDateString("en-IN")}` : ""}
                        </p>
                      </div>
                    )}

                    <p
                      className="text-[12px] leading-relaxed italic"
                      style={{ color: "var(--text-4)" }}
                    >
                      Riko emails a polite payment reminder, then again {cadence} until it&apos;s
                      paid. WhatsApp &amp; SMS are off for now.
                    </p>
                  </>
                )}
              </div>

              {/* Footer */}
              <div
                className="px-5 py-3 flex items-center justify-end gap-2"
                style={{ borderTop: "1px solid var(--border)" }}
              >
                <button
                  onClick={onClose}
                  className="text-[12px] font-semibold px-4 py-2 rounded-md cursor-pointer"
                  style={{ background: "var(--green)", color: "#fff" }}
                >
                  Done
                </button>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
