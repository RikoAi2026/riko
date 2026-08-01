# Books — the core financial screens

> Status: Living · Last verified: 2026-08-01 · Code: `src/components/screens/{dashboard,sales,inventory,daybook,ledger-report,entries,create-entry,today,work}.tsx` + their `src/lib/*-live.ts` seams

One doc for the screens that read (and, WIP, write) the books. The shared contract:
**LIVE screens have no mock fallback** — live mode off → "not configured"; fetch failure
→ error + retry; a metric the catalog can't source → an explicit gap note. Every number
traces to a curated DB function via the screen's `*-live.ts` header (the function list
lives there — read it before changing a tile).

## Client-visible today

- **Dashboard** — the landing screen (client mode). KPI tiles incl. cash position;
  Purchases tile shows gross (all Purchase vouchers).
- **Sales** — Overview / Customers / Products / Insights. Voucher-flag exclusions applied;
  no channel/state/HSN/cohort functions exist, so those sections render gap notes.
- **Inventory** — stock + item drill-in (mobile cards tappable); physical-count recon.
- **Day Book** — per-type daily totals with the voucher table covering EVERY type; Sales
  and Purchase keep per-bill functions with an in-UI cross-check that listed bills sum to
  the totals shown above.
- **Ledger Report** — searchable paginated ledger list → opening balance, every voucher
  with running balance, closing balance; Excel/PDF export, iOS-safe share.

## Dev-only / WIP (hidden via `CLIENT_HIDDEN_TABS`)

- **Entries** — Tally write-back list: draft/pending/approved/posted/rejected with
  role-aware maker-checker (approval = Pending tab filtered by `canApproveAmount`).
- **Create Entry** — manual voucher/ledger/stock creation writing **sync-shape rows**
  (negative `tally_id`, `created_via_app=true`, `pushed_to_tally=false`) for the
  connector to push into Tally on its next sync. Group creation deliberately not exposed.
- **Today** — morning-brief landing (greeting, cash position, first-procedure path).
- **Work** — the Procedures surface (Library / Jobs / Files) — Riko's task-automation hub.
- **Clients** — CA-firm portfolio view (which client needs attention) — different persona
  from the SMB owner; mock data.

## Limitations

- Write-back is one-directional staging: rows wait for the connector; there is no
  in-app confirmation loop from Tally yet (`pushed_to_tally` flips on sync).
- Sales/inventory insights stop where the curated catalog stops — the gap notes are the
  feature, not a bug; adding a split means adding a DB function first.
- Data freshness = sync freshness; no screen shows a books-through date yet.
