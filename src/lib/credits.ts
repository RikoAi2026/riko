"use client";

/* ═══════════════════════════════════════════════════════════════
   credits — the Riko credit system, now LIVE on RDS.

   Balance, deduction and referrals read/write the real per-user
   wallet in Postgres through the migrated RPCs, authenticated with
   the signed-in user's Cognito JWT (the proxy forwards it; the
   gateway verifies it and self-scopes every call to the token's own
   sub). The pool model (daily / monthly bonus / purchased / referral,
   trial 5/day cap 15) lives in RDS and is byte-identical to the old
   app — we just render it.

   - get_user_credit_balance  → the wallet
   - use_credits              → deduct on AI actions (the one write)
   - get_referral_stats / redeem_referral_code → referrals

   Packs (Razorpay), plan changes and bonus claims are wired but
   gated until the payment + bonus endpoints come online — the UI
   says so honestly rather than faking a top-up.
   ═══════════════════════════════════════════════════════════════ */

import { useCallback, useEffect, useState } from "react";
import { getValidIdToken } from "./auth-context";

/* ---------- the model (matches the RDS wallet) ---------- */

export const CREDIT_COSTS = {
  AI_CHAT: 1,
  WHATSAPP_MESSAGE: 0.2,
  WHATSAPP_SUMMARY: 1,
  AI_SCREEN_INSIGHT: 0.2,
  NOTIFICATION: 0.2,
  OCR_DOCUMENT: 2,
} as const;
export type CreditFeature = keyof typeof CREDIT_COSTS;

export const TIER_LIMITS = {
  TRIAL: { dailyCredits: 5, monthlyBonus: 0, totalCap: 15, resetHours: 12 },
  MONTHLY: { dailyCredits: 2, monthlyBonus: 50, dailyCap: 60 },
  YEARLY: { purchasedUpfront: 900 },
} as const;

export const REFERRAL_CONSTANTS = {
  REFERRER_CREDITS: 30,
  WELCOME_CREDITS: 30,
  MAX_REFERRALS_PER_MONTH: 5,
} as const;

export type PlanType = "trial" | "monthly" | "yearly";

export interface CreditPack {
  id: string;
  name: string;
  credits: number;
  priceInr: number;
  priceUsd: number | null;
  discountPercentage: number;
  popular: boolean;
  validity: string;
  bestFor: string;
}

/* The 4 packs from the RDS seed (credit_packs). */
export const CREDIT_PACKS: CreditPack[] = [
  { id: "day-pass", name: "Day Pass", credits: 200, priceInr: 79, priceUsd: 0.99, discountPercentage: 0, popular: false, validity: "24 hours", bestFor: "Quick tasks" },
  { id: "starter", name: "Starter Pack", credits: 100, priceInr: 299, priceUsd: 3.99, discountPercentage: 0, popular: false, validity: "Never expires", bestFor: "Light users" },
  { id: "growth", name: "Growth Pack", credits: 500, priceInr: 1299, priceUsd: 15.99, discountPercentage: 15, popular: true, validity: "Never expires", bestFor: "Regular users" },
  { id: "pro", name: "Pro Pack", credits: 1500, priceInr: 2999, priceUsd: 35.99, discountPercentage: 25, popular: false, validity: "Never expires", bestFor: "Power users" },
];

export interface EngagementBonus {
  actionKey: string;
  name: string;
  description: string;
  creditsReward: number;
  actionType: "daily" | "weekly" | "one_time";
  targetCount: number;
  icon: string;
}

/* The 8 engagement bonuses from the RDS seed. */
export const ENGAGEMENT_BONUSES: EngagementBonus[] = [
  { actionKey: "first_ai_chat", name: "First AI Chat", description: "Have your first conversation with Riko AI", creditsReward: 5, actionType: "one_time", targetCount: 1, icon: "MessageSquare" },
  { actionKey: "connect_tally", name: "Connect Tally", description: "Connect your Tally ERP system", creditsReward: 20, actionType: "one_time", targetCount: 1, icon: "Link" },
  { actionKey: "enable_whatsapp", name: "Enable WhatsApp", description: "Enable WhatsApp notifications", creditsReward: 10, actionType: "one_time", targetCount: 1, icon: "Phone" },
  { actionKey: "export_first_report", name: "Export First Report", description: "Export your first financial report", creditsReward: 5, actionType: "one_time", targetCount: 1, icon: "Download" },
  { actionKey: "daily_dashboard_visit", name: "Daily Dashboard", description: "Visit your dashboard", creditsReward: 5, actionType: "daily", targetCount: 1, icon: "LayoutDashboard" },
];

export interface UsageEntry {
  ts: number;
  feature: string;
  amount: number;
  remainingAfter: number;
}

export interface CreditBalance {
  daily: number;
  monthly: number;
  purchased: number;
  referral: number;
  total: number;
  /** Lifetime credits used — same source the admin panel's "Used (lifetime)"
   *  reads; a proxy for whether the user has ever run a query/chat. */
  used: number;
  planType: PlanType;
  dailyLimit: number;
  totalCap: number;
}

export interface SpendResult {
  success: boolean;
  remaining: number;
  error?: string;
}

/** Subscription state straight from RDS (get_subscription_status) — the
 *  authoritative answer to "is this account paid, and until when".
 *
 *  Distinct from CreditBalance.planType on purpose: that one is the WALLET's
 *  view and can be overridden client-side after a verified payment, whereas
 *  this is the server's own record and is what the expiry lock must key on.
 *
 *  `rawPlanType` is the untouched column value, which matters because the
 *  default is 'free' (NOT 'trial') — both mean "not paying", and planType
 *  collapses them so callers don't have to special-case it. */
export interface SubscriptionStatus {
  /** 'free'/'trial'/anything unknown → "trial"; monthly/yearly kept as-is. */
  planType: PlanType;
  /** The literal user_credits.plan_type value, e.g. "free". */
  rawPlanType: string;
  /** ISO timestamp when access ends; null if never set. */
  endDate: string | null;
  /** Server's verdict: expired (or no end date) → access should be blocked. */
  isLocked: boolean;
  daysRemaining: number;
}

export interface BonusState extends EngagementBonus {
  /** engagement_bonuses.id — required to claim; null until the read RPC answers. */
  bonusId: string | null;
  /** Progress toward targetCount, from user_bonus_progress. */
  currentCount: number;
  claimed: boolean;
  /** current_count >= target_count AND not yet claimed → the Claim button lights up. */
  eligible: boolean;
}

const EMPTY_BONUSES: BonusState[] = ENGAGEMENT_BONUSES.map((b) => ({
  ...b, bonusId: null, currentCount: 0, claimed: false, eligible: false,
}));

