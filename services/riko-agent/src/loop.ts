/* The agent loop (docs/architecture/agent-loop.md): iterate — narrate intent → call
   tool(s) → observe digests → repeat — until final_answer, a budget breach, or an
   ask_user pause. Tool errors are observations, not exceptions. Every step is journaled
   and streamed. Deterministic control flow; the model decides only the next tool. */

import type { Message } from "@aws-sdk/client-bedrock-runtime";
import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { streamConverse, type ToolUse, type TurnResult } from "./bedrock";
import type { Journal } from "./journal";
import { buildToolConfig } from "./tools/catalog";
import { executeTool, type ToolContext, type FinalAnswer } from "./tools/execute";
import { chainFor, type RegistryConfig } from "./registry";
import { validateFigures, salvageProse } from "./provenance";
import { bindCharts, type ChartSpec } from "./charts";
import { costFor } from "./pricing";
import { formatDerived } from "./derive";
import { recordAgentGap } from "./telemetry";
import { containsCJK, findCJK, stripCJK } from "./language";
import { stepHeadline, stripRefs } from "./text";

export interface LoopBudgets {
  maxIters: number;
  wallClockMs: number;
  maxTokensPerCall: number;
}

/* Raised 12 → 18 on 2026-07-27, but ONLY alongside the fixes that removed the waste it was
   masking. The "cash runway" run that prompted this burned its 12 iterations on: 6 redundant
   expense probes at different date windows, 2 repeats of an impossible `divide`-by-constant
   (now the `per_month` op), and a mislabelled derive that had to be redone. Raising the cap
   FIRST would have been actively harmful — it would have let that run finish and present
   "annual cash burn ₹19.2 Cr" (actually expenses PLUS sales) as a confident answer instead of
   an obviously broken partial. Budget is the last lever, not the first.
   wallClockMs rises with it so the extra iterations are actually usable; a compound run was
   already taking ~30s of the 90s. */
/* maxTokensPerCall 2048 → 4096 on 2026-07-31. Not because 2048 was binding on average — a real
   18-iteration run spent 1,526 OUTPUT tokens in total — but because the asymmetry is brutal. The
   turn most likely to breach it is final_answer (narrative + aspects + charts + observation +
   follow_ups is the largest output of any run), and a breach used to be silent and destructive:
   a tool-use JSON truncated mid-object became `{__parse_error}` and was executed as an
   all-defaults RPC call. Output is under 1% of this run's token spend, so headroom is nearly
   free. The real fix is that truncation is now DETECTED (see the max_tokens handling below);
   raising the cap alone would only move the cliff. */
export const DEFAULT_BUDGETS: LoopBudgets = {
  maxIters: 18,
  wallClockMs: 150_000,
  maxTokensPerCall: 4096,
};

/** Iterations held back so a failed verification always has room to be re-answered.
 *  Without this the retry could fire on the second-to-last iteration and guarantee a breach. */
const RETRY_RESERVE = 2;
/** Start telling the model how many rounds remain once it is this close to the cap. */
const BUDGET_WARN_AT = 6;

export interface LoopDeps {
  client: BedrockRuntimeClient;
  journal: Journal;
  ctx: ToolContext;
  cfg: RegistryConfig;
  system: string;
  budgets?: LoopBudgets;
  modelOverride?: string; // eval/bake-off: pin one residency-safe model (else registry chain)
  shouldStop?: () => boolean; // user-initiated stop (server sets a per-run abort flag)
  /** The user's question — carried purely so gap telemetry can report WHAT fell short (C4).
   *  Optional so the eval harness and tests can omit it. */
  question?: string;
  /** Registry-sourced tool steering (agent.registry kind='tool'). Omitted → shipped text. */
  toolDescriptions?: Record<string, string>;
  /** Registry-sourced per-1M model rates. Omitted → the code table in pricing.ts. */
  rates?: Record<string, { input: number; output: number }>;
  /** Live metric names (code + registry) for compute_metric's enum. Omitted → code list. */
  metricNames?: string[];
  /** Live report names — build_report's enum, so a registry-added report is selectable. */
  reportNames?: string[];
  /** DEV ONLY: journal an `llm_call` event per model turn carrying the FULL request
   *  (system prompt + transcript + tool specs) and response. Set per-run by the app from
   *  `!IS_CLIENT_MODE`, so the client build can never turn it on — see the header of
   *  `llmTraceOf` for why it is gated rather than always on. */
  llmTrace?: boolean;
}

