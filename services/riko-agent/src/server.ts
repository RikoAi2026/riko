/* riko-agent HTTP surface (docs/architecture/agent-loop.md).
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
import { makePool, makeRunTool, companyLabel } from "./db";
import { reconcileToolSignatures } from "./tools/signature-lint";
import { Journal } from "./journal";
import { ThreadStore } from "./threads";
import type { TurnPayload } from "./snapshot";
import { CellPool } from "./cells";
import { TableRegistry } from "./tables";
import { emptyPools } from "./provenance";
import { makeBedrock } from "./bedrock";
import { makeKbClient } from "./kb";
import { runLoop, DEFAULT_BUDGETS, type LoopDeps } from "./loop";
import { buildSystemPrompt, SYSTEM_PROMPT_TEMPLATE } from "./prompt";
import { RegistryStore, loadRecipes, loadReports, type RegistryKind, type RecipeLoad, type ReportLoad } from "./registry-store";
import { METRIC_RECIPES } from "./recipes/registry";
import { REPORT_SPECS } from "./reports/registry";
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
const threads = new ThreadStore(pool);
const bedrock = makeBedrock(cfg.region);
const kb = makeKbClient({ knowledgeBaseId: cfg.kbId, region: cfg.region });
const today = () => new Date().toISOString().slice(0, 10);

/* The registry: DB-backed prompt / tool steering / pricing / tunables, editable from the
   admin console with no redeploy. Seeded from code on first boot, authoritative thereafter.
   A failure here is FATAL BY DESIGN — booting with code defaults while looking healthy is
   exactly the silent-stale-baseline failure that cost prod weeks (see registry-store.ts). */
const registry = new RegistryStore(pool);
let recipeLoad: RecipeLoad;
let reportLoad: ReportLoad;
try {
  const { snapshot: snap, seeding } = await registry.init(buildSeed(SYSTEM_PROMPT_TEMPLATE));
  const n = Object.values(snap.by).reduce((a, m) => a + Object.keys(m).length, 0);
  console.log(`[registry] loaded ${n} item(s), generatedAt=${snap.generatedAt}`);

  /* Say what seeding DID. A refresh changes what the agent tells customers, so it is announced
     rather than inferred — and the counterpart failure (a shipped change that reached nothing) is
     what motivated the seed_hash in the first place. */
  if (seeding.inserted.length) console.log(`[registry] seeded ${seeding.inserted.length} new item(s)`);
  if (seeding.adopted.length) console.log(`[registry] adopted ${seeding.adopted.length} pre-existing item(s) that already matched the shipped seed`);
  if (seeding.refreshed.length) {
    console.log(
      `[registry] refreshed ${seeding.refreshed.length} UNEDITED item(s) whose shipped seed changed: ` +
      seeding.refreshed.join(", "),
    );
  }
  if (seeding.keptEdited.length) {
    console.log(`[registry] kept ${seeding.keptEdited.length} admin-edited item(s) as-is: ${seeding.keptEdited.join(", ")}`);
  }
  if (seeding.orphaned.length) {
    console.warn(
      `[registry] ${seeding.orphaned.length} ORPHANED item(s) — present in agent.registry but no ` +
      `longer in the shipped seed, so the admin console shows them while nothing reads them: ` +
      `${seeding.orphaned.join(", ")}. Remove them with a migration.`,
    );
  }
  if (seeding.unknown.length) {
    // Neither refreshed nor trusted: a pre-009 row that differs from the seed could be an edit or
    // an older seed, and guessing would either clobber an edit or bless a stale row.
    console.warn(
      `[registry] ⚠ ${seeding.unknown.length} item(s) predate seed-hash tracking and differ from the ` +
      `shipped seed, so they were left untouched — accept or re-save them in the admin console to ` +
      `resolve: ${seeding.unknown.join(", ")}`,
    );
  }
  // Recipes are executable, so an invalid row is fatal (see loadRecipes).
  recipeLoad = loadRecipes(snap, METRIC_RECIPES);
  console.log(`[registry] ${recipeLoad.byName.size} recipe(s) live`);
  // Reports are NOT fatal on failure, unlike recipes: an invalid report row loses an output format,
  // whereas an invalid recipe makes the model improvise arithmetic. Skipped rows are reported.
  reportLoad = loadReports(snap, REPORT_SPECS);
  console.log(`[registry] ${reportLoad.byName.size} report(s) live`);
  if (reportLoad.invalid.length) {
    console.warn(`[registry] ⚠ ${reportLoad.invalid.length} INVALID report spec(s) skipped: ` +
      reportLoad.invalid.map((x) => `${x.name} (${x.errors[0]})`).join("; "));
  }
  if (recipeLoad.shadowed.length) {
    // LOUD on purpose: golden-synthetic.test.ts pins the CODE recipes, so CI keeps passing while
    // production computes whatever the registry says. That divergence must never be silent.
    console.warn(
      `[registry] ⚠ ${recipeLoad.shadowed.length} recipe(s) OVERRIDDEN by the registry — CI no ` +
      `longer covers these: ${recipeLoad.shadowed.join(", ")}`,
    );
  }
  if (recipeLoad.added.length) console.log(`[registry] registry-only recipe(s): ${recipeLoad.added.join(", ")}`);
} catch (e) {
  console.error("[registry] FATAL: could not load agent.registry —", (e as Error).message);
  console.error("Refusing to start rather than serve stale/default content. Run migration 008_agent_registry.sql.");
  process.exit(1);
}