export interface ReferralState {
  code: string;
  count: number;
  maxPerMonth: number;
  earned: number;
  redeemed: boolean;
}

const EMPTY_BALANCE: CreditBalance = {
  daily: 0, monthly: 0, purchased: 0, referral: 0, total: 0, used: 0,
  planType: "trial", dailyLimit: 5, totalCap: 15,
};
const EMPTY_REFERRAL: ReferralState = {
  code: "", count: 0, maxPerMonth: REFERRAL_CONSTANTS.MAX_REFERRALS_PER_MONTH, earned: 0, redeemed: false,
};

/* ---------- live RPC plumbing (JWT via the proxy) ---------- */

async function rikoRpc(fn: string, params: Record<string, unknown>): Promise<Record<string, unknown>[] | null> {
  const token = await getValidIdToken();
  if (!token) return null;
  try {
    const res = await fetch(`/api/riko/rpc/${fn}`, {
      method: "POST",
      // Custom header (NOT Authorization) so it never collides with the
      // nginx basic-auth gate in front of the EC2 box. The proxy turns this
      // back into Authorization: Bearer for the API gateway.
      headers: { "content-type": "application/json", "x-riko-token": token },
      body: JSON.stringify(params),
    });
    const json = (await res.json().catch(() => null)) as { success?: boolean; data?: unknown } | null;
    if (!res.ok || !json || json.success !== true) return null;
    return (json.data ?? []) as Record<string, unknown>[];
  } catch {
    return null;
  }
}

const num = (v: unknown, d = 0): number => (typeof v === "number" ? v : Number(v ?? d) || d);

/* ---------- Razorpay pack checkout (Stage C) ---------- */

async function rikoPost(path: string, body: unknown): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const token = await getValidIdToken();
  if (!token) return { ok: false, status: 401, data: { error: "Please sign in again." } };
  try {
    const res = await fetch(`/api/riko/${path}`, {
      method: "POST",
      // Custom header (NOT Authorization) so it never collides with the
      // nginx basic-auth gate in front of the EC2 box. The proxy turns this
      // back into Authorization: Bearer for the API gateway.
      headers: { "content-type": "application/json", "x-riko-token": token },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: "Network error — check your connection." } };
  }
}

export interface PackOrder {
  order_id: string;
  amount: number;
  currency: string;
  key_id: string;
  pack: { id: string; name: string; credits: number; price_inr: number };
  grant_token: string;
}

/** Step 1 — ask the backend to create a Razorpay order for a pack. */
export async function createPackOrder(
  packId: string,
): Promise<{ ok: true; order: PackOrder } | { ok: false; error: string }> {
  const r = await rikoPost("payments/pack/order", { pack_id: packId });
  if (!r.ok || !r.data.order_id) {
    return { ok: false, error: String(r.data.error ?? "Could not start the payment.") };
  }
  return { ok: true, order: r.data as unknown as PackOrder };
}

export interface PackVerifyResult {
  ok: boolean;
  creditsAdded: number;
  newTotal: number | null;
  error?: string;
}

/** Step 2 — after Razorpay returns, verify the signature + grant credits. */
export async function verifyPackPayment(payload: {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
  pack_id: string;
  grant_token: string;
}): Promise<PackVerifyResult> {
  const r = await rikoPost("payments/pack/verify", payload);
  if (!r.ok || r.data.success !== true) {
    return { ok: false, creditsAdded: 0, newTotal: null, error: String(r.data.error ?? "Could not confirm the payment.") };
  }
  return {
    ok: true,
    creditsAdded: num(r.data.credits_added),
    newTotal: r.data.new_total == null ? null : num(r.data.new_total),
  };
}

/* ---------- Razorpay subscription-plan checkout ---------- */

export interface PlanOrder {
  order_id: string;
  amount: number;
  currency: string;
  key_id: string;
  plan: { id: string; name: string; credits: number; price_inr: number };
  grant_token: string;
}

/** Step 1 — ask the backend to create a Razorpay order for a subscription
 *  plan (e.g. "yearly"). Sibling of createPackOrder → /payments/plan/order. */
export async function createPlanOrder(
  planId: string,
): Promise<{ ok: true; order: PlanOrder } | { ok: false; error: string }> {
  const r = await rikoPost("payments/plan/order", { plan_id: planId });
  if (!r.ok || !r.data.order_id) {
    return { ok: false, error: String(r.data.error ?? "Could not start the payment.") };
  }
  return { ok: true, order: r.data as unknown as PlanOrder };
}

export interface PlanVerifyResult {
  ok: boolean;
  creditsAdded: number;
  newTotal: number | null;
  planType: PlanType | null;
  error?: string;
}

/** Step 2 — after Razorpay returns, verify the signature; the backend then
 *  activates the plan (sets plan_type + grants the upfront credits). */
export async function verifyPlanPayment(payload: {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
  plan_id: string;
  grant_token: string;
}): Promise<PlanVerifyResult> {
  const r = await rikoPost("payments/plan/verify", payload);
  if (!r.ok || r.data.success !== true) {
    return { ok: false, creditsAdded: 0, newTotal: null, planType: null, error: String(r.data.error ?? "Could not confirm the payment.") };
  }
  const pt = String(r.data.plan_type ?? "");
  return {
    ok: true,
    creditsAdded: num(r.data.credits_added),
    newTotal: r.data.new_total == null ? null : num(r.data.new_total),
    planType: pt === "monthly" || pt === "yearly" || pt === "trial" ? (pt as PlanType) : null,
  };
}

async function fetchBalance(userId: string): Promise<CreditBalance | null> {
  const rows = await rikoRpc("get_user_credit_balance", { _user_id: userId });
  const r = rows?.[0];
  if (!r) return null;
  const plan = String(r.plan_type ?? "trial");
  return {
    daily: num(r.daily),
    monthly: num(r.monthly),
    purchased: num(r.purchased),
    referral: num(r.referral),
    total: num(r.total),
    used: num(r.used_credits),
    planType: (plan === "monthly" || plan === "yearly" ? plan : "trial") as PlanType,
    dailyLimit: num(r.daily_limit, 5),
    totalCap: num(r.total_cap, 15),
  };
}

/** The signed-in user's subscription state. NOTE: get_subscription_status is in
 *  the gateway's SELF_SCOPED_USER_FNS, so the gateway OVERWRITES _user_id with
 *  the caller's own id — this can only ever report on the authenticated user,
 *  never on someone else. We still pass the id so the params shape matches the
 *  catalogued signature. null when the RPC is unreachable. */
