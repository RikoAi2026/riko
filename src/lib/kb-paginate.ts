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
