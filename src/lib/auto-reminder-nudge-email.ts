/* ═══════════════════════════════════════════════════════════════
   auto-reminder-nudge-email — the SINGLE SOURCE OF TRUTH for the
   "Turn on Auto-Reminders" operator nudge email.

   `NUDGE_EMAIL_TEMPLATE_HTML` is the merge-variable template ({{...}})
   — this is exactly what the backend MSG91 template should contain
   (kept in sync with docs/email-templates/auto-reminder-nudge.html).
   `renderNudgeEmailHtml(vars)` fills it with real values so the app
   can render a pixel-accurate LOCAL preview (see /debug/nudge-preview)
   without any backend — nothing here sends mail.

   PURPOSE of the email: tell the RIKO USER (operator) that unpaid
   parties exist and that Riko's Auto-Reminder feature can chase them
   automatically, then deep-link them into the Outstanding tab
   (?tab=outstanding) to switch it on. It is NOT a dunning message to a
   party.
   ═══════════════════════════════════════════════════════════════ */

export interface NudgeEmailVars {
  /** Operator's first name (falls back to "there"). */
  operatorName: string;
  /** Number of parties with unpaid bills. */
  overdueCount: string | number;
  /** Total overdue amount, pre-formatted (e.g. "₹13,49,016"). */
  totalOutstanding: string;
  /** Oldest overdue age in days. */
  maxDaysOverdue: string | number;
  /** Company the books belong to. */
  companyName: string;
  /** CTA href — MUST include ?tab=outstanding so it opens the Outstanding tab. */
  appBaseUrl: string;
}

/** The merge-variable template. Backend MSG91 template should match this. */
export const NUDGE_EMAIL_TEMPLATE_HTML = `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;margin:0;padding:24px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <tr>
    <td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.08);">
        <tr>
          <td style="background:linear-gradient(135deg,#12B76A 0%,#0F9D6A 100%);padding:28px 32px;text-align:center;">
            <div style="color:#ffffff;font-size:22px;font-weight:700;letter-spacing:0.2px;">Riko</div>
            <div style="color:rgba(255,255,255,0.9);font-size:13px;margin-top:4px;">Auto-Reminders</div>
          </td>
        </tr>
        <tr>
          <td style="padding:32px;">
            <p style="font-size:16px;color:#111827;margin:0 0 16px;">Hi <strong>{{operatorName}}</strong>,</p>
            <p style="font-size:14px;line-height:1.6;color:#374151;margin:0 0 16px;">
              You have <strong>{{overdueCount}} parties</strong> with unpaid bills totalling
              <strong>{{totalOutstanding}}</strong> — the oldest is <strong>{{maxDaysOverdue}} days</strong> overdue.
              Right now you're chasing them by hand.
            </p>
            <p style="font-size:14px;line-height:1.6;color:#374151;margin:0 0 20px;">
              Riko has an <strong>Auto-Reminder</strong> feature that automatically sends polite payment
              reminders to the parties who haven't paid — on a schedule you control — so you never have to
              remember to follow up. You can switch it on in the app in one tap.
            </p>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;margin:0 0 24px;">
              <tr>
                <td style="padding:16px 20px;">
                  <div style="font-size:11px;letter-spacing:0.6px;text-transform:uppercase;color:#059669;font-weight:600;margin-bottom:10px;">Outstanding summary</div>
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                    <tr>
                      <td width="42%" style="vertical-align:top;padding-right:12px;">
                        <div style="font-size:12px;color:#6b7280;">Total outstanding</div>
                        <div style="font-size:20px;font-weight:700;color:#111827;">{{totalOutstanding}}</div>
                      </td>
                      <td width="29%" style="vertical-align:top;text-align:center;padding:0 8px;">
                        <div style="font-size:12px;color:#6b7280;">Parties</div>
                        <div style="font-size:20px;font-weight:700;color:#111827;">{{overdueCount}}</div>
                      </td>
                      <td width="29%" style="vertical-align:top;text-align:right;padding-left:12px;">
                        <div style="font-size:12px;color:#6b7280;">Oldest overdue</div>
                        <div style="font-size:20px;font-weight:700;color:#dc2626;">{{maxDaysOverdue}}d</div>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
              <tr>
                <td align="center">
                  <a href="{{appBaseUrl}}" style="display:inline-block;background:#12B76A;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:14px 32px;border-radius:8px;">Set up Auto-Reminders &rarr;</a>
                  <div style="font-size:12px;color:#9ca3af;margin-top:12px;">Opens your Outstanding list in Riko — turn Auto-Reminders on from there.</div>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:20px 32px;border-top:1px solid #e5e7eb;text-align:center;">
            <div style="font-size:12px;color:#9ca3af;">You're receiving this because Auto-Reminders are off for</div>
            <div style="font-size:13px;color:#6b7280;font-weight:600;margin-top:2px;">{{companyName}}</div>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>`;

/** Minimal HTML-escape for values interpolated into the template. */
function esc(v: string | number): string {
  return String(v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Fill the template with real values → complete email HTML. */
export function renderNudgeEmailHtml(vars: NudgeEmailVars): string {
  return NUDGE_EMAIL_TEMPLATE_HTML
    .replaceAll("{{operatorName}}", esc(vars.operatorName))
    .replaceAll("{{overdueCount}}", esc(vars.overdueCount))
    .replaceAll("{{totalOutstanding}}", esc(vars.totalOutstanding))
    .replaceAll("{{maxDaysOverdue}}", esc(vars.maxDaysOverdue))
    .replaceAll("{{companyName}}", esc(vars.companyName))
    // appBaseUrl is a URL attribute value — escape quotes only, keep the URL.
    .replaceAll("{{appBaseUrl}}", esc(vars.appBaseUrl));
}
