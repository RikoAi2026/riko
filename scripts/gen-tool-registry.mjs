/* Sweep the frontend for backend RPC call sites and emit ONE manifest of
 * fn -> surfaces, plus the SQL that seeds ai_tool_definitions from it.
 *
 *   node scripts/gen-tool-registry.mjs
 *     -> src/lib/tool-registry.generated.ts   (manifest; drift test reads it)
 *     -> scripts/out/seed-tool-registry.sql   (copy into a backend migration)
 *
 * WHY THIS EXISTS. ai_tool_definitions holds 67 fns — all chat. The product calls
 * ~152. So the admin Tools tab is blind to ~85 of them (every get_drill_*, reports,
 * inventory, GSTR, settings…) and none of them can be governed. Hand-registering
 * that many rows would be stale within a month — the committed chat-tools baseline
 * already drifted from the DB (64 vs 67). The sweep IS the source of truth; the
 * manifest is its committed output; the drift test fails when they disagree.
 *
 * The surface is derived from the module path, not hand-assigned per fn: a call in
 * `dashboard-live.ts` serves the dashboard. Only genuinely ambiguous modules need
 * an entry in SURFACE_OVERRIDES.
 */
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = "src";
const OUT_TS = "src/lib/tool-registry.generated.ts";
const OUT_SQL = "scripts/out/seed-tool-registry.sql";

/* Console plumbing, not product tools. Nobody should be able to mute
 * rbac_invite_user from a tools tab, so these are never registered. */
const EXCLUDE_FN = /^(rbac_|admin_)/;

