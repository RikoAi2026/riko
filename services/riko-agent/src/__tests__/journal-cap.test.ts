/* capPayload — the durable-copy cap for agent.events (docs/architecture/agent-loop.md, journal).
   Guards the two properties that matter: small payloads are untouched (so nothing about
   normal events changes), and big ones shrink while staying explainable. */

import { describe, it, expect } from "vitest";
import { capPayload } from "../journal";

const rows = (n: number, wide = false) =>
  Array.from({ length: n }, (_, i) => ({ name: `Ledger ${i}`, closing: i * 100, ...(wide ? { blob: "x".repeat(2000) } : {}) }));

describe("capPayload", () => {
  it("leaves a small payload byte-identical", () => {
    const p = { tool: "get_nature", summary: "3 rows", detail: rows(3) };
    expect(capPayload(p)).toEqual(p);
  });

  it("passes a payload with no detail array through untouched", () => {
    const p = { tool: "compute_metric", summary: "current ratio 0.61", detail: null };
    expect(capPayload(p)).toEqual(p);
  });

  it("keeps exactly 200 rows — the boundary the card renders — uncapped", () => {
    const p = { tool: "get_ledger", detail: rows(200) };
    expect(capPayload(p)).toEqual(p);
    expect(capPayload(p).detail_truncated).toBeUndefined();
  });

  it("truncates beyond 200 rows but records the true count", () => {
    const out = capPayload({ tool: "get_ledger", detail: rows(5000) });
    expect((out.detail as unknown[]).length).toBe(200);
    expect(out.detail_row_count).toBe(5000);
    expect(out.detail_truncated).toBe(true);
  });

  it("preserves the rows the card actually displays", () => {
    const all = rows(5000);
    const out = capPayload({ tool: "get_ledger", detail: all });
    // agent-chat-card's toTable() slices to 200 — those exact rows must survive.
    expect(out.detail).toEqual(all.slice(0, 200));
  });

  it("drops an oversized detail entirely rather than storing megabytes", () => {
    // 200 very wide rows still blow the byte budget → backstop fires.
    const out = capPayload({ tool: "get_voucher", summary: "big", detail: rows(300, true) });
    expect(out.detail).toEqual([]);
    expect(out.detail_dropped_oversize).toBe(true);
    expect(out.detail_row_count).toBe(300);
    // the explainable part survives
    expect(out.summary).toBe("big");
    expect(JSON.stringify(out).length).toBeLessThan(256 * 1024);
  });

  it("never grows a payload", () => {
    for (const n of [0, 1, 199, 200, 201, 10_000]) {
      const p = { tool: "t", detail: rows(n) };
      expect(JSON.stringify(capPayload(p)).length).toBeLessThanOrEqual(JSON.stringify(p).length + 80);
    }
  });
});
