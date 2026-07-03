/* ═══════════════════════════════════════════════════════════════
   kb-paginate — drain a token-paged AWS listing into one array.

   Several Bedrock list APIs (ListKnowledgeBaseDocuments, …) return at
   most `maxResults` items plus a `nextToken`; ignoring the token
   silently caps the result at the first page (the T13 bug: the doc
   list stopped at 100 with no signal that more existed). This helper
   loops the token until the listing is exhausted, with a hard page cap
   so a misbehaving cursor can't spin forever.

   Pure: no AWS, no React — the caller injects `fetchPage`, so this is
   unit-testable and the server-only SDK glue stays a thin wrapper.
   ═══════════════════════════════════════════════════════════════ */

export interface Page<T> {
  items: T[];
  /** Cursor for the next page; absent/empty means this was the last page. */
  nextToken?: string;
}

export interface CollectResult<T> {
  items: T[];
  pages: number;
  /** True if we stopped at `maxPages` while a cursor was still pending. */
  truncated: boolean;
}

/**
 * Repeatedly call `fetchPage` (passing the previous page's token) and
 * concatenate items in order until there is no next token or `maxPages`
 * is reached. Order across pages is preserved.
 */
export async function collectAllPages<T>(
  fetchPage: (token: string | undefined) => Promise<Page<T>>,
  maxPages = 50,
): Promise<CollectResult<T>> {
  const items: T[] = [];
  let token: string | undefined;
  let pages = 0;

  while (pages < maxPages) {
    const page = await fetchPage(token);
    items.push(...page.items);
    pages += 1;
    if (!page.nextToken) {
      return { items, pages, truncated: false };
    }
    token = page.nextToken;
  }

  // Hit the page cap with a token still pending — caller may log/surface this.
  return { items, pages, truncated: true };
}

export interface FilledPage<T> {
  items: T[];
  /** Token to resume the NEXT UI page; absent means the listing is exhausted. */
  nextCursor?: string;
  /** Number of underlying fetches made (includes drained empty pages). */
  pages: number;
  /** True if we stopped at `maxPages` while a cursor was still pending. */
  truncated: boolean;
}

/**
 * Drain pages — starting from `cursor` — until at least `minItems` items have
 * accumulated OR the listing is exhausted (no next token), then stop and hand
 * back the cursor to resume from.
 *
 * This exists because Bedrock's ListKnowledgeBaseDocuments paginates by internal
 * segment and can return many EMPTY pages, each still carrying a `nextToken`,
 * before the real documents appear. The AWS pagination contract is explicit that
 * an empty page with a token does NOT mean end-of-results — the only end signal
 * is an absent token (see DynamoDB Scan/Query pagination docs). A naive "one
 * fetch per UI page" therefore renders an empty first page as an empty KB. This
 * helper skips those empty/sparse pages server-side so a UI page is never blank
 * while more results exist.
 *
 * `nextCursor` is the token for the page AFTER the last one drained (undefined
 * when the listing ended), so callers can thread it straight into the next call.
 * A page may overshoot `minItems` (we never split a single underlying page), so
 * `items.length` can exceed `minItems` — that is lossless and intended.
 */
export async function collectUntilFilled<T>(
  fetchPage: (token: string | undefined) => Promise<Page<T>>,
  opts: { cursor?: string; minItems: number; maxPages?: number },
): Promise<FilledPage<T>> {
  const maxPages = opts.maxPages ?? 200;
  const items: T[] = [];
  let token = opts.cursor;
  let pages = 0;

  while (pages < maxPages) {
    const page = await fetchPage(token);
    items.push(...page.items);
    pages += 1;
    const next = page.nextToken || undefined;
    if (!next) return { items, nextCursor: undefined, pages, truncated: false };
    token = next;
    if (items.length >= opts.minItems) return { items, nextCursor: token, pages, truncated: false };
  }

  // Hit the page cap with a token still pending — caller may log/surface this.
  return { items, nextCursor: token, pages, truncated: true };
}