async function fetchSubscription(userId: string): Promise<SubscriptionStatus | null> {
  const rows = await rikoRpc("get_subscription_status", { _user_id: userId });
  const r = rows?.[0];
  if (!r) return null;
  const raw = String(r.plan_type ?? "");
  return {
    planType: (raw === "monthly" || raw === "yearly" ? raw : "trial") as PlanType,
    rawPlanType: raw,
    endDate: r.end_subscription_date == null ? null : String(r.end_subscription_date),
    isLocked: r.is_locked === true,
    daysRemaining: num(r.days_remaining),
  };
}

async function fetchReferral(userId: string): Promise<ReferralState | null> {
  const rows = await rikoRpc("get_referral_stats", { _user_id: userId });
  const r = rows?.[0];
  if (!r) return null;
  return {
    code: String(r.code ?? r.referral_code ?? ""),
    count: num(r.count ?? r.total_referrals ?? r.referrals_count),
    maxPerMonth: REFERRAL_CONSTANTS.MAX_REFERRALS_PER_MONTH,
    earned: num(r.earned ?? r.credits_earned),
    redeemed: Boolean(r.redeemed ?? r.has_redeemed ?? false),
  };
}

/* Session-local usage log (display convenience — the wallet's source of
   truth is RDS). Keyed per user; "recent activity on this device". */
const usageKey = (u: string) => `riko_usage_${u}`;
function readUsage(userId: string): UsageEntry[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(usageKey(userId)) ?? "[]") as UsageEntry[];
  } catch {
    return [];
  }
}
function appendUsage(userId: string, feature: string, amount: number, remainingAfter: number): void {
  if (typeof window === "undefined") return;
  const next = [{ ts: Date.now(), feature, amount, remainingAfter }, ...readUsage(userId)].slice(0, 100);
  try {
    localStorage.setItem(usageKey(userId), JSON.stringify(next));
  } catch {
    /* ignore quota */
  }
}

export function featureCost(feature: CreditFeature): number {
  return CREDIT_COSTS[feature] ?? 1;
}

/** Live per-user engagement-bonus state (get_user_engagement_bonuses), merged
 *  onto the static ENGAGEMENT_BONUSES by action_key. Returns the display list
 *  (progress + claimed + eligible + the bonus_id needed to claim). Falls back to
 *  the empty/zero state when the RPC isn't reachable. */
async function fetchBonuses(userId: string): Promise<BonusState[]> {
  const rows = await rikoRpc("get_user_engagement_bonuses", { _user_id: userId });
  if (!rows) return EMPTY_BONUSES;
  const byKey = new Map(rows.map((r) => [String(r.action_key), r]));
  return ENGAGEMENT_BONUSES.map((b): BonusState => {
    const r = byKey.get(b.actionKey);
    return {
      ...b,
      bonusId: r ? String(r.bonus_id) : null,
      currentCount: num(r?.current_count),
      claimed: r?.is_claimed === true,
      eligible: r?.is_eligible === true,
    };
  });
}

/** Durable server-side claimed flags for the 4 one-time challenges
 *  (get_challenge_claims → user_challenge_claims table). Server-authoritative:
 *  once a flag is true it never reverts, so a claimed challenge cannot reappear
 *  on a storage-clear / different Cognito sub / new device. Self-scoped (the
 *  gateway forces _user_id to the caller). Returns null when the RPC isn't
 *  reachable/deployed yet → the caller falls back to the local claimed ledger. */
async function fetchChallengeClaims(userId: string): Promise<Record<string, boolean> | null> {
  const rows = await rikoRpc("get_challenge_claims", { _user_id: userId });
  const r = rows?.[0];
  if (!r) return null;
  return {
    first_ai_chat: r.first_ai_chat === true,
    connect_tally: r.connect_tally === true,
    enable_whatsapp: r.enable_whatsapp === true,
    export_first_report: r.export_first_report === true,
  };
}

/** The signals we use to retroactively unlock challenges. Two sources:
 *   - usedLifetime  → admin_user_detail's "Used (lifetime)" (e.g. 861), keyed on
 *     the ledger id (legacy_id) since get_user_credit_balance is self-scoped.
 *   - tallyConnected → get_user_companies is NON-EMPTY. This is the SAME
 *     JWT-scoped signal the app header uses for its "Tally · read-only" badge
 *     (see useOnboardingGate) — NOT the admin profile's stricter tally_connected
 *     flag, which reads "No" even for users who own connected company books. So
 *     the challenge unlocks exactly when the user sees themselves as connected.
 *  Always returns safe defaults (0 / false) when a source is unreachable. */
export interface ChallengeSignals {
  usedLifetime: number;
  tallyConnected: boolean;
  whatsappConnected: boolean;
}
async function fetchChallengeSignals(ledgerUserId: string): Promise<ChallengeSignals> {
  const [detailData, companies, waConnected] = await Promise.all([
    rikoRpc("admin_user_detail", { p_user_id: ledgerUserId }),
    rikoRpc("get_user_companies", {}),
    fetchWhatsAppConnected(),
  ]);
  const detail = (Array.isArray(detailData) ? detailData[0] : detailData) as
    | { credits?: { used_credits?: unknown } | null }
    | undefined;
  return {
    usedLifetime: num(detail?.credits?.used_credits),
    tallyConnected: Array.isArray(companies) && companies.length > 0,
    whatsappConnected: waConnected,
  };
}

/** Whether the user has linked WhatsApp — GET whatsapp/link-status → { connected }.
 *  Called EXACTLY like the WhatsApp link modal (no x-riko-token) so the proxy
 *  resolves the same identity (its x-dev-user-id) the modal/UI uses — otherwise a
 *  Bearer token could resolve a different account and disagree with what the user
 *  sees as "connected". Returns false when the WA layer isn't configured
 *  (RIKO_WA_BASE unset → proxy 503) or the user hasn't linked. */
async function fetchWhatsAppConnected(): Promise<boolean> {
  try {
    const res = await fetch("/api/riko/whatsapp/link-status", {
      method: "GET",
      headers: { "content-type": "application/json" },
    });
    const body = (await res.json().catch(() => null)) as
      | { success?: boolean; data?: { connected?: unknown }; connected?: unknown }
      | null;
    if (!res.ok || !body || body.success === false) return false;
    const data = (body.data ?? body) as { connected?: unknown };
    return data?.connected === true;
  } catch {
    return false;
  }
}

/** Challenges we drive CLIENT-SIDE because their server engagement RPCs are down
 *  (get_user_engagement_bonuses / track_engagement_action / claim_bonus_reward
 *  return 500 on the dev backend). A challenge becomes claimable when EITHER its
 *  predicate below is true (a queryable signal) OR the user has performed the
 *  action on this device (the local "engaged" flag written by
 *  trackEngagementAction). Add a row here to wire up another challenge. */
