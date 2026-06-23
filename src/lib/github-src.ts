/* ═══════════════════════════════════════════════════════════════
   github-src — pure helpers for GitHub repo ingestion: parsing a repo
   reference (owner/repo, URL, or tree URL), deciding which files are docs,
   and deriving a stable, S3-safe object key from a repo file path.

   No fetch, no AWS, no React → unit-testable. The server-only GitHub client
   (src/lib/server/github.ts) and the orchestrator (src/lib/server/kb-github.ts)
   use these. Mirrors web-crawl.ts for the web-link source.
   ═══════════════════════════════════════════════════════════════ */

export interface RepoRef {
  owner: string;
  repo: string;
  branch?: string; // from a /tree/<branch>/... URL, else undefined (→ default branch)
  subpath?: string; // from a /tree/<branch>/<subpath> URL, else undefined
}

/** Doc file extensions we ingest (markdown/plain-text family). Source code is
 *  intentionally excluded — it embeds poorly for semantic Q&A and adds noise. */
export const DOC_EXTENSIONS = [".md", ".mdx", ".markdown", ".txt", ".rst", ".adoc"] as const;

/** True if a repo file path is an ingestible doc (by extension, case-insensitive). */
export function isDocPath(path: string): boolean {
  const p = path.toLowerCase();
  return DOC_EXTENSIONS.some((ext) => p.endsWith(ext));
}

/**
 * Parse a repo reference into {owner, repo, branch?, subpath?}. Accepts:
 *   owner/repo
 *   https://github.com/owner/repo[.git][/]
 *   git@github.com:owner/repo.git
 *   https://github.com/owner/repo/tree/<branch>/<subpath...>
 * Returns null if it can't find a plausible owner + repo.
 */
export function parseRepoInput(raw: string): RepoRef | null {
  let s = (raw ?? "").trim();
  if (!s) return null;

  // git@github.com:owner/repo.git → normalize to a path form
  const scp = s.match(/^git@github\.com:(.+)$/i);
  if (scp) s = scp[1];

  // Strip a URL scheme + github.com host if present.
  s = s.replace(/^https?:\/\//i, "").replace(/^(www\.)?github\.com\//i, "");
  // Strip a leading slash and a trailing .git / slash.
  s = s.replace(/^\/+/, "").replace(/\.git$/i, "").replace(/\/+$/, "");

  const parts = s.split("/").filter(Boolean);
  if (parts.length < 2) return null;

  const [owner, repo, ...rest] = parts;
  if (!owner || !repo) return null;

  const ref: RepoRef = { owner, repo };
  // owner/repo/tree/<branch>/<subpath...> — pull branch + subpath out.
  if (rest[0] === "tree" && rest[1]) {
    ref.branch = rest[1];
    if (rest.length > 2) ref.subpath = rest.slice(2).join("/");
  } else if (rest.length > 0) {
    // owner/repo/<subpath...> (no /tree/) → treat the remainder as a subpath.
    ref.subpath = rest.join("/");
  }
  return ref;
}

/** Normalize a subpath filter: strip leading/trailing slashes, lowercase-compare safe. */
export function normalizeSubpath(subpath?: string): string {
  return (subpath ?? "").replace(/^\/+|\/+$/g, "");
}

/** Keep only doc files, optionally under `subpath`. Preserves order. */
export function filterDocPaths(paths: string[], subpath?: string): string[] {
  const sp = normalizeSubpath(subpath);
  return paths.filter((p) => isDocPath(p) && (!sp || p === sp || p.startsWith(`${sp}/`)));
}

/** Deterministic 32-bit FNV-1a → base36. Stable across runs (no Date/random). */
function hashStr(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * S3-safe markdown filename for a repo file. Deterministic per (owner, repo,
 * path) so re-ingesting REPLACES the object rather than duplicating it, and
 * two files (or two repos) never collide. Branch is intentionally excluded so
 * re-ingesting the same logical file from another branch updates it in place.
 *
 *   facebook/react  docs/hooks.md → gh-facebook-react-docs-hooks.md-<hash>.md
 */
export function githubKeyFromPath(owner: string, repo: string, path: string): string {
  const slug = `${owner}-${repo}-${path}`
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 120);
  return `gh-${slug || "file"}-${hashStr(`${owner}/${repo}/${path}`)}.md`;
}
