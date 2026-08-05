# The agentic chat loop

> Status: Living · Last verified: 2026-08-04 · Code: `services/riko-agent/src/{server,loop,digest,prompt,journal}.ts`, `src/app/api/agent/runs/route.ts`, `src/components/agent/agent-chat-card.tsx`
> Live in production since 2026-07-31. Supersedes the plan-once pipeline
> ([legacy-brain](legacy-brain.md)), which remains the runtime fallback.

## One paragraph

A question becomes a **run**. A server-side loop lets the orchestrator model call tools —
the [5 Tally primitives, recipes, derive, reports, KB retrieval](tool-substrate.md) —
observing each result before choosing the next step, until it submits `final_answer`.
Every step is journalled and streamed live to the browser, every figure is traced to the
tool call that produced it, and a **figure guard** blocks any final answer citing a number
no tool returned. The model arranges numbers; it never manufactures them.

## Run lifecycle

```
browser → POST /api/agent/runs (Next, credit-gated)
        → POST /internal/runs  (service, X-Agent-Key)   → {runId, runToken (HMAC, 10 min)}
browser → GET  /agent/runs/:id/events?token=…            SSE: replay from seq 0, then live
        → POST /agent/runs/:id/reply | /stop             follow-ups + interrupt
```

- The Next route owns identity: company resolution via `get_user_companies`
  (`src/lib/server/agent-owner.ts` — no default company; 503/409 on failure).
- `AGENT_CHAT_DISABLED=1` short-circuits `/api/agent/runs` → the card falls back to the
  legacy brain. Same fallback on `503 not_configured` (service absent) — degradation is
  a designed state, not an error.
- Run auth is the **run token** (Bearer or `?token=`); `/internal/*` is the shared
  `AGENT_INTERNAL_KEY`. Unauthenticated polling 401s forever — a trap for smoke tests.

## The event journal (`agent.events`, one row per step)

`run_started → step_intent → tool_call → tool_result → figure → … → verification →
answer_delta → run_completed`. This single stream serves three consumers: the live SSE
card, reload-reattach (replay then live), and the Admin → Runs trajectory view. `agent.runs`
keeps the per-run audit row (status, model, tokens, `cost_usd`, `final` JSONB).

**`llm_call` — the DEV-only raw exchange.** One event per model turn carrying the literal
Bedrock request (system prompt · full transcript · tool names · `max_tokens`) and response
(prose · tool calls · usage · stop reason). The card renders it at the bottom of "Why this
answer", so a wrong answer can be read against what the model was actually given.

Two things make it safe to ship in one codebase. It is asked for **per run** by
`/api/agent/runs` from `!IS_CLIENT_MODE` — the same gate as the panel that displays it — so a
client build neither requests it nor could render it, and the browser cannot opt itself in
(`/internal/runs` is loopback + shared-key). And `capPayload` strips the prompt bodies from
the **durable** copy, keeping sizes plus the (max_tokens-bounded) response: the live SSE copy
is whole, but the request grows with the transcript and is re-sent every iteration, so storing
it would be O(iters²) of prompt text per run on the Tally mirror's own RDS instance.

## The answer contract (`final_answer` tool)

`{narrative, aspects[{part, answered, figures[{cell, statement}]}], charts, follow_ups,
observation}` — each `figure.cell` must reference a cell id that a tool actually returned.
The **verification** step checks: `narrative_present`, `aspects_consistent`,
`figures_grounded`, `english_only`. A question the substrate can't answer is declined
honestly (`answered: false` aspects) rather than approximated.

## Models

Registry-configured (`MODEL_*` env only sets defaults): orchestrator `zai.glm-5`, fallback
`moonshotai.kimi-k2.5`, cheap `zai.glm-4.7-flash` — all **bare in-region `ap-south-1`**
Bedrock ids; the boot residency lint throws on anything else. Pricing lives in the
registry (Admin → Agent → Model pricing); a stale rate silently mis-costs runs.

## Config is data: the registry

`agent.registry` (kind × key × JSONB value, versioned, audited) holds the system prompt,
per-tool steering, pricing, loop tunables, recipes and report specs. Self-seeds from
`registry-seed.ts` at boot; admin edits (`seed_hash=NULL`) survive reseeds. **The registry
wins over any document, including this one.**

## Failure containment

- Boot reconciliation marks runs orphaned by a crash/deploy as `failed` and writes an
  honest "interrupted — re-ask" turn.
- Journal/turn writes are best-effort: a missing table fails silently (by design — chat
  must not die because history can't persist). The deploy pipelines' `migrate` job exists
  precisely because this failure mode is invisible.
- `unhandledRejection`/`uncaughtException` are logged, never allowed to kill the process.

## Cost reality

Every run costs real model spend, recorded in `agent.runs.cost_usd` (~$0.02–0.05/run
observed). One `AI_CHAT` credit is debited per question upstream in `handleSend`
([features/credits-billing](../features/credits-billing.md)) — watch unit economics.
