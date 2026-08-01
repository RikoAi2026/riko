# The tool substrate — how numbers get made

> Status: Living · Last verified: 2026-08-01 · Code: `services/riko-agent/src/{db,derive}.ts`, `src/recipes/`, `src/reports/`, `src/tools/`
> The substrate predates the agent loop and is unchanged by it — it is exactly the
> surface the loop calls. Decision **D1** governs everything here.

## D1 — the founding decision

**The LLM never produces a number's digits.** It selects tools, recipes and arithmetic
ops; deterministic code produces every value. This one rule is why answers are auditable
and why "hallucinated revenue" is structurally impossible rather than merely unlikely.

## Layer 1 — the 5 Tally primitives

Five Postgres RPCs are the **only** read path into a company's books:

| Primitive | Reads |
|---|---|
| `get_nature` | The 4 natures (Assets/Liabilities/Income/Expenses) at any grain, any window |
| `get_group` | Group-level rollups (e.g. Current Assets, Sundry Debtors) |
| `get_ledger` | Individual ledgers: balances, transactions (date-ordered!) |
| `get_voucher` | Vouchers: aggregates + detail (magnitude-ordered) |
| `get_stock` | Stock: closing value, item balances |

Enforcement is layered: `db.ts` `ARG_MAP` allowlists args per tool and force-injects
`p_company_id` from the run; the DB role `agent_svc` has EXECUTE on exactly these 5 and
**no direct table access** — even a crafted SQL string cannot reach the books. Settled
body-level semantics (signs, windows, ordering, the `bs_side` gotcha):
[rpc-semantics](rpc-semantics.md).

## Layer 2 — recipes (deterministic metrics)

A recipe is a JSON spec: `terms` (each a primitive call + extractor), a `reduce` tree
(divide/multiply/sum…), `output {unit, additive, defaultAgg}`, and `notComputable` guards
(e.g. current ratio when current liabilities = 0 → "not applicable", not ∞). ~28 live —
current_ratio, net_sales, working-capital family, P&L lines, capital structure…

- Stored in the registry; **editable in Admin → Agent → Recipes**, but a change must
  compute against real data (validate/preview) before it can be saved.
- CI knows recipes too: a synthetic company + ~19 company-independent invariants
  (`src/recipes/__tests__/`) catch formula regressions without real-data fixtures.

## Layer 3 — derive (cell-id arithmetic)

For questions no recipe covers, the model composes **derive** ops (add/subtract/divide/
pct-change/… ) over **cell ids of values already fetched** — it references `t1.r0.closing`,
never types `310266`. Output cells feed the answer contract's figure grounding.

## Layer 4 — reports

The LLM chooses a report's **shape** — which columns, from an enforced per-report
catalogue (`src/reports/columns.ts`) — and code fills every **value**. Specs live in the
registry (Admin → Agent → Reports); the Reports screen and in-chat statements share this
engine. See [features/reports](../features/reports.md).

## KB retrieval

`src/kb.ts` queries the Bedrock knowledge base (`KB_ID`) for advisory/how-to context —
prose only; KB text never becomes a financial figure.

## What replaced the old tools

The legacy surface (28 curated `BRAIN_TOOLS` + ~105 generated RPC wrappers) is
**subsumed** by these layers. Genuinely unique legacy capabilities are ported **on
demand** — gap telemetry (`Riko/Chat` metrics from `gap-telemetry.ts`) is the demand
sensor; nothing is pre-built. The legacy tools still serve the fallback brain
([legacy-brain](legacy-brain.md)).

## Known holes (deliberate)

- **EBITDA / EBIT / PBT / clean opex**: not computable — Tally doesn't standardize where
  finance cost, D&A and tax live. The agent declines. Fix is a sync-time classification
  layer: [proposals/ledger-classification](../proposals/ledger-classification.md).
- Anything needing data the mirror lacks (channel/state/HSN splits, cohorts) declines
  with an explicit gap rather than approximating.
