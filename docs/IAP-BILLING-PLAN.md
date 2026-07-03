# Apple IAP + Razorpay Billing Router — Implementation Plan

Branch: `hotfixes-in-app-purchase` · Repo: `riko-ux-prototype` (Next.js frontend + thin proxy)

> Status: **PLAN FOR REVIEW — no code written yet.** This is the phased design; the
> acceptance-criteria table at the bottom maps each required outcome to a phase and the
> repo/system that owns it.

---

## 1. Goal

Every payment button must route through **one central billing layer**:

- Inside the **iOS App Store app** → Apple In-App Purchase via StoreKit (through a JS↔native bridge).
- **Everywhere else** (iOS Safari, Android app/browser, desktop, web) → **Razorpay, exactly as today**.
- The **backend becomes the source of truth for entitlements** — the app checks *"does this user have entitlement X?"*, not *"did they pay via Razorpay or Apple?"*.
- Existing Razorpay customers keep working, including when they log into the iOS app.

## 2. Current state (grounded in the code)

| Thing | Where | Notes |
|---|---|---|
| Only **live** payment button | `src/components/screens/credits.tsx` → `buy()` | Loads `checkout.razorpay.com`, opens Razorpay, verifies server-side. |
| Payment client logic | `src/lib/credits.ts` → `createPackOrder()`, `verifyPackPayment()` | Calls proxy `payments/pack/order` + `payments/pack/verify`. |
| Plan switch button | `credits.tsx` → `switchPlan()` | **Stub today** — `setPlan()` is a no-op, shows "coming soon". |
| Server proxy boundary | `src/app/api/riko/[...path]/route.ts` | Allowlists `payments/pack/order|verify`; forwards Cognito JWT as `Authorization: Bearer` past nginx. |
| Auth | `src/lib/auth-context.tsx` → `getValidIdToken()`, `useAuth()` | Anonymous→Cognito; token flows to proxy via `x-riko-token`. |
| Tests | `src/lib/__tests__/*.test.ts` (vitest) | Pattern to follow for new unit tests. |

**Conclusion:** the frontend billing router, platform detection, Apple bridge (JS side), proxy
allowlist, and tests are all buildable *in this repo*. The **Razorpay order/verify Lambdas,
RDS tables, Apple verification, and App Store webhooks live in the AWS backend repo**; the
**native StoreKit code lives in the iOS app project**. Those are specified here as contracts.

## 3. Locked decisions (from review)

1. **Build order:** written plan first (this doc), then code.
2. **iOS app is a WebView wrapper** → use a JS↔native StoreKit bridge (`window.webkit.messageHandlers.rikoBilling`).
3. **IAP trigger:** requested as "iOS user-agent is enough."

### ⚠️ Decision point — UA-only vs UA+bridge

"UA is enough" **conflicts with acceptance criterion _"iOS browser continues using Razorpay."_**
User-agent alone cannot distinguish the App Store app from iOS Safari, and **Safari has no
StoreKit** — pure-UA routing would open Apple IAP in Safari and fail every time.

**Recommendation (assumed in this plan):** detect iOS via UA, **but gate the Apple branch on the
native bridge being present**. This is the only rule that satisfies both "iOS app → Apple IAP" and
"iOS browser → Razorpay," and it's exactly what makes the WebView-wrapper model work (the bridge
only exists inside the app). If you truly want UA-only, we accept that Safari purchases break —
please confirm. The rest of the plan assumes **UA + bridge**.

## 4. Target architecture (frontend)

```
Payment button (credit pack / plan)
        │  startPayment({ planId, userId, ... })
        ▼
  billingRouter.ts ──detectPaymentRuntime()
        │
        ├── IOS_APP  (iOS UA AND bridge present) ─► appleIapProvider ─► StoreKit bridge ─► native
        │                                                                     │ signed JWS
        │                                                          POST /api/riko/payments/apple/verify-transaction
        │
        └── everything else ───────────────────► razorpayProvider ─► Razorpay checkout
                                                                              │ signature
                                                          POST /api/riko/payments/pack/verify (unchanged)

Backend (source of truth): both providers converge on the same entitlement tables.
```

## 5. File-by-file plan — THIS repo

New folder `src/billing/`:

