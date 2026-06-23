/* ═══════════════════════════════════════════════════════════════
   kb-promote — pure promotion orchestration (plan A4 / D7).

   Promotion copies tested dev S3 objects (+ their metadata sidecars)
   into the matching prod prefix, then triggers ONE prod sync. The old
   implementation looped with no per-key error handling: it threw on the
   first failed copy and skipped the sync, leaving prod S3 ahead of its
   index (a silent partial-promote bug).

   This module isolates the orchestration from the AWS SDK so it is unit-
   testable (no "server-only", no client construction). bedrock-kb.ts
   injects the real copyObject/sync; tests inject fakes.

        keys = [dev/static/a.pdf, dev/static/b.pdf, dev/static/c.pdf]
                 │ copy ok          │ copy THROWS       │ copy ok
                 ▼                  ▼                    ▼
        promoted:[prod/static/a]   failed:[{b, err}]    promoted:[…, prod/static/c]
                 └──────────────── sync prod ONCE (≥1 promoted) ──────────────┘
   ═══════════════════════════════════════════════════════════════ */

export interface PromoteFailure {
  /** The dev key that failed to promote. */
  key: string;
  /** Human-readable reason. */
  error: string;
}

export interface PromoteResult {
  /** Prod keys successfully written (e.g. "prod/static/foo.pdf"). */
  promoted: string[];
  /** Per-key failures — the rest of the batch still proceeds. */
  failed: PromoteFailure[];
}

export interface PromotePlanOpts {
  /** Dev S3 keys to promote (e.g. "dev/static/foo.pdf"). */
  keys: string[];
  /** Copy one object from a dev key to a prod key. Should be idempotent. */
  copyObject: (fromKey: string, toKey: string) => Promise<void>;
  /** Trigger the prod ingestion sync. Called at most once. */
  sync: () => Promise<void>;
}

/** dev/static/foo.pdf → prod/static/foo.pdf */
export function devToProdKey(devKey: string): string {
  return devKey.replace(/^dev\//, "prod/");
}

/**
 * Promote each dev key independently: copy the object + its sidecar into
 * prod, collecting per-key success/failure. A single failure never aborts
 * the batch. Prod is synced exactly once, and only if at least one object
 * landed — so a fully-failed batch never triggers a no-op sync, and a
 * partially-failed batch still indexes what it copied.
 */
export async function promotePlan(opts: PromotePlanOpts): Promise<PromoteResult> {
  const promoted: string[] = [];
  const failed: PromoteFailure[] = [];

  for (const devKey of opts.keys) {
    if (!devKey.startsWith("dev/")) {
      failed.push({ key: devKey, error: "Refusing to promote a non-dev key" });
      continue;
    }
    const prodKey = devToProdKey(devKey);
    try {
      // Object + metadata sidecar. CopyObject is idempotent, so retrying
      // after a mid-pair failure safely re-copies both halves.
      await opts.copyObject(devKey, prodKey);
      await opts.copyObject(`${devKey}.metadata.json`, `${prodKey}.metadata.json`);
      promoted.push(prodKey);
    } catch (e) {
      failed.push({ key: devKey, error: e instanceof Error ? e.message : "copy failed" });
    }
  }

  if (promoted.length) await opts.sync();
  return { promoted, failed };
}
