/* ═══════════════════════════════════════════════════════════════════════════
   Runner — dependency-injected so it is environment-agnostic and unit-testable.
   It knows nothing about HOW a plan is obtained; the caller supplies `getPlan`.

   Two ways to wire `getPlan`:

   1. LIVE (the real regression net) — point it at riko-brain's exported
      `planQuestion`. That re-runs the brain's PLAN stage, which hits `/api/*`
      (model + RPC), so it must run where those resolve: in the browser against
      the dev server (the brain is client-side, Decision D1), or a node script
      with `globalThis.fetch` shimmed to an absolute base URL + a dev-auth session.
      A thin dev page/panel that imports { GOLDEN_CASES, runEval, planQuestion } and
      renders formatScorecard() is the natural live harness — added when P1 starts.

          const card = await runEval({
            cases: GOLDEN_CASES,
            getPlan: (c) => planQuestion(c.question, c.priorQuestions ?? []),
          });

   2. MOCK (CI / unit) — supply recorded or hand-built PlanViews. This is how
      score.test.ts exercises the scorer + runner deterministically with no network.

   The runner scores every case independently: a thrown getPlan (network / planner
   crash) becomes an errored case, never a halt — one dead case never sinks the run.
   ═══════════════════════════════════════════════════════════════════════════ */
import type { GoldenCase, Scorecard } from "./types";
import { scorePlan, erroredCase, aggregate, type PlanViewLike } from "./score";

export interface RunEvalOptions {
  cases: GoldenCase[];
  /** Obtain the finalized PlanView for a case (live planQuestion, or a mock). */
  getPlan: (c: GoldenCase) => Promise<PlanViewLike>;
  /** Max cases planned at once (live planning is a network call). Default 4. */
  concurrency?: number;
}

/** Run the dataset through `getPlan` + the scorer and aggregate. Order-preserving. */
export async function runEval(opts: RunEvalOptions): Promise<Scorecard> {
  const { cases, getPlan, concurrency = 4 } = opts;
  const results = new Array<ReturnType<typeof scorePlan>>(cases.length);

  let next = 0;
  async function worker() {
    while (true) {
      const i = next++;
      if (i >= cases.length) return;
      const c = cases[i];
      try {
        results[i] = scorePlan(c, await getPlan(c));
      } catch (e) {
        results[i] = erroredCase(c, e instanceof Error ? e.message : String(e));
      }
    }
  }

  const lanes = Math.max(1, Math.min(concurrency, cases.length));
  await Promise.all(Array.from({ length: lanes }, worker));
  return aggregate(results);
}
