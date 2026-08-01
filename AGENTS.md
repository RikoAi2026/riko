<!-- BEGIN:nextjs-agent-rules -->
# Next.js 16 — the deltas that actually bite (distilled 2026-08-01, next@16.2.9)

This repo runs **Next.js 16 + React 19.2**, newer than most agents' training data. The
deltas below cover ~95% of what goes wrong. **Mirror neighboring repo code first** — the
repo compiles clean on 16.2.9, so existing files are working examples. Consult
`node_modules/next/dist/docs/01-app/02-guides/upgrading/version-16.md` (or the full
guides beside it) ONLY when adding a pattern the repo doesn't already demonstrate.

- **Async request APIs (breaking):** `params`, `searchParams`, `cookies()`, `headers()`,
  `draftMode()` are **Promises** — always `await` them. Route-handler shape used
  throughout this repo: `(req, ctx: { params: Promise<{ id: string }> })` then
  `const { id } = await ctx.params;`. Same for icon/OG-image `params` and sitemap `id`.
- **`middleware.ts` is now `proxy.ts`** (same API, renamed). Don't create a middleware file.
- **Turbopack is the default bundler** — Turbopack config lives top-level in
  `next.config.ts` (not under `experimental`). This repo's config is minimal
  (`output: "standalone"`); keep it that way unless you have a reason.
- **Caching:** `revalidateTag(tag, profile)` signature changed; `updateTag` / `refresh`
  / `cacheLife` / `cacheTag` exist. Don't cargo-cult Next-14-era ISR patterns.
- **`next/image` defaults changed** (`minimumCacheTTL`, `imageSizes`, local images with
  query strings). Check the guide §`next/image` before touching image config.
- **React 19.2**: `use()`, Actions, `ref` as prop — fine to use; class-component-era
  patterns and `forwardRef` boilerplate are not needed.

Heed deprecation notices in build output — they are real.
<!-- END:nextjs-agent-rules -->
