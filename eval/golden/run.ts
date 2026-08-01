/* ═══════════════════════════════════════════════════════════════
   golden / run — the golden-eval harness SKELETON (Phase 0 stub).

   STATUS: groundwork only. v1 validation of CFO answers is MANUAL.
   The assertions below are real and run purely from a BrainTrace, but
   the `runBrain` ADAPTER that actually drives `askRikoBrain` against a
   live tenant with seeded data is NOT wired yet (deferred — see
   docs/architecture/legacy-brain.md Phase 0 / Phase 2 and eval/golden/README.md).

   Why deferred: the brain runs in the browser against live company
   data + auth, so a true headless run is non-trivial. Rather than
   couple this file to that browser-only module, the brain is INJECTED
   as a `runBrain` function. This keeps the harness compilable and
   testable in isolation; the live adapter is the only missing piece.

   Assertion model (mirrors riko-brain's guarantees):
     - grounding gate  → trace.validator.provenanceCount === 0
     - tool coverage   → every expectTools[] entry is in plannedTools
   ═══════════════════════════════════════════════════════════════ */

import type { GoldenCase } from "./seed-questions";

/* ---------- the trace shape the harness needs ---------- */

/** The minimal slice of BrainTrace the assertions read. The live
 *  adapter will return the full trace; only these fields are asserted. */
export interface GoldenTrace {
  plannedTools: string[];
  validator: {
    provenanceCount: number;
  };
}

/** Injected brain driver. The real implementation drives askRikoBrain
 *  against a known tenant and returns its trace. Not wired in v1. */
export type RunBrain = (question: string) => Promise<{ trace: GoldenTrace }>;

/* ---------- per-case result ---------- */

export interface GoldenResult {
  id: string;
  passed: boolean;
  failures: string[];
}

/** Run one golden case through an injected brain and assert its trace. */
export async function evaluateCase(
  runBrain: RunBrain,
  testCase: GoldenCase,
): Promise<GoldenResult> {
  const failures: string[] = [];

  let trace: GoldenTrace;
  try {
    const out = await runBrain(testCase.question);
    trace = out.trace;
  } catch (err) {
    return {
      id: testCase.id,
      passed: false,
      failures: [`runBrain threw: ${err instanceof Error ? err.message : String(err)}`],
    };
  }

  /* (a) grounding gate — every figure must trace to a tool value. */
  if (testCase.expectGroundedOnly && trace.validator.provenanceCount !== 0) {
    failures.push(
      `provenanceCount expected 0, got ${trace.validator.provenanceCount} (un-traceable figures present)`,
    );
  }

  /* (b) tool coverage — the planner must have selected each expected tool. */
  if (testCase.expectTools) {
    const planned = new Set(trace.plannedTools);
    for (const tool of testCase.expectTools) {
      if (!planned.has(tool)) {
        failures.push(
          `expected tool "${tool}" not in plannedTools [${trace.plannedTools.join(", ")}]`,
        );
      }
    }
  }

  return { id: testCase.id, passed: failures.length === 0, failures };
}

/* ---------- suite runner ---------- */

export interface GoldenSuiteSummary {
  total: number;
  passed: number;
  failed: number;
  results: GoldenResult[];
}

/** Evaluate every case and return summary counts plus per-case results. */
export async function runGoldenSuite(
  runBrain: RunBrain,
  cases: GoldenCase[],
): Promise<GoldenSuiteSummary> {
  const results: GoldenResult[] = [];
  for (const testCase of cases) {
    results.push(await evaluateCase(runBrain, testCase));
  }
  const passed = results.filter((r) => r.passed).length;
  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    results,
  };
}
