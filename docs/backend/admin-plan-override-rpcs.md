# Admin plan-override RPCs — `admin_set_user_yearly` / `admin_reset_user_trial`

**Status: deployed on dev (1 Aug 2026); `p_days` added 4 Aug 2026.** Frontend is
wired and inert until these two RDS functions exist AND `riko-dev-rpc-api`'s catalog
knows their names **and args** — the `admin_reset_user_trial` entry must include
`p_days` (see §2) or the trial-length slider 404s.

Powers the **Plan** control in the admin Users & Orgs drawer
(`src/components/admin/user-detail-drawer.tsx`) so staff can flip a user onto
Yearly or back to a fresh trial — to exercise the trial-banner / expiry-lock
states without a Razorpay round-trip. The trial length is admin-chosen via a
1–30 day slider (`resetUserTrial(userId, days)` → `p_days`); it defaults to 7.

## Why admin-named (not self-scoped)

The web proxy has **no per-function allowlist** — it forwards every `rpc/*` POST
(`src/app/api/riko/[...path]/route.ts:79`). Its one web-side check is that any
`admin_*` / `*admin*` RPC is **platform-admin only**
(`route.ts:279`). So an `admin_`-named RPC is reachable only by staff, whereas a
self-scoped `reset_trial(_user_id)` in the catalog would let **any signed-in
browser re-roll its own trial (or grant itself Yearly) for free** — the exact
reason `activate_yearly_subscription` is kept OUT of the catalog
(see `yearly-activation-lambda-patch.md`).

Both functions take an explicit `p_user_id` (same convention as
`admin_list_users` / `admin_user_detail`) and are called via `adminRpc(...)`,
which sends the caller's Cognito token for the proxy's staff gate.
`admin_reset_user_trial` also takes an optional `p_days integer DEFAULT 7`
(clamped 1–30 in the function) so the slider can pick the trial length.

## 1. RDS functions (run once on the dev RDS)

Columns written on `user_credits`: `plan_type`, `is_trial_active`,
`trial_start_date`, `trial_end_date`, `end_subscription_date`, `updated_at`.

```sql
-- Move a user onto the Yearly plan AND grant the 900 upfront credits, exactly
-- like a real yearly purchase (pack-verify: purchased_credits + lifetime_credits
-- _purchased += 900, plus a 'purchase' credit_transactions ledger row). Atomic:
-- plan flip + grant + ledger in one function. Re-run with CREATE OR REPLACE —
-- no catalog/Lambda change (same name + args).
CREATE OR REPLACE FUNCTION admin_set_user_yearly(p_user_id uuid)
RETURNS TABLE (plan_type text, end_subscription_date timestamptz, is_trial_active boolean, credits_granted integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_grant integer := 900;   -- TIER_LIMITS.YEARLY.purchasedUpfront (matches pack-verify)
BEGIN
  -- 1. Flip the plan + add the upfront credits to the purchased pool.
  UPDATE user_credits uc
     SET plan_type                  = 'yearly',
         is_trial_active            = false,
         end_subscription_date      = GREATEST(now(), COALESCE(uc.end_subscription_date, now()))
                                       + interval '1 year',
         purchased_credits          = uc.purchased_credits + v_grant,
         lifetime_credits_purchased = uc.lifetime_credits_purchased + v_grant,
         updated_at                 = now()
   WHERE uc.user_id = p_user_id;

  -- 2. Ledger row so the purchased-total / lifetime figure reflects the grant
  --    (same shape as pack-verify; no Razorpay ids for an admin grant).
  IF FOUND THEN
    INSERT INTO credit_transactions
      (user_id, amount, transaction_type, razorpay_order_id, razorpay_payment_id, metadata)
    VALUES
      (p_user_id, v_grant, 'purchase', NULL, NULL,
       jsonb_build_object('status', 'completed', 'pack_id', 'yearly',
                          'source', 'admin_set_user_yearly'));
  END IF;

  RETURN QUERY
  SELECT uc.plan_type, uc.end_subscription_date, uc.is_trial_active, v_grant
    FROM user_credits uc WHERE uc.user_id = p_user_id;
END;
$$;
```