/* The tool schemas mirror five separately-deployed SQL signatures and have drifted from them before
   (see tools/signature-lint.ts). Unlike the registry above this is deliberately NOT fatal: an older
   RPC body costs individual tool calls, which the loop already hands back to the model to route
   around, whereas refusing to boot would fail the health gate, self-roll-back the deploy and take
   the whole release with it. So reconcile instead — prune what this environment cannot accept, shout
   about it, and serve. `drift` is on /health so it is visible without reading the journal. */
const toolDrift = await reconcileToolSignatures(pool);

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
  /* Same reasoning for `drift`: the service is HEALTHY on a reduced tool surface (ok stays true —
     this must not fail a deploy's health gate), but a monitor and the deploy log can both see that
     this environment's RPC bodies are behind the build. `degraded` is the one field to alert on. */
  return c.json({
    ok: true,
    registry: { generatedAt: s.generatedAt, stale: s.stale },
    tools: {
      degraded: toolDrift.pruned.length > 0 || toolDrift.absent.length > 0 || !toolDrift.checked,
      ...toolDrift,
    },
  });
});

/* ── app→service: create a run (loopback only, shared-key) ─────────── */
app.post("/internal/runs", async (c) => {
  if (c.req.header("X-Agent-Key") !== cfg.internalKey) return c.json({ error: "forbidden" }, 403);
  const body = await c.req.json<{ threadId: string; companyId: number; userId: string; question: string; model?: string; attachments?: unknown; trace?: boolean }>();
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

  /* DEV-only LLM trace. Asked for per-run by the CALLER, never by the browser: /api/agent/runs
     sets it from the app's own build mode (!IS_CLIENT_MODE), and this endpoint is loopback +
     shared-key, so a client build cannot opt itself in. Default off. */
  void launch(runId, threadId, { userId: body.userId ?? "unknown", companyId: body.companyId }, body.question, modelOverride, attachments, body.trace === true);
  return c.json({ runId, runToken });
});

function runId0() { return "thread-" + Math.floor(Date.now()).toString(36); }

/* ── admin registry (loopback only, shared key) ──────────────────────────────
   The Next app is DB-free, so the admin console reaches the registry through here.
   Same X-Agent-Key gate as run creation; the ADMIN identity is established by the Next
   route (requireAdmin) and passed as `actor` for the audit trail. */
// Must match RegistryKind. Omitting "recipe" here silently 400-ed every recipe toggle.
const KINDS = new Set(["prompt", "tool", "pricing", "config", "recipe", "report"]);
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
  // Recipes are resolved into a SEPARATE map (recipeLoad), so refreshing the snapshot alone
  // leaves the old set live and the admin view stale — deactivating an edited recipe would still
  // report `edited` with no revert action left, a dead end. Recompute both together.
  if (b.kind === "recipe") {
    try {
      recipeLoad = loadRecipes(snap, METRIC_RECIPES);
    } catch (e) {
      // The write already landed; refuse to swap in a set that will not load, and say so.
      return c.json({ error: `saved, but the recipe set no longer loads: ${(e as Error).message}` }, 500);
    }
  }
  // Reports resolve into their own map too, so a toggle that skipped this would leave the
  // deactivated report still live and the admin view stale — the same trap recipes hit twice.
  if (b.kind === "report") reportLoad = loadReports(snap, REPORT_SPECS);
  return c.json({
    ok: true, generatedAt: snap.generatedAt,
    recipes: recipeLoad.byName.size, reports: reportLoad.byName.size,
  });
});

