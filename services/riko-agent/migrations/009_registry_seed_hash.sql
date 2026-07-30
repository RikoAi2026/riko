-- Records WHICH code seed a registry row came from, so "a human edited this" can be told apart
-- from "the code moved ahead of an untouched row".
--
-- THE BUG THIS CLOSES (found on dev 2026-07-30, and it cost two deploys to notice):
--
-- Seeding is `ON CONFLICT DO NOTHING`, which is correct — a redeploy must never clobber an admin's
-- edit. The consequence nobody had traced: once a row exists, a change to the shipped seed NEVER
-- reaches it. `defaultPeriod` was added to the ledger_account report spec, deployed, and had no
-- effect at all, because dev already held the row from the previous seed.
--
-- It failed twice over. The row was also badged `edited` / shadowed, warning that someone had
-- diverged the spec — when nobody had touched it. Provenance was computed as
-- `canonical(codeSpec) !== canonical(row.value)`, which is true both when a human edits a row AND
-- when the code moves on. Those need opposite treatment: one must never be overwritten, the other
-- must be refreshed. Conflated, you get a phantom edit warning and a silently stale row.
--
-- WITH A SEED HASH the two are distinguishable:
--
--   hash(row.value) == row.seed_hash   → nobody has edited it since it was seeded.
--                                        If the code's seed has moved, REFRESH it: the code is the
--                                        source of truth for a row no human has claimed.
--   hash(row.value) != row.seed_hash   → a human changed it. Never clobber, and `edited` is now a
--                                        truthful badge rather than a guess.
--
-- NULL means "seeded before this column existed" — provenance unknown. The loader adopts such a row
-- (records its hash) only when it still matches the current seed, i.e. when it is provably unedited;
-- otherwise it is reported as unknown and left alone. That is the same baseline-don't-guess stance
-- as agent.schema_migrations, deliberately.

ALTER TABLE agent.registry ADD COLUMN IF NOT EXISTS seed_hash text;

COMMENT ON COLUMN agent.registry.seed_hash IS
  'sha256 of the canonical code seed this row was written from. hash(value) = seed_hash means unedited (safe to refresh on deploy); a difference means a human edited it (never clobber). NULL = seeded before this column existed, provenance unknown.';

-- Provenance is read on every boot for every row, alongside the existing kind/key lookup.
CREATE INDEX IF NOT EXISTS registry_seed_hash_idx ON agent.registry (kind, key) INCLUDE (seed_hash);
