"use client";

/* ═══════════════════════════════════════════════════════════════
   useChatHistory — conversation persistence + history store.

   Mirrors the runtime-job store pattern (use-chat-procedure-job.ts):
   a module-level array + a tiny pub/sub, so the chat survives a
   tab-switch (the module outlives the component) and a "history"
   list can read the same source. It is ALSO persisted to localStorage,
   so conversations + the active chat survive a full page reload /
   navigation. New users start with an empty history; every conversation
   shown is one the user actually had.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import type { ChatMessage } from "@/components/screens/chat";
import { resetBrainConversation } from "@/lib/riko-brain";
import * as api from "@/lib/chat-history-api";

export interface Conversation {
  id: string;
  title: string;
  /** company shortName — history is scoped per company. */
  company: string;
  messages: ChatMessage[];
  createdAt: number;
  lastActive: number;
  pinned?: boolean;
  /** Manual rename — auto-derive won't overwrite it. */
  pinnedTitle?: string;
  /** Known from the server but not (yet) opened on this device, so `messages` is empty and
   *  gets filled by openConversationMessages(). Distinguishes "no messages here" from
   *  "an empty conversation", which the sidebar must not treat the same way. */
  remote?: boolean;
}

const DAY = 86_400_000;
const HOUR = 3_600_000;

/* Legacy demo-seed conversation IDs. Existing users may have these in
 * localStorage from earlier builds — the loader below strips them on
 * first load. Real conversations a user actually had are preserved. */
const LEGACY_SEED_IDS = new Set([
  "conv-seed-1",
  "conv-seed-2",
  "conv-seed-3",
  "conv-seed-4",
]);

/* ── Persistence (localStorage; degrades to in-memory) ──────────────
 * Scoped PER USER (`STORAGE_PREFIX:<userId>`) so two accounts signed
 * into the same browser see different histories. `LEGACY_STORAGE_KEY`
 * is the old un-scoped location; on the first setActiveUser call with
 * a real userId we migrate that legacy blob into the user's namespace
 * (so existing users don't lose their real chats). Migration runs at
 * most once per browser (guarded by `MIGRATED_KEY`). */
const STORAGE_PREFIX = "riko_chat_history_v1:";
const LEGACY_STORAGE_KEY = "riko_chat_history_v1";
const MIGRATED_KEY = "riko_chat_history_v1_migrated";
const ACTIVE_KEY = "riko_chat_active_v1";

const historyKey = (userId: string): string => STORAGE_PREFIX + userId;

/** Read + shape-guard the stored conversations at `key`. null = nothing valid stored. */
function loadFromKey(key: string): Conversation[] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter(
      (c): c is Conversation =>
        !!c &&
        typeof c.id === "string" &&
        Array.isArray(c.messages) &&
        typeof c.createdAt === "number" &&
        typeof c.lastActive === "number",
    );
  } catch {
    return null;
  }
}

/** Write the current store to the current user's key. No-op if no user is
 *  scoped yet (avoids writing to a stray/legacy key). */
function persist(): void {
  if (typeof window === "undefined") return;
  if (!_activeUserKey) return;
  try {
    window.localStorage.setItem(_activeUserKey, JSON.stringify(_conversations));
  } catch {
    /* quota exceeded / private mode → keep working in-memory only */
  }
}

/** Move the legacy un-scoped chat blob into `userId`'s namespace, once.
 *  Called on the first setActiveUser call with a real userId. */
function migrateLegacyOnce(userId: string): void {
  if (typeof window === "undefined") return;
  try {
    if (window.localStorage.getItem(MIGRATED_KEY)) return;
    const legacy = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      const dest = historyKey(userId);
      if (!window.localStorage.getItem(dest)) {
        window.localStorage.setItem(dest, legacy);
      }
      window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    }
    window.localStorage.setItem(MIGRATED_KEY, "1");
  } catch {
    /* ignore */
  }
}

function loadActiveIdFromStorage(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
}