⚠️ **Grants 900 every time it's called** — clicking "Set Yearly" twice grants
1800. If you want it granted only on the trial→yearly transition, guard the grant
with `IF (SELECT plan_type FROM user_credits WHERE user_id = p_user_id) IS DISTINCT
FROM 'yearly' THEN … END IF;`. Reset-to-trial does **not** remove the credits
(purchased credits are the user's to keep).

<details><summary>Previous plan-flip-only version (no credit grant)</summary>

```sql
CREATE OR REPLACE FUNCTION admin_set_user_yearly(p_user_id uuid)
RETURNS TABLE (plan_type text, end_subscription_date timestamptz, is_trial_active boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  UPDATE user_credits uc
     SET plan_type = 'yearly', is_trial_active = false,
         end_subscription_date = GREATEST(now(), COALESCE(uc.end_subscription_date, now())) + interval '1 year',
         updated_at = now()
   WHERE uc.user_id = p_user_id
  RETURNING uc.plan_type, uc.end_subscription_date, uc.is_trial_active;
END; $$;
```
</details>

-- Reset a user to a FRESH trial from today. p_days is admin-chosen (slider,
-- 1–30) and DEFAULT 7 so a bare p_user_id call still works (backward compat).
-- NOTE: adding p_days is a NEW signature — the rpc-api catalog must also learn it
-- (see §2). The DROP is REQUIRED: without it the old 1-arg admin_reset_user_trial(uuid)
-- coexists and a bare-uuid call is ambiguous ("function … is not unique"). Do NOT add
-- a has_role() guard (see note below) — it doesn't exist on the dev RDS.
DROP FUNCTION IF EXISTS admin_reset_user_trial(uuid);

CREATE OR REPLACE FUNCTION admin_reset_user_trial(p_user_id uuid, p_days integer DEFAULT 7)
RETURNS TABLE (plan_type text, end_subscription_date timestamptz, is_trial_active boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_days integer := LEAST(30, GREATEST(1, COALESCE(p_days, 7)));  -- clamp 1–30
BEGIN
  RETURN QUERY
  UPDATE user_credits uc
     SET plan_type            = 'trial',
         is_trial_active      = true,
         trial_start_date     = now(),
         trial_end_date       = now() + (v_days || ' days')::interval,
         end_subscription_date = now() + (v_days || ' days')::interval,
         updated_at           = now()
   WHERE uc.user_id = p_user_id
  RETURNING uc.plan_type, uc.end_subscription_date, uc.is_trial_active;
END;
$$;
```

Notes:
- `RETURNS TABLE(...)` → the gateway flattens the one row to `data[0]`, matching
  `AdminPlanResult` (`{ plan_type, end_subscription_date, is_trial_active }`) that
  the frontend reads.
- If a user has **no** `user_credits` row the UPDATE affects 0 rows and returns
  nothing; the UI will show "Plan change failed". Add an `INSERT … ON CONFLICT`
  upsert variant if you need to cover users who never got a row seeded.
- The proxy staff-gate is the access guard (same model as `admin_list_users`).
  ⚠️ **Do NOT add an `IF NOT has_role('admin') …` guard** — the dev RDS has no
  `has_role` function, so it raises `function has_role(unknown) does not exist` at
  call time (and the "unknown" in that message makes the drawer mis-toast "Not live
  yet"). The proxy already restricts `admin_*` to platform admins.
- `activate_yearly_subscription(p_user_id)` already exists and does the same flip
  as `admin_set_user_yearly`; you may delegate instead of inlining if you prefer
  a single source of truth: `RETURN QUERY SELECT s.new_plan_type, s.new_end_subscription_date, false FROM activate_yearly_subscription(p_user_id) s;`
  (adjust column names to that function's actual OUT params).

## 2. Does the Lambda need a redeploy? — YES (for a NEW name AND for a new arg)

`riko-dev-rpc-api` has a **baked-in catalog** (`rpc_catalog_default`) that declares
each function's **name AND its `args`**. It is not just a name allowlist: the
gateway matches the request's parameter keys against the entry's `args` and
**rejects any key that isn't declared** (`pickOverload` → "No overload of … matches
params …", surfaced as a 404). So adding a parameter to the RDS function is invisible
until the catalog entry learns it too — the arg is dropped/refused, never reaching
Postgres (its SQL `DEFAULT` never runs).

**First-time deploy** — add both names to the catalog:

1. Add `admin_set_user_yearly` (args `[p_user_id:uuid]`) and `admin_reset_user_trial`
   (args `[p_user_id:uuid, p_days:integer]`) to `rpc_catalog_default`, each
   `returns_set: true, return_type: "record"`.
2. Redeploy: `aws lambda update-function-code --region ap-south-1 --function-name
   riko-dev-rpc-api --zip-file fileb://<new-bundle>.zip`.

**Adding `p_days` to an already-catalogued `admin_reset_user_trial`** — the entry
must gain the second arg, or the slider's `{ p_user_id, p_days }` call 404s:

```js
{
  name: "admin_reset_user_trial",
  args: [
    { name: "p_user_id", type: "uuid" },
    { name: "p_days",    type: "integer" }   // ← add this, then redeploy
  ],
  returns_set: false,      // leave the existing flags as-is —
  return_type: "jsonb"     // the gateway wraps the row with to_jsonb() regardless
},
```

> Deployed to `riko-dev-rpc-api` on 4 Aug 2026 (`CodeSha256`
> `T6J01Pc7F3n+KSTFpFqe5tDYob/3Kec0LYfsvK+I0ZM=`). The catalog diff was exactly the
> four `p_days` lines above — all 276 entries and bundled deps otherwise byte-identical.
> Rollback: redeploy `Desktop/AWS/rpc-trial-days/rpc-api-BEFORE.zip`.

This is **backward-compatible + stable**: the gateway builds a NAMED-arg call
(`"p_days" => $N::integer`) and only passes args actually present in the request, so
an old `{ p_user_id }`-only call still resolves and hits the SQL `DEFAULT 7`. Patch
the **currently deployed** bundle (pull it with `aws lambda get-function`), not a
stale local copy. An append-only patch script lives beside this migration effort
(`patch-p-days.mjs`, mirrors the `get_subscription_status` `patch.mjs` runbook).

No web/proxy change is needed — the proxy already forwards `rpc/*` and staff-gates
`admin_*`. Prod is untouched (dev-only, like the rest of the subscription stack).

## 3. Verify

```sql
SELECT user_id, plan_type, is_trial_active, trial_end_date, end_subscription_date, updated_at
FROM user_credits WHERE user_id = '<test user>';
```

In the app: Admin → Users & Orgs → click a user → **Plan** → **Set Yearly**
(expect `plan_type=yearly`, end ≈ 1 year out) / set the slider to N days →
**Reset to N-day Trial** (expect `plan_type=trial`, `is_trial_active=true`,
end = today + N days; N clamps to 1–30). Leaving the slider at 7 must behave exactly
as before. The user's own dashboard trial banner should reflect the change on next
load (`get_subscription_status`).
