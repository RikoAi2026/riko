"use client";

/* ═══════════════════════════════════════════════════════════════
   kb2-ops — typed client wrappers for the v2 KB + durable-queue routes
   (src/app/api/admin/kb2/**). Mirrors kb-ops.ts: every call degrades to
   { ok:false, error } rather than throwing, and sends the Cognito id token
   so the server-side platform-admin gate recognizes the operator.

   This is the client surface the reworked admin console (P2) consumes.
   ═══════════════════════════════════════════════════════════════ */

import { getValidIdToken } from "./auth-context";

export type KbV2Env = "dev" | "prod";
export type KbKind = "proprietary" | "customer";
export type SourceType = "static" | "advisory";
export type SearchType = "SEMANTIC" | "HYBRID";
export type JobKind = "upload" | "metadata" | "promote" | "crawl" | "github";
export type JobStatus =
  | "queued"
  | "fetching"
  | "ingesting"
  | "succeeded"
  | "failed"
  | "partial"
  | "canceled";

export interface KbHit {
  content?: { text?: string };
  location?: { s3Location?: { uri?: string } };
  score?: number;
  metadata?: Record<string, unknown>;
}

export interface KbV2DocumentDetail {
  identifier?: { s3?: { uri?: string }; dataSourceType?: string };
  status?: string;
  updatedAt?: string;
}

export interface KbJob {
  jobId: string;
  env: KbV2Env;
  kb: KbKind;
  sourceType: SourceType | null;
  kind: JobKind;
  status: JobStatus;
  payload: Record<string, unknown>;
  stats: Record<string, number>;
  error: string;
  ingestionJobId: string | null;
  attempts: number;
  requestedBy: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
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
      if (res.status === 413) return { ok: false, data: null, error: "File size too big.", status: 413 };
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
  return req<T>(url, { method: "POST", headers: await tokenHeader(), body: form });
}

const BASE = "/api/admin/kb2";

// ── Documents ──────────────────────────────────────────────────
/** Full document list (drains every page server-side). Used for counts and the
 *  bulk "move all to prod" enumeration — NOT for the admin table, which pages. */
export function listDocumentsV2(env: KbV2Env, kind: KbKind) {
  return getJson<{ documents: KbV2DocumentDetail[] }>(`${BASE}/documents?env=${env}&kind=${kind}`);
}

export interface KbHealthV2 {
  status: string;
  embeddingModel: string | null;
  vectorStore: string | null;
  retrieval: { ok: boolean; latencyMs: number; error?: string };
}

/** KB health for the Overview: control-plane status + a live retrieval heartbeat.
 *  Cheap (two calls, no doc drain) — replaces the throttling count cards. */
export function kbHealthV2(env: KbV2Env) {
  return getJson<KbHealthV2>(`${BASE}/health?env=${env}`);
}

/** One page of documents (lazy admin browsing). `cursor` is the previous page's
 *  nextCursor; an absent nextCursor in the response means the last page. */
export function listDocumentsPageV2(
  env: KbV2Env,
  kind: KbKind,
  opts: { cursor?: string; limit?: number } = {},
) {
  const p = new URLSearchParams({ env, kind, limit: String(opts.limit ?? 50) });
  if (opts.cursor) p.set("cursor", opts.cursor);
  return getJson<{ documents: KbV2DocumentDetail[]; nextCursor?: string }>(`${BASE}/documents?${p.toString()}`);
}

export function addDocumentV2(
  env: KbV2Env,
  kind: KbKind,
  file: File,
  meta: { sourceType?: SourceType; doc_type?: string; effective_date?: string },
) {
  const f = new FormData();
  f.set("env", env);
  f.set("kind", kind);
  f.set("file", file);
  if (meta.sourceType) f.set("source_type", meta.sourceType);
  f.set("doc_type", meta.doc_type ?? "document");
  if (meta.effective_date) f.set("effective_date", meta.effective_date);
  return sendForm<{ queued: true; jobId: string; key: string }>(`${BASE}/documents`, f);
}

export function deleteDocumentV2(env: KbV2Env, kind: KbKind, key: string) {
  return sendJson<{ deleted: boolean }>(`${BASE}/documents`, "DELETE", { env, kind, key });
}

// ── Jobs (durable queue) ───────────────────────────────────────
export function listJobsV2(env: KbV2Env, kind: KbKind, limit = 50) {
  return getJson<{ jobs: KbJob[] }>(`${BASE}/jobs?env=${env}&kind=${kind}&limit=${limit}`);
}
export function retryJobV2(jobId: string) {
  return sendJson<{ retried: true; jobId: string }>(`${BASE}/jobs`, "POST", { action: "retry", jobId });
}
export function cancelJobV2(jobId: string) {
  return sendJson<{ canceled: true; jobId: string }>(`${BASE}/jobs`, "POST", { action: "cancel", jobId });
}

