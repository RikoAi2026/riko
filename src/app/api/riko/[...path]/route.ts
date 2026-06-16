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

   Read-only by design: only the finance GET routes and an explicit
   allowlist of RPC functions pass through. Cognito replaces the dev
   header at Milestone B.
   ═══════════════════════════════════════════════════════════════ */

import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const RPC_ALLOWLIST = new Set([
  "get_user_companies",
  "get_total_receivables_summary",
  "get_total_payables_summary",
  "get_cash_bank_breakdown",
  "get_profit_and_loss_statement",
  "get_receivables_from_ledger",
  "get_payables_from_ledger",
  "get_prioritized_payables",
  "get_top_customers_by_sales",
  "get_monthly_sales_data",
  "get_stock_items_data",
  "get_current_fy_sales_total",
  // GSTR-1 Outward Supplies Prep (live run) — deterministic outward
  // schedules (B2B / B2C / CDNR / HSN / Exports) from the voucher register.
  "get_gstr1_outward_detail",
  // GSTR-2B Reconciliation (live run) — the BOOKS/ITC side (purchase-register
  // ITC by vendor + HSN). The portal-match side stays NA until a 2B feed lands.
  "get_gstr2b_books_detail",
  // Daily Founder Briefing (live run)
  "get_revenue_by_date_range",
  "get_expenses_by_date_range",
  "get_cash_flow_summary",
  // Outstanding screen (live AR/AP aging + DSO)
  "get_billwise_receivables",
  "get_billwise_payables",
  "get_party_average_payment_days",
  // Follow-up log: bulk last-reminded state, per-party history, and the
  // ONE write the screen performs (logging a follow-up note to RDS dev).
  "get_smart_followups",
  "get_party_followup_history",
  "log_receivable_followup",
  // Inventory screen (live)
  "get_stock_items_paginated",
  "get_inventory_forecasting_data",
  "get_stock_in_hand_balances",
  // Item drill-in sheet (rikoai parity)
  "get_item_overview",
  "get_item_transactions",
  "get_item_top_parties",
  "get_item_monthly_movement",
  // Party 360 drawer (relationship history)
  "get_party_sales_by_month",
  // Sales drill chain: customer → ledger → voucher economics
  "get_party_wise_sales_paginated",
  "get_order_gross_profit",
  // Sales screen (live)
  "get_monthly_sales_breakdown",
  "get_sales_total",
  "get_party_wise_sales",
  "get_customer_sales_metrics",
  "get_total_customers",
  "get_average_customer_value",
  "get_product_sales_metrics",
  "get_monthly_revenue_breakdown",
  "get_credit_note_total",
  // Day Book screen (live)
  "get_distinct_voucher_types",
  "get_voucher_types_data",
  "get_voucher_total_amount",
  "get_sales_bills_data_paginated",
  "get_purchase_with_inventory_details",
  "get_daily_sales_total",
  // Dashboard drill-in (live)
  "get_monthly_profit_breakdown",
  "get_comprehensive_cash_flow",
  "get_expense_breakdown_by_ledger",
  "forecast_cash_flow",
  // Credit system (real RDS ledger — login + credits feature). These take
  // an explicit _user_id arg (the credit identity), so they run per-user
  // even on the shared dev-auth gateway. use_credits is the one WRITE the
  // credits feature performs (deduct on AI actions); the rest are reads.
  "get_user_credit_balance",
  "use_credits",
  "get_referral_stats",
  "redeem_referral_code",
  "claim_bonus_reward",
]);

// Self-scoped credit/payment fns: rpc-api binds _user_id to the verified
// token's Cognito sub, so these need the JWT forwarded as Authorization.
// Every other call scopes by company via x-dev-user-id = the user's legacy_id.
const SELF_SCOPED = new Set<string>([
  "get_user_credit_balance",
  "use_credits",
  "get_referral_stats",
  "redeem_referral_code",
  "claim_bonus_reward",
]);

/** Pull the Supabase uuid (custom:legacy_id) out of the Cognito ID token.
 *  user_companies.auth_user_id references that uuid, so it is the data
 *  identity for the live screens. No verification here — the gateway
 *  verifies any forwarded Bearer; this only picks which books to read. */
function legacyIdFromJwt(token: string): string | null {
  try {
    const part = token.split(".")[1];
    const claims = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
    const v = claims["custom:legacy_id"];
    return typeof v === "string" && v.length > 0 ? v : null;
  } catch {
    return null;
  }
}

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

  const isFinanceGet = method === "GET" && joined.startsWith("finance/");
  const isAllowedRpc =
    method === "POST" &&
    joined.startsWith("rpc/") &&
    RPC_ALLOWLIST.has(joined.slice("rpc/".length));
  // Bedrock chat (Nova Pro / DeepSeek R1 / Nova 2 Lite) — used by the live
  // Monthly MIS Pack for AI management commentary. Read-only AWS-native
  // model call; no DB writes.
  const isBedrockChat = method === "POST" && joined === "chat/bedrock-chat";
  // Razorpay credit-pack checkout (Stage C). order = create a Razorpay order
  // (non-VPC Lambda); verify = confirm the payment signature + grant credits
  // (in-VPC). Both require the user's JWT, forwarded below.
  const isPayment =
    method === "POST" && (joined === "payments/pack/order" || joined === "payments/pack/verify");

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

  if (!isFinanceGet && !isAllowedRpc && !isBedrockChat && !isPayment) {
    return NextResponse.json({ error: `Path not allowed: ${method} ${joined}` }, { status: 403 });
  }

  const url = `${base.replace(/\/$/, "")}/${joined}${req.nextUrl.search}`;
  // Data identity: when the browser sends the Cognito ID token (x-riko-token),
  // scope the call to THAT user's books via their legacy_id (the Supabase uuid
  // user_companies.auth_user_id references). Signed out / Vercel → the static
  // RIKO_DEV_USER_ID env. This is what makes every screen + the company
  // switcher show the logged-in user's own assigned companies.
  const rikoToken = req.headers.get("x-riko-token");
  const legacyId = rikoToken ? legacyIdFromJwt(rikoToken) : null;
  const headers: Record<string, string> = {
    "x-dev-user-id": legacyId ?? devUser,
    "content-type": "application/json",
  };
  // Forward the JWT as Authorization ONLY for the self-scoped credit/payment
  // calls (rpc-api binds _user_id to the verified token sub for those). The
  // EC2 box sits behind nginx basic-auth which owns Authorization, so the
  // browser ships the token in x-riko-token and we translate it here.
  const fnName = joined.startsWith("rpc/") ? joined.slice("rpc/".length) : "";
  if (rikoToken && (isPayment || SELF_SCOPED.has(fnName))) {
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
