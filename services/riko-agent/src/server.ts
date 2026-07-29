/* riko-agent HTTP surface (AGENTIC-CHAT-ARCHITECTURE §13.3).
     POST /internal/runs           app→service loopback (X-Agent-Key), creates a run
     GET  /agent/runs/:id/events   SSE: replay from Last-Event-ID then live
     POST /agent/runs/:id/reply    answer an ask_user clarification, resume
     GET  /agent/runs/:id          final state for thread restore
   Browser endpoints authenticate with the short-lived HMAC run token (or the dev key).
   company_id is resolved by the app and stored on the run — never model-supplied. */

import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import { loadConfig } from "./config";
import { loadSecretsIntoEnv } from "./secrets";
import { assertResidencySafe } from "./registry";
import { makePool, makeRunTool } from "./db";
import { Journal } from "./journal";
import { ThreadStore } from "./threads";
import type { TurnPayload } from "./snapshot";
import { CellPool } from "./cells";
import { TableRegistry } from "./tables";
import { emptyPools } from "./provenance";
import { makeBedrock } from "./bedrock";
import { makeKbClient } from "./kb";
import { runLoop, type LoopDeps } from "./loop";
import { buildSystemPrompt } from "./prompt";
import { mintRunToken, verifyRunToken } from "./token";
import { sanitizeAttachments, renderAttachments, type AttachmentInput } from "./attachments";
import type { Message } from "@aws-sdk/client-bedrock-runtime";
import type { ToolContext } from "./tools/execute";

/* Secrets BEFORE config: loadConfig() fails fast on missing env, so the blob has to be in
   process.env by then. Top-level await — the bundle is ESM (esbuild --format=esm). A
   Secrets Manager failure is fatal on purpose (see secrets.ts). */
const filledFromSecrets = await loadSecretsIntoEnv();
if (filledFromSecrets.length) {
  // Names only — never log secret values.
  console.log(`[secrets] loaded ${filledFromSecrets.length} key(s) from APP_SECRETS_ARN: ${filledFromSecrets.join(", ")}`);
}

const cfg = loadConfig();
const pool = makePool(cfg.databaseUrl);
const journal = new Journal(pool);
const threads = new ThreadStore(pool);
const bedrock = makeBedrock(cfg.region);
const kb = makeKbClient({ knowledgeBaseId: cfg.kbId, region: cfg.region });
const today = () => new Date().toISOString().slice(0, 10);

// paused runs (ask_user) keep their transcript in-process for resume (P1; journal-based
// resume across restart is a P5 item).
const paused = new Map<string, { messages: Message[]; deps: LoopDeps }>();
// runs the user asked to stop — the loop checks membership each iteration (shouldStop).
const aborts = new Set<string>();

const app = new Hono();

// CORS for the browser's direct SSE/reply/state calls (A9 — SSE bypasses the app
// server). In prod the app + /agent/ share an origin via nginx, so this is a no-op;
// in dev the Next app (:3000) and the service (:8787) differ. AGENT_CORS_ORIGINS is a
// comma-separated allowlist ("*" in dev). Internal loopback endpoints are same-process.
const corsOrigins = (process.env.AGENT_CORS_ORIGINS ?? "*").split(",").map((s) => s.trim());
app.use(
  "/agent/*",
  cors({
    origin: corsOrigins.includes("*") ? "*" : corsOrigins,
    allowHeaders: ["Content-Type", "Authorization", "Last-Event-ID", "X-Dev-Key"],
    allowMethods: ["GET", "POST", "OPTIONS"],
  }),
);

app.get("/health", (c) => c.json({ ok: true }));

