/* ═══════════════════════════════════════════════════════════════
   /api/dev/send-email — LOCAL-ONLY MSG91 email sender, for testing a
   template you created in the MSG91 Email dashboard (e.g. id 61954)
   on your own machine.

   Why this exists: the live email path (/api/riko/reminders/send-batch)
   is a proxy to the DEPLOYED backend, which is locked to a FIXED
   MSG91_EMAIL_TEMPLATE_ID — it can't exercise a brand-new template. And
   the SMS-capable Lambdas sit in private subnets with no NAT, so they
   can't reach control.msg91.com anyway. Your laptop CAN, so this route
   performs the same MSG91 email call the backend would — letting you
   confirm the template is registered and see it render end-to-end with
   no backend deploy.

   It mirrors the shape of /api/dev/otp:
     POST https://control.msg91.com/api/v5/email/send
     headers: { authkey }
     body: { recipients:[{ to:[{email,name}], variables }], from, domain, template_id }

   MSG91's own response is the source of truth: if the template_id is not
   registered / not active on your account, MSG91 rejects the send and we
   surface that message verbatim — which is exactly the "is 61954
   registered?" check.

   Setup — add to .env.local (NEVER committed), then restart `next dev`:
     MSG91_AUTH_KEY=<your msg91 authkey>
     MSG91_EMAIL_DOMAIN=<your VERIFIED sending domain, e.g. mail.rikoai.in>
     MSG91_EMAIL_FROM=<from address on that domain, e.g. no-reply@mail.rikoai.in>
     MSG91_EMAIL_TEMPLATE_ID=61954        # optional; the request body can override

   The route only reads process.env — it never logs or returns the key.
   Disabled entirely in a production build.
   ═══════════════════════════════════════════════════════════════ */

import { NextResponse } from "next/server";

export const runtime = "nodejs";

interface Body {
  /** Recipient email — where the test goes. */
  to?: string;
  /** Recipient display name (optional). */
  name?: string;
  /** Merge variables the template expects, e.g. { company_name: "Riko" }. */
  variables?: Record<string, string | number>;
  /** Override the env template id for a one-off test. */
  templateId?: string | number;
}

export async function POST(req: Request) {
  // Dev-only. Never expose a mailer in a production build.
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ ok: false, error: "Disabled in production." }, { status: 403 });
  }

  const { to, name, variables, templateId } = (await req.json().catch(() => ({}))) as Body;

  const authKey = process.env.MSG91_AUTH_KEY;
  const domain = process.env.MSG91_EMAIL_DOMAIN;
  const from = process.env.MSG91_EMAIL_FROM || (domain ? `no-reply@${domain}` : undefined);
  const template = String(templateId ?? process.env.MSG91_EMAIL_TEMPLATE_ID ?? "").trim();

  if (!authKey || !domain) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "MSG91 email not configured. Add MSG91_AUTH_KEY and MSG91_EMAIL_DOMAIN (+ optional MSG91_EMAIL_FROM, MSG91_EMAIL_TEMPLATE_ID) to .env.local and restart `next dev`.",
      },
      { status: 400 },
    );
  }
  if (!template) {
    return NextResponse.json(
      { ok: false, error: "No template id — set MSG91_EMAIL_TEMPLATE_ID in .env.local or pass `templateId` in the body." },
      { status: 400 },
    );
  }
  if (!to) {
    return NextResponse.json({ ok: false, error: "Missing `to` (recipient email)." }, { status: 400 });
  }

  const payload = {
    recipients: [{ to: [{ email: to, name: name || to }], variables: variables ?? {} }],
    from: { email: from },
    domain,
    template_id: template,
  };

  try {
    const r = await fetch("https://control.msg91.com/api/v5/email/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", authkey: authKey },
      body: JSON.stringify(payload),
    });
    const text = await r.text();
    let parsed: { status?: string; message?: string; hasError?: boolean } = {};
    try {
      parsed = JSON.parse(text) as typeof parsed;
    } catch {
      /* non-JSON body — fall through and surface the raw text */
    }
    // MSG91 signals failure via non-2xx OR a body-level error flag.
    const failed = !r.ok || parsed.hasError === true || (parsed.status && parsed.status !== "success");
    if (failed) {
      // Surface MSG91's own message (template not registered / not active,
      // unverified domain, low balance…) — that IS the "is 61954 registered?" answer.
      return NextResponse.json(
        {
          ok: false,
          error: `MSG91 rejected the email: ${parsed.message || text}`.slice(0, 800),
          templateId: template,
          msg91Status: r.status,
        },
        { status: 502 },
      );
    }
    return NextResponse.json({
      ok: true,
      templateId: template,
      sentTo: to,
      msg91: parsed,
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "Email send failed." },
      { status: 502 },
    );
  }
}
