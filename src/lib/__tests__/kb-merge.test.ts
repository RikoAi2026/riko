import { describe, it, expect } from "vitest";
import {
  keyFromUri,
  envFromKey,
  stripEnvKey,
  isSidecar,
  fileNameFromKey,
  scopeFromKey,
  mergeDocs,
  type RawKbDoc,
} from "@/lib/kb-merge";

const dev = (key: string, status = "INDEXED", updatedAt?: string): RawKbDoc => ({
  uri: `s3://riko-kb-123/${key}`,
  status,
  updatedAt,
});

describe("keyFromUri", () => {
  it("extracts the bucket-relative key", () => {
    expect(keyFromUri("s3://riko-kb-123/dev/static/foo.pdf")).toBe("dev/static/foo.pdf");
  });
  it("returns null for non-s3 / empty input", () => {
    expect(keyFromUri(undefined)).toBeNull();
    expect(keyFromUri("")).toBeNull();
    expect(keyFromUri("https://example.com/x")).toBeNull();
  });
});

describe("envFromKey / stripEnvKey", () => {
  it("detects env prefix", () => {
    expect(envFromKey("dev/static/foo.pdf")).toBe("dev");
    expect(envFromKey("prod/advisory/bar.md")).toBe("prod");
    expect(envFromKey("static/foo.pdf")).toBeNull();
  });
  it("strips dev/ and prod/ to the logical key", () => {
    expect(stripEnvKey("dev/static/foo.pdf")).toBe("static/foo.pdf");
    expect(stripEnvKey("prod/static/foo.pdf")).toBe("static/foo.pdf");
  });
  it("leaves an already-logical key unchanged", () => {
    expect(stripEnvKey("static/foo.pdf")).toBe("static/foo.pdf");
  });
});

describe("helpers", () => {
  it("flags metadata sidecars", () => {
    expect(isSidecar("dev/static/foo.pdf.metadata.json")).toBe(true);
    expect(isSidecar("dev/static/foo.pdf")).toBe(false);
  });
  it("derives fileName and scope from a logical key", () => {
    expect(fileNameFromKey("static/sub/foo.pdf")).toBe("foo.pdf");
    expect(scopeFromKey("advisory/bar.md")).toBe("advisory");
  });
});

describe("mergeDocs", () => {
  it("marks a doc in both envs as live", () => {
    const [d] = mergeDocs([dev("dev/static/foo.pdf")], [dev("prod/static/foo.pdf")]);
    expect(d.key).toBe("static/foo.pdf");
    expect(d.inDev).toBe(true);
    expect(d.inProd).toBe(true);
    expect(d.lifecycle).toBe("live");
  });

  it("marks a dev-only doc as draft", () => {
    const [d] = mergeDocs([dev("dev/static/bar.pdf")], []);
    expect(d.lifecycle).toBe("draft");
    expect(d.inDev).toBe(true);
    expect(d.inProd).toBe(false);
  });

  it("marks a prod-only orphan as live", () => {
    const [d] = mergeDocs([], [dev("prod/static/baz.pdf")]);
    expect(d.lifecycle).toBe("live");
    expect(d.inDev).toBe(false);
    expect(d.inProd).toBe(true);
  });

  it("ignores metadata sidecars", () => {
    const merged = mergeDocs(
      [dev("dev/static/foo.pdf"), dev("dev/static/foo.pdf.metadata.json")],
      [],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].key).toBe("static/foo.pdf");
  });

  it("ignores non-s3 / empty URIs without throwing", () => {
    const merged = mergeDocs([{ uri: undefined }, { uri: "not-s3" }, dev("dev/static/x.pdf")], []);
    expect(merged).toHaveLength(1);
  });

  it("keeps the most recent updatedAt across envs", () => {
    const [d] = mergeDocs(
      [dev("dev/static/foo.pdf", "INDEXED", "2026-06-20T00:00:00Z")],
      [dev("prod/static/foo.pdf", "INDEXED", "2026-06-22T00:00:00Z")],
    );
    expect(d.updatedAt).toBe("2026-06-22T00:00:00Z");
  });

  it("preserves per-env status", () => {
    const [d] = mergeDocs(
      [dev("dev/static/foo.pdf", "IN_PROGRESS")],
      [dev("prod/static/foo.pdf", "INDEXED")],
    );
    expect(d.devStatus).toBe("IN_PROGRESS");
    expect(d.prodStatus).toBe("INDEXED");
  });

  it("sorts results by logical key", () => {
    const merged = mergeDocs(
      [dev("dev/static/zeta.pdf"), dev("dev/advisory/alpha.md")],
      [],
    );
    expect(merged.map((d) => d.key)).toEqual(["advisory/alpha.md", "static/zeta.pdf"]);
  });
});
