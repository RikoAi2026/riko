import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as ddb from "aws-cdk-lib/aws-dynamodb";
import * as sfn from "aws-cdk-lib/aws-stepfunctions";
import * as tasks from "aws-cdk-lib/aws-stepfunctions-tasks";
import * as events from "aws-cdk-lib/aws-events";
import * as targets from "aws-cdk-lib/aws-events-targets";
import * as path from "path";

/* ═══════════════════════════════════════════════════════════════
   Durable ingestion queue (KB-INGESTION-REWORK-PLAN §4).

   Replaces the fragile client-side / in-process queue. Bedrock allows ONE
   ingestion job per data source; this serializes per data source while staying
   parallel across data sources, survives restarts, and is the UI's source of
   truth.

     DynamoDB jobs   — the durable job log (UI reads this)
     DynamoDB locks  — semaphore: 1 in-flight ingestion per data source
     Step Functions  — per-job lifecycle: acquire → prepare → start → poll → finalize → release
     EventBridge     — 1-min reconciler that reclaims wedged locks

   The app enqueues by writing a jobs row + StartExecution (wired in P1).
   ═══════════════════════════════════════════════════════════════ */

const REGION = "ap-south-1";
const ACCOUNT = "033462815176";

export interface KbQueueStackProps extends cdk.StackProps {
  bucket: s3.Bucket;
}

export class KbQueueStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: KbQueueStackProps) {
    super(scope, id, props);
    const { bucket } = props;

