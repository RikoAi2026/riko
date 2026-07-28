/* ═══════════════════════════════════════════════════════════════
   Text hygiene for anything the user reads. Two independent problems, both observed live on
   dev 2026-07-27 and both fixed deterministically rather than by asking the model nicely.
   ═══════════════════════════════════════════════════════════════ */

/* ── 1. internal id citations in the answer ────────────────────────────────────
   The model is given cell ids (c1, c2…) and table ids (t1, t2…) so it can reference figures
   in the STRUCTURED final_answer.figures array. It also writes them inline in the prose:

     "Net sales: ₹4,97,21,671 (c1)"
     "Other Marketing & Advertisement — ₹2,13,82,251 (table t11)"

   Those are internal plumbing — meaningless and slightly alarming to a CFO. Stripped here
   rather than trusted to prompt discipline. Numbers are untouched, so the figure guard is
   unaffected either way. */

/** `(c1)`, `(t7)`, `(table t11)`, `(cell c3)`, `(c1, c2)`, `(table)` — with the space before. */
const REF_RE =
  /\s*\((?:table|cell|ref)?\s*(?:[ct]\d+)(?:\s*(?:,|and|&)\s*(?:[ct]\d+))*\s*\)|\s*\((?:table|cell)\)/gi;

/**
 * Remove internal cell/table citations from user-facing prose, then tidy the punctuation and
 * whitespace they leave behind. Idempotent; leaves clean text byte-identical.
 */
export function stripRefs(text: string): string {
  if (!text) return text;
  return text
    .replace(REF_RE, "")
    // a stripped ref can leave " ." / " ," / doubled spaces / a space before a newline
    .replace(/[ \t]+([.,;:!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+$/gm, "");
}

/* ── 2. the live reasoning trail ───────────────────────────────────────────────
   `step_intent` is built from whatever prose the model streams before its tool calls. That was
   shown verbatim as the step headline — and it reached 3002 characters, containing markdown
   tables, entire draft narratives, and the model's own deliberation
   ("The user is pointing out that I included figures…"). The trail is meant to read as a
   sequence of short "here's what I'm doing" lines, so we distil one. */

const HEADLINE_MAX = 150;

/** Lines that are never a useful step description. */
const isNoise = (l: string): boolean =>
  !l ||
  l.startsWith("|") ||            // markdown table row
  /^[-|: ]+$/.test(l) ||          // table separator / rule
  /^#{1,6}\s/.test(l) ||          // heading — the answer's structure, not an intent
  /^```/.test(l);                 // fence

/**
 * Distil a short, human step description from the model's streamed prose.
 * Returns "" when nothing sensible remains — the caller then emits no headline, which is
 * better than showing a table fragment.
 */
export function stepHeadline(raw: string, max = HEADLINE_MAX): string {
  if (!raw) return "";
  const firstProse = raw
    .split("\n")
    .map((l) => l.trim())
    .find((l) => !isNoise(l));
  if (!firstProse) return "";

  // Strip inline markdown emphasis + internal ids so the headline reads as plain speech.
  let s = stripRefs(firstProse)
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/\*(.+?)\*/g, "$1")
    .replace(/`(.+?)`/g, "$1")
    .trim();

  // First sentence only. Avoid splitting on a decimal point or an abbreviation.
  const m = s.match(/^(.{0,400}?[.!?])(\s|$)/);
  if (m && !/\d[.]\d*$/.test(m[1])) s = m[1];

  s = s.trim();
  if (s.length <= max) return s;
  // Cut on a word boundary, never mid-word.
  const cut = s.slice(0, max);
  const sp = cut.lastIndexOf(" ");
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[,;:.\s]+$/, "") + "…";
}
