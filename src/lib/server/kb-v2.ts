import "server-only";
import {
  ListKnowledgeBaseDocumentsCommand,
  DeleteKnowledgeBaseDocumentsCommand,
  GetKnowledgeBaseCommand,
  type KnowledgeBaseDocumentDetail,
} from "@aws-sdk/client-bedrock-agent";
import { RetrieveCommand } from "@aws-sdk/client-bedrock-agent-runtime";
import { PutObjectCommand, DeleteObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import {
  agentClient,
  runtimeClient,
  s3Client,
  s3Bucket,
  KbConfigError,
  KbValidationError,
} from "./bedrock-kb";
import { loadAppSecrets, secretValue } from "./secrets";
import { collectAllPages, collectUntilFilled } from "@/lib/kb-paginate";

/* ═══════════════════════════════════════════════════════════════
   kb-v2 (server-only) — the seam for the NEW 4-KB topology
   (KB-INGESTION-REWORK-PLAN §2). Runs ALONGSIDE the legacy bedrock-kb.ts
   during the parallel cutover; the legacy module + routes stay untouched.

   Vocabulary:
     kb         = "proprietary" | "customer"   (a physical KB per env)
     sourceType = "static" | "advisory"        (proprietary docs only; metadata)

   proprietary = the merged static+advisory shared canon, writable in admin.
   customer    = per-tenant, VIEW-ONLY in admin (its own ingestion pipeline).

   Metadata rides the custom_metadata JSONB column (customMetadataField), so new
   keys need no schema change. This module owns config, the envelope/sidecar,
   retrieval, and direct document read/delete. The durable INGEST path
   (enqueue/jobs/promote) lives in kb-jobs.ts.
   ═══════════════════════════════════════════════════════════════ */

export type KbV2Env = "dev" | "prod";
export type KbKind = "proprietary" | "customer";
export type SourceType = "static" | "advisory";
export type DsV2Type = "S3" | "CUSTOM";
export type SearchType = "SEMANTIC" | "HYBRID";

export const KB_KINDS: readonly KbKind[] = ["proprietary", "customer"];
export const SOURCE_TYPES: readonly SourceType[] = ["static", "advisory"];

// ── Chat read scope (deployment-bound) ─────────────────────────
export type ChatReadMode = "dev" | "prod" | "both";

/** Parse the chat-read mode. Unknown/empty → "prod" (the safe default: the prod
 *  box is correct even if unset, and a misconfigured dev box just reads prod-only
 *  — never a cross-env leak). */
export function parseChatReadMode(v: string | null | undefined): ChatReadMode {
  const s = (v ?? "").trim().toLowerCase();
  return s === "dev" || s === "both" ? s : "prod";
}

let chatReadLogged = false;

/** Which env(s) chat retrieves from. Resolved via secretValue(), whose order is
 *  process.env first, then the box's APP_SECRETS_ARN blob — so KB_CHAT_ENV in the
 *  PER-ENV secret is the authoritative default that travels with the environment,
 *  while a box-local env var (if set) is an explicit override. Default "prod" (the
 *  safe fallback). "both" → dev+prod merged; otherwise the single env. Logged once. */
export async function resolveChatRead(): Promise<{ mode: ChatReadMode; envs: KbV2Env[] }> {
  await loadAppSecrets();
  const raw = secretValue("KB_CHAT_ENV");
  const mode = parseChatReadMode(raw);
  if (!chatReadLogged) {
    chatReadLogged = true;
    const src = process.env.KB_CHAT_ENV ? "env override" : raw ? "secret" : "default";
    console.log(`[kb] chat read mode = ${mode} (source: ${src})`);
  }
  const envs: KbV2Env[] = mode === "both" ? ["dev", "prod"] : [mode];
  return { mode, envs };
}

/** Only proprietary accepts writes/ingestion in admin — customer is view-only.
 *  Enforced at the route layer, not just the UI. */
export function isWritableKind(kind: string): kind is "proprietary" {
  return kind === "proprietary";
}

// ── Input parsing ──────────────────────────────────────────────
export function parseKbEnv(v: string | null | undefined, def: KbV2Env = "dev"): KbV2Env {
  const s = (v ?? def).toLowerCase();
  if (s !== "dev" && s !== "prod") throw new KbValidationError(`Invalid env '${v}' (expected dev|prod).`);
  return s;
}

export function parseKind(v: string | null | undefined): KbKind {
  const s = (v ?? "").toLowerCase();
  if (s !== "proprietary" && s !== "customer") {
    throw new KbValidationError(`Invalid kb '${v}' (expected proprietary|customer).`);
  }
  return s;
}

export function parseSourceType(v: string | null | undefined): SourceType {
  const s = (v ?? "").toLowerCase();
  if (s !== "static" && s !== "advisory") {
    throw new KbValidationError(`Invalid source_type '${v}' (expected static|advisory).`);
  }
  return s;
}

export function parseSearchType(v: string | null | undefined): SearchType {
  const s = (v ?? "HYBRID").toUpperCase();
  if (s !== "SEMANTIC" && s !== "HYBRID") {
    throw new KbValidationError(`Invalid searchType '${v}' (expected SEMANTIC|HYBRID).`);
  }
  return s;
}

// ── Config (KB2_* env, from the KbV2-* stack outputs) ──────────
function envVar(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

/** KB id for an env+kind. dev → KB2_<KIND>_ID; prod → KB2_<KIND>_PROD_ID. */
export function kbV2Id(env: KbV2Env, kind: KbKind): string | undefined {
  return envVar(`KB2_${kind.toUpperCase()}_${env === "prod" ? "PROD_ID" : "ID"}`);
}

/** Data-source id. dev → KB2_<KIND>_<TYPE>_DS_ID; prod → ..._DS_PROD_ID. */
export function dataSourceV2Id(env: KbV2Env, kind: KbKind, type: DsV2Type): string | undefined {
  return envVar(`KB2_${kind.toUpperCase()}_${type}_DS_${env === "prod" ? "PROD_ID" : "ID"}`);
}

export function requireKbV2Id(env: KbV2Env, kind: KbKind): string {
  const id = kbV2Id(env, kind);
  if (!id) throw new KbConfigError(`KB not configured for ${kind}/${env} (set KB2_${kind.toUpperCase()}_${env === "prod" ? "PROD_ID" : "ID"}).`);
  return id;
}

export function requireDataSourceV2Id(env: KbV2Env, kind: KbKind, type: DsV2Type): string {
  const id = dataSourceV2Id(env, kind, type);
  if (!id) throw new KbConfigError(`Data source ${type} not configured for ${kind}/${env}.`);
  return id;
}

/** S3 object prefix. proprietary → <env>/proprietary/<source_type>/;
 *  customer → <env>/customer/. The S3 data source's inclusion prefix is
 *  <env>/proprietary/, so both source types sync through the one data source. */
export function s3PrefixV2(env: KbV2Env, kind: KbKind, sourceType?: SourceType): string {
  if (kind === "proprietary") {
    if (!sourceType) throw new KbValidationError("source_type is required for the proprietary KB.");
    return `${env}/proprietary/${sourceType}/`;
  }
  return `${env}/customer/`;
}

// ── Metadata envelope → custom_metadata JSONB (via the sidecar) ─
export interface EnvelopeV2 {
  doc_type: string;
  source_type?: SourceType; // proprietary
  company_id?: string; // customer (tenant boundary)
  effective_date?: string; // ISO date
  // Crawl/GitHub add provenance keys (source_url, page_title, source_repo,
  // source_path, origin). custom_metadata is JSONB, so extra keys cost nothing.
  [key: string]: string | undefined;
}

/** Validate + normalize. source_type required for proprietary; company_id for customer. */
export function normalizeEnvelopeV2(input: Partial<EnvelopeV2>, kind: KbKind): EnvelopeV2 {
  if (!input.doc_type) throw new KbValidationError("doc_type is required.");
  if (kind === "proprietary" && !input.source_type) {
    throw new KbValidationError("source_type is required for the proprietary KB.");
  }
  if (kind === "customer" && !input.company_id) {
    throw new KbValidationError("company_id is required for the customer KB.");
  }
  return { ...input, doc_type: input.doc_type } as EnvelopeV2;
}

/** The Bedrock S3 metadata sidecar (<object>.metadata.json). All attributes land
 *  in the custom_metadata JSONB column (the KBs set customMetadataField). */
export function metadataSidecarV2(envelope: EnvelopeV2): string {
  const metadataAttributes: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(envelope)) {
    if (value == null || value === "") continue;
    metadataAttributes[key] = {
      value: { type: "STRING", stringValue: String(value) },
      includeForEmbedding: false, // filterable, not embedded into the vector text
    };
  }
  return JSON.stringify({ metadataAttributes });
}

// ── Aurora resume retry (cluster is pinned to 0.5 ACU, but keep the guard) ─
const AURORA_RESUMING = /resuming after being auto-paused|is resuming|auto-paused|paused/i;
async function withResumeRetry<T>(fn: () => Promise<T>, attempts = 5, delayMs = 3000): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!AURORA_RESUMING.test(err instanceof Error ? err.message : String(err))) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