/* ── The store ────────────────────────────────────────────────── */
let _now = 0;
try {
  _now = Date.now();
} catch {
  _now = 1_749_400_000_000; // stable fallback (~Jun 2026) if Date.now is unavailable
}
/* Start empty — no history is loaded until `setActiveUser(userId)` is called
 * by the AuthProvider effect. This guarantees a fresh render can never leak
 * another account's chats before we've scoped. */
let _conversations: Conversation[] = [];
let _activeUserKey: string | null = null;
/** The signed-in user id itself — the import is scoped per (browser, user). */
let _activeUserId: string | null = null;
let _activeId: string | null = loadActiveIdFromStorage(); // survives reload
let _seq = 0;

/** Scope the store to a user. Loads their conversations from localStorage,
 *  strips any legacy demo-seed IDs, and (once per browser) migrates the old
 *  un-scoped blob into the first user's namespace. Calling with `null`
 *  (sign-out) empties the store. Notifies subscribers so the UI re-renders. */
export function setActiveUser(userId: string | null): void {
  const newKey = userId ? historyKey(userId) : null;
  if (newKey === _activeUserKey) return;
  // Were we already scoped to somebody? If not, this is a first scoping (page load), not a swap.
  const wasScoped = _activeUserKey !== null;
  _activeUserKey = newKey;
  _activeUserId = userId;
  if (userId) migrateLegacyOnce(userId);
  const loaded = newKey ? loadFromKey(newKey) : null;
  const purged = (loaded ?? []).filter((c) => !LEGACY_SEED_IDS.has(c.id));
  _conversations = purged;
  // Persist only when we actually stripped legacy seed IDs from an existing
  // stored blob — don't touch new users' localStorage on first sign-in.
  if (loaded !== null && purged.length !== loaded.length) persist();
  /* Clear the active-thread pointer ONLY on a real user change — a sign-out, or a swap to a
     different account. `wasScoped` is what distinguishes that from the ordinary page-load path
     (null → this user), where the pointer is exactly what we want to keep: it is how a reload
     reopens the thread you were reading, and clearing it here silently broke reattaching to an
     in-flight run. The leak this guards against is the cross-ACCOUNT one. */
  if (wasScoped) setActiveId(null);
  notify();
}

const _subs = new Set<() => void>();
function notify() {
  _subs.forEach((fn) => fn());
}

export function subscribeToHistory(fn: () => void): () => void {
  _subs.add(fn);
  return () => {
    _subs.delete(fn);
  };
}

/** Sorted: pinned first, then most-recently-active. */
function sorted(): Conversation[] {
  return [..._conversations].sort((x, y) => {
    if (!!x.pinned !== !!y.pinned) return x.pinned ? -1 : 1;
    return y.lastActive - x.lastActive;
  });
}

export function useConversations(): Conversation[] {
  const [, setTick] = useState(0);
  useEffect(() => subscribeToHistory(() => setTick((t) => t + 1)), []);
  return sorted();
}

export function getConversation(id: string): Conversation | undefined {
  return _conversations.find((c) => c.id === id);
}

/** Compact snapshot of an OCR-extracted file that lives in a chat message. */
export interface SessionAttachmentSummary {
  documentId?: string;
  fileName: string;
  /** Textract's classification (invoice / receipt / bill / unknown). For anything
   *  that isn't invoice/receipt/bill, the "finance" fields below are unreliable —
   *  Textract's AnalyzeExpense fits arbitrary tabular content into an invoice
   *  template, so numbers may reflect a first-row cell rather than a true total. */
  documentType?: string | null;
  /** OCR-side confidence 0..1. Below 0.85 = review-queue territory. */
  confidence?: number | null;
  /** Read-anything rebuild: a bounded slice of the document's full OCR text (so the
   *  brain can answer arbitrary questions), the LLM's one-line purpose, and money
   *  direction (in/out). Absent on pre-rebuild messages. */
  rawText?: string | null;
  purpose?: string | null;
  direction?: string | null;
  finance: {
    counterpartyName: string | null;
    documentNumber: string | null;
    documentDate: string | null;
    dueDate: string | null;
    currency: string | null;
    subtotal: string | null;
    taxAmount: string | null;
    totalAmount: string | null;
  };
  lineItems: Array<{
    description: string | null;
    quantity: string | null;
    unitPrice: string | null;
    totalAmount: string | null;
  }>;
  extractedAt: number;
}