| File | Responsibility |
|---|---|
| `src/billing/types.ts` | `PaymentRuntime`, `PaymentInput`, `PaymentResult`, `BillingProvider` interface. |
| `src/billing/platform.ts` | `detectPaymentRuntime()` — pure, SSR-safe, testable. iOS UA (incl. iPadOS `MacIntel`+touch) + bridge presence → `IOS_APP`; iOS w/o bridge → `IOS_BROWSER`; Android app/browser; `WEB_BROWSER`; `UNKNOWN`. |
| `src/billing/productMap.ts` | Maps internal pack/plan id → `{ razorpayId, appleProductId, billingType }`. Single source so Apple/Razorpay/entitlement ids never drift. Seed from `CREDIT_PACKS` + `PLANS`. |
| `src/billing/providers/razorpayProvider.ts` | **Move** the Razorpay checkout logic out of `credits.tsx` (script load, order → checkout → verify) behind `purchase(input)`. **The only file allowed to touch Razorpay.** |
| `src/billing/providers/appleIapProvider.ts` | JS side of the bridge: `purchase(input)` posts `{type:"PURCHASE", requestId, appleProductId, appUserId}` to `webkit.messageHandlers.rikoBilling`, returns a Promise resolved by the native callback; `restore(userId)` posts `RESTORE_PURCHASES`. |
| `src/billing/bridge.ts` | Installs `window.__rikoBillingResult(requestId, status, payload)` that native calls back into; manages the pending-request map + timeouts. |
| `src/billing/billingRouter.ts` | `startPayment(input)` + `restorePurchases(userId)` — the single entry point every button calls. |
| `src/billing/index.ts` | Barrel export. |

Edits:

| File | Change |
|---|---|
| `src/components/screens/credits.tsx` | Delete inline `loadRazorpay` + `Razorpay*` types + the `buy()` Razorpay body. `buy()` → `startPayment({ planId: pack.id, userId, ... })`. `switchPlan()` → `startPayment` too (subscription products). Add **"Restore Purchases"** button, shown only when runtime is `IOS_APP`. Hide Razorpay-specific copy ("Real Razorpay checkout…") on iOS app. |
| `src/lib/credits.ts` | Keep `createPackOrder`/`verifyPackPayment` but **re-home them under `razorpayProvider`** (or have the provider import them). Add `verifyAppleTransaction(jws, ...)` calling the new proxy route. Optionally add `fetchMyEntitlements()` → `billing/entitlements/me`. |
| `src/app/api/riko/[...path]/route.ts` | Extend the `isPayment` allowlist to also pass `payments/apple/verify-transaction`; add `billing/products` (GET) and `billing/entitlements/me` (GET). Follow the existing JWT-forwarding pattern. **No new auth surface** — same `x-riko-token` → `Authorization: Bearer`. |

Tests (`src/lib/__tests__/` or `src/billing/__tests__/`):

- `platform.test.ts` — iOS+bridge→`IOS_APP`; iOS no bridge→`IOS_BROWSER`; Android+bridge→`ANDROID_APP`; Android browser; desktop→`WEB_BROWSER`; SSR (`window` undefined)→`UNKNOWN`.
- `billingRouter.test.ts` — `IOS_APP` calls `appleIapProvider.purchase`; every other runtime calls `razorpayProvider.purchase` (providers mocked).
- `productMap.test.ts` — every pack/plan resolves to an Apple product id + Razorpay id; no gaps.

> Note (`AGENTS.md`): this repo runs a **modified Next.js** — new/edited `route.ts` must follow the
> existing file's conventions (async `params`, `force-dynamic`), not stock assumptions.

## 6. Web↔Native bridge contract (this repo owns the JS half)

**Web → native** (`window.webkit.messageHandlers.rikoBilling.postMessage`):
```jsonc
{ "type": "PURCHASE", "requestId": "uuid", "appleProductId": "in.rikoai.pro.monthly", "appUserId": "uuid", "orgId": "uuid|null" }
{ "type": "RESTORE_PURCHASES", "requestId": "uuid", "appUserId": "uuid" }
```
**Native → web** (native evaluates JS):
```js
window.__rikoBillingResult(requestId, "success" | "failed" | "cancelled" | "pending", { error?, entitlement? })
```
Rules: native finishes the StoreKit transaction **only after** the backend verify call
returns entitlement OK. Web treats `pending` as non-fatal (show "purchase pending").

## 7. Backend contract (AWS backend repo — spec only, not built here)

