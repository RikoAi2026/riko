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
import { CellPool } from "./cells";
import { TableRegistry } from "./tables";
import { emptyPools } from "./provenance";
import { makeBedrock } from "./bedrock";
import { makeKbClient } from "./kb";
import { runLoop, DEFAULT_BUDGETS, type LoopDeps } from "./loop";
import { buildSystemPrompt, SYSTEM_PROMPT_TEMPLATE } from "./prompt";
import { RegistryStore, type RegistryKind } from "./registry-store";
import { buildSeed } from "./registry-seed";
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
const bedrock = makeBedrock(cfg.region);
const kb = makeKbClient({ knowledgeBaseId: cfg.kbId, region: cfg.region });
const today = () => new Date().toISOString().slice(0, 10);

/* The registry: DB-backed prompt / tool steering / pricing / tunables, editable from the
   admin console with no redeploy. Seeded from code on first boot, authoritative thereafter.
   A failure here is FATAL BY DESIGN — booting with code defaults while looking healthy is
   exactly the silent-stale-baseline failure that cost prod weeks (see registry-store.ts). */
const registry = new RegistryStore(pool);
try {
  const snap = await registry.init(buildSeed(SYSTEM_PROMPT_TEMPLATE));
  const n = Object.values(snap.by).reduce((a, m) => a + Object.keys(m).length, 0);
  console.log(`[registry] loaded ${n} item(s), generatedAt=${snap.generatedAt}`);
} catch (e) {
  console.error("[registry] FATAL: could not load agent.registry —", (e as Error).message);
  console.error("Refusing to start rather than serve stale/default content. Run migration 005.");
  process.exit(1);
}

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

app.get("/health", (c) => {
  // `stale` is surfaced, never hidden — a registry that silently stopped refreshing is the
  // failure mode this whole design exists to avoid.
  const s = registry.snapshot();
  return c.json({ ok: true, registry: { generatedAt: s.generatedAt, stale: s.stale } });
});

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

  void launch(runId, threadId, body.companyId, body.question, modelOverride, attachments);
  return c.json({ runId, runToken });
});

function runId0() { return "thread-" + Math.floor(Date.now()).toString(36); }

/* ── admin registry (loopback only, shared key) ──────────────────────────────
   The Next app is DB-free, so the admin console reaches the registry through here.
   Same X-Agent-Key gate as run creation; the ADMIN identity is established by the Next
   route (requireAdmin) and passed as `actor` for the audit trail. */
const KINDS = new Set(["prompt", "tool", "pricing", "config"]);
const isKind = (k: string): k is RegistryKind => KINDS.has(k);

app.get("/internal/registry", async (c) => {
  if (c.req.header("X-Agent-Key") !== cfg.internalKey) return c.json({ error: "forbidden" }, 403);
  const kind = c.req.query("kind");
  if (kind && !isKind(kind)) return c.json({ error: `unknown kind '${kind}'` }, 400);
  const snap = registry.snapshot();
  return c.json({
    items: await registry.list(kind as RegistryKind | undefined),
    generatedAt: snap.generatedAt,
    stale: snap.stale,
  });
});

app.get("/internal/registry/audit", async (c) => {
  if (c.req.header("X-Agent-Key") !== cfg.internalKey) return c.json({ error: "forbidden" }, 403);
  const kind = c.req.query("kind"); const key = c.req.query("key");
  if (!kind || !isKind(kind) || !key) return c.json({ error: "kind and key required" }, 400);
  return c.json({ audit: await registry.auditFor(kind, key) });
});

