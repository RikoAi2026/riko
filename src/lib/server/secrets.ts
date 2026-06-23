import "server-only";
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";

/* ═══════════════════════════════════════════════════════════════
   secrets (server-only) — third-party API keys (FIRECRAWL_API_KEY,
   GITHUB_TOKEN) live in AWS Secrets Manager, NOT in plaintext env on
   the box. APP_SECRETS_ARN points at a JSON secret (the same shape the
   incumbent riko-aws-migration backend uses: one object, key per name).

   We fetch that blob ONCE and cache it. `process.env` still wins so a
   local override (or `.env.local` in dev) shadows the remote value, and
   the app degrades gracefully when neither is set. Placeholder values
   (`REPLACE_WITH_…`) seeded in the shared secret are treated as unset so
   a stub never gets sent as a real bearer token.

   Auth is the AWS default provider chain (EC2 instance role); the role
   needs secretsmanager:GetSecretValue on APP_SECRETS_ARN.
   ═══════════════════════════════════════════════════════════════ */

const REGION = process.env.AWS_REGION?.trim() || "ap-south-1";

let _sm: SecretsManagerClient | null = null;
function sm(): SecretsManagerClient {
  return (_sm ??= new SecretsManagerClient({ region: REGION }));
}

let _cache: Record<string, unknown> | null = null;
let _loading: Promise<void> | null = null;

/**
 * Fetch + cache the app-secrets JSON blob once. No-op (empty cache) when
 * APP_SECRETS_ARN is unset — everything then falls back to process.env.
 * Concurrent callers share one in-flight fetch. On a real Secrets Manager
 * error it rethrows and does NOT memoize, so the next call retries; pass a
 * `.catch()` at optional call sites (e.g. the GitHub token) to stay graceful.
 */
export async function loadAppSecrets(): Promise<void> {
  if (_cache) return;
  if (_loading) return _loading;
  const arn = process.env.APP_SECRETS_ARN?.trim();
  if (!arn) {
    _cache = {};
    return;
  }
  _loading = (async () => {
    try {
      const res = await sm().send(new GetSecretValueCommand({ SecretId: arn }));
      _cache = res.SecretString ? (JSON.parse(res.SecretString) as Record<string, unknown>) : {};
    } finally {
      _loading = null;
    }
  })();
  return _loading;
}

/** Drop empty strings and `REPLACE_…` placeholders → treat as unset. */
function clean(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  if (!t || /^REPLACE_/i.test(t)) return undefined;
  return t;
}

/**
 * Read a secret by name: process.env wins (local/override), then the cached
 * Secrets Manager blob. Returns undefined if unset or a known placeholder.
 * Call loadAppSecrets() first so the remote blob is available.
 */
export function secretValue(name: string): string | undefined {
  return clean(process.env[name]) ?? clean(_cache?.[name]);
}