const CLIENT_CHALLENGES: Record<string, (s: ChallengeSignals) => boolean> = {
  first_ai_chat: (s) => s.usedLifetime > 0, // has chatted (spent credits)
  connect_tally: (s) => s.tallyConnected, // owns ≥1 connected company (Tally linked)
  enable_whatsapp: (s) => s.whatsappConnected, // WhatsApp number linked (link-status)
  export_first_report: () => false, // no queryable signal — unlocked by the export event (engaged flag)
};

/* Client-side claim ledger for challenges whose SERVER engagement RPCs are
   unavailable (get_user_engagement_bonuses / track_engagement_action /
   claim_bonus_reward return 500 on the dev backend). We persist the reward that
   was granted per action_key, add it to the shown balance, and keep the row as
   "Claimed" across reloads. Keyed per user. */
const claimedKey = (u: string) => `riko_bonus_claimed_${u}`;
const claimedActionKey = (u: string, a: string) => `riko_claimed_${a}_${u}`;
function readClaimedBonuses(userId: string): Record<string, number> {
  if (typeof window === "undefined") return {};
  const result: Record<string, number> = {};
  try {
    Object.assign(result, JSON.parse(localStorage.getItem(claimedKey(userId)) ?? "{}"));
  } catch { /* corrupted blob — fall through to per-action keys */ }
  for (const actionKey of Object.keys(CLIENT_CHALLENGES)) {
    if (result[actionKey] != null) continue;
    const v = localStorage.getItem(claimedActionKey(userId, actionKey));
    if (v != null) result[actionKey] = Number(v) || 0;
  }
  return result;
}
function writeClaimedBonus(userId: string, actionKey: string, reward: number): Record<string, number> {
  const cur = readClaimedBonuses(userId);
  if (cur[actionKey] == null) cur[actionKey] = reward;
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(claimedKey(userId), JSON.stringify(cur));
      localStorage.setItem(claimedActionKey(userId, actionKey), String(reward));
    } catch {
      /* ignore quota */
    }
  }
  return cur;
}
const claimedTotal = (c: Record<string, number>): number =>
  Object.values(c).reduce((s, v) => s + (Number(v) || 0), 0);

/* ---------- server-side plan activation (the durable path) ----------
   activate_yearly_subscription flips plan_type to 'yearly', clears
   is_trial_active and pushes user_credits.end_subscription_date out by a
   year — so the wallet, the plan badge and the expiry lock all read the
   same truth from RDS instead of a per-device localStorage guess.

   Returns null when the RPC isn't reachable, which is the NORMAL case
   today: the function exists in RDS but is deliberately NOT in the
   gateway's baked catalog, because the web proxy forwards every rpc/*
   POST without a per-function allowlist — cataloguing a SECURITY DEFINER
   "grant a year" RPC would let any signed-in browser upgrade itself for
   free. The durable home for this call is the payments/plan/verify
   Lambda, AFTER the Razorpay signature check (see
   docs/backend/yearly-activation-lambda-patch.md).

   A null therefore means "server activation unavailable" and the caller
   falls back to the local override below. Once the Lambda patch lands,
   verifyPlanPayment already returns the real plan_type and this call
   becomes redundant — the fallback is what should be deleted then. */
async function activateYearlyOnServer(userId: string): Promise<PlanType | null> {
  const rows = await rikoRpc("activate_yearly_subscription", { _user_id: userId });
  const r = rows?.[0];
  if (!r) return null;
  const pt = String(r.new_plan_type ?? r.plan_type ?? "");
  return pt === "yearly" || pt === "monthly" ? (pt as PlanType) : null;
}

/* ---------- local plan override (client-side upgrade) ----------
   After a Razorpay plan switch verifies, the dev backend grants the plan's
   upfront credits but does NOT reliably flip plan_type in RDS (the "yearly"
   route is a deployed hotfix that behaves like a pack — see the yearly-plan
   dev notes). So get_user_credit_balance keeps returning "trial" and the UI
   never shows the user as subscribed. We persist the paid plan locally and
   let it override the server plan_type in the shown wallet — the same
   client-side-workaround pattern used above for the broken engagement RPCs.
   The durable fix is server-side (set plan_type in /payments/plan/verify).
   Keyed per user; only ever written by an explicit, verified switch. */
const PLAN_RANK: Record<PlanType, number> = { trial: 0, monthly: 1, yearly: 2 };
const planKey = (u: string) => `riko_plan_${u}`;
function readLocalPlan(userId: string): PlanType | null {
  if (typeof window === "undefined") return null;
  const v = localStorage.getItem(planKey(userId));
  return v === "monthly" || v === "yearly" ? v : null;
}
function writeLocalPlan(userId: string, plan: PlanType): void {
  if (typeof window === "undefined") return;
  try {
    // Trial is the free default → clear any override so we fall back to the
    // server plan (a real downgrade), rather than pinning a stale upgrade.
    if (plan === "trial") localStorage.removeItem(planKey(userId));
    else localStorage.setItem(planKey(userId), plan);
  } catch {
    /* ignore quota */
  }
}

/** Whether this user has a locally-persisted PAID plan override (set by setPlan
 *  after a verified switch). On dev the backend keeps plan_type='trial' /
 *  is_locked=true even after a successful pack payment, so always-mounted paywall
 *  chrome (the trial-ended modal) must consult this to stay dismissed across
 *  reloads once the user has actually paid. */
export function hasLocalPaidPlan(userId: string | null): boolean {
  return !!userId && readLocalPlan(userId) != null;
}

/* Local record of engagement actions the user has actually performed on this
   device (chat sent, WhatsApp linked, …). Persisted because the SERVER tracker
   (track_engagement_action) returns 500, so a completed action would otherwise be
   lost. Written by trackEngagementAction and read here as a second unlock path
   alongside the queryable signals. Keyed by the ledger id (tokenUserId) — the
   SAME id the writer uses. */
const engagedKey = (u: string) => `riko_engaged_${u}`;
function readEngaged(userId: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(engagedKey(userId)) ?? "[]") as string[];
  } catch {
    return [];
  }
}
function markEngaged(userId: string, actionKey: string): void {
  if (typeof window === "undefined") return;
  const cur = new Set(readEngaged(userId));
  if (cur.has(actionKey)) return;
  cur.add(actionKey);
  try {
    localStorage.setItem(engagedKey(userId), JSON.stringify([...cur]));
  } catch {
    /* ignore quota */
  }
}

/** Apply CLIENT_CHALLENGES to the bonus list: flip a challenge to claimable once
 *  its signal is met OR the user has performed the action on this device
 *  (`engaged`), and to Claimed once it's been claimed here. Purely client-side —
 *  does NOT depend on the (broken) server bonus row, so it works even when
 *  get_user_engagement_bonuses returns nothing. */
