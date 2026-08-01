# Golden eval — CFO answer regression guard

Phase 0D groundwork for the CFO-grade RAG chat (see `docs/architecture/legacy-brain.md`,
§1, §3.2, §6 Phase 0 / Phase 2). This is a **typed seed set + a documented
harness skeleton**, not a runnable end-to-end harness. v1 validation of CFO
answers is **manual**; this directory is the scaffold the automated runner will
grow into.

## Purpose

A regression guard for the chat "brain" (`src/lib/riko-brain.ts`,
`askRikoBrain`). As the planner, tools and synthesis evolve, the golden set
catches the failure that matters most for a CFO product: **a figure the model
made up**, or a question that quietly stopped planning the right tool.

## The assertion model

Every assertion is derived purely from the answer's `trace` (`BrainTrace`), so
it is deterministic and cheap.

- **Grounding gate (core, always on)** — `trace.validator.provenanceCount === 0`.
  The provenance guard counts figures in the final answer (₹ / % / count) that
  it cannot trace back to a deterministic tool value. The non-negotiable
  principle is Tool Result Fidelity: the LLM never invents a number. Any case
  with `expectGroundedOnly: true` (all of them) fails if this count is nonzero.
- **Tool coverage** — when a case sets `expectTools`, every named tool must
  appear in `trace.plannedTools`. Tool names are the real `tool` keys from
  `BRAIN_TOOLS` (e.g. `cash_position`, `monthly_cashflow`, `cash_flow`).
- **Optional figure/substring expectations** — a later extension may assert
  expected figures or phrases. Not part of v1; the core gate is grounding.

## Files

- `seed-questions.ts` — `GOLDEN_SEED_QUESTIONS: GoldenCase[]`, focused on the
  **Liquidity & runway** family (Phase 2's first CFO family) plus a couple of
  general cases. `GoldenCase` shape:
  `{ id, question, family, expectTools?, expectGroundedOnly, notes? }`.
- `run.ts` — the harness skeleton. `evaluateCase(runBrain, testCase)` and
  `runGoldenSuite(runBrain, cases)` assert the trace. The brain is **injected**
  as a `runBrain` function, so this file imports no browser-only module and
  compiles in isolation.

## How the runner WILL be wired (deferred)

The brain runs in the browser against live company data + auth, so a true
headless run is non-trivial — hence the injected `runBrain` adapter. When wired:

1. Stand up a **known tenant with seeded, deterministic data** (so expected
   figures are stable).
2. Implement a `runBrain` adapter that calls `askRikoBrain(question, …)` in that
   authenticated context and returns its `{ trace }`.
3. Pass that adapter into `runGoldenSuite(runBrain, GOLDEN_SEED_QUESTIONS)` and
   fail CI on any `failed > 0`.

Until then: keep extending the seed set, and validate manually against the
documented assertions.
