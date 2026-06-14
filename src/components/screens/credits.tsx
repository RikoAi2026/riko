"use client";

/* ═══════════════════════════════════════════════════════════════
   CreditsScreen — the full credit centre, ported from the old app
   (CreditsPage + SubscriptionScreen + the credit components). Shows
   the live wallet, the 4 packs, subscription tiers, engagement
   bonuses, referrals, the per-feature cost table, and the usage log.
   Every action is wired to lib/credits.ts (real client-side ledger).
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import {
  Coins, Check, Zap, Gift, Users, Copy, TrendingUp, AlertTriangle,
  MessageSquare, ScanLine, Bell, Phone, Sparkles, Crown,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import {
  useCredits, fmtCredits, CREDIT_PACKS, CREDIT_COSTS, TIER_LIMITS,
  REFERRAL_CONSTANTS, createPackOrder, verifyPackPayment, type PlanType,
} from "@/lib/credits";

const toast = (message: string) =>
  window.dispatchEvent(new CustomEvent("riko:toast", { detail: { message } }));

/* Razorpay Checkout — loaded on demand (Stage C live payments). */
interface RazorpayResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}
interface RazorpayOptions {
  key: string;
  order_id: string;
  amount: number;
  currency: string;
  name: string;
  description?: string;
  prefill?: { email?: string; name?: string };
  theme?: { color?: string };
  handler: (r: RazorpayResponse) => void;
  modal?: { ondismiss?: () => void };
}
interface RazorpayInstance {
  open: () => void;
}
declare global {
  interface Window {
    Razorpay?: new (o: RazorpayOptions) => RazorpayInstance;
  }
}

function loadRazorpay(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === "undefined") return resolve(false);
    if (window.Razorpay) return resolve(true);
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.body.appendChild(s);
  });
}

const COST_ROWS: { feature: keyof typeof CREDIT_COSTS; label: string; icon: typeof MessageSquare }[] = [
  { feature: "AI_CHAT", label: "AI chat message", icon: MessageSquare },
  { feature: "OCR_DOCUMENT", label: "OCR a document", icon: ScanLine },
  { feature: "WHATSAPP_SUMMARY", label: "WhatsApp summary", icon: Phone },
  { feature: "WHATSAPP_MESSAGE", label: "WhatsApp message", icon: Phone },
  { feature: "AI_SCREEN_INSIGHT", label: "Screen insight", icon: Sparkles },
  { feature: "NOTIFICATION", label: "Notification", icon: Bell },
];

const PLANS: { id: PlanType; name: string; price: string; blurb: string; perks: string[] }[] = [
  { id: "trial", name: "Trial", price: "Free", blurb: "Try Riko, no card needed", perks: [`${TIER_LIMITS.TRIAL.dailyCredits} credits/day`, `Up to ${TIER_LIMITS.TRIAL.totalCap} banked`, "Resets every 12h"] },
  { id: "monthly", name: "Monthly", price: "₹499/mo", blurb: "For regular use", perks: [`${TIER_LIMITS.MONTHLY.dailyCredits} credits/day`, `+${TIER_LIMITS.MONTHLY.monthlyBonus} bonus monthly`, `Cap ${TIER_LIMITS.MONTHLY.dailyCap}`] },
  { id: "yearly", name: "Yearly", price: "₹4,999/yr", blurb: "Best value", perks: [`${TIER_LIMITS.YEARLY.purchasedUpfront} credits upfront`, "2 months free", "Priority support"] },
];

const BONUS_ICONS: Record<string, typeof Zap> = {
  Zap, Gift, MessageSquare, LayoutDashboard: TrendingUp, Link: Users, Phone, Download: TrendingUp, MessageCircle: MessageSquare,
};