/* ── admin: the metric recipe catalogue (loopback only, shared key) ──────────
   Recipes are fully DECLARATIVE (spec.ts) and live in agent.registry, seeded from code. This
   endpoint serves BOTH the human-readable projection (what the Recipes tab renders as a formula)
   and `json`, the exact object the engine evaluates — the editor must round-trip that object, not
   a reshaped view of it, or a save would silently drop whatever the projection omits. */
app.get("/internal/recipes", async (c) => {
  if (c.req.header("X-Agent-Key") !== cfg.internalKey) return c.json({ error: "forbidden" }, 403);
  // Validation evidence per recipe. A recipe with no row here has NEVER been checked against real
  // books in this environment — which is the thing the admin most needs to see, since a recipe can
  // be structurally valid, pass CI, and still mean the wrong thing.
  const validated = await registry.lastValidated();
  // Provenance comes from recipeLoad, which compares CANONICAL json — a seeded row identical to
  // code is "code", not "edited". Deriving it from key-presence alone labelled all 28 as
  // overridden and made the signal worthless.
  const edited = new Set(recipeLoad.shadowed);
  const registryOnly = new Set(recipeLoad.added);
  // Which names have a registry row at all: only those can be reverted (deactivated) — a pure
  // `code` recipe has nothing to revert TO, and offering the action would 400.
  const codeByName = new Map(METRIC_RECIPES.map((r) => [r.name, r]));
  return c.json({
    // Provenance per recipe: an OVERRIDDEN one is no longer covered by the golden snapshot.
    shadowed: recipeLoad.shadowed,   // genuinely edited — golden snapshot no longer covers these
    seeded: recipeLoad.seeded.length,
    added: recipeLoad.added,
    recipes: [...recipeLoad.byName.values()].map((r) => ({
      source: edited.has(r.name) ? "edited" : registryOnly.has(r.name) ? "registry" : "code",
      name: r.name, label: r.label, family: r.family, description: r.description,
      unit: r.output.unit, additive: r.output.additive,
      minWindowDays: r.minWindowDays ?? null,
      // Guards are declarative rule lists now (spec.ts), no longer closures.
      guarded: Array.isArray(r.notComputable) ? r.notComputable.length : Boolean(r.notComputable),
      terms: Object.fromEntries(Object.entries(r.terms).map(([k, t]) => [k, {
        tool: t.tool, window: t.window, fixedArgs: t.fixedArgs, extract: t.extract,
      }])),
      refs: r.refs ?? null,
      reduce: r.reduce,
      notComputable: r.notComputable ?? null,
      // ── editor payload ──
      json: r,
      /** The shipped version, so "revert to code" can show what it would restore. */
      codeJson: codeByName.get(r.name) ?? null,
      revertable: Boolean(registry.snapshot().by.recipe[r.name]),
      lastValidated: validated[r.name] ?? null,
    })),
    /* DEACTIVATED registry recipes, kept SEPARATE from `recipes` above.
       They must never appear in the live set — `recipes` feeds compute_metric's enum, so anything
       listed there becomes selectable by the model. But they must be VISIBLE, which the first
       version of this endpoint got wrong: it listed `recipeLoad.byName`, which holds active rows
       plus code recipes only, so deactivating a registry-ONLY recipe made it vanish from the admin
       UI with no way to bring it back. Deactivate was a one-way door, and two recipes were already
       stranded in dev before anyone noticed. */
    inactive: (await registry.list("recipe"))
      .filter((row) => !row.is_active)
      .map((row) => ({
        name: row.key,
        label: String((row.value as { label?: unknown }).label ?? row.key),
        family: String((row.value as { family?: unknown }).family ?? "—"),
        unit: String(((row.value as { output?: { unit?: unknown } }).output ?? {}).unit ?? "—"),
        // A name that also exists in code falls back to the code version when deactivated; a
        // registry-only one is simply gone. The UI needs to say which, because they differ.
        shadowsCode: codeByName.has(row.key),
        updatedBy: row.updated_by,
        updatedAt: row.updated_at,
        notes: row.notes,
        json: row.value,
      })),
  });
});

/* Save an edited recipe. Validated, then COMPUTED, then stored — in that order, so a row that
   cannot evaluate never lands in the table the boot loader treats as fatal. */
