/* ═══════════════════════════════════════════════════════════════
   English-only guard.

   WHY THIS EXISTS: both models in the chain are Chinese-origin — `zai.glm-5` (Zhipu) as
   orchestrator and `moonshotai.kimi-k2.5` (Moonshot) as fallback. Both are bilingual and
   will occasionally emit Chinese prose, which is unacceptable in a CFO answer for an Indian
   SMB. A prompt instruction alone is not a control (models drift); this is the deterministic
   backstop, in the same spirit as the figure guard: detect, feed back once, never ship it.

   WHAT WE DETECT — CJK ONLY, deliberately narrow.
   We do NOT reject "non-ASCII", because legitimate content here is full of it:
     • ₹ and other symbols;
     • typographic punctuation (— ' ") the model uses freely;
     • Indic scripts — an Indian tenant's Tally books can genuinely contain party, ledger
       or stock-item names in Devanagari, Tamil, Telugu, Gujarati, Bengali…
   Rejecting those would corrupt correct answers that quote a real ledger name. So the guard
   targets exactly the failure observed: Han / Kana / Hangul / CJK punctuation / fullwidth
   forms.

   KNOWN, ACCEPTED FALSE POSITIVE: a stock item legitimately named in Chinese (imported
   goods) would trip this. Judged worth it — that is rare, and the alternative is shipping
   Chinese prose to a CFO. If it ever bites, the fix is to allow CJK runs that appear
   verbatim in a tool result, not to weaken the guard.
   ═══════════════════════════════════════════════════════════════ */

/** CJK ranges. Kept explicit (not \p{Script=Han}) so the intent is auditable:
 *    3000-303F  CJK symbols & punctuation (、。「」)
 *    3040-30FF  Hiragana + Katakana
 *    3400-4DBF  CJK Unified Ext A
 *    4E00-9FFF  CJK Unified (the bulk of Chinese)
 *    AC00-D7AF  Hangul syllables
 *    F900-FAFF  CJK compatibility ideographs
 *    FF00-FFEF  Halfwidth/fullwidth forms (１２３，)
 */
const CJK_RE =
  /[　-〿぀-ヿ㐀-䶿一-鿿가-힯豈-﫿＀-￯]/;
const CJK_RE_G = new RegExp(CJK_RE.source, "g");

/** Does this text contain CJK characters? */
export function containsCJK(text: string): boolean {
  return CJK_RE.test(text);
}

/**
 * The offending characters, de-duplicated and capped — for model feedback and telemetry.
 * Returns [] for clean text, so `findCJK(t).length === 0` reads as "is English-safe".
 */
export function findCJK(text: string, cap = 12): string[] {
  const hits = text.match(CJK_RE_G);
  if (!hits) return [];
  return [...new Set(hits)].slice(0, cap);
}

/**
 * Strip CJK characters and tidy the whitespace they leave behind. Used ONLY for the live
 * reasoning trail (step_intent), where dropping a headline is better than showing Chinese
 * and there is no opportunity to ask the model again mid-stream. Never used on the final
 * answer — a half-scrubbed narrative would be worse than an honest failure.
 */
export function stripCJK(text: string): string {
  return text.replace(CJK_RE_G, "").replace(/\s{2,}/g, " ").trim();
}

/**
 * Is a model-authored string safe to show the user? Blank/whitespace counts as safe —
 * emptiness is handled by the callers' own checks, not here.
 */
export function isEnglishSafe(text: string | undefined | null): boolean {
  return !text || !containsCJK(text);
}
