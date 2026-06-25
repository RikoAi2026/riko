import "server-only";
import {
  uploadDocument,
  startIngestionWhenIdle,
  normalizeEnvelope,
  listObjectBasenames,
  KbValidationError,
  type KbEnv,
  type KbScope,
} from "./bedrock-kb";
import { ghListTree, ghFetchRaw, type RepoFile } from "./github";
import { githubKeyFromPath, filterDocPaths, type RepoRef } from "@/lib/github-src";

/* ═══════════════════════════════════════════════════════════════
   kb-github (server-only) — orchestrates PUBLIC GitHub repo ingestion into
   the managed Bedrock KB. Lists the repo tree (Git Trees API, one call),
   filters to docs, fetches each selected file's text from the raw CDN, writes
   it to the env/scope S3 prefix (+ metadata sidecar), then triggers ONE S3
   ingestion sync. From there each file is an ordinary KB document: it lists,
   merges (dev/prod), and promotes exactly like an uploaded file.

   Mirrors kb-crawl.ts: background job on the persistent server (route returns
   202, client polls GET ?jobId=), in-process job store, concurrency cap, and
   skip-already-ingested on re-run. Unlike the web crawl, ingestion is driven by
   an explicit file SELECTION the operator made in the preview step.
   ═══════════════════════════════════════════════════════════════ */

export interface GithubJob {
  id: string;
  env: KbEnv;
  scope: KbScope;
  repo: string; // "owner/repo" for display
  branch: string;
  status: "running" | "ingesting" | "done" | "failed";
  selected: number; // files the operator chose to ingest
  fetched: number; // files pulled from the raw CDN with usable content
  ingested: number; // files written to S3 (new/refreshed)
  skipped: number; // files skipped because already ingested (compute saved)
  ceiling: number; // safety cap applied to this job
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
}

const jobs = new Map<string, GithubJob>();
const MAX_JOBS = 50;
const MAX_CONCURRENT = 3;

/** Safety ceiling on files per ingest — a backstop, not a product limit. Raise
 *  KB_GITHUB_MAX_FILES to ingest more. When hit, the preview/result say so. */
export function githubMaxFiles(): number {
  const n = parseInt(process.env.KB_GITHUB_MAX_FILES ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : 1000;
}

export function getGithubJob(id: string): GithubJob | null {
  return jobs.get(id) ?? null;
}

/** Preview the doc files a repo offers (no writes). Returns the resolved branch,
 *  the filtered doc files (capped at `limit`), and whether GitHub truncated the
 *  tree (huge repo) so the UI can warn. */
export async function githubPreview(
  ref: RepoRef,
  limit: number,
): Promise<{ branch: string; files: RepoFile[]; truncated: boolean }> {
  const { branch, files, truncated } = await ghListTree(ref);
  const docPaths = new Set(filterDocPaths(files.map((f) => f.path), ref.subpath));
  const docs = files.filter((f) => docPaths.has(f.path)).slice(0, limit);
  return { branch, files: docs, truncated };
}

function newId(): string {
  return `gh_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function activeJobs(): GithubJob[] {
  return [...jobs.values()].filter((j) => j.status === "running" || j.status === "ingesting");
}

/** Kick off a repo ingest as a background job. Cost/safety guards mirror the web
 *  crawl: identical in-flight jobs are coalesced, concurrency is capped, and the
 *  file count is bounded by `limit`. */
export function startGithubJob(opts: {
  env: KbEnv;
  scope: KbScope;
  ref: RepoRef;
  paths: string[];
  limit: number;
  force: boolean;
}): GithubJob {
  const repo = `${opts.ref.owner}/${opts.ref.repo}`;
  // Idempotent: an identical ingest already running → return it, don't re-spend.
  const dupe = activeJobs().find(
    (j) => j.env === opts.env && j.scope === opts.scope && j.repo === repo,
  );
  if (dupe) return dupe;

  if (activeJobs().length >= MAX_CONCURRENT) {
    throw new KbValidationError(
      `Too many GitHub ingests in progress (max ${MAX_CONCURRENT}). Wait for one to finish, then start another.`,
    );
  }

  // Evict the oldest FINISHED record at the retention cap (never a running job).
  if (jobs.size >= MAX_JOBS) {
    const finished = [...jobs.values()]
      .filter((j) => j.finishedAt != null)
      .sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0))[0];
    if (finished) jobs.delete(finished.id);
  }

  const job: GithubJob = {
    id: newId(),
    env: opts.env,
    scope: opts.scope,
    repo,
    branch: opts.ref.branch ?? "",
    status: "running",
    selected: 0,
    fetched: 0,
    ingested: 0,
    skipped: 0,
    ceiling: opts.limit,
    error: null,
    startedAt: Date.now(),
    finishedAt: null,
  };
  jobs.set(job.id, job);
  void runIngest(job, opts.ref, opts.paths, opts.limit, opts.force);
  return job;
}

async function runIngest(
  job: GithubJob,
  ref: RepoRef,
  selectedPaths: string[],
  limit: number,
  force: boolean,
): Promise<void> {
  try {
    // Resolve the file list: an explicit selection wins; otherwise ingest all
    // docs in the repo (still doc-filtered + capped). Always re-filter the
    // selection to docs — the client can't widen us past the doc allow-list.
    const { branch, files } = await ghListTree(ref);
    job.branch = branch;
    const repoDocPaths = new Set(filterDocPaths(files.map((f) => f.path), ref.subpath));
    const chosen = (selectedPaths.length > 0 ? selectedPaths : [...repoDocPaths])
      .filter((p) => repoDocPaths.has(p))
      .slice(0, limit);
    job.selected = chosen.length;
    if (chosen.length === 0) throw new Error("No matching doc files to ingest.");

    // What's already ingested (deterministic per-file keys). On a re-run we skip
    // these to save the re-fetch + re-embedding; `force` re-ingests everything.
    const existing = force ? new Set<string>() : await listObjectBasenames(job.env, job.scope);

    let written = 0;
    for (const path of chosen) {
      const fileName = githubKeyFromPath(ref.owner, ref.repo, path);
      if (existing.has(fileName)) {
        job.skipped += 1;
        continue;
      }
      let text = "";
      try {
        text = await ghFetchRaw(ref.owner, ref.repo, branch, path);
      } catch {
        continue; // skip an individual unreadable file rather than failing the job
      }
      if (!text || text.trim().length < 50) continue;
      job.fetched += 1;
      if (job.status === "running") job.status = "ingesting";
      const envelope = normalizeEnvelope(
        {
          doc_type: "document",
          source_type: "github",
          source_repo: job.repo,
          source_path: path,
          source_url: `https://github.com/${job.repo}/blob/${branch}/${path}`,
        },
        job.scope,
      );
      await uploadDocument({
        env: job.env,
        scope: job.scope,
        fileName,
        body: text,
        contentType: "text/markdown",
        envelope,
      });
      written += 1;
      job.ingested = written;
    }

    // Only sync if something new landed; if everything was skipped that's a
    // successful no-op, not a failure. Wait-then-start a fresh job if a prior
    // sync is still live (one job per data source) so nothing is left un-indexed.
    if (written > 0) await startIngestionWhenIdle(job.env, job.scope, "S3");
    else if (job.skipped === 0) {
      job.status = "failed";
      job.error = "Files were selected but none had enough content to ingest.";
      job.finishedAt = Date.now();
      return;
    }
    job.status = "done";
    job.finishedAt = Date.now();
  } catch (e) {
    job.status = "failed";
    job.error = e instanceof Error ? e.message : "GitHub ingest failed.";
    job.finishedAt = Date.now();
  }
}
