/* ═══════════════════════════════════════════════════════════════
   kb-merge — correlate managed-KB documents across dev and prod into
   ONE logical row each (the Documents-tab model, plan A1/D1).

   The managed Bedrock KB has no shared document identity: each env's
   ListKnowledgeBaseDocuments returns S3 URIs keyed by an env-prefixed
   key. Promotion copies dev objects into the matching prod prefix
   (dev/static/foo.pdf → prod/static/foo.pdf), so the key WITHOUT the
   env prefix is the stable logical identity.

       dev list                       prod list
       ─────────                      ──────────
       dev/static/foo.pdf  ┐          prod/static/foo.pdf  ┐
       dev/static/bar.pdf  │ stripEnv │                    │ stripEnv
                           ▼          ▼                    ▼
                       static/foo.pdf ◀── merge ──▶ static/foo.pdf   → LIVE  (dev+prod)
                       static/bar.pdf ───────────                    → DRAFT (dev only)
                                       ──────────▶ static/baz.pdf    → LIVE  (prod only / orphan)

   Pure module: no "use client", no AWS, no React — so it is unit-
   testable and importable from both the client panels and the server.
   ═══════════════════════════════════════════════════════════════ */

export type KbLifecycle = "draft" | "live";

/** Minimal shape this module needs from a managed-KB document. */
export interface RawKbDoc {
  /** Full S3 URI, e.g. "s3://bucket/dev/static/foo.pdf". */
  uri?: string;
  /** Bedrock ingestion status, e.g. "INDEXED". */
  status?: string;
  /** ISO timestamp of last update. */
  updatedAt?: string;
}

/** One logical document, correlated across environments. */
export interface LogicalDoc {
  /** Env-stripped key — the logical identity, e.g. "static/foo.pdf". */
  key: string;
  /** Basename for display, e.g. "foo.pdf". */
  fileName: string;
  /** First path segment of the logical key, e.g. "static". */
  scope: string;
  inDev: boolean;
  inProd: boolean;
  /** live whenever the doc exists in prod (incl. prod-only orphans); else draft. */
  lifecycle: KbLifecycle;
  devStatus?: string;
  prodStatus?: string;
  /** Most recent updatedAt across the two environments. */
  updatedAt?: string;
  devUri?: string;
  prodUri?: string;
}

/** Pull the bucket-relative key out of an s3 URI.
 *  s3://bucket/dev/static/x.pdf → dev/static/x.pdf  (null if not an s3 URI). */
export function keyFromUri(uri: string | undefined | null): string | null {
  if (!uri) return null;
  const m = uri.match(/^s3:\/\/[^/]+\/(.+)$/);
  return m ? m[1] : null;
}

/** The env prefix of a key, if any. dev/static/x → "dev". */
export function envFromKey(key: string): "dev" | "prod" | null {
  if (key.startsWith("dev/")) return "dev";
  if (key.startsWith("prod/")) return "prod";
  return null;
}

/** Strip a leading dev/ or prod/ to get the logical key.
 *  dev/static/x.pdf → static/x.pdf  (returned unchanged if no env prefix). */
export function stripEnvKey(key: string): string {
  return key.replace(/^(dev|prod)\//, "");
}

/** True for Bedrock metadata sidecar objects, which are not documents. */
export function isSidecar(key: string): boolean {
  return key.endsWith(".metadata.json");
}

/** Basename of a logical key. static/sub/foo.pdf → foo.pdf */
export function fileNameFromKey(key: string): string {
  const parts = key.split("/");
  return parts[parts.length - 1] || key;
}

/** First path segment of a logical key. static/foo.pdf → static */
export function scopeFromKey(key: string): string {
  return key.split("/")[0] ?? "";
}

/** Later of two ISO timestamps (either may be undefined). */
function laterOf(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return a >= b ? a : b;
}

/**
 * Merge a dev document list and a prod document list into logical docs,
 * correlated by env-stripped key. Sidecars and non-S3 entries are ignored.
 * Result is sorted by key for stable rendering.
 */
export function mergeDocs(devDocs: RawKbDoc[], prodDocs: RawKbDoc[]): LogicalDoc[] {
  const byKey = new Map<string, LogicalDoc>();

  const ingest = (docs: RawKbDoc[], env: "dev" | "prod") => {
    for (const d of docs) {
      const rawKey = keyFromUri(d.uri);
      if (!rawKey || isSidecar(rawKey)) continue;
      const logicalKey = stripEnvKey(rawKey);
      const existing = byKey.get(logicalKey);
      const base: LogicalDoc =
        existing ??
        {
          key: logicalKey,
          fileName: fileNameFromKey(logicalKey),
          scope: scopeFromKey(logicalKey),
          inDev: false,
          inProd: false,
          lifecycle: "draft",
        };
      if (env === "dev") {
        base.inDev = true;
        base.devStatus = d.status;
        base.devUri = d.uri;
      } else {
        base.inProd = true;
        base.prodStatus = d.status;
        base.prodUri = d.uri;
      }
      base.updatedAt = laterOf(base.updatedAt, d.updatedAt);
      base.lifecycle = base.inProd ? "live" : "draft";
      byKey.set(logicalKey, base);
    }
  };

  ingest(devDocs, "dev");
  ingest(prodDocs, "prod");

  return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
}
