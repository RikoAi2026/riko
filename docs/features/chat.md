# Chat — the agentic CFO conversation

> Status: Living · Last verified: 2026-08-01 · Code: `src/components/screens/chat.tsx`,
> `src/components/agent/agent-chat-card.tsx`, `src/app/api/agent/runs/route.ts`
> How the loop works: [architecture/agent-loop](../architecture/agent-loop.md). Live for
> customers on app.rikoai.in since 2026-07-31.

## What the user gets

Ask a question about the books in plain English → the card streams the agent's work live
(intent → each tool call → figures materializing) → a verified answer with every figure
traced to source ("Read directly from your books"), charts and tables where they help,
grounded follow-ups, and an optional "one thing I noticed" observation. Full tables open
in a side panel; charts (custom SVG) and tables export to PDF separately.

## The routing decision (chat.tsx)

1. `handleSend` **debits 1 `AI_CHAT` credit first** — the gate is upstream of the
   agent/legacy branch, so both paths are metered identically.
2. If `AGENT_CHAT_ENABLED && !agentDisabled` → `AgentChatCard` (the agent).
3. Otherwise → legacy `RikoBrainCard` ([architecture/legacy-brain](../architecture/legacy-brain.md)).
   `agentDisabled` latches when `/api/agent/runs` answers `503 disabled|not_configured` —
   the kill switch and "service absent" degrade to legacy chat without an error toast.

## Trust surface

- Figures carry provenance chips; "How this was computed" expands the actual tool trail.
- The verification badge reflects real checks (`figures_grounded` etc.), not decoration.
- Questions the substrate can't answer are declined honestly — see Limitations.

## Attachments & language

Files attached in a thread are OCR'd app-side and seeded into the run (bounded,
sanitized server-side). Hinglish input is understood; **output is enforced English**.

## Operational knobs (on the box, not in code)

- OFF in seconds: `AGENT_CHAT_DISABLED=1` in `riko.service.d/agent-env.conf` + restart.
- The agent's prompt/steering/recipes are live registry data — behaviour can change from
  **Admin → Agent** without a deploy ([features/admin-console](admin-console.md)).

## Limitations

- **EBITDA / EBIT / PBT / clean opex: declined**, not computed —
  [proposals/ledger-classification](../proposals/ledger-classification.md) is the fix.
- One credit buys one question; a **failed run still costs model spend** (not re-billed to
  the user on reconnect — see [chat-history](chat-history.md) — but watch
  `agent.runs.cost_usd` economics).
- English-only answers. No voice. No WhatsApp surface for agent chat yet.
- Runs can take minutes on hard questions; nginx `/agent/` is tuned for 300s — anything
  longer is severed.
- Data recency = the Tally sync's recency; the prompt disclaims staleness rather than
  promising freshness (`AGENT_BOOKS_THROUGH` unset on prod, deliberately).
