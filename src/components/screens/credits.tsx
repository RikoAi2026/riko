"use client";

/* ═══════════════════════════════════════════════════════════════
   CreditsScreen — the full credit centre, ported from the old app
   (CreditsPage + SubscriptionScreen + the credit components). Shows
   the live wallet, the 4 packs, subscription tiers, engagement
   bonuses, referrals, the per-feature cost table, and the usage log.
   Every action is wired to lib/credits.ts (real client-side ledger).
   ═══════════════════════════════════════════════════════════════ */

import { useState, useSyncExternalStore } from "react";
import {
  Coins, Check, Zap, Gift, Users, Copy, TrendingUp, AlertTriangle,
  MessageSquare, ScanLine, Bell, Phone, Sparkles, Crown, RotateCcw,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import {
  useCredits, fmtCredits, CREDIT_PACKS, CREDIT_COSTS, TIER_LIMITS,
  REFERRAL_CONSTANTS, type PlanType,
} from "@/lib/credits";
import {
  startPayment, restorePurchases, detectPaymentRuntime, type PaymentRuntime,
} from "@/billing";

const toast = (message: string) =>
  window.dispatchEvent(new CustomEvent("riko:toast", { detail: { message } }));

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
  // Base + GST shown explicitly (₹5,000 + 18% GST). The Razorpay order amount is
  // set backend-side and must equal the GST-inclusive total (₹5,900 = 590000 paise).
  { id: "yearly", name: "Yearly", price: "₹5,000 + 18% GST", blurb: "Best value", perks: [`${TIER_LIMITS.YEARLY.purchasedUpfront} credits upfront`, "2 months free", "Priority support"] },
];

const BONUS_ICONS: Record<string, typeof Zap> = {
  Zap, Gift, MessageSquare, LayoutDashboard: TrendingUp, Link: Users, Phone, Download: TrendingUp, MessageCircle: MessageSquare,
};