- **Tables:** `billing_products`, `billing_subscriptions`, `billing_transactions` (UNIQUE `(provider, provider_transaction_id)` for idempotency), `user_entitlements` (UNIQUE `(user_id, org_id, entitlement_key)`). Full DDL in the source doc §7.1.
- **`POST payments/apple/verify-transaction`** — verify signed JWS (App Store Server Library), decode product/txn/expiry, check product exists, upsert txn+subscription+entitlement, return entitlement. **Never unlock on client success alone.**
- **`POST webhooks/apple/app-store-server-notifications`** (V2) — handle `SUBSCRIBED, DID_RENEW, DID_CHANGE_RENEWAL_STATUS, DID_FAIL_TO_RENEW, EXPIRED, REFUND, REVOKE, GRACE_PERIOD_EXPIRED`.
- **Refactor existing Razorpay webhook** to write the **same** entitlement tables (this is what makes access provider-neutral).
- **`GET billing/products`**, **`GET billing/entitlements/me`** — mappings + current entitlement.
- Secrets (`APPLE_*`, `RAZORPAY_*`) in AWS Secrets Manager; never log JWS/keys.

## 8. Native iOS (iOS app project — spec only, not built here)

`RikoBillingManager` (StoreKit 2): fetch products, `purchase`, verify locally, POST JWS to backend,
`transaction.finish()` after backend ack, `restorePurchases` via `AppStore.sync()` +
`Transaction.currentEntitlements`, listen for transaction updates. WKWebView registers the
`rikoBilling` message handler and bridges to the manager. Reference Swift in source doc §6.

## 9. App Store Connect (manual, Apple console)

Subscription group **Riko Plans** + products: `in.rikoai.starter.monthly/annual`,
`in.rikoai.pro.monthly/annual`, consumables `in.rikoai.credits.1000/5000` (map to existing packs).
Each needs display name, price, review screenshot, localization. **App Review notes must explain how
to reach and test each IAP** (acceptance criterion). Test via StoreKit config file → Sandbox → TestFlight.

## 10. Phases → acceptance criteria

| # | Acceptance criterion | Phase | Owner |
|---|---|---|---|
| 1 | No payment button calls Razorpay directly | P1 | this repo |
| 2 | Payment routing centralized | P1 | this repo |
| 3 | iOS browser continues using Razorpay | P1 | this repo (UA+bridge rule) |
| 4 | Android/web/desktop continue Razorpay | P1 | this repo |
| 5 | iOS App Store app uses Apple IAP | P4 | iOS app + this repo (bridge) |
| 6 | Backend verifies Apple txn before unlocking | P5 | backend |
| 7 | Razorpay + Apple update same entitlement table | P2 | backend |
| 8 | Existing Razorpay customers access paid features on iOS | P2 | backend + this repo (entitlement fetch) |
| 9 | Restore Purchases works on iOS | P4 | iOS app + this repo |
| 10 | Apple renewal/cancel/refund webhooks update entitlement | P6 | backend |
| 11 | Duplicate transactions idempotent | P5/P6 | backend (unique keys) |
| 12 | App Review can see/test all IAP products | P7 | App Store Connect |

**Phase sequence:** P1 frontend router (this branch) → P2 provider-neutral entitlements (backend) →
P3 Apple product mapping → P4 iOS StoreKit bridge → P5 Apple backend verify → P6 App Store
notifications → P7 QA + release. P1 is independently shippable and low-risk (web behavior unchanged;
only the *shape* of how Razorpay is called moves behind the router).

## 11. Edge cases (frontend)

Cancel → "Purchase cancelled", no entitlement · Pending → "Purchase pending" · Backend verify fail →
do not unlock, offer retry · Existing Razorpay user on iOS → show plan active from
`entitlements/me`, never prompt to pay again · Bridge missing on iOS → fall back to Razorpay (don't hang).

## 12. Risks / open items

- **UA-only vs UA+bridge** (§3) — needs your confirm; plan assumes UA+bridge.
- **Apple 30% + price parity** — Apple IAP prices differ from ₹ Razorpay prices; product map must carry Apple price tiers, not reuse Razorpay INR.
- **Consumable credits vs subscriptions** — packs = consumables, plans = auto-renewable; different verify/restore semantics.
- **This branch cut from `master`**, while active dev is on `dev` — confirm P1 targets `master` for the hotfix line, or rebase onto `dev`.

## 13. What ships in P1 (this branch), concretely

New `src/billing/*` (7 files) + tests, `credits.tsx`/`credits.ts` refactor, and the `route.ts`
allowlist additions. **Net user-visible change on web/Android: none** (same Razorpay flow, now
centralized). New capability: an `IOS_APP` runtime that routes to the Apple bridge + a Restore
Purchases button that only appears there.
