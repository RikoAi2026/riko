import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { BedrockAgentClient } from "@aws-sdk/client-bedrock-agent";
import { BedrockAgentRuntimeClient } from "@aws-sdk/client-bedrock-agent-runtime";
import { S3Client } from "@aws-sdk/client-s3";
import { resolvePlatformAdmin } from "./platform-admin";

/* ═══════════════════════════════════════════════════════════════
   bedrock-kb (server-only) — the SHARED seam under the v2 KB stack.

   After the v1 teardown (P4) this hosts only the foundational pieces
   that both the admin KB console and the chat-read path depend on:
   the region, the AWS SDK client singletons (default provider chain —
   instance role on EC2, ~/.aws locally; NEVER static keys), the
   platform-admin gate, the S3 bucket resolver, the shared error
   classes, and their HTTP mapping. All KB topology + logic lives in
   kb-v2.ts / kb-jobs.ts / kb-fetch-v2.ts.
   ═══════════════════════════════════════════════════════════════ */

// ── Types (shared with kb-metrics) ─────────────────────────────
export type KbEnv = "dev" | "prod";
export type KbScope = "static" | "advisory" | "customer";

// ── Errors → HTTP ──────────────────────────────────────────────
/** Missing/incomplete configuration (e.g. a KB id not wired yet → 503). */
export class KbConfigError extends Error {}
/** Caller-supplied input is invalid (→ 400). */
export class KbValidationError extends Error {}
/** Firecrawl plan is out of credits (→ 402). Carries an actionable upgrade
 *  message; the crawl UI detects this (status 402 / code) to prompt an upgrade
 *  instead of showing a generic failure. */
export class FirecrawlCreditError extends Error {}
/** A non-credit Firecrawl HTTP failure. Carries the status (and Retry-After when
 *  the response gave one) so the scrape layer can decide whether to retry: 429
 *  and 5xx are transient (retry with backoff); other 4xx are fatal. */
export class FirecrawlHttpError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfterMs?: number) {
    super(message);
  }
}

export function kbErrorResponse(err: unknown): NextResponse {
  if (err instanceof KbConfigError) {
    return NextResponse.json({ live: false, error: err.message }, { status: 503 });
  }
  if (err instanceof KbValidationError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  if (err instanceof FirecrawlCreditError) {
    return NextResponse.json({ error: err.message, code: "firecrawl_credits" }, { status: 402 });
  }
  const message = err instanceof Error ? err.message : "Knowledge base request failed";
  // Aurora scale-to-0 cold start: the vector DB auto-pauses when idle, and the
  // first call after a pause fails mid-resume. The v2 retrieval layer retries the
  // usual case; if it still exhausts (a long resume), surface a clear, actionable
  // message instead of the raw AWS ValidationException dump.
  if (/resuming after being auto-paused|is resuming/i.test(message)) {
    return NextResponse.json(
      {
        error:
          "The knowledge base is waking up from idle (it auto-pauses to save cost). Your file was uploaded — retry indexing in ~30 seconds.",
      },
      { status: 503 },
    );
  }
  return NextResponse.json({ error: message }, { status: 502 });
}

// ── Gate ───────────────────────────────────────────────────────
/** Reject non-platform-admins. Returns an error response, or null if allowed. */
export function requireAdmin(req: NextRequest): NextResponse | null {
  const who = resolvePlatformAdmin(req);
  if (!who.is) {
    return NextResponse.json({ error: "Platform admin required" }, { status: 403 });
  }
  return null;
}

// ── Config + S3 bucket ─────────────────────────────────────────
const REGION = process.env.AWS_REGION?.trim() || "ap-south-1";

function envVar(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

export function s3Bucket(): string {
  const b = envVar("KB_S3_BUCKET");
  if (!b) throw new KbConfigError("KB_S3_BUCKET is not configured");
  return b;
}

// ── Clients (lazy singletons; default credential provider chain) ─
let _agent: BedrockAgentClient | null = null;
let _runtime: BedrockAgentRuntimeClient | null = null;
let _s3: S3Client | null = null;

export function agentClient(): BedrockAgentClient {
  return (_agent ??= new BedrockAgentClient({ region: REGION }));
}
export function runtimeClient(): BedrockAgentRuntimeClient {
  return (_runtime ??= new BedrockAgentRuntimeClient({ region: REGION }));
}
export function s3Client(): S3Client {
  return (_s3 ??= new S3Client({ region: REGION }));
}

export { REGION as KB_REGION };