/** Return the OCR-extracted attachments that live IN this chat session's
 *  messages — used by riko-brain to inject a session-scoped attachment
 *  context block into the synthesis prompt (see plan §MVP-1). Returns []
 *  if the conversation isn't known or has no OCR extracts yet. */
export function getSessionAttachments(convoId: string | null | undefined): SessionAttachmentSummary[] {
  if (!convoId) return [];
  const convo = _conversations.find((c) => c.id === convoId);
  if (!convo) return [];
  return extractSessionAttachmentsFromMessages(convo.messages);
}

interface MessageWithMaybeExtract {
  ocrDocumentId?: string;
  /** Singular — legacy / single-file path. */
  ocrExtract?: {
    documentType?: string | null;
    confidence?: number | null;
    rawText?: string | null;
    purpose?: string | null;
    direction?: string | null;
    finance: SessionAttachmentSummary["finance"];
    lineItems: SessionAttachmentSummary["lineItems"];
    extractedAt: number;
  };
  /** Plural — new multi-file path (one entry per attached file). */
  ocrExtracts?: Array<{
    documentId?: string;
    fileName: string;
    documentType?: string | null;
    confidence?: number | null;
    rawText?: string | null;
    purpose?: string | null;
    direction?: string | null;
    finance: SessionAttachmentSummary["finance"];
    lineItems: SessionAttachmentSummary["lineItems"];
    extractedAt: number;
  }>;
  ocrFileName?: string;
  attachment?: { fileName: string };
  attachments?: Array<{ fileName: string }>;
}

/** Same as `getSessionAttachments` but reads from a caller-supplied messages
 *  array — bypasses the module cache (which is updated by an effect and can
 *  be stale relative to the current React state). Chat.tsx uses this to feed
 *  RikoBrainCard the freshest attachments the same tick they were added. */
export function extractSessionAttachmentsFromMessages(
  messages: MessageWithMaybeExtract[],
): SessionAttachmentSummary[] {
  const out: SessionAttachmentSummary[] = [];
  for (const m of messages) {
    // Prefer plural (multi-file) if present.
    if (m.ocrExtracts && m.ocrExtracts.length > 0) {
      for (const ex of m.ocrExtracts) {
        out.push({
          documentId: ex.documentId,
          fileName: ex.fileName,
          documentType: ex.documentType ?? null,
          confidence: ex.confidence ?? null,
          rawText: ex.rawText ?? null,
          purpose: ex.purpose ?? null,
          direction: ex.direction ?? null,
          finance: ex.finance,
          lineItems: ex.lineItems,
          extractedAt: ex.extractedAt,
        });
      }
      continue;
    }
    // Fall back to singular for pre-multi-file messages.
    const ex = m.ocrExtract;
    if (!ex) continue;
    out.push({
      documentId: m.ocrDocumentId,
      fileName: m.ocrFileName ?? m.attachment?.fileName ?? "attachment",
      documentType: ex.documentType ?? null,
      confidence: ex.confidence ?? null,
      rawText: ex.rawText ?? null,
      purpose: ex.purpose ?? null,
      direction: ex.direction ?? null,
      finance: ex.finance,
      lineItems: ex.lineItems,
      extractedAt: ex.extractedAt,
    });
  }
  return out;
}

export function newConversationId(): string {
  /* A thread id is now a PRIMARY KEY in agent.threads and the join key to agent.runs, so it
     has to be unique across devices and tabs. The old `conv-<seq>-<Date.now()>` was neither:
     `_seq` resets on every page load, so two tabs opened in the same millisecond produced the
     same id. randomUUID is the whole fix. */
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    /* fall through to the legacy shape below */
  }
  _seq += 1;
  let stamp = 0;
  try {
    stamp = Date.now();
  } catch {
    stamp = _seq;
  }
  return `conv-${_seq}-${stamp}`;
}

