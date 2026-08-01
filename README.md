# Riko — your books, answered

Riko is an **AI CFO for Indian SMBs** running on top of **TallyPrime**. A founder opens
Riko on the web, asks questions about their books in plain English, and gets grounded
answers — every figure traced to real Tally vouchers, never invented.

This repo holds the product: the **Next.js web app** and the **riko-agent service** (the
server-side agentic chat loop). Tally sync and the RPC gateway live in a separate backend
repo (`riko-aws-migration`); this app reads the mirrored books through that gateway and,
for agent chat, directly through Postgres RPCs.

> New here? Read this file, then [docs/README.md](docs/README.md) — the index of every
> feature and architecture doc, each with an explicit **Limitations** section so you know
> where a feature stops. Agents (Claude etc.) get their context from [CLAUDE.md](CLAUDE.md).

## What's live where

| Environment | URL | Branch | Audience |
|---|---|---|---|
| Production | app.rikoai.in | `master` | Real customers ("client mode" — WIP tabs hidden) |
| Dev | dev.rikoai.in | `dev` | Team (full surface, behind nginx basic-auth) |

Customer-visible today: Dashboard, **agentic Chat** (live since 2026-07-31), Outstanding
(AR/AP + reminders), Sales, Inventory, Day Book, Reports, Ledger Report, Credits, Settings.
Dev-only / WIP: Today, Work (procedures), GST, TDS, Bank Recon, Entries & Create Entry
(Tally write-back), Templates, Clients, Access (RBAC), ICICI Desk. The single source of
truth for that split is `CLIENT_HIDDEN_TABS` in
[src/lib/feature-flags.ts](src/lib/feature-flags.ts).

## Run it locally

```bash
npm ci
npm run dev            # app only, http://localhost:3000 (dev mode — full surface)
npm run dev:agent      # app + the riko-agent chat service together
npm test               # app unit tests
npm test --prefix services/riko-agent   # agent service tests (no network needed)
```

You'll need `.env.local` (ask a teammate — it isn't committed). Without it the app runs
against mocks/demo data where screens allow it; LIVE screens show a "not configured" state
instead of fake numbers.

## Repo layout

```
src/app/            Next.js routes: screens, /api/* (incl. /api/agent, /api/admin)
src/components/     screens/ (one per tab) + feature component groups
src/lib/            client seams: *-live.ts data hooks, credits, feature-flags, auth
services/riko-agent/  the agentic chat service (own README + CLAUDE.md)
deploy/             remote deploy scripts + systemd units (run ON the boxes)
.github/workflows/  deploy-dev.yml (push to dev) · deploy-prod.yml (push to master)
docs/               the documentation tree — start at docs/README.md
eval/  infra/  scripts/   eval harness · infra notes · codegen/dev scripts
```

## How deploys work (short version)

Push to `dev` deploys the dev box; a PR `dev` → `master` deploys production. Both
pipelines run typecheck + tests, verify the DB schema against the migration ledger, ship
the app **and** the agent service, then smoke a real agent run end-to-end. Details,
rollback paths and environment specifics: [docs/operations/deploy.md](docs/operations/deploy.md).

## Contributing

- Work on `dev` (or a feature branch into `dev`). `master` only ever moves by PR.
- Screens follow the **honest-gap** rule: if the data doesn't exist, say so in the UI —
  never render an invented number. LIVE screens have no mock fallback.
- If your change alters behaviour a doc describes, update the doc in the same PR
  (each doc's header tells you when it was last verified).
