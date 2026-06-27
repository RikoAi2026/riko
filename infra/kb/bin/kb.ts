#!/usr/bin/env node
import * as cdk from "aws-cdk-lib";
import { KbSharedStack } from "../lib/shared-stack";
import { KbEnvStack } from "../lib/kb-stack";
import { KbDashboardStack } from "../lib/dashboard-stack";
import { KbAuditStack } from "../lib/audit-stack";
import { KbV2SetupStack, KbV2EnvStack } from "../lib/v2-kb-stack";
import { KbQueueStack } from "../lib/queue-stack";

// Account + region are fixed for this project (plan §1): acct 033462815176, ap-south-1.
const env = { account: "033462815176", region: "ap-south-1" };

const app = new cdk.App();

// Shared, deployed ONCE: Aurora Serverless v2 cluster, the pgvector schemas/tables
// for BOTH envs, the S3 data-source bucket, and the Bedrock KB service role.
const shared = new KbSharedStack(app, "KbShared", { env });

// Per-env, deployed for dev and prod: the 3 KBs + their data sources. The prod KBs
// exist empty — they only ever receive promoted content (plan §0 dev→prod model).
for (const envName of ["dev", "prod"] as const) {
  new KbEnvStack(app, `KbEnv-${envName}`, {
    env,
    envName,
    cluster: shared.cluster,
    secret: shared.secret,
    bucket: shared.bucket,
    serviceRole: shared.serviceRole,
    pgVectorSetup: shared.pgVectorSetup,
  });
}

// P3 telemetry — a PROD-ONLY CloudWatch dashboard over the Riko/KB custom
// metrics. The app emits those metrics solely for env === "prod", so there is
// no per-env dashboard to deploy: dev is sidelined by construction.
new KbDashboardStack(app, "KbDashboard", { env });

// P4.4 promotion audit — durable CloudWatch Logs group the promote route
// writes to. Cross-env (dev→prod), so it's a standalone shared stack.
new KbAuditStack(app, "KbAudit", { env });

// ── KB INGESTION REWORK (docs/KB-INGESTION-REWORK-PLAN.md) ──────────────────
// The NEW 4-KB topology + durable ingestion queue, standing up ALONGSIDE the
// legacy 6 KBs (parallel cutover — old stays live until chat is rewired & torn
// down in the follow-up). All reuse the shared cluster/bucket/service-role.

// v2 pgvector schema (kb2_dev / kb2_prod), created once.
const v2Setup = new KbV2SetupStack(app, "KbV2Setup", {
  env,
  cluster: shared.cluster,
  secret: shared.secret,
});

// Per-env: proprietary + customer KBs (customMetadataField → JSONB).
for (const envName of ["dev", "prod"] as const) {
  new KbV2EnvStack(app, `KbV2-${envName}`, {
    env,
    envName,
    cluster: shared.cluster,
    secret: shared.secret,
    bucket: shared.bucket,
    serviceRole: shared.serviceRole,
    pgVectorSetup: v2Setup.pgVectorSetup,
  });
}

// Durable ingestion queue: DynamoDB jobs+locks, Step Functions worker, reconciler.
new KbQueueStack(app, "KbQueue", { env, bucket: shared.bucket });
