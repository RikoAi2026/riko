import { describe, it, expect, vi } from "vitest";
import { promotePlan, devToProdKey } from "@/lib/kb-promote";

describe("devToProdKey", () => {
  it("swaps the dev prefix for prod", () => {
    expect(devToProdKey("dev/static/foo.pdf")).toBe("prod/static/foo.pdf");
  });
});

describe("promotePlan", () => {
  it("promotes all keys when every copy succeeds and syncs once", async () => {
    const copyObject = vi.fn(async () => {});
    const sync = vi.fn(async () => {});
    const res = await promotePlan({
      keys: ["dev/static/a.pdf", "dev/static/b.pdf"],
      copyObject,
      sync,
    });
    expect(res.promoted).toEqual(["prod/static/a.pdf", "prod/static/b.pdf"]);
    expect(res.failed).toEqual([]);
    // 2 docs × (object + sidecar) = 4 copies
    expect(copyObject).toHaveBeenCalledTimes(4);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it("isolates a single failure: others still promote, sync still runs once (the bug fix)", async () => {
    const copyObject = vi.fn(async (from: string) => {
      if (from.startsWith("dev/static/b.pdf")) throw new Error("AccessDenied");
    });
    const sync = vi.fn(async () => {});
    const res = await promotePlan({
      keys: ["dev/static/a.pdf", "dev/static/b.pdf", "dev/static/c.pdf"],
      copyObject,
      sync,
    });
    expect(res.promoted).toEqual(["prod/static/a.pdf", "prod/static/c.pdf"]);
    expect(res.failed).toEqual([{ key: "dev/static/b.pdf", error: "AccessDenied" }]);
    // sync runs once because ≥1 promoted — prod is never left ahead of its index
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it("does NOT sync when every key fails (no no-op prod ingestion)", async () => {
    const copyObject = vi.fn(async () => {
      throw new Error("nope");
    });
    const sync = vi.fn(async () => {});
    const res = await promotePlan({ keys: ["dev/static/a.pdf"], copyObject, sync });
    expect(res.promoted).toEqual([]);
    expect(res.failed).toHaveLength(1);
    expect(sync).not.toHaveBeenCalled();
  });

  it("rejects a non-dev key as a per-key failure without copying", async () => {
    const copyObject = vi.fn(async () => {});
    const sync = vi.fn(async () => {});
    const res = await promotePlan({ keys: ["prod/static/a.pdf"], copyObject, sync });
    expect(res.promoted).toEqual([]);
    expect(res.failed[0].key).toBe("prod/static/a.pdf");
    expect(copyObject).not.toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
  });

  it("copies the metadata sidecar alongside each object", async () => {
    const copied: string[] = [];
    const copyObject = vi.fn(async (from: string, to: string) => {
      copied.push(`${from}→${to}`);
    });
    await promotePlan({ keys: ["dev/static/a.pdf"], copyObject, sync: async () => {} });
    expect(copied).toEqual([
      "dev/static/a.pdf→prod/static/a.pdf",
      "dev/static/a.pdf.metadata.json→prod/static/a.pdf.metadata.json",
    ]);
  });
});
