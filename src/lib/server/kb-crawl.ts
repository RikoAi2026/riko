import "server-only";
import {
  uploadDocument,
  startIngestionWhenIdle,
  normalizeEnvelope,
  listObjectBasenames,
  KbValidationError,
  FirecrawlCreditError,
  type KbEnv,
  type KbScope,
} from "./bedrock-kb";
import {
  assertFirecrawlConfigured,
  firecrawlScrape,
  firecrawlMap,
  fetchSitemapUrls,
  firecrawlStartCrawl,
  firecrawlPollCrawl,
  type CrawledPage,
} from "./firecrawl";
import { crawlKeyFromUrl } from "@/lib/web-crawl";

/* ═══════════════════════════════════════════════════════════════
   kb-crawl (server-only) — orchestrates web-link ingestion into the
   MANAGED Bedrock KB. Fetches pages via Firecrawl, writes each page's
   markdown to the env/scope S3 prefix (+ metadata sidecar), then triggers
   ONE S3 ingestion sync. From there the page is an ordinary KB document:
   it lists, merges (dev/prod), and promotes exactly like an uploaded file.

   Async model: the app is a persistent Node server on EC2 (not Lambda, not
   behind API Gateway's 29s cap), so big crawls run as a BACKGROUND job here
   while the route returns 202 immediately. Job state is tracked in an
   in-process Map and polled via GET /api/admin/kb/crawl?jobId=. Caveat
   (documented): a server restart loses in-flight jobs — re-run the crawl
   (keys are deterministic, so re-crawls replace, never duplicate). If crawl
   volume/durability ever demands it, this same module lifts into an
   SQS-triggered worker with the S3→Bedrock boundary unchanged.
   ═══════════════════════════════════════════════════════════════ */

export type CrawlMode = "single" | "sitemap" | "crawl";

export interface CrawlJob {
  id: string;
  env: KbEnv;
  scope: KbScope;
  url: string;
  mode: CrawlMode;
  status: "running" | "ingesting" | "done" | "failed";
  discovered: number; // URLs found (sitemap/crawl)
  scraped: number; // pages fetched with usable content
  ingested: number; // pages written to S3 (new/refreshed)
  skipped: number; // pages skipped because already crawled (cost/compute saved)
  ceiling: number; // the safety cap applied to this job (for honest "capped" UI)
  error: string | null;
  errorCode: "firecrawl_credits" | null; // typed failure cause for tailored UI (e.g. upgrade prompt)
  startedAt: number;
  finishedAt: number | null;
}

const jobs = new Map<string, CrawlJob>();
const MAX_JOBS = 50; // cap retained job records (newest win)
const MAX_CONCURRENT = 3; // bound parallel crawls so they can't multiply Firecrawl cost

/** Safety ceiling on pages per crawl — a runaway-cost backstop, NOT a product
 *  limit (Firecrawl bills per page; a huge or looping site could rack up cost
 *  and time with no brake). The whole site is crawled by default up to this;
 *  raise KB_CRAWL_MAX_PAGES to ingest more. When a crawl hits it, the preview
 *  and result say so — never a silent truncation. */