// ── Retrieve (query playground) ────────────────────────────────
export function retrieveV2(opts: {
  env: KbV2Env;
  kind: KbKind;
  query: string;
  sourceType?: SourceType;
  companyId?: string;
  searchType?: SearchType;
  numberOfResults?: number;
}) {
  return sendJson<{ hits: KbHit[]; searchType: SearchType }>(`${BASE}/retrieve`, "POST", opts);
}

// ── Promote (dev → prod) ───────────────────────────────────────
export function promoteV2(sourceType: SourceType, keys: string[], confirm: string) {
  return sendJson<{ queued: true; jobId: string; copies: number }>(`${BASE}/promote`, "POST", {
    sourceType,
    keys,
    confirm,
  });
}

// ── Web crawl (Firecrawl → S3 → durable ingest) ────────────────
export type CrawlMode = "single" | "sitemap" | "crawl";

export function crawlPreview(env: KbV2Env, sourceType: SourceType, url: string, mode: CrawlMode) {
  return sendJson<{ count: number; links: string[]; ceiling: number; capped: boolean }>(
    `${BASE}/crawl`, "POST", { env, sourceType, url, mode, preview: true },
  );
}
export interface CrawlProgress {
  phase: "discovering" | "scraping" | "crawling" | "writing" | "ingesting";
  done?: number;
  total?: number;
  url?: string;
  failed?: number;
}
export interface CrawlDone { queued: boolean; jobId: string | null; ingested: number; skipped: number; discovered: number; failed: number; failureReason?: string }

/** Streams NDJSON progress from the crawl route. onProgress fires per event;
 *  resolves with the final result (or { ok:false } on error), like the others. */
export async function startCrawl(
  env: KbV2Env, sourceType: SourceType, url: string, mode: CrawlMode,
  opts?: { maxDepth?: number; force?: boolean },
  onProgress?: (p: CrawlProgress) => void,
): Promise<Result<CrawlDone>> {
  try {
    const res = await fetch(`${BASE}/crawl`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(await tokenHeader()) },
      cache: "no-store",
      body: JSON.stringify({ env, sourceType, url, mode, ...opts }),
    });
    if (!res.ok || !res.body) {
      const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      const msg = typeof j.error === "string" ? j.error : `Request failed (HTTP ${res.status})`;
      return { ok: false, data: null, error: msg, status: res.status };
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let final: CrawlDone | null = null;
    let errMsg: string | null = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let obj: Record<string, unknown>;
        try { obj = JSON.parse(line); } catch { continue; }
        if (obj.event === "progress") onProgress?.(obj as unknown as CrawlProgress);
        else if (obj.event === "done") final = obj as unknown as CrawlDone;
        else if (obj.event === "error") errMsg = typeof obj.error === "string" ? obj.error : "Crawl failed";
      }
    }
    if (errMsg) return { ok: false, data: null, error: errMsg, status: 200 };
    if (!final) return { ok: false, data: null, error: "Crawl ended without a result", status: 200 };
    return { ok: true, data: final, error: null, status: 200 };
  } catch (e) {
    return { ok: false, data: null, error: e instanceof Error ? e.message : "Crawl failed", status: 0 };
  }
}

// ── GitHub repo (public repos → S3 → durable ingest) ───────────
export interface RepoFile { path: string; size: number }

export function githubPreview(
  env: KbV2Env, sourceType: SourceType, repo: string, opts?: { branch?: string; subpath?: string },
) {
  return sendJson<{ repo: string; branch: string; count: number; files: RepoFile[]; ceiling: number; capped: boolean; truncated: boolean }>(
    `${BASE}/github`, "POST", { env, sourceType, repo, ...opts, preview: true },
  );
}
export function startGithub(
  env: KbV2Env, sourceType: SourceType, repo: string,
  opts: { branch?: string; subpath?: string; paths: string[]; force?: boolean },
) {
  return sendJson<{ queued: boolean; jobId: string | null; ingested: number; skipped: number; discovered: number; failed: number; failureReason?: string }>(
    `${BASE}/github`, "POST", { env, sourceType, repo, ...opts },
  );
}

// ── Chat read config (admin-only verification) ─────────────────
export function getChatConfig() {
  return getJson<{ chatReadMode: "dev" | "prod" | "both"; chatReadEnvs: KbV2Env[] }>(`${BASE}/chat-config`);
}

/** Pull the S3 key out of an s3:// URI (s3://bucket/dev/proprietary/x → dev/proprietary/x). */
export function keyFromUriV2(uri: string | undefined): string | null {
  if (!uri) return null;
  const m = uri.match(/^s3:\/\/[^/]+\/(.+)$/);
  return m ? m[1] : null;
}
