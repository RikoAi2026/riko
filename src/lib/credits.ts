"use client";

/* ═══════════════════════════════════════════════════════════════
   credits — the Riko credit system, ported from the old app.

   FAITHFUL to the old riko-ai app's model (src/lib/creditCosts.ts +
   the user_credits / use_credits / get_user_credit_balance backend):
   pools (daily / monthly / purchased / referral), per-feature costs,
   trial tier (5/day, cap 15, 12h reset), 4 credit packs, engagement
   bonuses, referrals. Every number below matches the old app.

   FUNCTIONAL, client-side: the wallet is a real working ledger kept
   in localStorage, keyed per account. Credits genuinely deduct per
   action, block at zero, reset daily, and top up on a pack purchase.

   ── FLIP TO REAL (when Cognito / the RDS ledger is live) ────────
   The backend already exists (deployed Lambdas + RDS functions):
     • balance  → POST /api/riko/rpc/get_user_credit_balance {_user_id}
     • deduct   → POST /api/riko/rpc/use_credits {_user_id,_amount,_feature}
     • referral → redeem_referral_code / get_referral_stats
     • bonus    → claim_bonus_reward {_bonus_id}
   Swap loadWallet()/spend()/topUp() to call those (the RPCs are
   already in the proxy allowlist). The only blocker today is that
   user_credits.user_id is FK'd to auth.users, so a real auth.users
   row (Cognito signup — "Milestone B") must exist first. Until then
   this client ledger is the working stand-in. The UI never changes.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";

/* ---------- the model (byte-identical to the old app) ---------- */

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

/* The 4 packs from the old app's seed (credit_packs). */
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

/* The 8 engagement bonuses from the old app's seed. */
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

/* ---------- the wallet (per account, localStorage) ---------- */

export interface UsageEntry {
  ts: number;
  feature: string;
  amount: number;
  remainingAfter: number;
}

export interface Wallet {
  /** pools, mirroring user_credits */
  daily: number;
  monthly: number;
  purchased: number;
  referral: number;
  planType: PlanType;
  lastDailyReset: number; // epoch ms
  usage: UsageEntry[];
  claimedBonuses: string[]; // actionKeys claimed (one_time)
  referralCode: string;
  referralsCount: number;
  redeemedReferral: boolean;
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

const KEY = (userId: string) => `riko_credits_${userId}`;
const ROUND = (n: number) => Math.round(n * 100) / 100; // costs can be 0.2

function genReferralCode(): string {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "RIKO";
  for (let i = 0; i < 4; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}

function freshWallet(): Wallet {
  return {
    daily: TIER_LIMITS.TRIAL.dailyCredits,
    monthly: 0,
    purchased: 0,
    referral: 0,
    planType: "trial",
    lastDailyReset: Date.now(),
    usage: [],
    claimedBonuses: [],
    referralCode: genReferralCode(),
    referralsCount: 0,
    redeemedReferral: false,
  };
}

/** Trial daily reset: every resetHours (12h), top daily back to the
 *  daily allowance, but never let the WALLET total exceed totalCap (15).
 *  Mirrors the old app's trial reset semantics. */
function applyDailyReset(w: Wallet): Wallet {
  if (w.planType !== "trial") {
    // monthly: top daily to 2 each calendar day
    const dayMs = 24 * 3600 * 1000;
    if (Date.now() - w.lastDailyReset >= dayMs) {
      return { ...w, daily: TIER_LIMITS.MONTHLY.dailyCredits, lastDailyReset: Date.now() };
    }
    return w;
  }
  const resetMs = TIER_LIMITS.TRIAL.resetHours * 3600 * 1000;
  if (Date.now() - w.lastDailyReset < resetMs) return w;
  const cap = TIER_LIMITS.TRIAL.totalCap;
  const otherPools = w.monthly + w.purchased + w.referral;
  const room = Math.max(0, cap - otherPools);
  const newDaily = Math.min(TIER_LIMITS.TRIAL.dailyCredits, room);
  return { ...w, daily: ROUND(Math.max(w.daily, newDaily)), lastDailyReset: Date.now() };
}

function read(userId: string): Wallet {
  if (typeof window === "undefined") return freshWallet();
  try {
    const raw = localStorage.getItem(KEY(userId));
    if (!raw) {
      const w = freshWallet();
      localStorage.setItem(KEY(userId), JSON.stringify(w));
      return w;
    }
    const w = applyDailyReset({ ...freshWallet(), ...(JSON.parse(raw) as Wallet) });
    return w;
  } catch {
    return freshWallet();
  }
}

function write(userId: string, w: Wallet): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(KEY(userId), JSON.stringify(w));
  } catch {
    /* ignore quota */
  }
  notify();
}

/* ---------- pub-sub (React reactivity) ---------- */

const subs = new Set<() => void>();
function notify() {
  for (const fn of subs) fn();
}

/* ---------- public API ---------- */

export function getBalance(userId: string): CreditBalance {
  const w = read(userId);
  const total = ROUND(w.daily + w.monthly + w.purchased + w.referral);
  return {
    daily: w.daily,
    monthly: w.monthly,
    purchased: w.purchased,
    referral: w.referral,
    total,
    planType: w.planType,
    dailyLimit:
      w.planType === "trial" ? TIER_LIMITS.TRIAL.dailyCredits : TIER_LIMITS.MONTHLY.dailyCredits,
    totalCap: w.planType === "trial" ? TIER_LIMITS.TRIAL.totalCap : TIER_LIMITS.MONTHLY.dailyCap,
  };
}

export function featureCost(feature: CreditFeature): number {
  return CREDIT_COSTS[feature] ?? 1;
}

export function hasEnough(userId: string, amount: number): boolean {
  return getBalance(userId).total >= amount;
}

