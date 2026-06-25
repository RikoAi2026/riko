import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import {
  BedrockAgentClient,
  StartIngestionJobCommand,
  ListIngestionJobsCommand,
  GetIngestionJobCommand,
  ListKnowledgeBaseDocumentsCommand,
  DeleteKnowledgeBaseDocumentsCommand,
  ListDataSourcesCommand,
} from "@aws-sdk/client-bedrock-agent";
import {
  BedrockAgentRuntimeClient,
  RetrieveCommand,
  RetrieveAndGenerateCommand,
} from "@aws-sdk/client-bedrock-agent-runtime";
import {
  S3Client,
  PutObjectCommand,
  CopyObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import { resolvePlatformAdmin } from "./platform-admin";
import { recordKbQuery } from "./kb-metrics";
import { promotePlan, type PromoteResult } from "@/lib/kb-promote";
import { collectAllPages } from "@/lib/kb-paginate";

/* ═══════════════════════════════════════════════════════════════
   bedrock-kb (server-only) — the single seam between the admin KB
   console and the managed Bedrock Knowledge Bases. Centralizes region,
   credentials (default provider chain — instance role on EC2, ~/.aws
   locally; NEVER static keys), the platform-admin gate, the Customer
   view-only guard, the metadata envelope, and typed SDK wrappers.
   ═══════════════════════════════════════════════════════════════ */

// ── Types ──────────────────────────────────────────────────────
export type KbEnv = "dev" | "prod";
export type KbScope = "static" | "advisory" | "customer";
export type DsType = "S3" | "WEB" | "CUSTOM";

export const KB_SCOPES: readonly KbScope[] = ["static", "advisory", "customer"];

/** Customer KB is view-only in admin — only static/advisory accept writes,
 *  sources, and promotion. Enforced at the ROUTE layer, not just the UI. */
export function isWritableScope(scope: string): scope is "static" | "advisory" {
  return scope === "static" || scope === "advisory";
}

export function isKbScope(s: string): s is KbScope {
  return s === "static" || s === "advisory" || s === "customer";
}

export function isKbEnv(s: string): s is KbEnv {
  return s === "dev" || s === "prod";
}

// ── Input parsing ──────────────────────────────────────────────
export function parseEnv(value: string | null | undefined, def: KbEnv = "dev"): KbEnv {
  const v = (value ?? def).toLowerCase();
  if (!isKbEnv(v)) throw new KbValidationError(`Invalid env '${value}' (expected dev|prod).`);
  return v;
}

export function parseScope(value: string | null | undefined): KbScope {
  const v = (value ?? "").toLowerCase();
  if (!isKbScope(v)) {
    throw new KbValidationError(`Invalid scope '${value}' (expected static|advisory|customer).`);
  }
  return v;
}

export function parseDsType(value: string | null | undefined, def: DsType = "S3"): DsType {
  const v = (value ?? def).toUpperCase();
  if (v !== "S3" && v !== "WEB" && v !== "CUSTOM") {
    throw new KbValidationError(`Invalid data-source type '${value}' (expected S3|WEB|CUSTOM).`);
  }
  return v;
}

// ── Errors → HTTP ──────────────────────────────────────────────
/** Missing/incomplete configuration (KB IDs not wired yet → 503, like the proxy). */
export class KbConfigError extends Error {}
/** Caller-supplied input is invalid (→ 400). */
export class KbValidationError extends Error {}
/** Firecrawl plan is out of credits (→ 402). Carries an actionable upgrade
 *  message; the crawl UI detects this (status 402 / code) to prompt an upgrade
 *  instead of showing a generic failure. */
export class FirecrawlCreditError extends Error {}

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
  // first call after a pause fails mid-resume. withResumeRetry covers the usual
  // case; if it still exhausts (a long resume), surface a clear, actionable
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

// ── Gate + guards ──────────────────────────────────────────────
/** Reject non-platform-admins. Returns an error response, or null if allowed. */
export function requireAdmin(req: NextRequest): NextResponse | null {
  const who = resolvePlatformAdmin(req);
  if (!who.is) {
    return NextResponse.json({ error: "Platform admin required" }, { status: 403 });
  }
  return null;
}

/** Reject writes/sources/promotion to the Customer (view-only) KB. */
export function requireWritableScope(scope: string): NextResponse | null {
  if (!isWritableScope(scope)) {
    return NextResponse.json(
      {
        error: `Scope '${scope}' is read-only. The Customer KB is view-only; add/edit/delete/sources/promote are not permitted.`,
      },
      { status: 403 },
    );
  }
  return null;
}

// ── Config (from P0 CDK outputs, via env — see .env.example) ───
const REGION = process.env.AWS_REGION?.trim() || "ap-south-1";

// Nova Pro in ap-south-1 must be invoked through a cross-region INFERENCE PROFILE,
// not the bare foundation-model ARN (on-demand throughput isn't supported on the raw
// model). Set KB_SYNTHESIS_MODEL_ARN to the full profile ARN; this bare APAC profile
// id is the fallback.
const SYNTHESIS_MODEL_ARN =
  process.env.KB_SYNTHESIS_MODEL_ARN?.trim() || "apac.amazon.nova-pro-v1:0";

function envVar(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

/** KB id for an env+scope. dev → KB_<SCOPE>_ID; prod → KB_<SCOPE>_PROD_ID. */
export function kbId(env: KbEnv, scope: KbScope): string | undefined {
  const S = scope.toUpperCase();
  return env === "prod" ? envVar(`KB_${S}_PROD_ID`) : envVar(`KB_${S}_ID`);
}

/** Data-source id. dev → KB_<SCOPE>_<TYPE>_DS_ID; prod → ..._DS_PROD_ID. */
export function dataSourceId(env: KbEnv, scope: KbScope, type: DsType): string | undefined {
  const S = scope.toUpperCase();
  return env === "prod"
    ? envVar(`KB_${S}_${type}_DS_PROD_ID`)
    : envVar(`KB_${S}_${type}_DS_ID`);
}

export function s3Bucket(): string {
  const b = envVar("KB_S3_BUCKET");
  if (!b) throw new KbConfigError("KB_S3_BUCKET is not configured");
  return b;
}

/** Object prefix for an env+scope, e.g. dev/static/ (mirrors the CDK layout). */
export function s3Prefix(env: KbEnv, scope: KbScope): string {
  return `${env}/${scope}/`;
}

export function requireKbId(env: KbEnv, scope: KbScope): string {
  const id = kbId(env, scope);
  if (!id) {
    throw new KbConfigError(
      `KB not configured for ${scope}/${env} (set ${env === "prod" ? `KB_${scope.toUpperCase()}_PROD_ID` : `KB_${scope.toUpperCase()}_ID`}).`,
    );
  }
  return id;
}

export function requireDataSourceId(env: KbEnv, scope: KbScope, type: DsType): string {
  const id = dataSourceId(env, scope, type);
  if (!id) {
    throw new KbConfigError(`Data source ${type} not configured for ${scope}/${env}.`);
  }
  return id;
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

// ── Aurora scale-to-0 cold-start handling ─────────────────────
// The shared cluster auto-pauses after 5 min idle (cost). The first Aurora-backed
// call after a pause fails with "...is resuming after being auto-paused..."; Bedrock
// does NOT retry it. We retry transparently so the first query after idle just waits
// (~10-15s) instead of erroring.
async function withResumeRetry<T>(fn: () => Promise<T>, attempts = 5, delayMs = 3000): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (!/resuming after being auto-paused|is resuming|paused/i.test(msg)) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

// ── Metadata envelope ──────────────────────────────────────────
export interface MetadataEnvelope {
  scope: KbScope;
  doc_type: string;
  effective_date?: string; // ISO date (YYYY-MM-DD)
  company_id?: string; // REQUIRED for customer scope (tenant boundary)
  [key: string]: string | undefined;
}

/** Validate + normalize the envelope. company_id is mandatory for customer scope. */
export function normalizeEnvelope(input: Partial<MetadataEnvelope>, scope: KbScope): MetadataEnvelope {
  if (!input.doc_type) throw new KbValidationError("doc_type is required.");
  if (scope === "customer" && !input.company_id) {
    throw new KbValidationError("company_id is required for the Customer scope.");
  }
  return { ...input, scope, doc_type: input.doc_type } as MetadataEnvelope;
}

/** The Bedrock S3 metadata sidecar (<object>.metadata.json) for an upload. */
export function metadataSidecar(envelope: MetadataEnvelope): string {
  const metadataAttributes: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(envelope)) {
    if (value == null) continue;
    metadataAttributes[key] = {
      value: { type: "STRING", stringValue: String(value) },
      // filterable but not embedded into the vector text
      includeForEmbedding: false,
    };
  }
  return JSON.stringify({ metadataAttributes });
}

// ── Retrieval (playground + impact-test) ───────────────────────
export interface RetrieveOptions {
  env: KbEnv;
  scope: KbScope;
  query: string;
  searchType?: "SEMANTIC" | "HYBRID";
  companyId?: string;
  numberOfResults?: number;
}

/** company_id metadata filter — the Customer-scope tenant boundary (security). */
function tenantFilter(scope: KbScope, companyId?: string) {
  if (scope !== "customer") return undefined;
  if (!companyId) {
    throw new KbValidationError("company_id is required to retrieve from the Customer KB.");
  }
  return { equals: { key: "company_id", value: companyId } };
}

export async function kbRetrieve(opts: RetrieveOptions) {
  const id = requireKbId(opts.env, opts.scope);
  const filter = tenantFilter(opts.scope, opts.companyId);
  const cmd = new RetrieveCommand({
    knowledgeBaseId: id,
    retrievalQuery: { text: opts.query },
    retrievalConfiguration: {
      vectorSearchConfiguration: {
        numberOfResults: Math.min(Math.max(opts.numberOfResults ?? 8, 1), 25),
        overrideSearchType: opts.searchType ?? "HYBRID",
        ...(filter ? { filter } : {}),
      },
    },
  });
  const startedAt = Date.now();
  const out = await withResumeRetry(() => runtimeClient().send(cmd));
  const results = out.retrievalResults ?? [];
  recordKbQuery({
    env: opts.env,
    scope: opts.scope,
    operation: "Retrieve",
    latencyMs: Date.now() - startedAt,
    hitCount: results.length,
  });
  return results;
}

/** A live RAG answer over the managed KB (retrieve + synthesize), used by the
 *  impact-test for both the prod baseline and the dev candidate. */
export async function kbRetrieveAndGenerate(opts: {
  env: KbEnv;
  scope: KbScope;
  query: string;
  companyId?: string;
}) {
  const id = requireKbId(opts.env, opts.scope);
  const filter = tenantFilter(opts.scope, opts.companyId);
  const cmd = new RetrieveAndGenerateCommand({
    input: { text: opts.query },
    retrieveAndGenerateConfiguration: {
      type: "KNOWLEDGE_BASE",
      knowledgeBaseConfiguration: {
        knowledgeBaseId: id,
        modelArn: SYNTHESIS_MODEL_ARN,
        ...(filter
          ? { retrievalConfiguration: { vectorSearchConfiguration: { filter } } }
          : {}),
      },
    },
  });
  const startedAt = Date.now();
  const out = await withResumeRetry(() => runtimeClient().send(cmd));
  const citations = out.citations ?? [];
  const hitCount = citations.reduce(
    (n, c) => n + (c.retrievedReferences?.length ?? 0),
    0,
  );
  recordKbQuery({
    env: opts.env,
    scope: opts.scope,
    operation: "RetrieveAndGenerate",
    latencyMs: Date.now() - startedAt,
    hitCount,
  });
  return { answer: out.output?.text ?? "", citations };
}

// ── Ingestion jobs ─────────────────────────────────────────────
const AURORA_RESUMING = /resuming after being auto-paused|is resuming|auto-paused|paused/i;

/** Ensure the KB's Aurora vector store is warm BEFORE kicking off an ingestion.
 *  This is the critical guard for BULK syncs: Bedrock's managed ingestion has NO
 *  per-document retry for an Aurora cold-start, so a big job against a paused DB
 *  fails EVERY document — observed on job ZO1O31KEEB (723/723 failed, all
 *  "Aurora … is resuming after being auto-paused").
 *
 *  Cold-check first, warm only if necessary: probe with ONE cheap Retrieve — if
 *  Aurora is already running this returns immediately and we do no extra work.
 *  We only enter the resume-wait loop when that probe reports the auto-pause
 *  cold-start (~60s budget covers the typical 20-40s resume). Once warm, the
 *  ingestion job's own activity keeps it up. Best-effort: a non-cold-start error
 *  (or an unconfirmed resume) does NOT block the caller's ingestion, and no
 *  metric is recorded for the probe. */
async function warmVectorStore(env: KbEnv, scope: KbScope): Promise<void> {
  const probe = () =>
    runtimeClient().send(
      new RetrieveCommand({
        knowledgeBaseId: requireKbId(env, scope),
        retrievalQuery: { text: "warmup" },
        retrievalConfiguration: { vectorSearchConfiguration: { numberOfResults: 1 } },
      }),
    );
  try {
    await probe(); // already warm → return immediately, no warm-up needed
    return;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Not a cold-start (e.g. transient/config) — don't gate ingestion on it.
    if (!AURORA_RESUMING.test(msg)) return;
  }
  // Confirmed cold: wait for the resume to finish before we trigger ingestion.
  try {
    await withResumeRetry(probe, 15, 4000);
  } catch {
    // Couldn't confirm warm within budget; proceed anyway (job may still resume).
  }
}

export async function startIngestion(env: KbEnv, scope: KbScope, type: DsType = "S3") {
  // Resume Aurora FIRST — a sync against a paused store fails every document
  // (Bedrock doesn't retry the cold-start mid-job). See warmVectorStore.
  await warmVectorStore(env, scope);
  const cmd = new StartIngestionJobCommand({
    knowledgeBaseId: requireKbId(env, scope),
    dataSourceId: requireDataSourceId(env, scope, type),
  });
  // The StartIngestionJob API call itself can also land mid-resume; keep the
  // widened retry window (under nginx proxy_read_timeout — see nginx.conf).
  const out = await withResumeRetry(() => agentClient().send(cmd), 10, 4000);
  return out.ingestionJob;
}

export async function listIngestionJobs(env: KbEnv, scope: KbScope, type: DsType = "S3") {
  const out = await agentClient().send(
    new ListIngestionJobsCommand({
      knowledgeBaseId: requireKbId(env, scope),
      dataSourceId: requireDataSourceId(env, scope, type),
      maxResults: 20,
    }),
  );
  return out.ingestionJobSummaries ?? [];
}

export async function getIngestionJob(
  env: KbEnv,
  scope: KbScope,
  type: DsType,
  ingestionJobId: string,
) {
  const out = await agentClient().send(
    new GetIngestionJobCommand({
      knowledgeBaseId: requireKbId(env, scope),
      dataSourceId: requireDataSourceId(env, scope, type),
      ingestionJobId,
    }),
  );
  return out.ingestionJob;
}

// An ingestion job is "live" (still occupying the data source's one-job slot)
// until it reaches a terminal state. STOPPING still blocks a new StartIngestion.
const TERMINAL_INGESTION = new Set(["COMPLETE", "FAILED", "STOPPED"]);

/** Is this the Bedrock "one ingestion job per data source" conflict?
 *  A second StartIngestionJob while one is live throws this; it is recoverable
 *  by waiting for the live job to finish, NOT a real failure. */
export function isOngoingIngestionConflict(err: unknown): boolean {
  const m = err instanceof Error ? err.message : String(err);
  return /ongoing ingestion job|ConflictException|already.*in progress/i.test(m);
}

/** The currently-live ingestion job on a data source, if any (else null).
 *  Bedrock permits only one at a time, so there is at most one. */
async function liveIngestionJob(env: KbEnv, scope: KbScope, type: DsType) {
  const jobs = await listIngestionJobs(env, scope, type);
  return jobs.find((j) => !j.status || !TERMINAL_INGESTION.has(j.status)) ?? null;
}

/** Start an S3 ingestion sync, tolerating Bedrock's one-job-per-data-source
 *  limit. If a job is already live (e.g. an earlier crawl's sync is still
 *  embedding its docs — for hundreds of pages this runs for many minutes), this
 *  waits for it to clear, then starts a FRESH job. A fresh job is required, not
 *  just attaching to the live one: an S3 sync only indexes objects that exist at
 *  its own scan time, so pages uploaded after the live job started would be
 *  missed unless a new job runs. Bounded by `maxWaitMs` so it can never wait
 *  forever — on timeout it makes a final attempt and surfaces any conflict.
 *
 *  This is the resilient trigger for BULK paths (large-sitemap crawls, GitHub
 *  repo ingests) and for any upload that may race a running job. It can block
 *  for many minutes, so callers that cannot wait (HTTP routes) should invoke it
 *  fire-and-forget rather than awaiting it inline. */
export async function startIngestionWhenIdle(
  env: KbEnv,
  scope: KbScope,
  type: DsType = "S3",
  opts: { maxWaitMs?: number; pollMs?: number } = {},
) {
  const maxWaitMs = opts.maxWaitMs ?? 30 * 60 * 1000; // 30 min budget
  const pollMs = opts.pollMs ?? 10 * 1000;
  const deadline = Date.now() + maxWaitMs;
  for (;;) {
    try {
      return await startIngestion(env, scope, type);
    } catch (err) {
      // Only the one-job conflict is recoverable here; anything else (auth,
      // exhausted Aurora resume, validation) propagates to the caller.
      if (!isOngoingIngestionConflict(err) || Date.now() >= deadline) throw err;
      // Wait for the live job to reach a terminal state, then retry the start.
      for (;;) {
        if (Date.now() >= deadline) break; // give up waiting; loop retries → throws
        await new Promise((r) => setTimeout(r, pollMs));
        if (!(await liveIngestionJob(env, scope, type))) break;
      }
    }
  }
}

// ── Data sources ───────────────────────────────────────────────
export async function listDataSources(env: KbEnv, scope: KbScope) {
  const out = await agentClient().send(
    new ListDataSourcesCommand({ knowledgeBaseId: requireKbId(env, scope) }),
  );
  return out.dataSourceSummaries ?? [];
}

// NOTE: native Web Crawler is unavailable on Aurora-backed KBs (only OpenSearch
// Serverless supports it). Web-link ingestion will route through fetch/extract → S3
// (reusing the incumbent knowledge-crawl-url Lambda) — tracked as a follow-up.

// ── Documents (S3-backed CRUD; the v1 path per plan §0.4) ──────
/** List ALL documents for an env/scope, draining Bedrock's nextToken.
 *  Earlier this capped silently at the first 100 (T13): a KB with >100
 *  docs looked complete but wasn't. We now page through to the end (with a
 *  hard cap so a runaway cursor can't loop forever). The client renders
 *  these incrementally ("Load more") — the full set is the source of truth
 *  the dev/prod merge correlates against, so it must be complete here. */
export async function listDocuments(env: KbEnv, scope: KbScope, type: DsType = "S3") {
  const knowledgeBaseId = requireKbId(env, scope);
  const dsId = requireDataSourceId(env, scope, type);
  const { items } = await collectAllPages(async (nextToken) => {
    const out = await withResumeRetry(() =>
      agentClient().send(
        new ListKnowledgeBaseDocumentsCommand({
          knowledgeBaseId,
          dataSourceId: dsId,
          maxResults: 100,
          nextToken,
        }),
      ),
    );
    return { items: out.documentDetails ?? [], nextToken: out.nextToken };
  });
  return items;
}

/** Basenames (S3 key minus the env/scope prefix) of all NON-sidecar objects
 *  under an env/scope prefix. The crawler uses this to skip URLs already
 *  ingested (keys are deterministic per URL), saving Firecrawl scrapes +
 *  re-embedding on a re-run. One cheap paginated S3 list, not N HeadObjects. */
export async function listObjectBasenames(env: KbEnv, scope: KbScope): Promise<Set<string>> {
  const bucket = s3Bucket();
  const prefix = s3Prefix(env, scope);
  const names = new Set<string>();
  let token: string | undefined;
  do {
    const res = await s3Client().send(
      new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token, MaxKeys: 1000 }),
    );
    for (const obj of res.Contents ?? []) {
      const key = obj.Key ?? "";
      if (!key || key.endsWith(".metadata.json")) continue;
      const base = key.slice(prefix.length);
      if (base) names.add(base);
    }
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (token);
  return names;
}

export interface UploadResult {
  key: string;
  uri: string;
}

/** Upload a document + its metadata sidecar to the env/scope S3 prefix. */
export async function uploadDocument(opts: {
  env: KbEnv;
  scope: KbScope;
  fileName: string;
  body: Uint8Array | string;
  contentType?: string;
  envelope: MetadataEnvelope;
}): Promise<UploadResult> {
  const bucket = s3Bucket();
  const safeName = opts.fileName.replace(/[^A-Za-z0-9._-]/g, "_");
  const key = `${s3Prefix(opts.env, opts.scope)}${safeName}`;
  await s3Client().send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: opts.body,
      ContentType: opts.contentType,
    }),
  );
  await s3Client().send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: `${key}.metadata.json`,
      Body: metadataSidecar(opts.envelope),
      ContentType: "application/json",
    }),
  );
  return { key, uri: `s3://${bucket}/${key}` };
}