export function CreditsScreen() {
  const { user } = useAuth();
  const credits = useCredits(user?.id ?? null);
  const { balance, usage, bonuses, referral } = credits;
  const [redeemCode, setRedeemCode] = useState("");

  const low = balance.total <= 3;

  const buy = async (packId: string, _name: string) => {
    // Step 1 — backend creates a Razorpay order (returns the public key + a
    // signed grant token binding this order to the pack's credit count).
    const ord = await createPackOrder(packId);
    if (!ord.ok) {
      toast(ord.error);
      return;
    }
    const ready = await loadRazorpay();
    if (!ready || !window.Razorpay) {
      toast("Couldn't open the payment window. Please try again.");
      return;
    }
    const o = ord.order;
    // Step 2 — Razorpay's hosted Checkout collects the payment.
    const rzp = new window.Razorpay({
      key: o.key_id,
      order_id: o.order_id,
      amount: o.amount,
      currency: o.currency,
      name: "Riko",
      description: `${o.pack.name} · ${o.pack.credits} credits`,
      prefill: { email: user?.email },
      theme: { color: "#16A34A" },
      // Step 3 — verify the signature server-side, then credits are granted.
      handler: async (resp) => {
        const v = await verifyPackPayment({
          razorpay_payment_id: resp.razorpay_payment_id,
          razorpay_order_id: resp.razorpay_order_id,
          razorpay_signature: resp.razorpay_signature,
          pack_id: packId,
          grant_token: o.grant_token,
        });
        if (v.ok) {
          toast(`Added ${v.creditsAdded} credits — balance ${v.newTotal ?? "updated"}.`);
          void credits.refresh();
        } else {
          toast(v.error ?? "Payment couldn't be confirmed.");
        }
      },
      modal: { ondismiss: () => toast("Payment cancelled.") },
    });
    rzp.open();
  };
  const switchPlan = async (p: PlanType, name: string) => {
    await credits.setPlan(p);
    toast(`Plan changes go live with card payments — ${name} coming soon.`);
  };
  const claim = async (key: string, name: string, reward: number) => {
    const r = await credits.claimBonus(key);
    toast(r.success ? `Claimed ${name} — +${reward} credits.` : r.error ?? "Can't claim.");
  };
  const redeem = async () => {
    const r = await credits.redeemReferral(redeemCode);
    toast(r.success ? `Code applied — +${REFERRAL_CONSTANTS.WELCOME_CREDITS} credits.` : r.error ?? "Invalid code.");
    if (r.success) setRedeemCode("");
  };
  const copyCode = () => {
    navigator.clipboard?.writeText(referral.code).catch(() => {});
    toast(`Referral code ${referral.code} copied.`);
  };

  const Card = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
    <div className={`rounded-xl p-4 ${className}`} style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      {children}
    </div>
  );
  const H = ({ children }: { children: React.ReactNode }) => (
    <h2 className="text-[13px] font-bold mb-3 flex items-center gap-1.5" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>
      {children}
    </h2>
  );

  return (
    <div className="max-w-3xl mx-auto px-4 md:px-6 py-5 flex flex-col gap-4 pb-24">
      {/* Header */}
      <div>
        <p className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-4)" }}>
          Your wallet
        </p>
        <h1 className="text-[22px] font-bold" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>
          Credits
        </h1>
      </div>

      {/* Balance card */}
      <Card>
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Coins size={22} style={{ color: low ? "var(--orange)" : "var(--green)" }} />
              <span className="text-[34px] font-bold tabular-nums leading-none" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>
                {fmtCredits(balance.total)}
              </span>
              <span className="text-[12px] mt-2" style={{ color: "var(--text-3)" }}>credits left</span>
            </div>
            <p className="text-[11px] mt-1 capitalize" style={{ color: "var(--text-4)" }}>
              {balance.planType} plan · {balance.dailyLimit}/day allowance
            </p>
          </div>
          <Crown size={18} style={{ color: balance.planType === "trial" ? "var(--text-4)" : "var(--green)" }} />
        </div>
        {/* pool breakdown */}
        <div className="grid grid-cols-4 gap-2 mt-4">
          {[
            { k: "Daily", v: balance.daily },
            { k: "Monthly", v: balance.monthly },
            { k: "Purchased", v: balance.purchased },
            { k: "Referral", v: balance.referral },
          ].map((p) => (
            <div key={p.k} className="rounded-lg px-2 py-1.5 text-center" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
              <p className="text-[14px] font-bold tabular-nums" style={{ color: "var(--text-1)" }}>{fmtCredits(p.v)}</p>
              <p className="text-[9px] uppercase tracking-wide" style={{ color: "var(--text-4)" }}>{p.k}</p>
            </div>
          ))}
        </div>
        {low && (
          <div className="flex items-center gap-2 mt-3 px-3 py-2 rounded-md text-[11.5px]" style={{ background: "color-mix(in srgb, var(--orange) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--orange) 28%, transparent)", color: "var(--text-2)" }}>
            <AlertTriangle size={13} style={{ color: "var(--orange)", flexShrink: 0 }} />
            You&apos;re low on credits. Top up below to keep chatting and running skills.
          </div>
        )}
      </Card>

      {/* Buy credits — packs */}
      <Card>
        <H><Coins size={14} style={{ color: "var(--green)" }} /> Buy credits</H>
        <div className="grid grid-cols-2 gap-2.5">
          {CREDIT_PACKS.map((pack) => (
            <div key={pack.id} className="rounded-lg p-3 flex flex-col relative" style={{ background: "var(--bg-primary)", border: `1px solid ${pack.popular ? "color-mix(in srgb, var(--green) 45%, transparent)" : "var(--border)"}` }}>
              {pack.popular && (
                <span className="absolute -top-2 right-2 text-[8.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full" style={{ background: "var(--green)", color: "#fff" }}>
                  Popular
                </span>
              )}
              <p className="text-[12px] font-bold" style={{ color: "var(--text-1)" }}>{pack.name}</p>
              <p className="text-[20px] font-bold tabular-nums mt-0.5" style={{ color: "var(--green)", fontFamily: "'Space Grotesk', sans-serif" }}>
                {pack.credits}<span className="text-[10px] font-medium" style={{ color: "var(--text-4)" }}> cr</span>
              </p>
              <p className="text-[10px]" style={{ color: "var(--text-4)" }}>{pack.validity} · {pack.bestFor}</p>
              <button
                onClick={() => buy(pack.id, pack.name)}
                className="mt-2 text-[12px] font-semibold py-1.5 rounded-md cursor-pointer flex items-center justify-center gap-1"
                style={{ background: pack.popular ? "var(--green)" : "var(--bg-surface)", color: pack.popular ? "#fff" : "var(--text-1)", border: pack.popular ? "none" : "1px solid var(--border)" }}
              >
                ₹{pack.priceInr}
                {pack.discountPercentage > 0 && (
                  <span className="text-[9px] font-bold px-1 rounded" style={{ background: "color-mix(in srgb, var(--green) 18%, transparent)", color: pack.popular ? "#fff" : "var(--green)" }}>
                    -{pack.discountPercentage}%
                  </span>
                )}
              </button>
            </div>
          ))}
        </div>
        <p className="text-[10px] mt-2.5" style={{ color: "var(--text-4)" }}>
          Demo: purchase tops up instantly. Real Razorpay checkout flips on with payment keys.
        </p>
      </Card>

      {/* Subscription tiers */}
      <Card>
        <H><Crown size={14} style={{ color: "var(--green)" }} /> Plan</H>
        <div className="grid grid-cols-3 gap-2.5">
          {PLANS.map((plan) => {
            const active = balance.planType === plan.id;
            return (
              <div key={plan.id} className="rounded-lg p-3 flex flex-col" style={{ background: "var(--bg-primary)", border: `1px solid ${active ? "color-mix(in srgb, var(--green) 45%, transparent)" : "var(--border)"}` }}>
                <p className="text-[12px] font-bold" style={{ color: "var(--text-1)" }}>{plan.name}</p>
                <p className="text-[13px] font-bold" style={{ color: "var(--green)" }}>{plan.price}</p>
                <p className="text-[9.5px] mb-1.5" style={{ color: "var(--text-4)" }}>{plan.blurb}</p>
                <ul className="flex flex-col gap-0.5 flex-1">
                  {plan.perks.map((perk) => (
                    <li key={perk} className="text-[10px] flex items-start gap-1" style={{ color: "var(--text-3)" }}>
                      <Check size={9} style={{ color: "var(--green)", flexShrink: 0, marginTop: 2 }} /> {perk}
                    </li>
                  ))}
                </ul>
                <button
                  onClick={() => !active && switchPlan(plan.id, plan.name)}
                  disabled={active}
                  className="mt-2 text-[11px] font-semibold py-1.5 rounded-md cursor-pointer disabled:opacity-100"
                  style={{ background: active ? "color-mix(in srgb, var(--green) 14%, transparent)" : "var(--green)", color: active ? "var(--green)" : "#fff", border: active ? "1px solid color-mix(in srgb, var(--green) 30%, transparent)" : "none", cursor: active ? "default" : "pointer" }}
                >
                  {active ? "Current" : "Switch"}
                </button>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Engagement bonuses */}
      <Card>
        <H><Zap size={14} style={{ color: "var(--green)" }} /> Earn free credits</H>
        <div className="flex flex-col gap-1.5">
          {bonuses.map((b) => {
            const Icon = BONUS_ICONS[b.icon] ?? Gift;
            return (
              <div key={b.actionKey} className="flex items-center gap-2.5 px-2.5 py-2 rounded-md" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
                <Icon size={14} style={{ color: "var(--green)", flexShrink: 0 }} />
                <div className="flex-1 min-w-0">
                  <p className="text-[11.5px] font-semibold" style={{ color: "var(--text-1)" }}>{b.name}</p>
                  <p className="text-[10px]" style={{ color: "var(--text-4)" }}>{b.description}</p>
                </div>
                <span className="text-[11px] font-bold tabular-nums flex-shrink-0" style={{ color: "var(--green)" }}>+{b.creditsReward}</span>
                {b.actionType === "one_time" && (
                  <button
                    onClick={() => !b.claimed && claim(b.actionKey, b.name, b.creditsReward)}
                    disabled={b.claimed}
                    className="text-[10.5px] font-semibold px-2 py-1 rounded-md cursor-pointer flex-shrink-0"
                    style={{ background: b.claimed ? "transparent" : "color-mix(in srgb, var(--green) 14%, transparent)", color: b.claimed ? "var(--text-4)" : "var(--green)", cursor: b.claimed ? "default" : "pointer" }}
                  >
                    {b.claimed ? "Claimed" : "Claim"}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      {/* Referrals */}
      <Card>
        <H><Users size={14} style={{ color: "var(--green)" }} /> Refer & earn</H>
        <p className="text-[11.5px] mb-2.5" style={{ color: "var(--text-2)" }}>
          Share your code — you get <strong>{REFERRAL_CONSTANTS.REFERRER_CREDITS}</strong> credits per signup
          (up to {REFERRAL_CONSTANTS.MAX_REFERRALS_PER_MONTH}/mo), they get <strong>{REFERRAL_CONSTANTS.WELCOME_CREDITS}</strong>.
        </p>
        <div className="flex items-center gap-2">
          <div className="flex-1 flex items-center justify-between px-3 py-2 rounded-md" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
            <span className="text-[14px] font-bold tracking-widest" style={{ color: "var(--text-1)", fontFamily: "'JetBrains Mono', monospace" }}>{referral.code}</span>
            <button onClick={copyCode} className="cursor-pointer" style={{ color: "var(--text-3)" }} aria-label="Copy code"><Copy size={14} /></button>
          </div>
          <div className="text-center px-3">
            <p className="text-[14px] font-bold tabular-nums" style={{ color: "var(--green)" }}>{referral.earned}</p>
            <p className="text-[9px] uppercase tracking-wide" style={{ color: "var(--text-4)" }}>earned</p>
          </div>
        </div>
        {!referral.redeemed && (
          <div className="flex items-center gap-2 mt-2.5">
            <input
              value={redeemCode}
              onChange={(e) => setRedeemCode(e.target.value.toUpperCase())}
              placeholder="Have a code? Enter it"
              className="flex-1 text-[12px] px-3 py-2 rounded-md outline-none"
              style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-1)" }}
            />
            <button onClick={redeem} disabled={!redeemCode.trim()} className="text-[12px] font-semibold px-3 py-2 rounded-md cursor-pointer disabled:opacity-50" style={{ background: "var(--green)", color: "#fff" }}>
              Apply
            </button>
          </div>
        )}
      </Card>

      {/* How credits work — cost table */}
      <Card>
        <H><Sparkles size={14} style={{ color: "var(--green)" }} /> What costs credits</H>
        <div className="flex flex-col gap-1">
          {COST_ROWS.map((r) => (
            <div key={r.feature} className="flex items-center justify-between py-1.5" style={{ borderBottom: "1px solid var(--border)" }}>
              <span className="flex items-center gap-2 text-[12px]" style={{ color: "var(--text-2)" }}>
                <r.icon size={13} style={{ color: "var(--text-4)" }} /> {r.label}
              </span>
              <span className="text-[12px] font-bold tabular-nums" style={{ color: "var(--text-1)" }}>
                {fmtCredits(CREDIT_COSTS[r.feature])} cr
              </span>
            </div>
          ))}
        </div>
      </Card>

      {/* Usage log */}
      <Card>
        <H><TrendingUp size={14} style={{ color: "var(--green)" }} /> Recent activity</H>
        {usage.length === 0 ? (
          <p className="text-[11.5px]" style={{ color: "var(--text-4)" }}>No credit activity yet. Chat with Riko or run a skill to get started.</p>
        ) : (
          <div className="flex flex-col gap-0.5">
            {usage.slice(0, 12).map((u, i) => (
              <div key={i} className="flex items-center justify-between py-1 text-[11.5px]">
                <span style={{ color: "var(--text-3)" }}>
                  {u.feature.startsWith("pack:") ? `Bought ${u.feature.slice(5)}` : u.feature.replace(/_/g, " ")}
                </span>
                <span className="flex items-center gap-2">
                  <span className="font-bold tabular-nums" style={{ color: u.amount < 0 ? "var(--green)" : "var(--text-2)" }}>
                    {u.amount < 0 ? "+" : "−"}{fmtCredits(Math.abs(u.amount))}
                  </span>
                  <span className="tabular-nums" style={{ color: "var(--text-4)" }}>{fmtCredits(u.remainingAfter)} left</span>
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