/* A whole directory maps to one surface. */
const DIR_SURFACES = [
  [/^src\/components\/admin\//, "admin"],
  [/^src\/components\/chat\//, "chat"],
  [/^src\/components\/screens-shared\//, "shared"],
  [/^src\/components\/work\//, "work"],
];

/* Only where the module's own name doesn't name its surface. Verified by reading
 * who imports each one — keep it short; a growing list means the layout is the
 * thing to fix, not this map. */
const SURFACE_OVERRIDES = {
  "src/lib/riko-brain.ts": "chat",
  "src/lib/chat-tools.generated.ts": "chat",
  "src/lib/founder-briefing-live.ts": "today",
  "src/lib/drilldown-live.ts": "dashboard",
  "src/lib/ledger-report-live.ts": "reports",
  "src/lib/ledger-statement-live.ts": "reports",
  "src/lib/gstr1-live.ts": "gst",
  "src/lib/gstr2b-live.ts": "gst",
  "src/lib/reminders-live.ts": "outstanding",
  "src/lib/use-ocr-drafts.ts": "entries",
  "src/lib/access-live.ts": "access",
  "src/lib/live-data.ts": "shared",
  "src/lib/onboarding.ts": "shared",
  // Work deliverables / chat procedures — all consumed by
  // components/work/deliverable-preview-pane.tsx or lib/use-chat-procedure-job.ts.
  "src/lib/live-procedure.ts": "work",
  "src/lib/mis-live.ts": "work",
  "src/lib/mis-capability.ts": "work",
  "src/lib/gstr3b-live.ts": "work",
  "src/lib/top-customer-health-live.ts": "work",
  "src/lib/receivables-dunning-live.ts": "work",
};

/** "src/lib/dashboard-live.ts" -> "dashboard"; "src/components/screens/sales.tsx" -> "sales". */
function surfaceOf(file) {
  const f = file.replace(/\\/g, "/");
  if (SURFACE_OVERRIDES[f]) return SURFACE_OVERRIDES[f];
  for (const [re, s] of DIR_SURFACES) if (re.test(f)) return s;
  const m = f.match(/([^/]+)\.(ts|tsx)$/);
  if (!m) return null;
  return m[1].replace(/-live$/, "").replace(/\.generated$/, "");
}

const CALL_RE =
  /(?:\brpc|useRpc|adminRpc|rikoRpc|callRpc)\s*(?:<[^>]*>)?\s*\(\s*["'`]([a-z0-9_]+)["'`]/g;
const PATH_RE = /\/api\/riko\/rpc\/([a-z0-9_]+)/g;
/* The chat brain never calls by literal — it calls rpc(def.fn, …) off its catalog.
 * Its fns are DECLARED as `fn: "…"` (curated ToolDefs) / `"fn": "…"` (the generated
 * baseline). Without this the manifest would miss chat entirely. */
const CHAT_DECL_RE = /["']?\bfn["']?\s*:\s*["']([a-z0-9_]+)["']/g;
const CHAT_DECL_FILES = new Set(["src/lib/riko-brain.ts", "src/lib/chat-tools.generated.ts"]);

/** Sweep the tree. Exported so the drift test checks the SAME logic that generated
 *  the manifest — a test with its own copy of the sweep would drift from it. */
export function sweep(root = SRC) {
  const files = [];
  (function walk(dir) {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (!/node_modules|\.next|__tests__/.test(p)) walk(p);
        continue;
      }
      if (/\.(ts|tsx)$/.test(e.name)) files.push(p);
    }
  })(root);

  const found = new Map();
  /** [file, fn, surface] — kept for --explain so the mapping is auditable. */
  const sites = [];
  for (const file of files) {
    const rel = relative(".", file).replace(/\\/g, "/");
    if (/\/debug\//.test(rel)) continue; // the hidden validate harness isn't a surface
    const surface = surfaceOf(rel);
    if (!surface) continue;
    const text = readFileSync(file, "utf8");
    const res = CHAT_DECL_FILES.has(rel) ? [CALL_RE, PATH_RE, CHAT_DECL_RE] : [CALL_RE, PATH_RE];
    for (const re of res) {
      re.lastIndex = 0;
      for (const m of text.matchAll(re)) {
        const fn = m[1];
        if (EXCLUDE_FN.test(fn)) continue;
        if (!found.has(fn)) found.set(fn, new Set());
        found.get(fn).add(surface);
        sites.push([rel, fn, surface]);
      }
    }
  }

  const entries = [...found.entries()]
    .map(([fn, s]) => [fn, [...s].sort()])
    .sort((a, b) => a[0].localeCompare(b[0]));
  return { entries, sites, fileCount: files.length };
}

// Importing this module (the drift test does) must not write files.
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();

function main() {
const { entries, sites, fileCount } = sweep();
const files = { length: fileCount };

/* ── manifest ── */
const ts = `/* AUTO-GENERATED — do not edit by hand.
 * Regenerate: node scripts/gen-tool-registry.mjs
 *
 * Every backend RPC the frontend calls, and which surface calls it. This is the
 * source of truth that seeds ai_tool_definitions.surfaces and that the drift test
 * checks the codebase against. rbac_* / admin_* are deliberately excluded (console
 * plumbing, not governable product tools).
 * ${entries.length} functions.
 */
export const TOOL_REGISTRY: Record<string, string[]> = ${JSON.stringify(
  Object.fromEntries(entries),
  null,
  2,
)};
`;
writeFileSync(OUT_TS, ts);

/* ── seed SQL ── */
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
const arr = (a) => `ARRAY[${a.map(lit).join(",")}]::text[]`;

/* Load real descriptions from the chat-tools baseline. These are hand-written,
 * LLM-planner-quality descriptions ("Returns every bank ledger …"). The sweep
 * only knows fn → surfaces; for everything else we fall back to a short label
 * that says what the fn does — NOT "used by chat" which is redundant with the
 * surfaces column and tells nobody anything. */
const chatToolsPath = join("src", "lib", "chat-tools.generated.ts");
const realDescs = new Map();
try {
  const chatSrc = readFileSync(chatToolsPath, "utf8");
  /* Each tool block has "fn": "…" and "description": "…". Pull both. */
  const toolBlocks = chatSrc.matchAll(/"fn"\s*:\s*"([^"]+)"[\s\S]*?"description"\s*:\s*"((?:[^"\\]|\\.)*)"/g);
  for (const m of toolBlocks) {
    /* Unescape JSON string escapes (\\", \\n, etc.) */
    realDescs.set(m[1], m[2].replace(/\\"/g, '"').replace(/\\n/g, '\n'));
  }
} catch { /* baseline absent (e.g. CI) — fall back to humanised names */ }
console.log(`loaded ${realDescs.size} real descriptions from ${chatToolsPath}`);

const humanLabel = (fn) =>
  fn.replace(/^(get|forecast|log|use|redeem|upsert|search|query)_/, "").replace(/_/g, " ").trim() || fn;

const rows = entries
  .map(([fn, s]) => {
    /* Prefer the real description; fall back to a neutral label. */
    const real = realDescs.get(fn);
    const desc = real
      ? (real.length > 500 ? real.slice(0, 497) + "…" : real)
      : `${humanLabel(fn)[0].toUpperCase()}${humanLabel(fn).slice(1)}.`;
    return `  (${lit(fn)}, ${lit(desc)}, ${arr(s)})`;
  })
  .join(",\n");

const sql = `-- AUTO-GENERATED by scripts/gen-tool-registry.mjs — do not edit by hand.
-- Makes every RPC the product calls a GOVERNED tool (is_manual_written = true) tagged
-- by surface, so the admin Tools tab can see and toggle it. Requires the \`surfaces\`
-- column (007).
--
-- THE ONE RULE (same as 007 and the gateway): only is_manual_written = true rows are
-- real tools. ai_tool_definitions also holds ~175 non-manual rows — an inactive
-- graveyard of experiments + auto-generated builtins, many sharing names with live
-- functions. This seed NEVER touches those: it tags surfaces on manual rows only and
-- registers a fn when no MANUAL row exists for it (a graveyard row for the same fn is
-- ignored — it must not block registering the real tool). So the graveyard stays
-- surfaces-NULL and invisible to the catalog / disabled set / admin listing.
--
-- Newly registered rows are is_manual_written = true. They do NOT leak into chat: the
-- catalog also requires 'chat' = any(surfaces), so a dashboard tool (surfaces
-- {dashboard}) is governable + listed but never offered to the planner. A curated chat
-- fn that had no manual row (get_receivables_from_ledger, get_cash_flow_summary, …)
-- becomes a real chat row here → finally mutable; the frontend still prefers the
-- curated ToolDef, so no duplicate.
--
-- Surfaces are SET to the sweep's source-of-truth (not widened). A function removed
-- from a surface in code loses that tag here — this prevents stale surfaces (e.g.
-- 'chat' on use_credits) from persisting after a code change.
-- Descriptions on existing rows are never overwritten.
-- Idempotent: safe to re-run.

-- 1) SET surfaces on MANUAL rows that already exist, to the source-of-truth values.
--    Descriptions / input_schema are never clobbered.
UPDATE ai_tool_definitions t
   SET surfaces = v.surfaces,
       updated_at = now()
  FROM (VALUES
${rows}
  ) AS v(fn, description, surfaces)
 WHERE t.rpc_function_name = v.fn
   AND t.is_manual_written = true
   AND coalesce(t.surfaces, '{}'::text[]) IS DISTINCT FROM v.surfaces;

-- 2) Register fns with NO manual row yet, AS governed tools. A graveyard row for the
--    same fn does not count, so the real tool is still created.
INSERT INTO ai_tool_definitions
  (tool_name, rpc_function_name, description, input_schema, is_active, source, is_manual_written, surfaces)
SELECT v.fn, v.fn, v.description, '{}'::jsonb, true, 'sweep', true, v.surfaces
  FROM (VALUES
${rows}
  ) AS v(fn, description, surfaces)
 WHERE NOT EXISTS (
         SELECT 1 FROM ai_tool_definitions t
          WHERE t.rpc_function_name = v.fn AND t.is_manual_written = true)
ON CONFLICT (tool_name) DO NOTHING;
`;
mkdirSync("scripts/out", { recursive: true });
writeFileSync(OUT_SQL, sql);

if (process.argv.includes("--explain")) {
  const perModule = new Map();
  for (const [file, fn, surface] of sites) {
    if (!perModule.has(file)) perModule.set(file, { surface, fns: new Set() });
    perModule.get(file).fns.add(fn);
  }
  console.log("module -> surface (fn count):");
  for (const [file, { surface, fns }] of [...perModule].sort())
    console.log(`   ${String(fns.size).padStart(3)}  ${surface.padEnd(22)} ${file}`);
  console.log();
}

const bySurface = {};
for (const [, s] of entries) for (const x of s) bySurface[x] = (bySurface[x] ?? 0) + 1;
console.log(`swept ${files.length} files -> ${entries.length} functions`);
console.log("by surface:", bySurface);
console.log(`wrote ${OUT_TS}`);
console.log(`wrote ${OUT_SQL}`);
}
