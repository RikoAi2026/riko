# The legacy brain — still shipped, still the fallback

> Status: Living (as fallback) · Last verified: 2026-08-01 · Code: `src/lib/brain-planner.ts`,
> `src/lib/chat-tools.generated.ts`, `src/components/ui/{brain-result-panel,brain-visuals}.tsx`
> Superseded in production by the [agent loop](agent-loop.md) on 2026-07-31 — but it runs
> whenever the agent can't: keep it working until it is formally retired.

## What it is

The pre-agent chat pipeline: **plan once → execute a deterministic DAG of RPC tool calls →
narrate once**. Client-side planner (`brain-planner.ts`) over a generated catalog of
gateway RPC tools (`chat-tools.generated.ts` — the committed baseline;
`ensureFreshCatalog()` pulls the live `/api/tools/catalog` before every plan, so the
baseline only governs when that fetch fails).

## When it runs

`chat.tsx` hands a message to the legacy `RikoBrainCard` whenever:
1. `AGENT_CHAT_ENABLED` is false at build time (a non-agent build), or
2. `/api/agent/runs` returns `503 disabled` (`AGENT_CHAT_DISABLED=1` kill switch), or
3. `503 not_configured` (agent service absent/unwired on that box).

That makes it the **rollback target** for the agentic chat — treat breakage here as a
production risk even though customers normally never see it.

## Differences from the agent that matter operationally

- Tools go through the **HTTP gateway**, not direct Postgres — so gateway allowlist and
  prod RPC-body drift (see `riko-aws-migration`) affect it in ways the agent is immune to.
- Planning happens **client-side**; there is no server journal, no run cost record.
- Unanswerable questions route to the external fallback API (`/api/chat-fallback`) —
  including ratio questions the old brain never computed locally.
- Period defaulting: unstated period → latest data-bearing FY, disclosed (as-of/identity
  questions exempt). **No regex intent-classification** — that rule originated here.

## Debug surfaces (dev-only)

`/debug/brain`, `/debug/brain-eval`, `/debug/brain-stress` — the full pipeline is RPC
token-gated, so it cannot be exercised headlessly; use these in a browser.

## Retirement criteria (when this doc can die)

Agent chat stable on prod + fallback rate ~0 + a deliberate decision to remove the
`RikoBrainCard` branch and the generated catalog. Until then: don't delete legacy tools
the fallback still calls (`src/lib/__tests__/brain-tool-visibility.test.ts` guards this).