app.post("/internal/recipes", async (c) => {
  if (c.req.header("X-Agent-Key") !== cfg.internalKey) return c.json({ error: "forbidden" }, 403);
  const b = await c.req.json<{ recipe?: Record<string, unknown>; actor?: string; notes?: string; companyId?: number }>();
  if (!b?.recipe?.name) return c.json({ ok: false, errors: ["recipe.name required"] }, 400);

  const { validateRecipe } = await import("./recipes/validate");
  const known = new Set<string>([...METRIC_RECIPES.map((r) => r.name), ...Object.keys(registry.snapshot().by.recipe)]);
  const errors = validateRecipe(b.recipe, known);
  if (errors.length) return c.json({ ok: false, errors });

  // Must actually evaluate against real data before we accept it. The company is REQUIRED and has
  // no default: ids differ per environment (Bandra Soap is 77 on dev, 3 on prod), so a default
  // would silently validate against whichever company holds that id here.
  const companyId = Number(b.companyId);
  if (!Number.isFinite(companyId) || companyId <= 0) {
    return c.json({ ok: false, errors: ["companyId required — the recipe is validated by computing it against real books"] }, 400);
  }
  try {
    const { evaluateRecipe, widenForRate } = await import("./recipes/evaluate");
    const { makeRunTool } = await import("./db");
    const r = b.recipe as unknown as import("./recipes/types").MetricRecipe;
    const to = today();
    const { period } = widenForRate({ from: `${Number(to.slice(0, 4)) - 1}-${to.slice(5)}`, to }, r.minWindowDays);
    await evaluateRecipe(r, period, makeRunTool(pool, companyId), (n) => recipeLoad.byName.get(n));
  } catch (e) {
    return c.json({ ok: false, errors: [`refused: the recipe does not evaluate against company ${companyId} — ${(e as Error).message}`] });
  }

  const name = String(b.recipe.name);
  const actor = b.actor ?? "unknown-admin";
  // upsert, not update-or-insert: the snapshot holds ACTIVE rows only, so a recipe that was
  // reverted to code looks absent and the insert path collided on the unique key.
  await registry.upsert("recipe", name, b.recipe, actor, b.notes);
  try {
    recipeLoad = loadRecipes(registry.snapshot(), METRIC_RECIPES);
  } catch (e) {
    return c.json({ ok: false, errors: [`stored but the set no longer loads: ${(e as Error).message}`] }, 500);
  }
  return c.json({ ok: true, errors: [], name, live: recipeLoad.byName.size, overridden: recipeLoad.shadowed.includes(name) });
});

/* ── admin: report specs (loopback only, shared key) ─────────────────────────
   A report spec is the same kind of object as a recipe spec — declarative, registry-backed,
   editable without a redeploy — so it gets the same surface: list with provenance, save behind
   validation, and a PREVIEW that builds the real document against real books. */
app.get("/internal/reports", async (c) => {
  if (c.req.header("X-Agent-Key") !== cfg.internalKey) return c.json({ error: "forbidden" }, 403);
  const { offerableFields, COLUMNS } = await import("./reports/columns");
  const edited = new Set(reportLoad.shadowed);
  const registryOnly = new Set(reportLoad.added);
  const codeByName = new Map(REPORT_SPECS.map((r) => [r.name, r]));
  const validated = await registry.lastValidated();

  return c.json({
    shadowed: reportLoad.shadowed,
    seeded: reportLoad.seeded.length,
    added: reportLoad.added,
    invalid: reportLoad.invalid,
    /* The catalogue is served alongside the specs so the admin UI can show WHICH fields a report
       could offer but does not, and what each one is for. Without it the editor is a JSON box with
       no way to discover the 19 fields that exist — the single most useful thing to surface. */
    catalogue: Object.fromEntries(
      Object.entries(COLUMNS).map(([tool, defs]) => [tool, (defs ?? []).map((d) => ({
        field: d.field, label: d.label, format: d.format, align: d.align,
        describe: d.describe, internal: Boolean(d.internal),
      }))]),
    ),
    reports: [...reportLoad.byName.values()].map((r) => ({
      source: edited.has(r.name) ? "edited" : registryOnly.has(r.name) ? "registry" : "code",
      name: r.name, label: r.label, description: r.description,
      tool: r.source.tool,
      params: r.params,
      offerable: r.columns.offerable,
      default: r.columns.default,
      /* What the model CANNOT ask for on this report — offerable is a subset of the catalogue, and
         the gap is a deliberate editorial choice worth showing. */
      notOffered: offerableFields(r.source.tool).filter((f) => !r.columns.offerable.includes(f)),
      hasOpening: Boolean(r.openingRow),
      hasTotals: Boolean(r.totalsRow),
      hasClosing: Boolean(r.closingRow),
      summary: r.summary,
      sectionName: r.sectionName,
      note: r.note ?? null,
      json: r,
      codeJson: codeByName.get(r.name) ?? null,
      revertable: Boolean(registry.snapshot().by.report[r.name]),
      lastValidated: validated[r.name] ?? null,
    })),
    inactive: (await registry.list("report"))
      .filter((row) => !row.is_active)
      .map((row) => ({
        name: row.key,
        label: String((row.value as { label?: unknown }).label ?? row.key),
        tool: String(((row.value as { source?: { tool?: unknown } }).source ?? {}).tool ?? "—"),
        shadowsCode: codeByName.has(row.key),
        updatedBy: row.updated_by, updatedAt: row.updated_at, notes: row.notes,
        json: row.value,
      })),
  });
});