export interface SpendResult {
  success: boolean;
  remaining: number;
  error?: string;
}

/** Deduct credits across pools in priority order (daily → monthly →
 *  referral → purchased), matching the old use_credits drain order
 *  (daily first so the trial allowance is spent before bought credits). */
export function spend(userId: string, amount: number, feature: string): SpendResult {
  const w = read(userId);
  const total = ROUND(w.daily + w.monthly + w.purchased + w.referral);
  if (total < amount) {
    return { success: false, remaining: total, error: "Not enough credits" };
  }
  let left = amount;
  const take = (pool: number): number => {
    const t = Math.min(pool, left);
    left = ROUND(left - t);
    return ROUND(pool - t);
  };
  w.daily = take(w.daily);
  w.monthly = take(w.monthly);
  w.referral = take(w.referral);
  w.purchased = take(w.purchased);
  const remaining = ROUND(w.daily + w.monthly + w.purchased + w.referral);
  w.usage = [{ ts: Date.now(), feature, amount, remainingAfter: remaining }, ...w.usage].slice(0, 100);
  write(userId, w);
  return { success: true, remaining };
}

/** Top up purchased credits from a pack purchase (instant in demo;
 *  FLIP TO REAL: route through razorpay-create-order + purchase-credit-pack). */
export function purchasePack(userId: string, packId: string): SpendResult {
  const pack = CREDIT_PACKS.find((p) => p.id === packId);
  if (!pack) return { success: false, remaining: getBalance(userId).total, error: "Unknown pack" };
  const w = read(userId);
  w.purchased = ROUND(w.purchased + pack.credits);
  w.usage = [
    { ts: Date.now(), feature: `pack:${pack.name}`, amount: -pack.credits, remainingAfter: ROUND(w.daily + w.monthly + w.purchased + w.referral) },
    ...w.usage,
  ].slice(0, 100);
  write(userId, w);
  return { success: true, remaining: getBalance(userId).total };
}

/** Switch the plan tier (monthly/yearly) — grants the tier's credits. */
export function setPlan(userId: string, plan: PlanType): void {
  const w = read(userId);
  w.planType = plan;
  if (plan === "monthly") w.monthly = ROUND(w.monthly + TIER_LIMITS.MONTHLY.monthlyBonus);
  if (plan === "yearly") w.purchased = ROUND(w.purchased + TIER_LIMITS.YEARLY.purchasedUpfront);
  write(userId, w);
}

export interface BonusState extends EngagementBonus {
  claimed: boolean;
}
export function listBonuses(userId: string): BonusState[] {
  const w = read(userId);
  return ENGAGEMENT_BONUSES.map((b) => ({ ...b, claimed: w.claimedBonuses.includes(b.actionKey) }));
}
export function claimBonus(userId: string, actionKey: string): SpendResult {
  const w = read(userId);
  const bonus = ENGAGEMENT_BONUSES.find((b) => b.actionKey === actionKey);
  if (!bonus) return { success: false, remaining: getBalance(userId).total, error: "Unknown bonus" };
  if (w.claimedBonuses.includes(actionKey))
    return { success: false, remaining: getBalance(userId).total, error: "Already claimed" };
  w.claimedBonuses = [...w.claimedBonuses, actionKey];
  w.referral = w.referral; // no-op keep
  w.purchased = ROUND(w.purchased + bonus.creditsReward);
  write(userId, w);
  return { success: true, remaining: getBalance(userId).total };
}

export interface ReferralState {
  code: string;
  count: number;
  maxPerMonth: number;
  earned: number;
  redeemed: boolean;
}
export function referralState(userId: string): ReferralState {
  const w = read(userId);
  return {
    code: w.referralCode,
    count: w.referralsCount,
    maxPerMonth: REFERRAL_CONSTANTS.MAX_REFERRALS_PER_MONTH,
    earned: w.referralsCount * REFERRAL_CONSTANTS.REFERRER_CREDITS,
    redeemed: w.redeemedReferral,
  };
}
/** Redeem someone's referral code → welcome credits (once). */
export function redeemReferral(userId: string, code: string): SpendResult {
  const w = read(userId);
  if (w.redeemedReferral) return { success: false, remaining: getBalance(userId).total, error: "Already redeemed a code" };
  if (!/^RIKO[A-Z0-9]{4}$/.test(code.trim().toUpperCase()))
    return { success: false, remaining: getBalance(userId).total, error: "Invalid code" };
  w.redeemedReferral = true;
  w.referral = ROUND(w.referral + REFERRAL_CONSTANTS.WELCOME_CREDITS);
  write(userId, w);
  return { success: true, remaining: getBalance(userId).total };
}

export function getUsage(userId: string): UsageEntry[] {
  return read(userId).usage;
}

/* ---------- React hook ---------- */

export function useCredits(userId: string | null) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((t) => t + 1);
    subs.add(fn);
    return () => {
      subs.delete(fn);
    };
  }, []);
  const id = userId ?? "anon";
  return {
    balance: getBalance(id),
    usage: getUsage(id),
    bonuses: listBonuses(id),
    referral: referralState(id),
    hasEnough: (amount: number) => hasEnough(id, amount),
    cost: (feature: CreditFeature) => featureCost(feature),
    spend: (amount: number, feature: string) => spend(id, amount, feature),
    spendFeature: (feature: CreditFeature) => spend(id, featureCost(feature), feature.toLowerCase()),
    purchasePack: (packId: string) => purchasePack(id, packId),
    setPlan: (plan: PlanType) => setPlan(id, plan),
    claimBonus: (actionKey: string) => claimBonus(id, actionKey),
    redeemReferral: (code: string) => redeemReferral(id, code),
  };
}

/** Format a credit amount: whole numbers plain, fractional to 1dp. */
export function fmtCredits(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
