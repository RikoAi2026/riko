/* runLoop control-flow tests.

   These exist because the loop had NO coverage at all, and a control-flow bug hid behind a fully
   green suite: a run that produced an answer, failed the figure guard, then spent its remaining
   iterations without re-answering, showed the user "I wasn't able to complete this request
   (iteration budget reached)" — discarding a written answer and ~213k tokens of analysis.

   Everything below drives the real runLoop with a scripted model and a fake journal; only Bedrock
   and CloudWatch telemetry are stubbed. */

import { describe, it, expect, vi, beforeEach } from "vitest";

const streamConverse = vi.fn();
/** Snapshots of the transcript AS SENT on each turn. `messages` is mutated in place by the loop,
 *  so reading it back off mock.calls afterwards shows every turn the same final array. */
const sent: string[] = [];
vi.mock("../bedrock", () => ({
  streamConverse: (...a: unknown[]) => streamConverse(...a),
  makeBedrock: () => ({}),
}));
vi.mock("../telemetry", () => ({ recordAgentGap: vi.fn() }));

import { runLoop, type LoopDeps } from "../loop";
import { CellPool } from "../cells";
import { TableRegistry } from "../tables";
import { emptyPools } from "../provenance";
import type { PrimitiveRow } from "../tools/types";

/* ── scaffolding ─────────────────────────────────────────────────── */

interface Ev { type: string; payload: Record<string, unknown> }

function fakeJournal() {
  const events: Ev[] = [];
  let finished: { status: string; final: unknown } | undefined;
  return {
    events,
    get finished() { return finished; },
    j: {
      append: async (_r: string, type: string, payload: Record<string, unknown>) => { events.push({ type, payload }); return events.length; },
      setStatus: async () => {},
      setModel: async () => {},
      addUsage: async () => {},
      finish: async (_r: string, status: string, final: unknown) => { finished = { status, final }; },
    },
    ev(type: string) { return events.filter((e) => e.type === type); },
    last(type: string) { const m = events.filter((e) => e.type === type); return m[m.length - 1]?.payload; },
  };
}

/** One scripted assistant turn. */
function turn(toolUses: { name: string; input?: Record<string, unknown> }[], opts: { text?: string; stopReason?: string } = {}) {
  return {
    text: opts.text ?? "",
    stopReason: opts.stopReason ?? (toolUses.length ? "tool_use" : "end_turn"),
    toolUses: toolUses.map((t, i) => ({ toolUseId: `tu${i}`, name: t.name, input: t.input ?? {} })),
    usage: { inputTokens: 10, outputTokens: 5 },
  };
}

function makeDeps(over: Partial<LoopDeps> = {}, rows: PrimitiveRow[] = []): { deps: LoopDeps; jf: ReturnType<typeof fakeJournal>; calls: string[] } {
  const jf = fakeJournal();
  const calls: string[] = [];
  const deps = {
    client: {} as never,
    journal: jf.j as never,
    ctx: {
      companyId: 77,
      runTool: async (name: string) => { calls.push(name); return rows; },
      cells: new CellPool(),
      tables: new TableRegistry(),
      pool: emptyPools(),
      today: "2025-04-30",
    },
    cfg: { orchestrator: "m", fallback: "m", cheap: "m" },
    system: "sys",
    modelOverride: "test-model",
    question: "What caused the large cash inflow in April 2025?",
    ...over,
  } as unknown as LoopDeps;
  return { deps, jf, calls };
}

const FINAL = (narrative: string, extra: Record<string, unknown> = {}) => ({
  name: "final_answer",
  input: { narrative, aspects: [], ...extra },
});

/** Script the model's turns; the last one repeats for any further iterations. */
function script(...turns: ReturnType<typeof turn>[]) {
  let i = 0;
  streamConverse.mockImplementation(async (_client: unknown, params: { messages: unknown }) => {
    sent.push(JSON.stringify(params.messages));
    return turns[Math.min(i++, turns.length - 1)];
  });
}

beforeEach(() => { streamConverse.mockReset(); sent.length = 0; });

/* ── D1: a produced answer must never be discarded ───────────────── */

