import { describe, it, expect } from "vitest";
import { collectAllPages, collectUntilFilled } from "@/lib/kb-paginate";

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

describe("collectUntilFilled", () => {
  // The bug this guards: Bedrock's ListKnowledgeBaseDocuments returns empty pages
  // (each with a nextToken) before the real documents. A single fetch returns the
  // empty first page and the UI shows "no documents". collectUntilFilled must skip
  // those empty pages and surface the docs.
  it("skips empty leading pages and returns the first non-empty batch + cursor", async () => {
    const pages: Record<string, { items: number[]; nextToken?: string }> = {
      START: { items: [], nextToken: "p2" },
      p2: { items: [], nextToken: "p3" },
      p3: { items: [], nextToken: "p4" },
      p4: { items: [1, 2, 3], nextToken: "p5" },
      p5: { items: [4, 5] },
    };
    const seen: (string | undefined)[] = [];
    const r = await collectUntilFilled(
      async (token) => {
        seen.push(token);
        return pages[token ?? "START"];
      },
      { minItems: 2 },
    );
    // Drained 3 empty pages, then stopped once the page-4 batch met minItems.
    expect(r.items).toEqual([1, 2, 3]);
    expect(r.nextCursor).toBe("p5");
    expect(r.pages).toBe(4);
    expect(r.truncated).toBe(false);
    expect(seen).toEqual([undefined, "p2", "p3", "p4"]);
  });

  it("resumes from a passed cursor", async () => {
    const r = await collectUntilFilled(
      async (token) => (token === "c1" ? { items: [7, 8] } : { items: [99], nextToken: "c1" }),
      { cursor: "c1", minItems: 1 },
    );
    expect(r.items).toEqual([7, 8]);
    expect(r.nextCursor).toBeUndefined();
  });

  it("drains all empty pages to exhaustion when no docs exist (truly empty KB)", async () => {
    const tokens = ["a", "b", "c"];
    let i = 0;
    const r = await collectUntilFilled(
      async () => {
        const t = tokens[i++];
        return { items: [], nextToken: t };
      },
      { minItems: 50 },
    );
    expect(r.items).toEqual([]);
    expect(r.nextCursor).toBeUndefined();
    expect(r.truncated).toBe(false);
    expect(r.pages).toBe(4); // a, b, c, then the terminal page with no token
  });

  it("does not overshoot beyond the page that crosses minItems", async () => {
    const r = await collectUntilFilled(
      async (token) =>
        token === undefined
          ? { items: [1, 2], nextToken: "n" }
          : { items: [3, 4], nextToken: "n2" },
      { minItems: 3 },
    );
    // First page (2) is short of 3, so fetch one more (now 4 ≥ 3) and stop —
    // never fetch a third page even though a cursor remains.
    expect(r.items).toEqual([1, 2, 3, 4]);
    expect(r.nextCursor).toBe("n2");
    expect(r.pages).toBe(2);
  });

  it("flags truncated when maxPages is hit while still draining empties", async () => {
    const r = await collectUntilFilled(
      async () => ({ items: [], nextToken: "always-more" }),
      { minItems: 1, maxPages: 5 },
    );
    expect(r.items).toEqual([]);
    expect(r.pages).toBe(5);
    expect(r.truncated).toBe(true);
    expect(r.nextCursor).toBe("always-more");
  });

  it("treats an empty-string token as terminal", async () => {
    const r = await collectUntilFilled(
      async () => ({ items: [1], nextToken: "" }),
      { minItems: 50 },
    );
    expect(r.items).toEqual([1]);
    expect(r.nextCursor).toBeUndefined();
    expect(r.truncated).toBe(false);
  });
});
