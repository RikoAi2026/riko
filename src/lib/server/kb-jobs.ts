import "server-only";
import { randomUUID } from "crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  PutCommand,
  GetCommand,
  QueryCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { KB_REGION, KbConfigError, KbValidationError } from "./bedrock-kb";
import {
  type KbV2Env,
  type KbKind,
  type SourceType,
  type EnvelopeV2,
  requireKbV2Id,
  requireDataSourceV2Id,
  uploadV2Document,
  normalizeEnvelopeV2,
  isWritableKind,
} from "./kb-v2";

/* ═══════════════════════════════════════════════════════════════
   kb-jobs (server-only) — the durable ingestion queue's app seam
   (KB-INGESTION-REWORK-PLAN §4). The app NEVER calls StartIngestionJob
   directly anymore: it writes the upload to S3, records a job row in
   DynamoDB, and starts a Step Functions execution. The worker serializes
   per data source, ingests, and writes status back — which the UI reads.

   This is fire-and-forget: enqueue returns a jobId immediately; nothing
   waits on Bedrock.
   ═══════════════════════════════════════════════════════════════ */

export type JobKind = "upload" | "metadata" | "promote" | "crawl" | "github";
export type JobStatus =
  | "queued"
  | "fetching"
  | "ingesting"
  | "succeeded"
  | "failed"
  | "partial"
  | "canceled";

const TERMINAL: ReadonlySet<JobStatus> = new Set(["succeeded", "failed", "partial", "canceled"]);

