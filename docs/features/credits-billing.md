# Credits & billing

> Status: Living · Last verified: 2026-08-01 · Code: `src/lib/credits.ts`,
> `src/components/screens/credits.tsx`, `src/billing/providers/{razorpayProvider,appleIapProvider}.ts`,
> `src/components/credits/`

## The model

A credit wallet gates paid features; **1 `AI_CHAT` credit = 1 chat question** (agent or
legacy — the debit sits upstream of that branch in `handleSend`). The Credits screen
shows the live wallet, packs, tiers, engagement bonuses, referrals, per-feature costs and
the usage log.

| Pack | Credits | Price | | Tier | Notes |
|---|---|---|---|---|---|
| Day Pass | 200 | ₹79 | | TRIAL | 5 free credits/day, cap 15; trial banner + badge |
| Starter | 100 | ₹299 | | YEARLY | 900 upfront credits, `end_subscription_date` +1y |
| Growth | 500 | ₹1,299 | | | |
| Pro | 1,500 | ₹2,999 | | | |

## Plan activation (the subtle part)

After a verified Razorpay payment, `setPlan("yearly")` tries **server-authoritative
activation first** (`activate_yearly_subscription` → flips `plan_type`, extends
`end_subscription_date` in RDS) and asks `get_subscription_status` before falling back to
a **local override** (`localStorage` pin) — the fallback exists because the activation
RPC is deliberately NOT in the public gateway catalog (a SECURITY DEFINER "grant a year"
RPC must not be browser-callable). When the server already says paid, any local pin is
cleared so a later expiry can actually take effect. Success fires `riko:payment-success`
(celebration modal). Trial is hidden from the plan picker once on a paid plan.

## Providers

- **Razorpay** — packs and the yearly Switch button share the order/verify endpoints.
- **Apple IAP** — hands the auth token + verify URL through so credits update (iOS app).

## Honest-wallet rule

Credits only gate where the live wallet actually answers: if the credit backend is
unreachable, `live` stays false and chat is **not** blocked — a backend blip must not
lock paying users out.

## Limitations & risks

- **Unit economics are underwater at current prices**: an agent question costs real model
  spend (₹1.6–4.2 observed) against ₹0.40–2.99 revenue per credit. Standing decision
  needed: price, cost cap, or accept as CAC.
- The local-plan override is per-device; until the payments Lambda owns activation fully,
  a second device may briefly show the stale plan.
- Client-side challenge claims (First AI Chat, Connect Tally) persist in localStorage
  because their server RPCs 500 — a cleared browser forgets claimed rewards.
- A failed agent run still consumed model spend; the user's credit is not auto-refunded.
