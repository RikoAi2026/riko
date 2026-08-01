@AGENTS.md

# Riko — agent operating manual

Riko is an AI CFO for Indian SMBs on top of TallyPrime: a Next.js app (`src/`) plus a
server-side agentic chat service (`services/riko-agent/`). This file is the contract for
agents; human explanation lives in [README.md](README.md) and [docs/README.md](docs/README.md).

## Truth hierarchy — where to look before believing anything

1. **Code** — always authoritative.
2. **The live registry** (`agent.registry`, edited in Admin → Agent) — the agent's system
   prompt, tool steering, pricing, tunables, recipes and report specs are **data**, not code.
   Where a doc and the registry disagree, the registry wins.
3. **Docs** — every doc carries `Status / Last verified / Code:` headers. Distrust anything
   past its date; verify against code before acting on it.

## Commands

```bash
npm ci && npm run dev              # app on :3000 (dev mode — full surface)
npm run dev:agent                  # app + riko-agent service together
npx tsc --noEmit                   # app typecheck (CI gate)
npm test                           # app unit tests (vitest)
npm test --prefix services/riko-agent        # service tests — pure-module, no network/DB
npm run typecheck --prefix services/riko-agent
NEXT_PUBLIC_RIKO_MODE=client npm run build   # exactly what prod ships
```

## The mode system (get this wrong and you ship WIP to customers)

- `NEXT_PUBLIC_RIKO_MODE=client` → `IS_CLIENT_MODE` — prod builds this; dev/local omit it.
- `CLIENT_HIDDEN_TABS` in [src/lib/feature-flags.ts](src/lib/feature-flags.ts) is the **single
  control surface** for what customers see. No code forks, no divergent branches.
- `AGENT_CHAT_ENABLED` defaults to `!IS_CLIENT_MODE`; prod overrides with
  `NEXT_PUBLIC_AGENT_CHAT: "1"` in `deploy-prod.yml`. **All `NEXT_PUBLIC_*` values are
  build-time** — they inline into the bundle; setting them on the box does nothing.
- Runtime kill switch (the real rollback, seconds not minutes): `AGENT_CHAT_DISABLED=1` in
  `riko.service.d/agent-env.conf` on the box + `systemctl restart riko` → legacy chat.

## Non-negotiables (each was earned; don't relitigate without reading the linked doc)

- **The LLM never produces a number's digits.** Figures come from RPCs/recipes/derive ops;
  the model selects and arranges. ([docs/architecture/tool-substrate.md](docs/architecture/tool-substrate.md))
- **No regex intent-classification in any planner/guard path.** Accept comparison-form
  follow-ups if the intended window is answered.
- **Residency:** Bedrock models are bare in-region `ap-south-1` ids only. `apac.` / `global.`
  inference profiles are BANNED (data residency). The service boot-lints this.
- **Money is paisa-precise end to end.** Never round in compute or transport; format only at
  the final render.
- **Honest gaps:** when data for a section doesn't exist, render an explicit gap note —
  never an invented split, never a mock fallback on a LIVE screen.
- **Icons are Lucide components, never emoji** (app-wide design rule).
- **Docs follow code.** If you change behaviour a doc describes, update the doc and its
  `Last verified` date in the same change.

## Deploy + environments (details: [docs/operations/deploy.md](docs/operations/deploy.md))

| Push to | Pipeline | Box | Mode |
|---|---|---|---|
| `dev` | `deploy-dev.yml` (5 jobs) | dev.rikoai.in · 13.204.168.132 | dev |
| `master` | `deploy-prod.yml` (5 jobs) | app.rikoai.in · 13.204.101.4 | client + agent chat ON |

- **Never push `master` directly — always a PR from `dev`.** Both pipelines gate on
  tests + a ledger-backed schema check and smoke a real agent run.
- Company ids differ per environment (dev 77 ≡ prod 3, "Bandra Soap"). Never hardcode one
  into anything that runs in both.
- Prod's instance role **cannot read Secrets Manager** — its secrets are inline in systemd
  drop-ins. Dev reads Secrets Manager. Env details: [docs/architecture/environments.md](docs/architecture/environments.md).

## Working in `services/riko-agent/`

Read [services/riko-agent/CLAUDE.md](services/riko-agent/CLAUDE.md) — it carries the service's
own traps (migrations ledger discipline, env contract, least-privilege DB role).

## Doc map

[docs/README.md](docs/README.md) is the index — every doc has exactly one parent there.
Features (capabilities + limitations) in `docs/features/`, system design in
`docs/architecture/`, deploy/DB in `docs/operations/`, unbuilt ideas in `docs/proposals/`.