/* ── DEV-only LLM trace ──────────────────────────────────────────────────────────────────
   What actually went to Bedrock and what came back, per iteration, so "Why this answer" can
   show the exchange instead of only its distilled outcome. Every debugging session on a
   wrong answer starts with "what did the model actually SEE" — the intents, tool calls and
   digests are all downstream of that, and reconstructing the prompt by reading prompt.ts +
   the registry + the digest code is exactly the guesswork this removes.

   Gated per-run rather than always-on for two reasons, both about cost, not secrecy:
   the request grows with the transcript (~20–35k input tokens per run, re-sent whole every
   iteration), so journaling it is O(iters²) bytes on the same RDS instance as the Tally
   mirror; and prod's card never renders it (the panel is !IS_CLIENT_MODE), so prod would
   pay SSE + storage for something no one can see. */
export interface LlmTrace {
  iter: number;
  model: string;
  ms: number;
  request: {
    model: string;
    max_tokens: number;
    system: string;
    messages: unknown[];
    /** Tool NAMES only — the full specs are large, static per run, and steering text is
     *  already inspectable in Admin → Agent. */
    tools: string[];
  };
  response: {
    text: string;
    stop_reason: string;
    tool_uses: Array<{ name: string; input: unknown }>;
    usage: { inputTokens: number; outputTokens: number };
  };
  /** Present ONLY on a call that never returned (throttle, capacity, socket reset, hard
   *  error). `response.stop_reason` is "error" and the response fields are empty — the card
   *  renders the error in their place. `attempt` is 0-based within the retry loop. */
  error?: { name: string; message: string; attempt: number; retriable: boolean };
}

function toolNamesOf(toolConfig: unknown): string[] {
  const tools = (toolConfig as { tools?: Array<{ toolSpec?: { name?: string } }> })?.tools ?? [];
  return tools.map((t) => t.toolSpec?.name ?? "?").filter(Boolean);
}

/** Snapshot one exchange. `messages` is DEEP-COPIED: the loop pushes the assistant turn and
 *  tool results onto the same array moments later, and a live reference would show the reader
 *  a request containing its own answer. */
function llmTraceOf(
  iter: number,
  modelId: string,
  system: string,
  messages: Message[],
  toolConfig: unknown,
  maxTokens: number,
  turn: TurnResult,
  ms: number,
): LlmTrace {
  return {
    iter,
    model: modelId,
    ms,
    request: {
      model: modelId,
      max_tokens: maxTokens,
      system,
      messages: JSON.parse(JSON.stringify(messages)) as unknown[],
      tools: toolNamesOf(toolConfig),
    },
    response: {
      text: turn.text,
      stop_reason: turn.stopReason,
      tool_uses: turn.toolUses.map((t) => ({ name: t.name, input: t.input })),
      usage: turn.usage,
    },
  };
}

/** Per-model token/cost accumulation for a run (dev cost line + journal, I11). */
interface UsageAcc {
  byModel: Map<string, { inTok: number; outTok: number; cost: number }>;
  add(model: string, inTok: number, outTok: number, rate?: { input: number; output: number }): void;
  total(): { inputTokens: number; outputTokens: number; costUsd: number };
  summary(): { model: string; inputTokens: number; outputTokens: number; costUsd: number }[];
}
function newUsage(): UsageAcc {
  const byModel = new Map<string, { inTok: number; outTok: number; cost: number }>();
  return {
    byModel,
    add(model, inTok, outTok, rate) {
      const e = byModel.get(model) ?? { inTok: 0, outTok: 0, cost: 0 };
      e.inTok += inTok; e.outTok += outTok; e.cost += costFor(model, inTok, outTok, rate);
      byModel.set(model, e);
    },
    total() {
      let inputTokens = 0, outputTokens = 0, costUsd = 0;
      for (const e of byModel.values()) { inputTokens += e.inTok; outputTokens += e.outTok; costUsd += e.cost; }
      return { inputTokens, outputTokens, costUsd };
    },
    summary() {
      return [...byModel.entries()].map(([model, e]) => ({ model, inputTokens: e.inTok, outputTokens: e.outTok, costUsd: e.cost }));
    },
  };
}

const CORE_LABEL: Record<string, string> = {}; // reserved for nicer labels later

function labelFor(tu: ToolUse): string {
  const a = tu.input ?? {};
  if (tu.name === "compute_metric") return `metric: ${a.name ?? "?"}`;
  if (tu.name === "get_nature") return `get_nature ${a.nature ?? ""} (${a.grain ?? ""})`.trim();
  if (tu.name === "get_group") return `get_group ${a.group_name ?? ""}`.trim();
  if (tu.name === "ask_user") return "clarification";
  if (tu.name === "final_answer") return "final answer";
  return tu.name;
}