export function crawlMaxPages(): number {
  const n = parseInt(process.env.KB_CRAWL_MAX_PAGES ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : 2000;
}

export function getCrawlJob(id: string): CrawlJob | null {
  return jobs.get(id) ?? null;
}

/** Preview discovered URLs without ingesting (sitemap.xml parse or Firecrawl map). */
export async function crawlPreview(url: string, mode: CrawlMode, limit: number): Promise<string[]> {
  if (mode === "single") return [url];
  if (mode === "sitemap") return fetchSitemapUrls(url, limit);
  await assertFirecrawlConfigured(); // loads app-secrets so firecrawlMap has the key
  return firecrawlMap(url, limit); // "crawl" → map preview of the domain
}

function newId(): string {
  return `crawl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function activeJobs(): CrawlJob[] {
  return [...jobs.values()].filter((j) => j.status === "running" || j.status === "ingesting");
}

/** Kick off a crawl as a background job; returns the initial job record.
 *  Cost guards: identical in-flight crawls are coalesced (no double-spend), and
 *  the number of concurrent crawls is capped (parallel jobs can't multiply the
 *  Firecrawl bill). Per-job page count is bounded by `limit` (the ceiling). */
export function startCrawlJob(opts: {
  env: KbEnv;
  scope: KbScope;
  url: string;
  mode: CrawlMode;
  limit: number;
  maxDepth: number;
  force: boolean;
}): CrawlJob {
  // Idempotent: an identical crawl already running → return it, don't re-spend.
  const dupe = activeJobs().find(
    (j) => j.env === opts.env && j.scope === opts.scope && j.url === opts.url && j.mode === opts.mode,
  );
  if (dupe) return dupe;

  // Bound concurrency so N parallel crawls can't each burn `limit` pages at once.
  if (activeJobs().length >= MAX_CONCURRENT) {
    throw new KbValidationError(
      `Too many crawls in progress (max ${MAX_CONCURRENT}). Wait for one to finish, then start another.`,
    );
  }

  // Evict the oldest FINISHED record if we're at the retention cap (never a
  // running job — that would orphan its poller).
  if (jobs.size >= MAX_JOBS) {
    const finished = [...jobs.values()]
      .filter((j) => j.finishedAt != null)
      .sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0))[0];
    if (finished) jobs.delete(finished.id);
  }

  const job: CrawlJob = {
    id: newId(),
    env: opts.env,
    scope: opts.scope,
    url: opts.url,
    mode: opts.mode,
    status: "running",
    discovered: 0,
    scraped: 0,
    ingested: 0,
    skipped: 0,
    ceiling: opts.limit,
    error: null,
    errorCode: null,
    startedAt: Date.now(),
    finishedAt: null,
  };
  jobs.set(job.id, job);
  // Fire-and-forget: continues on the persistent server after the 202 response.
  void runCrawl(job, opts.limit, opts.maxDepth, opts.force);
  return job;
}

async function ingestPages(
  job: CrawlJob,
  pages: CrawledPage[],
  existing: Set<string>,
): Promise<number> {
  let n = 0;
  for (const p of pages) {
    if (!p.markdown || p.markdown.trim().length < 50) continue;
    const fileName = crawlKeyFromUrl(p.url);
    // Already crawled (deterministic key present) → skip the re-upload + the
    // Bedrock re-embedding. Relevant for domain crawl, where Firecrawl scrapes
    // everything regardless; sitemap mode already pre-filters before scraping.
    if (existing.has(fileName)) {
      job.skipped += 1;
      continue;
    }
    const envelope = normalizeEnvelope(
      { doc_type: "webpage", source_type: "url", source_url: p.url, page_title: p.title },
      job.scope,
    );
    await uploadDocument({
      env: job.env,
      scope: job.scope,
      fileName,
      body: p.markdown,
      contentType: "text/markdown",
      envelope,
    });
    n += 1;
    job.ingested = n;
  }
  return n;
}

async function runCrawl(job: CrawlJob, limit: number, maxDepth: number, force: boolean): Promise<void> {
  try {
    // Fail fast if Firecrawl isn't configured — before any billed call or loop.
    await assertFirecrawlConfigured();
    // What's already crawled (deterministic per-URL keys). On a re-run we skip
    // these to save Firecrawl cost (sitemap/single) + re-embedding (all modes).
    // `force` (re-crawl/refresh) starts from an empty set so everything re-runs.
    const existing = force ? new Set<string>() : await listObjectBasenames(job.env, job.scope);
    let pages: CrawledPage[] = [];

    if (job.mode === "single") {
      if (existing.has(crawlKeyFromUrl(job.url))) {
        // Already crawled — no scrape, no cost. Nothing new to ingest.
        job.discovered = 1;
        job.skipped = 1;
        job.status = "done";
        job.finishedAt = Date.now();
        return;
      }
      pages = await firecrawlScrape(job.url);
      job.scraped = pages.length;
    } else if (job.mode === "sitemap") {
      // Bounded by the ceiling (slice is defensive — fetchSitemapUrls already caps).
      const all = (await fetchSitemapUrls(job.url, limit)).slice(0, limit);
      job.discovered = all.length;
      if (all.length === 0) throw new Error("Sitemap returned 0 URLs.");
      // Skip already-crawled URLs BEFORE scraping → no Firecrawl cost for them.
      const toScrape = all.filter((u) => !existing.has(crawlKeyFromUrl(u)));
      job.skipped = all.length - toScrape.length;
      if (toScrape.length === 0) {
        // Whole sitemap already ingested — zero Firecrawl spend on this re-run.
        job.status = "done";
        job.finishedAt = Date.now();
        return;
      }
      // One scrape per URL, NO retry (a retry loop would multiply Firecrawl
      // cost). A failed page is skipped — but if the first several all fail it's
      // a systemic problem (bad/blocked key, site down), so abort instead of
      // hammering the whole sitemap with doomed calls.
      let consecutiveFailures = 0;
      for (const u of toScrape) {
        try {
          pages.push(...(await firecrawlScrape(u)));
          job.scraped = pages.length;
          consecutiveFailures = 0;
        } catch (e) {
          consecutiveFailures += 1;
          if (pages.length === 0 && consecutiveFailures >= 5) {
            throw new Error(
              `Aborted after ${consecutiveFailures} consecutive scrape failures (${e instanceof Error ? e.message : "scrape error"}). Check the Firecrawl key / target site before retrying.`,
            );
          }
        }
      }
    } else {
      // Domain crawl: Firecrawl scrapes up to `limit` pages server-side; we only
      // poll status (not billed) for up to 6 min, then ingest what we got.
      // (Firecrawl drives discovery, so already-crawled pages can't be skipped
      // pre-scrape here — but ingestPages still skips re-embedding them.)
      const jobId = await firecrawlStartCrawl(job.url, limit, maxDepth);
      const result = await firecrawlPollCrawl(jobId, 6 * 60 * 1000);
      pages = result.pages;
      job.discovered = pages.length;
      job.scraped = pages.length;
    }

    if (pages.length === 0) {
      job.status = "failed";
      job.error = "No usable content was returned from the crawl.";
      job.finishedAt = Date.now();
      return;
    }

    job.status = "ingesting";
    const written = await ingestPages(job, pages, existing);
    // Only sync if something new actually landed (skip the ingestion churn when
    // every fetched page was already present). A big-sitemap crawl can finish
    // while a prior sync is still embedding (Bedrock allows one job per data
    // source), so wait-then-start a FRESH job instead of throwing on conflict —
    // otherwise the pages we just uploaded would sit in S3 un-indexed.
    if (written > 0) await startIngestionWhenIdle(job.env, job.scope, "S3");
    else if (job.skipped === 0) {
      job.status = "failed";
      job.error = "Pages were fetched but none had enough content to ingest.";
      job.finishedAt = Date.now();
      return;
    }
    job.status = "done";
    job.finishedAt = Date.now();
  } catch (e) {
    job.status = "failed";
    job.error = e instanceof Error ? e.message : "Crawl failed.";
    job.errorCode = e instanceof FirecrawlCreditError ? "firecrawl_credits" : null;
    job.finishedAt = Date.now();
  }
}