function applyChallengeState(
  bonuses: BonusState[],
  signals: ChallengeSignals,
  engaged: string[],
  claimed: Record<string, number>,
): BonusState[] {
  return bonuses.map((b) => {
    const isMet = CLIENT_CHALLENGES[b.actionKey];
    if (!isMet) return b;
    const isClaimed = b.claimed || claimed[b.actionKey] != null;
    const eligible = !isClaimed && (isMet(signals) || engaged.includes(b.actionKey));
    return { ...b, claimed: isClaimed, eligible };
  });
}

/* ═══════════ Recurring challenges (daily / weekly) — CLIENT-SIDE ═══════════
   Daily Chats, Daily Dashboard and Power User count progress inside a resetting
   window (a day, or an ISO week) and can be re-earned each window. The server
   would normally track this, but track_engagement_action returns 500 on the dev
   backend, so we count locally: trackEngagementAction records progress, refresh
   reads it into currentCount/eligible, and claim marks the CURRENT window done
   (re-opening automatically next window). All keyed by the ledger id
   (tokenUserId), the same id trackEngagementAction writes under. */

/** action_key → its reset window, derived from the seed's actionType. */
const RECURRING_WINDOW: Record<string, "daily" | "weekly"> = Object.fromEntries(
  ENGAGEMENT_BONUSES.filter((b) => b.actionType === "daily" || b.actionType === "weekly").map(
    (b) => [b.actionKey, b.actionType as "daily" | "weekly"],
  ),
);

/** ISO-8601 week id (e.g. "2026-W29") for a YYYY-MM-DD date — the window for
 *  weekly challenges. Weeks start Monday; week 1 holds the year's first Thursday. */
function isoWeek(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00Z");
  const dow = (d.getUTCDay() + 6) % 7; // Mon=0 … Sun=6
  d.setUTCDate(d.getUTCDate() - dow + 3); // move to this week's Thursday
  const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round((d.getTime() - firstThu.getTime()) / 604800000);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}
const windowId = (actionKey: string, today: string): string =>
  RECURRING_WINDOW[actionKey] === "weekly" ? isoWeek(today) : today;

interface ProgressEntry {
  window: string;
  count: number;
  days?: string[]; // weekly: the distinct days active this window (count = days.length)
}
const progressKey = (u: string) => `riko_progress_${u}`;
function readProgressLedger(uid: string): Record<string, ProgressEntry> {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(localStorage.getItem(progressKey(uid)) ?? "{}") as Record<string, ProgressEntry>;
  } catch {
    return {};
  }
}
/** Record one qualifying action toward a recurring challenge. No-op for
 *  non-recurring keys. Daily keys count each call; weekly keys count DISTINCT
 *  days (so "5 days in a week" needs 5 separate days, not 5 actions). */
function recordProgress(uid: string, actionKey: string, today: string): void {
  const kind = RECURRING_WINDOW[actionKey];
  if (!kind || typeof window === "undefined") return;
  const win = windowId(actionKey, today);
  const ledger = readProgressLedger(uid);
  let entry = ledger[actionKey];
  if (!entry || entry.window !== win) entry = { window: win, count: 0, days: [] };
  if (kind === "weekly") {
    const days = entry.days ?? [];
    if (!days.includes(today)) days.push(today);
    entry.days = days;
    entry.count = days.length;
  } else {
    entry.count += 1;
  }
  ledger[actionKey] = entry;
  try {
    localStorage.setItem(progressKey(uid), JSON.stringify(ledger));
  } catch {
    /* ignore quota */
  }
}
/** Progress toward a recurring challenge in the CURRENT window (0 if the stored
 *  window is stale — i.e. the day/week has rolled over). */
function readProgressCount(uid: string, actionKey: string, today: string): number {
  const entry = readProgressLedger(uid)[actionKey];
  return entry && entry.window === windowId(actionKey, today) ? entry.count : 0;
}

/* Which window each recurring challenge was last CLAIMED in — the row shows
   "Claimed" only while this equals the current window, then re-opens. */
const claimedWindowKey = (u: string) => `riko_bonus_claimed_window_${u}`;
function readClaimedWindows(uid: string): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(localStorage.getItem(claimedWindowKey(uid)) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}
function writeClaimedWindow(uid: string, actionKey: string, win: string): void {
  const cur = readClaimedWindows(uid);
  cur[actionKey] = win;
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(claimedWindowKey(uid), JSON.stringify(cur));
    } catch {
      /* ignore quota */
    }
  }
}

/* Running total of credits granted from recurring claims (they repeat every
   window, so — unlike the one-time claim ledger — we accumulate a number). */
const recurringGrantKey = (u: string) => `riko_bonus_recurring_grant_${u}`;
function readRecurringGrant(uid: string): number {
  if (typeof window === "undefined") return 0;
  return Number(localStorage.getItem(recurringGrantKey(uid))) || 0;
}
function addRecurringGrant(uid: string, reward: number): number {
  const next = readRecurringGrant(uid) + (Number(reward) || 0);
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(recurringGrantKey(uid), String(next));
    } catch {
      /* ignore quota */
    }
  }
  return next;
}

/** Apply recurring progress to the bonus list: set currentCount from the local
 *  counter, light up Claim once the target is hit, and show Claimed until the
 *  window rolls over. */
function applyRecurringState(
  bonuses: BonusState[],
  uid: string,
  today: string,
  claimedWindows: Record<string, string>,
): BonusState[] {
  return bonuses.map((b) => {
    if (!RECURRING_WINDOW[b.actionKey]) return b;
    const currentCount = readProgressCount(uid, b.actionKey, today);
    const isClaimed = claimedWindows[b.actionKey] === windowId(b.actionKey, today);
    const eligible = !isClaimed && currentCount >= b.targetCount;
    return { ...b, currentCount, claimed: isClaimed, eligible };
  });
}

/* ---------- engagement tracking (standalone — callable from any screen) ---------- */

/** Total credits the user has EVER purchased — summed from credit_transactions
 *  via admin_user_purchased_credits (the SAME figure the admin panel's
 *  "Purchased pool" shows, e.g. 2,000). This RPC is NOT self-scoped: it sums for
 *  the literal _user_id passed. Migrated users' ledger rows key on legacy_id, so
 *  we MUST pass the token's legacy_id (via tokenUserId), NOT the Cognito sub — the
 *  sub matches zero rows and the sum comes back 0. null when the RPC is
 *  unreachable (caller then falls back to the live purchased pool). */
async function fetchPurchasedTotal(ledgerUserId: string): Promise<number | null> {
  const rows = await rikoRpc("admin_user_purchased_credits", { _user_id: ledgerUserId });
  if (!rows || rows.length === 0) return null;
  const n = num(rows[0]);
  return Number.isFinite(n) ? n : null;
}