    // ── DynamoDB: jobs (source of truth) ──────────────────────────
    const jobs = new ddb.Table(this, "JobsTable", {
      tableName: "riko-kb-jobs",
      partitionKey: { name: "jobId", type: ddb.AttributeType.STRING },
      billingMode: ddb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    // List newest-first within an env/kb/source_type bucket (UI).
    jobs.addGlobalSecondaryIndex({
      indexName: "byEnvScope",
      partitionKey: { name: "gsi1pk", type: ddb.AttributeType.STRING },
      sortKey: { name: "gsi1sk", type: ddb.AttributeType.STRING },
    });
    // Find jobs on a data source by status (reconciler / diagnostics).
    jobs.addGlobalSecondaryIndex({
      indexName: "byDataSource",
      partitionKey: { name: "gsi2pk", type: ddb.AttributeType.STRING },
      sortKey: { name: "gsi2sk", type: ddb.AttributeType.STRING },
    });

    // ── DynamoDB: locks (per-data-source semaphore) ───────────────
    const locks = new ddb.Table(this, "LocksTable", {
      tableName: "riko-kb-locks",
      partitionKey: { name: "dataSourceId", type: ddb.AttributeType.STRING },
      billingMode: ddb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY, // ephemeral
    });

    // ── Worker Lambda (action-routed) ─────────────────────────────
    const worker = new lambda.Function(this, "IngestWorkerFn", {
      functionName: "riko-kb-ingest-worker",
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: "index.handler",
      code: lambda.Code.fromAsset(path.join(__dirname, "..", "lambda", "kb-ingest-worker")),
      timeout: cdk.Duration.minutes(2), // each STEP is short; long poll is the SFN's job
      environment: {
        JOBS_TABLE: jobs.tableName,
        LOCKS_TABLE: locks.tableName,
        S3_BUCKET: bucket.bucketName,
      },
    });
    jobs.grantReadWriteData(worker);
    locks.grantReadWriteData(worker);
    bucket.grantReadWrite(worker);
    // Bedrock ingest + retrieve over the account's KBs (v2 KB ids are generated;
    // scope to knowledge-base/* in-region — admin worker, single account).
    worker.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          "bedrock:StartIngestionJob",
          "bedrock:GetIngestionJob",
          "bedrock:GetKnowledgeBaseDocuments",
          "bedrock:DeleteKnowledgeBaseDocuments", // MOVE: de-index dev originals after promote
          "bedrock:Retrieve",
        ],
        resources: [
          `arn:aws:bedrock:${REGION}:${ACCOUNT}:knowledge-base/*`,
          `arn:aws:bedrock:${REGION}:${ACCOUNT}:knowledge-base/*/data-source/*`,
        ],
      })
    );

    // ── Reconciler Lambda + 1-min schedule ────────────────────────
    const reconciler = new lambda.Function(this, "IngestReconcilerFn", {
      functionName: "riko-kb-ingest-reconciler",
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: "index.handler",
      code: lambda.Code.fromAsset(path.join(__dirname, "..", "lambda", "kb-ingest-reconciler")),
      timeout: cdk.Duration.minutes(1),
      environment: { JOBS_TABLE: jobs.tableName, LOCKS_TABLE: locks.tableName },
    });
    jobs.grantReadWriteData(reconciler);
    locks.grantReadWriteData(reconciler);
    new events.Rule(this, "ReconcilerSchedule", {
      schedule: events.Schedule.rate(cdk.Duration.minutes(1)),
      targets: [new targets.LambdaFunction(reconciler)],
    });

    // ── Step Functions state machine ──────────────────────────────
    const stateMachine = this.buildStateMachine(worker);

    // ── Outputs (→ .env wiring) ───────────────────────────────────
    new cdk.CfnOutput(this, "JobsTableName", { value: jobs.tableName, description: "→ KB_JOBS_TABLE" });
    new cdk.CfnOutput(this, "LocksTableName", { value: locks.tableName, description: "→ KB_LOCKS_TABLE" });
    new cdk.CfnOutput(this, "IngestStateMachineArn", {
      value: stateMachine.stateMachineArn,
      description: "→ KB_INGEST_STATE_MACHINE_ARN",
    });
  }

  /** acquire → (wait/retry) → prepare → start → [wait → poll]* → finalize → release. */
  private buildStateMachine(worker: lambda.Function): sfn.StateMachine {
    const invoke = (id: string, action: string, extra: Record<string, unknown> = {}) =>
      new tasks.LambdaInvoke(this, id, {
        lambdaFunction: worker,
        payload: sfn.TaskInput.fromObject({ action, "jobId.$": "$.jobId", ...extra }),
        resultPath: sfn.JsonPath.DISCARD, // keep $.jobId etc. intact
      }).addRetry({
        errors: ["Lambda.ServiceException", "Lambda.TooManyRequestsException", "Lambda.Unknown"],
        interval: cdk.Duration.seconds(2),
        maxAttempts: 4,
        backoffRate: 2,
      });

    // Terminal failure handler: mark the job failed, release the lock, then fail.
    const failFinalize = new tasks.LambdaInvoke(this, "FailFinalize", {
      lambdaFunction: worker,
      payload: sfn.TaskInput.fromObject({
        action: "finalize",
        "jobId.$": "$.jobId",
        ingestStatus: "FAILED",
        "error.$": "$.err.Cause",
      }),
      resultPath: sfn.JsonPath.DISCARD,
    });
    const failRelease = invoke("FailRelease", "release");
    const failed = new sfn.Fail(this, "Failed", { error: "IngestFailed" });
    failFinalize.next(failRelease).next(failed);
    const catchProps: sfn.CatchProps = { errors: ["States.ALL"], resultPath: "$.err" };

    // Lock acquisition (returns { acquired } — loop+wait on contention).
    const acquire = new tasks.LambdaInvoke(this, "Acquire", {
      lambdaFunction: worker,
      payload: sfn.TaskInput.fromObject({ action: "acquire", "jobId.$": "$.jobId" }),
      resultSelector: { "acquired.$": "$.Payload.acquired" },
      resultPath: "$.acq",
    }).addCatch(failFinalize, catchProps);
    const waitForLock = new sfn.Wait(this, "WaitForLock", {
      time: sfn.WaitTime.duration(cdk.Duration.seconds(20)),
    });
    waitForLock.next(acquire);

    const prepare = invoke("Prepare", "prepare").addCatch(failFinalize, catchProps);
    const start = invoke("StartIngestion", "start").addCatch(failFinalize, catchProps);
    const waitIngest = new sfn.Wait(this, "WaitForIngestion", {
      time: sfn.WaitTime.duration(cdk.Duration.seconds(15)),
    });
    const poll = new tasks.LambdaInvoke(this, "Poll", {
      lambdaFunction: worker,
      payload: sfn.TaskInput.fromObject({ action: "poll", "jobId.$": "$.jobId" }),
      resultSelector: {
        "ingestStatus.$": "$.Payload.ingestStatus",
        "terminal.$": "$.Payload.terminal",
        "stats.$": "$.Payload.stats",
      },
      resultPath: "$.poll",
    }).addCatch(failFinalize, catchProps);
    const finalize = new tasks.LambdaInvoke(this, "Finalize", {
      lambdaFunction: worker,
      payload: sfn.TaskInput.fromObject({
        action: "finalize",
        "jobId.$": "$.jobId",
        "ingestStatus.$": "$.poll.ingestStatus",
        "stats.$": "$.poll.stats",
      }),
      resultPath: sfn.JsonPath.DISCARD,
    }).addCatch(failFinalize, catchProps);
    const release = invoke("Release", "release");
    const succeed = new sfn.Succeed(this, "Done");

    const acquiredChoice = new sfn.Choice(this, "Acquired?")
      .when(sfn.Condition.booleanEquals("$.acq.acquired", true), prepare)
      .otherwise(waitForLock);
    const pollChoice = new sfn.Choice(this, "IngestionTerminal?")
      .when(sfn.Condition.booleanEquals("$.poll.terminal", true), finalize)
      .otherwise(waitIngest);

    acquire.next(acquiredChoice);
    prepare.next(start);
    start.next(waitIngest);
    waitIngest.next(poll);
    poll.next(pollChoice);
    finalize.next(release);
    release.next(succeed);

    return new sfn.StateMachine(this, "IngestStateMachine", {
      stateMachineName: "riko-kb-ingest",
      definitionBody: sfn.DefinitionBody.fromChainable(acquire),
      timeout: cdk.Duration.hours(2),
      stateMachineType: sfn.StateMachineType.STANDARD,
    });
  }
}
