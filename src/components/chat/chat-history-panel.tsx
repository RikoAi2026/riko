"use client";

/* ═══════════════════════════════════════════════════════════════
   ChatHistoryPanel — Claude/Ramp-style conversation list.

   Desktop: a collapsible left rail. Mobile: a slide-in overlay
   (triggered from the context strip's "Chats" button). Reads the
   shared in-memory conversation store (use-chat-history.ts).
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import {
  Plus,
  Search,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Trash2,
  X,
} from "lucide-react";
import {
  useConversations,
  useHistoryPaging,
  loadMoreConversations,
  setHistorySearch,
  groupByRecency,
  relativeTime,
  deleteConversation,
  togglePin,
  type Conversation,
} from "@/lib/use-chat-history";

interface Props {
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  /** Active company shortName. History is scoped per company (plan decision 1): a thread's
   *  answers came from one set of books, so showing it under another company's header would
   *  invite reading last year's figures as this company's. */
  company?: string;
}

function ConvRow({
  c,
  active,
  onSelect,
}: {
  c: Conversation;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <div
      className="group relative flex items-center rounded-lg transition-colors"
      style={{ background: active ? "color-mix(in srgb, var(--green) 13%, transparent)" : "transparent" }}
      onMouseEnter={(e) => {
        if (!active) (e.currentTarget as HTMLElement).style.background = "var(--bg-hover)";
      }}
      onMouseLeave={(e) => {
        if (!active) (e.currentTarget as HTMLElement).style.background = "transparent";
      }}
    >
      <button onClick={onSelect} className="flex-1 min-w-0 text-left px-2.5 py-2 cursor-pointer">
        <div className="flex items-center gap-1.5">
          {c.pinned && <Pin size={9} style={{ color: "var(--green)", flexShrink: 0 }} />}
          <span
            className="text-[12px] truncate font-medium"
            style={{ color: active ? "var(--text-1)" : "var(--text-2)" }}
          >
            {c.title}
          </span>
        </div>
        <span className="text-[12px]" style={{ color: "var(--text-4)" }}>
          {relativeTime(c.lastActive)}
        </span>
      </button>
      <div className="hidden group-hover:flex items-center gap-0.5 pr-1.5 flex-shrink-0">
        <button
          onClick={() => togglePin(c.id)}
          title={c.pinned ? "Unpin" : "Pin"}
          className="p-1 rounded cursor-pointer"
          style={{ color: "var(--text-4)" }}
        >
          <Pin size={12} />
        </button>
        <button
          onClick={() => deleteConversation(c.id)}
          title="Delete chat"
          className="p-1 rounded cursor-pointer"
          style={{ color: "var(--text-4)" }}
        >
          <Trash2 size={12} />
        </button>
      </div>
    </div>
  );
}