app.post("/internal/registry", async (c) => {
  if (c.req.header("X-Agent-Key") !== cfg.internalKey) return c.json({ error: "forbidden" }, 403);
  const b = await c.req.json<{ kind: string; key: string; value?: Record<string, unknown>; active?: boolean; actor?: string; notes?: string }>();
  if (!b?.kind || !isKind(b.kind) || !b.key) return c.json({ error: "kind and key required" }, 400);
  const actor = b.actor ?? "unknown-admin";
  try {
    if (typeof b.active === "boolean") {
      await registry.setActive(b.kind, b.key, b.active, actor);
    } else if (b.value && typeof b.value === "object") {
      await registry.update(b.kind, b.key, b.value, actor, b.notes);
    } else {
      return c.json({ error: "supply either `value` (update) or `active` (toggle)" }, 400);
    }
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  const snap = registry.snapshot();
  return c.json({ ok: true, generatedAt: snap.generatedAt });
});

/* ── admin: run inspection (loopback only, shared key) ───────────────────────
   Read-only. Powers /admin → Agent → Runs. Payloads contain real customer financial data,
   so this sits behind the same internal key and the Next route's platform-admin gate. */
app.get("/internal/runs/recent", async (c) => {
  if (c.req.header("X-Agent-Key") !== cfg.internalKey) return c.json({ error: "forbidden" }, 403);
  const limit = Number(c.req.query("limit") ?? 50);
  const filter = c.req.query("filter") ?? "all";
  const [runs, stats] = await Promise.all([
    journal.recentRuns({ limit, filter }),
    journal.runStats(),
  ]);
  return c.json({ runs, stats });
});

app.get("/internal/runs/:id/trace", async (c) => {
  if (c.req.header("X-Agent-Key") !== cfg.internalKey) return c.json({ error: "forbidden" }, 403);
  const { run, events } = await journal.runTrace(c.req.param("id"));
  if (!run) return c.json({ error: "run not found" }, 404);
  return c.json({ run, events });
});

/** Force a reload now ("apply changes"). Throws to the admin on failure — deliberately not
 *  fail-silent, so a broken registry is visible instead of quietly ignored. */
app.post("/internal/registry/reload", async (c) => {
  if (c.req.header("X-Agent-Key") !== cfg.internalKey) return c.json({ error: "forbidden" }, 403);
  try {
    const snap = await registry.refreshNow();
    return c.json({ ok: true, generatedAt: snap.generatedAt });
  } catch (e) {
    return c.json({ ok: false, error: (e as Error).message }, 500);
  }
});

/* ── build ctx + kick off the loop ────────────────────────────────── */
async function launch(runId: string, threadId: string, companyId: number, question: string, modelOverride?: string, attachments: AttachmentInput[] = []): Promise<void> {
  const ctx: ToolContext = {
    companyId,
    runTool: makeRunTool(pool, companyId),
    cells: new CellPool(),
    tables: new TableRegistry(),
    pool: emptyPools(),
    today: today(),
    searchKnowledge: (query: string) => kb.search(query),
  };
  // Pick up admin edits without a restart (TTL-bounded); a refresh failure keeps the last
  // good snapshot and marks it stale rather than killing the run.
  await registry.maybeRefresh();
  const snap = registry.snapshot();
  const toolDescriptions = Object.fromEntries(
    Object.entries(snap.by.tool).map(([k, v]) => [k, String(v.description ?? "")]),
  );
  const rates = Object.fromEntries(
    Object.entries(snap.by.pricing)
      .map(([k, v]) => [k, { input: Number(v.input), output: Number(v.output) }])
      .filter(([, r]) => Number.isFinite((r as { input: number }).input)),
  ) as Record<string, { input: number; output: number }>;

  const deps: LoopDeps = {
    client: bedrock, journal, ctx, cfg: cfg.registry, modelOverride,
    system: buildSystemPrompt(
      { today: today(), booksThrough: cfg.booksThrough },
      registry.text("prompt", "system", "text", SYSTEM_PROMPT_TEMPLATE),
    ),
    budgets: {
      maxIters: registry.num("max_iters", DEFAULT_BUDGETS.maxIters),
      wallClockMs: registry.num("wall_clock_ms", DEFAULT_BUDGETS.wallClockMs),
      maxTokensPerCall: registry.num("max_tokens_per_call", DEFAULT_BUDGETS.maxTokensPerCall),
    },
    toolDescriptions,
    rates,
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
    for (const t of await journal.recentTurns(threadId, registry.num("history_turns", 4))) {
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
  } catch (e) {
    // a single run must never take down the process (all other runs share it).
    console.error(`run ${runId} crashed:`, e);
    try {
      await journal.append(runId, "run_failed", { reason: (e as Error).message });
      await journal.finish(runId, "failed", null);
    } catch { /* journal write failed too — swallow, process stays up */ }
  } finally {
    aborts.delete(runId);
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
  .then((n) => { if (n) console.log(`reconciled ${n} orphaned run(s) → failed`); })
  .catch((e) => console.error("orphan reconciliation failed:", e));

serve({ fetch: app.fetch, port });
console.log(`riko-agent listening on :${port} (region ${cfg.region}, orchestrator ${cfg.registry.orchestrator})`);

export { app };