export function getActiveId(): string | null {
  return _activeId;
}
export function setActiveId(id: string | null): void {
  _activeId = id;
  if (typeof window === "undefined") return;
  try {
    if (id) window.localStorage.setItem(ACTIVE_KEY, id);
    else window.localStorage.removeItem(ACTIVE_KEY);
  } catch {
    /* ignore */
  }
}

/** Derive a title from the first user message (truncated). */
export function deriveTitle(messages: ChatMessage[]): string {
  const firstUser = messages.find((m) => m.role === "user") as
    | Extract<ChatMessage, { role: "user" }>
    | undefined;
  const raw = firstUser?.text?.trim();
  if (!raw) return "New chat";
  const oneLine = raw.replace(/\s+/g, " ");
  return oneLine.length > 44 ? `${oneLine.slice(0, 44)}…` : oneLine;
}

/** Upsert the active conversation's messages. Creates the row on the
 *  first message; updates title + lastActive on every turn. No-op for
 *  an empty message list (we don't store blank "new chat" drafts). */
export function saveConversation(
  id: string,
  company: string,
  messages: ChatMessage[],
): void {
  if (messages.length === 0) return;
  /* Never store an agent answer that hasn't landed yet — the synthesized live-run placeholder,
     or the in-flight message of a run still streaming. Both are stand-ins for an answer the
     SERVICE owns and is still writing.
     Persisting either is actively harmful, not just wasteful: on reload it restores as a
     result-less husk that renders "this answer wasn't saved", and because the husk keeps the
     thread's local length equal to the server's it then WINS the local-vs-server merge —
     so the real answer stays hidden even after the run has completed. */
  messages = messages.filter((m) => {
    if (m.role !== "assistant") return true;
    const pending =
      (m as { liveRun?: boolean }).liveRun ||
      // an agent-routed message with no cached answer = the run is still in flight
      (m.intent === "riko-brain" && !!m.brainQuestion && !m.brainResult);
    return !(pending && !m.agentResult);
  });
  if (messages.length === 0) return;
  let stamp = 0;
  try {
    stamp = Date.now();
  } catch {
    stamp = _now;
  }
  /* Did anything NEW happen, or are we just re-saving a thread the user opened to read?
     Every message of a restored thread is tagged `restored`, so an untagged one is something
     this session produced. Opening an old chat must not touch `lastActive`: it would relabel
     the row "just now" and jump it to the top of the sidebar, which reads as "this conversation
     was active" when the user only looked at it. Only a real turn is activity. */
  const isActivity = messages.some((m) => !(m as { restored?: boolean }).restored);

  const existing = _conversations.find((c) => c.id === id);
  const title = deriveTitle(messages);
  if (existing) {
    existing.messages = messages;
    existing.title = existing.pinnedTitle ?? title;
    if (isActivity) existing.lastActive = stamp;
  } else {
    _conversations.unshift({
      id,
      title,
      company,
      messages,
      createdAt: stamp,
      lastActive: stamp,
    });
  }
  persist();
  notify();
}

export function deleteConversation(id: string): void {
  _conversations = _conversations.filter((c) => c.id !== id);
  persist();
  notify();
  // Optimistic: the row is already gone from the UI. A failed server delete would resurface
  // it on the next hydrate, which is the honest outcome — better than pretending.
  void api.deleteThread(id, _activeCompanyId).catch(() => {});
}

export function renameConversation(id: string, title: string): void {
  const c = _conversations.find((x) => x.id === id);
  if (c) {
    c.title = title.trim() || c.title;
    c.pinnedTitle = c.title; // manual title — auto-derive won't overwrite
    persist();
    notify();
    void api.patchThread(id, { title: c.title }, _activeCompanyId).catch(() => {});
  }
}

export function togglePin(id: string): void {
  const c = _conversations.find((x) => x.id === id);
  if (c) {
    c.pinned = !c.pinned;
    persist();
    notify();
    void api.patchThread(id, { pinned: c.pinned }, _activeCompanyId).catch(() => {});
  }
}

