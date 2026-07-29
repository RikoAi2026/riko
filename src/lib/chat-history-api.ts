"use client";

/* ═══════════════════════════════════════════════════════════════
   Chat history transport + snapshot→UI adapter
   (docs/CHAT-HISTORY-PERSISTENCE-PLAN.md §5, §10).

   Two jobs:
     1. talk to /api/chat/threads (the BFF resolves user + company server-side, so nothing
        here ever states whose history it wants);
     2. turn a stored turn payload back into the ChatMessage the chat already renders.

   On (2): the service stores raw tool rows (`{tool, detail}`) rather than formatted tables,
   so `toTable` below is the ONE implementation of that transform — it mirrors the card's own
   and is exported so agent-chat-card can share it instead of keeping a second copy.
   ═══════════════════════════════════════════════════════════════ */

import { getValidIdToken } from "@/lib/auth-context";

/* ── wire types (mirror services/riko-agent/src/snapshot.ts) ────────────────── */

export interface ThreadSummary {
  id: string;
  title: string;
  pinned: boolean;
  created_at: string;
  last_active: string;
}

export interface StoredTurn {
  seq: number;
  run_id: string | null;
  role: "user" | "assistant";
  payload: Record<string, unknown>;
  created_at: string;
}

export interface OpenRun {
  runId: string;
  status: string;
  runToken: string;
  eventsUrl: string;
  replyUrl: string;
  stopUrl: string;
  stateUrl: string;
}

/** Thrown when the server has no thread store in this environment (`not_configured`) or the
 *  backend could not verify the company. Callers fall back to local behaviour rather than
 *  showing an error — same stance the chat already takes for the agent kill switch. */
export class HistoryUnavailable extends Error {
  constructor(public code: string) {
    super(`chat history unavailable: ${code}`);
  }
}

async function authHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const tok = await getValidIdToken();
    if (tok) headers["x-riko-token"] = tok;
  } catch {
    /* signed out / token refresh failed — the route answers 409/503 and we fall back */
  }
  return headers;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, { ...init, headers: await authHeaders(), cache: "no-store" });
  if (!res.ok) {
    let code = `http_${res.status}`;
    try {
      code = ((await res.json()) as { code?: string }).code ?? code;
    } catch {
      /* non-JSON error body */
    }
    throw new HistoryUnavailable(code);
  }
  return (await res.json()) as T;
}

const qs = (params: Record<string, string | number | null | undefined>): string => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
};

/* ── the API ───────────────────────────────────────────────────────────────── */

export function listThreads(opts: {
  companyId?: number | null;
  limit?: number;
  cursor?: string | null;
  q?: string | null;
}): Promise<{ threads: ThreadSummary[]; nextCursor: string | null }> {
  return call(`/api/chat/threads${qs({ companyId: opts.companyId ?? null, limit: opts.limit, cursor: opts.cursor, q: opts.q })}`);
}

export function fetchTurns(
  threadId: string,
  opts: { companyId?: number | null; limit?: number; beforeSeq?: number | null } = {},
): Promise<{ thread: ThreadSummary; turns: StoredTurn[]; hasMore: boolean; openRun: OpenRun | null }> {
  return call(
    `/api/chat/threads/${encodeURIComponent(threadId)}${qs({ companyId: opts.companyId ?? null, limit: opts.limit, beforeSeq: opts.beforeSeq })}`,
  );
}

export async function patchThread(
  threadId: string,
  patch: { title?: string; pinned?: boolean },
  companyId?: number | null,
): Promise<void> {
  await call(`/api/chat/threads/${encodeURIComponent(threadId)}`, {
    method: "PATCH",
    body: JSON.stringify({ ...patch, companyId: companyId ?? undefined }),
  });
}

export async function deleteThread(threadId: string, companyId?: number | null): Promise<void> {
  await call(`/api/chat/threads/${encodeURIComponent(threadId)}${qs({ companyId: companyId ?? null })}`, {
    method: "DELETE",
  });
}

/** Append a turn the agent did not produce (legacy answers, procedure launches, imports). */
export async function appendTurn(
  threadId: string,
  role: "user" | "assistant",
  payload: Record<string, unknown>,
  opts: { title?: string; companyId?: number | null; clientId?: string } = {},
): Promise<number | null> {
  const r = await call<{ seq: number | null }>(`/api/chat/threads/${encodeURIComponent(threadId)}/turns`, {
    method: "POST",
    body: JSON.stringify({
      role,
      payload,
      title: opts.title,
      companyId: opts.companyId ?? undefined,
      clientId: opts.clientId,
    }),
  });
  return r.seq;
}

