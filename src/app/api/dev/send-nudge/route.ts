/* ═══════════════════════════════════════════════════════════════
   /api/dev/send-nudge — LOCAL-ONLY email sender for testing the
   "Turn on Auto-Reminders" nudge template on your own machine.

   Why this exists: the live send path (/api/riko/reminders/send-batch)
   is a proxy to the DEPLOYED backend, which renders a FIXED MSG91
   template (the old dunning email) — it can't send our new template.
   This route lets the local app send the new template's HTML directly
   via YOUR SMTP, so nothing is pushed to dev and no backend template is
   needed.

   Setup — add these to .env.local (NEVER committed), then restart
   `next dev` so they load:
     SMTP_HOST=smtp.gmail.com
     SMTP_PORT=465
     SMTP_SECURE=true
     SMTP_USER=you@yourdomain.com
     SMTP_PASS=your-app-password        # e.g. a Google App Password
     SMTP_FROM="Riko <you@yourdomain.com>"

   The route only reads process.env — it never logs or returns the
   password. Disabled entirely in a production build.
   ═══════════════════════════════════════════════════════════════ */

import { NextResponse } from "next/server";
import nodemailer from "nodemailer";

export const runtime = "nodejs";

interface SendBody {
  to?: string;
  subject?: string;
  html?: string;
}

export async function POST(req: Request) {
  // Dev-only. Never expose a mailer in a production build.
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ ok: false, error: "Disabled in production." }, { status: 403 });
  }

  const { to, subject, html } = (await req.json().catch(() => ({}))) as SendBody;
  if (!to || !html) {
    return NextResponse.json({ ok: false, error: "Missing `to` or `html`." }, { status: 400 });
  }

  const { SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, SMTP_FROM } = process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "SMTP is not configured. Add SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, SMTP_FROM to .env.local and restart `next dev`.",
      },
      { status: 400 },
    );
  }

  try {
    const transport = nodemailer.createTransport({
      host: SMTP_HOST,
      port: Number(SMTP_PORT ?? 465),
      secure: String(SMTP_SECURE ?? "true") === "true",
      auth: { user: SMTP_USER, pass: SMTP_PASS },
    });

    const info = await transport.sendMail({
      from: SMTP_FROM || SMTP_USER,
      to,
      subject: subject || "Turn on Auto-Reminders — Riko",
      html,
    });

    return NextResponse.json({ ok: true, messageId: info.messageId, accepted: info.accepted });
  } catch (e) {
    // Surface the SMTP error message (host/auth issues) but never the password.
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "SMTP send failed." },
      { status: 502 },
    );
  }
}
