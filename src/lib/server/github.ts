import "server-only";
import type { RepoRef } from "@/lib/github-src";

/* ═══════════════════════════════════════════════════════════════
   github (server-only) — thin client for PUBLIC GitHub repos. Two API
   calls regardless of repo size:
     1. resolve the default branch (only if the caller didn't pin one)
     2. git/trees/<branch>?recursive=1 → the WHOLE file list in one shot
   File CONTENT is then pulled from raw.githubusercontent.com, a CDN that
   does NOT consume the api.github.com rate budget. So even a large repo
   costs ~2 rate-limited calls — unauthenticated 60-req/hr is a non-issue.

   Public repos only (operator decision): no token, no new secret. We still
   read GITHUB_TOKEN if the operator happens to set one (purely to lift the
   anonymous rate limit) but never require it. The managed-KB tail (write to
   S3 → Bedrock ingest) lives in kb-github.ts.
   ═══════════════════════════════════════════════════════════════ */

const API_BASE = "https://api.github.com";
const RAW_BASE = "https://raw.githubusercontent.com";

export interface RepoFile {
  path: string;
  size: number;
}

/** Optional token — NOT required (public repos). Only lifts the rate limit. */
function ghHeaders(): Record<string, string> {
  const h: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "RikoKB-GitHub/1.0",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const token = process.env.GITHUB_TOKEN?.trim();
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

/** Turn a non-OK GitHub API response into a clear, actionable error. */
async function ghError(resp: Response, what: string): Promise<Error> {
  const body = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  const msg = (body.message as string) || resp.statusText;
  if (resp.status === 404) {
    return new Error(
      `Repo not found: ${what}. This source supports PUBLIC repos only — a private or non-existent repo returns 404.`,
    );
  }
  if (resp.status === 403 && /rate limit/i.test(msg)) {
    return new Error(
      "GitHub API rate limit reached (unauthenticated GitHub allows 60 requests/hour). Wait a bit and retry, or set GITHUB_TOKEN to raise the limit.",
    );
  }
  return new Error(`GitHub API error [${resp.status}] on ${what}: ${msg}`);
}

/** Resolve a repo's default branch (1 API call). */
async function defaultBranch(owner: string, repo: string): Promise<string> {
  const resp = await fetch(`${API_BASE}/repos/${owner}/${repo}`, { headers: ghHeaders() });
  if (!resp.ok) throw await ghError(resp, `${owner}/${repo}`);
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  const branch = data.default_branch as string | undefined;
  if (!branch) throw new Error(`Could not resolve the default branch for ${owner}/${repo}.`);
  return branch;
}

/**
 * List every blob in a repo via the Git Trees API (one recursive call), plus
 * the resolved branch. Caller filters to docs. `truncated` is GitHub's flag for
 * a tree too large to return in full (very large repos) — surfaced so the UI
 * can warn rather than silently miss files.
 */
export async function ghListTree(
  ref: RepoRef,
): Promise<{ branch: string; files: RepoFile[]; truncated: boolean }> {
  const branch = ref.branch?.trim() || (await defaultBranch(ref.owner, ref.repo));
  const resp = await fetch(
    `${API_BASE}/repos/${ref.owner}/${ref.repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    { headers: ghHeaders() },
  );
  if (!resp.ok) throw await ghError(resp, `${ref.owner}/${ref.repo}@${branch} tree`);
  const data = (await resp.json().catch(() => ({}))) as {
    tree?: Array<{ path?: string; type?: string; size?: number }>;
    truncated?: boolean;
  };
  const files = (data.tree ?? [])
    .filter((n) => n.type === "blob" && typeof n.path === "string")
    .map((n) => ({ path: n.path as string, size: n.size ?? 0 }));
  return { branch, files, truncated: data.truncated === true };
}

/** Fetch one file's raw text from the CDN (not rate-limited like the API). */
export async function ghFetchRaw(
  owner: string,
  repo: string,
  branch: string,
  path: string,
): Promise<string> {
  const url = `${RAW_BASE}/${owner}/${repo}/${branch}/${path.split("/").map(encodeURIComponent).join("/")}`;
  const resp = await fetch(url, { headers: { "User-Agent": "RikoKB-GitHub/1.0" } });
  if (!resp.ok) throw new Error(`Failed to fetch ${path} [${resp.status}]`);
  return resp.text();
}
