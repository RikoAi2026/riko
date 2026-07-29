/* buildAgentTurn / shedTables — the durable transcript snapshot
   (docs/CHAT-HISTORY-PERSISTENCE-PLAN.md §3.1, §10).

   The property that matters: a revisited turn renders what the user saw LIVE. So these tests
   pin the reducer to the AgentChatCard's own SSE handling — same events in, same pieces out —
   and pin what must NEVER be dropped (the answer, and the `guarded` honesty marker). */

import { describe, it, expect } from "vitest";
import {
  buildAgentTurn,
  buildUserTurn,
  deriveTitle,
  shedTables,
  MAX_SNAPSHOT_BYTES,
  SNAPSHOT_VERSION,
  type AgentTurnPayload,
} from "../snapshot";
import type { AgentEvent } from "../events";

let seq = 0;
const ev = (type: AgentEvent["type"], payload: Record<string, unknown> = {}): AgentEvent => ({
  seq: seq++,
  ts: "2026-07-29T00:00:00.000Z",
  type,
  payload,
});

const rows = (n: number, wide = false) =>
  Array.from({ length: n }, (_, i) => ({
    name: `Ledger ${i}`,
    closing: i * 100,
    ...(wide ? { blob: "x".repeat(4000) } : {}),
  }));

describe("buildAgentTurn", () => {
  it("reduces a normal completed run into every piece the card renders", () => {
    const p = buildAgentTurn("run-1", [
      ev("run_started", { question: "sales last year?" }),
      ev("step_intent", { text: "Pulling sales by month" }),
      ev("tool_call", { tool: "get_nature", label: "Sales by month" }),
      ev("tool_result", { tool: "get_nature", summary: "12 rows", detail: rows(12) }),
      ev("figure", { label: "Total sales", display: "₹1.2 Cr" }), // live-strip only
      ev("answer_delta", { markdown: "Sales were **₹1.2 Cr**." }),
      ev("run_completed", {
        figures: [{ id: "c1", value: 12000000, unit: "INR", label: "Total sales" }],
        charts: [{ kind: "bar", title: "Sales by month", data: [1, 2, 3] }],
        observation: "March was your best month.",
        follow_ups: ["How does that compare to FY 21-22?"],
        guarded: [],
        usage: { inputTokens: 20000, outputTokens: 900, costUsd: 0.04 },
      }),
    ]);

    expect(p.v).toBe(SNAPSHOT_VERSION);
    expect(p.kind).toBe("agent_run");
    expect(p.status).toBe("completed");
    expect(p.answer).toBe("Sales were **₹1.2 Cr**.");
    expect(p.charts).toHaveLength(1);
    expect(p.figures).toHaveLength(1);
    expect(p.observation).toBe("March was your best month.");
    expect(p.followUps).toEqual(["How does that compare to FY 21-22?"]);
    expect(p.usage).toMatchObject({ costUsd: 0.04 });
    // raw rows + tool name, in the shape the client's toTable() consumes
    expect(p.tables).toEqual([{ tool: "get_nature", detail: rows(12), rowCount: undefined, truncated: undefined }]);
  });

  it("mirrors the card's step timeline, back-filling each tool's summary", () => {
    const p = buildAgentTurn("run-2", [
      ev("step_intent", { text: "Checking receivables" }),
      ev("tool_call", { label: "Outstanding by party" }),
      ev("tool_result", { tool: "get_group", summary: "8 parties", detail: [] }),
      ev("kb_retrieval", { doc_titles: ["Credit policy", "Dunning SOP"] }),
      ev("tool_call", { label: "Ageing buckets" }),
      ev("run_completed", {}),
    ]);
    expect(p.steps).toEqual([
      { kind: "intent", text: "Checking receivables" },
      { kind: "tool", label: "Outstanding by party", summary: "8 parties" },
      { kind: "kb", titles: ["Credit policy", "Dunning SOP"] },
      // no tool_result arrived for this one — stays summary-less, exactly as the card shows it
      { kind: "tool", label: "Ageing buckets" },
    ]);
  });

  it("keeps the guarded list — losing it would silently upgrade a caveated answer", () => {
    const p = buildAgentTurn("run-3", [
      ev("answer_delta", { markdown: "Margin looks healthy." }),
      ev("run_completed", { guarded: ["₹4.2 L", "18%"] }),
    ]);
    expect(p.guarded).toEqual(["₹4.2 L", "18%"]);
  });

  it("carries capPayload's truncation markers through to the snapshot", () => {
    const p = buildAgentTurn("run-4", [
      ev("tool_result", { tool: "get_ledger", detail: rows(200), detail_row_count: 4213, detail_truncated: true }),
      ev("run_completed", {}),
    ]);
    expect(p.tables[0]).toMatchObject({ tool: "get_ledger", rowCount: 4213, truncated: true });
    expect(p.tables[0].detail).toHaveLength(200);
  });

  it("records a failed run as failed, with the reason", () => {
    const p = buildAgentTurn("run-5", [
      ev("step_intent", { text: "Starting" }),
      ev("run_failed", { reason: "iteration budget reached" }),
    ]);
    expect(p.status).toBe("failed");
    expect(p.failureReason).toBe("iteration budget reached");
  });

  it("marks a run with no terminal event as interrupted, keeping the partial trail", () => {
    const p = buildAgentTurn("run-6", [
      ev("step_intent", { text: "Pulling the balance sheet" }),
      ev("tool_call", { label: "Balance sheet" }),
    ]);
    expect(p.status).toBe("interrupted");
    expect(p.steps).toHaveLength(2);
    expect(p.answer).toBe("");
  });

  it("lets the caller force interrupted (boot reconciliation of an orphan)", () => {
    const p = buildAgentTurn("run-7", [ev("run_failed", { reason: "service restarted" })], {
      status: "interrupted",
      elapsedMs: 4200,
    });
    expect(p.status).toBe("interrupted");
    expect(p.elapsedMs).toBe(4200);
  });

  it("tolerates malformed payloads rather than throwing mid-run", () => {
    const p = buildAgentTurn("run-8", [
      ev("step_intent", {}),                                   // no text
      ev("tool_result", { detail: "not-an-array" }),            // wrong type
      ev("run_completed", { charts: null, follow_ups: "nope" }), // wrong types
    ]);
    expect(p.steps).toEqual([{ kind: "intent", text: "" }]);
    expect(p.tables).toEqual([]);
    expect(p.charts).toEqual([]);
    expect(p.followUps).toEqual([]);
  });
});