/** Edit a document's metadata envelope (rewrite the sidecar) and re-ingest. */
export async function updateMetadata(
  env: KbEnv,
  scope: KbScope,
  key: string,
  envelope: MetadataEnvelope,
) {
  await s3Client().send(
    new PutObjectCommand({
      Bucket: s3Bucket(),
      Key: `${key}.metadata.json`,
      Body: metadataSidecar(envelope),
      ContentType: "application/json",
    }),
  );
  // One job per data source: if one is already live, re-index in the background
  // once it clears (the sidecar is already written) rather than failing the edit.
  try {
    return await startIngestion(env, scope, "S3");
  } catch (e) {
    if (!isOngoingIngestionConflict(e)) throw e;
    void startIngestionWhenIdle(env, scope, "S3").catch(() => {});
    return null;
  }
}

/** Delete a document (object + sidecar) and remove it from the index. */
export async function deleteDocument(env: KbEnv, scope: KbScope, key: string) {
  const bucket = s3Bucket();
  const uri = `s3://${bucket}/${key}`;
  await s3Client().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  await s3Client().send(
    new DeleteObjectCommand({ Bucket: bucket, Key: `${key}.metadata.json` }),
  );
  await agentClient().send(
    new DeleteKnowledgeBaseDocumentsCommand({
      knowledgeBaseId: requireKbId(env, scope),
      dataSourceId: requireDataSourceId(env, scope, "S3"),
      documentIdentifiers: [{ dataSourceType: "S3", s3: { uri } }],
    }),
  );
}