/* ═══════════════════════════════════════════════════════════════
   Server-backed history

   The store above stays the UI's source of truth for the CURRENT render — that is what makes
   a tab-switch instant and keeps the components unchanged. What changes is where its contents
   come from: the server, page by page.

   MERGE RULE during dual-write: a locally-known conversation WINS over the server's summary
   of it. Local is a superset right now — it also holds turns the agent didn't produce (legacy
   brain answers, procedure launches, OCR uploads), which the service never wrote. The server
   contributes what local structurally cannot: threads from another device, and everything
   once localStorage is deleted (phase 4). Neither side is authoritative alone until then.
   ═══════════════════════════════════════════════════════════════ */

/** Active company id (live company, not the mock shortName). History is scoped per company, so
 *  this is part of the identity of "which history". */
let _activeCompanyId: number | null = null;
let _nextCursor: string | null = null;
let _loading = false;
let _search = "";
/** Set once a server page has landed, so the UI can tell "still loading" from "nothing". */
let _hydrated = false;

export interface HistoryPaging {
  loading: boolean;
  hasMore: boolean;
  hydrated: boolean;
  search: string;
}

export function getHistoryPaging(): HistoryPaging {
  return { loading: _loading, hasMore: _nextCursor !== null, hydrated: _hydrated, search: _search };
}

export function useHistoryPaging(): HistoryPaging {
  const [, setTick] = useState(0);
  useEffect(() => subscribeToHistory(() => setTick((t) => t + 1)), []);
  return getHistoryPaging();
}

const toMs = (iso: string): number => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
};

/** Fold one page of server summaries into the store. Local rows keep their messages and only
 *  take the server's title/pin/last_active; unknown rows arrive as `remote` shells whose
 *  messages load on open. */
function mergeServerPage(threads: api.ThreadSummary[], company: string): void {
  for (const t of threads) {
    const existing = _conversations.find((c) => c.id === t.id);
    if (existing) {
      existing.title = existing.pinnedTitle ?? t.title ?? existing.title;
      existing.pinned = t.pinned;
      existing.lastActive = Math.max(existing.lastActive, toMs(t.last_active));
      continue;
    }
    _conversations.push({
      id: t.id,
      title: t.title || "New chat",
      company,
      messages: [],
      createdAt: toMs(t.created_at),
      lastActive: toMs(t.last_active),
      pinned: t.pinned,
      remote: true,
    });
  }
}

/** Scope the store to a company and (re)load page 1. Call on sign-in and on company switch. */
export async function setActiveCompany(companyId: number | null, company = ""): Promise<void> {
  if (companyId === _activeCompanyId && _hydrated) return;
  _activeCompanyId = companyId;
  /* Drop remote-only rows from the previous company. Local rows are left alone: they are this
     browser's own history and the dual-write localStorage blob is not company-partitioned, so
     discarding them would lose chats. Their company field is what the sidebar filters on. */
  _conversations = _conversations.filter((c) => !c.remote);
  _nextCursor = null;
  _hydrated = false;
  notify();
  await hydrateHistory(company);
  /* Import AFTER the first page: we need to know which threads the server already has before
     deciding what to upload. Called here rather than inside hydrateHistory because the import
     re-hydrates when it finishes, and that would recurse. */
  if (_activeUserId) void importLocalHistory(_activeUserId, company);
}

/** Load page 1 (20 threads) for the active company. Never throws: with no server thread store
 *  the chat must keep working exactly as it does today. */
export async function hydrateHistory(company = ""): Promise<void> {
  if (_loading) return;
  _loading = true;
  notify();
  try {
    const page = await api.listThreads({
      companyId: _activeCompanyId,
      limit: PAGE_SIZE,
      q: _search || null,
    });
    mergeServerPage(page.threads, company);
    _nextCursor = page.nextCursor;
    _hydrated = true;
  } catch {
    // not_configured / backend_unavailable / signed out → stay on local history.
    _hydrated = true;
  } finally {
    _loading = false;
    notify();
  }
}

/** "Load more" — the next 20, appended. */
export async function loadMoreConversations(company = ""): Promise<void> {
  if (_loading || !_nextCursor) return;
  _loading = true;
  notify();
  try {
    const page = await api.listThreads({
      companyId: _activeCompanyId,
      limit: PAGE_SIZE,
      cursor: _nextCursor,
      q: _search || null,
    });
    mergeServerPage(page.threads, company);
    _nextCursor = page.nextCursor;
  } catch {
    _nextCursor = null; // don't spin on a broken cursor
  } finally {
    _loading = false;
    notify();
  }
}

