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
let _activeId: string | null = loadActiveIdFromStorage(); // survives reload
let _seq = 0;

/** Scope the store to a user. Loads their conversations from localStorage,
 *  strips any legacy demo-seed IDs, and (once per browser) migrates the old
 *  un-scoped blob into the first user's namespace. Calling with `null`
 *  (sign-out) empties the store. Notifies subscribers so the UI re-renders. */
export function setActiveUser(userId: string | null): void {
  const newKey = userId ? historyKey(userId) : null;
  if (newKey === _activeUserKey) return;
  _activeUserKey = newKey;
  if (userId) migrateLegacyOnce(userId);
  const loaded = newKey ? loadFromKey(newKey) : null;
  const purged = (loaded ?? []).filter((c) => !LEGACY_SEED_IDS.has(c.id));
  _conversations = purged;
  // Persist only when we actually stripped legacy seed IDs from an existing
  // stored blob — don't touch new users' localStorage on first sign-in.
  if (loaded !== null && purged.length !== loaded.length) persist();
  _activeId = null; // reset the "active chat" cursor across user swaps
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
  let stamp = 0;
  try {
    stamp = Date.now();
  } catch {
    stamp = _now;
  }
  const existing = _conversations.find((c) => c.id === id);
  const title = deriveTitle(messages);
  if (existing) {
    existing.messages = messages;
    existing.title = existing.pinnedTitle ?? title;
    existing.lastActive = stamp;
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
}

export function renameConversation(id: string, title: string): void {
  const c = _conversations.find((x) => x.id === id);
  if (c) {
    c.title = title.trim() || c.title;
    c.pinnedTitle = c.title; // manual title — auto-derive won't overwrite
    persist();
    notify();
  }
}

export function togglePin(id: string): void {
  const c = _conversations.find((x) => x.id === id);
  if (c) {
    c.pinned = !c.pinned;
    persist();
    notify();
  }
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
