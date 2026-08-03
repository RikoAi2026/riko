/* ═══════════════════════════════════════════════════════════════
   /api/riko/[...path] — server-side proxy to the migrated AWS backend
   (API Gateway → Lambda → RDS, stack riko-dev-app, ap-south-1).

   Why a proxy instead of calling API Gateway from the browser:
   - the dev-auth header (x-dev-user-id) stays server-side, never
     shipped to the client;
   - no CORS surface on the Lambdas;
   - one env switch (RIKO_API_BASE) turns live mode on. Without it the
     proxy answers 503 and every Live panel silently stays hidden —
     which is exactly how the Vercel deployment keeps behaving as the
     pure mock.

   RPC authorization lives in the backend rpc-api gateway (it rejects unknown
   functions and enforces auth + company membership + wallet self-scoping), so this
   proxy forwards rpc/* instead of duplicating a per-function allowlist — it only
   staff-gates admin RPCs, since the shared dev identity hides the caller from the
   backend. Cognito replaces the dev header at Milestone B.
   ═══════════════════════════════════════════════════════════════ */

import { NextRequest, NextResponse } from "next/server";
import { resolvePlatformAdmin } from "@/lib/server/platform-admin";

export const dynamic = "force-dynamic";



/* Platform-admin ACTION routes — separate deployed Lambdas (not /rpc). Gated on
   platform-admin here, and forwarded AS the signed-in admin (their Cognito sub
   injected as x-dev-user-id) so the backend's own has_role('admin') gate
   evaluates the real person, not the shared dev user. (email/welcome has no
   backend gate at all, so this proxy gate is its ONLY protection.) Delete is
   deliberately NOT here — too destructive on the shared dev RDS. */
const ADMIN_ACTION_ROUTES = new Set(["email/welcome", "admin/reset-user-password"]);

/* Platform-admin identity resolution now lives in @/lib/server/platform-admin
   (shared with the admin KB routes) — imported above. */

