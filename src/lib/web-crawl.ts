/* ═══════════════════════════════════════════════════════════════
   web-crawl — pure helpers for web-link ingestion: sitemap XML parsing
   and deriving a stable, S3-safe object key from a page URL.

   No fetch, no AWS, no React → unit-testable. The server-only Firecrawl
   client (src/lib/server/firecrawl.ts) and the crawl orchestrator
   (src/lib/server/kb-crawl.ts) use these.
   ═══════════════════════════════════════════════════════════════ */

/** True for a <sitemapindex> document (a sitemap of sitemaps). */
export function isSitemapIndex(xml: string): boolean {
  return /<sitemapindex/i.test(xml);
}

/** All <loc> URLs in a sitemap or sitemap-index document, in order. */
export function extractSitemapLocs(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]);
}

/** Deterministic 32-bit FNV-1a → base36. Stable across runs (no Date/random),
 *  so the same URL always maps to the same key. */
function hashUrl(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * S3-safe markdown filename for a crawled page, derived from its URL.
 * Deterministic per URL (host+path slug + a short URL hash) so a re-crawl
 * REPLACES the object rather than creating a duplicate, and two distinct URLs
 * (even differing only by query string) don't collide.
 *
 *   https://www.rikoai.in/pricing?x=1 → web-www.rikoai.in-pricing-<hash>.md
 */
export function crawlKeyFromUrl(rawUrl: string): string {
  let host = "page";
  let path = "";
  try {
    const u = new URL(rawUrl);
    host = u.host;
    path = u.pathname;
  } catch {
    path = rawUrl;
  }
  const slug = `${host}${path}`
    .replace(/\/+$/, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 120);
  return `web-${slug || "page"}-${hashUrl(rawUrl)}.md`;
}

/** Dedupe + cap a URL list (preserves first-seen order). */
export function dedupeUrls(urls: string[], limit: number): string[] {
  return Array.from(new Set(urls)).slice(0, Math.max(0, limit));
}