// ── Retrieval (playground + impact-test) ───────────────────────
/** Metadata filter for a retrieve: source_type for proprietary, company_id
 *  (the tenant boundary) for customer. company_id is REQUIRED for customer. */
function retrieveFilter(kind: KbKind, opts: { sourceType?: SourceType; companyId?: string }) {
  if (kind === "customer") {
    if (!opts.companyId) throw new KbValidationError("company_id is required to retrieve from the customer KB.");
    return { equals: { key: "company_id", value: opts.companyId } };
  }
  if (opts.sourceType) return { equals: { key: "source_type", value: opts.sourceType } };
  return undefined;
}

export interface RetrieveV2Options {
  env: KbV2Env;
  kind: KbKind;
  query: string;
  sourceType?: SourceType;
  companyId?: string;
  searchType?: SearchType;
  numberOfResults?: number;
}

export async function kbV2Retrieve(opts: RetrieveV2Options) {
  const id = requireKbV2Id(opts.env, opts.kind);
  const filter = retrieveFilter(opts.kind, opts);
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
  const out = await withResumeRetry(() => runtimeClient().send(cmd));
  return out.retrievalResults ?? [];
}

// ── Health (Overview) ──────────────────────────────────────────
export interface KbV2Health {
  status: string;                 // GetKnowledgeBase status (ACTIVE / FAILED / …)
  embeddingModel: string | null;  // short model name parsed from the ARN
  vectorStore: string | null;     // storage type (RDS = Aurora)
  retrieval: { ok: boolean; latencyMs: number; error?: string };
}