/** The signed-in user's id from the stored Cognito ID token (legacy_id for
 *  migrated users — their RDS rows key on it — else the sub). */
/* Memoized as a single in-flight/resolved PROMISE (not just a value) so every
   caller within a session — refresh(), trackEngagementAction(), claimBonus()'s
   recurring path — awaits the exact same resolution. Without this, each call
   re-hits getValidIdToken() independently; a transient failure on any ONE of
   them silently falls back from the migrated legacy_id to the raw Cognito sub
   (a DIFFERENT id), splitting one real user's engaged/progress/claimed-window/
   recurring-grant state across two localStorage keys — which is exactly what
   made already-claimed challenges (e.g. Daily Dashboard) look unclaimed again:
   the claim write landed under one id, a later read checked the other.
   resetLedgerIdCache() clears it when the signed-in account changes. */
let ledgerIdPromise: Promise<string | null> | null = null;

function resetLedgerIdCache(): void {
  ledgerIdPromise = null;
}

async function tokenUserId(): Promise<string | null> {
  if (!ledgerIdPromise) {
    ledgerIdPromise = (async () => {
      const token = await getValidIdToken().catch(() => null);
      if (!token) return null;
      try {
        const c = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;
        const legacy = c["custom:legacy_id"];
        if (typeof legacy === "string" && legacy) return legacy;
        return typeof c.sub === "string" && c.sub ? c.sub : null;
      } catch {
        return null;
      }
    })();
  }
  return ledgerIdPromise;
}

/** Record a real user action against its engagement bonus —
 *  track_engagement_action increments the bonus's progress (the server resets
 *  daily/weekly windows and short-circuits claimed one-times). `oncePerDay`
 *  throttles actions where several same-day calls would wrongly complete a
 *  multi-DAY bonus (weekly_power_user = 5 distinct days, not 5 calls).
 *  Fire-and-forget: tracking must never break the flow it instruments. */
export async function trackEngagementAction(actionKey: string, oncePerDay = false): Promise<void> {
  try {
    const throttleKey = `riko_track_${actionKey}`;
    const today = new Date().toISOString().slice(0, 10);
    if (oncePerDay && typeof window !== "undefined" && window.localStorage.getItem(throttleKey) === today) return;
    const uid = await tokenUserId();
    if (!uid) return;
    // Persist the completed action locally first — the server tracker below
    // returns 500 on the dev backend, so these local writes are what actually
    // drive the challenges: markEngaged unlocks the one-time client challenges,
    // recordProgress counts the recurring daily/weekly ones.
    markEngaged(uid, actionKey);
    recordProgress(uid, actionKey, today);
    // Signal the global challenge-complete watcher to re-check immediately, so
    // the "claim your reward" popup fires the instant a challenge completes —
    // on any screen, not just Credits.
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("riko:engagement-tracked", { detail: { actionKey } }));
    }
    // Client-side once-per-day throttle. The server-success gate below never
    // fires (RPC is down), so set it here — otherwise weekly/daily-visit actions
    // would re-run every call. (Weekly counts distinct days and is idempotent, so
    // this is really about not spamming the dead endpoint.)
    if (oncePerDay && typeof window !== "undefined") {
      window.localStorage.setItem(throttleKey, today);
    }
    // Best-effort server tracking — a no-op while the RPC returns 500.
    await rikoRpc("track_engagement_action", { _user_id: uid, _action_key: actionKey });
  } catch {
    /* never break the instrumented flow */
  }
}

/* ---------- React hooks ---------- */

/** Subscription state ONLY — one RPC (get_subscription_status), no wallet,
 *  no bonuses, no referrals. Use this for small always-mounted chrome like the
 *  header trial pill; useCredits below fires five RPCs per refresh and mounting
 *  a second copy of it just to read a day count doubles all of them.
 *  Returns null while loading and when the RPC is unreachable — callers must
 *  render nothing rather than assume "expired". */
export function useSubscriptionStatus(userId: string | null) {
  const [status, setStatus] = useState<SubscriptionStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(() => {
    if (!userId) {
      setStatus(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void fetchSubscription(userId).then((s) => {
      setStatus(s);
      setLoading(false);
    });
  }, [userId]);

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    const onChanged = () => { refresh(); };
    window.addEventListener("riko:credits-changed", onChanged);
    return () => window.removeEventListener("riko:credits-changed", onChanged);
  }, [refresh]);

  return { status, loading };
}

