/* Model registry — named roles with ordered in-region fallback chains.

   HARD residency rule (docs/architecture/agent-loop.md, residency): Indian financial data must not
   leave India for inference. Verified 2026-07-15 that every `apac.*` / `global.*`
   Bedrock inference profile routes outside ap-south-1. So this registry REJECTS any
   model id carrying those prefixes — the lint throws at construction, before a single
   token is sent. Only bare ap-south-1 ON_DEMAND model ids are allowed. */

export type ModelRole = "orchestrator" | "fallback" | "cheap";

/** A model id is residency-safe iff it is NOT a cross-region inference profile. */
export function isResidencySafe(modelId: string): boolean {
  const id = modelId.trim().toLowerCase();
  return !id.startsWith("apac.") && !id.startsWith("global.") && !id.startsWith("us.") && !id.startsWith("eu.");
}

export function assertResidencySafe(modelId: string): void {
  if (!isResidencySafe(modelId)) {
    throw new Error(
      `residency violation: model '${modelId}' is a cross-region inference profile ` +
        `(apac./global./us./eu.) — banned by A2. Use a bare ap-south-1 ON_DEMAND model id.`,
    );
  }
}

export interface RegistryConfig {
  orchestrator: string;
  fallback: string;
  cheap: string;
}

/** Read the registry from env, applying the residency lint to every entry. */
export function loadRegistry(env: NodeJS.ProcessEnv = process.env): RegistryConfig {
  const cfg: RegistryConfig = {
    orchestrator: env.MODEL_ORCHESTRATOR ?? "zai.glm-5",
    fallback: env.MODEL_FALLBACK ?? "moonshotai.kimi-k2.5",
    cheap: env.MODEL_CHEAP ?? "zai.glm-4.7-flash",
  };
  for (const [role, id] of Object.entries(cfg)) {
    try {
      assertResidencySafe(id);
    } catch (e) {
      throw new Error(`registry role '${role}': ${(e as Error).message}`);
    }
  }
  return cfg;
}

/** The ordered chain to try for a role: primary first, then the fallback model. */
export function chainFor(role: ModelRole, cfg: RegistryConfig): string[] {
  switch (role) {
    case "orchestrator":
      return [cfg.orchestrator, cfg.fallback];
    case "fallback":
      return [cfg.fallback];
    case "cheap":
      return [cfg.cheap];
  }
}