/* ── app→service: create a run (loopback only, shared-key) ─────────── */
app.post("/internal/runs", async (c) => {
  if (c.req.header("X-Agent-Key") !== cfg.internalKey) return c.json({ error: "forbidden" }, 403);
  const body = await c.req.json<{ threadId: string; companyId: number; userId: string; question: string; model?: string; attachments?: unknown }>();
  if (!body?.question || !body?.companyId) return c.json({ error: "bad request" }, 400);

  // Files the user attached in the thread (OCR'd app-side). Coerced + bounded here since
  // it crosses the app→service boundary. Seeded into the first user turn (§launch).
  const attachments = sanitizeAttachments(body.attachments);

  // optional per-run orchestrator override (eval/bake-off) — residency-linted.
  let modelOverride: string | undefined;
  if (body.model) {
    try { assertResidencySafe(body.model); modelOverride = body.model; }
    catch (e) { return c.json({ error: (e as Error).message }, 400); }
  }

  // Hoisted: the thread id identifies the run AND is the key for loading conversation history.
  const threadId = body.threadId ?? runId0();
  const runId = await journal.createRun({
    threadId, companyId: body.companyId, userId: body.userId ?? "unknown", question: body.question,
  });
  const exp = Math.floor(Date.now() / 1000) + 600; // 10 min
  const runToken = mintRunToken(runId, exp, cfg.tokenSecret);

  void launch(runId, threadId, { userId: body.userId ?? "unknown", companyId: body.companyId }, body.question, modelOverride, attachments);
  return c.json({ runId, runToken });
});

function runId0() { return "thread-" + Math.floor(Date.now()).toString(36); }

/* ── app→service: chat threads (loopback only, shared-key) ───────────
   Tenancy: (userId, companyId) arrive from the APP, which resolved them from the Cognito id
   token and the user's real company membership — the browser never reaches these endpoints
   and never supplies an owner. Every store method re-scopes by that pair in SQL, so a
   guessed thread id returns nothing rather than someone else's transcript. */

/** Shared-key gate + the owner the app vouched for. Null → the request is rejected. */
function internalOwner(c: {
  req: { header: (k: string) => string | undefined; query: (k: string) => string | undefined };
}): { userId: string; companyId: number } | null {
  if (c.req.header("X-Agent-Key") !== cfg.internalKey) return null;
  const userId = c.req.query("userId");
  const companyId = Number(c.req.query("companyId"));
  if (!userId || !Number.isFinite(companyId)) return null;
  return { userId, companyId };
}

// list — one page of the sidebar (20 by default), optional title search
app.get("/internal/threads", async (c) => {
  const owner = internalOwner(c);
  if (!owner) return c.json({ error: "forbidden" }, 403);
  const page = await threads.listThreads(owner, {
    limit: Number(c.req.query("limit")) || undefined,
    cursor: c.req.query("cursor"),
    q: c.req.query("q"),
  });
  return c.json(page);
});

// turns — newest-first page of one thread, plus its open run (if any) for reattach
app.get("/internal/threads/:id/turns", async (c) => {
  const owner = internalOwner(c);
  if (!owner) return c.json({ error: "forbidden" }, 403);
  const threadId = c.req.param("id");
  const res = await threads.getTurns(threadId, owner, {
    limit: Number(c.req.query("limit")) || undefined,
    beforeSeq: c.req.query("beforeSeq") ? Number(c.req.query("beforeSeq")) : null,
  });
  if (!res) return c.json({ error: "not found" }, 404);

  /* An in-flight run gets a FRESHLY minted token here rather than the client reusing the
     one from run creation, which expires after 10 minutes. This is what lets a reload
     reattach to a live run instead of starting a second, separately billed one. Safe to mint:
     getTurns already proved this thread belongs to the caller's (userId, companyId). */
  const open = await threads.openRun(threadId, owner);
  const openRun = open
    ? { ...open, runToken: mintRunToken(open.id, Math.floor(Date.now() / 1000) + 600, cfg.tokenSecret) }
    : null;
  return c.json({ ...res, openRun });
});

