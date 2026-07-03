import "server-only";
import {
  assertFirecrawlConfigured,
  firecrawlScrape,
  firecrawlMap,
  fetchSitemapUrls,
  firecrawlStartCrawl,
  firecrawlPollCrawl,
  type CrawledPage,
} from "./firecrawl";
import { ghListTree, ghFetchRaw, type RepoFile } from "./github";
import { crawlKeyFromUrl } from "@/lib/web-crawl";
import { githubKeyFromPath, filterDocPaths, type RepoRef } from "@/lib/github-src";
import { KbValidationError, FirecrawlCreditError } from "./bedrock-kb";
import {
  uploadV2Document,
  listV2ObjectBasenamesAllEnvs,
  type KbV2Env,
  type SourceType,
} from "./kb-v2";
import { enqueueIngestKeys } from "./kb-jobs";

/* ═══════════════════════════════════════════════════════════════
   kb-fetch-v2 (server-only) — web-link + GitHub ingestion for the v2 KBs
   (KB-INGESTION-REWORK-PLAN §1, Option A). Reuses the tested Firecrawl + GitHub
   clients to FETCH content, writes each page/file to the v2 proprietary S3
   prefix (+ a JSONB-metadata sidecar tagged with the operator's source_type and
   provenance), then enqueues ONE durable ingest job. From there the queue
   serializes + indexes it like any upload — and it shows up in the same Queue
   tab with status + retry.

   Improvement over the legacy in-memory crawl/github jobs: the fetch is a quick
   synchronous step in the route, but the INGESTION is durable (DynamoDB + Step
   Functions), so nothing is lost on a restart once the pages are in S3, and the
   operator tracks/retries it in the unified queue.
   ═══════════════════════════════════════════════════════════════ */

export type CrawlMode = "single" | "sitemap" | "crawl";

const MIN_CONTENT = 50; // chars — skip near-empty scrapes/files