/** Server-side title search. The old client-side filter could only see the
 *  threads already loaded, so with pagination it silently missed older matches. Resets to
 *  page 1 for the new query. */
export async function setHistorySearch(q: string, company = ""): Promise<void> {
  const next = q.trim();
  if (next === _search) return;
  _search = next;
  _nextCursor = null;
  /* Remote shells are results of the PREVIOUS query — drop them so a narrowing search can't
     leave stale rows on screen. Local rows stay and are filtered client-side by the panel. */
  _conversations = _conversations.filter((c) => !c.remote);
  notify();
  await hydrateHistory(company);
}

export const PAGE_SIZE = 20;

/* ── non-agent turns ──────────────────────────────────────────────────────────
   The service writes both turns of an AGENT exchange, so re-posting those from here would show
   every agent answer twice. Everything else must be posted, because once localStorage is gone
   an unpersisted turn is a turn that vanishes on reload: legacy RikoBrainCard answers whenever
   the kill switch or `not_configured` falls back, procedure launches, voucher flows, OCR
   uploads, and canned/mock intents. */

/** Did the SERVICE write this message's turn? True for the agent card's assistant message and
 *  for the user message that triggered it. Mirrors the render gate in chat.tsx. */
function isAgentAuthored(m: ChatMessage, next: ChatMessage | undefined, agentActive: boolean): boolean {
  const isAgentAssistant = (x: ChatMessage | undefined): boolean =>
    !!x &&
    x.role === "assistant" &&
    x.intent === "riko-brain" &&
    // `brainQuestion` is what actually routes a message to a card; without it the message
    // renders as something else entirely.
    !!(x as Extract<ChatMessage, { role: "assistant" }>).brainQuestion &&
    agentActive;
  if (m.role === "assistant") return isAgentAssistant(m);
  // A user question is service-written exactly when the answer beneath it came from the agent.
  return isAgentAssistant(next);
}

/** Threads whose non-agent turns are already posted, by client key, so a re-render doesn't
 *  re-POST. The server dedupes too (006 client_id) — this just avoids the request. */
const _pushed = new Map<string, Set<string>>();

/**
 * Post any non-agent turns of this conversation the server doesn't have yet.
 *
 * The client key is the turn's INDEX in the thread, not the message id: chat message ids come
 * from a counter that resets every page load, so they repeat across loads and cannot identify a
 * turn. Index is stable because turns are append-only.
 *
 * Best-effort and fire-and-forget: chat must not stall or fail because a transcript write did.
 */
export async function syncNonAgentTurns(
  convoId: string,
  messages: ChatMessage[],
  agentActive: boolean,
  title?: string,
): Promise<void> {
  if (!messages.length) return;
  let seen = _pushed.get(convoId);
  if (!seen) {
    seen = new Set();
    _pushed.set(convoId, seen);
  }

  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    // Restored turns are already in the store — that is where they came from.
    if ((m as { restored?: boolean }).restored) continue;
    if (isAgentAuthored(m, messages[i + 1], agentActive)) continue;

    const clientId = `t${i}`;
    if (seen.has(clientId)) continue;

    const payload = api.buildMessagePayload(m as unknown as Record<string, unknown>);
    if (!payload) {
      seen.add(clientId); // nothing storable (a typing placeholder) — don't retry it
      continue;
    }
    try {
      await api.appendTurn(convoId, m.role === "assistant" ? "assistant" : "user", payload, {
        title,
        companyId: _activeCompanyId,
        clientId,
      });
      seen.add(clientId);
    } catch {
      return; // server not ready — leave it unmarked and try again on the next turn
    }
  }
}

/* ── one-time import of this browser's existing history (plan phase 3) ─────────
   Decision 6: import from the browser, NOT a backfill from agent.runs. The local blob is the
   only place with full fidelity — it already holds the charts and tables — whereas rebuilding
   from `final` would produce visibly thinner turns.

   Idempotent twice over: a per-(browser, user) flag skips the work entirely on later loads,
   and every turn insert is ON CONFLICT DO NOTHING server-side, so a half-finished import
   resumes rather than duplicating. */

