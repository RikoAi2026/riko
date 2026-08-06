# Riko documentation index

> Status: Living · Last verified: 2026-08-01
> This is the **parent of every doc** — a doc not listed here doesn't exist. Each doc has
> exactly one home below; cross-links between docs are "see also", never a second home.
> Every doc opens with `Status / Last verified / Code:` — trust nothing past its date.
> Truth order everywhere: **code → live registry (Admin → Agent) → docs**.

## Start here

- New teammate: repo [README](../README.md) → [architecture/agent-loop](architecture/agent-loop.md)
  → the feature doc for whatever you're touching.
- Debugging chat: [features/chat](features/chat.md) → Admin → Agent → Runs (the trajectory
  view) → [architecture/agent-loop](architecture/agent-loop.md).
- Provisioning / deploying: [operations/deploy](operations/deploy.md) and
  [operations/migrations](operations/migrations.md) — read both **before** touching a box.
- Agents: [/CLAUDE.md](../CLAUDE.md) (and `services/riko-agent/CLAUDE.md` in the service).

## Features — what each does, and where it stops

Every feature doc ends with a **Limitations** section. That section is the point.

| Doc | Covers (screens / surfaces) |
|---|---|
| [features/chat](features/chat.md) | Agentic chat card, streaming, credit gate, kill switch, legacy fallback |
| [features/chat-history](features/chat-history.md) | Server-backed threads/turns, reload-rejoin, localStorage import |
| [features/reports](features/reports.md) | Reports screen + in-chat statements (LLM shape, code values) |
| [features/credits-billing](features/credits-billing.md) | Wallet, packs, tiers, Razorpay, Apple IAP, trial |
| [features/outstandings-reminders](features/outstandings-reminders.md) | AR/AP, reminder emails, auto-nudge, shared statement links |
| [features/books](features/books.md) | Dashboard, Sales, Inventory, Day Book, Ledger Report, Entries/Create Entry (WIP) |
| [features/compliance](features/compliance.md) | GST, TDS, Bank Recon (all dev-only today) |
| [features/auth-access](features/auth-access.md) | Cognito sign-in, forgot-password OTP, client-mode gating, RBAC (shadow) |
| [features/admin-console](features/admin-console.md) | /admin: Agent tab (registry!), KB tab, Tools, platform-admin gate |
| [features/knowledge-base](features/knowledge-base.md) | Bedrock KB stack: ingest, promote, retrieval in chat |

## Architecture — how the system works

| Doc | Covers |
|---|---|
| [architecture/agent-loop](architecture/agent-loop.md) | The shipped agentic loop: run lifecycle, SSE journal, figure guard, fallback |
| [architecture/tool-substrate](architecture/tool-substrate.md) | 5 Tally primitives + recipes + derive — the only way numbers are made |
| [architecture/tally-data-model](architecture/tally-data-model.md) | How Tally maps to our Postgres mirror |
| [architecture/rpc-semantics](architecture/rpc-semantics.md) | Settled body-level semantics of the 5 primitives (verified ground truth) |
| [architecture/environments](architecture/environments.md) | Boxes, RDS, Cognito pools, KB ids, env vars, secrets layout — dev vs prod |
| [architecture/legacy-brain](architecture/legacy-brain.md) | The pre-agent chat brain — still shipped as the runtime fallback |

Reference data: [architecture/tally-schema-2026-08-06.sql](architecture/tally-schema-2026-08-06.sql)
(DDL snapshot of the mirror taken from dev, annotated with accounting semantics and prod
deltas; the live schema on RDS is authoritative).

## Operations

| Doc | Covers |
|---|---|
| [operations/deploy](operations/deploy.md) | Both pipelines job-by-job, remote scripts, rollback paths, box layout |
| [operations/migrations](operations/migrations.md) | The migration ledger, runner commands, skip-listed files, fresh-DB bootstrap traps |

## Proposals — designed, NOT built

| Doc | Status |
|---|---|
| [proposals/ledger-classification](proposals/ledger-classification.md) | Open. Would unlock EBITDA/EBIT/PBT, which the agent currently declines |

## Product boundaries (durable truths)

- **Not a Tally replacement** — Tally is the system of record; Riko reads (and, WIP,
  writes back through the sync connector). **Not a GST portal** — filings go via INFINI.
  **Not a bank** — no fund movement. **Not for enterprises** — sweet spot ₹1–50 Cr revenue.
- No invented fields: if a number isn't derivable from Tally + INFINI + bank statements,
  it isn't shown. Honest gaps over fake completeness, everywhere.

## Glossary

| Term | Meaning |
|---|---|
| Voucher | Tally's term for a transaction (sales, purchase, receipt, payment, journal…) |
| Party | Customer or vendor — a ledger under a debtor/creditor group |
| Nature | Tally's 4 top-level classifications: Assets, Liabilities, Income, Expenses |
| GSTIN / 2B / 3B / ITC | GST registration no. · GSTR-2B ITC statement · GSTR-3B summary return · Input Tax Credit |
| TDS | Tax Deducted at Source |
| INFINI | Integration partner for statutory filings (GST, TDS, e-way bills) |
| Primitive | One of the 5 core Tally RPCs the agent reads books through |
| Recipe | A deterministic metric formula over primitives (e.g. current_ratio) |
| Run / turn / thread | One agent answer · one chat message · one conversation |