/* Build a report spec against REAL books without storing it. The report equivalent of the recipe
   preview, and the same argument: a spec can be structurally perfect and still produce a nonsense
   statement — an opening row that does not resolve, a total under the wrong column, a column that
   is always empty. The only way to see that is to build it and look. */
app.post("/internal/reports/preview", async (c) => {
  if (c.req.header("X-Agent-Key") !== cfg.internalKey) return c.json({ error: "forbidden" }, 403);
  const b = await c.req.json<{
    spec?: unknown; companyId?: number; from?: string; to?: string;
    columns?: string[]; addColumns?: string[]; params?: Record<string, unknown>;
  }>();
  const companyId = Number(b?.companyId);
  if (!b?.spec || !Number.isFinite(companyId) || companyId <= 0) {
    return c.json({ error: "spec and companyId required — there is no default company (ids differ per environment)" }, 400);
  }

  const [{ validateReportSpec }, { buildReport }, { makeRunTool }] = await Promise.all([
    import("./reports/validate"), import("./reports/interpret"), import("./db"),
  ]);
  const errors = validateReportSpec(b.spec);
  if (errors.length) return c.json({ ok: false, errors });

  const spec = b.spec as import("./reports/types").ReportSpec;
  /* The SAME resolver the executor uses. These were separate, so the console previewed a
     trailing-twelve-months window while the model got the spec's own defaultPeriod — the preview
     showed a statement nobody would ever receive, which defeats the point of having one. */
  const { resolveReportPeriod } = await import("./reports/interpret");
  const { period: pv } = resolveReportPeriod(spec, { from: b.from, to: b.to }, today());
  const from = pv.from;
  const to = pv.to;

  // Columns: nothing asked → the spec's default (the conventional statement); `addColumns` →
  // defaults plus extras; `columns` → an explicit full replacement. An unofferable request is
  // refused rather than silently dropped, because a quietly-missing column looks like missing DATA.
  const { resolveColumns } = await import("./reports/interpret");
  const columns = resolveColumns(spec, { replace: b.columns, add: b.addColumns });
  const bad = columns.filter((f) => !spec.columns.offerable.includes(f));
  if (bad.length) return c.json({ ok: false, errors: [`columns not offered by ${spec.name}: ${bad.join(", ")}`] });

  /* The same required-param guard the executor applies. Without it the admin preview could trigger
     the unbounded shape the model is prevented from reaching — and it runs against the same
     instance, so it saturates it just as effectively. */
  const missing = (spec.requiredParams ?? []).filter((k) => !String((b.params ?? {})[k] ?? "").trim());
  if (missing.length) {
    return c.json({ ok: false, errors: [`${spec.name} requires ${missing.join(", ")} — a ledger statement covers one account, and a group-scoped query cannot be bounded`] });
  }

  try {
    const args: Record<string, unknown> = {
      ...(spec.source.fixedArgs ?? {}),
      ...(b.params ?? {}),
      from_date: from, to_date: to, as_of: to,
    };
    const rows = await makeRunTool(pool, companyId)(spec.source.tool as import("./tools/types").CoreToolName, args);
    const { windowLabel } = await import("./reports/labels");
    const built = buildReport({
      spec, rows, columns,
      company: await companyLabel(pool, companyId),
      periodLabel: windowLabel(from, to),
      generatedAt: new Date().toISOString(),
      id: `preview-${spec.name}`,
    });
    return c.json({
      ok: true, errors: [], companyId, period: { from, to }, columns,
      rowsFromTool: rows.length,
      doc: built.doc,
      figureCount: built.figures.length,
    });
  } catch (e) {
    return c.json({ ok: false, errors: [`build failed against company ${companyId} — ${(e as Error).message}`] });
  }
});

