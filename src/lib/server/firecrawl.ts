import "server-only";
import { KbConfigError, FirecrawlCreditError, FirecrawlHttpError } from "./bedrock-kb";
import { loadAppSecrets, secretValue } from "./secrets";
import { extractSitemapLocs, isSitemapIndex, dedupeUrls } from "@/lib/web-crawl";

/* ═══════════════════════════════════════════════════════════════
   firecrawl (server-only) — fetch/render/crawl client for web-link
   ingestion. Ported from the incumbent riko-aws-migration
   `crawl-url` Lambda's Firecrawl orchestration (single / map / sitemap /
   recursive crawl), but WITHOUT its ingestion tail: the incumbent embedded
   with Voyage and wrote chunks to a Postgres `searchable_items` table. Here
   we only fetch + extract markdown; the managed-KB tail (write to S3 →
   Bedrock ingest with Titan embeddings) lives in kb-crawl.ts.

   Firecrawl handles JS rendering, sitemap discovery, and domain crawls
   remotely (its /crawl is itself an async job we poll), so this stays a thin
   HTTP client. Needs FIRECRAWL_API_KEY + outbound egress.
   ═══════════════════════════════════════════════════════════════ */

const FIRECRAWL_BASE = "https://api.firecrawl.dev/v2";

export interface CrawledPage {
  markdown: string;
  url: string;
  title: string;
}

function firecrawlKey(): string {
  // process.env wins; otherwise the cached Secrets Manager blob (loaded by
  // assertFirecrawlConfigured before any billed call). Placeholders read as unset.
  const k = secretValue("FIRECRAWL_API_KEY");
  if (!k) {
    throw new KbConfigError(
      "FIRECRAWL_API_KEY is not configured — web-link ingestion needs it. Set it in env or the app-secrets store (APP_SECRETS_ARN).",
    );
  }
  return k;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Phrases Firecrawl uses when a plan's crawl credits are exhausted. Matched in
// addition to HTTP 402 so we stay robust if the status code shifts.
const CREDIT_HINTS =
  /insufficient credits|out of credits|no credits|run out of credits|credit limit|payment required|upgrade your plan|quota (?:exceeded|reached)/i;

/** Turn a failed Firecrawl HTTP response into the right error: a typed
 *  FirecrawlCreditError (so the UI can prompt a plan upgrade) when the response
 *  signals an exhausted plan, otherwise a FirecrawlHttpError carrying the status
 *  (+ Retry-After) + body so callers can decide whether to retry. */
function firecrawlHttpError(op: string, status: number, data: Record<string, unknown>, retryAfterMs?: number): Error {
  const detail = (data.error as string) || (data.message as string) || JSON.stringify(data);
  if (status === 402 || (typeof detail === "string" && CREDIT_HINTS.test(detail))) {
    return new FirecrawlCreditError(
      "Firecrawl is out of credits — the current plan's crawl credits are used up. " +
        "Upgrade the plan at https://www.firecrawl.dev/pricing to resume web-link ingestion. " +
        "All other knowledge-base features are unaffected.",
    );
  }
  return new FirecrawlHttpError(`Firecrawl ${op} failed [${status}]: ${detail}`, status, retryAfterMs);
}

/** Parse a Retry-After header (seconds, or an HTTP-date) into ms, capped at 30s. */
function retryAfterMs(resp: Response): number | undefined {
  const h = resp.headers.get("retry-after");
  if (!h) return undefined;
  const secs = Number(h);
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(h) - Date.now();
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 30_000) : undefined;
}

/** True when an error is worth retrying: rate-limits (429), server errors (5xx),
 *  and network/parse failures (no status). Credit exhaustion and other 4xx are
 *  fatal — retrying just burns time/credits. */
function isTransientFirecrawlError(e: unknown): boolean {
  if (e instanceof FirecrawlCreditError) return false;
  if (e instanceof FirecrawlHttpError) return e.status === 429 || e.status >= 500;
  return true; // fetch threw (DNS/connreset/timeout) — transient
}

/** Throw early (before any billed call / loop) if Firecrawl isn't configured. */
export async function assertFirecrawlConfigured(): Promise<void> {
  await loadAppSecrets();
  firecrawlKey();
}

/** One scrape attempt → one CrawledPage (main content as markdown). */
async function firecrawlScrapeOnce(url: string): Promise<CrawledPage[]> {
  const resp = await fetch(`${FIRECRAWL_BASE}/scrape`, {
    method: "POST",
    headers: { Authorization: `Bearer ${firecrawlKey()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ url, formats: ["markdown"], onlyMainContent: true }),
  });
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) throw firecrawlHttpError("scrape", resp.status, data, retryAfterMs(resp));
  const doc = (data.data as Record<string, unknown>) ?? data;
  const meta = (doc.metadata as Record<string, unknown> | undefined) ?? undefined;
  return [
    {
      markdown: (doc.markdown as string) || "",
      url: (meta?.sourceURL as string) || url,
      title: (meta?.title as string) || url,
    },
  ];
}

/** Scrape a single page, retrying transient failures (429/5xx/network) with
 *  exponential backoff (honouring Retry-After). Credit exhaustion and other 4xx
 *  throw immediately — retrying them only wastes time/credits. A *failed* request
 *  isn't billed by Firecrawl, so retrying transient errors is cost-safe and
 *  materially lifts the first-pass success rate on big sitemaps. */
export async function firecrawlScrape(url: string, opts?: { retries?: number }): Promise<CrawledPage[]> {
  const retries = opts?.retries ?? 2;
  for (let attempt = 0; ; attempt++) {
    try {
      return await firecrawlScrapeOnce(url);
    } catch (e) {
      if (attempt >= retries || !isTransientFirecrawlError(e)) throw e;
      const wait =
        e instanceof FirecrawlHttpError && e.retryAfterMs
          ? e.retryAfterMs
          : Math.min(8_000, 400 * 2 ** attempt);
      await sleep(wait);
    }
  }
}

/** Map a site → discovered URLs (preview only, no ingestion). */
export async function firecrawlMap(url: string, limit = 200): Promise<string[]> {
  const resp = await fetch(`${FIRECRAWL_BASE}/map`, {
    method: "POST",
    headers: { Authorization: `Bearer ${firecrawlKey()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ url, limit, includeSubdomains: false, sitemap: "include" }),
  });
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) throw firecrawlHttpError("map", resp.status, data);
  const rawLinks =
    (data.links as unknown[]) ?? ((data.data as Record<string, unknown>)?.links as unknown[]) ?? [];
  const links = rawLinks
    .map((l) => (typeof l === "string" ? l : (l as { url?: string }).url))
    .filter((u): u is string => !!u);
  return dedupeUrls(links, limit);
}