/** KB health for the Overview: control-plane status (GetKnowledgeBase) + a live
 *  retrieval heartbeat (one tiny Retrieve, latency measured). proprietary only.
 *  Cheap — two calls, NO document drain — so it can't throttle the list API. */
export async function kbV2Health(env: KbV2Env): Promise<KbV2Health> {
  const knowledgeBaseId = requireKbV2Id(env, "proprietary");
  const kb = await agentClient().send(new GetKnowledgeBaseCommand({ knowledgeBaseId }));
  const status = kb.knowledgeBase?.status ?? "UNKNOWN";
  const modelArn = kb.knowledgeBase?.knowledgeBaseConfiguration?.vectorKnowledgeBaseConfiguration?.embeddingModelArn ?? null;
  const embeddingModel = modelArn ? (modelArn.split("/").pop() ?? modelArn) : null;
  const vectorStore = kb.knowledgeBase?.storageConfiguration?.type ?? null;

  // Heartbeat: a tiny retrieve proves embeddings + vector search actually answer
  // right now — the one thing a doc count can't tell you. Failures are reported,
  // not thrown, so a down KB still renders the status/config above.
  const start = Date.now();
  try {
    await kbV2Retrieve({ env, kind: "proprietary", query: "health check", numberOfResults: 1 });
    return { status, embeddingModel, vectorStore, retrieval: { ok: true, latencyMs: Date.now() - start } };
  } catch (err) {
    return {
      status, embeddingModel, vectorStore,
      retrieval: { ok: false, latencyMs: Date.now() - start, error: err instanceof Error ? err.message : "retrieval failed" },
    };
  }
}

// ── Documents (direct read/delete; ingest goes through the queue) ─
/** List ALL documents for an env+kind, draining Bedrock's nextToken. Uses the
 *  S3 data source (the only listable one — CUSTOM has no document listing). */
export async function listV2Documents(env: KbV2Env, kind: KbKind) {
  const knowledgeBaseId = requireKbV2Id(env, kind);
  // customer is CUSTOM-only (no S3 listing); proprietary lists via its S3 DS.
  if (kind === "customer") return [];
  const dataSourceId = requireDataSourceV2Id(env, kind, "S3");
  // maxResults 1000 (the API max) examines the widest window per call, so the
  // empty leading pages Bedrock returns on an Aurora KB are traversed in a
  // handful of fetches instead of dozens. maxPages is a generous backstop —
  // collectAllPages defaults to 50, which silently truncated this KB (its docs
  // only start after ~40 empty pages at the old maxResults of 100).
  const { items } = await collectAllPages(async (nextToken) => {
    const out = await withResumeRetry(() =>
      agentClient().send(
        new ListKnowledgeBaseDocumentsCommand({ knowledgeBaseId, dataSourceId, maxResults: 1000, nextToken }),
      ),
    );
    return { items: out.documentDetails ?? [], nextToken: out.nextToken };
  }, 200);
  return items;
}

/** List ONE page of documents (cursor-based) for lazy admin browsing. `cursor`
 *  is Bedrock's nextToken; an absent `nextCursor` in the result means this was
 *  the last page. This is the read path the admin table uses so it never bulk-
 *  fetches the whole set on load — full-drain listV2Documents is reserved for
 *  counts and the bulk "move all to prod" enumeration. */
