# Chat history — server-backed threads

> Status: Living · Last verified: 2026-08-01 · Code: `src/lib/{use-chat-history,chat-history-api}.ts`,
> `src/app/api/chat/threads/**`, `services/riko-agent/src/threads.ts`, `agent.threads/turns`
> Shipped 2026-07-31. Replaced the localStorage-only history.

## What it does

Threads and turns persist in Postgres (`agent.threads`, `agent.turns`) via the agent
service, so history follows the user across devices and survives cleared browsers.
Existing localStorage history is **imported** on first use. Turn payloads carry the render
snapshot (including tables), so a restored thread re-renders what the user actually saw.

## The two write paths (both must write — decision from the 2026-07-29 design)

- **Agent turns**: authored by the service itself as the run completes — no client trust.
- **Non-agent turns** (user messages, legacy-brain answers): one client endpoint
  (`POST /api/chat/threads/:id/turns`), deduped by `client_id` (migration 006).

## Reload behaviour — the part users notice

Reloading mid-answer **rejoins the in-flight run** (fresh reattach token, SSE replay from
seq 0 then live) instead of starting — and re-billing — a new run. A thread killed by a
deploy shows an honest "interrupted — re-ask" turn (boot reconciliation), never a
silently-hanging question. Opening a chat does **not** count as activity (no
`last_active` bump); restored procedure launches render a terminal chip.

## Degradation contract

No agent service (or history tables missing) → `/api/chat/threads` answers
`503 not_configured` → the client throws `HistoryUnavailable` internally and falls back
to localStorage — i.e. exactly the pre-2026-07-31 behaviour, with no error toast. History
persistence failing must never break chat itself (turn writes are best-effort).

## Limitations

- History depends on the agent service being up even for legacy-brain turns; when it's
  down, new history is device-local only (and is NOT back-filled later).
- Deleted threads are soft-deleted (`deleted_at`) — no user-facing undo.
- `agent.turns` is never pruned (it's the durable transcript), but run **events** are
  (90-day retention) — an old thread re-renders from its turn snapshot, while the admin
  trajectory for those runs loses full row dumps.
- No cross-company thread merging: a thread belongs to one company id.
