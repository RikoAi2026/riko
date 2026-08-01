# riko-agent

> Status: Living · Last verified: 2026-08-01 · Code: `src/` (this service)

The server-side **agentic chat service**: a tool-use loop that answers questions about a
company's Tally books. The Next app creates runs through it; the browser streams progress
from it over SSE. Live in production (app.rikoai.in) since 2026-07-31.

## What it does

1. `POST /internal/runs` (from the Next app, `X-Agent-Key` auth) creates a run and returns
   `{runId, runToken}`.
2. The loop (`src/loop.ts`) iterates: the orchestrator model picks a tool → the service
   executes it → results are digested back to the model — until `final_answer`. Every step
   is journalled (`agent.events`) and streamed (`GET /agent/runs/:id/events`, SSE).
3. Tools are the **5 Tally primitives** (`get_nature/group/ledger/voucher/stock` — direct
   Postgres RPCs, never the HTTP gateway), the **recipe layer** (deterministic metric
   formulas), **derive** (cell-id arithmetic — the model never invents digits), **reports**
   (LLM picks columns from an enforced catalogue, code fills values), and **KB retrieval**.
4. A **figure guard** verifies the final answer only cites values that actually came from
   tools; a run that can't ground a figure declines rather than guesses.

## Where behaviour lives

Runtime behaviour is **data in `agent.registry`** — system prompt, per-tool steering,
model pricing, loop tunables, 28+ recipes, report specs — editable in the app's
**Admin → Agent** tab with audit trail, no redeploy. Code ships the seeds
(`registry-seed.ts`); the registry wins at runtime.

## Layout

```
src/server.ts      Hono app: /health, /internal/* (app-only), /agent/runs/* (browser)
src/loop.ts        the agentic loop; src/digest.ts result digestion; src/prompt.ts
src/db.ts          one pg pool: journal + primitives; ARG_MAP arg allowlist
src/recipes/       recipe spec, evaluator, validation + synthetic-company invariants
src/reports/       report column catalogue, spec interpreter, validation
src/journal.ts     runs/events/threads/turns persistence (best-effort by design)
src/registry-*.ts  registry store + boot self-seeding
migrations/        ledger-tracked schema (001–010); scripts/migrate.mjs is the runner
eval/              headless eval harness (dev-only, AGENT_DEV_KEY-gated)
```

## Operations

- Runs as `riko-agent.service` on each box, port **8787**, fronted by nginx
  `location ^~ /agent/` (SSE-tuned). Deployed by the `deploy-service` job of both
  pipelines via `deploy/remote-deploy-agent.sh` (health-gated, self-rolls-back).
- Journal retention: weekly `agent-journal-prune.timer` deletes events of runs finished
  >90 days ago; `runs` (cost/audit) and `turns` (customer transcript) are never pruned.
- Costs are recorded per run (`agent.runs.cost_usd`) from registry pricing.

## Limitations

- EBITDA / EBIT / PBT / clean opex are **not computable** — Tally doesn't standardize
  where finance cost, depreciation and tax live; the agent declines rather than guesses.
  Open proposal: [../../docs/proposals/ledger-classification.md](../../docs/proposals/ledger-classification.md).
- English-only output is enforced (CJK detection); Hinglish input works, replies are English.
- A run's SSE replay window lives in `agent.events` — after retention prunes a run, the
  admin trajectory shows steps/summaries but not full row dumps.
