import { describe, it, expect } from "vitest";
import { collectAllPages } from "@/lib/kb-paginate";

describe("collectAllPages", () => {
  it("returns a single page's items when there is no next token", async () => {
    const r = await collectAllPages(async () => ({ items: [1, 2, 3] }));
    expect(r.items).toEqual([1, 2, 3]);
    expect(r.pages).toBe(1);
    expect(r.truncated).toBe(false);
  });

  it("drains every page and preserves order, threading the token through", async () => {
    const pages: Record<string, { items: number[]; nextToken?: string }> = {
      START: { items: [1, 2], nextToken: "t1" },
      t1: { items: [3, 4], nextToken: "t2" },
      t2: { items: [5] },
    };
    const seen: (string | undefined)[] = [];
    const r = await collectAllPages(async (token) => {
      seen.push(token);
      return pages[token ?? "START"];
    });
    expect(r.items).toEqual([1, 2, 3, 4, 5]);
    expect(r.pages).toBe(3);
    expect(r.truncated).toBe(false);
    // first call gets undefined, then each page's token in turn
    expect(seen).toEqual([undefined, "t1", "t2"]);
  });

  it("flags truncated when maxPages is hit with a token still pending", async () => {
    const r = await collectAllPages(
      async () => ({ items: [0], nextToken: "always-more" }),
      3,
    );
    expect(r.items).toEqual([0, 0, 0]);
    expect(r.pages).toBe(3);
    expect(r.truncated).toBe(true);
  });

  it("handles an empty first page", async () => {
    const r = await collectAllPages(async () => ({ items: [] }));
    expect(r.items).toEqual([]);
    expect(r.pages).toBe(1);
    expect(r.truncated).toBe(false);
  });

  it("treats an empty-string token as terminal (no infinite loop)", async () => {
    const r = await collectAllPages(async () => ({ items: [9], nextToken: "" }));
    expect(r.items).toEqual([9]);
    expect(r.truncated).toBe(false);
  });
});
