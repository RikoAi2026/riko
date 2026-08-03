# Yearly activation — deployed to `riko-dev-payments-pack-verify`

**Status: DEPLOYED to dev 30 Jul 2026.** Prod untouched.

## What activates a yearly subscription

A verified yearly payment now calls `activate_yearly_subscription(_user_id uuid)`,
which sets `plan_type='yearly'`, `is_trial_active=false` and
`end_subscription_date = GREATEST(now(), COALESCE(existing, now())) + 1 year`.

## ⚠️ It is NOT in `payments/plan/verify` — that route does not exist on dev

An earlier version of this doc targeted `payments/plan/verify`. That was wrong:
**the route 404s on the deployed dev backend**, so it never runs. The actual
observed flow (from the dev-server access log) is:

```
POST /api/riko/payments/plan/order   404   ← /payments/plan/* not deployed
POST /api/riko/payments/pack/order   200   ← silent fallback, src/billing/providers/razorpayProvider.ts:74
   … Razorpay Checkout …
POST /api/riko/payments/pack/verify  200   ← the payment verifies HERE
POST /api/riko/payments/plan/verify        ← never called
```

`razorpayProvider` retries a failed plan order through the **pack** route with
the same id, because `yearly` is injected into the backend's `PACKS` catalog as
a hotfix (`yearly: { credits: 900, priceInr: 4999 }`). So `pack-verify` is the
only place a verified yearly payment lands, and that is where the activation
went.

## The deployed patch

Inserted inside the existing `withTransaction` block in `pack-verify`, after the
credit grant and the `credit_transactions` ledger insert, immediately before
`granted = true`:

```js
if (pack.id === "yearly") {
  const act = await client.query(
    `SELECT * FROM activate_yearly_subscription($1::uuid)`,
    [userId],
  );
  if (act.rows.length === 0) {
    throw new Error(`activate_yearly_subscription returned no row for ${userId}`);
  }
  log.info("pack-verify: yearly subscription activated", {
    userId, end_subscription_date: act.rows[0].new_end_subscription_date,
  });
}
```

Three properties that matter:

- **Inside the transaction** — if activation fails the credit grant rolls back
  too, so a paid user never ends up with credits but no subscription. The
  trade-off: a broken `activate_yearly_subscription` makes yearly purchases
  *fail* rather than half-succeed. That is the safer failure, but it means the
  DB function must exist and work.
- **After both HMAC checks** (`grant_token` and `razorpay_signature`) — it
  cannot fire without a genuinely verified payment.
- **`userId` comes from `cognitoSubFromEvent(event)`** — the verified JWT, never
  the request body.

## Why the RPC is not in the gateway catalog

`activate_yearly_subscription` is deliberately **absent** from
`riko-dev-rpc-api`'s catalog. The web proxy has no per-function allowlist
(`src/app/api/riko/[...path]/route.ts:79-80` — `isAllowedRpc = rpcName !== ""`
forwards every `rpc/*` POST), so cataloguing a `SECURITY DEFINER` "grant a year"
RPC would let any signed-in browser upgrade itself for free. The Lambda reaches
it over its own DB connection instead.

`get_subscription_status` **is** catalogued (and in `SELF_SCOPED_USER_FNS`, so it
can only ever report on the caller's own account).

## Verify a real purchase

```sql
SELECT user_id, plan_type, is_trial_active, end_subscription_date, updated_at
FROM user_credits WHERE user_id = '<test user>';
```

Run a yearly checkout in the Razorpay **test** portal. Expect `plan_type` →
`yearly`, `is_trial_active` → `false`, `end_subscription_date` ≈ one year out,
plus 900 credits. Note the handler is idempotent on
`credit_transactions.razorpay_payment_id`: a replayed payment id short-circuits
before the grant, so it will not re-extend the subscription.

## Artifacts / rollback

`Desktop\AWS\pack-verify-yearly\` — `pack-verify-BEFORE.zip` (rollback),
`pack-verify-AFTER.zip` (deployed), `patch.mjs`.

```bash
aws lambda update-function-code --region ap-south-1 \
  --function-name riko-dev-payments-pack-verify \
  --zip-file fileb://.../pack-verify-BEFORE.zip
```

CodeSha256: before `8ZMBMXkaLeKu5MufT1ct6yjTEjt7ts3qfh7x+d7JXRw=`, after
`cB+NxqwaL9lwnejA61lXfpXl2NeIw7YbU+96qPSRjcc=`.

## Frontend follow-up

`setPlan("yearly")` in `src/lib/credits.ts` now tries the activation RPC, then
asks `get_subscription_status` whether the server already knows, and only writes
the localStorage override as a last resort. With this Lambda deployed the server
path wins, so the override stops being written.

The override machinery itself (`readLocalPlan` / `writeLocalPlan` / `PLAN_RANK` /
`effectivePlan`, `src/lib/credits.ts`) is now dead weight for yearly and can be
removed once a real purchase is confirmed end-to-end — it can otherwise pin a
stale `yearly` and mask an expiry.

## Note on drift

This is a patch applied directly to the deployed bundle; the committed backend
template is behind the deployed API and does not contain it. **A future
source-based deploy of `pack-verify` will silently revert this**, exactly as it
would revert the `yearly` PACKS hotfix it depends on.
