-- ═══════════════════════════════════════════════════════════════════════
-- P2 — Provider-neutral billing/entitlement schema (Riko AWS backend, RDS)
--
-- Drop this into the backend repo's migration sequence (it follows the
-- 003/004/005 convention). It is ADDITIVE — it does not touch the existing
-- credit wallet (user_credits / credit_packs / use_credits). Consumable
-- credit packs keep granting into that wallet; this layer is the new
-- SOURCE OF TRUTH for *subscription/plan access* (entitlements), fed
-- identically by Razorpay and Apple so the app checks entitlements, never
-- the payment provider.
--
-- Conventions matched from the existing schema: UUID PKs, snake_case,
-- SECURITY DEFINER RPCs are added separately (see P2 spec §3), RLS off on
-- these internal tables (the API gateway self-scopes by the JWT sub).
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ── shared updated_at trigger ────────────────────────────────────────────
CREATE OR REPLACE FUNCTION billing_touch_updated_at() RETURNS trigger AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

-- ── 1. product catalogue (Razorpay + Apple ids ↔ internal plan) ──────────
CREATE TABLE IF NOT EXISTS billing_products (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  internal_plan_id    TEXT NOT NULL,
  display_name        TEXT NOT NULL,
  entitlement_key     TEXT NOT NULL,          -- e.g. 'pro', 'starter', 'ai_credits_1000'
  provider            TEXT NOT NULL CHECK (provider IN ('RAZORPAY','APPLE_APP_STORE')),
  provider_product_id TEXT,                    -- Apple product id
  provider_plan_id    TEXT,                    -- Razorpay plan/pack id
  billing_type        TEXT NOT NULL CHECK (billing_type IN ('subscription','consumable','non_consumable','manual')),
  billing_cycle       TEXT CHECK (billing_cycle IN ('monthly','annual','one_time')),
  is_active           BOOLEAN NOT NULL DEFAULT TRUE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One row per (provider, provider id) so the same internal plan has a
-- Razorpay row and an Apple row without collision.
CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_products_provider_product
  ON billing_products(provider, COALESCE(provider_product_id, provider_plan_id));
CREATE INDEX IF NOT EXISTS idx_billing_products_plan ON billing_products(internal_plan_id);

-- ── 2. subscriptions (lifecycle, per provider) ───────────────────────────
CREATE TABLE IF NOT EXISTS billing_subscriptions (
  id                               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                          UUID NOT NULL,
  org_id                           UUID,
  provider                         TEXT NOT NULL CHECK (provider IN ('RAZORPAY','APPLE_APP_STORE','MANUAL')),
  provider_subscription_id         TEXT,
  provider_original_transaction_id TEXT,       -- Apple: stable across renewals
  provider_latest_transaction_id   TEXT,
  internal_plan_id                 TEXT NOT NULL,
  entitlement_key                  TEXT NOT NULL,
  status                           TEXT NOT NULL CHECK (status IN
                                     ('active','trialing','past_due','cancelled','expired','refunded','pending')),
  current_period_start             TIMESTAMPTZ,
  current_period_end               TIMESTAMPTZ,
  auto_renew                       BOOLEAN,
  raw_provider_payload             JSONB,
  created_at                       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                       TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Idempotency for Apple: the original_transaction_id identifies the sub
-- across every renewal notification, so upserts converge on one row.
CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_subs_apple_original
  ON billing_subscriptions(provider, provider_original_transaction_id)
  WHERE provider_original_transaction_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_subs_provider_sub
  ON billing_subscriptions(provider, provider_subscription_id)
  WHERE provider_subscription_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_billing_subs_user ON billing_subscriptions(user_id, org_id);

-- ── 3. transactions (every payment event; the idempotency spine) ─────────
CREATE TABLE IF NOT EXISTS billing_transactions (
  id                               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                          UUID NOT NULL,
  org_id                           UUID,
  provider                         TEXT NOT NULL CHECK (provider IN ('RAZORPAY','APPLE_APP_STORE')),
  provider_transaction_id          TEXT NOT NULL,
  provider_original_transaction_id TEXT,
  provider_product_id              TEXT,
  internal_plan_id                 TEXT,
  amount_minor                     INTEGER,     -- paise / cents
  currency                         TEXT,
  status                           TEXT NOT NULL CHECK (status IN
                                     ('initiated','paid','failed','refunded','cancelled','pending')),
  signed_transaction_jws           TEXT,        -- Apple JWS (audit; do NOT log elsewhere)
  raw_provider_payload             JSONB,
  created_at                       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                       TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- DUPLICATE-TXN GUARD: the same (provider, txn id) can never insert twice.
  CONSTRAINT uq_billing_txn UNIQUE (provider, provider_transaction_id)
);
CREATE INDEX IF NOT EXISTS idx_billing_txn_user ON billing_transactions(user_id, org_id);

-- ── 4. entitlements (what the APP reads — provider-agnostic) ──────────────
CREATE TABLE IF NOT EXISTS user_entitlements (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL,
  org_id              UUID,
  entitlement_key     TEXT NOT NULL,
  source_provider     TEXT NOT NULL,          -- RAZORPAY | APPLE_APP_STORE | MANUAL
  source_subscription_id UUID REFERENCES billing_subscriptions(id) ON DELETE SET NULL,
  status              TEXT NOT NULL CHECK (status IN ('active','inactive','expired')),
  valid_from          TIMESTAMPTZ,
  valid_until         TIMESTAMPTZ,
  usage_limit         INTEGER,                 -- consumables (e.g. credit grants)
  usage_remaining     INTEGER,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- One entitlement row per (user, org, key): upserts flip status/validity
  -- in place, so renew/refund/expire never duplicate access.
  CONSTRAINT uq_user_entitlement UNIQUE (user_id, org_id, entitlement_key)
);
CREATE INDEX IF NOT EXISTS idx_user_entitlements_user ON user_entitlements(user_id, org_id);

-- ── 5. Apple notification log (webhook idempotency + audit) ──────────────
-- Apple can redeliver notifications; dedupe on notificationUUID so a replay
-- is a no-op.
CREATE TABLE IF NOT EXISTS apple_notifications (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_uuid   TEXT NOT NULL UNIQUE,   -- Apple's notificationUUID
  notification_type   TEXT NOT NULL,
  subtype             TEXT,
  original_transaction_id TEXT,
  processed           BOOLEAN NOT NULL DEFAULT FALSE,
  raw_payload         JSONB,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── touch triggers ───────────────────────────────────────────────────────
DO $$ BEGIN
  CREATE TRIGGER trg_products_touch  BEFORE UPDATE ON billing_products      FOR EACH ROW EXECUTE FUNCTION billing_touch_updated_at();
  CREATE TRIGGER trg_subs_touch      BEFORE UPDATE ON billing_subscriptions FOR EACH ROW EXECUTE FUNCTION billing_touch_updated_at();
  CREATE TRIGGER trg_txn_touch       BEFORE UPDATE ON billing_transactions  FOR EACH ROW EXECUTE FUNCTION billing_touch_updated_at();
  CREATE TRIGGER trg_ent_touch       BEFORE UPDATE ON user_entitlements     FOR EACH ROW EXECUTE FUNCTION billing_touch_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── seed the catalogue (mirror of src/billing/productMap.ts) ─────────────
-- Apple product ids are placeholders until App Store Connect is configured;
-- keep them byte-identical to ASC + to productMap.ts.
INSERT INTO billing_products (internal_plan_id, display_name, entitlement_key, provider, provider_product_id, provider_plan_id, billing_type, billing_cycle) VALUES
  ('growth',  'Growth Pack',   'ai_credits_500',  'APPLE_APP_STORE', 'in.rikoai.credits.500', NULL,      'consumable',  'one_time'),
  ('growth',  'Growth Pack',   'ai_credits_500',  'RAZORPAY',         NULL,                    'growth',  'consumable',  'one_time'),
  ('monthly', 'Riko Monthly',  'monthly',         'APPLE_APP_STORE', 'in.rikoai.monthly',      NULL,      'subscription','monthly'),
  ('monthly', 'Riko Monthly',  'monthly',         'RAZORPAY',         NULL,                    'monthly', 'subscription','monthly'),
  ('yearly',  'Riko Yearly',   'yearly',          'APPLE_APP_STORE', 'in.rikoai.yearly',       NULL,      'subscription','annual'),
  ('yearly',  'Riko Yearly',   'yearly',          'RAZORPAY',         NULL,                    'yearly',  'subscription','annual')
ON CONFLICT DO NOTHING;
-- (day-pass / starter / pro packs: add analogous rows.)

COMMIT;