/** Fetch sitemap.xml (or sitemap_index.xml) → all <loc> URLs. Recurses one
 *  level into a sitemap index. */
export async function fetchSitemapUrls(input: string, limit: number): Promise<string[]> {
  const candidates: string[] = [];
  try {
    const u = new URL(input);
    if (u.pathname.endsWith(".xml")) candidates.push(input);
    else {
      candidates.push(`${u.origin}/sitemap.xml`);
      candidates.push(`${u.origin}/sitemap_index.xml`);
    }
  } catch {
    throw new Error(`Invalid sitemap URL: ${input}`);
  }

  let xml = "";
  for (const c of candidates) {
    try {
      const r = await fetch(c, { headers: { "User-Agent": "RikoKB-Sitemap/1.0" } });
      if (r.ok) {
        xml = await r.text();
        break;
      }
    } catch {
      /* try next candidate */
    }
  }
  if (!xml) throw new Error(`Could not fetch any sitemap from: ${candidates.join(", ")}`);

  const locs = extractSitemapLocs(xml);
  if (isSitemapIndex(xml)) {
    const all: string[] = [];
    for (const child of locs.slice(0, 10)) {
      try {
        all.push(...(await fetchSitemapUrls(child, limit)));
        if (all.length >= limit) break;
      } catch {
        /* skip unreachable child sitemap */
      }
    }
    return dedupeUrls(all, limit);
  }
  return dedupeUrls(locs, limit);
}

/** Start a recursive domain crawl → Firecrawl job id (poll with firecrawlPollCrawl). */
export async function firecrawlStartCrawl(url: string, limit: number, maxDepth: number): Promise<string> {
  // Firecrawl v2: crawlEntireDomain widens discovery beyond the start path;
  // sitemap:"include" also pulls the site's sitemap. Do NOT send v1 keys.
  const payload = {
    url,
    limit,
    maxDiscoveryDepth: maxDepth,
    crawlEntireDomain: true,
    sitemap: "include",
    scrapeOptions: { formats: ["markdown"], onlyMainContent: true },
  };
  const resp = await fetch(`${FIRECRAWL_BASE}/crawl`, {
    method: "POST",
    headers: { Authorization: `Bearer ${firecrawlKey()}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) throw firecrawlHttpError("crawl request", resp.status, data);
  const jobId = (data.id as string) || (data.jobId as string);
  if (!jobId) throw new Error("Firecrawl did not return a crawl job id");
  return jobId;
}

/** Poll a Firecrawl crawl job until completed/failed or maxMs elapses; return
 *  whatever usable pages were produced. */
export async function firecrawlPollCrawl(
  jobId: string,
  maxMs: number,
  onPoll?: (p: { status: string; completed: number; total: number }) => void,
): Promise<{ status: string; pages: CrawledPage[] }> {
  const deadline = Date.now() + maxMs;
  let pages: Array<Record<string, unknown>> = [];
  let status = "scraping";
  while (Date.now() < deadline) {
    await sleep(4000);
    const resp = await fetch(`${FIRECRAWL_BASE}/crawl/${jobId}`, {
      headers: { Authorization: `Bearer ${firecrawlKey()}` },
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    // Running out of credits mid-crawl is terminal — surface it as a typed
    // error. Other transient poll failures are tolerated (keep polling to the
    // deadline and ingest whatever pages already came back).
    if (!resp.ok && (resp.status === 402 || CREDIT_HINTS.test(JSON.stringify(data)))) {
      throw firecrawlHttpError("crawl poll", resp.status, data);
    }
    status = (data.status as string) ?? status;
    pages = (data.data as Array<Record<string, unknown>>) ?? [];
    const completed = typeof data.completed === "number" ? data.completed : pages.length;
    const total = typeof data.total === "number" ? data.total : 0;
    onPoll?.({ status, completed, total });
    if (status === "completed" || status === "failed") break;
  }
  const mapped = pages
    .map((p): CrawledPage => {
      const meta = (p.metadata as Record<string, unknown> | undefined) ?? undefined;
      return {
        markdown: (p.markdown as string) || "",
        url: (meta?.sourceURL as string) || "",
        title: (meta?.title as string) || (meta?.sourceURL as string) || "",
      };
    })
    .filter((p) => p.markdown && p.markdown.length > 50);
  return { status, pages: mapped };
}