export function crawlMaxPages(): number {
  const n = parseInt(process.env.KB_CRAWL_MAX_PAGES ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : 2000;
}
export function githubMaxFiles(): number {
  const n = parseInt(process.env.KB_GITHUB_MAX_FILES ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : 1000;
}

export interface FetchResult {
  jobId: string | null; // null when nothing new needed ingesting
  ingested: number; // pages/files written to S3 (new/refreshed)
  skipped: number; // already present (cost/compute saved)
  discovered: number; // URLs/files found
  failed: number; // pages/files that could not be fetched (scrape errors)
  failureReason?: string; // why fetches failed (credit exhaustion / last error) — surfaced to the operator
}

/** Live progress for a crawl run (streamed to the UI). */
export interface CrawlProgress {
  phase: "discovering" | "scraping" | "crawling" | "writing" | "ingesting";
  done?: number; // pages handled so far
  total?: number; // pages expected (0/undefined if unknown)
  url?: string; // the page just handled
  failed?: number; // running count of fetch failures so far
}

/* ───────────── Web crawl ───────────── */

/** Preview discovered URLs without writing anything. */
export async function crawlPreviewV2(url: string, mode: CrawlMode, limit: number): Promise<string[]> {
  if (mode === "single") return [url];
  if (mode === "sitemap") return fetchSitemapUrls(url, limit);
  await assertFirecrawlConfigured();
  return firecrawlMap(url, limit);
}

export async function runCrawlV2(opts: {
  env: KbV2Env;
  sourceType: SourceType;
  url: string;
  mode: CrawlMode;
  maxDepth: number;
  force: boolean;
  requestedBy: string;
  onProgress?: (e: CrawlProgress) => void;
}): Promise<FetchResult> {
  const emit = (e: CrawlProgress) => opts.onProgress?.(e);
  await assertFirecrawlConfigured();
  const limit = crawlMaxPages();
  // Dedup against BOTH envs (see listV2ObjectBasenamesAllEnvs) so already-promoted
  // pages aren't re-fetched/re-staged. `force` re-fetches everything (refresh).
  const existing = opts.force ? new Set<string>() : await listV2ObjectBasenamesAllEnvs(opts.sourceType);

  let pages: CrawledPage[] = [];
  let discovered = 0;
  let preSkipped = 0;
  let failed = 0; // pages discovered that we tried (or would have tried) but couldn't fetch
  let failureReason: string | undefined; // surfaced to the operator so failures aren't silent

  if (opts.mode === "single") {
    discovered = 1;
    if (existing.has(crawlKeyFromUrl(opts.url))) return { jobId: null, ingested: 0, skipped: 1, discovered: 1, failed: 0 };
    emit({ phase: "scraping", done: 0, total: 1, url: opts.url });
    pages = await firecrawlScrape(opts.url); // single page: a failure throws and surfaces directly
    emit({ phase: "scraping", done: 1, total: 1 });
  } else if (opts.mode === "sitemap") {
    emit({ phase: "discovering" });
    const all = (await fetchSitemapUrls(opts.url, limit)).slice(0, limit);
    discovered = all.length;
    if (all.length === 0) throw new KbValidationError("Sitemap returned 0 URLs.");
    const toScrape = all.filter((u) => !existing.has(crawlKeyFromUrl(u)));
    preSkipped = all.length - toScrape.length;
    if (toScrape.length === 0) return { jobId: null, ingested: 0, skipped: preSkipped, discovered, failed: 0 };
    // One scrape per URL (firecrawlScrape retries transient 429/5xx internally). A
    // failed page is COUNTED (not silently dropped) and the reason is surfaced. Two
    // early exits stop us hammering a doomed run: (a) credit exhaustion — pointless
    // to continue once the plan is dry; (b) the first several all failing — systemic
    // (bad key / site down). Otherwise we fetch every URL and report what failed.
    let consecutiveFailures = 0;
    let done = 0;
    for (const u of toScrape) {
      try {
        pages.push(...(await firecrawlScrape(u)));
        consecutiveFailures = 0;
      } catch (e) {
        failed += 1;
        const msg = e instanceof Error ? e.message : "scrape error";
        if (!failureReason) failureReason = msg;
        // Credit exhaustion: every remaining URL will fail the same way. Stop here,
        // keep what we already fetched, and report it. (If NOTHING was fetched yet,
        // rethrow so the UI shows the actionable "out of credits" upgrade prompt.)
        if (e instanceof FirecrawlCreditError) {
          if (pages.length === 0) throw e;
          failed += toScrape.length - (done + 1); // the URLs we won't even attempt
          failureReason = "Firecrawl ran out of credits mid-crawl — re-run the same URL after topping up to fetch the rest.";
          break;
        }
        consecutiveFailures += 1;
        if (pages.length === 0 && consecutiveFailures >= 5) {
          throw new Error(
            `Aborted after ${consecutiveFailures} consecutive scrape failures (${msg}). Check the Firecrawl key / target site.`,
          );
        }
      }
      done += 1;
      emit({ phase: "scraping", done, total: toScrape.length, url: u, failed });
    }
    if (failed > 0 && !failureReason) failureReason = "Some pages could not be fetched.";
    if (failureReason && !/credits/i.test(failureReason)) {
      failureReason = `${failed} of ${toScrape.length} page(s) failed to fetch (last error: ${failureReason}). Re-run the same URL to retry them.`;
    }
  } else {
    // Domain crawl: Firecrawl scrapes up to `limit` pages server-side; we poll
    // status (not billed) for up to ~5 min, then ingest whatever came back.
    emit({ phase: "crawling", done: 0, total: 0 });
    const jobId = await firecrawlStartCrawl(opts.url, limit, opts.maxDepth);
    const result = await firecrawlPollCrawl(jobId, 5 * 60 * 1000, (p) =>
      emit({ phase: "crawling", done: p.completed, total: p.total }),
    );
    pages = result.pages;
    discovered = pages.length;
  }

  // Write the new pages to S3 (v2 prefix + provenance metadata).
  emit({ phase: "writing", done: 0, total: pages.length });
  const keys: string[] = [];
  let skipped = preSkipped;
  for (const p of pages) {
    if (!p.markdown || p.markdown.trim().length < MIN_CONTENT) continue;
    const fileName = crawlKeyFromUrl(p.url);
    if (existing.has(fileName)) { skipped += 1; continue; }
    const { key } = await uploadV2Document({
      env: opts.env,
      kind: "proprietary",
      sourceType: opts.sourceType,
      fileName,
      body: p.markdown,
      contentType: "text/markdown",
      envelope: { doc_type: "webpage", source_type: opts.sourceType, origin: "web", source_url: p.url, page_title: p.title },
    });
    keys.push(key);
    existing.add(fileName); // de-dupe within this run
  }

  if (keys.length === 0) {
    // Nothing to ingest. If fetches failed, that's the real story — surface it
    // instead of a generic "no content" error so the operator can act (top up
    // credits / retry) rather than assume the site was empty.
    if (failed > 0) throw new Error(failureReason ?? `All ${failed} page(s) failed to fetch.`);
    if (skipped > 0) return { jobId: null, ingested: 0, skipped, discovered, failed };
    throw new Error("No usable content was returned from the crawl.");
  }
  emit({ phase: "ingesting", done: keys.length, total: keys.length });
  const { jobId } = await enqueueIngestKeys({
    env: opts.env,
    jobKind: "crawl",
    sourceType: opts.sourceType,
    s3Keys: keys,
    label: `${opts.mode}: ${opts.url}`,
    requestedBy: opts.requestedBy,
  });
  return { jobId, ingested: keys.length, skipped, discovered, failed, failureReason };
}

/* ───────────── GitHub repo ───────────── */

export async function githubPreviewV2(
  ref: RepoRef,
  limit: number,
): Promise<{ branch: string; files: RepoFile[]; truncated: boolean }> {
  const { branch, files, truncated } = await ghListTree(ref);
  const docPaths = new Set(filterDocPaths(files.map((f) => f.path), ref.subpath));
  const docs = files.filter((f) => docPaths.has(f.path)).slice(0, limit);
  return { branch, files: docs, truncated };
}

export async function runGithubV2(opts: {
  env: KbV2Env;
  sourceType: SourceType;
  ref: RepoRef;
  paths: string[];
  force: boolean;
  requestedBy: string;
}): Promise<FetchResult> {
  const limit = githubMaxFiles();
  const { branch, files } = await ghListTree(opts.ref);
  const repoDocPaths = new Set(filterDocPaths(files.map((f) => f.path), opts.ref.subpath));
  // Explicit selection wins; else all repo docs. Always re-filter to the doc
  // allow-list so the client can't widen us past it.
  const chosen = (opts.paths.length > 0 ? opts.paths : [...repoDocPaths])
    .filter((p) => repoDocPaths.has(p))
    .slice(0, limit);
  if (chosen.length === 0) throw new KbValidationError("No matching doc files to ingest.");

  const existing = opts.force ? new Set<string>() : await listV2ObjectBasenamesAllEnvs(opts.sourceType);
  const repo = `${opts.ref.owner}/${opts.ref.repo}`;
  const keys: string[] = [];
  let skipped = 0;
  let failed = 0;
  let failureReason: string | undefined;

  for (const path of chosen) {
    const fileName = githubKeyFromPath(opts.ref.owner, opts.ref.repo, path);
    if (existing.has(fileName)) { skipped += 1; continue; }
    let text = "";
    try {
      text = await ghFetchRaw(opts.ref.owner, opts.ref.repo, branch, path);
    } catch (e) {
      failed += 1; // count an unreadable file rather than dropping it silently
      if (!failureReason) failureReason = e instanceof Error ? e.message : "fetch error";
      continue;
    }
    if (!text || text.trim().length < MIN_CONTENT) continue;
    const { key } = await uploadV2Document({
      env: opts.env,
      kind: "proprietary",
      sourceType: opts.sourceType,
      fileName,
      body: text,
      contentType: "text/markdown",
      envelope: {
        doc_type: "document",
        source_type: opts.sourceType,
        origin: "github",
        source_repo: repo,
        source_path: path,
        source_url: `https://github.com/${repo}/blob/${branch}/${path}`,
      },
    });
    keys.push(key);
    existing.add(fileName);
  }

  if (keys.length === 0) {
    if (failed > 0) throw new Error(`${failed} file(s) could not be fetched${failureReason ? ` (last error: ${failureReason})` : ""}.`);
    if (skipped > 0) return { jobId: null, ingested: 0, skipped, discovered: chosen.length, failed };
    throw new Error("Files were selected but none had enough content to ingest.");
  }
  const { jobId } = await enqueueIngestKeys({
    env: opts.env,
    jobKind: "github",
    sourceType: opts.sourceType,
    s3Keys: keys,
    label: `${repo}@${branch}`,
    requestedBy: opts.requestedBy,
  });
  return { jobId, ingested: keys.length, skipped, discovered: chosen.length, failed, failureReason };
}