// append a turn the AGENT did not produce (legacy brain answers, procedure launches, OCR
// uploads, and the one-time import of a user's localStorage history). Agent turns are
// written by the service itself — see launch()/persistAnswer.
app.post("/internal/threads/:id/turns", async (c) => {
  const owner = internalOwner(c);
  if (!owner) return c.json({ error: "forbidden" }, 403);
  const threadId = c.req.param("id");
  const body = await c.req.json<{ role?: string; payload?: TurnPayload; title?: string; clientId?: string }>();
  const role = body?.role === "assistant" ? "assistant" : body?.role === "user" ? "user" : null;
  if (!role || !body?.payload || typeof body.payload !== "object") {
    return c.json({ error: "bad request" }, 400);
  }
  // Creates the thread on its first turn (an imported thread has no run to create it), and
  // returns false when the id belongs to someone else.
  const ok = await threads.upsertThread(threadId, owner, body.title);
  if (!ok) return c.json({ error: "not found" }, 404);
  const seq = await threads.appendTurn(threadId, role, body.payload, null, body.clientId ?? null);
  return c.json({ seq });
});

// rename / pin / soft-delete
app.patch("/internal/threads/:id", async (c) => {
  const owner = internalOwner(c);
  if (!owner) return c.json({ error: "forbidden" }, 403);
  const body = await c.req.json<{ title?: string; pinned?: boolean; deleted?: boolean }>();
  const ok = await threads.patchThread(c.req.param("id"), owner, body ?? {});
  return ok ? c.json({ ok: true }) : c.json({ error: "not found" }, 404);
});

/* ── build ctx + kick off the loop ────────────────────────────────── */
async function launch(runId: string, threadId: string, owner: { userId: string; companyId: number }, question: string, modelOverride?: string, attachments: AttachmentInput[] = []): Promise<void> {
  const { companyId } = owner;
  /* Durable transcript (CHAT-HISTORY-PERSISTENCE-PLAN §4.1). The SERVICE writes both turns,
     not the browser: `void launch(...)` below detaches this loop from the SSE stream, so the
     run finishes even if the tab closes — and the answer is therefore recorded even then.
     A browser-side write would lose exactly those answers.

     False means the thread id exists but belongs to another (user, company): never append to
     it, and never record an answer into it either. Best-effort throughout — a transcript
     write must never stop or fail a run. */
  let persistTurns = false;
  try {
    persistTurns = await threads.recordQuestion(
      threadId, owner, question,
      attachments.map((a) => ({ fileName: a.fileName, documentType: a.documentType })),
    );
    if (!persistTurns) {
      console.error(`run ${runId}: thread ${threadId} is not owned by user ${owner.userId}/company ${companyId} — not persisting turns`);
    }
  } catch (e) {
    console.error(`run ${runId}: could not record question for thread ${threadId}:`, (e as Error).message);
  }

  const ctx: ToolContext = {
    companyId,
    runTool: makeRunTool(pool, companyId),
    cells: new CellPool(),
    tables: new TableRegistry(),
    pool: emptyPools(),
    today: today(),
    searchKnowledge: (query: string) => kb.search(query),
  };
  const deps: LoopDeps = {
    client: bedrock, journal, ctx, cfg: cfg.registry, modelOverride,
    system: buildSystemPrompt({ today: today(), booksThrough: cfg.booksThrough }),
    shouldStop: () => aborts.has(runId),
    question, // carried for gap telemetry only (C4)
  };
  await journal.append(runId, "run_started", {
    question, company_id: companyId,
    attachments: attachments.map((a) => a.fileName), // fileNames only — observability, not the payload
  });
  // Seed the attachment context into the FIRST user turn (before the question) so the
  // model reads the uploaded document(s), then the ask. Lives in `messages`, so it also
  // survives an ask_user pause/resume (the paused transcript is reused verbatim).
  const attachBlock = renderAttachments(attachments);
  const userText = attachBlock ? `${attachBlock}\n\n---\n\nUser's question: ${question}` : question;

  /* Conversation context. Without this every run began with only the current question, so a
     follow-up like "and in fy 21-22?" had nothing to attach to and got answered as a fresh,
     generic ask. Prior (question, answer) pairs are replayed as plain turns — the tool
     transcript deliberately is NOT, to keep input tokens bounded.
     Best-effort: a history read must never stop a run starting. */
  const history: Message[] = [];
  try {
    for (const t of await journal.recentTurns(threadId)) {
      history.push({ role: "user", content: [{ text: t.question }] });
      history.push({ role: "assistant", content: [{ text: t.answer }] });
    }
  } catch (e) {
    console.error(`run ${runId}: could not load thread history for ${threadId}:`, (e as Error).message);
  }
  const messages: Message[] = [...history, { role: "user", content: [{ text: userText }] }];
  try {
    const outcome = await runLoop(runId, messages, deps);
    if (outcome.status === "awaiting_user") paused.set(runId, { messages, deps });
    // A paused run has no answer yet — its turn is written when the reply resumes it.
    else if (persistTurns) await persistAnswer(runId);
  } catch (e) {
    // a single run must never take down the process (all other runs share it).
    console.error(`run ${runId} crashed:`, e);
    try {
      await journal.append(runId, "run_failed", { reason: (e as Error).message });
      await journal.finish(runId, "failed", null);
    } catch { /* journal write failed too — swallow, process stays up */ }
    // Record the failure as a turn too: a crashed run must read as a failed answer in the
    // transcript, not as a question the user asked and we silently never answered.
    if (persistTurns) await persistAnswer(runId);
  } finally {
    aborts.delete(runId);
  }
}

