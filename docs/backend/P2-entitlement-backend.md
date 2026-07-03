# P2 — Provider-neutral entitlement backend (spec)

> **Lives in the AWS backend repo**, not `riko-ux-prototype`. This is the
> implementation-ready contract; the frontend proxy in P1 already allowlists
> every route named here. Migration DDL: [`billing-schema.sql`](./billing-schema.sql).

**Principle:** the app checks *"does this user/org hold entitlement X?"*, never
*"did they pay via Razorpay or Apple?"*. Both providers write the **same**
`user_entitlements` table. This is what lets an existing Razorpay customer log
into the iOS app and see their plan active without re-paying (acceptance #7, #8).

## 1. How it relates to the existing credit wallet

- **Consumable credit packs** (`day-pass/starter/growth/pro`) keep granting into
  the **existing** wallet via the current path (`payments/pack/verify` →
  credit-grant RPC). P2 only *additionally* records the transaction in
  `billing_transactions` for a unified ledger + idempotency. **Do not fork the
  wallet.**
- **Subscription plans** (`monthly/yearly`) — currently a stubbed `switchPlan()`
  on the frontend — are the new work: they create/refresh a
  `billing_subscriptions` row and upsert `user_entitlements(entitlement_key)`.
- `entitlement_key` is the join between billing and feature-gating. Map plan →
  key in `billing_products` (seeded in the migration).

## 2. Services (backend repo `billing/`)

```
billing/
  entitlementService.ts     upsertEntitlement(userId, orgId, key, {status, validFrom, validUntil, source, subId, usage})
  subscriptionService.ts    upsertSubscription(...)  -> returns subscription row
  productService.ts         resolveProduct(provider, providerProductId) -> billing_products row
  providers/
    razorpay/webhook.ts     (REFACTOR existing) verify sig -> record txn -> upsert sub+entitlement
    apple/verifyTransaction.ts   verify JWS -> record txn -> upsert sub+entitlement
    apple/appStoreNotifications.ts  V2 webhook -> lifecycle -> upsert
    apple/appleClient.ts    App Store Server API client (JWT auth)
    apple/jwsVerifier.ts    verify signed JWS via App Store Server Library
```

**Entitlement upsert (the one convergence point):**
```
upsertEntitlement:
  INSERT INTO user_entitlements (user_id, org_id, entitlement_key, source_provider, source_subscription_id,
                                 status, valid_from, valid_until, usage_limit, usage_remaining)
  VALUES (...)
  ON CONFLICT (user_id, org_id, entitlement_key) DO UPDATE
    SET status=EXCLUDED.status, valid_until=EXCLUDED.valid_until,
        source_provider=EXCLUDED.source_provider, source_subscription_id=EXCLUDED.source_subscription_id,
        updated_at=now();
```
Order inside every verify/webhook handler: **record `billing_transactions`
(idempotent) → upsert `billing_subscriptions` → upsert `user_entitlements`.**

## 3. RPCs / read path (frontend already calls these)

| Route (proxy already allows) | Method | Purpose |
|---|---|---|
| `GET billing/products` | GET | Provider id map (Razorpay + Apple) for the client `productMap`. |
| `GET billing/entitlements/me` | GET | Current user/org entitlements — `[{ key, status, validUntil }]`. Drives "plan active" in the iOS app. |
| `POST payments/apple/verify-transaction` | POST | Native sends signed JWS → verify → upsert → return entitlement. |
| `POST payments/pack/order` \| `/verify` | POST | Existing Razorpay pack flow (now also writes `billing_transactions`). |

Add a matching read RPC, e.g. `get_my_entitlements(_user_id)` (SECURITY DEFINER,
self-scoped by JWT sub like `get_user_credit_balance`), exposed through the same
gateway; or a plain `billing/entitlements/me` Lambda. Frontend consumer (P1 left
a hook stub) reads it to show existing-Razorpay-plan-active on iOS.

## 4. `POST payments/apple/verify-transaction`

Request (from native, forwarded by the proxy with `Authorization: Bearer <jwt>`):
```json
{ "userId": "uuid", "orgId": "uuid|null", "signedTransactionJWS": "x.y.z", "environment": "Sandbox|Production" }
```
Steps: verify JWS (App Store Server Library) → decode productId, transactionId,
originalTransactionId, purchaseDate, expiresDate → `resolveProduct('APPLE_APP_STORE', productId)`
(reject unknown) → **idempotent** upsert `billing_transactions` (unique
`(provider, provider_transaction_id)`) → upsert subscription (consumable: no sub;
subscription: set period + auto_renew) → upsert entitlement → return:
```json
{ "ok": true, "entitlement": { "key": "pro", "status": "active", "validUntil": "2026-08-01T00:00:00Z" } }
```
**Never unlock on client success alone** — only after this verify succeeds.

## 5. Razorpay webhook (REFACTOR, don't rewrite)

Keep signature verification. After it, additionally: record `billing_transactions`
(provider `RAZORPAY`), and for subscription plans upsert
`billing_subscriptions` + `user_entitlements`. Consumable packs keep granting
credits as today; just also log the txn. Net effect: Razorpay and Apple land in
the same entitlement table (acceptance #7).

## 6. `POST webhooks/apple/app-store-server-notifications` (V2)

Dedupe on `notificationUUID` (`apple_notifications` unique) → verify signed
payload → branch on `notificationType`:

| Type | Entitlement effect |
|---|---|
| `SUBSCRIBED`, `DID_RENEW` | status `active`, extend `valid_until` |
| `DID_CHANGE_RENEWAL_STATUS` | set `auto_renew` (access unchanged until expiry) |
| `DID_FAIL_TO_RENEW` | status `past_due` (grace) |
| `EXPIRED`, `GRACE_PERIOD_EXPIRED` | status `expired`/`inactive` |
| `REFUND`, `REVOKE` | status `refunded`/`inactive` immediately |
| `DID_CHANGE_RENEWAL_PREF` | update `internal_plan_id` on next period |

All keyed by `originalTransactionId` → the one subscription row → one entitlement
row. Configure the HTTPS URL in App Store Connect (P6).

## 7. Idempotency (acceptance #11)

- **Transactions:** `UNIQUE(provider, provider_transaction_id)` — duplicate
  verify/webhook = `ON CONFLICT DO NOTHING`/update, never a second grant.
- **Subscriptions:** `UNIQUE(provider, original_transaction_id)` — every renewal
  notification converges on one row.
- **Entitlements:** `UNIQUE(user_id, org_id, entitlement_key)` — status flips in
  place; refunds/expiries can't leave a stale active row.
- **Notifications:** `UNIQUE(notification_uuid)` — Apple redelivery is a no-op.

## 8. Secrets & ops

`APPLE_BUNDLE_ID, APPLE_ISSUER_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY,
APPLE_APP_APPLE_ID, APPLE_ENVIRONMENT` + existing `RAZORPAY_*` → **AWS Secrets
Manager**. verify-transaction is in-VPC (RDS); the App Store Server API call is
egress (mind the VPC endpoint, same lesson as the reminders Lambda). Never log
JWS or private keys.

## 9. Test matrix (backend)

- verify-transaction: valid JWS → active entitlement · duplicate txn → no double
  grant · unknown productId → reject · expired txn → not active.
- notifications: `DID_RENEW` extends · `EXPIRED` disables · `REFUND` disables ·
  `DID_FAIL_TO_RENEW` → past_due · redelivered `notificationUUID` → no-op.
- Razorpay webhook: existing behaviour intact · entitlement row written.
- entitlements/me: existing Razorpay subscriber shows `active` (drives iOS #8).

## 10. Frontend follow-up (this repo, small, after backend lands)

1. Add `fetchMyEntitlements()` in `src/lib/credits.ts` → `GET billing/entitlements/me`;
   render plan-active state in `credits.tsx` (currently the plan cards read the
   wallet's `planType`).
2. Route `switchPlan()` through `startPayment({ planId, billingCycle })` once the
   subscription order/verify endpoints exist (Apple path already works via the
   bridge; Razorpay subscription order is the new backend piece).
