# Admin console — /admin (Riko staff only)

> Status: Living · Last verified: 2026-08-01 · Code: `src/components/screens/admin.tsx`,
> `src/components/admin/agent-*.tsx`, `src/app/api/admin/**`
> Distinct from the per-org Access screen ([auth-access](auth-access.md) — customers' own
> RBAC). Gated by the platform-admin allowlist on **every** API method (`requireAdmin`),
> works on prod (no `IS_CLIENT_MODE` wall, unlike `/debug/*`).

## Why it matters

**The Agent tab is the agent's control plane.** Runtime behaviour lives in
`agent.registry`, so tools/recipes/prompts/pricing/reports change **without a redeploy** —
and with an audit trail (`agent.registry_audit`: who, what, before/after).

## Agent tab subsections

| View | What it edits / shows |
|---|---|
| Runs | Read-only trajectories: every tool call, figures, verification verdicts, cost. Start here when an answer looks wrong. On-demand paging |
| Tool steering | Per-tool guidance text — the highest-leverage words in the system |
| System prompt | Persona + rules; `{{today}}/{{fiscalLine}}/{{booksLine}}` filled per run |
| Model pricing | USD/1M tokens (ap-south-1 on-demand). Stale rate ⇒ silently wrong cost lines |
| Tunables | Loop budgets/caps, bounds enforced on save |
| Recipes | The metric catalogue. Edits must validate + preview against real data before save; deactivation is reversible and deactivated recipes stay readable |
| Reports | Report specs: column catalogue the LLM may pick from; preview before save |

Changes propagate via registry reload — the service also **self-seeds** new shipped items
at boot, and admin-edited rows (`seed_hash=NULL`) survive reseeding.

## Other tabs

Overview (platform KPIs — live where sourced, honest NA else), Users (queries column,
user-detail drawer, welcome/reset actions, purchased-credit gifts), **KB**
([knowledge-base](knowledge-base.md)) — documents, jobs, crawl, promote, health, chat
config — and **Tools** (gateway tool registry: surfaces governance, regenerate/reload).

## Gotchas (each cost a debugging session)

- The registry snapshot the service serves holds **ACTIVE rows only**, and recipes load
  through a **separate map** — an admin edit that "didn't take" is usually one of these
  two, not a failed write.
- Admin config knobs must be wired to code — 3 of 7 were once dead. Guarded by tests +
  orphan detection now; keep it that way when adding knobs.
- The KB documents view must paginate **on demand** — bulk-fetching every doc on load has
  melted the tab before.
- KB job status ≠ truth: the queue has reported "succeeded" for docs that never indexed —
  cross-check against the Bedrock index, not the Jobs tab.

## Limitations

- No role tiers within platform-admin — allowlisted emails get everything.
- Runs view shows steps/summaries for pruned runs (>90 days) but not full row dumps.
