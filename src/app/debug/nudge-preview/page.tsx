"use client";

/* ═══════════════════════════════════════════════════════════════
   /debug/nudge-preview — LOCAL preview of the "Turn on Auto-Reminders"
   operator nudge email, rendered with the SAME LIVE receivables the
   Outstanding (AR/AP) screen shows — so the numbers match Riko exactly.
   The "Send test email" button posts the rendered HTML to the local
   /api/dev/send-nudge route, which sends via YOUR SMTP (.env.local) —
   nothing goes through dev / the backend template.
   ═══════════════════════════════════════════════════════════════ */

import { useMemo, useState } from "react";
import { renderNudgeEmailHtml } from "@/lib/auto-reminder-nudge-email";
import { AUTO_REMINDER_NUDGE_TEMPLATE } from "@/lib/auto-reminder-nudge-dispatch";
import { useOutstandingData } from "@/lib/outstanding-live";
import { useLiveCompanyName } from "@/lib/live-data";
import { useAuth } from "@/lib/auth-context";
import { formatINR } from "@/lib/data";

export default function NudgePreviewPage() {
  // Live receivables — the exact rows the Outstanding screen renders.
  const { receivables, isLive, loading } = useOutstandingData();
  const companyName = useLiveCompanyName();
  const { user } = useAuth();

  // Same summarisation the nudge dispatcher uses: every party with an
  // outstanding balance (not only past-due), so counts/amount match the app.
  const summary = useMemo(() => {
    const outstanding = receivables.filter((r) => (r.amount ?? 0) > 0);
    return {
      count: outstanding.length,
      total: outstanding.reduce((s, r) => s + (r.amount || 0), 0),
      maxDays: outstanding.reduce((m, r) => Math.max(m, r.days || 0), 0),
    };
  }, [receivables]);

  const operatorName = user?.email ? user.email.split("@")[0] : "there";

  const html = renderNudgeEmailHtml({
    operatorName,
    overdueCount: summary.count,
    totalOutstanding: formatINR(summary.total),
    maxDaysOverdue: summary.maxDays,
    companyName: companyName || "your company",
    appBaseUrl: "/?tab=outstanding",
  });

  const subject = AUTO_REMINDER_NUDGE_TEMPLATE.subject.replaceAll(
    "{{overdueCount}}",
    String(summary.count),
  );

  const [to, setTo] = useState("intern@tekhne.nl");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const send = async () => {
    setSending(true);
    setResult(null);
    try {
      const res = await fetch("/api/dev/send-nudge", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ to, subject, html }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; messageId?: string };
      setResult(j.ok ? `✅ Sent to ${to} (id: ${j.messageId ?? "ok"})` : `❌ ${j.error ?? "Send failed."}`);
    } catch (e) {
      setResult(`❌ ${e instanceof Error ? e.message : "Network error."}`);
    } finally {
      setSending(false);
    }
  };

  const note = loading
    ? "Loading live receivables…"
    : !isLive
    ? "Not in live mode — sign in and pick a company to see real figures."
    : summary.count === 0
    ? "No outstanding parties for this company — the nudge wouldn't fire."
    : `Live data · ${summary.count} outstanding ${summary.count === 1 ? "party" : "parties"} · matches the AR/AP screen.`;

  return (
    <div style={{ minHeight: "100vh", background: "#f3f4f6" }}>
      <div
        style={{
          maxWidth: 640,
          margin: "0 auto",
          padding: "16px 16px 0",
          fontFamily: "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif",
        }}
      >
        <p style={{ fontSize: 12, color: "#6b7280", margin: "0 0 10px" }}>{note}</p>
        {/* Send control — uses the local /api/dev/send-nudge route + your SMTP. */}
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
          <input
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder="recipient@example.com"
            style={{
              flex: "1 1 220px",
              fontSize: 13,
              padding: "8px 10px",
              borderRadius: 8,
              border: "1px solid #d1d5db",
              background: "#fff",
              color: "#111827",
            }}
          />
          <button
            onClick={send}
            disabled={sending || !to}
            style={{
              fontSize: 13,
              fontWeight: 600,
              padding: "8px 16px",
              borderRadius: 8,
              border: "none",
              background: sending ? "#9ca3af" : "#12B76A",
              color: "#fff",
              cursor: sending ? "default" : "pointer",
            }}
          >
            {sending ? "Sending…" : "Send test email"}
          </button>
        </div>
        {result && (
          <p style={{ fontSize: 12, color: result.startsWith("✅") ? "#059669" : "#dc2626", margin: "0 0 10px" }}>
            {result}
          </p>
        )}
      </div>
      <div dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
