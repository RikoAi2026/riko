import { describe, it, expect } from "vitest";
import { isSitemapIndex, extractSitemapLocs, crawlKeyFromUrl, dedupeUrls } from "@/lib/web-crawl";

describe("extractSitemapLocs / isSitemapIndex", () => {
  it("pulls <loc> URLs in order", () => {
    const xml = `<urlset><url><loc>https://a.com/1</loc></url><url><loc> https://a.com/2 </loc></url></urlset>`;
    expect(extractSitemapLocs(xml)).toEqual(["https://a.com/1", "https://a.com/2"]);
  });

  it("detects a sitemap index vs a plain urlset", () => {
    expect(isSitemapIndex(`<sitemapindex><sitemap><loc>https://a.com/s.xml</loc></sitemap></sitemapindex>`)).toBe(true);
    expect(isSitemapIndex(`<urlset><url><loc>https://a.com/1</loc></url></urlset>`)).toBe(false);
  });

  it("returns [] for XML with no <loc>", () => {
    expect(extractSitemapLocs(`<urlset></urlset>`)).toEqual([]);
  });
});

describe("crawlKeyFromUrl", () => {
  it("derives a readable, s3-safe .md name from host + path", () => {
    expect(crawlKeyFromUrl("https://www.rikoai.in/pricing")).toMatch(/^web-www\.rikoai\.in-pricing-[a-z0-9]+\.md$/);
  });

  it("is deterministic — same URL → same key (idempotent re-crawl)", () => {
    expect(crawlKeyFromUrl("https://a.com/x")).toBe(crawlKeyFromUrl("https://a.com/x"));
  });

  it("distinguishes URLs that differ only by query string", () => {
    expect(crawlKeyFromUrl("https://a.com/x?p=1")).not.toBe(crawlKeyFromUrl("https://a.com/x?p=2"));
  });

  it("handles the root path and a non-URL input without throwing", () => {
    expect(crawlKeyFromUrl("https://a.com/")).toMatch(/^web-a\.com-[a-z0-9]+\.md$/);
    expect(crawlKeyFromUrl("not a url")).toMatch(/^web-.*\.md$/);
  });
});

describe("dedupeUrls", () => {
  it("removes duplicates, preserves order, and caps", () => {
    expect(dedupeUrls(["a", "b", "a", "c"], 2)).toEqual(["a", "b"]);
  });
});