const IMPORT_KEY = "riko_chat_imported_v1:";

function importDone(userId: string): boolean {
  try {
    return window.localStorage.getItem(IMPORT_KEY + userId) === "1";
  } catch {
    return true; // no storage → nothing to import from anyway
  }
}

function markImportDone(userId: string): void {
  try {
    window.localStorage.setItem(IMPORT_KEY + userId, "1");
  } catch {
    /* ignore */
  }
}

/**
 * Upload conversations this browser has but the server doesn't.
 *
 * Only threads absent from the server are sent: a thread the service already wrote turns for
 * must not have the local copy layered on top, or the transcript would show every agent
 * exchange twice. Best-effort — a failed import leaves the flag unset so the next load retries,
 * and local history keeps working regardless.
 */
export async function importLocalHistory(userId: string, company = ""): Promise<number> {
  if (typeof window === "undefined" || !userId || importDone(userId)) return 0;

  // Local-only: `remote` rows came FROM the server, and empty ones have nothing to send.
  const candidates = _conversations.filter((c) => !c.remote && c.messages.length > 0);
  if (!candidates.length) {
    markImportDone(userId);
    return 0;
  }

  let imported = 0;
  for (const convo of candidates) {
    try {
      // Does the server already know this thread? Cheap per-thread check, and the only way to
      // avoid double-writing a thread the service authored.
      const existing = await api.fetchTurns(convo.id, { companyId: _activeCompanyId, limit: 1 });
      if (existing.turns.length > 0) continue;
    } catch (e) {
      // 404 = unknown thread → import it. Anything else (503/409) → stop; the server isn't
      // ready and we must not half-import with the flag set.
      if (!(e instanceof api.HistoryUnavailable) || e.code !== "http_404") return imported;
    }

    for (const m of convo.messages) {
      const payload = api.buildMessagePayload(m as unknown as Record<string, unknown>);
      if (!payload) continue;
      const role = (m as { role?: string }).role === "assistant" ? "assistant" : "user";
      try {
        await api.appendTurn(convo.id, role, payload, {
          title: convo.pinnedTitle ?? convo.title,
          companyId: _activeCompanyId,
        });
      } catch {
        return imported; // leave the flag unset so the next load resumes
      }
    }
    if (convo.pinned) {
      await api.patchThread(convo.id, { pinned: true }, _activeCompanyId).catch(() => {});
    }
    imported += 1;
  }

  markImportDone(userId);
  if (imported) await hydrateHistory(company); // pull the imported threads back as server rows
  return imported;
}

/**
 * The messages for a conversation, fetching from the server when this device doesn't have
 * them. Returns [] if there is nothing to show.
 *
 * Local first, deliberately: during dual-write the local copy is the superset (see the merge rule above).
 * The server path is what makes another device — or a browser after localStorage removal —
 * able to reopen a thread at all, and it is where charts and tables come back from.
 */
export async function openConversationMessages(
  id: string,
): Promise<{ messages: ChatMessage[]; openRun: api.OpenRun | null }> {
  const local = _conversations.find((c) => c.id === id);

  /* Always ask the server, even when this device has the messages: it is the only way to learn
     that a run is STILL IN FLIGHT in this thread (started on another tab/device, or before a
     reload). Local messages are used immediately by the caller; this call refines them. */
  try {
    const res = await api.fetchTurns(id, { companyId: _activeCompanyId, limit: TURN_PAGE });
    const fromServer = turnsToMessages(res.turns);
    // Local wins when it has more (the dual-write superset — see the merge rule above).
    const messages =
      local && local.messages.length >= fromServer.length ? local.messages : fromServer;
    if (local) {
      local.messages = messages;
      local.remote = false;
      local.title = local.pinnedTitle ?? res.thread.title ?? local.title;
    }
    notify();
    return { messages, openRun: res.openRun };
  } catch {
    return { messages: local?.messages ?? [], openRun: null };
  }
}