/* Save a report spec. Validated, then BUILT against real books, then stored — same order as
   recipes, so a spec that cannot produce a document never lands in the table. */
app.post("/internal/reports", async (c) => {
  if (c.req.header("X-Agent-Key") !== cfg.internalKey) return c.json({ error: "forbidden" }, 403);
  const b = await c.req.json<{ spec?: Record<string, unknown>; actor?: string; notes?: string; companyId?: number; params?: Record<string, unknown> }>();
  if (!b?.spec?.name) return c.json({ ok: false, errors: ["spec.name required"] }, 400);

  const { validateReportSpec } = await import("./reports/validate");
  const errors = validateReportSpec(b.spec);
  if (errors.length) return c.json({ ok: false, errors });

  const companyId = Number(b.companyId);
  if (!Number.isFinite(companyId) || companyId <= 0) {
    return c.json({ ok: false, errors: ["companyId required — a spec is verified by building it against real books"] }, 400);
  }

  const spec = b.spec as unknown as import("./reports/types").ReportSpec;
  try {
    const [{ buildReport }, { makeRunTool }] = await Promise.all([import("./reports/interpret"), import("./db")]);
    const to = today();
    const args: Record<string, unknown> = {
      ...(spec.source.fixedArgs ?? {}), ...(b.params ?? {}),
      from_date: `${Number(to.slice(0, 4)) - 1}-${to.slice(5)}`, to_date: to, as_of: to,
    };
    const rows = await makeRunTool(pool, companyId)(spec.source.tool as import("./tools/types").CoreToolName, args);
    buildReport({
      spec, rows, columns: spec.columns.default,
      company: `company ${companyId}`, periodLabel: "verification",
      generatedAt: new Date().toISOString(), id: `save-${spec.name}`,
    });
  } catch (e) {
    return c.json({ ok: false, errors: [`refused: the spec does not build against company ${companyId} — ${(e as Error).message}`] });
  }

  const name = String(b.spec.name);
  await registry.upsert("report", name, b.spec, b.actor ?? "unknown-admin", b.notes);
  reportLoad = loadReports(registry.snapshot(), REPORT_SPECS);
  return c.json({
    ok: true, errors: [], name,
    live: reportLoad.byName.size,
    overridden: reportLoad.shadowed.includes(name),
  });
});

/* Validate a candidate recipe and COMPUTE it against real data, before it is saved.
   This is the second half of what makes editing recipes safe (validate.ts is the first): a
   structurally-valid recipe can still be financially wrong, and the only way to see that is to
   run it. Returns the candidate's value next to the CURRENT one for the same company/period, so
   "0.61 → 1.64" is visible before committing. Read-only: nothing is stored here. */
app.post("/internal/recipes/preview", async (c) => {
  if (c.req.header("X-Agent-Key") !== cfg.internalKey) return c.json({ error: "forbidden" }, 403);
  const body = await c.req.json<{ recipe?: unknown; companyId?: number; from?: string; to?: string }>();
  const companyId = Number(body.companyId);
  if (!body?.recipe || !Number.isFinite(companyId) || companyId <= 0) {
    return c.json({ error: "recipe and companyId required" }, 400);
  }

  const [{ validateRecipe }, { evaluateRecipe, widenForRate }, { makeRunTool }] =
    await Promise.all([
      import("./recipes/validate"), import("./recipes/evaluate"), import("./db"),
    ]);

  // Validate against the LIVE name set, not code alone: a candidate may legitimately `ref` a
  // recipe that was itself added through the admin console.
  const known = new Set<string>([...METRIC_RECIPES.map((r) => r.name), ...recipeLoad.byName.keys()]);
  const errors = validateRecipe(body.recipe, known);
  if (errors.length) return c.json({ ok: false, errors });

  const cand = body.recipe as import("./recipes/types").MetricRecipe;
  const to = body.to ?? today();
  const from = body.from ?? `${Number(to.slice(0, 4)) - 1}-${to.slice(5)}`;
  const runTool = makeRunTool(pool, companyId);
  // Refs must resolve through the LIVE set too — the default resolver only sees code recipes, so
  // without this any candidate using `refs` would fail to evaluate in preview while saving fine.
  const resolve = (n: string) => recipeLoad.byName.get(n);

  const evaluate = async (r: import("./recipes/types").MetricRecipe) => {
    const { period } = widenForRate({ from, to }, r.minWindowDays);
    const k = await evaluateRecipe(r, period, runTool, resolve);
    /* `termUnits` rides alongside the values because the console cannot format a term without its
       unit — it was rendering every term with Math.round, so a ratio term of 0.61 displayed as 1.
       Admin-only payload, so this adds nothing to what the model sees. */
    const terms = Object.fromEntries(Object.entries(k.terms).map(([n, t]) => [n, t.value]));
    const termUnits = Object.fromEntries(Object.entries(k.terms).map(([n, t]) => [n, t.unit]));
    return k.notComputable
      ? { notComputable: k.notComputable, unit: k.unit, terms, termUnits }
      : { value: k.value, unit: k.unit, terms, termUnits };
  };

  try {
    const candidate = await evaluate(cand);
    // The "before" must be what is CURRENTLY LIVE, which for an already-edited recipe is the
    // registry row, not the code version — otherwise the diff shown is against something the
    // agent stopped using.
    const existing = recipeLoad.byName.get(cand.name);
    const current = existing ? await evaluate(existing).catch(() => null) : null;
    return c.json({ ok: true, errors: [], companyId, period: { from, to }, candidate, current });
  } catch (e) {
    // A recipe that throws on real data is not safe to store, whatever the structure says.
    return c.json({ ok: false, errors: [`evaluation failed: ${(e as Error).message}`] });
  }
});

