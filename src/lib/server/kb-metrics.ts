import "server-only";
import {
  CloudWatchClient,
  PutMetricDataCommand,
  type MetricDatum,
} from "@aws-sdk/client-cloudwatch";
import type { KbEnv, KbScope } from "./bedrock-kb";

/* ═══════════════════════════════════════════════════════════════
   kb-metrics (server-only) — PROD-ONLY telemetry for managed-KB
   queries. By design this NEVER emits for the dev environment: dev
   playground / impact-test traffic produces no metrics, so the
   CloudWatch namespace reflects prod queries on prod data only
   (P3 of docs/ADMIN-KB-BUILD-WORKFLOW.md, per the prod-only directive).

   Emission is fire-and-forget: a metrics failure must never break or
   slow a retrieval, so we don't await it in the request path and we
   swallow every error.
   ═══════════════════════════════════════════════════════════════ */

const REGION = process.env.AWS_REGION?.trim() || "ap-south-1";
/** Single prod-only namespace. Dev never writes here. */
const NAMESPACE = process.env.KB_METRICS_NAMESPACE?.trim() || "Riko/KB";

let _cw: CloudWatchClient | null = null;
function cw(): CloudWatchClient {
  return (_cw ??= new CloudWatchClient({ region: REGION }));
}

export type KbOperation = "Retrieve" | "RetrieveAndGenerate";

export interface KbQuerySample {
  env: KbEnv;
  scope: KbScope;
  operation: KbOperation;
  latencyMs: number;
  hitCount: number;
}

/**
 * Record one managed-KB query. No-op unless env === "prod".
 * Fire-and-forget: returns immediately; never throws.
 *
 * Metrics (namespace Riko/KB):
 *  - Queries        Sum=1            dims [Scope, Operation]
 *  - Hits           value=hitCount   dims [Scope, Operation]
 *  - ZeroHitQueries 0|1              dims [Scope, Operation]  (→ hit rate)
 *  - Latency        ms               dims [Operation] and dims [] (overall)
 */
export function recordKbQuery(sample: KbQuerySample): void {
  if (sample.env !== "prod") return; // dev is sidelined completely

  const byScopeOp = [
    { Name: "Scope", Value: sample.scope },
    { Name: "Operation", Value: sample.operation },
  ];
  const byOp = [{ Name: "Operation", Value: sample.operation }];

  const metricData: MetricDatum[] = [
    { MetricName: "Queries", Unit: "Count", Value: 1, Dimensions: byScopeOp },
    { MetricName: "Hits", Unit: "Count", Value: sample.hitCount, Dimensions: byScopeOp },
    {
      MetricName: "ZeroHitQueries",
      Unit: "Count",
      Value: sample.hitCount === 0 ? 1 : 0,
      Dimensions: byScopeOp,
    },
    // Latency per operation AND overall (no dims) — percentiles can't be
    // combined across series, so we publish at the granularities we chart.
    { MetricName: "Latency", Unit: "Milliseconds", Value: sample.latencyMs, Dimensions: byOp },
    { MetricName: "Latency", Unit: "Milliseconds", Value: sample.latencyMs },
  ];

  void cw()
    .send(new PutMetricDataCommand({ Namespace: NAMESPACE, MetricData: metricData }))
    .catch(() => {
      /* telemetry is best-effort — never surface to the caller */
    });
}

export { NAMESPACE as KB_METRICS_NAMESPACE };