/**
 * Write the assistant turn for a finished run, reduced from the run's own journaled events.
 *
 * Reads the STORED events rather than the loop's in-memory state so the persisted turn is
 * byte-identical to what an SSE replay would render (journal.capPayload already trimmed each
 * table to the 200 rows the card displays).
 *
 * Re-verifies ownership: this is reachable from a resumed clarification and from boot
 * reconciliation, neither of which saw the upsert's verdict.
 *
 * Best-effort by contract — the user already has their answer over SSE; a transcript write
 * failing must never surface as a run failure.
 */
async function persistAnswer(runId: string, status?: "interrupted"): Promise<void> {
  try {
    const run = await journal.getRun(runId);
    if (!run) return;
    const owner = { userId: run.user_id, companyId: Number(run.company_id) };
    if (!(await threads.ownsThread(run.thread_id, owner))) return;
    const events = await journal.eventsSince(runId, -1);
    const started = run.started_at ? Date.parse(run.started_at) : NaN;
    const finished = run.finished_at ? Date.parse(run.finished_at) : Date.now();
    const elapsedMs = Number.isFinite(started) ? Math.max(0, finished - started) : undefined;
    await threads.recordAnswer(run.thread_id, runId, events, { status, elapsedMs });
  } catch (e) {
    console.error(`run ${runId}: could not record answer turn:`, (e as Error).message);
  }
}

/* ── auth helper for browser endpoints ────────────────────────────── */
function authRun(c: { req: { param: (k: string) => string; query: (k: string) => string | undefined; header: (k: string) => string | undefined } }): string | null {
  const runId = c.req.param("id");
  const dev = c.req.query("devKey") ?? c.req.header("X-Dev-Key");
  if (cfg.devKey && dev === cfg.devKey) return runId;
  const token = c.req.query("token") ?? c.req.header("Authorization")?.replace(/^Bearer /, "");
  if (!token) return null;
  const tokRun = verifyRunToken(token, cfg.tokenSecret);
  return tokRun === runId ? runId : null;
}

