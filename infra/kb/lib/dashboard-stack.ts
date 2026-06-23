import * as cdk from "aws-cdk-lib";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import { Construct } from "constructs";

/* ═══════════════════════════════════════════════════════════════
   KbDashboard — the P3 CloudWatch dashboard for the managed KB.

   PROD-ONLY by construction. The app (src/lib/server/kb-metrics.ts)
   emits to the Riko/KB namespace ONLY for env === "prod", so every
   widget here reflects prod queries on prod data. We deliberately do
   NOT chart native AWS/Bedrock model metrics: those are keyed by
   ModelId / inference-profile and are shared by dev and prod, so they
   cannot be separated per-env — including them would re-admit the dev
   traffic this dashboard is meant to exclude.

   Custom metrics (emitted per prod query):
     Queries        Sum=1            dims [Scope, Operation]
     Hits           hitCount         dims [Scope, Operation]
     ZeroHitQueries 0|1              dims [Scope, Operation]
     Latency        ms               dims [Operation] and [] (overall)
   ═══════════════════════════════════════════════════════════════ */

const NS = "Riko/KB";
const PERIOD = cdk.Duration.minutes(5);

export class KbDashboardStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // ── Latency per operation + overall (percentiles can't be combined
    //    across series, so each is published at its own granularity) ──
    const latency = (op: string | null, stat: string, label: string) =>
      new cloudwatch.Metric({
        namespace: NS,
        metricName: "Latency",
        dimensionsMap: op ? { Operation: op } : {},
        statistic: stat,
        period: PERIOD,
        label,
      });

    // ── Query volume — SUM(SEARCH(...)) collapses each scope's
    //    per-operation series into a single line ──
    const volume = (scopeFilter: string | null, label: string) =>
      new cloudwatch.MathExpression({
        expression: `SUM(SEARCH('{${NS},Operation,Scope} MetricName="Queries"${scopeFilter ? ` Scope="${scopeFilter}"` : ""}', 'Sum', 300))`,
        usingMetrics: {},
        label,
        period: PERIOD,
      });

    const totalQueries = volume(null, "Total queries");
    const totalZeroHits = new cloudwatch.MathExpression({
      expression: `SUM(SEARCH('{${NS},Operation,Scope} MetricName="ZeroHitQueries"', 'Sum', 300))`,
      usingMetrics: {},
      label: "Zero-hit queries",
      period: PERIOD,
    });
    const hitRate = new cloudwatch.MathExpression({
      expression: "(q - z) / q * 100",
      usingMetrics: { q: totalQueries, z: totalZeroHits },
      label: "Hit rate %",
      period: PERIOD,
    });

    const dashboard = new cloudwatch.Dashboard(this, "Dashboard", {
      dashboardName: "Riko-KB-Prod",
      defaultInterval: cdk.Duration.hours(12),
    });

    dashboard.addWidgets(
      new cloudwatch.TextWidget({
        markdown:
          "# Riko Managed KB — **prod** telemetry\nProd queries on prod data only " +
          "(dev is sidelined; namespace `Riko/KB`). Populates after prod playground / " +
          "impact-test traffic.",
        width: 24,
        height: 2,
      }),
    );

    dashboard.addWidgets(
      new cloudwatch.SingleValueWidget({
        title: "Query volume (selected range)",
        metrics: [totalQueries],
        width: 8,
        height: 4,
        sparkline: true,
      }),
      new cloudwatch.SingleValueWidget({
        title: "Hit rate %",
        metrics: [hitRate],
        width: 8,
        height: 4,
        sparkline: true,
      }),
      new cloudwatch.SingleValueWidget({
        title: "Overall latency p50 / p95",
        metrics: [latency(null, "p50", "p50"), latency(null, "p95", "p95")],
        width: 8,
        height: 4,
      }),
    );

    dashboard.addWidgets(
      new cloudwatch.GraphWidget({
        title: "Query volume by scope (5-min sums)",
        left: [
          totalQueries,
          volume("static", "static"),
          volume("advisory", "advisory"),
          volume("customer", "customer"),
        ],
        width: 12,
        height: 6,
        stacked: false,
      }),
      new cloudwatch.GraphWidget({
        title: "Latency by operation (p50 / p95, ms)",
        left: [
          latency("Retrieve", "p50", "Retrieve p50"),
          latency("Retrieve", "p95", "Retrieve p95"),
          latency("RetrieveAndGenerate", "p50", "RAG p50"),
          latency("RetrieveAndGenerate", "p95", "RAG p95"),
        ],
        width: 12,
        height: 6,
      }),
    );

    dashboard.addWidgets(
      new cloudwatch.GraphWidget({
        title: "Hit rate % (answered queries with ≥1 result)",
        left: [hitRate],
        leftYAxis: { min: 0, max: 100 },
        width: 12,
        height: 6,
      }),
      new cloudwatch.GraphWidget({
        title: "Zero-hit queries (5-min sums)",
        left: [totalZeroHits],
        width: 12,
        height: 6,
      }),
    );

    new cdk.CfnOutput(this, "DashboardUrl", {
      value: `https://${this.region}.console.aws.amazon.com/cloudwatch/home?region=${this.region}#dashboards/dashboard/Riko-KB-Prod`,
      description: "Prod managed-KB telemetry dashboard",
    });
  }
}
