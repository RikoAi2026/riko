/* ═══════════════════════════════════════════════════════════════
   model-config — the single switch point for which model serves each
   named role in the CFO brain. The frontend brain sends a model KEY
   (one of MODELS below) to the /chat/bedrock-chat lambda, which owns
   the real Bedrock modelId/region resolution; the `modelId`/`region`
   fields here document that mapping and keep the two in sync (and
   describe non-Bedrock providers we may add later).

   To switch the CFO reasoning model: edit ROLE_MODELS.synthesis.
   To add a non-Bedrock model (e.g. GLM): add a MODELS entry with
   provider:"zai" + its env vars — no call-site changes.

   Portable seam (Decision D1, see docs/CFO-BRAIN-PLAN.md §3.1): when
   orchestration moves server-side, the lambda consumes this same
   registry, so today's client-side wiring lifts without a rewrite.
   ═══════════════════════════════════════════════════════════════ */

export type Provider = "bedrock" | "zai";

export interface ModelSpec {
  provider: Provider;
  /** Bedrock model / inference-profile id, or an external provider's model id.
   *  For Bedrock this is also the key the bedrock-chat lambda maps to. */
  modelId: string;
  /** Bedrock region — keep ap-south-1 to avoid cross-region inference cost. */
  region?: string;
  maxTokens: number;
  /** Non-Bedrock providers: env var names for credentials / endpoint. */
  apiKeyEnv?: string;
  baseUrlEnv?: string;
}

/* The model KEYS the bedrock-chat lambda understands. Nova Pro in ap-south-1
   is reached through the cross-region APAC inference profile (bare on-demand
   throughput isn't supported). deepseek-r1 is US-routed (no APAC profile). */
export const MODELS = {
  "nova-pro": {
    provider: "bedrock",
    modelId: "apac.amazon.nova-pro-v1:0",
    region: "ap-south-1",
    maxTokens: 2048,
  },
  "nova-2-lite": {
    provider: "bedrock",
    modelId: "apac.amazon.nova-lite-v1:0",
    region: "ap-south-1",
    maxTokens: 1024,
  },
  "deepseek-r1": {
    provider: "bedrock",
    modelId: "us.deepseek.r1-v1:0",
    region: "us-west-2",
    maxTokens: 2048,
  },
  // Upgrade path — flip ROLE_MODELS.synthesis to "claude-sonnet":
  // "claude-sonnet": { provider: "bedrock", modelId: "apac.anthropic.claude-sonnet-4-...", region: "ap-south-1", maxTokens: 2048 },
  // Future non-Bedrock provider (added without touching call sites):
  // "glm-5.2": { provider: "zai", modelId: "glm-5.2", apiKeyEnv: "ZAI_API_KEY", baseUrlEnv: "ZAI_BASE_URL", maxTokens: 2048 },
} as const satisfies Record<string, ModelSpec>;

export type ModelKey = keyof typeof MODELS;

/** Named roles in the brain pipeline. `router` plans/classifies (cheap);
 *  `synthesis` writes the grounded CFO narrative (best reasoning). */
export type ModelRole = "router" | "synthesis";

/* Named role → ORDERED fallback chain of model keys. THIS is what you edit to
   switch models. The chain is a resilience fallback (throttle / empty / error),
   NOT a quality vote — the first key that returns text serves, and the trace
   records which one did.

   Per docs/CFO-BRAIN-PLAN.md §4:
     • synthesis → Nova Pro (lowest-cost in-region with decent reasoning),
       falling back to deepseek-r1 then nova-2-lite so an answer never
       dead-ends.
     • router  → the cheap Nova tier, falling back to deepseek-r1.

   Note: earlier the planner led with deepseek-r1 (it scored highest on the
   MIS eval with zero invented figures). The plan deliberately moves routing
   to the cheap tier for cost; if manual validation shows planning JSON
   regressing, reorder router below — it's a one-line change. */
export const ROLE_MODELS: Record<ModelRole, readonly ModelKey[]> = {
  router: ["nova-2-lite", "deepseek-r1"],
  synthesis: ["nova-pro", "deepseek-r1", "nova-2-lite"],
};

/* Runtime (in-memory) override — settable from the BROWSER (where env vars are
   absent), so the debug stress page can A/B the router across models with no
   redeploy. Takes precedence over the env override. Null clears it. */
const runtimeOverride: Partial<Record<ModelRole, ModelKey>> = {};
export function setModelOverride(role: ModelRole, key: ModelKey | null): void {
  if (key) runtimeOverride[role] = key;
  else delete runtimeOverride[role];
}
export function getModelOverride(role: ModelRole): ModelKey | null {
  return runtimeOverride[role] ?? null;
}

/** The ordered fallback chain of model keys for a role.
 *  Overrides (highest first): the in-memory `setModelOverride` (browser A/B), then
 *  the `RIKO_ROUTER_MODEL` / `RIKO_SYNTHESIS_MODEL` env (server/node eval runs —
 *  undefined in the browser bundle). Each pins a single model; else the fallback
 *  chain. */
export function modelsForRole(role: ModelRole): readonly ModelKey[] {
  if (runtimeOverride[role]) return [runtimeOverride[role] as ModelKey];
  const override = role === "router" ? process.env.RIKO_ROUTER_MODEL : process.env.RIKO_SYNTHESIS_MODEL;
  if (override && override in MODELS) return [override as ModelKey];
  return ROLE_MODELS[role];
}
