"use client";

/* ═══════════════════════════════════════════════════════════════
   usePartyPriorityMap — per-party MANUAL priority override on top of
   the aging-derived default (priorityFromDays).

   The Outstanding receivables table lets the operator pick a priority
   (P0–P3) per row from a dropdown when the auto (days-based) priority
   doesn't match how they actually want to chase that party. The choice
   is persisted client-side (localStorage), keyed by party name, and
   overlaid on the computed default at render time.

   Mirrors usePartyFollowUpMap: full map exposed at the top of the
   screen (Rules-of-Hooks safe for the row .map()), live same-tab sync
   via CustomEvent, cross-tab sync via the native storage event.
   ═══════════════════════════════════════════════════════════════ */

import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "riko:party-priority";
const EVENT_NAME = "riko:party-priority-changed";

export type Priority = "P0" | "P1" | "P2" | "P3";
export const PRIORITY_OPTIONS: readonly Priority[] = ["P0", "P1", "P2", "P3"] as const;

export type PartyPriorityMap = Record<string, Priority>;

function readMap(): PartyPriorityMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

export function usePartyPriorityMap(): readonly [
  map: PartyPriorityMap,
  setPriority: (partyName: string, next: Priority) => void,
] {
  // SSR-safe: start empty, hydrate after mount.
  const [overrides, setOverrides] = useState<PartyPriorityMap>({});

  useEffect(() => {
    setOverrides(readMap());
  }, []);

  // Same-tab live sync — a change in one row reaches every row.
  useEffect(() => {
    const handler = () => setOverrides(readMap());
    window.addEventListener(EVENT_NAME, handler);
    return () => window.removeEventListener(EVENT_NAME, handler);
  }, []);

  // Cross-tab sync.
  useEffect(() => {
    const handler = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setOverrides(readMap());
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }, []);

  const setPriority = useCallback((partyName: string, next: Priority) => {
    const current = readMap();
    const updated: PartyPriorityMap = { ...current, [partyName]: next };
    setOverrides(updated);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      window.dispatchEvent(new CustomEvent(EVENT_NAME));
    } catch {
      // private mode / quota — in-memory state still updates.
    }
  }, []);

  return [overrides, setPriority] as const;
}
