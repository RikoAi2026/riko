"use client";

/* ═══════════════════════════════════════════════════════════════
   kb-ops — typed client wrappers for the managed Bedrock KB routes
   (src/app/api/admin/kb/**). Mirrors the rag-admin pattern: every call
   degrades to { ok:false, error } rather than throwing, so panels can
   show an honest state when the KB env isn't wired (503) or a guard
   rejects (403). Sends the Cognito id token so the server-side
   platform-admin gate recognizes the operator.
   ═══════════════════════════════════════════════════════════════ */

import { getValidIdToken } from "./auth-context";

export type KbEnv = "dev" | "prod";
export type KbScope = "static" | "advisory" | "customer";
export type KbSearchType = "SEMANTIC" | "HYBRID";
export type DsType = "S3" | "CUSTOM";

export interface Envelope {
  doc_type: string;
  effective_date?: string;
  company_id?: string;
}

export interface KbHit {
  content?: { text?: string };
  location?: { s3Location?: { uri?: string } };
  score?: number;
  metadata?: Record<string, unknown>;
}

export interface IngestionJobSummary {
  ingestionJobId?: string;
  status?: string;
  updatedAt?: string;
  startedAt?: string;
  statistics?: Record<string, number>;
}

export interface KbDocumentDetail {
  identifier?: { s3?: { uri?: string }; dataSourceType?: string };
  status?: string;
  updatedAt?: string;
}

export interface DataSourceSummary {
  dataSourceId?: string;
  name?: string;
  status?: string;
}

export interface ImpactSide {
  env: KbEnv;
  ok: boolean;
  answer?: string;
  error?: string;
  hits?: KbHit[];
  citations?: unknown[];
}

export interface Result<T> {
  ok: boolean;
  data: T | null;
  error: string | null;
  status: number;
}

async function tokenHeader(): Promise<Record<string, string>> {
  try {
    const t = await getValidIdToken();
    return t ? { "x-riko-token": t } : {};
  } catch {
    return {};
  }
}

async function req<T>(url: string, init: RequestInit): Promise<Result<T>> {
  try {
    const res = await fetch(url, { ...init, cache: "no-store" });
    const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      // 413 comes from the nginx reverse proxy (client_max_body_size), not our
      // API — the body is an HTML page, so j.error is empty. Surface a clear,
      // actionable message instead of a bare "HTTP 413".
      if (res.status === 413) {
        return { ok: false, data: null, error: "File size too big.", status: 413 };
      }
      // Use `||` (not `??`): an empty-string error must still fall back to the
      // HTTP status, or callers toast "" and the failure shows nothing.
      const msg = typeof j.error === "string" ? j.error.trim() : "";
      return { ok: false, data: null, error: msg || `Request failed (HTTP ${res.status})`, status: res.status };
    }
    return { ok: true, data: j as T, error: null, status: res.status };
  } catch (e) {
    return { ok: false, data: null, error: e instanceof Error ? e.message : "Request failed", status: 0 };
  }
}

async function getJson<T>(url: string): Promise<Result<T>> {
  return req<T>(url, { method: "GET", headers: await tokenHeader() });
}

async function sendJson<T>(url: string, method: string, body: unknown): Promise<Result<T>> {
  return req<T>(url, {
    method,
    headers: { "content-type": "application/json", ...(await tokenHeader()) },
    body: JSON.stringify(body),
  });
}

async function sendForm<T>(url: string, form: FormData): Promise<Result<T>> {
  // No content-type header — the browser sets the multipart boundary.
  return req<T>(url, { method: "POST", headers: await tokenHeader(), body: form });
}

const BASE = "/api/admin/kb";

// ── Sources ────────────────────────────────────────────────────
export function listSources(env: KbEnv, scope: KbScope) {
  return getJson<{ sources: DataSourceSummary[] }>(`${BASE}/sources?env=${env}&scope=${scope}`);
}

export function addFileSource(env: KbEnv, scope: KbScope, file: File, meta: Envelope) {
  const f = new FormData();
  f.set("env", env);
  f.set("scope", scope);
  f.set("file", file);
  f.set("doc_type", meta.doc_type);
  if (meta.effective_date) f.set("effective_date", meta.effective_date);
  if (meta.company_id) f.set("company_id", meta.company_id);
  return sendForm<{ uploaded: { key: string; uri: string }; job: IngestionJobSummary }>(`${BASE}/sources`, f);
}

// ── Ingestion jobs ─────────────────────────────────────────────
export function listJobs(env: KbEnv, scope: KbScope, type: DsType = "S3") {
  return getJson<{ jobs: IngestionJobSummary[] }>(`${BASE}/jobs?env=${env}&scope=${scope}&type=${type}`);
}
export function getJob(env: KbEnv, scope: KbScope, type: DsType, jobId: string) {
  return getJson<{ job: IngestionJobSummary }>(`${BASE}/jobs?env=${env}&scope=${scope}&type=${type}&jobId=${jobId}`);
}

// ── Documents ──────────────────────────────────────────────────
export function listDocuments(env: KbEnv, scope: KbScope, type: DsType = "S3") {
  return getJson<{ documents: KbDocumentDetail[] }>(`${BASE}/documents?env=${env}&scope=${scope}&type=${type}`);
}

export function addDocument(env: KbEnv, scope: KbScope, file: File, meta: Envelope) {
  const f = new FormData();
  f.set("env", env);
  f.set("scope", scope);
  f.set("file", file);
  f.set("doc_type", meta.doc_type);
  if (meta.effective_date) f.set("effective_date", meta.effective_date);
  if (meta.company_id) f.set("company_id", meta.company_id);
  // job is null when ingestion was deferred (another job already running);
  // note explains that case so the UI can show it.
  return sendForm<{ uploaded: { key: string; uri: string }; job: IngestionJobSummary | null; note?: string }>(`${BASE}/documents`, f);
}

