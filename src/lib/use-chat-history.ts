"use client";

/* ═══════════════════════════════════════════════════════════════
   useChatHistory — conversation persistence + history store.

   Mirrors the runtime-job store pattern (use-chat-procedure-job.ts):
   a module-level array + a tiny pub/sub, so the chat survives a
   tab-switch (the module outlives the component) and a "history"
   list can read the same source. It resets to the curated SEEDS on a
   full page reload (in-memory only — same mock-state model as the rest
   of the prototype; flip to localStorage if real persistence is wanted).

   Honesty: this is simulated chat history on sample data.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import type { ChatMessage, Intent } from "@/components/screens/chat";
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

/* ── Seeds: a believable recent history for the demo ──────────── */
function u(id: string, text: string): ChatMessage {
  return { id, role: "user", text };
}
function a(id: string, intent: Intent): ChatMessage {
  return { id, role: "assistant", intent };
}

function buildSeeds(now: number): Conversation[] {
  return [
    {
      id: "conv-seed-1",
      title: "Who's overdue past 90 days?",
      company: "Bandra Soap",
      createdAt: now - 3 * HOUR,
      lastActive: now - 3 * HOUR,
      messages: [
        u("s1-u1", "Who owes me money past 90 days?"),
        a("s1-a1", "receivables"),
      ],
    },
    {
      id: "conv-seed-2",
      title: "How's the business this month?",
      company: "Bandra Soap",
      createdAt: now - DAY - 2 * HOUR,
      lastActive: now - DAY - 2 * HOUR,
      messages: [
        u("s2-u1", "How's the business this month?"),
        a("s2-a1", "mis"),
      ],
    },
    {
      id: "conv-seed-3",
      title: "Explore financing — Amazon receivable",
      company: "Bandra Soap",
      createdAt: now - 3 * DAY,
      lastActive: now - 3 * DAY,
      messages: [
        u("s3-u1", "Explore financing for my Amazon receivable"),
        a("s3-a1", "financing"),
      ],
    },
    {
      id: "conv-seed-4",
      title: "Revenue trend this year",
      company: "Bandra Soap",
      createdAt: now - 6 * DAY,
      lastActive: now - 6 * DAY,
      messages: [
        u("s4-u1", "Show me the revenue trend this year"),
        a("s4-a1", "revenue-trend"),
      ],
    },
  ];
}

/* ── The store ────────────────────────────────────────────────── */
let _now = 0;
try {
  _now = Date.now();
} catch {
  _now = 1_749_400_000_000; // stable fallback (~Jun 2026) if Date.now is unavailable
}
let _conversations: Conversation[] = buildSeeds(_now);
let _activeId: string | null = null; // survives tab-switch, null on fresh load
let _seq = 0;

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
  notify();
}

export function deleteConversation(id: string): void {
  _conversations = _conversations.filter((c) => c.id !== id);
  notify();
}

export function renameConversation(id: string, title: string): void {
  const c = _conversations.find((x) => x.id === id);
  if (c) {
    c.title = title.trim() || c.title;
    c.pinnedTitle = c.title; // manual title — auto-derive won't overwrite
    notify();
  }
}

export function togglePin(id: string): void {
  const c = _conversations.find((x) => x.id === id);
  if (c) {
    c.pinned = !c.pinned;
    notify();
  }
}

/** Reset to the curated seeds (wired into "Reset demo"). */
export function clearChatHistory(): void {
  let stamp = _now;
  try {
    stamp = Date.now();
  } catch {
    /* keep _now */
  }
  _conversations = buildSeeds(stamp);
  _activeId = null;
  resetBrainConversation(); // clear the brain's multi-turn memory too
  notify();
}

/* ── Display helpers (shared with the history panel) ──────────── */
export function relativeTime(ts: number): string {
  let now = ts;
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