/* Validate EVERY live recipe against one real company, and record that it was done.
 *
 * This is the correctness check that the CI snapshot cannot be. golden-synthetic.test.ts pins
 * behaviour against made-up books, which catches drift but can never tell a right number from a
 * wrong one. Only a person comparing a figure to Tally for a company they can look up can do that.
 *
 * So this endpoint does three things:
 *   1. computes all recipes for a company + period the admin chooses (no default company — ids
 *      differ per environment, and validating the wrong company is worse than not validating);
 *   2. runs the company-independent rules in recipes/invariants.ts, which catch inverted operands,
 *      sign flips and wrong windows WITHOUT anyone needing to know the right answer;
 *   3. RECORDS the pass per recipe, so "has this been checked against prod books, and by whom?"
 *      has an answer that does not depend on someone remembering.
 */
app.post("/internal/recipes/validate", async (c) => {
  if (c.req.header("X-Agent-Key") !== cfg.internalKey) return c.json({ error: "forbidden" }, 403);
  const b = await c.req.json<{ companyId?: number; from?: string; to?: string; actor?: string; record?: boolean }>();
  const companyId = Number(b?.companyId);
  if (!Number.isFinite(companyId) || companyId <= 0) {
    return c.json({ error: "companyId required — there is no default company (ids differ per environment)" }, 400);
  }

  const [{ evaluateRecipe, widenForRate }, { checkInvariants, INVARIANTS }] = await Promise.all([
    import("./recipes/evaluate"), import("./recipes/invariants"),
  ]);
  const to = b.to ?? today();
  const from = b.from ?? `${Number(to.slice(0, 4)) - 1}-${to.slice(5)}`;
  const runTool = makeRunTool(pool, companyId);
  const resolve = (n: string) => recipeLoad.byName.get(n);

  const computed: import("./recipes/invariants").Computed = {};
  const results: Array<{
    name: string; label: string; family: string; unit: string; source: string;
    value?: number; notComputable?: string; error?: string; terms: Record<string, number>;
    termUnits?: Record<string, string>;
  }> = [];

  const edited = new Set(recipeLoad.shadowed);
  const registryOnly = new Set(recipeLoad.added);

  for (const r of recipeLoad.byName.values()) {
    const base = {
      name: r.name, label: r.label, family: r.family, unit: r.output.unit,
      source: edited.has(r.name) ? "edited" : registryOnly.has(r.name) ? "registry" : "code",
    };
    try {
      const { period } = widenForRate({ from, to }, r.minWindowDays);
      const k = await evaluateRecipe(r, period, runTool, resolve);
      const terms = Object.fromEntries(Object.entries(k.terms).map(([n, t]) => [n, t.value]));
      const termUnits = Object.fromEntries(Object.entries(k.terms).map(([n, t]) => [n, t.unit]));
      if (k.notComputable) {
        computed[r.name] = { notComputable: k.notComputable, unit: k.unit };
        results.push({ ...base, notComputable: k.notComputable, terms, termUnits });
      } else {
        computed[r.name] = { value: k.value, unit: k.unit };
        results.push({ ...base, value: k.value, terms, termUnits });
      }
    } catch (e) {
      // A recipe that THROWS on real books is a defect worth surfacing, not a reason to abandon
      // the whole pass — the other 27 still carry information.
      results.push({ ...base, error: (e as Error).message, terms: {} });
    }
  }

  const report = checkInvariants(computed);
  // Attribute each violation to the recipes it involves, so the UI can badge the row. Uses the
  // rule's declared `needs` rather than substring-matching its NAME — a name match would tie
  // "pbt = pat + tax_expense" to any recipe whose name happens to appear inside another.
  const needsOf = new Map(INVARIANTS.map((i) => [i.name, i.needs]));
  const byRecipe: Record<string, string[]> = {};
  for (const v of report.violations) {
    for (const name of needsOf.get(v.invariant) ?? []) (byRecipe[name] ??= []).push(v.invariant);
  }

  let recorded = 0;
  if (b.record !== false) {
    recorded = await registry.recordValidations(
      results.filter((r) => !r.error).map((r) => ({
        name: r.name, value: r.value, notComputable: r.notComputable, unit: r.unit,
        invariantViolations: byRecipe[r.name] ?? [],
      })),
      { companyId, from, to, env: process.env.KB_CHAT_ENV ?? process.env.NODE_ENV },
      b.actor ?? "unknown-admin",
    );
  }

  return c.json({
    companyId, period: { from, to },
    results, invariants: report, violationsByRecipe: byRecipe, recorded,
    counts: {
      total: results.length,
      computed: results.filter((r) => r.value !== undefined).length,
      notComputable: results.filter((r) => r.notComputable).length,
      errored: results.filter((r) => r.error).length,
    },
  });
});