export function CreditsScreen() {
  const { user } = useAuth();
  const credits = useCredits(user?.id ?? null);
  const { balance, usage, bonuses, referral, purchasedTotal } = credits;
  const [redeemCode, setRedeemCode] = useState("");

  // The payment runtime depends on the native bridge / user-agent, which
  // only exist client-side. useSyncExternalStore renders "UNKNOWN" on the
  // server + first hydration, then swaps to the real runtime — no hydration
  // mismatch, no setState-in-effect. It never changes within a session.
  const runtime = useSyncExternalStore<PaymentRuntime>(
    () => () => {},
    () => detectPaymentRuntime(),
    () => "UNKNOWN",
  );
  const isIosApp = runtime === "IOS_APP";

  const low = balance.total <= 3;

  // Once upgraded, Trial has nowhere to go (no downgrade flow) — drop it from
  // the picker so a paid user only ever sees their current plan. Driven by
  // credits.isSubscribed, which prefers the server's own subscription record
  // (get_subscription_status) and falls back to the wallet's plan, so the free
  // tier disappears the moment RDS says the account is paid — on every device,
  // not just the one that ran the checkout.
  const visiblePlans = credits.isSubscribed ? PLANS.filter((p) => p.id !== "trial") : PLANS;

  // One entry point — the billing router decides Apple IAP (iOS app) vs
  // Razorpay (everywhere else). This component no longer knows either.
  const buy = async (packId: string, _name: string) => {
    if (!user?.id) {
      toast("Please sign in to buy credits.");
      return;
    }
    const res = await startPayment({ planId: packId, userId: user.id, email: user.email });
    switch (res.status) {
      case "success":
        window.dispatchEvent(new CustomEvent("riko:payment-success", {
          detail: { message: `Added ${res.creditsAdded ?? ""} credits!` },
        }));
        void credits.refresh();
        break;
      case "pending":
        toast("Purchase pending — we'll unlock access once it's confirmed.");
        break;
      case "cancelled":
        toast("Payment cancelled.");
        break;
      case "failed":
        toast(res.error);
        break;
    }
  };

  // iOS App Store only — StoreKit restore of prior purchases.
  const restore = async () => {
    if (!user?.id) {
      toast("Please sign in to restore purchases.");
      return;
    }
    toast("Restoring purchases…");
    const res = await restorePurchases(user.id);
    if (res.status === "success") {
      toast("Purchases restored.");
      void credits.refresh();
    } else if (res.status === "failed") {
      toast(res.error);
    }
  };
  const switchPlan = async (p: PlanType, name: string) => {
    // Trial is free — no payment needed.
    if (p === "trial") {
      await credits.setPlan(p);
      toast(`Switched to ${name}.`);
      return;
    }
    if (!user?.id) {
      toast("Please sign in to change your plan.");
      return;
    }
    // Paid plan → the SAME Razorpay checkout the credit packs use. The plan id
    // ("yearly") is accepted by the pack order/verify endpoints (server-side
    // catalog), so this opens the Razorpay test portal exactly like a pack.
    const res = await startPayment({ planId: p, userId: user.id, email: user.email });
    switch (res.status) {
      case "success":
        // Payment verified → mark the account subscribed. setPlan attempts the
        // real server activation first (activate_yearly_subscription: flips
        // plan_type and extends end_subscription_date by a year in RDS) and only
        // falls back to the local override if that RPC isn't reachable. Either
        // way it refreshes the wallet with the newly-granted credits.
        await credits.setPlan(p);
        window.dispatchEvent(new CustomEvent("riko:payment-success", {
          detail: { message: `You're on ${name} now!` },
        }));
        break;
      case "pending":
        toast("Payment pending — we'll switch your plan once it's confirmed.");
        break;
      case "cancelled":
        toast("Payment cancelled.");
        break;
      case "failed":
        toast(res.error);
        break;
    }
  };
  const claim = async (bonusId: string | null, name: string, reward: number, actionKey: string) => {
    const r = await credits.claimBonus(bonusId, actionKey, reward);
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
        <p className="text-[12px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-4)" }}>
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
            <p className="text-[12px] mt-1 capitalize" style={{ color: "var(--text-4)" }}>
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
            { k: "Purchased", v: purchasedTotal ?? balance.purchased },
            { k: "Referral", v: balance.referral },
          ].map((p) => (
            <div key={p.k} className="rounded-lg px-1.5 py-1.5 text-center overflow-hidden" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
              <p className="text-[14px] font-bold tabular-nums" style={{ color: "var(--text-1)" }}>{fmtCredits(p.v)}</p>
              <p className="text-[10px] uppercase tracking-normal leading-tight truncate" style={{ color: "var(--text-4)" }}>{p.k}</p>
            </div>
          ))}
        </div>
        {low && (
          <div className="flex items-center gap-2 mt-3 px-3 py-2 rounded-md text-[12px]" style={{ background: "color-mix(in srgb, var(--orange) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--orange) 28%, transparent)", color: "var(--text-2)" }}>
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
                <span className="absolute -top-2 right-2 text-[12px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full" style={{ background: "var(--green)", color: "#fff" }}>
                  Popular
                </span>
              )}
              <p className="text-[12px] font-bold" style={{ color: "var(--text-1)" }}>{pack.name}</p>
              <p className="text-[20px] font-bold tabular-nums mt-0.5" style={{ color: "var(--green)", fontFamily: "'Space Grotesk', sans-serif" }}>
                {pack.credits}<span className="text-[12px] font-medium" style={{ color: "var(--text-4)" }}> cr</span>
              </p>
              <p className="text-[12px]" style={{ color: "var(--text-4)" }}>{pack.validity} · {pack.bestFor}</p>
              <button
                onClick={() => buy(pack.id, pack.name)}
                className="mt-2 text-[12px] font-semibold py-1.5 rounded-md cursor-pointer flex items-center justify-center gap-1"
                style={{ background: pack.popular ? "var(--green)" : "var(--bg-surface)", color: pack.popular ? "#fff" : "var(--text-1)", border: pack.popular ? "none" : "1px solid var(--border)" }}
              >
                ₹{pack.priceInr}
                {pack.discountPercentage > 0 && (
                  <span className="text-[12px] font-bold px-1 rounded" style={{ background: "color-mix(in srgb, var(--green) 18%, transparent)", color: pack.popular ? "#fff" : "var(--green)" }}>
                    -{pack.discountPercentage}%
                  </span>
                )}
              </button>
            </div>
          ))}
        </div>
        <p className="text-[12px] mt-2.5" style={{ color: "var(--text-4)" }}>
          {isIosApp
            ? "Purchases are handled securely by the App Store."
            : "Payments are processed securely. Credits are added once your payment is confirmed."}
        </p>
      </Card>

      {/* Subscription tiers. Once on a paid plan there's no downgrade path, so
          Trial (free-tier-only) drops out of the picker — showing it next to
          "Current: Yearly" would just invite confusion about downgrading. */}
      <Card>
        <H><Crown size={14} style={{ color: "var(--green)" }} /> Plan</H>
        <div className={visiblePlans.length === 1 ? "grid grid-cols-1" : "grid grid-cols-2 gap-2.5"}>
          {visiblePlans.map((plan) => {
            const active = balance.planType === plan.id;
            return (
              <div key={plan.id} className="rounded-lg p-3 flex flex-col" style={{ background: "var(--bg-primary)", border: `1px solid ${active ? "color-mix(in srgb, var(--green) 45%, transparent)" : "var(--border)"}` }}>
                <p className="text-[12px] font-bold" style={{ color: "var(--text-1)" }}>{plan.name}</p>
                <p className="text-[13px] font-bold" style={{ color: "var(--green)" }}>{plan.price}</p>
                <p className="text-[12px] mb-1.5" style={{ color: "var(--text-4)" }}>{plan.blurb}</p>
                <ul className="flex flex-col gap-0.5 flex-1">
                  {plan.perks.map((perk) => (
                    <li key={perk} className="text-[12px] flex items-start gap-1" style={{ color: "var(--text-3)" }}>
                      <Check size={9} style={{ color: "var(--green)", flexShrink: 0, marginTop: 2 }} /> {perk}
                    </li>
                  ))}
                </ul>
                <button
                  onClick={() => !active && switchPlan(plan.id, plan.name)}
                  disabled={active}
                  className="mt-2 text-[12px] font-semibold py-1.5 rounded-md cursor-pointer disabled:opacity-100"
                  style={{ background: active ? "color-mix(in srgb, var(--green) 14%, transparent)" : "var(--green)", color: active ? "var(--green)" : "#fff", border: active ? "1px solid color-mix(in srgb, var(--green) 30%, transparent)" : "none", cursor: active ? "default" : "pointer" }}
                >
                  {active ? "Current" : "Switch"}
                </button>
              </div>
            );
          })}
        </div>
        {isIosApp && balance.planType === "trial" && (
          <div className="mt-3.5 pt-3.5 flex items-center justify-between gap-2 border-t" style={{ borderColor: "var(--border)" }}>
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
              Already subscribed on another device?
            </p>
            <button
              onClick={restore}
              className="text-[12px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer flex items-center gap-1 flex-shrink-0"
              style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-2)" }}
            >
              <RotateCcw size={12} /> Restore Purchases
            </button>
          </div>
        )}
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
                  <p className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>{b.name}</p>
                  <p className="text-[12px]" style={{ color: "var(--text-4)" }}>{b.description}</p>
                </div>
                <span className="text-[12px] font-bold tabular-nums flex-shrink-0" style={{ color: "var(--green)" }}>+{b.creditsReward}</span>
                {b.claimed ? (
                  <span className="text-[12px] font-semibold px-2 py-1 flex-shrink-0" style={{ color: "var(--text-4)" }}>Claimed</span>
                ) : b.eligible ? (
                  <button
                    onClick={() => claim(b.bonusId, b.name, b.creditsReward, b.actionKey)}
                    className="text-[12px] font-semibold px-2 py-1 rounded-md cursor-pointer flex-shrink-0"
                    style={{ background: "color-mix(in srgb, var(--green) 14%, transparent)", color: "var(--green)" }}
                  >
                    Claim
                  </button>
                ) : b.targetCount > 1 ? (
                  <span className="text-[12px] tabular-nums flex-shrink-0" style={{ color: "var(--text-4)" }} title="Progress">{b.currentCount}/{b.targetCount}</span>
                ) : (
                  <span
                    className="text-[12px] font-semibold px-2 py-1 rounded-md flex-shrink-0"
                    style={{ color: "var(--text-4)", border: "1px solid var(--border)", background: "var(--bg-secondary)" }}
                    title="Complete the action to unlock this reward"
                  >
                    Pending
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      {/* Referrals */}
      <Card>
        <H><Users size={14} style={{ color: "var(--green)" }} /> Refer & earn</H>
        <p className="text-[12px] mb-2.5" style={{ color: "var(--text-2)" }}>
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
            <p className="text-[12px] uppercase tracking-wide" style={{ color: "var(--text-4)" }}>earned</p>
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
          <p className="text-[12px]" style={{ color: "var(--text-4)" }}>No credit activity yet. Chat with Riko or run a skill to get started.</p>
        ) : (
          <div className="flex flex-col gap-0.5">
            {usage.slice(0, 12).map((u, i) => (
              <div key={i} className="flex items-center justify-between py-1 text-[12px]">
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
