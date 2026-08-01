/* ═══════════════════════════════════════════════════════════════
   Secrets bootstrap — the service's runtime secrets live in AWS Secrets Manager, NOT in
   plaintext systemd Environment= lines (docs/architecture/environments.md, secrets asymmetry).

   APP_SECRETS_ARN points at the SAME JSON blob the Next app reads via
   src/lib/server/secrets.ts (one object, key per name), so dev and prod each have a single
   place where secrets live. Auth is the AWS default provider chain (the EC2 instance role);
   that role needs secretsmanager:GetSecretValue on APP_SECRETS_ARN.

   Precedence is deliberately `process.env` WINS:
     • scripts/dev-agent.sh sources services/riko-agent/.env.local — local dev is unchanged
       and needs no AWS access at all;
     • an operator can still shadow one value with a systemd Environment= line in an
       emergency without touching the shared secret.

   Keys we care about here are the ones config.ts requires — AGENT_DATABASE_URL,
   AGENT_INTERNAL_KEY, AGENT_TOKEN_SECRET. Everything else in the blob is ignored (it
   belongs to the app), so adding app keys never affects this service.
   ═══════════════════════════════════════════════════════════════ */

import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";

/** Drop blanks and the shared secret's `REPLACE_WITH_…` seeds → treat as unset, so a
 *  placeholder never reaches a DB connection string or an HMAC key. */
function clean(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  if (!t || /^REPLACE_/i.test(t)) return undefined;
  return t;
}

/**
 * Fetch the app-secrets blob and fill any env var that is not already set. Returns the
 * names it filled (for a startup log line — names only, never values).
 *
 * No-op when APP_SECRETS_ARN is unset: local dev and the eval harness keep working purely
 * from .env.local / process.env.
 *
 * Throws on a real Secrets Manager failure. The caller MUST NOT swallow that: a service
 * that boots without its DB URL would answer /health and then fail every run, which is
 * strictly worse than not booting (systemd Restart=always retries, and the failure is
 * visible in journalctl).
 */
export async function loadSecretsIntoEnv(
  env: NodeJS.ProcessEnv = process.env,
): Promise<string[]> {
  const arn = clean(env.APP_SECRETS_ARN);
  if (!arn) return [];

  const client = new SecretsManagerClient({ region: env.AWS_REGION?.trim() || "ap-south-1" });
  const res = await client.send(new GetSecretValueCommand({ SecretId: arn }));
  if (!res.SecretString) return [];

  let blob: Record<string, unknown>;
  try {
    blob = JSON.parse(res.SecretString) as Record<string, unknown>;
  } catch {
    throw new Error(`APP_SECRETS_ARN secret is not valid JSON (expected one object, key per name)`);
  }

  const filled: string[] = [];
  for (const [key, raw] of Object.entries(blob)) {
    if (clean(env[key])) continue; // process.env wins
    const value = clean(raw);
    if (!value) continue;
    env[key] = value;
    filled.push(key);
  }
  return filled;
}
