/* Service configuration from env (systemd drop-in in prod; .env locally). Fail fast on
   missing secrets. See AGENTIC-CHAT-ARCHITECTURE §13.6. */

import { loadRegistry, type RegistryConfig } from "./registry";

export interface Config {
  port: number;
  databaseUrl: string;
  internalKey: string;   // X-Agent-Key for the app→service loopback endpoint (A9)
  tokenSecret: string;   // HMAC secret for run tokens (A9)
  devKey?: string;       // dev-only bearer for headless eval (§13.7) — UNSET in prod
  region: string;
  registry: RegistryConfig;
  booksThrough?: string;
  kbId?: string;
}

function req(env: NodeJS.ProcessEnv, key: string): string {
  const v = env[key];
  if (!v) throw new Error(`missing required env ${key}`);
  return v;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: Number(env.AGENT_PORT ?? 8787),
    databaseUrl: req(env, "AGENT_DATABASE_URL"),
    internalKey: req(env, "AGENT_INTERNAL_KEY"),
    tokenSecret: req(env, "AGENT_TOKEN_SECRET"),
    devKey: env.AGENT_DEV_KEY,
    region: env.AWS_REGION ?? "ap-south-1",
    registry: loadRegistry(env),
    booksThrough: env.AGENT_BOOKS_THROUGH,
    kbId: env.KB_ID,
  };
}