describe("shedTables", () => {
  const base = (tables: AgentTurnPayload["tables"]): AgentTurnPayload => ({
    v: SNAPSHOT_VERSION, kind: "agent_run", runId: "r", status: "completed",
    answer: "answer", charts: [], figures: [], tables, steps: [],
    guarded: [], observation: "", followUps: [],
  });

  it("leaves a normal snapshot untouched", () => {
    const p = base([{ tool: "get_nature", detail: rows(12) }]);
    const out = shedTables(p);
    expect(out).toEqual(p);
    expect(out.truncated).toBeUndefined();
  });

  it("sheds the largest table first and keeps the answer", () => {
    const p = base([
      { tool: "small", detail: rows(3) },
      { tool: "huge", detail: rows(200, true) }, // ~800 KB — over the ceiling on its own
    ]);
    const out = shedTables(p);
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(MAX_SNAPSHOT_BYTES);
    expect(out.truncated).toBe(true);
    expect(out.answer).toBe("answer");
    // the big one lost its rows but kept a truthful row count; the small one survived intact
    expect(out.tables[1]).toMatchObject({ tool: "huge", detail: [], rowCount: 200, truncated: true });
    expect(out.tables[0].detail).toHaveLength(3);
  });

  it("does not mutate its input", () => {
    const p = base([{ tool: "huge", detail: rows(200, true) }]);
    const before = p.tables[0].detail.length;
    shedTables(p);
    expect(p.tables[0].detail).toHaveLength(before);
    expect(p.truncated).toBeUndefined();
  });
});

describe("buildUserTurn", () => {
  it("keeps file names and drops OCR rawText + extracted finance", () => {
    const p = buildUserTurn("what is this invoice?", [
      { fileName: "acme-invoice.pdf", documentType: "invoice", rawText: "x".repeat(6000), finance: { totalAmount: "1200" } } as never,
    ]);
    expect(p.attachments).toEqual([{ fileName: "acme-invoice.pdf", documentType: "invoice" }]);
    expect(JSON.stringify(p)).not.toContain("xxxx");
    expect(JSON.stringify(p)).not.toContain("1200");
  });

  it("omits the attachments key entirely when there are none", () => {
    expect(buildUserTurn("sales last year?")).toEqual({
      v: SNAPSHOT_VERSION, kind: "user_question", text: "sales last year?",
    });
  });

  it("skips entries with no usable file name", () => {
    expect(buildUserTurn("q", [{ fileName: "  " }, { fileName: "real.pdf" }]).attachments)
      .toEqual([{ fileName: "real.pdf", documentType: null }]);
  });
});

describe("deriveTitle", () => {
  it("matches the client's rule: collapse whitespace, 44 chars then ellipsis", () => {
    expect(deriveTitle("  what   were   sales  ")).toBe("what were sales");
    const long = "what were my total sales for financial year 2024-25 across all branches";
    expect(deriveTitle(long)).toBe(`${long.slice(0, 44)}…`);
    expect(deriveTitle(long).length).toBe(45);
  });

  it("falls back to 'New chat' on an empty question", () => {
    expect(deriveTitle("")).toBe("New chat");
    expect(deriveTitle("   ")).toBe("New chat");
  });
});
