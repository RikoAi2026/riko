# Reports — statements on screen and in chat

> Status: Living · Last verified: 2026-08-01 · Code: `src/components/screens/reports.tsx`,
> `src/lib/reports-live.ts`, `services/riko-agent/src/reports/`, `src/components/screens/ledger-report.tsx`
> Client-visible (graduated out of `CLIENT_HIDDEN_TABS`).

## Two surfaces, one engine idea

**The LLM chooses a report's SHAPE; code fills every VALUE.**

1. **Reports screen** — the report catalogue (P&L/expense statements, Top Selling
   Product, Top Selling Customers, …) rendered from the `ReportDoc` IR, each backed by
   curated RPCs (17 report RPCs, all present on prod). Dark-mode-correct tables,
   statement headers name the company and the real period.
2. **In chat** — the agent builds a statement on request: it picks columns from an
   **enforced per-report catalogue** (`services/riko-agent/src/reports/columns.ts`); the
   spec interpreter validates the shape; deterministic builders fill values from the
   primitives. Specs live in the registry and are editable in **Admin → Agent → Reports**
   (with preview against real data before save).

## Period rules (earned the hard way)

An unstated period defaults to the **current FY** — never "all time", and never an empty
statement. The header always states the resolved period; a bounded query guards the
screen against the full-book scans that once saturated dev.

## Export

Ledger/statement views export Excel + PDF (iOS-share-safe path); chat charts and tables
export to PDF separately (charts are custom SVG, not a chart library).

## Limitations

- The agent can only build reports whose **spec + column catalogue exist** — it cannot
  invent a new report shape at runtime; new shapes are added in Admin → Reports (or code).
- Report values are only as fresh as the Tally sync.
- EBITDA-style derived lines are absent for the same classification reason as chat —
  [proposals/ledger-classification](../proposals/ledger-classification.md).
- Ledger Report is list+detail over `get_company_ledgers`/`get_ledger_transactions`;
  transactions are **date-ordered** (don't expect magnitude ordering — that's `get_voucher`).