export function updateDocumentMeta(env: KbEnv, scope: KbScope, key: string, meta: Envelope) {
  return sendJson<{ key: string; job: IngestionJobSummary }>(`${BASE}/documents`, "PATCH", { env, scope, key, ...meta });
}

export function deleteDocument(env: KbEnv, scope: KbScope, key: string) {
  return sendJson<{ key: string; deleted: boolean }>(`${BASE}/documents`, "DELETE", { env, scope, key });
}

// ── Retrieve / impact-test / promote ───────────────────────────
export function retrieve(opts: {
  env: KbEnv;
  scope: KbScope;
  query: string;
  searchType?: KbSearchType;
  companyId?: string;
  numberOfResults?: number;
}) {
  return sendJson<{ hits: KbHit[]; searchType: KbSearchType }>(`${BASE}/retrieve`, "POST", opts);
}

export function impactTest(scope: KbScope, query: string, companyId?: string) {
  return sendJson<{ baseline: ImpactSide; candidate: ImpactSide }>(`${BASE}/impact-test`, "POST", {
    scope,
    query,
    companyId,
  });
}

export interface PromoteFailure {
  key: string;
  error: string;
}

export function promote(scope: KbScope, keys: string[], confirm: string) {
  // Returns per-key results: `promoted` (prod keys written) + `failed`
  // (dev keys that errored, with reasons). A partial failure is still a 200 —
  // the UI shows ✓/✗ per doc and offers Retry on the failures.
  return sendJson<{ target: string; promoted: string[]; failed: PromoteFailure[]; audited: boolean }>(
    `${BASE}/promote`,
    "POST",
    { scope, keys, confirm },
  );
}

// ── Web-link crawl (Firecrawl → S3 → Bedrock) ──────────────────
export type CrawlMode = "single" | "sitemap" | "crawl";

export interface CrawlJob {
  id: string;
  env: KbEnv;
  scope: KbScope;
  url: string;
  mode: CrawlMode;
  status: "running" | "ingesting" | "done" | "failed";
  discovered: number;
  scraped: number;
  ingested: number;
  skipped: number;
  ceiling: number;
  error: string | null;
  errorCode?: "firecrawl_credits" | null;
  startedAt: number;
  finishedAt: number | null;
}

/** Preview the URLs a crawl would ingest (no writes). `capped` = the safety
 *  ceiling was hit (more pages exist than will be ingested). */
export function crawlPreview(env: KbEnv, scope: KbScope, url: string, mode: CrawlMode) {
  return sendJson<{ preview: true; mode: CrawlMode; count: number; links: string[]; ceiling: number; capped: boolean }>(
    `${BASE}/crawl`,
    "POST",
    { env, scope, url, mode, preview: true },
  );
}

/** Start a background crawl → ingest into the env/scope KB. Poll with getCrawlJob.
 *  Page count is bounded server-side by the safety ceiling; only maxDepth (domain
 *  crawl link-following depth) is a caller knob. */
export function startCrawl(
  env: KbEnv,
  scope: KbScope,
  url: string,
  mode: CrawlMode,
  opts?: { maxDepth?: number; force?: boolean },
) {
  return sendJson<{ job: CrawlJob }>(`${BASE}/crawl`, "POST", { env, scope, url, mode, ...opts });
}

export function getCrawlJob(jobId: string) {
  return getJson<{ job: CrawlJob }>(`${BASE}/crawl?jobId=${encodeURIComponent(jobId)}`);
}

// ── GitHub repo ingest (public repos → S3 → Bedrock) ───────────
export interface RepoFile {
  path: string;
  size: number;
}

export interface GithubJob {
  id: string;
  env: KbEnv;
  scope: KbScope;
  repo: string;
  branch: string;
  status: "running" | "ingesting" | "done" | "failed";
  selected: number;
  fetched: number;
  ingested: number;
  skipped: number;
  ceiling: number;
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
}

/** List the ingestible doc files a PUBLIC repo offers (no writes). `repo` is
 *  owner/repo or a github.com URL; `truncated` = repo too large for one tree. */
export function githubPreview(
  env: KbEnv,
  scope: KbScope,
  repo: string,
  opts?: { branch?: string; subpath?: string },
) {
  return sendJson<{
    preview: true;
    repo: string;
    branch: string;
    count: number;
    files: RepoFile[];
    ceiling: number;
    capped: boolean;
    truncated: boolean;
  }>(`${BASE}/github`, "POST", { env, scope, repo, ...opts, preview: true });
}

/** Start a background ingest of the selected repo files. Poll with getGithubJob.
 *  Empty `paths` = ingest all doc files (bounded by the server ceiling). */
export function startGithubIngest(
  env: KbEnv,
  scope: KbScope,
  repo: string,
  opts: { branch?: string; subpath?: string; paths: string[]; force?: boolean },
) {
  return sendJson<{ job: GithubJob }>(`${BASE}/github`, "POST", { env, scope, repo, ...opts });
}

export function getGithubJob(jobId: string) {
  return getJson<{ job: GithubJob }>(`${BASE}/github?jobId=${encodeURIComponent(jobId)}`);
}

/** Pull the S3 key out of a hit/document s3 URI (s3://bucket/dev/static/x → dev/static/x). */
export function keyFromUri(uri: string | undefined): string | null {
  if (!uri) return null;
  const m = uri.match(/^s3:\/\/[^/]+\/(.+)$/);
  return m ? m[1] : null;
}