/** A transient Bedrock/network error worth retrying (vs a hard error → try next model).
 *  Covers the Bedrock throttle/capacity/timeout family + common socket resets. Pure. */
export function isRetriable(errName: string, errMsg = ""): boolean {
  const s = `${errName} ${errMsg}`;
  return /Throttl|TooManyRequests|ServiceUnavailable|InternalServer|ModelTimeout|ModelNotReady|ModelError|Timeout|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EPIPE|socket hang up|network/i.test(s);
}

const MAX_ATTEMPTS = 4;
/** Exponential backoff with full jitter (ms): base 400 · 2^attempt, ±jitter, capped 8s. */
function backoffMs(attempt: number): number {
  const base = Math.min(400 * 2 ** attempt, 8000);
  return base / 2 + Math.floor(Math.random() * (base / 2)); // full jitter
}

/** Try the model chain with retry/backoff on transient errors. A per-run
 *  `modelOverride` (eval/bake-off) pins a single residency-safe model instead of the
 *  registry's orchestrator chain. */
async function callChain(
  runId: string,
  deps: LoopDeps,
  messages: Message[],
  onText: (d: string) => void,
  iter = 0,
): Promise<{ turn: Awaited<ReturnType<typeof streamConverse>>; modelId: string; trace?: LlmTrace }> {
  const chain = deps.modelOverride ? [deps.modelOverride] : chainFor("orchestrator", deps.cfg);
  // Hoisted out of the retry loop: identical on every attempt, and the trace has to report the
  // toolConfig that was actually sent rather than a second copy built for the log.
  const toolConfig = buildToolConfig(deps.toolDescriptions, deps.metricNames, deps.reportNames);
  const maxTokens = deps.budgets?.maxTokensPerCall ?? DEFAULT_BUDGETS.maxTokensPerCall;
  let lastErr: unknown;
  for (const modelId of chain) {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const t0 = Date.now();
      try {
        const turn = await streamConverse(
          deps.client,
          { modelId, system: deps.system, messages, toolConfig, maxTokens },
          onText,
        );
        return {
          turn, modelId,
          trace: deps.llmTrace
            ? llmTraceOf(iter, modelId, deps.system, messages, toolConfig, maxTokens, turn, Date.now() - t0)
            : undefined,
        };
      } catch (e) {
        lastErr = e;
        const err = e as { name?: string; message?: string };
        const retriable = isRetriable(err.name ?? "", err.message ?? "");
        /* Journal the FAILED attempt too. Without this the trace showed only calls that
           returned, so a throttled retry was invisible and a run that died on the model call
           produced no exchange at all — the one run you most need to inspect. Best-effort:
           a trace write must never mask the underlying model error. */
        if (deps.llmTrace) {
          try {
            const failedTrace: LlmTrace = {
              ...llmTraceOf(iter, modelId, deps.system, messages, toolConfig, maxTokens,
                { text: "", stopReason: "error", toolUses: [], usage: { inputTokens: 0, outputTokens: 0 } },
                Date.now() - t0),
              error: { name: err.name ?? "Error", message: err.message ?? String(e), attempt, retriable },
            };
            await deps.journal.append(runId, "llm_call", failedTrace as unknown as Record<string, unknown>);
          } catch { /* trace is diagnostics — never let it change control flow */ }
        }
        if (!retriable) break; // hard error → next model
        if (attempt < MAX_ATTEMPTS - 1) await new Promise((r) => setTimeout(r, backoffMs(attempt)));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("all models failed");
}


export interface LoopOutcome {
  status: "completed" | "awaiting_user" | "failed";
  final?: FinalAnswer;
}

/** Run the loop for one run. Resumable: pass the reconstructed transcript to continue. */
export async function runLoop(
  runId: string,
  messages: Message[],
  deps: LoopDeps,
): Promise<LoopOutcome> {
  const budgets = deps.budgets ?? DEFAULT_BUDGETS;
  const { journal, ctx } = deps;
  // Created here rather than by the caller so every entry point — service, eval harness, tests —
  // gets repeat-call suppression without having to remember to opt in.
  ctx.callCache ??= new Map();
  const start = Date.now();
  let modelRecorded = false;
  let verifyRetried = false;
  const usage = newUsage();
  // Which tools the loop actually reached for — reported with any gap so a shortfall can be
  // read against what it tried, not just what it failed to say (C4).
  const toolsUsed = new Set<string>();
  let lastModel = "";
  /* The last final_answer the model produced, even if verification rejected it. Retained because
     losing it was a total-loss bug: a run that answered, failed the figure guard, then spent its
     remaining iterations without re-answering used to fall through to forceFinish — which rebuilds
     the narrative from ctx.cells ALONE. A run that used only primitives registers no cells at all
     (only compute_metric and derive do), so the user got the bare string "I wasn't able to complete
     this request", discarding a written answer and ~213k tokens of gathered analysis. */
  let lastDraft: { final: FinalAnswer; unproven: string[] } | undefined;

  for (let iter = 0; iter < budgets.maxIters; iter++) {
    if (deps.shouldStop?.()) return forceFinish(runId, deps, "stopped by user", usage, lastDraft);
    if (Date.now() - start > budgets.wallClockMs) {
      return forceFinish(runId, deps, "time budget reached", usage, lastDraft);
    }

    let intent = "";
    let turn, modelId: string, trace: LlmTrace | undefined;
    try {
      ({ turn, modelId, trace } = await callChain(runId, deps, messages, (d) => { intent += d; }, iter));
    } catch (e) {
      await journal.append(runId, "run_failed", { reason: (e as Error).message });
      await journal.finish(runId, "failed", null);
      recordAgentGap({
        gapType: "run_failed", runId, question: deps.question ?? "",
        companyId: ctx.companyId, detail: (e as Error).message,
        toolsUsed: [...toolsUsed], iterations: iter, model: lastModel,
      });
      return { status: "failed" };
    }

    lastModel = modelId;
    /* Emitted BEFORE the events it produced (step_intent, tool_call…) so the trace reads in
       causal order: here is the exchange, here is what came out of it.

       Wrapped, like its counterpart on the failure path in callChain: this is a DEV diagnostic,
       and it must never be the reason a run dies. An unguarded write here would have propagated
       out of runLoop and failed the run — turning "the debug panel is unavailable" into "the
       answer is unavailable", which is strictly worse than having no trace at all. */
    if (trace) {
      try {
        await journal.append(runId, "llm_call", trace as unknown as Record<string, unknown>);
      } catch (e) {
        console.error(`run ${runId}: llm_call trace write failed (continuing):`, (e as Error).message);
      }
    }
    // Registry rate wins over the code table so a price change needs no redeploy.
    const rate = deps.rates?.[modelId];
    if (!modelRecorded) { await journal.setModel(runId, modelId); modelRecorded = true; }
    usage.add(modelId, turn.usage.inputTokens, turn.usage.outputTokens, rate);
    const turnCost = costFor(modelId, turn.usage.inputTokens, turn.usage.outputTokens, rate);
    await journal.addUsage(runId, turn.usage.inputTokens, turn.usage.outputTokens, turnCost);

    // The reasoning trail is shown LIVE, long before final_answer exists — so the verify
    // gate can never protect it. Scrub CJK here instead: a dropped headline is invisible to
    // the user, whereas a Chinese one is the exact bug we are fixing. If scrubbing empties
    // the line, emit nothing (the trail just has no headline for this step).
    // The trail is a sequence of short "here's what I'm doing" lines. The model's streamed
    // prose is NOT that — on a final-answer turn it is the draft narrative, and on a retry
    // turn its own deliberation; observed up to 3002 chars including markdown tables. So
    // distil a headline, and emit nothing when there isn't one.
    //
    // Skip entirely when the only tool call is final_answer: the answer itself is about to
    // render, so a "step" line there is pure noise.
    const onlyFinalAnswer =
      turn.toolUses.length > 0 && turn.toolUses.every((tu) => tu.name === "final_answer");
    if (intent.trim() && !onlyFinalAnswer) {
      const raw = intent.trim();
      // Decide on CJK PRESENCE, not on `stripCJK(raw) !== raw`. stripCJK also collapses
      // internal whitespace, and the models routinely emit double spaces — so comparing the
      // strings reported a language violation for every such line, with an empty character
      // list. Caught in CloudWatch on 2026-07-27: 3 phantom non_english_output records.
      const hadCJK = containsCJK(raw);
      const clean = stepHeadline(hadCJK ? stripCJK(raw) : raw);
      if (clean) await journal.append(runId, "step_intent", { text: clean });
      if (hadCJK) {
        recordAgentGap({
          gapType: "non_english_output", runId, question: deps.question ?? "",
          companyId: ctx.companyId, detail: `step_intent scrubbed: ${findCJK(raw).join(" ")}`,
          toolsUsed: [...toolsUsed], iterations: iter, model: modelId,
        });
      }
    }

    /* Branch on whether there ARE tool calls, not on stopReason. The old condition also caught
       stopReason === 'max_tokens', which silently DISCARDED any tool calls the truncated turn was
       carrying and replaced them with a "please call final_answer" nudge — burning the iteration
       and losing the work. A truncated turn's complete tool calls are still perfectly good. */
    if (turn.toolUses.length === 0) {
      // model answered in prose without finishing properly — nudge once, else wrap up.
      if (iter < budgets.maxIters - 1) {
        messages.push({ role: "assistant", content: [{ text: turn.text || "(no output)" }] });
        messages.push({ role: "user", content: [{ text:
          (turn.stopReason === "max_tokens"
            ? "Your previous reply was cut off because it was too long. Be brief. "
            : "") +
          "Please finish by calling final_answer, citing cell ids for every figure." }] });
        continue;
      }
      return forceFinish(runId, deps, "did not call final_answer", usage, lastDraft);
    }

    // execute all tool calls in this turn concurrently
    for (const tu of turn.toolUses) {
      toolsUsed.add(tu.name);
      await journal.append(runId, "tool_call", { tool: tu.name, label: labelFor(tu), args: tu.input });
    }
    const results = await Promise.all(turn.toolUses.map((tu) => executeTool(tu.name, tu.input, ctx)));

    for (let i = 0; i < results.length; i++) {
      const seq = await journal.append(runId, "tool_result", {
        tool: turn.toolUses[i].name, summary: results[i].ui, detail: results[i].detail ?? null,
      });
      // rows_ref = this event's seq (the full table lives in the event payload)
      (results[i] as { rowsRef?: number }).rowsRef = seq;
      // live numbers: emit a figure event per materialized figure (compute_metric etc.)
      for (const f of results[i].figures ?? []) {
        await journal.append(runId, "figure", f as unknown as Record<string, unknown>);
      }
      /* A built statement gets its OWN event rather than riding as a tool_result detail: the client
         renders it in the side panel and the exporters turn it into a PDF, so it needs to be
         addressable without parsing a tool payload — and it survives journal replay on reload. */
      if (turn.toolUses[i].name === "build_report" && results[i].detail && !results[i].isError) {
        await journal.append(runId, "report", { doc: results[i].detail as Record<string, unknown> });
      }
      // dedicated KB event (§6) so the "Why this answer" trace shows what was retrieved
      if (turn.toolUses[i].name === "search_knowledge") {
        const detail = results[i].detail as { query?: string; hits?: Array<{ title?: string }> } | undefined;
        await journal.append(runId, "kb_retrieval", {
          query: detail?.query ?? turn.toolUses[i].input.query ?? "",
          doc_titles: (detail?.hits ?? []).map((h) => h.title ?? "source"),
        });
      }
    }

    // ask_user → pause
    const askIdx = results.findIndex((r) => r.ask);
    if (askIdx >= 0) {
      const ask = results[askIdx].ask!;
      // A clarification is shown to the user and PAUSES the run, so there is no later gate
      // that could catch it. If it came back in Chinese, don't ask it — drop the pause and
      // push the model to continue in English instead of stranding the user on a question
      // they cannot read.
      const askCjk = findCJK(`${ask.question} ${(ask.options ?? []).join(" ")}`);
      if (askCjk.length) {
        recordAgentGap({
          gapType: "non_english_output", runId, question: deps.question ?? "",
          companyId: ctx.companyId, detail: `ask_user in non-English: ${askCjk.join(" ")}`,
          toolsUsed: [...toolsUsed], iterations: iter + 1, model: lastModel,
        });
        messages.push(assistantTurn(turn));
        messages.push(toolResultsTurn(turn.toolUses, results));
        messages.push({ role: "user", content: [{ text:
          `Your clarifying question was not in English. The user reads ENGLISH ONLY. ` +
          `Either ask it again in English, or proceed with your best assumption and state it in the answer.` }] });
        continue;
      }
      await journal.append(runId, "clarification", { question: ask.question, options: ask.options ?? null });
      await journal.setStatus(runId, "awaiting_user");
      return { status: "awaiting_user" };
    }

    // final_answer → verify + accept
    const finalIdx = results.findIndex((r) => r.final);
    if (finalIdx >= 0) {
      const final = results[finalIdx].final!;
      const v = verifyFinal(final, ctx);
      await journal.append(runId, "verification", { checks: v.checks, pass: v.pass, unproven: v.unproven });

      /* Retain the draft BEFORE deciding what to do with it — whatever happens next, this is the
         best answer the model has produced, and it must never be silently dropped. */
      lastDraft = { final, unproven: v.unproven };

      // Only retry while there is room to land the re-answer. Retrying at iteration 16 of 18 is
      // how a verified-but-imperfect answer became no answer at all.
      if (!v.pass && !verifyRetried && iter < budgets.maxIters - RETRY_RESERVE) {
        // ONE continuation with the specific failures as feedback (post-data). Both guards
        // can fail at once, so build the feedback from whichever tripped.
        verifyRetried = true;
        const feedback: string[] = [];
        if (v.unproven.length) {
          feedback.push(
            `These figures in your narrative are not grounded in any tool result: ${v.unproven.join(", ")}. ` +
            `Every ₹/%/ratio must come from a tool result — re-check via a tool or remove it.`,
          );
        }
        if (v.cjk.length) {
          feedback.push(
            `You wrote non-English characters (${v.cjk.join(" ")}). The user reads ENGLISH ONLY. ` +
            `Rewrite the narrative, observation, follow-ups and chart titles entirely in English. ` +
            `Keep the same figures and analysis — only the language changes.`,
          );
        }
        messages.push(assistantTurn(turn));
        messages.push(toolResultsTurn(turn.toolUses, results));
        // Pin the continuation to final_answer. The retry is not an invitation to resume
        // researching: a run that wandered back into get_voucher here never re-answered at all.
        messages.push({ role: "user", content: [{ text:
          `${feedback.join(" ")} Now respond with a final_answer tool call and NOTHING else — ` +
          `do not call any other tool. If a figure cannot be grounded, drop that figure and keep the rest.` }] });
        continue;
      }

      // Language is a HARD gate, unlike the figure guard. An ungrounded figure can be
      // salvaged (strip the number, keep the prose); Chinese prose cannot — stripping it
      // leaves rubble, and shipping it is unacceptable. So if it survives the retry we fail
      // the run honestly rather than show it.
      if (v.cjk.length) {
        await journal.append(runId, "run_failed", {
          reason: "model kept answering in a non-English language after one correction",
          sample: v.cjk.join(" "),
        });
        await journal.finish(runId, "failed", null);
        recordAgentGap({
          gapType: "non_english_output", runId, question: deps.question ?? "",
          companyId: ctx.companyId, detail: `persisted after retry: ${v.cjk.join(" ")}`,
          toolsUsed: [...toolsUsed], iterations: iter + 1, model: lastModel,
        });
        return { status: "failed" };
      }

      // accept: salvage any residual ungrounded figures (never emit a fabricated number),
      // bind charts deterministically from the registered tables.
      // stripRefs BEFORE salvage/guard so what we verify is exactly what we show. It removes
      // only "(c1)"/"(table t7)" citations — never digits — so the guard is unaffected.
      const rawNarr = stripRefs(typeof final.narrative === "string" ? final.narrative : "");
      const narrative = v.pass
        ? rawNarr
        : (salvageProse(rawNarr, ctx.pool) || rawNarr ||
           "I could not produce a fully grounded answer for this question from the available data.");
      const chartSpecs = Array.isArray(final.charts) ? (final.charts as unknown as ChartSpec[]) : [];
      const charts = bindCharts(chartSpecs, ctx.tables);
      const uncovered = Array.isArray(final.uncovered) ? final.uncovered : [];
      const followUps = Array.isArray(final.follow_ups) ? final.follow_ups.filter((s) => typeof s === "string" && s.trim()).map((s) => stripRefs(s)).slice(0, 3) : [];
      // the proactive observation may quote figures → run it through the guard; drop if
      // it can't be grounded (never surface a fabricated "one more thing").
      const observation = typeof final.observation === "string" && final.observation.trim()
        ? (salvageProse(stripRefs(final.observation), ctx.pool) || "")
        : "";
      await journal.append(runId, "answer_delta", { markdown: narrative });
      await journal.append(runId, "run_completed", {
        figures: ctx.cells.all(), charts, uncovered, observation, follow_ups: followUps,
        guarded: !v.pass ? v.unproven : [],
        usage: { ...usage.total(), byModel: usage.summary() },
      });
      await journal.finish(runId, "completed", { ...final, narrative, charts, observation, follow_ups: followUps });

      // Shortfall telemetry (C4). A run can complete AND still have fallen short — these are
      // the two ways that happens, and both are roadmap signal:
      const gapBase = {
        runId, question: deps.question ?? "", companyId: ctx.companyId,
        toolsUsed: [...toolsUsed], iterations: iter + 1, model: lastModel,
      };
      if (uncovered.length) {
        // the model itself declared aspects it could not cover → a capability request
        recordAgentGap({ ...gapBase, gapType: "uncovered_aspect", detail: uncovered.join(" | ") });
      }
      if (!v.pass) {
        // the guard stripped ungrounded figures. Most important signal here: the model
        // TRIED to state a number it could not source, so something is missing or unclear.
        recordAgentGap({ ...gapBase, gapType: "figure_guard_stripped", detail: v.unproven.join(", ") });
      }
      return { status: "completed", final };
    }

    // normal turn: append assistant + toolResults, iterate
    messages.push(assistantTurn(turn));
    messages.push(toolResultsTurn(turn.toolUses, results, budgetNote(iter, budgets.maxIters, turn.stopReason)));
  }

  return forceFinish(runId, deps, "iteration budget reached", usage, lastDraft);
}

/* ── helpers ─────────────────────────────────────────────────────── */

function assistantTurn(turn: Awaited<ReturnType<typeof streamConverse>>): Message {
  const content: unknown[] = [];
  if (turn.text.trim()) content.push({ text: turn.text });
  for (const tu of turn.toolUses) content.push({ toolUse: { toolUseId: tu.toolUseId, name: tu.name, input: tu.input } });
  return { role: "assistant", content: content as Message["content"] };
}

function toolResultsTurn(
  toolUses: ToolUse[],
  results: Awaited<ReturnType<typeof executeTool>>[],
  note?: string,
): Message {
  const content: unknown[] = toolUses.map((tu, i) => ({
    toolResult: {
      toolUseId: tu.toolUseId,
      content: [{ json: results[i].model }],
      status: results[i].isError ? "error" : "success",
    },
  }));
  if (note) content.push({ text: note });
  return { role: "user", content: content as Message["content"] };
}

/* The prompt tells the model "if you are running low on calls, ANSWER with what you have" — which
   was unactionable advice, because nothing ever told it how many calls remained. A hard cap you
   cannot see is friction; one you can plan against is just information. Kept quiet until the cap
   is actually near, so ordinary turns don't carry noise. Also carries a truncation warning, which
   is the only signal the model gets that its previous reply was cut off. */
function budgetNote(iter: number, maxIters: number, stopReason: string): string | undefined {
  const left = maxIters - 1 - iter;
  const truncated = stopReason === "max_tokens"
    ? "Your previous reply hit the output length limit and was cut off — keep replies short. "
    : "";
  if (left > BUDGET_WARN_AT) return truncated || undefined;
  if (left <= 1) {
    return `${truncated}BUDGET: this is your LAST tool-call round. Call final_answer NOW with what you already have, ` +
      `and list anything you could not cover in 'uncovered'. A clear partial answer is the goal.`;
  }
  return `${truncated}BUDGET: ${left} tool-call round(s) left before the run is cut off. ` +
    `Stop gathering and call final_answer while you still can if you have enough to be useful.`;
}

interface Check { name: string; ok: boolean }

/** Every model-authored, user-visible string in a final_answer. Anything added here is
 *  automatically covered by the English guard below. */
function userVisibleStrings(final: FinalAnswer): string[] {
  const out: string[] = [];
  if (typeof final.narrative === "string") out.push(stripRefs(final.narrative));
  if (typeof final.observation === "string") out.push(final.observation);
  if (Array.isArray(final.follow_ups)) out.push(...final.follow_ups.filter((s): s is string => typeof s === "string"));
  if (Array.isArray(final.charts)) {
    for (const ch of final.charts as Array<Record<string, unknown>>) {
      if (typeof ch?.title === "string") out.push(ch.title);
    }
  }
  return out;
}

function verifyFinal(
  final: FinalAnswer,
  ctx: ToolContext,
): { pass: boolean; checks: Check[]; unproven: string[]; cjk: string[] } {
  // Deterministic figure guard (D1): every ₹/%/ratio/count in the narrative must trace
  // to a number the model saw in a tool result (ctx.pool). Ungrounded figures fail the
  // answer → one continuation, then salvage. Full guard is ON on every path.
  const narrative = typeof final.narrative === "string" ? final.narrative : "";
  const unproven = narrative.trim() ? validateFigures(narrative, ctx.pool, true) : [];
  // English guard: both models in the chain are Chinese-origin and do occasionally emit
  // Chinese prose. Checked across EVERY user-visible string, not just the narrative — a
  // Chinese follow-up chip or chart title is just as wrong as a Chinese answer.
  const cjk = [...new Set(userVisibleStrings(final).flatMap((s) => findCJK(s)))].slice(0, 12);
  // model output shapes are untrusted — coerce arrays defensively (a non-array `aspects`
  // must never crash the run).
  const aspects = Array.isArray(final.aspects) ? final.aspects : [];
  const checks: Check[] = [
    { name: "narrative_present", ok: narrative.trim().length > 0 },
    { name: "aspects_consistent", ok: aspects.every((a) => a?.answered || !Array.isArray(a?.figures) || a.figures.length === 0) },
    { name: "figures_grounded", ok: unproven.length === 0 },
    { name: "english_only", ok: cjk.length === 0 },
  ];
  return { pass: checks.every((c) => c.ok), checks, unproven, cjk };
}

async function forceFinish(
  runId: string,
  deps: LoopDeps,
  reason: string,
  usage?: UsageAcc,
  draft?: { final: FinalAnswer; unproven: string[] },
): Promise<LoopOutcome> {
  const cells = deps.ctx.cells.all();
  /* USER-FACING COPY NEVER NAMES THE INTERNAL REASON. "iteration budget reached" is a fact about
     our loop, not about the user's books: it reads as a product defect, and there is nothing they
     can do with it. The precise reason still goes to the journal event, to `uncovered` (which
     drives the admin Runs "partial" filter) and to gap telemetry — where an engineer needs it. */
  const stopped = reason === "stopped by user";
  const lead = stopped ? "Stopped early — here's what I'd gathered so far" : "Here's what I found before I had to stop";
  /* Present each cell the way the rest of the product does: formatted by unit, and — for a
     derived cell — with the arithmetic that produced it. The old version interpolated the RAW
     value, which is how a user came to be shown "Monthly burn rate: 178.33669637051355": a
     dimensionless ratio, at float precision, with a rupees-per-month name. Showing the
     formula makes a mislabelled derive self-evident instead of authoritative. */
  const fmt = (c: (typeof cells)[number]): string => {
    const { display } = formatDerived(c.value, c.unit);
    const formula = typeof c.source?.formula === "string" ? c.source.formula : "";
    return formula ? `${c.label}: ${display} (${formula})` : `${c.label}: ${display}`;
  };
  /* If the model DID write an answer that verification rejected, that prose is the best thing we
     have — strip the figures that could not be grounded and show the rest, exactly as the accept
     path does. Binning a whole analysis over one unsourceable number, and replacing it with a
     one-line apology, was the single worst outcome this loop could produce. */
  const salvaged = draft
    ? salvageProse(stripRefs(typeof draft.final.narrative === "string" ? draft.final.narrative : ""), deps.ctx.pool)
    : "";
  const cellLine = cells.length ? `${lead}: ` + cells.map(fmt).join("; ") + "." : "";
  // Honest that it is partial, without explaining our plumbing, and always with a way forward.
  const tail = stopped
    ? "_Stopped at your request._"
    : "_That's as far as I got on this one — ask a follow-up and I'll dig deeper._";
  const nothing = stopped
    ? "Stopped before I could gather anything — ask again when ready."
    : "I couldn't pin this one down from your books. Narrowing the question usually helps — try naming a specific period, account or party.";
  const narrative = salvaged ? `${salvaged}\n\n${tail}` : cellLine || nothing;

  const charts = draft ? bindCharts((Array.isArray(draft.final.charts) ? draft.final.charts : []) as unknown as ChartSpec[], deps.ctx.tables) : [];
  const followUps = draft && Array.isArray(draft.final.follow_ups)
    ? draft.final.follow_ups.filter((s) => typeof s === "string" && s.trim()).map((s) => stripRefs(s)).slice(0, 3)
    : [];

  await deps.journal.append(runId, "answer_delta", { markdown: narrative });
  await deps.journal.append(runId, "run_completed", {
    figures: cells, charts, uncovered: [`Incomplete: ${reason}`],
    observation: "", follow_ups: followUps,
    // Without this the client cannot know the guard stripped anything, so its trace panel
    // claimed "Every figure traced to source" on a run that had just failed verification.
    guarded: draft?.unproven ?? [],
    usage: usage ? { ...usage.total(), byModel: usage.summary() } : undefined,
  });
  await deps.journal.finish(runId, "completed", { narrative, charts, follow_ups: followUps, uncovered: [`Incomplete: ${reason}`] });
  // An honest partial is still a shortfall. "stopped by user" is usually a latency
  // complaint, so it gets its own type rather than being lumped in with budget breaches.
  recordAgentGap({
    gapType: stopped ? "stopped_early" : "incomplete_run",
    runId, question: deps.question ?? "", companyId: deps.ctx.companyId, detail: reason,
  });
  return { status: "completed" };
}
