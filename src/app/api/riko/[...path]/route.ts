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
import { resolvePlatformAdmin } from "@/lib/server/platform-admin";
import { MANUAL_CHAT_RPC_NAMES } from "@/lib/chat-tools.generated";

export const dynamic = "force-dynamic";

const RPC_ALLOWLIST = new Set([
  // Every hand-authored chat tool (ai_tool_definitions, is_manual_written &
  // is_active) — so the riko-brain planner can reach all of them. Read-only
  // reporting RPCs; the gateway still company-scopes each by its p_company_id.
  ...MANUAL_CHAT_RPC_NAMES,
  "get_user_companies",
  "get_total_receivables_summary",
  "get_total_payables_summary",
  "get_cash_bank_breakdown",
  "get_profit_and_loss_statement",
  "get_voucher_count_by_date_range",   // dashboard "Total Vouchers" tile (all voucher types, windowed)
  // Reports module — Tally's computed P&L / Balance Sheet snapshots (5 periods)
  "get_financial_snapshots",
  "get_financial_snapshot_lines",
  // Header "Last synced" indicator — connector's last tally_sync_state stamp
  "get_last_sync_time",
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
  // SQL-computed per-party ageing summary (list) + lazy per-party bills (drill-in)
  "get_billwise_receivables_summary",
  "get_billwise_payables_summary",
  "get_billwise_receivables_for_party",
  "get_billwise_payables_for_party",
  "get_party_average_payment_days",
  // Follow-up log: bulk last-reminded state, per-party history, and the
  // ONE write the screen performs (logging a follow-up note to RDS dev).
  "get_smart_followups",
  "get_party_followup_history",
  "log_receivable_followup",
  // Auto-reminders (email-only). The Outstanding per-party "Auto-reminder" toggle
  // reads current enrollment + the party's email, and writes both. The daily cron
  // drains party_reminder_settings server-side and sends via MSG91. upsert_* are
  // the only writes; channels default to ['email'] in SQL (frontend never sends them).
  "get_party_reminder_settings",
  "get_party_contacts",
  "upsert_party_reminder_settings",
  "upsert_party_contact",
  // Inventory screen (live)
  "get_stock_items_paginated",
  "get_inventory_forecasting_data",
  "get_stock_in_hand_balances",
  // Closing stock from the Stock-in-Hand group ledgers via ledger_closing_balance
  "get_stock_in_hand_closing",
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
  "get_supplier_purchase_summary",
  "get_customer_sales_metrics",
  "get_total_customers",
  "get_average_customer_value",
  "get_product_sales_metrics",
  "get_monthly_revenue_breakdown",
  "get_credit_note_total",
  // Ledger Report (dev) — searchable ledger list + per-ledger voucher report
  "get_company_ledgers",
  "get_ledger_transactions",
  // Settings ▸ Bank Details — bank ledgers by primary_group (Bank Accounts / Bank OD A/c)
  "get_bank_ledgers",
  // Day Book screen (live)
  "get_distinct_voucher_types",
  "get_voucher_types_data",
  "get_voucher_total_amount",
  "get_sales_bills_data_paginated",
  "get_purchase_with_inventory_details",
  "get_daily_sales_total",
  // Invoice header — real party GSTIN / state / pincode + reference + place of
  // supply from the voucher row (replaces seeded values). Deploy get_voucher_header
  // on the backend to activate; the UI falls back to seeded until then.
  "get_voucher_header",
  // Company letterhead — real seller/company GSTIN, address, State/Code, PAN
  // from company_profiles (get_company_profile). UI falls back to seeded until deployed.
  "get_company_profile",
  // Invoice meta grid — dispatch / delivery / order fields from the voucher
  // (get_voucher_invoice_meta). Cells render only when Tally recorded them.
  "get_voucher_invoice_meta",
  // Dashboard drill-in (live)
  "get_monthly_profit_breakdown",
  "get_comprehensive_cash_flow",
  "get_expense_breakdown_by_ledger",
  "forecast_cash_flow",
  // BizAnalyst-style dashboard drill-down (005_dashboard_drilldown.sql): every
  // KPI tile drills L1->L4 down to the verifiable voucher Dr/Cr lines.
  "get_drill_vouchers_by_type",
  "get_drill_voucher_ledger_lines",
  "get_drill_purchase_total",
  "get_drill_monthly_purchase",
  "get_drill_cash_bank_accounts",
  "get_drill_ledger_transactions",
  // Credit system (real RDS ledger — login + credits feature). These take
  // an explicit _user_id arg (the credit identity), so they run per-user
  // even on the shared dev-auth gateway. use_credits is the one WRITE the
  // credits feature performs (deduct on AI actions); the rest are reads.
  "get_user_credit_balance",
  "use_credits",
  "get_referral_stats",
  "redeem_referral_code",
  "claim_bonus_reward",
  // RBAC & customer assignment (migration 003/004). get_my_access drives the
  // frontend's useMyAccess; the rbac_* admin RPCs are self-guarded server-side
  // (only user/role-management holders; Owner immutable; no self-escalation).
  "get_my_access",
  "rbac_list_roles",
  "rbac_role_detail",
  "rbac_create_role",
  "rbac_update_role",
  "rbac_duplicate_role",
  "rbac_delete_role",
  "rbac_list_members",
  "rbac_member_detail",
  "rbac_invite_user",
  "rbac_update_member",
  "rbac_deactivate_member",
  "rbac_assign_customers",
  "rbac_set_override",
  "rbac_list_audit",
  "rbac_list_company_parties",
  // Platform-admin console (read-only, SECURITY DEFINER on dev RDS). These are
  // gated a SECOND time below on platform-admin identity — being allowlisted
  // only means "a known route"; PLATFORM_ADMIN_RPCS enforces "staff only".
  "admin_list_users",
  "admin_platform_stats",
  "admin_user_detail",
]);

/* Subset of RPC_ALLOWLIST that requires PLATFORM-admin identity (Riko staff,
   above any single customer org). Enforced server-side via the same check as
   /whoami so a signed-in customer can't read the platform user list by calling
   the RPC directly. */
const PLATFORM_ADMIN_RPCS = new Set([
  "admin_list_users",
  "admin_platform_stats",
  "admin_user_detail",
]);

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
  const isAllowedRpc =
    method === "POST" &&
    joined.startsWith("rpc/") &&
    RPC_ALLOWLIST.has(joined.slice("rpc/".length));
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
      joined === "payments/apple/verify-transaction");
  // Provider-neutral billing reads: the id map (Razorpay + Apple product ids)
  // and the signed-in user's current entitlement (so existing Razorpay
  // customers show as active inside the iOS app without re-paying).
  const isBillingGet =
    method === "GET" && (joined === "billing/products" || joined === "billing/entitlements/me");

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

  if (!isFinanceGet && !isAllowedRpc && !isBedrockChat && !isPayment && !isBillingGet) {
    return NextResponse.json({ error: `Path not allowed: ${method} ${joined}` }, { status: 403 });
  }

  // Platform-admin RPCs: allowlisted AND staff-only. A signed-in customer must
  // not be able to read the platform user list by hitting the RPC directly.
  if (isAllowedRpc && PLATFORM_ADMIN_RPCS.has(joined.slice("rpc/".length)) && !resolvePlatformAdmin(req).is) {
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
  if (rikoToken) headers["authorization"] = `Bearer ${rikoToken}`;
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