export interface KbJob {
  jobId: string;
  env: KbV2Env;
  kb: KbKind;
  sourceType: SourceType | null;
  kbId: string;
  dataSourceId: string;
  dsType: "S3" | "CUSTOM";
  kind: JobKind;
  status: JobStatus;
  payload: Record<string, unknown>;
  stats: Record<string, number>;
  error: string;
  ingestionJobId: string | null;
  attempts: number;
  requestedBy: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

// ── Config + clients ───────────────────────────────────────────
function jobsTable(): string {
  const t = process.env.KB_JOBS_TABLE?.trim();
  if (!t) throw new KbConfigError("KB_JOBS_TABLE is not configured");
  return t;
}
function stateMachineArn(): string {
  const a = process.env.KB_INGEST_STATE_MACHINE_ARN?.trim();
  if (!a) throw new KbConfigError("KB_INGEST_STATE_MACHINE_ARN is not configured");
  return a;
}

let _ddb: DynamoDBDocumentClient | null = null;
let _sfn: SFNClient | null = null;
function ddb(): DynamoDBDocumentClient {
  return (_ddb ??= DynamoDBDocumentClient.from(new DynamoDBClient({ region: KB_REGION })));
}
function sfn(): SFNClient {
  return (_sfn ??= new SFNClient({ region: KB_REGION }));
}

const nowIso = () => new Date().toISOString();

// ── Create + dispatch a job ────────────────────────────────────
async function createJob(input: {
  env: KbV2Env;
  kb: KbKind;
  sourceType: SourceType | null;
  kbId: string;
  dataSourceId: string;
  kind: JobKind;
  payload: Record<string, unknown>;
  requestedBy: string;
  attempts?: number;
}): Promise<KbJob> {
  const now = nowIso();
  const job: KbJob = {
    jobId: randomUUID(),
    env: input.env,
    kb: input.kb,
    sourceType: input.sourceType,
    kbId: input.kbId,
    dataSourceId: input.dataSourceId,
    dsType: "S3",
    kind: input.kind,
    status: "queued",
    payload: input.payload,
    stats: {},
    error: "",
    ingestionJobId: null,
    attempts: input.attempts ?? 1,
    requestedBy: input.requestedBy,
    createdAt: now,
    startedAt: null,
    finishedAt: null,
  };
  // gsi1 (byEnvScope) → UI list newest-first; gsi2 (byDataSource) → reconciler.
  await ddb().send(
    new PutCommand({
      TableName: jobsTable(),
      Item: {
        ...job,
        gsi1pk: `${job.env}#${job.kb}`,
        gsi1sk: job.createdAt,
        gsi2pk: job.dataSourceId,
        gsi2sk: job.status,
      },
    }),
  );
  // Step Functions execution names must be unique + ≤80 chars; jobId (uuid) fits.
  await sfn().send(
    new StartExecutionCommand({
      stateMachineArn: stateMachineArn(),
      name: job.jobId,
      input: JSON.stringify({ jobId: job.jobId }),
    }),
  );
  return job;
}

// ── Enqueue an upload (fire-and-forget) ────────────────────────
export async function enqueueUpload(opts: {
  env: KbV2Env;
  kind: KbKind;
  sourceType?: SourceType;
  fileName: string;
  body: Uint8Array;
  contentType?: string;
  envelope: EnvelopeV2;
  requestedBy: string;
}): Promise<{ jobId: string; key: string }> {
  if (!isWritableKind(opts.kind)) {
    throw new KbValidationError(`The ${opts.kind} KB is view-only; uploads are not permitted.`);
  }
  const envelope = normalizeEnvelopeV2(opts.envelope, opts.kind);
  // Write S3 first so the data source reflects the desired state before ingest.
  const { key, uri } = await uploadV2Document({
    env: opts.env,
    kind: opts.kind,
    sourceType: opts.sourceType,
    fileName: opts.fileName,
    body: opts.body,
    contentType: opts.contentType,
    envelope,
  });
  const job = await createJob({
    env: opts.env,
    kb: opts.kind,
    sourceType: opts.sourceType ?? null,
    kbId: requireKbV2Id(opts.env, opts.kind),
    dataSourceId: requireDataSourceV2Id(opts.env, opts.kind, "S3"),
    kind: "upload",
    payload: { s3Keys: [key], uri, fileName: opts.fileName },
    requestedBy: opts.requestedBy,
  });
  return { jobId: job.jobId, key };
}

// ── Enqueue an ingest of already-written S3 keys (crawl/github) ─
/** The v2 crawl/github fetch writes pages/files to S3 in the route, then calls
 *  this to create a durable ingest job (worker prepare is a no-op for these —
 *  S3 is already current). proprietary-only. */
export async function enqueueIngestKeys(opts: {
  env: KbV2Env;
  jobKind: "crawl" | "github";
  sourceType: SourceType;
  s3Keys: string[];
  label: string;
  requestedBy: string;
}): Promise<{ jobId: string }> {
  const job = await createJob({
    env: opts.env,
    kb: "proprietary",
    sourceType: opts.sourceType,
    kbId: requireKbV2Id(opts.env, "proprietary"),
    dataSourceId: requireDataSourceV2Id(opts.env, "proprietary", "S3"),
    kind: opts.jobKind,
    payload: { s3Keys: opts.s3Keys, fileName: opts.label, count: opts.s3Keys.length },
    requestedBy: opts.requestedBy,
  });
  return { jobId: job.jobId };
}

// ── Promote dev → prod (enqueue a copy+ingest job) ─────────────
export async function enqueuePromote(opts: {
  sourceType: SourceType;
  keys: string[]; // dev S3 keys, e.g. dev/proprietary/static/foo.pdf
  confirm: string;
  requestedBy: string;
}): Promise<{ jobId: string; copies: number }> {
  if (opts.confirm !== "promote") {
    throw new KbValidationError('Promotion requires confirm: "promote".');
  }
  if (!opts.keys.length) throw new KbValidationError("No documents selected to promote.");
  for (const k of opts.keys) {
    if (!k.startsWith("dev/")) throw new KbValidationError(`Refusing to promote non-dev key '${k}'.`);
  }
  // dev → prod key (object + sidecar). Promotion targets the PROD proprietary KB.
  const prodKeys = opts.keys.map((k) => k.replace(/^dev\//, "prod/"));
  const copies = opts.keys.flatMap((k) => {
    const to = k.replace(/^dev\//, "prod/");
    return [
      { from: k, to },
      { from: `${k}.metadata.json`, to: `${to}.metadata.json` },
    ];
  });
  const job = await createJob({
    env: "prod",
    kb: "proprietary",
    sourceType: opts.sourceType,
    kbId: requireKbV2Id("prod", "proprietary"),
    dataSourceId: requireDataSourceV2Id("prod", "proprietary", "S3"),
    kind: "promote",
    // MOVE semantics: copy dev→prod + ingest prod (copies/s3Keys), then the worker
    // de-indexes the dev originals (devKeys) — but ONLY after the prod docs are
    // verified INDEXED, so a failed/partial promote leaves dev untouched.
    payload: {
      copies,
      s3Keys: prodKeys, // prod docs verifyDocs confirms before any dev cleanup
      devKeys: opts.keys, // dev originals to remove once prod is live
      devKbId: requireKbV2Id("dev", "proprietary"),
      devDataSourceId: requireDataSourceV2Id("dev", "proprietary", "S3"),
    },
    requestedBy: opts.requestedBy,
  });
  return { jobId: job.jobId, copies: copies.length };
}

// ── Read / retry / cancel ──────────────────────────────────────
export async function getJob(jobId: string): Promise<KbJob | null> {
  const out = await ddb().send(new GetCommand({ TableName: jobsTable(), Key: { jobId } }));
  return (out.Item as KbJob | undefined) ?? null;
}

/** List jobs for an env+kind, newest-first (the UI's queue view). */
export async function listJobs(env: KbV2Env, kind: KbKind, limit = 50): Promise<KbJob[]> {
  const out = await ddb().send(
    new QueryCommand({
      TableName: jobsTable(),
      IndexName: "byEnvScope",
      KeyConditionExpression: "gsi1pk = :pk",
      ExpressionAttributeValues: { ":pk": `${env}#${kind}` },
      ScanIndexForward: false, // newest first
      Limit: Math.min(Math.max(limit, 1), 200),
    }),
  );
  return (out.Items as KbJob[] | undefined) ?? [];
}

/** Re-run a whole job: clone the payload into a fresh queued job (plan §1.3). */
export async function retryJob(jobId: string, requestedBy: string): Promise<{ jobId: string }> {
  const prev = await getJob(jobId);
  if (!prev) throw new KbValidationError(`Job ${jobId} not found.`);
  if (!TERMINAL.has(prev.status)) {
    throw new KbValidationError(`Job is ${prev.status}; only finished jobs can be retried.`);
  }
  const job = await createJob({
    env: prev.env,
    kb: prev.kb,
    sourceType: prev.sourceType,
    kbId: prev.kbId,
    dataSourceId: prev.dataSourceId,
    kind: prev.kind,
    payload: prev.payload,
    requestedBy,
    attempts: (prev.attempts ?? 1) + 1,
  });
  return { jobId: job.jobId };
}

/** Cancel a still-queued job (before it acquires the lock). Running jobs can't
 *  be cancelled — they hold the data source's one ingestion slot. */
export async function cancelJob(jobId: string): Promise<void> {
  try {
    await ddb().send(
      new UpdateCommand({
        TableName: jobsTable(),
        Key: { jobId },
        UpdateExpression: "SET #s = :c, gsi2sk = :c, finishedAt = :t",
        ConditionExpression: "#s = :q",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: { ":c": "canceled", ":q": "queued", ":t": nowIso() },
      }),
    );
  } catch (err) {
    if (err instanceof Error && err.name === "ConditionalCheckFailedException") {
      throw new KbValidationError("Only a queued job can be cancelled (it may have already started).");
    }
    throw err;
  }
}
