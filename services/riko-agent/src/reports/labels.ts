/* ═══════════════════════════════════════════════════════════════
   The HEADER of a statement: what it is about, and which years it covers.

   A live run produced this header in the chat side panel:

       Ledger Account
       company 77 · All time

   Three things a reader needs, and none of them present: whose ledger, whose books, which years.
   Every one of them is knowable at build time — the ledger name is on the rows, the company name is
   in `companies`, and the years are the span of the vouchers actually shown — so none of them
   belongs in the header as a placeholder. This module derives the two that come off the rows.

   The FY convention is India's: 1 April → 31 March. "FY 24-25" is the year that began April 2024.
   ═══════════════════════════════════════════════════════════════ */

import type { PrimitiveRow } from "../tools/types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The FY a date falls in, named by the year it STARTED: 2025-03-20 → 2024 (i.e. FY 24-25). */
export function fyStartYear(iso: string): number {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  return m >= 4 ? y : y - 1;
}

const yy = (year: number): string => String(year % 100).padStart(2, "0");

/**
 * "FY 24-25" for one financial year, "FY 20-25" for a span of several.
 *
 * The compact multi-year form is deliberate: a ledger opened in 2020 and last touched in 2024 reads
 * as one continuous account, not as five separate years, which is how a CA describes it too.
 */
export function fyLabel(fromIso: string, toIso: string): string {
  const start = fyStartYear(fromIso);
  const end = fyStartYear(toIso);
  return start === end
    ? `FY ${yy(start)}-${yy(start + 1)}`
    : `FY ${yy(start)}-${yy(end + 1)}`;
}

/** "1 Apr 2025" — for a window that is not a whole financial year. */
function dayLabel(iso: string): string {
  const y = iso.slice(0, 4);
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  if (!y || !m || !d) return iso;
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** A window aligned to 1 April → 31 March, so it can be named as a financial year. */
function isFyAligned(fromIso: string, toIso: string): boolean {
  return fromIso.slice(5) === "04-01" && toIso.slice(5) === "03-31";
}

/**
 * Name a window the way the books are talked about: as a financial year when it is one, and as
 * plain dates when it is not (a quarter, a trailing twelve months, an as-of window). Never as an
 * ISO pair — "2025-04-01 → 2026-03-31" is the same information a reader has to decode.
 */
export function windowLabel(fromIso: string, toIso: string): string {
  if (!fromIso || !toIso) return "";
  if (isFyAligned(fromIso, toIso)) return fyLabel(fromIso, toIso);
  return `${dayLabel(fromIso)} – ${dayLabel(toIso)}`;
}

/** The earliest and latest date present in `field` across `rows`, or null when none carry one. */
export function dateSpan(rows: PrimitiveRow[], field: string): { from: string; to: string } | null {
  let from = "";
  let to = "";
  for (const row of rows) {
    const iso = isoOf((row as Record<string, unknown>)[field]);
    if (!iso) continue;
    if (!from || iso < from) from = iso;
    if (!to || iso > to) to = iso;
  }
  return from && to ? { from, to } : null;
}

/** node-pg hands back a Date for a `date` column; read its LOCAL parts (see interpret.ts isoDate —
 *  toISOString() shifts every row of a statement back a day in +05:30). */
function isoOf(value: unknown): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  }
  if (typeof value === "string") return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : "";
  return "";
}

/**
 * What the statement is ABOUT — the ledger's own name ("Amazon"), read off the rows.
 *
 * Preferred over the name the model sent, because the RPC resolves a partial or differently-cased
 * request ("amazon" → "Amazon Seller Services Pvt Ltd") and the header should carry what the books
 * call the account. Falls back to what was asked when the rows do not name it (an empty statement),
 * then to the group when the report spans one, and finally to nothing so the caller can use the
 * report's own label.
 */
export function subjectOf(
  rows: PrimitiveRow[],
  field: string,
  asked: { ledgerName?: string; group?: string },
): string {
  const names = new Set<string>();
  for (const row of rows) {
    const v = (row as Record<string, unknown>)[field];
    if (typeof v === "string" && v.trim()) names.add(v.trim());
    if (names.size > 1) break;
  }
  if (names.size === 1) return [...names][0];
  // More than one ledger means a group-level statement: the group is the subject, not any one row.
  const order = names.size > 1 ? [asked.group, asked.ledgerName] : [asked.ledgerName, asked.group];
  return order.find((a) => a?.trim())?.trim() ?? "";
}
