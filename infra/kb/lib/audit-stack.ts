import * as cdk from "aws-cdk-lib";
import * as logs from "aws-cdk-lib/aws-logs";
import { Construct } from "constructs";

/* ═══════════════════════════════════════════════════════════════
   KbAudit — the durable promotion audit log (P4.4).

   A single CloudWatch Logs group that the promote route writes to
   (src/lib/server/kb-audit.ts): who promoted what, when, into which prod
   KB. Cross-env by nature (promotion is dev→prod), so it lives in its own
   tiny stack rather than the per-env or prod-only telemetry stacks. Query
   via Logs Insights. RETAINed on stack deletion — audit history must
   outlive infra churn.
   ═══════════════════════════════════════════════════════════════ */

export class KbAuditStack extends cdk.Stack {
  readonly logGroup: logs.LogGroup;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    this.logGroup = new logs.LogGroup(this, "PromoteAudit", {
      logGroupName: "/riko/kb/promote-audit",
      retention: logs.RetentionDays.ONE_YEAR,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    new cdk.CfnOutput(this, "PromoteAuditLogGroup", {
      value: this.logGroup.logGroupName,
      description: "CloudWatch Logs group for KB promotion audit",
    });
    new cdk.CfnOutput(this, "PromoteAuditLogGroupArn", {
      value: this.logGroup.logGroupArn,
      description: "ARN for scoping logs:PutLogEvents on the runtime roles",
    });
  }
}