export const TURN_PAGE = 30;

/**
 * Stored turns → the ChatMessage list the chat renders.
 *
 * Turns arrive newest-first (that is what makes "load earlier" just another page), so they are
 * reversed here. Each assistant turn is rehydrated into `agentResult`, which is exactly the
 * prop the card already accepts — so charts and tables render from the snapshot and, crucially,
 * the card does NOT start a new run — never re-bill just to redisplay an answer.
 */
export function turnsToMessages(turns: api.StoredTurn[]): ChatMessage[] {
  const ordered = [...turns].sort((a, b) => a.seq - b.seq);
  const out: ChatMessage[] = [];
  let lastQuestion = "";

  for (const t of ordered) {
    /* A whole-message turn (non-agent, or imported local history) restores verbatim — the
       client stored a ChatMessage, so there is nothing to rebuild. Checked first because such
       a turn can be either role. */
    const whole = api.messageFromPayload(t.payload);
    if (whole) {
      if (whole.role === "user" && typeof whole.text === "string") lastQuestion = whole.text;
      out.push({ ...(whole as unknown as ChatMessage), id: `s-m-${t.seq}` } as ChatMessage);
      continue;
    }

    if (t.role === "user") {
      const text = api.userTurnText(t.payload);
      lastQuestion = text;
      const files = api.userTurnAttachments(t.payload);
      out.push({
        id: `s-u-${t.seq}`,
        role: "user",
        text,
        intent: "riko-brain",
        ...(files.length ? { attachments: files.map((f) => ({ fileName: f.fileName, kind: "bill" as const })) } : {}),
      } as ChatMessage);
      continue;
    }

    const rehydrated = api.rehydrateAnswer(t.payload, lastQuestion);
    if (!rehydrated) continue;
    out.push({
      id: `s-a-${t.seq}`,
      role: "assistant",
      intent: "riko-brain",
      brainQuestion: lastQuestion,
      // Shapes match AgentCardResult; the cast keeps this module free of a chat.tsx import
      // cycle (chat.tsx already imports this file).
      agentResult: rehydrated as unknown as NonNullable<
        Extract<ChatMessage, { role: "assistant" }>["agentResult"]
      >,
    } as ChatMessage);
  }
  return out;
}

/** Wipe all conversations from the store (and localStorage). */
export function clearChatHistory(): void {
  _conversations = [];
  setActiveId(null);
  persist();
  resetBrainConversation(); // clear the brain's multi-turn memory too
  notify();
}

/* ── Display helpers (shared with the history panel) ──────────── */
export function relativeTime(ts: number): string {
  let now: number;
  try {
    now = Date.now();
  } catch {
    return "";
  }
  const diff = now - ts;
  if (diff < 60_000) return "just now";
  if (diff < HOUR) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h ago`;
  if (diff < 2 * DAY) return "yesterday";
  if (diff < 7 * DAY) return `${Math.floor(diff / DAY)}d ago`;
  return `${Math.floor(diff / DAY)}d ago`;
}

export interface HistoryGroup {
  label: string;
  items: Conversation[];
}

/** Bucket conversations into Today / Yesterday / Previous 7 days / Older. */
export function groupByRecency(convos: Conversation[]): HistoryGroup[] {
  let now = _now;
  try {
    now = Date.now();
  } catch {
    /* keep _now */
  }
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();
  const groups: Record<string, Conversation[]> = {
    Pinned: [],
    Today: [],
    Yesterday: [],
    "Previous 7 days": [],
    Older: [],
  };
  for (const c of convos) {
    if (c.pinned) {
      groups.Pinned.push(c);
      continue;
    }
    if (c.lastActive >= todayMs) groups.Today.push(c);
    else if (c.lastActive >= todayMs - DAY) groups.Yesterday.push(c);
    else if (c.lastActive >= todayMs - 7 * DAY) groups["Previous 7 days"].push(c);
    else groups.Older.push(c);
  }
  return (["Pinned", "Today", "Yesterday", "Previous 7 days", "Older"] as const)
    .map((label) => ({ label, items: groups[label] }))
    .filter((g) => g.items.length > 0);
}
