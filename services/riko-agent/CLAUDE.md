# riko-agent — service-scoped agent rules

Server-side agentic chat loop. Human overview: [README.md](README.md) ·
system design: [../../docs/architecture/agent-loop.md](../../docs/architecture/agent-loop.md).
Root rules in [/CLAUDE.md](../../CLAUDE.md) still apply — this file adds the service's own traps.

## Commands

```bash
npm run dev          # tsx watch src/server.ts (needs .env — see config.ts)
npm test             # vitest, pure-module: no network, no DB, safe anywhere
npm run typecheck
npm run build        # esbuild --packages=external → dist/server.mjs
```

`--packages=external` means `dist/server.mjs` imports `pg`/`hono`/`@aws-sdk` at RUNTIME.
Shipping `dist/` alone dies with `ERR_MODULE_NOT_FOUND` — always ship
`package.json` + `package-lock.json` and run `npm ci --omit=dev` on the box
(`deploy/remote-deploy-agent.sh` does this, health-gates the swap, self-rolls-back).

## Env contract (src/config.ts — fail-fast on the required three)

Required: `AGENT_DATABASE_URL` · `AGENT_INTERNAL_KEY` · `AGENT_TOKEN_SECRET`
Optional: `AGENT_PORT` (8787) · `AWS_REGION` (ap-south-1) · `MODEL_ORCHESTRATOR`/
`MODEL_FALLBACK`/`MODEL_CHEAP` · `KB_ID` · `KB_CHAT_ENV` · `AGENT_CORS_ORIGINS` ·
`AGENT_BOOKS_THROUGH` (leave UNSET on prod — many companies, differing cutoffs) ·
`AGENT_DEV_KEY` (headless-eval bearer — NEVER on a user-facing box)

- `AGENT_INTERNAL_KEY` must be **byte-identical** between `riko.service.d` and
  `riko-agent.service.d` on a box — mismatch is the single most common wiring failure.
- Dev box reads secrets via `APP_SECRETS_ARN` → Secrets Manager. **Prod cannot** (role
  denied) — secrets are inline in the drop-in and `APP_SECRETS_ARN` must stay UNSET there.

## Database discipline

- The service connects as **`agent_svc`**, not the owner: r/w on `agent.*` (DELETE only on
  `agent.events`, for retention), EXECUTE on exactly the 5 Tally primitives, **no direct
  table reads on `public`** — a crafted SQL string cannot touch the books. `db.ts`'s
  `ARG_MAP` allowlists tool args and force-injects `p_company_id` from the run.
- Migrations are **ledger-tracked** (`agent.schema_migrations`, runner
  `scripts/migrate.mjs`). NEVER edit an applied migration — the drift check fails the
  deploy; add a new file, or use `migrate.mjs repair` for comment-only fixes.
- `002_agent_role.sql` and `004_journal_retention.sql` are **skip-listed** (password /
  DELETE) and applied by hand. Fresh-database bootstrap has three known traps —
  read [../../docs/operations/migrations.md](../../docs/operations/migrations.md) BEFORE
  provisioning a new environment.

## Behaviour rules

- **Registry wins.** Prompt, tool steering, pricing, tunables, recipes, report specs live
  in `agent.registry` (self-seeded from `registry-seed.ts` at boot; admin-edited rows have
  `seed_hash=NULL` and survive reseeding). Changing a shipped seed reaches existing rows
  only via the seed-refresh path — test in `__tests__/registry-seed-refresh.test.ts`.
- **Residency lint throws at boot** for any non-`ap-south-1` bare model id. Do not add
  `apac.`/`global.` profiles anywhere, including per-run `model` overrides.
- Money stays in paisa through the loop, journal and SSE; only the renderer formats.
- Run auth: `/agent/runs/:id*` requires the run token (Bearer or `?token=`) minted at
  creation — polling without it 401s forever. `/internal/*` requires `X-Agent-Key`.
- Journal writes are best-effort by design — a missing table fails SILENTLY. If turns/
  events aren't persisting, check schema first, not the code.