/* ── admin: run inspection (loopback only, shared key) ───────────────────────
   Read-only. Powers /admin → Agent → Runs. Payloads contain real customer financial data,
   so this sits behind the same internal key and the Next route's platform-admin gate. */
app.get("/internal/runs/recent", async (c) => {
  if (c.req.header("X-Agent-Key") !== cfg.internalKey) return c.json({ error: "forbidden" }, 403);
  const limit = Number(c.req.query("limit") ?? 50);
  const offset = Number(c.req.query("offset") ?? 0);
  const filter = c.req.query("filter") ?? "all";
  const [runs, stats] = await Promise.all([
    journal.recentRuns({ limit, filter, offset }),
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
    // Recipes are resolved into a separate map, so refreshing the snapshot alone would leave a
    // deactivated or edited recipe still live until the next run. Recompute both together.
    recipeLoad = loadRecipes(snap, METRIC_RECIPES);
    return c.json({
      ok: true, generatedAt: snap.generatedAt,
      recipes: recipeLoad.byName.size, edited: recipeLoad.shadowed,
    });
  } catch (e) {
    return c.json({ ok: false, error: (e as Error).message }, 500);
  }
});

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
async function launch(runId: string, threadId: string, owner: { userId: string; companyId: number }, question: string, modelOverride?: string, attachments: AttachmentInput[] = [], llmTrace = false): Promise<void> {
  const { companyId } = owner;
  /* Durable transcript. The SERVICE writes both turns,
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
    // Every statement this run builds is headed with the company's own name, not its id. Cached and
    // never-throwing (see db.ts) — a run must not depend on a header lookup.
    companyName: await companyLabel(pool, companyId),
    runTool: makeRunTool(pool, companyId),
    cells: new CellPool(),
    tables: new TableRegistry(),
    pool: emptyPools(),
    today: today(),
    searchKnowledge: (query: string) => kb.search(query, registry.num("kb_top_k", 5)),
    resolveRecipe: (name: string) => recipeLoad.byName.get(name),
    resolveReport: (name: string) => reportLoad.byName.get(name),
    reports: [],
    digestMaxRows: registry.num("digest_max_rows", 12),
  };
  // Pick up admin edits without a restart (TTL-bounded); a refresh failure keeps the last
  // good snapshot and marks it stale rather than killing the run.
  await registry.maybeRefresh();
  const snap = registry.snapshot();
  // Re-resolve recipes from the (possibly refreshed) snapshot. A row that has gone invalid
  // since boot keeps the last good set rather than killing a live run — but it is logged.
  try {
    recipeLoad = loadRecipes(snap, METRIC_RECIPES);
  } catch (e) {
    console.error(`[registry] recipe reload rejected, keeping previous set: ${(e as Error).message}`);
  }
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
    metricNames: [...recipeLoad.byName.keys()],
    reportNames: [...reportLoad.byName.keys()],
    shouldStop: () => aborts.has(runId),
    question, // carried for gap telemetry only (C4)
    llmTrace, // DEV-only: journal the raw model exchange per iteration (loop.ts LlmTrace)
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