/* ── snapshot → UI ─────────────────────────────────────────────────────────── */

/** Friendly table titles per tool — the card's map, kept here so both sides share it. */
const TABLE_TITLE: Record<string, string> = {
  get_nature: "By nature",
  get_group: "By group",
  get_ledger: "Ledger detail",
  get_voucher: "Vouchers",
  get_stock: "Stock",
};

/**
 * Raw tool rows → the display table the canvas and PDF export render.
 *
 * Mirrors (and is intended to REPLACE) the copy inside agent-chat-card.tsx. The 200-row slice
 * is load-bearing: journal.capPayload caps the stored copy at the same 200 rows, so a
 * revisited turn shows exactly what the live one did. Change both together or replay silently
 * drifts from the live view.
 */
export function toTable(d: { tool?: string; detail: unknown }): {
  title: string;
  columns: string[];
  rows: string[][];
} {
  const rows = (Array.isArray(d.detail) ? (d.detail as Record<string, unknown>[]) : []).slice(0, 200);
  const cols = rows.length ? Object.keys(rows[0]).filter((c) => c !== "detail") : [];
  const label = (c: string) =>
    c.replace(/^p_/, "").replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
  // `typeof v === "object" ? ""` is deliberate: without it a nested row rendered as
  // "[object Object]" in the billwise tables.
  const cell = (v: unknown) =>
    v == null
      ? ""
      : typeof v === "number"
        ? Number.isInteger(v)
          ? v.toLocaleString("en-IN")
          : v.toFixed(2)
        : typeof v === "object"
          ? ""
          : String(v);
  return {
    title: TABLE_TITLE[d.tool ?? ""] ?? (d.tool ?? "Data").replace(/_/g, " "),
    columns: cols.map(label),
    rows: rows.map((r) => cols.map((c) => cell(r[c]))),
  };
}

/** An assistant turn as the card consumes it (`initialResult`). Shaped to AgentCardResult;
 *  typed loosely here so this module doesn't import the chat screen (which imports it back). */
export interface RehydratedAnswer {
  answer: string;
  detail: {
    question: string;
    answer: string;
    insights: never[];
    visuals: unknown[];
    tables: { title: string; columns: string[]; rows: string[][] }[];
    deterministic: true;
  };
  figures: unknown[];
  guarded: string[];
  steps: unknown[];
  observation?: string;
  followUps?: string[];
  usage?: unknown;
  elapsedMs?: number;
  /** Not "completed" → the card renders an interrupted/failed state with Retry instead of
   *  silently starting (and billing) a new run. §10 Tier D. */
  status: "completed" | "failed" | "interrupted";
  failureReason?: string;
  truncated?: boolean;
}

/**
 * Rebuild a renderable answer from a stored agent turn.
 *
 * This is what makes charts AND tables reappear when a past session is reopened: `charts` were
 * already fully bound (bindCharts baked the data in) so they pass straight through, and the
 * tables are rebuilt from the raw rows with the same transform the live card used.
 */
export function rehydrateAnswer(payload: Record<string, unknown>, question: string): RehydratedAnswer | null {
  if (payload?.kind !== "agent_run") return null;
  const p = payload as {
    answer?: string;
    charts?: unknown[];
    figures?: unknown[];
    tables?: { tool?: string; detail?: unknown }[];
    steps?: unknown[];
    guarded?: string[];
    observation?: string;
    followUps?: string[];
    usage?: unknown;
    elapsedMs?: number;
    status?: RehydratedAnswer["status"];
    failureReason?: string;
    truncated?: boolean;
  };
  const answer = p.answer ?? "";
  return {
    answer,
    detail: {
      question,
      answer,
      insights: [],
      visuals: Array.isArray(p.charts) ? p.charts : [],
      tables: (Array.isArray(p.tables) ? p.tables : []).map((t) => toTable({ tool: t.tool, detail: t.detail })),
      deterministic: true,
    },
    figures: Array.isArray(p.figures) ? p.figures : [],
    guarded: Array.isArray(p.guarded) ? p.guarded : [],
    steps: Array.isArray(p.steps) ? p.steps : [],
    observation: p.observation || undefined,
    followUps: Array.isArray(p.followUps) && p.followUps.length ? p.followUps : undefined,
    usage: p.usage,
    elapsedMs: typeof p.elapsedMs === "number" ? p.elapsedMs : undefined,
    status: p.status === "failed" || p.status === "interrupted" ? p.status : "completed",
    failureReason: p.failureReason,
    truncated: p.truncated,
  };
}

