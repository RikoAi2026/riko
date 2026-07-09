import "server-only";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { s3Client } from "./bedrock-kb";
import {
  MANUAL_CHAT_TOOLS,
  MANUAL_CHAT_RPC_NAMES,
  type ManualChatTool,
} from "@/lib/chat-tools.generated";

/* ═══════════════════════════════════════════════════════════════
   tool-catalog-source (server-only) — the RUNTIME source of the chat
   tool catalog. Reads the S3 artifact the gen-chat-tools Lambda writes
   (tools + rpc allowlist), caches it in-process behind a short TTL, and
   ALWAYS falls back to the committed baseline (chat-tools.generated.ts)
   so behaviour is identical to today when S3 is unconfigured or unreachable.

   Consumers (both server-side):
     • GET /api/tools/catalog awaits getToolCatalog() and serves the snapshot to
       the browser planner, which rebuilds its tool list when generatedAt changes;
     • POST /api/admin/tools/reload calls refreshCatalogNow() to force a re-read.
   ═══════════════════════════════════════════════════════════════ */

export interface ToolCatalogSnapshot {
  tools: ManualChatTool[];
  rpcAllowlist: string[];
  generatedAt: string; // ISO stamp from the Lambda, or "baseline"
  count: number;
  source: "s3" | "baseline";
}

// The committed catalog — the guaranteed-safe fallback. Frozen so a reader
// can't swap fields on the shared baseline object by accident.
const BASELINE: ToolCatalogSnapshot = Object.freeze({
  tools: MANUAL_CHAT_TOOLS,
  rpcAllowlist: [...new Set(MANUAL_CHAT_RPC_NAMES)],
  generatedAt: "baseline",
  count: MANUAL_CHAT_TOOLS.length,
  source: "baseline",
}) as ToolCatalogSnapshot;

function envVar(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}
const bucket = (): string | undefined => envVar("RIKO_TOOLS_S3_BUCKET");
const key = (): string => envVar("RIKO_TOOLS_S3_KEY") ?? "chat-tools.json";
function ttlMs(): number {
  const s = Number(envVar("RIKO_TOOLS_REFRESH_SEC"));
  return (Number.isFinite(s) && s > 0 ? s : 300) * 1000;
}

// ── In-process cache (per server instance) ─────────────────────
let cached: ToolCatalogSnapshot = BASELINE;
let fetchedAtMs = 0; // 0 = never fetched from S3 yet
let etag: string | undefined;
let inFlight: Promise<ToolCatalogSnapshot> | null = null;

const isStale = (): boolean => Date.now() - fetchedAtMs > ttlMs();

/** Validate + normalise a parsed JSON body into a snapshot. Throws on shape
 *  mismatch so the caller keeps the last-good/baseline instead of serving junk. */
function toSnapshot(raw: unknown): ToolCatalogSnapshot {
  if (!raw || typeof raw !== "object") throw new Error("catalog JSON is not an object");
  const o = raw as Record<string, unknown>;
  const tools = o.tools;
  const bad = (t: unknown): boolean =>
    !t || typeof (t as ManualChatTool).fn !== "string" || !Array.isArray((t as ManualChatTool).inArgs);
  if (!Array.isArray(tools) || tools.some(bad)) throw new Error("catalog.tools is malformed");
  const list = tools as ManualChatTool[];
  const allow = Array.isArray(o.rpcAllowlist)
    ? (o.rpcAllowlist as unknown[]).filter((x): x is string => typeof x === "string")
    : list.map((t) => t.fn);
  return {
    tools: list,
    rpcAllowlist: [...new Set(allow)],
    generatedAt: typeof o.generatedAt === "string" ? o.generatedAt : "unknown",
    count: typeof o.count === "number" ? o.count : list.length,
    source: "s3",
  };
}

async function fetchFromS3(): Promise<ToolCatalogSnapshot> {
  const b = bucket();
  if (!b) return BASELINE; // not configured → baseline (zero-regression)
  try {
    const res = await s3Client().send(
      new GetObjectCommand({ Bucket: b, Key: key(), IfNoneMatch: etag }),
    );
    fetchedAtMs = Date.now();
    const body = await res.Body?.transformToString();
    if (!body) throw new Error("empty S3 body");
    const snap = toSnapshot(JSON.parse(body));
    etag = res.ETag;
    cached = snap;
    return snap;
  } catch (err: unknown) {
    fetchedAtMs = Date.now(); // back off either way — don't hammer S3 every call
    // 304 Not Modified → our cache is already current; keep it.
    const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
    if (status === 304) return cached;
    // Any other failure (missing object, bad JSON, S3 down, access denied):
    // keep the last-good cache (or baseline). NEVER surface — planner must not break.
    console.error(
      `[tool-catalog] S3 refresh failed, keeping ${cached.source}:`,
      err instanceof Error ? err.message : err,
    );
    return cached;
  }
}

/** Async: freshest snapshot, fetching from S3 only when the TTL has expired.
 *  Concurrent callers share one in-flight fetch. Never throws. */
export async function getToolCatalog(): Promise<ToolCatalogSnapshot> {
  if (!bucket()) return BASELINE;
  if (!isStale()) return cached;
  inFlight ??= fetchFromS3().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Force a fresh fetch, ignoring TTL and ETag. For the admin reload endpoint. */
export async function refreshCatalogNow(): Promise<ToolCatalogSnapshot> {
  if (inFlight) await inFlight.catch(() => undefined);
  etag = undefined; // force a full 200 GET, not a 304
  inFlight = fetchFromS3().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