// ── Promote (dev → prod) — the ONLY path that writes prod ──────
/** Copy tested dev objects (+ sidecars) into the matching prod prefix, then
 *  trigger a prod sync. Requires an explicit confirm token from the caller. */
export async function promoteDocuments(opts: {
  scope: KbScope;
  keys: string[]; // dev S3 keys (e.g. dev/static/foo.pdf)
}): Promise<PromoteResult> {
  const bucket = s3Bucket();
  // Orchestration (per-key results, sync-once) lives in the pure kb-promote
  // module; here we inject the real S3 copy + prod sync. See kb-promote.ts.
  return promotePlan({
    keys: opts.keys,
    copyObject: async (fromKey, toKey) => {
      await s3Client().send(
        new CopyObjectCommand({
          Bucket: bucket,
          CopySource: `${bucket}/${fromKey}`,
          Key: toKey,
        }),
      );
    },
    sync: async () => {
      // Copies are in prod S3; if a prod sync is already live, wait-then-start a
      // fresh job in the background so the promoted docs aren't left un-indexed.
      try {
        await startIngestion("prod", opts.scope, "S3");
      } catch (e) {
        if (!isOngoingIngestionConflict(e)) throw e;
        void startIngestionWhenIdle("prod", opts.scope, "S3").catch(() => {});
      }
    },
  });
}

export { REGION as KB_REGION, SYNTHESIS_MODEL_ARN as KB_SYNTHESIS_MODEL_ARN };
