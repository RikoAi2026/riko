import "server-only";
import {
  MANUAL_CHAT_TOOLS,
  MANUAL_CHAT_RPC_NAMES,
  type ManualChatTool,
} from "@/lib/chat-tools.generated";

/* ═══════════════════════════════════════════════════════════════
   tool-catalog-source (server-only) — the RUNTIME source of the chat
   tool catalog. Fetches it from the AWS rpc-api gateway
   (POST /rpc/get_chat_tools_catalog, which reads ai_tool_definitions +
   pg_proc live on the dev RDS), caches it in-process behind a short TTL,
   and ALWAYS falls back to the committed baseline (chat-tools.generated.ts)
   so behaviour is identical to today when the gateway is unconfigured/unreachable.

   Why the gateway and not S3: the web tier is DB-free and the dev VPC has no
   NAT/S3 endpoint, so the only way to reach the tools table is through the same
   gateway the app already uses. A tool added to ai_tool_definitions therefore
   reaches chat with NO deploy and NO new infrastructure.

   Consumers (both server-side):
     • GET /api/tools/catalog awaits getToolCatalog() and serves the snapshot to
       the browser planner, which rebuilds its tool list when generatedAt changes;
     • POST /api/admin/tools/reload (+ the "Refresh chat now" button) call
       refreshCatalogNow() to force a re-read.
   ═══════════════════════════════════════════════════════════════ */

export interface ToolCatalogSnapshot {
  tools: ManualChatTool[];
  rpcAllowlist: string[];
  generatedAt: string; // stamp from the RPC (max updated_at), or "baseline"
  count: number;
  source: "rpc" | "baseline";
  /** Tools the admin has explicitly muted (is_active=false). The planner needs
   *  this to hide a CURATED tool: those are hardcoded in riko-brain, so absence
   *  from `tools` can't distinguish "muted" from "never registered" — and 13 of
   *  them are never registered. Empty on the baseline: a committed file predates
   *  any toggle, so it can only claim tools exist, never that one is off. */
  disabledFns: string[];
}

// The committed catalog — the guaranteed-safe fallback. Frozen so a reader
// can't swap fields on the shared baseline object by accident.
const BASELINE: ToolCatalogSnapshot = Object.freeze({
  tools: MANUAL_CHAT_TOOLS,
  rpcAllowlist: [...new Set(MANUAL_CHAT_RPC_NAMES)],
  generatedAt: "baseline",
  count: MANUAL_CHAT_TOOLS.length,
  source: "baseline",
  disabledFns: [],
}) as ToolCatalogSnapshot;

function envVar(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}
// Live mode reuses the same two vars the /api/riko proxy uses — no new config.
const apiBase = (): string | undefined => envVar("RIKO_API_BASE");
const devUser = (): string | undefined => envVar("RIKO_DEV_USER_ID");
function ttlMs(): number {
  const s = Number(envVar("RIKO_TOOLS_REFRESH_SEC"));
  return (Number.isFinite(s) && s > 0 ? s : 300) * 1000;
}

// ── In-process cache (per server instance) ─────────────────────
let cached: ToolCatalogSnapshot = BASELINE;
let fetchedAtMs = 0; // 0 = never fetched from the gateway yet
let inFlight: Promise<ToolCatalogSnapshot> | null = null;

const isStale = (): boolean => Date.now() - fetchedAtMs > ttlMs();

/** Validate + normalise the RPC payload into a snapshot. Throws on shape
 *  mismatch so the caller keeps the last-good/baseline instead of serving junk. */
function toSnapshot(raw: unknown): ToolCatalogSnapshot {
  if (!raw || typeof raw !== "object") throw new Error("catalog is not an object");
  const o = raw as Record<string, unknown>;
  const tools = o.tools;
  const bad = (t: unknown): boolean =>
    !t || typeof (t as ManualChatTool).fn !== "string" || !Array.isArray((t as ManualChatTool).inArgs);
  if (!Array.isArray(tools) || tools.some(bad)) throw new Error("catalog.tools is malformed");
  const list = tools as ManualChatTool[];
  // Tolerate a gateway that predates 007 — an absent disabledFns is simply "none
  // muted", which is exactly today's behaviour.
  const disabled = Array.isArray(o.disabledFns)
    ? (o.disabledFns as unknown[]).filter((f): f is string => typeof f === "string")
    : [];
  return {
    tools: list,
    rpcAllowlist: [...new Set(list.map((t) => t.fn))],
    generatedAt: typeof o.generatedAt === "string" ? o.generatedAt : "unknown",
    count: typeof o.count === "number" ? o.count : list.length,
    source: "rpc",
    disabledFns: disabled,
  };
}

async function fetchFromGateway(token?: string): Promise<ToolCatalogSnapshot> {
  const base = apiBase();
  const user = devUser();
  // Need a base URL and SOME way to authenticate: the dev-user shim (dev box, where
  // ALLOW_DEV_AUTH=true) OR a real Cognito token forwarded from the signed-in caller
  // (prod, where the shim is off and the gateway 401s x-dev-user-id alone).
  if (!base || (!user && !token)) return BASELINE; // not configured → baseline (zero-regression)
  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (user) headers["x-dev-user-id"] = user;
    // The SPA sends the id token as x-riko-token (nginx owns Authorization on the
    // box); translate it to Authorization: Bearer here, exactly like the /api/riko
    // proxy — this is what makes the LIVE catalog readable on prod.
    if (token) headers["authorization"] = `Bearer ${token}`;
    const res = await fetch(`${base.replace(/\/$/, "")}/rpc/get_chat_tools_catalog`, {
      method: "POST",
      headers,
      body: "{}",
      cache: "no-store",
    });
    fetchedAtMs = Date.now(); // stamp regardless — don't hammer the gateway every call
    if (!res.ok) throw new Error(`gateway ${res.status}`);
    const j = (await res.json()) as { data?: unknown };
    // RETURNS-jsonb scalar → the gateway flattens it to data[0].
    const payload = Array.isArray(j.data) ? j.data[0] : j.data;
    const snap = toSnapshot(payload);
    cached = snap;
    return snap;
  } catch (err: unknown) {
    fetchedAtMs = Date.now(); // back off either way
    // Any failure (gateway down, bad shape, auth): keep the last-good cache (or
    // baseline). NEVER surface — the planner must not break over a catalog refresh.
    console.error(
      `[tool-catalog] gateway refresh failed, keeping ${cached.source}:`,
      err instanceof Error ? err.message : err,
    );
    return cached;
  }
}

/** Async: freshest snapshot, fetching from the gateway only when the TTL has
 *  expired. Concurrent callers share one in-flight fetch. Never throws. */
export async function getToolCatalog(token?: string): Promise<ToolCatalogSnapshot> {
  if (!apiBase() || (!devUser() && !token)) return BASELINE;
  // Serve the cache only once it's genuinely LIVE and fresh. Never let a prior
  // baseline fallback (or a tokenless miss on prod) block a real, token-bearing
  // fetch — otherwise the TTL would pin the planner to baseline for 5 min.
  if (cached.source === "rpc" && !isStale()) return cached;
  inFlight ??= fetchFromGateway(token).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Force a fresh fetch, ignoring the TTL. For the admin reload / "Refresh chat now". */
export async function refreshCatalogNow(token?: string): Promise<ToolCatalogSnapshot> {
  if (inFlight) await inFlight.catch(() => undefined);
  inFlight = fetchFromGateway(token).finally(() => {
    inFlight = null;
  });
  return inFlight;
}
