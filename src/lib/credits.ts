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
  { actionKey: "view_wrapped", name: "View Wrapped Summary", description: "View your yearly wrapped summary", creditsReward: 5, actionType: "one_time", targetCount: 1, icon: "Gift" },
  { actionKey: "daily_5_chats", name: "Daily Chats", description: "Have 5 AI conversations in a day", creditsReward: 2, actionType: "daily", targetCount: 5, icon: "MessageCircle" },
  { actionKey: "daily_dashboard_visit", name: "Daily Dashboard", description: "Visit your dashboard", creditsReward: 1, actionType: "daily", targetCount: 1, icon: "LayoutDashboard" },
  { actionKey: "weekly_power_user", name: "Power User", description: "Use Riko 5 days in a week", creditsReward: 10, actionType: "weekly", targetCount: 5, icon: "Zap" },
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
  planType: PlanType;
  dailyLimit: number;
  totalCap: number;
}

export interface SpendResult {
  success: boolean;
  remaining: number;
  error?: string;
}

export interface BonusState extends EngagementBonus {
  claimed: boolean;
}

export interface ReferralState {
  code: string;
  count: number;
  maxPerMonth: number;
  earned: number;
  redeemed: boolean;
}

const EMPTY_BALANCE: CreditBalance = {
  daily: 0, monthly: 0, purchased: 0, referral: 0, total: 0,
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
    planType: (plan === "monthly" || plan === "yearly" ? plan : "trial") as PlanType,
    dailyLimit: num(r.daily_limit, 5),
    totalCap: num(r.total_cap, 15),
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

/* ---------- React hook ---------- */

export function useCredits(userId: string | null) {
  const [balance, setBalance] = useState<CreditBalance>(EMPTY_BALANCE);
  const [usage, setUsage] = useState<UsageEntry[]>([]);
  const [referral, setReferral] = useState<ReferralState>(EMPTY_REFERRAL);
  const [loading, setLoading] = useState(true);
  // True once a real RDS balance has loaded. When the credit backend is
  // unreachable (e.g. the pure Vercel mock with no API base), this stays
  // false and the chat gate below never blocks — credits only gate where
  // the live wallet actually answers.
  const [live, setLive] = useState(false);

  const refresh = useCallback(async () => {
    if (!userId) {
      setBalance(EMPTY_BALANCE);
      setLive(false);
      setLoading(false);
      return;
    }
    const [bal, ref] = await Promise.all([fetchBalance(userId), fetchReferral(userId)]);
    if (bal) {
      setBalance(bal);
      setLive(true);
    }
    if (ref) setReferral(ref);
    setUsage(readUsage(userId));
    setLoading(false);
  }, [userId]);

  useEffect(() => {
    setLoading(true);
    void refresh();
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
      await refresh();
      return { success: true, remaining };
    },
    [userId, refresh, balance.total],
  );

  return {
    balance,
    usage,
    referral,
    loading,
    // Display-only until the bonus-claim endpoint is exposed.
    bonuses: ENGAGEMENT_BONUSES.map((b): BonusState => ({ ...b, claimed: false })),
    // Gate only when a real wallet has loaded. Permissive while loading and
    // when the backend is unreachable; server-side use_credits is the real gate.
    hasEnough: (amount: number) => !live || balance.total >= amount,
    cost: (feature: CreditFeature) => featureCost(feature),
    refresh,
    spend,
    spendFeature: (feature: CreditFeature) => spend(featureCost(feature), feature.toLowerCase()),
    purchasePack: async (_packId: string): Promise<SpendResult> => ({
      success: false,
      remaining: balance.total,
      error: "Card payments (Razorpay) are being wired up — top-ups go live shortly.",
    }),
    setPlan: async (_plan: PlanType): Promise<void> => {
      /* Plan changes arrive with the subscription/payment endpoints. */
    },
    claimBonus: async (_actionKey: string): Promise<SpendResult> => ({
      success: false,
      remaining: balance.total,
      error: "Bonus claiming goes live with the next release.",
    }),
    redeemReferral: async (code: string): Promise<SpendResult> => {
      if (!userId) return { success: false, remaining: 0, error: "Not signed in." };
      const rows = await rikoRpc("redeem_referral_code", { _user_id: userId, _code: code.trim().toUpperCase() });
      const r = rows?.[0];
      await refresh();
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
