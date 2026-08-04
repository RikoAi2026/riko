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

/* The DEV-only LLM trace is the one event whose bulk is NOT `detail`, so the row/byte caps
   above cannot touch it: it carries the system prompt plus the whole transcript, re-sent
   every iteration. Left alone, one dev run would durably store O(iters²) of prompt text on
   the same RDS instance as the Tally mirror. */
describe("capPayload — llm_call (dev LLM trace)", () => {
  const trace = (systemChars = 12_000, nMessages = 20) => ({
    iter: 7,
    model: "zai.glm-5",
    ms: 4210,
    request: {
      model: "zai.glm-5",
      max_tokens: 4096,
      system: "S".repeat(systemChars),
      messages: Array.from({ length: nMessages }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: [{ text: "M".repeat(4000) }] })),
      tools: ["get_ledger", "compute_metric", "final_answer"],
    },
    response: {
      text: "Working through receivables…",
      stop_reason: "tool_use",
      tool_uses: [{ name: "get_ledger", input: { ledger_name: "Sales" } }],
      usage: { inputTokens: 24_500, outputTokens: 180 },
    },
  });

  it("drops the prompt bodies but records their size", () => {
    const out = capPayload(trace(), "llm_call");
    const req = out.request as Record<string, unknown>;
    expect(req.system).toBeUndefined();
    expect(req.messages).toBeUndefined();
    expect(req.system_chars).toBe(12_000);
    expect(req.message_count).toBe(20);
    expect(req.message_chars).toBeGreaterThan(80_000);
    expect(req.bodies_dropped).toBe(true);
  });

  it("keeps everything a replayed run can still explain itself with", () => {
    const t = trace();
    const out = capPayload(t, "llm_call");
    expect(out.iter).toBe(7);
    expect(out.model).toBe("zai.glm-5");
    expect(out.ms).toBe(4210);
    // the response is bounded by max_tokens, so it survives whole — including the tool calls,
    // which are the actual decision the turn made.
    expect(out.response).toEqual(t.response);
    expect((out.request as Record<string, unknown>).tools).toEqual(t.request.tools);
  });

  it("stays far under the payload budget even for a late, huge iteration", () => {
    // iteration 18 of a long run: ~40 transcript messages behind a 20k-char system prompt.
    const big = trace(20_000, 40);
    expect(JSON.stringify(big).length).toBeGreaterThan(180_000);
    expect(JSON.stringify(capPayload(big, "llm_call")).length).toBeLessThan(2_000);
  });

  it("is inert for every other event type", () => {
    const p = { tool: "get_ledger", detail: rows(3) };
    expect(capPayload(p, "tool_result")).toEqual(p);
  });
});