export function useCredits(userId: string | null) {
  const [balance, setBalance] = useState<CreditBalance>(EMPTY_BALANCE);
  const [usage, setUsage] = useState<UsageEntry[]>([]);
  const [referral, setReferral] = useState<ReferralState>(EMPTY_REFERRAL);
  const [bonuses, setBonuses] = useState<BonusState[]>(EMPTY_BONUSES);
  // Lifetime credits ever purchased (credit_transactions, via
  // admin_user_purchased_credits) — the wallet's PURCHASED stat, matching the
  // admin panel's "Purchased pool". null → fall back to the live purchased pool.
  const [purchasedTotal, setPurchasedTotal] = useState<number | null>(null);
  // Client-side claim ledger (action_key → reward granted) for challenges whose
  // server RPCs are down. Added to the shown balance; keeps rows Claimed.
  const [claimed, setClaimed] = useState<Record<string, number>>({});
  // Server-side claim flags (get_challenge_claims). A one-time challenge that's
  // true here has ALREADY been granted into the real wallet (referral pool), so
  // we must NOT also add its reward client-side (would double-count).
  const [serverClaims, setServerClaims] = useState<Record<string, boolean>>({});
  // Running total granted from recurring (daily/weekly) claims — they repeat, so
  // it accumulates rather than being a per-key flag. Also added to the balance.
  const [recurringGrant, setRecurringGrant] = useState(0);
  // Locally-persisted paid plan (yearly/monthly) that overrides the server's
  // stale plan_type after a verified switch — see readLocalPlan above.
  const [localPlan, setLocalPlan] = useState<PlanType | null>(null);
  // Authoritative subscription state (get_subscription_status). null while
  // loading or when the RPC is unreachable — callers must treat null as
  // "unknown", never as "expired", so a backend blip can't lock anyone out.
  const [subscription, setSubscription] = useState<SubscriptionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  // True once a real RDS balance has loaded. When the credit backend is
  // unreachable (e.g. the pure Vercel mock with no API base), this stays
  // false and the chat gate below never blocks — credits only gate where
  // the live wallet actually answers.
  const [live, setLive] = useState(false);

  // A different account signed in (or signed out) — the cached ledger id
  // belongs to the PREVIOUS user and must not leak into this one's
  // engagement/claim state.
  useEffect(() => {
    resetLedgerIdCache();
  }, [userId]);

  const refresh = useCallback(async () => {
    if (!userId) {
      setBalance(EMPTY_BALANCE);
      setLive(false);
      setLoading(false);
      return;
    }
    // The purchase ledger keys migrated users on legacy_id — resolve it from the
    // token (falls back to the passed sub for non-migrated users).
    const ledgerId = (await tokenUserId()) ?? userId;
    const claimedNow = readClaimedBonuses(userId);
    // Skip the extra admin lookup once every client challenge is already claimed.
    const needSignals = Object.keys(CLIENT_CHALLENGES).some((k) => claimedNow[k] == null);
    const [bal, ref, bon, pur, sig, sub, srvClaims] = await Promise.all([
      fetchBalance(userId), fetchReferral(userId), fetchBonuses(userId), fetchPurchasedTotal(ledgerId),
      needSignals ? fetchChallengeSignals(ledgerId) : Promise.resolve<ChallengeSignals | null>(null),
      fetchSubscription(userId),
      fetchChallengeClaims(userId),
    ]);
    // Server claims are authoritative + durable: a DB-true one-time challenge is
    // folded into the local map (renders Claimed, never reappears) and its reward
    // is already in the real wallet (referral pool), so it drops out of the
    // client-side count below. A locally-claimed challenge the server doesn't know
    // yet (claimed before this table existed) stays counted client-side and
    // migrates to the server the next time it's actually claimed — we never flip
    // the server flag without a grant, so no reward is ever lost.
    if (srvClaims) {
      for (const k of Object.keys(CLIENT_CHALLENGES)) {
        if (srvClaims[k] && claimedNow[k] == null) {
          const reward = ENGAGEMENT_BONUSES.find((b) => b.actionKey === k)?.creditsReward ?? 0;
          claimedNow[k] = reward;
          writeClaimedBonus(userId, k, reward);
        }
      }
    }
    setServerClaims(srvClaims ?? {});
    if (bal) {
      setBalance(bal);
      setLive(true);
    }
    setSubscription(sub);
    if (ref) setReferral(ref);
    // Signals gate the client challenges (used-lifetime → First AI Chat,
    // companies-connected → Connect Tally). Back the used counter with the live
    // wallet's own `used` in case the admin lookup is down.
    const signals: ChallengeSignals = {
      usedLifetime: Math.max(sig?.usedLifetime ?? 0, bal ? bal.used : 0),
      tallyConnected: sig?.tallyConnected ?? false,
      whatsappConnected: sig?.whatsappConnected ?? false,
    };
    // Locally-recorded actions (report exported, …) — keyed by the same ledger id
    // trackEngagementAction writes under. Unlocks challenges with no server signal.
    const engaged = readEngaged(ledgerId);
    // Apply client-side state in two passes: one-time challenges (signal/engaged),
    // then recurring daily/weekly challenges (local progress + per-window claim).
    const today = new Date().toISOString().slice(0, 10);
    const oneTime = applyChallengeState(bon, signals, engaged, claimedNow);
    const withRecurring = applyRecurringState(oneTime, ledgerId, today, readClaimedWindows(ledgerId));
    setClaimed(claimedNow);
    setRecurringGrant(readRecurringGrant(ledgerId));
    setLocalPlan(readLocalPlan(userId));
    setBonuses(withRecurring);
    setPurchasedTotal(pur);
    setUsage(readUsage(userId));
    setLoading(false);
  }, [userId]);

  useEffect(() => {
    setLoading(true);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onChanged = () => { void refresh(); };
    window.addEventListener("riko:credits-changed", onChanged);
    return () => window.removeEventListener("riko:credits-changed", onChanged);
  }, [refresh]);

  const broadcastRefresh = useCallback(async () => {
    await refresh();
    window.dispatchEvent(new Event("riko:credits-changed"));
  }, [refresh]);

  const spend = useCallback(
    async (amount: number, feature: string): Promise<SpendResult> => {
      if (!userId) return { success: false, remaining: 0, error: "Not signed in." };
      const rows = await rikoRpc("use_credits", {
        _user_id: userId,
        _amount: Math.max(1, Math.ceil(amount)),
        _feature: feature,
      });
      const r = rows?.[0];
      if (!r || r.success !== true) {
        await refresh();
        return { success: false, remaining: num(r?.remaining, balance.total), error: "Not enough credits" };
      }
      const remaining = num(r.remaining);
      appendUsage(userId, feature, amount, remaining);
      await broadcastRefresh();
      return { success: true, remaining };
    },
    [userId, refresh, broadcastRefresh, balance.total],
  );

  // Locally-granted challenge rewards added on top of the server wallet so the
  // shown "credits left" reflects a claim immediately. One-time rewards are only
  // counted here while the server hasn't yet granted them (serverClaims false) —
  // once claim_challenge has run, the reward lives in the real wallet (referral
  // pool, already in balance.total), so counting it again would double it.
  // Recurring (daily/weekly) grants stay purely client-side.
  const oneTimeCosmetic = Object.entries(claimed).reduce(
    (s, [k, v]) => s + (serverClaims[k] ? 0 : Number(v) || 0),
    0,
  );
  const localGrant = oneTimeCosmetic + recurringGrant;
  // The user's effective plan is the more-privileged of the server plan_type and
  // the locally-persisted paid plan, so a verified upgrade shows immediately (and
  // survives reloads) even while the backend still reports "trial", and a genuine
  // server upgrade is never accidentally downgraded.
  const effectivePlan: PlanType =
    localPlan && PLAN_RANK[localPlan] > PLAN_RANK[balance.planType] ? localPlan : balance.planType;
  const shownBalance: CreditBalance = { ...balance, total: balance.total + localGrant, planType: effectivePlan };

  return {
    balance: shownBalance,
    usage,
    referral,
    loading,
    /** Server-truth subscription state (plan + expiry). null = unknown
     *  (still loading, or the RPC is unreachable) — never treat as expired. */
    subscription,
    /** Whether the account is on a PAID plan. True if either the server says so
     *  or a verified local upgrade says so, so a paying user is never shown the
     *  free tier while the backend catches up. */
    isSubscribed:
      shownBalance.planType !== "trial" || (subscription?.planType ?? "trial") !== "trial",
    // Live per-user bonus state (progress / claimed / eligible) from the RDS.
    bonuses,
    // Lifetime purchased total (credit_transactions) for the wallet's PURCHASED
    // stat; null when unreachable (caller falls back to balance.purchased).
    purchasedTotal,
    // Gate only when a real wallet has loaded. Permissive while loading and
    // when the backend is unreachable; server-side use_credits is the real gate.
    hasEnough: (amount: number) => !live || shownBalance.total >= amount,
    cost: (feature: CreditFeature) => featureCost(feature),
    refresh: broadcastRefresh,
    spend,
    spendFeature: (feature: CreditFeature) => spend(featureCost(feature), feature.toLowerCase()),
    purchasePack: async (_packId: string): Promise<SpendResult> => ({
      success: false,
      remaining: balance.total,
      error: "Card payments (Razorpay) are being wired up — top-ups go live shortly.",
    }),
    /** Record the user's plan after a VERIFIED payment. Two paths, in order of
     *  preference:
     *    1. Server activation (activate_yearly_subscription) — writes plan_type
     *       + end_subscription_date to RDS, so every device and the expiry lock
     *       agree. Any local override is cleared: the server is now the truth.
     *    2. Local override — only if (1) is unreachable, which is today's normal
     *       case (see activateYearlyOnServer). Keeps the UI honest about a paid
     *       upgrade on THIS device while the backend still reports "free".
     *  Trial is the free default and always just clears the override.
     *  Call this ONLY after a payment has verified — it grants access. */
    setPlan: async (plan: PlanType): Promise<void> => {
      if (!userId) return;
      if (plan === "yearly") {
        // 1. Direct activation RPC (only reachable if it's been catalogued).
        let onServer = (await activateYearlyOnServer(userId)) !== null;
        // 2. Otherwise the payment Lambda may have already done it as part of
        //    verifying the payment (pack-verify activates the yearly plan
        //    server-side). Ask before falling back — if RDS already says paid,
        //    a local pin would be redundant AND would mask a later expiry.
        if (!onServer) {
          const sub = await fetchSubscription(userId);
          onServer = sub !== null && sub.planType !== "trial";
        }
        if (onServer) {
          // Server is authoritative — drop any stale local pin so an expiry can
          // actually take effect instead of being hidden behind it.
          writeLocalPlan(userId, "trial");
          setLocalPlan(null);
          await broadcastRefresh();
          return;
        }
      }
      writeLocalPlan(userId, plan);
      setLocalPlan(plan === "trial" ? null : plan);
      await broadcastRefresh();
    },
    /** Claim a challenge and add its reward to the user's available credits.
     *  CLIENT_CHALLENGES (First AI Chat, Connect Tally) are granted CLIENT-SIDE
     *  because their server engagement RPCs return 500: we persist the reward
     *  locally, add it to the shown balance, and mark the row Claimed. Other
     *  bonuses still go through the server RPC, which validates completion +
     *  not-already-claimed before granting. */
    claimBonus: async (
      bonusId: string | null,
      actionKey?: string,
      reward = 0,
    ): Promise<SpendResult> => {
      if (!userId) return { success: false, remaining: 0, error: "Not signed in." };
      // Recurring (daily/weekly) client path: claim the CURRENT window once its
      // progress target is met, accumulate the reward, and re-open next window.
      if (actionKey && RECURRING_WINDOW[actionKey]) {
        const uid = (await tokenUserId()) ?? userId;
        const today = new Date().toISOString().slice(0, 10);
        const win = windowId(actionKey, today);
        const def = ENGAGEMENT_BONUSES.find((x) => x.actionKey === actionKey);
        if (!def || readProgressCount(uid, actionKey, today) < def.targetCount) {
          return { success: false, remaining: shownBalance.total, error: "Not eligible yet." };
        }
        if (readClaimedWindows(uid)[actionKey] === win) {
          return { success: false, remaining: shownBalance.total, error: "Already claimed." };
        }
        writeClaimedWindow(uid, actionKey, win);
        const newGrant = addRecurringGrant(uid, reward);
        setRecurringGrant(newGrant);
        setBonuses((prev) =>
          prev.map((b) => (b.actionKey === actionKey ? { ...b, claimed: true, eligible: false } : b)),
        );
        window.dispatchEvent(new Event("riko:credits-changed"));
        return { success: true, remaining: balance.total + claimedTotal(claimed) + newGrant };
      }
      // Client-side path for challenges without a live server bonus row.
      if (actionKey && actionKey in CLIENT_CHALLENGES) {
        if (claimed[actionKey] != null) {
          return { success: false, remaining: shownBalance.total, error: "Already claimed." };
        }
        // Optimistic local write: renders Claimed instantly + counts the reward
        // client-side until the server grant lands (serverClaims still false).
        const next = writeClaimedBonus(userId, actionKey, reward);
        setClaimed(next);
        setBonuses((prev) =>
          prev.map((b) => (b.actionKey === actionKey ? { ...b, claimed: true, eligible: false } : b)),
        );
        // Durably flip the flag AND grant the reward into the real wallet
        // (claim_challenge → referral pool). Idempotent + self-scoped, so it can
        // NEVER reappear or double-grant. Await + refresh so the wallet + server
        // flag reflect it (which then supersedes the client-side count above).
        // Best-effort: if the RPC isn't deployed the claim still works locally.
        await rikoRpc("claim_challenge", { _user_id: userId, _challenge: actionKey });
        await broadcastRefresh();
        return { success: true, remaining: shownBalance.total };
      }
      if (!bonusId) return { success: false, remaining: shownBalance.total, error: "Not eligible yet." };
      const rows = await rikoRpc("claim_bonus_reward", { _user_id: userId, _bonus_id: bonusId });
      const r = rows?.[0];
      if (!r || r.success !== true) {
        await refresh();
        return { success: false, remaining: shownBalance.total, error: String(r?.error ?? "Couldn't claim this bonus.") };
      }
      await broadcastRefresh();
      return { success: true, remaining: balance.total + num(r.credits_granted) };
    },
    /** Record an engagement action (track_engagement_action) — increments the
     *  matching bonus's progress and flips it to eligible once the target is hit.
     *  Fire-and-forget; call it at the real moment the action happens. */
    trackEngagement: async (actionKey: string): Promise<void> => {
      if (!userId) return;
      await rikoRpc("track_engagement_action", { _user_id: userId, _action_key: actionKey });
    },
    redeemReferral: async (code: string): Promise<SpendResult> => {
      if (!userId) return { success: false, remaining: 0, error: "Not signed in." };
      const rows = await rikoRpc("redeem_referral_code", { _user_id: userId, _code: code.trim().toUpperCase() });
      const r = rows?.[0];
      await broadcastRefresh();
      if (!r || r.success !== true) {
        return { success: false, remaining: balance.total, error: String(r?.error ?? r?.message ?? "Invalid or already-used code.") };
      }
      return { success: true, remaining: num(r.remaining, balance.total) };
    },
  };
}

/** Format a credit amount: whole numbers plain, fractional to 1dp. */
export function fmtCredits(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
