"use client";

/* ═══════════════════════════════════════════════════════════════
   use-pending-entries — runtime store for entries Riko has STAGED
   for Tally (the "Post to Tally" action), pending a human checker.

   Mirrors the chat-jobs store in use-chat-procedure-job.ts: a tiny
   module-level pub-sub. When a voucher is posted from the preview pane,
   it lands here as a pending Entry; the Entries screen merges these
   ahead of the static ENTRIES seed so the correct approver sees it in
   their queue.

   Honesty: this stages an entry for REVIEW. Nothing is written to Tally
   (Riko is read-only today); the entry sits in "pending" until the
   right person approves and posts it. Maker != checker is preserved by
   the createdByRole carried on each entry.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import type { Entry } from "@/lib/data";

const _pendingEntries: Entry[] = [];
const _subs = new Set<() => void>();

function notify() {
  for (const fn of _subs) fn();
}

/** Stage a new entry for review. Newest first. */
export function addPendingEntry(entry: Entry) {
  _pendingEntries.unshift(entry);
  notify();
}

export function subscribeToPendingEntries(fn: () => void): () => void {
  _subs.add(fn);
  return () => {
    _subs.delete(fn);
  };
}

/** Reset the staged-entries store — used by the demo "Reset" control. */
export function clearPendingEntries(): void {
  _pendingEntries.length = 0;
  notify();
}

/** Hook — re-renders when the staged list changes. Returns the live
 *  module array (same ref); callers key memos off `.length`. */
export function usePendingEntries(): Entry[] {
  const [, setTick] = useState(0);
  useEffect(
    () => subscribeToPendingEntries(() => setTick((t) => t + 1)),
    [],
  );
  return _pendingEntries;
}