export function ChatHistoryPanel({
  activeId,
  onSelect,
  onNew,
  collapsed,
  onToggleCollapsed,
  mobileOpen,
  onCloseMobile,
  company = "",
}: Props) {
  const convos = useConversations();
  // Re-render every 60s so relative timestamps ("3h ago") and the recency
  // buckets stay fresh even when the store itself hasn't changed.
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);
  const paging = useHistoryPaging();

  /* Search is SERVER-side now (plan decision 5). The old client-side filter could only see
     the conversations already in the store, so with 20-per-page pagination a query matching an
     older chat returned "No chats match" until the user had clicked Load more enough times.
     Debounced so typing doesn't fire a request per keystroke; the local filter below still
     runs, because locally-known chats aren't all in the server's page yet during dual-write. */
  const [query, setQuery] = useState("");
  useEffect(() => {
    const t = setTimeout(() => void setHistorySearch(query, company), 250);
    return () => clearTimeout(t);
  }, [query, company]);

  const q = query.trim().toLowerCase();
  const scoped = company ? convos.filter((c) => !c.company || c.company === company) : convos;
  const filtered = q ? scoped.filter((c) => c.title.toLowerCase().includes(q)) : scoped;
  const groups = groupByRecency(filtered);

  // Collapsed desktop rail — icons only.
  if (collapsed) {
    return (
      <div
        className="hidden lg:flex flex-col items-center gap-2 pt-3 flex-shrink-0"
        style={{ width: 44, borderRight: "1px solid var(--border)", background: "var(--bg-secondary)" }}
      >
        <button
          onClick={onToggleCollapsed}
          title="Show chats"
          className="p-1.5 rounded-lg cursor-pointer"
          style={{ color: "var(--text-3)" }}
        >
          <PanelLeftOpen size={16} />
        </button>
        <button
          onClick={onNew}
          title="New chat"
          className="p-1.5 rounded-lg cursor-pointer"
          style={{ color: "var(--green)" }}
        >
          <Plus size={16} />
        </button>
      </div>
    );
  }

  const list = (
    <>
      <div className="flex items-center justify-between px-3 pt-3 pb-1.5">
        <span className="text-[12px] font-bold uppercase tracking-wider" style={{ color: "var(--text-3)" }}>
          Chats
        </span>
        <button
          onClick={onToggleCollapsed}
          title="Hide chats"
          className="hidden lg:inline-flex p-1 rounded cursor-pointer"
          style={{ color: "var(--text-4)" }}
        >
          <PanelLeftClose size={15} />
        </button>
        <button
          onClick={onCloseMobile}
          title="Close"
          className="lg:hidden inline-flex p-1 rounded cursor-pointer"
          style={{ color: "var(--text-4)" }}
        >
          <X size={16} />
        </button>
      </div>

      <div className="px-3 pb-2">
        <button
          onClick={() => {
            onNew();
            onCloseMobile();
          }}
          className="flex items-center justify-center gap-1.5 w-full px-3 py-2 rounded-lg text-[12px] font-semibold cursor-pointer transition-opacity hover:opacity-90"
          style={{ background: "color-mix(in srgb, var(--green) 14%, transparent)", color: "var(--green)" }}
        >
          <Plus size={14} /> New chat
        </button>
      </div>

      <div className="px-3 pb-2">
        <div
          className="flex items-center gap-1.5 px-2 py-1.5 rounded-md"
          style={{ background: "var(--bg-hover)", border: "1px solid var(--border)" }}
        >
          <Search size={12} style={{ color: "var(--text-4)", flexShrink: 0 }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats"
            className="bg-transparent outline-none text-[12px] w-full"
            style={{ color: "var(--text-1)" }}
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {groups.length === 0 && (
          <p className="px-2 py-3 text-[12px]" style={{ color: "var(--text-4)" }}>
            {/* Three genuinely different states. Saying "No chats match" while the first page
                is still in flight reads as data loss for a user who HAS history. */}
            {!paging.hydrated && paging.loading
              ? "Loading chats…"
              : q
                ? "No chats match."
                : "No chats yet."}
          </p>
        )}
        {groups.map((g) => (
          <div key={g.label} className="mb-2">
            <div
              className="px-2 py-1 text-[12px] font-semibold uppercase tracking-wider"
              style={{ color: "var(--text-4)" }}
            >
              {g.label}
            </div>
            {g.items.map((c) => (
              <ConvRow
                key={c.id}
                c={c}
                active={c.id === activeId}
                onSelect={() => {
                  onSelect(c.id);
                  onCloseMobile();
                }}
              />
            ))}
          </div>
        ))}

        {/* "Load more" — 20 at a time (plan decision 3). Rendered only when the server says
            another page exists, so it never appears for a user with a short history. */}
        {paging.hasMore && (
          <button
            onClick={() => void loadMoreConversations(company)}
            disabled={paging.loading}
            className="w-full mt-1 px-2 py-2 rounded-lg text-[12px] font-semibold cursor-pointer transition-opacity hover:opacity-80 disabled:cursor-default"
            style={{ color: "var(--text-3)", background: "var(--bg-hover)" }}
          >
            {paging.loading ? "Loading…" : "Load more"}
          </button>
        )}
      </div>
    </>
  );

  return (
    <>
      {/* Desktop rail */}
      <div
        className="hidden lg:flex lg:flex-col flex-shrink-0 min-h-0"
        style={{ width: 232, borderRight: "1px solid var(--border)", background: "var(--bg-secondary)" }}
      >
        {list}
      </div>

      {/* Mobile overlay */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.5)" }} onClick={onCloseMobile} />
          <div
            className="relative flex flex-col w-[80%] max-w-xs min-h-0"
            style={{ background: "var(--bg-secondary)", borderRight: "1px solid var(--border)" }}
          >
            {list}
          </div>
        </div>
      )}
    </>
  );
}
