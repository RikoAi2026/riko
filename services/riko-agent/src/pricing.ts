/* Per-model Bedrock pricing (USD per 1M tokens) for our region — Asia Pacific (Mumbai),
   ap-south-1, standard on-demand. Verified against the AWS Price List API 2026-07-20
   (APAC carries a ~20% premium over US rates, so region matters). Cost is computed per
   TURN from the model that actually served it (callChain returns the modelId), so a run
   that falls back to Kimi mid-way is priced correctly per-model. */

export interface Rate { input: number; output: number } // USD per 1M tokens

export const PRICING: Record<string, Rate> = {
  "zai.glm-5": { input: 1.2, output: 3.84 },            // ap-south-1 standard on-demand
  "moonshotai.kimi-k2.5": { input: 0.72, output: 3.6 }, // ap-south-1
  "zai.glm-4.7": { input: 0.72, output: 2.64 },         // ap-south-1
  "zai.glm-4.7-flash": { input: 0.084, output: 0.336 }, // est. (US×1.2; not called today — re-confirm if used)
};

/** Fallback rate for an unknown model id — GLM-5's ap-south-1 rate (the orchestrator) so
 *  we never UNDER-count if a new model appears without a table entry. */
const DEFAULT_RATE: Rate = { input: 1.2, output: 3.84 };

export function rateFor(modelId: string): Rate {
  return PRICING[modelId] ?? DEFAULT_RATE;
}

/** Pure cost (USD) for a turn's token usage on a specific model. */
/** `rate` (from agent.registry) wins over the code table when supplied — so an AWS price
 *  change is an admin edit, not a release. Still pure: the caller resolves the registry. */
export function costFor(modelId: string, inputTokens: number, outputTokens: number, rate?: Rate): number {
  const r = rate ?? rateFor(modelId);
  return (inputTokens / 1e6) * r.input + (outputTokens / 1e6) * r.output;
}