async function proxy(
  req: NextRequest,
  paramsPromise: Promise<{ path: string[] }>,
  method: "GET" | "POST",
): Promise<NextResponse> {
  const base = process.env.RIKO_API_BASE;
  const devUser = process.env.RIKO_DEV_USER_ID;
  if (!base || !devUser) {
    return NextResponse.json(
      { live: false, error: "Live mode not configured (RIKO_API_BASE / RIKO_DEV_USER_ID unset)" },
      { status: 503 },
    );
  }

  const { path } = await paramsPromise;
  const joined = (path ?? []).join("/");

  if (joined === "health") {
    return NextResponse.json({ live: true });
  }

  /* whoami — platform-admin gate (P1 quick-start; P2 moves to an RDS
     platform_admins table + the AWS gateway). Server-side: decode the
     Cognito id token (sent as x-riko-token) for its email, and check it
     against the RIKO_PLATFORM_ADMINS allowlist (comma-separated emails).
     The allowlist + the check stay on the server — the client only learns
     a boolean. Dev-box convenience: with NO allowlist configured and not in
     client mode, every signed-in dev-box user (already behind nginx
     basic-auth) is treated as a platform admin so the team can use it; set
     RIKO_PLATFORM_ADMINS to lock it down. The client box never qualifies. */
  if (method === "GET" && joined === "whoami") {
    const { is, email, sub } = resolvePlatformAdmin(req);
    return NextResponse.json({ is_platform_admin: is, email, sub });
  }

  const isFinanceGet = method === "GET" && joined.startsWith("finance/");
  // Forward any rpc/* POST — the backend gateway is the authorization boundary
  // (unknown-function reject + auth + company scoping). A tool added to
  // ai_tool_definitions is callable the moment the backend catalog knows it, with
  // no web change; the admin-name staff gate below is the one web-side check.
  const rpcName = method === "POST" && joined.startsWith("rpc/") ? joined.slice("rpc/".length) : "";
  const isAllowedRpc = rpcName !== "";
  // Bedrock chat (Nova Pro / DeepSeek R1 / Nova 2 Lite) — used by the live
  // Monthly MIS Pack for AI management commentary. Read-only AWS-native
  // model call; no DB writes.
  const isBedrockChat = method === "POST" && joined === "chat/bedrock-chat";
  // Payment checkout. Razorpay credit-pack (Stage C): order = create a Razorpay
  // order (non-VPC Lambda); verify = confirm the payment signature + grant
  // credits (in-VPC). Apple IAP: verify-transaction = validate the signed
  // StoreKit JWS server-side + update the entitlement tables (source of truth).
  // All require the user's JWT, forwarded below.
  const isPayment =
    method === "POST" &&
    (joined === "payments/pack/order" ||
      joined === "payments/pack/verify" ||
      // Subscription-plan checkout (yearly plan "Switch") — sibling of the
      // pack routes; backend activates the plan + grants upfront credits.
      joined === "payments/plan/order" ||
      joined === "payments/plan/verify" ||
      joined === "payments/apple/verify-transaction");
  // Provider-neutral billing reads: the id map (Razorpay + Apple product ids)
  // and the signed-in user's current entitlement (so existing Razorpay
  // customers show as active inside the iOS app without re-paying).
  const isBillingGet =
    method === "GET" && (joined === "billing/products" || joined === "billing/entitlements/me");
  // Manual reminder sends. send-payment = the planner+worker shim (enqueue +
  // process-queue) which counts toward the auto cap; send-batch = a direct
  // one-off send that does NOT touch party_reminder_settings, so a manual
  // "Send now" never flips the auto-reminder off. Both carry only company +
  // party + figures the signed-in user already has access to.
  const isSendReminderNow =
    method === "POST" && (joined === "reminders/send-payment" || joined === "reminders/send-batch");
  /* Phone (SMS) OTP for signup verification. PUBLIC by design — the backend
     route has no authorizer because the caller may not have a session yet, and
     the signup phone step runs before the user is fully onboarded. Safe to
     expose: the handler is rate limited (5 sends/hour per email), caps verify
     attempts, and only ever sends a freshly generated code to the phone/email
     supplied. Nothing here reads company data.
       send   → issue an OTP   { email, phone, name?, channel:"sms", only?:true }
       resend → re-issue        (same body; invalidates the previous code)
       verify → check it        { email, otp }
     Delivery is MSG91's DLT flow API (template "Login OTP"). */
  const isLoginOtp =
    method === "POST" &&
    (joined === "auth/login-otp/send" ||
      joined === "auth/login-otp/resend" ||
      joined === "auth/login-otp/verify");

  /* STANDALONE OCR pipeline (riko-ocr-dev stack) — entirely separate
     infra from the fleet. Forwards to its own Function URL with its own
     dev key; absent env vars → 503 like everything else (Vercel stays
     the pure mock). Only the three documented routes pass. */
  const ocrBase = process.env.RIKO_OCR_API_BASE;
  const ocrKey = process.env.RIKO_OCR_DEV_KEY;
  const isOcr =
    joined.startsWith("ocr/") &&
    ((method === "POST" && ["ocr/presign", "ocr/confirm"].includes(joined)) ||
      (method === "GET" && ["ocr/status", "ocr/file"].includes(joined)));
  if (isOcr) {
    if (!ocrBase || !ocrKey) {
      return NextResponse.json(
        { live: false, error: "OCR pipeline not configured (RIKO_OCR_API_BASE / RIKO_OCR_DEV_KEY unset)" },
        { status: 503 },
      );
    }
    const ocrUrl = `${ocrBase.replace(/\/$/, "")}/${joined.slice("ocr/".length)}${req.nextUrl.search}`;
    const ocrInit: RequestInit = {
      method,
      headers: { "x-ocr-dev-key": ocrKey, "content-type": "application/json" },
      cache: "no-store",
    };
    if (method === "POST") ocrInit.body = await req.text();
    try {
      const upstream = await fetch(ocrUrl, ocrInit);
      return new NextResponse(await upstream.text(), {
        status: upstream.status,
        headers: { "content-type": "application/json" },
      });
    } catch (err) {
      return NextResponse.json(
        { error: `OCR upstream unreachable: ${err instanceof Error ? err.message : "unknown"}` },
        { status: 502 },
      );
    }
  }

  /* Knowledge base (RAG) — same standalone stack as OCR. ingest/query
     need Bedrock so they live on the processor's Function URL
     (RIKO_OCR_RAG_BASE); the DB-only listing stays on the api URL. */
  const ragBase = process.env.RIKO_OCR_RAG_BASE;
  const isRagBedrock =
    method === "POST" && ["rag/query", "rag/ingest-text"].includes(joined);
  const isRagList = method === "GET" && joined === "rag/list";
  if (isRagBedrock || isRagList) {
    const upstreamBase = isRagBedrock ? ragBase : ocrBase;
    if (!upstreamBase || !ocrKey) {
      return NextResponse.json(
        { live: false, error: "RAG not configured (RIKO_OCR_RAG_BASE / RIKO_OCR_API_BASE / RIKO_OCR_DEV_KEY unset)" },
        { status: 503 },
      );
    }
    const ragUrl = `${upstreamBase.replace(/\/$/, "")}/${joined}${req.nextUrl.search}`;
    const ragInit: RequestInit = {
      method,
      headers: { "x-ocr-dev-key": ocrKey, "content-type": "application/json" },
      cache: "no-store",
    };
    if (method === "POST") ragInit.body = await req.text();
    try {
      const upstream = await fetch(ragUrl, ragInit);
      return new NextResponse(await upstream.text(), {
        status: upstream.status,
        headers: { "content-type": "application/json" },
      });
    } catch (err) {
      return NextResponse.json(
        { error: `RAG upstream unreachable: ${err instanceof Error ? err.message : "unknown"}` },
        { status: 502 },
      );
    }
  }

  /* WhatsApp layer (WA_EXPERIMENT) — connect/link flow for the assistant
     channel. Forwards to the WhatsApp service (localhost wa-dev-server during
     development; the box service behind bubble.rikoai.in later) with the
     server-side dev identity, same trust model as the main RPC forward.
     The dev/* simulator routes exist only while RIKO_WA_DEV=true — they let
     the browser demo a full WhatsApp round-trip with the echo-stub transport
     (no real Meta sends are possible from that service). */
  const waBase = process.env.RIKO_WA_BASE;
  const isWaCore =
    (method === "POST" && (joined === "whatsapp/link-start" || joined === "whatsapp/unlink")) ||
    (method === "GET" && joined === "whatsapp/link-status");
  const isWaDevSim =
    process.env.RIKO_WA_DEV === "true" &&
    method === "POST" &&
    (joined === "whatsapp/dev/inbound" || joined === "whatsapp/dev/button");
  if (isWaCore || isWaDevSim) {
    if (!waBase) {
      return NextResponse.json(
        { live: false, error: "WhatsApp layer not configured (RIKO_WA_BASE unset)" },
        { status: 503 },
      );
    }
    const waUrl = `${waBase.replace(/\/$/, "")}/${joined}${req.nextUrl.search}`;
    const waHeaders: Record<string, string> = {
      "x-dev-user-id": devUser,
      "content-type": "application/json",
    };
    const waTok = req.headers.get("x-riko-token");
    if (waTok) waHeaders["authorization"] = `Bearer ${waTok}`;
    const waInit: RequestInit = { method, headers: waHeaders, cache: "no-store" };
    if (method === "POST") waInit.body = await req.text();
    try {
      const upstream = await fetch(waUrl, waInit);
      return new NextResponse(await upstream.text(), {
        status: upstream.status,
        headers: { "content-type": "application/json" },
      });
    } catch (err) {
      return NextResponse.json(
        { error: `WhatsApp service unreachable: ${err instanceof Error ? err.message : "unknown"}` },
        { status: 502 },
      );
    }
  }

  /* Platform-admin action passthrough (Send Welcome / Reset Password). */
  if (method === "POST" && ADMIN_ACTION_ROUTES.has(joined)) {
    const who = resolvePlatformAdmin(req);
    if (!who.is) return NextResponse.json({ error: "Platform admin required" }, { status: 403 });
    const actionUrl = `${base.replace(/\/$/, "")}/${joined}`;
    const actionHeaders: Record<string, string> = {
      // run AS the signed-in admin so the backend has_role('admin') gate sees them
      "x-dev-user-id": who.sub ?? devUser,
      "content-type": "application/json",
    };
    const tok = req.headers.get("x-riko-token");
    if (tok) actionHeaders["authorization"] = `Bearer ${tok}`;
    try {
      const upstream = await fetch(actionUrl, { method: "POST", headers: actionHeaders, cache: "no-store", body: await req.text() });
      return new NextResponse(await upstream.text(), {
        status: upstream.status,
        headers: { "content-type": "application/json" },
      });
    } catch (err) {
      return NextResponse.json(
        { error: `Upstream unreachable: ${err instanceof Error ? err.message : "unknown"}` },
        { status: 502 },
      );
    }
  }

  if (!isFinanceGet && !isAllowedRpc && !isBedrockChat && !isPayment && !isBillingGet && !isSendReminderNow && !isLoginOtp) {
    return NextResponse.json({ error: `Path not allowed: ${method} ${joined}` }, { status: 403 });
  }

  // Staff-gate admin RPCs at the proxy. On the shared dev identity the backend
  // can't tell who the caller is, so the real platform-admin check lives here: any
  // admin-named RPC (admin_*, get_admin_*) is Riko-staff only.
  if (isAllowedRpc && /admin/i.test(rpcName) && !resolvePlatformAdmin(req).is) {
    return NextResponse.json({ error: "Platform admin required" }, { status: 403 });
  }

  const url = `${base.replace(/\/$/, "")}/${joined}${req.nextUrl.search}`;
  const headers: Record<string, string> = {
    "x-dev-user-id": devUser,
    "content-type": "application/json",
  };
  // Real-auth path: the browser sends the Cognito JWT in a CUSTOM header
  // (x-riko-token), NOT Authorization — because the EC2 box sits behind nginx
  // basic-auth, which owns the Authorization header. We translate it back into
  // Authorization: Bearer here (server-side, past nginx) so the API gateway
  // verifies it and scopes per-user credit calls to the real account; the dev
  // header stays as the fallback the live-data screens ride.
  const rikoToken = req.headers.get("x-riko-token");
  // Staff-only wallet inspection: a platform admin may read a SPECIFIC user's
  // self-scoped wallet (get_user_credit_balance) by naming them in
  // x-riko-admin-user. That id becomes the dev-auth identity for this call and
  // the JWT is withheld, so the gateway resolves the TARGET user, not the admin.
  const adminUser = req.headers.get("x-riko-admin-user");
  if (adminUser && resolvePlatformAdmin(req).is) {
    headers["x-dev-user-id"] = adminUser;
  } else if (rikoToken) {
    headers["authorization"] = `Bearer ${rikoToken}`;
  }
  const init: RequestInit = { method, headers, cache: "no-store" };
  if (method === "POST") init.body = await req.text();

  try {
    const upstream = await fetch(url, init);
    const text = await upstream.text();
    return new NextResponse(text, {
      status: upstream.status,
      headers: { "content-type": "application/json" },
    });
  } catch (err) {
    return NextResponse.json(
      { error: `Upstream unreachable: ${err instanceof Error ? err.message : "unknown"}` },
      { status: 502 },
    );
  }
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return proxy(req, ctx.params, "GET");
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return proxy(req, ctx.params, "POST");
}