/* ── whole-message turns (non-agent + imported history) ─────────────────────
   The service writes `user_question` / `agent_run` because that is what IT knows. Turns the
   agent did not produce carry the ChatMessage itself, since only the client knows how to
   build one (a procedure launch, an OCR card, a legacy brain answer). Same envelope, second
   `kind`. */

/** Fields that must never enter the permanent transcript, per §10 Tier C. */
const MESSAGE_PAYLOAD_CAP = 480 * 1024; // under the route's 512 KB, leaving envelope room

/**
 * A ChatMessage → a storable turn payload.
 *
 * Strips what §10 Tier C excludes (OCR `rawText`, export preview HTML) and, if the result is
 * still oversized, sheds the heavy render detail rather than losing the message. Returns null
 * for a message that is pure in-flight UI and has nothing worth restoring.
 */
export function buildMessagePayload(m: Record<string, unknown>): Record<string, unknown> | null {
  if (!m || typeof m !== "object" || !m.role) return null;
  // A still-typing placeholder is not a turn.
  if (m.typing === true) return null;

  const msg: Record<string, unknown> = { ...m };
  // In-flight/per-mount state — never restored, so never stored.
  delete msg.typing;
  delete msg.restored;

  const stripRaw = (x: unknown): unknown => {
    if (!x || typeof x !== "object") return x;
    const o = { ...(x as Record<string, unknown>) };
    delete o.rawText;
    return o;
  };
  if (msg.ocrExtract) msg.ocrExtract = stripRaw(msg.ocrExtract);
  if (Array.isArray(msg.ocrExtracts)) msg.ocrExtracts = msg.ocrExtracts.map(stripRaw);
  if (msg.exportConfirm && typeof msg.exportConfirm === "object") {
    // previewHtml is a whole rendered document and is regenerable from the answer.
    const e = { ...(msg.exportConfirm as Record<string, unknown>) };
    delete e.previewHtml;
    msg.exportConfirm = e;
  }

  let payload: Record<string, unknown> = { v: SNAPSHOT_V, kind: "message", message: msg };
  if (JSON.stringify(payload).length <= MESSAGE_PAYLOAD_CAP) return payload;

  // Too big: drop the bulky render detail (tables first, then visuals) but keep the prose, so
  // the turn still reads correctly even if its canvas can't be rebuilt.
  for (const key of ["agentResult", "brainResult"] as const) {
    const r = msg[key];
    if (!r || typeof r !== "object") continue;
    const res = { ...(r as Record<string, unknown>) };
    const detail = res.detail && typeof res.detail === "object" ? { ...(res.detail as Record<string, unknown>) } : null;
    if (detail) {
      detail.tables = [];
      res.detail = detail;
    }
    msg[key] = res;
    payload = { v: SNAPSHOT_V, kind: "message", message: msg, truncated: true };
    if (JSON.stringify(payload).length <= MESSAGE_PAYLOAD_CAP) return payload;
    if (detail) {
      detail.visuals = [];
      res.detail = detail;
      msg[key] = res;
      payload = { v: SNAPSHOT_V, kind: "message", message: msg, truncated: true };
      if (JSON.stringify(payload).length <= MESSAGE_PAYLOAD_CAP) return payload;
    }
  }
  // Still oversized (a pathological single message) — skip it rather than 413 the whole import.
  return null;
}

/** Mirrors SNAPSHOT_VERSION in services/riko-agent/src/snapshot.ts. */
export const SNAPSHOT_V = 1;

/** A stored whole-message turn → the ChatMessage to render. */
export function messageFromPayload(payload: Record<string, unknown>): Record<string, unknown> | null {
  if (payload?.kind !== "message") return null;
  const m = payload.message;
  return m && typeof m === "object" ? (m as Record<string, unknown>) : null;
}

/** The question text of a stored user turn (used as the assistant turn's `question`). */
export function userTurnText(payload: Record<string, unknown>): string {
  return typeof payload?.text === "string" ? payload.text : "";
}

/** File names attached to a stored user turn. */
export function userTurnAttachments(payload: Record<string, unknown>): { fileName: string }[] {
  const a = (payload as { attachments?: { fileName?: unknown }[] })?.attachments;
  return Array.isArray(a)
    ? a.filter((x) => typeof x?.fileName === "string").map((x) => ({ fileName: String(x.fileName) }))
    : [];
}