describe("a rejected final_answer is retained, not thrown away", () => {
  it("salvages the draft's prose when the run later exhausts its iteration budget", async () => {
    // Reproduces the live trace exactly: answer at the cap, guard rejects an ungrounded figure,
    // the retry wanders off into more tool calls, budget runs out.
    const ungrounded = "The April inflow came from a single receipt of ₹19,80,000 from Acme Ltd. Collections otherwise looked normal.";
    script(turn([FINAL(ungrounded)]), turn([{ name: "get_voucher", input: { mode: "aggregate" } }]));

    const { deps, jf } = makeDeps({ budgets: { maxIters: 4, wallClockMs: 60_000, maxTokensPerCall: 4096 } });
    const out = await runLoop("r1", [], deps);

    expect(out.status).toBe("completed");
    const answer = String(jf.last("answer_delta")?.markdown ?? "");
    // The bug: this used to be exactly "I wasn't able to complete this request (...)".
    expect(answer).not.toMatch(/I wasn't able to complete this request/);
    // The grounded sentence survives; the fabricated figure does not.
    expect(answer).toContain("Collections otherwise looked normal.");
    expect(answer).not.toContain("19,80,000");
    // Honest that it is partial, but it must NOT name our internal limit.
    expect(answer).toMatch(/that's as far as I got/i);
    expect(answer).not.toMatch(/iteration|budget|final_answer/i);
  });

  it("reports the stripped figures so the client can stop claiming everything traced", async () => {
    script(turn([FINAL("Inflow of ₹19,80,000.")]), turn([{ name: "get_voucher", input: {} }]));

    const { deps, jf } = makeDeps({ budgets: { maxIters: 3, wallClockMs: 60_000, maxTokensPerCall: 4096 } });
    await runLoop("r2", [], deps);

    expect(jf.last("run_completed")?.guarded).toEqual(["₹19,80,000"]);
  });

  it("still degrades honestly when the model never answered at all", async () => {
    script(turn([{ name: "get_voucher", input: {} }]));
    const { deps, jf } = makeDeps({ budgets: { maxIters: 2, wallClockMs: 60_000, maxTokensPerCall: 4096 } });
    await runLoop("r3", [], deps);
    const md = String(jf.last("answer_delta")?.markdown);
    expect(md).toMatch(/couldn't pin this one down/i);
    expect(md).not.toMatch(/iteration|budget/i);
    // ...while the precise reason still reaches the admin/telemetry surface.
    expect(jf.last("run_completed")?.uncovered).toEqual(["Incomplete: iteration budget reached"]);
  });
});

/* ── D2: the verify-retry needs room to land ─────────────────────── */

describe("verification retry reserves budget", () => {
  it("does not start a retry it has no room to finish — salvages immediately instead", async () => {
    script(turn([FINAL("Inflow of ₹19,80,000 arrived. Cash rose over the month.")]));

    // maxIters 2 with RETRY_RESERVE 2 → no retry is permissible on iteration 0.
    const { deps, jf } = makeDeps({ budgets: { maxIters: 2, wallClockMs: 60_000, maxTokensPerCall: 4096 } });
    const out = await runLoop("r4", [], deps);

    expect(out.status).toBe("completed");
    // One model turn only: it accepted-with-salvage rather than spending the turn on a doomed retry.
    expect(streamConverse).toHaveBeenCalledTimes(1);
    expect(String(jf.last("answer_delta")?.markdown)).toContain("Cash rose over the month.");
  });

  it("does retry when there is room, and pins the continuation to final_answer", async () => {
    script(turn([FINAL("Inflow of ₹19,80,000.")]), turn([FINAL("Cash rose materially over April.")]));

    const { deps } = makeDeps({ budgets: { maxIters: 8, wallClockMs: 60_000, maxTokensPerCall: 4096 } });
    await runLoop("r5", [], deps);

    expect(streamConverse).toHaveBeenCalledTimes(2);
    expect(sent[1]).toContain("final_answer tool call and NOTHING else");
  });
});

/* ── D7: the model can see its remaining budget ──────────────────── */

describe("remaining-budget signal", () => {
  it("warns as the cap approaches and demands an answer on the last round", async () => {
    script(turn([{ name: "get_voucher", input: {} }]));
    const { deps } = makeDeps({ budgets: { maxIters: 3, wallClockMs: 60_000, maxTokensPerCall: 4096 } });
    await runLoop("r6", [], deps);

    expect(sent[1]).toMatch(/BUDGET: \d+ tool-call round\(s\) left/);
    expect(sent[2]).toContain("this is your LAST tool-call round");
  });

  it("stays quiet while the cap is far away", async () => {
    script(turn([{ name: "get_voucher", input: {} }]));
    const { deps } = makeDeps({ budgets: { maxIters: 18, wallClockMs: 60_000, maxTokensPerCall: 4096 } });
    await runLoop("r7", [], deps);
    expect(sent[1]).not.toContain("BUDGET:");
  });
});

/* ── D9: a truncated turn must not lose its tool calls ───────────── */

describe("output-length truncation", () => {
  it("still executes the tool calls a max_tokens turn was carrying", async () => {
    script(turn([{ name: "get_voucher", input: { mode: "aggregate" } }], { stopReason: "max_tokens" }), turn([FINAL("Nothing material moved.")]));

    const { deps, calls } = makeDeps({ budgets: { maxIters: 5, wallClockMs: 60_000, maxTokensPerCall: 4096 } });
    await runLoop("r8", [], deps);

    // Previously the branch keyed off stopReason and silently dropped the call.
    expect(calls).toContain("get_voucher");
  });

  it("tells the model its reply was cut off", async () => {
    script(turn([{ name: "get_voucher", input: {} }], { stopReason: "max_tokens" }), turn([FINAL("Nothing material moved.")]));

    const { deps } = makeDeps({ budgets: { maxIters: 5, wallClockMs: 60_000, maxTokensPerCall: 4096 } });
    await runLoop("r9", [], deps);
    expect(sent[1]).toMatch(/cut off/i);
  });
});

/* ── D8: identical calls are answered from the memo ──────────────── */

describe("repeat-call suppression", () => {
  it("does not re-run an identical primitive call, and says so", async () => {
    const args = { mode: "aggregate", group_by: "party" };
    script(
      turn([{ name: "get_voucher", input: args }]),
      // same args, different key order — must still be recognised as the same call
      turn([{ name: "get_voucher", input: { group_by: "party", mode: "aggregate" } }]),
      turn([FINAL("Nothing material moved.")]),
    );

    const rows: PrimitiveRow[] = [{ grp: "Acme", total_value: 100 }];
    const { deps, calls, jf } = makeDeps({ budgets: { maxIters: 6, wallClockMs: 60_000, maxTokensPerCall: 4096 } }, rows);
    await runLoop("r10", [], deps);

    expect(calls.filter((c) => c === "get_voucher")).toHaveLength(1);
    expect(jf.ev("tool_result").some((e) => String(e.payload.summary).includes("(repeat)"))).toBe(true);
  });
});

/* ── the DEV-only LLM trace ───────────────────────────────────────── */

describe("llmTrace journals the raw model exchange", () => {
  it("emits nothing unless the run asked for it", async () => {
    script(turn([FINAL("All quiet.")]));
    const { deps, jf } = makeDeps({ budgets: { maxIters: 3, wallClockMs: 60_000, maxTokensPerCall: 4096 } });
    await runLoop("t1", [{ role: "user", content: [{ text: "q" }] }], deps);
    expect(jf.ev("llm_call")).toHaveLength(0);
  });

  it("emits one event per model turn carrying the request AND the response", async () => {
    script(turn([{ name: "get_voucher", input: { mode: "aggregate" } }]), turn([FINAL("All quiet.")]));
    const { deps, jf } = makeDeps({ llmTrace: true, budgets: { maxIters: 4, wallClockMs: 60_000, maxTokensPerCall: 4096 } });
    await runLoop("t2", [{ role: "user", content: [{ text: "q" }] }], deps);

    const calls = jf.ev("llm_call");
    expect(calls).toHaveLength(2);
    const first = calls[0].payload as Record<string, any>;
    expect(first.iter).toBe(0);
    expect(first.model).toBe("test-model");
    expect(first.request.system).toBe("sys");            // the prompt as sent, verbatim
    expect(first.request.max_tokens).toBe(4096);
    expect(first.request.tools).toContain("final_answer"); // the tool specs the turn was offered
    expect(first.response.stop_reason).toBe("tool_use");
    expect(first.response.tool_uses).toEqual([{ name: "get_voucher", input: { mode: "aggregate" } }]);
    expect(first.response.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
  });

  /* The whole point of the panel is "what did the model SEE on this turn". `messages` is
     mutated in place — the loop appends the assistant turn and tool results moments later — so
     a live reference would show every turn holding the FINAL transcript, including replies it
     had not received yet. */
  it("snapshots the transcript as sent, not as it later became", async () => {
    script(turn([{ name: "get_voucher", input: {} }]), turn([FINAL("All quiet.")]));
    const { deps, jf } = makeDeps({ llmTrace: true, budgets: { maxIters: 4, wallClockMs: 60_000, maxTokensPerCall: 4096 } });
    await runLoop("t3", [{ role: "user", content: [{ text: "q" }] }], deps);

    const [a, b] = jf.ev("llm_call").map((e) => (e.payload as Record<string, any>).request.messages as unknown[]);
    expect(a).toHaveLength(1);                       // just the question
    expect(b).toHaveLength(3);                       // + assistant turn + tool results
    expect(JSON.stringify(a[0])).toContain("\"q\"");
  });
});

/* A call that never returned is the run you most need to inspect, so it must appear in the
   trace too — throttled-then-succeeded, and the total failure. */
describe("llmTrace covers FAILED model calls, not just successful ones", () => {
  it("journals the throttled attempt AND the retry that succeeded", async () => {
    let n = 0;
    streamConverse.mockImplementation(async () => {
      if (n++ === 0) { const e = new Error("Rate exceeded"); e.name = "ThrottlingException"; throw e; }
      return turn([FINAL("All quiet.")]);
    });

    const { deps, jf } = makeDeps({ llmTrace: true, budgets: { maxIters: 3, wallClockMs: 60_000, maxTokensPerCall: 4096 } });
    await runLoop("t4", [{ role: "user", content: [{ text: "q" }] }], deps);

    const calls = jf.ev("llm_call").map((e) => e.payload as Record<string, any>);
    expect(calls).toHaveLength(2);
    // the failed one carries the request it tried plus why it failed
    expect(calls[0].error).toMatchObject({ name: "ThrottlingException", attempt: 0, retriable: true });
    expect(calls[0].response.stop_reason).toBe("error");
    expect(calls[0].request.system).toBe("sys");
    // the retry is a normal traced turn
    expect(calls[1].error).toBeUndefined();
    expect(calls[1].response.stop_reason).toBe("tool_use");
  });

  it("still shows the request when EVERY model call fails and the run dies", async () => {
    streamConverse.mockImplementation(async () => { const e = new Error("no capacity"); e.name = "ServiceUnavailableException"; throw e; });

    const { deps, jf } = makeDeps({ llmTrace: true, budgets: { maxIters: 3, wallClockMs: 60_000, maxTokensPerCall: 4096 } });
    const out = await runLoop("t5", [{ role: "user", content: [{ text: "q" }] }], deps);

    expect(out.status).toBe("failed");
    expect(jf.ev("run_failed")).toHaveLength(1);
    // Before this, a run that died on the model call produced NO exchange at all.
    const calls = jf.ev("llm_call");
    expect(calls.length).toBeGreaterThan(0);
    expect((calls[0].payload as Record<string, any>).request.system).toBe("sys");
  });

  it("a trace write failure never changes the run's outcome", async () => {
    script(turn([FINAL("All quiet.")]));
    const { deps, jf } = makeDeps({ llmTrace: true, budgets: { maxIters: 3, wallClockMs: 60_000, maxTokensPerCall: 4096 } });
    // journal.append throws only for llm_call — the run must still complete.
    const realAppend = jf.j.append;
    (deps.journal as any).append = async (r: string, t: string, p: Record<string, unknown>) => {
      if (t === "llm_call") throw new Error("events table missing");
      return realAppend(r, t, p);
    };
    const out = await runLoop("t6", [{ role: "user", content: [{ text: "q" }] }], deps);
    expect(out.status).toBe("completed");
  });
});
