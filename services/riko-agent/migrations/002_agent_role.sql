-- Least-privilege service identity for riko-agent (docs/operations/migrations.md).
--
-- ⚠️ NOT APPLIED BY CI. Needs a password (`-v agent_pw`), and handing CI the DB password
-- would duplicate a secret that already lives in Secrets Manager. This is one-time infra
-- provisioning plus an occasional rotation, not a per-push migration. The deploy pipeline's
-- `migrate` job skips any file matching *role*. Apply by hand:
--
--   psql "$URL" -v agent_pw="'<same value as AGENT_DATABASE_URL's password>'" \
--        -f 002_agent_role.sql
--
-- WHY: the service currently connects as `postgres`, the schema owner, which contradicts the
-- architecture's own "read-only role" requirement (§13.6). Nothing but code review stops a
-- bug in the tool layer from writing to the Tally mirror. This role makes that impossible
-- rather than merely unlikely.
--
-- The shape: OWN the journal (agent.*), and reach the Tally mirror ONLY through the 5 RPCs.
-- No table-level grants on `public` at all — so even a crafted SQL string cannot read or
-- mutate books directly, because the primitives are the only reachable surface.
--
-- IDEMPOTENT: safe to re-run; a re-run also rotates the password to the supplied value.

\set ON_ERROR_STOP on

-- Create only if absent. \gexec runs the SELECT's result as SQL, which keeps this out of a
-- dollar-quoted block — psql does NOT interpolate :'vars' inside $$…$$, so the password must
-- be set by a plain statement (below), never from inside a DO block.
SELECT 'CREATE ROLE agent_svc LOGIN'
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agent_svc')
\gexec

-- Set/rotate the password. Plain statement ⇒ :'agent_pw' interpolates correctly.
ALTER ROLE agent_svc PASSWORD :'agent_pw';

-- ── the journal: read/write, no DDL ───────────────────────────────────────────
GRANT USAGE ON SCHEMA agent TO agent_svc;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA agent TO agent_svc;
-- future tables in this schema too, so a later migration doesn't silently break the service
ALTER DEFAULT PRIVILEGES IN SCHEMA agent
  GRANT SELECT, INSERT, UPDATE ON TABLES TO agent_svc;
-- deliberately NO DELETE: retention (004) runs as the owner via cron, not as the service.

-- ── the Tally mirror: RPCs only, never tables ─────────────────────────────────
GRANT USAGE ON SCHEMA public TO agent_svc;

-- Grant EXECUTE on exactly the 5 primitives, resolved by NAME so overloads and signature
-- drift cannot cause us to miss one. (Hardcoding argument lists has already been a source of
-- error here — the RPC signatures are wide and have changed.) No psql vars inside, so a
-- DO block is fine.
DO $$
DECLARE
  fn text;
  n  int := 0;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure::text
      FROM pg_proc p
      JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public'
       AND p.proname IN ('get_nature', 'get_group', 'get_ledger', 'get_voucher', 'get_stock')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO agent_svc', fn);
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'granted EXECUTE on % primitive overload(s) to agent_svc', n;
  IF n = 0 THEN
    RAISE EXCEPTION 'no primitives found in public — refusing to leave agent_svc unable to read any data';
  END IF;
END
$$;

-- ── safety rails independent of the app's pool config ─────────────────────────
-- db.ts sets statement_timeout on the pool; this is the copy that survives someone
-- connecting with a different client (eval harness, psql, a future worker).
ALTER ROLE agent_svc SET statement_timeout = '15s';
ALTER ROLE agent_svc SET idle_in_transaction_session_timeout = '30s';