/* ── SSE: replay then live ─────────────────────────────────────────── */
app.get("/agent/runs/:id/events", async (c) => {
  const runId = authRun(c);
  if (!runId) return c.json({ error: "unauthorized" }, 401);

  const lastId = Number(c.req.header("Last-Event-ID") ?? c.req.query("lastEventId") ?? "-1");

  return streamSSE(c, async (stream) => {
    // subscribe FIRST into a buffer so nothing emitted during replay is lost.
    const buffer: { seq: number; type: string; payload: unknown }[] = [];
    let live = (e: { seq: number; type: string; payload: unknown }) => { buffer.push(e); };
    const unsub = journal.subscribe(runId, (e) => live(e));

    let maxSent = lastId;
    const send = async (e: { seq: number; type: string; payload: unknown }) => {
      if (e.seq <= maxSent) return;
      maxSent = e.seq;
      await stream.writeSSE({ id: String(e.seq), event: e.type, data: JSON.stringify(e.payload) });
    };

    // replay persisted history
    for (const e of await journal.eventsSince(runId, lastId)) await send(e);
    // flush anything buffered during replay
    for (const e of buffer) await send(e);

    const run = await journal.getRun(runId);
    if (run && (run.status === "completed" || run.status === "failed")) { unsub(); return; }

    // stream live to completion
    await new Promise<void>((resolve) => {
      live = (e) => {
        void send(e).then(() => {
          if (e.type === "run_completed" || e.type === "run_failed") { unsub(); resolve(); }
        });
      };
      stream.onAbort(() => { unsub(); resolve(); });
    });
  });
});

/* ── reply to an ask_user pause ───────────────────────────────────── */
app.post("/agent/runs/:id/reply", async (c) => {
  const runId = authRun(c);
  if (!runId) return c.json({ error: "unauthorized" }, 401);
  const { answer } = await c.req.json<{ answer: string }>();
  const p = paused.get(runId);
  if (!p) return c.json({ error: "not awaiting reply" }, 409);
  paused.delete(runId);
  await journal.setStatus(runId, "running");
  p.messages.push({ role: "user", content: [{ text: answer }] });
  void (async () => {
    const outcome = await runLoop(runId, p.messages, p.deps);
    if (outcome.status === "awaiting_user") paused.set(runId, p);
    // Resumed to a real end → the transcript gets its answer now. persistAnswer re-checks
    // ownership itself, since this path never saw launch()'s verdict.
    else await persistAnswer(runId);
  })();
  return c.json({ ok: true });
});

/* ── stop a running run (user-initiated) ──────────────────────────── */
app.post("/agent/runs/:id/stop", async (c) => {
  const runId = authRun(c);
  if (!runId) return c.json({ error: "unauthorized" }, 401);
  aborts.add(runId); // the loop's shouldStop() sees this and force-finishes with the partial
  return c.json({ ok: true });
});

/* ── final state ──────────────────────────────────────────────────── */
app.get("/agent/runs/:id", async (c) => {
  const runId = authRun(c);
  if (!runId) return c.json({ error: "unauthorized" }, 401);
  const run = await journal.getRun(runId);
  if (!run) return c.json({ error: "not found" }, 404);
  return c.json(run);
});

// Backstop: never let an stray rejection/exception from one run exit the process.
process.on("unhandledRejection", (r) => console.error("unhandledRejection:", r));
process.on("uncaughtException", (e) => console.error("uncaughtException:", e));

const port = cfg.port;
// Boot reconciliation: clean-fail any run orphaned by a previous crash (chaos safety).
journal.reconcileOrphans()
  .then(async (ids) => {
    if (!ids.length) return;
    console.log(`reconciled ${ids.length} orphaned run(s) → failed`);
    // Each orphan also gets an `interrupted` turn, so a thread killed by a deploy reads
    // honestly ("interrupted — re-ask") instead of leaving a question with nothing under it.
    for (const id of ids) await persistAnswer(id, "interrupted");
  })
  .catch((e) => console.error("orphan reconciliation failed:", e));

serve({ fetch: app.fetch, port });
console.log(`riko-agent listening on :${port} (region ${cfg.region}, orchestrator ${cfg.registry.orchestrator})`);

export { app };
