import { describe, it, expect } from "vitest";
import {
  parseRepoInput,
  isDocPath,
  filterDocPaths,
  githubKeyFromPath,
  normalizeSubpath,
} from "@/lib/github-src";

describe("parseRepoInput", () => {
  it("parses owner/repo shorthand", () => {
    expect(parseRepoInput("facebook/react")).toEqual({ owner: "facebook", repo: "react" });
  });

  it("parses a plain github.com URL (with/without scheme, www, .git, trailing slash)", () => {
    const want = { owner: "vercel", repo: "next.js" };
    expect(parseRepoInput("https://github.com/vercel/next.js")).toEqual(want);
    expect(parseRepoInput("http://www.github.com/vercel/next.js/")).toEqual(want);
    expect(parseRepoInput("github.com/vercel/next.js.git")).toEqual(want);
  });

  it("parses a git@ SSH remote", () => {
    expect(parseRepoInput("git@github.com:owner/repo.git")).toEqual({ owner: "owner", repo: "repo" });
  });

  it("extracts branch + subpath from a /tree/ URL", () => {
    expect(parseRepoInput("https://github.com/o/r/tree/main/docs/guide")).toEqual({
      owner: "o",
      repo: "r",
      branch: "main",
      subpath: "docs/guide",
    });
  });

  it("treats a trailing path without /tree/ as a subpath", () => {
    expect(parseRepoInput("o/r/docs")).toEqual({ owner: "o", repo: "r", subpath: "docs" });
  });

  it("returns null for junk / too-short input", () => {
    expect(parseRepoInput("")).toBeNull();
    expect(parseRepoInput("justonename")).toBeNull();
    expect(parseRepoInput("   ")).toBeNull();
  });
});

describe("isDocPath", () => {
  it("accepts doc extensions case-insensitively", () => {
    expect(isDocPath("README.md")).toBe(true);
    expect(isDocPath("docs/Guide.MDX")).toBe(true);
    expect(isDocPath("notes.rst")).toBe(true);
    expect(isDocPath("a/b/c.adoc")).toBe(true);
  });

  it("rejects source code and other files", () => {
    expect(isDocPath("src/index.ts")).toBe(false);
    expect(isDocPath("main.py")).toBe(false);
    expect(isDocPath("image.png")).toBe(false);
    expect(isDocPath("config.yaml")).toBe(false);
  });
});

describe("filterDocPaths", () => {
  const tree = ["README.md", "src/index.ts", "docs/a.md", "docs/sub/b.txt", "other/c.md"];

  it("keeps only docs when no subpath given", () => {
    expect(filterDocPaths(tree)).toEqual(["README.md", "docs/a.md", "docs/sub/b.txt", "other/c.md"]);
  });

  it("restricts to a subpath (and its descendants)", () => {
    expect(filterDocPaths(tree, "docs")).toEqual(["docs/a.md", "docs/sub/b.txt"]);
    expect(filterDocPaths(tree, "docs/")).toEqual(["docs/a.md", "docs/sub/b.txt"]);
  });

  it("does not match a sibling prefix (docs vs docs2)", () => {
    expect(filterDocPaths(["docs2/x.md", "docs/y.md"], "docs")).toEqual(["docs/y.md"]);
  });
});

describe("normalizeSubpath", () => {
  it("strips surrounding slashes", () => {
    expect(normalizeSubpath("/docs/")).toBe("docs");
    expect(normalizeSubpath("docs")).toBe("docs");
    expect(normalizeSubpath(undefined)).toBe("");
  });
});

describe("githubKeyFromPath", () => {
  it("is deterministic and S3-safe", () => {
    const k = githubKeyFromPath("facebook", "react", "docs/hooks.md");
    expect(k).toBe(githubKeyFromPath("facebook", "react", "docs/hooks.md"));
    expect(k).toMatch(/^gh-[a-z0-9._-]+\.md$/);
    expect(k).not.toMatch(/\//);
  });

  it("distinguishes different files and different repos", () => {
    expect(githubKeyFromPath("o", "r", "a.md")).not.toBe(githubKeyFromPath("o", "r", "b.md"));
    expect(githubKeyFromPath("o1", "r", "a.md")).not.toBe(githubKeyFromPath("o2", "r", "a.md"));
  });
});