export async function listV2DocumentsPage(
  env: KbV2Env,
  kind: KbKind,
  opts: { cursor?: string; limit?: number } = {},
) {
  if (kind === "customer") return { documents: [], nextCursor: undefined as string | undefined };
  const knowledgeBaseId = requireKbV2Id(env, kind);
  const dataSourceId = requireDataSourceV2Id(env, kind, "S3");
  const minItems = Math.min(Math.max(opts.limit ?? 50, 1), 100);
  // Bedrock returns many EMPTY pages (each WITH a nextToken) before the real
  // documents on this Aurora KB, so a single fetch per UI page renders an empty
  // first page as "no documents". Drain empty/sparse pages until we've filled a
  // page or the listing is exhausted (absent token = the only end signal). The
  // wide 1000-row window keeps that drain to a few round-trips; the returned
  // nextCursor resumes the next UI page. A page may hold more than `minItems`.
  const { items, nextCursor } = await collectUntilFilled<KnowledgeBaseDocumentDetail>(
    async (nextToken) => {
      const out = await withResumeRetry(() =>
        agentClient().send(
          new ListKnowledgeBaseDocumentsCommand({ knowledgeBaseId, dataSourceId, maxResults: 1000, nextToken }),
        ),
      );
      return { items: out.documentDetails ?? [], nextToken: out.nextToken };
    },
    { cursor: opts.cursor, minItems, maxPages: 200 },
  );
  return { documents: items, nextCursor };
}

/** Upload a document + sidecar to the env/kind/source_type S3 prefix.
 *  Returns the object key (used as the job payload). Writable kinds only. */
export async function uploadV2Document(opts: {
  env: KbV2Env;
  kind: KbKind;
  sourceType?: SourceType;
  fileName: string;
  body: Uint8Array | string;
  contentType?: string;
  envelope: EnvelopeV2;
}): Promise<{ key: string; uri: string }> {
  const bucket = s3Bucket();
  const safeName = opts.fileName.replace(/[^A-Za-z0-9._-]/g, "_");
  const key = `${s3PrefixV2(opts.env, opts.kind, opts.sourceType)}${safeName}`;
  await s3Client().send(
    new PutObjectCommand({ Bucket: bucket, Key: key, Body: opts.body, ContentType: opts.contentType }),
  );
  await s3Client().send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: `${key}.metadata.json`,
      Body: metadataSidecarV2(opts.envelope),
      ContentType: "application/json",
    }),
  );
  return { key, uri: `s3://${bucket}/${key}` };
}

/** Basenames (S3 key minus the prefix) of all NON-sidecar objects under an
 *  env/proprietary/source_type prefix. The crawl/github fetch uses this to skip
 *  pages/files already ingested (keys are deterministic), saving a re-fetch. */
export async function listV2ObjectBasenames(env: KbV2Env, sourceType: SourceType): Promise<Set<string>> {
  const bucket = s3Bucket();
  const prefix = s3PrefixV2(env, "proprietary", sourceType);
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

/** Basenames present in EITHER env for a source_type. Crawl/github dedup against
 *  this (not just the target env) so a page already promoted to prod — which the
 *  move-on-promote flow deletes from dev — isn't re-fetched and re-staged in dev.
 *  That both saves the Firecrawl re-fetch and preserves the dev ∩ prod = ∅ delta
 *  invariant the Test/promote model relies on. Keys are env-independent
 *  (crawlKeyFromUrl/githubKeyFromPath), so a basename match across envs is the
 *  same document. */
export async function listV2ObjectBasenamesAllEnvs(sourceType: SourceType): Promise<Set<string>> {
  const [dev, prod] = await Promise.all([
    listV2ObjectBasenames("dev", sourceType),
    listV2ObjectBasenames("prod", sourceType),
  ]);
  for (const n of prod) dev.add(n);
  return dev;
}

/** Delete a document (object + sidecar) and de-index it. Direct (not queued) —
 *  it doesn't contend for the one-ingestion-job-per-data-source slot. */
export async function deleteV2Document(env: KbV2Env, kind: KbKind, key: string) {
  const bucket = s3Bucket();
  const uri = `s3://${bucket}/${key}`;
  await s3Client().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  await s3Client().send(new DeleteObjectCommand({ Bucket: bucket, Key: `${key}.metadata.json` }));
  await agentClient().send(
    new DeleteKnowledgeBaseDocumentsCommand({
      knowledgeBaseId: requireKbV2Id(env, kind),
      dataSourceId: requireDataSourceV2Id(env, kind, "S3"),
      documentIdentifiers: [{ dataSourceType: "S3", s3: { uri } }],
    }),
  );
}
