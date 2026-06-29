// Durable ingestion worker (KB-INGESTION-REWORK-PLAN §4).
//
// One Lambda, action-routed, invoked at each step of the kb-ingest Step Functions
// state machine. DynamoDB is the source of truth: the execution input carries only
// { jobId, action }; the worker loads the job row and acts.
//
// Actions:
//   acquire  — take the per-data-source lock (1 ingestion job / data source).
//              Returns { acquired } — the state machine waits + retries if false.
//   prepare  — make S3 reflect the desired state for this job's kind
//              (promote = copy dev→prod; upload/metadata = no-op; crawl/github = TODO).
//   start    — warm the vector store, then StartIngestionJob. Stores ingestionJobId.
//   poll     — GetIngestionJob → { ingestStatus } (the state machine loops on it).
//   finalize — write terminal status + stats to the job row.
//   release  — drop the lock (runs on success AND failure).
//
// Node.js 20 runtime bundles @aws-sdk/* v3 (incl. lib-dynamodb) — no install.
import {
  BedrockAgentClient,
  StartIngestionJobCommand,
  GetIngestionJobCommand,
  GetKnowledgeBaseDocumentsCommand,
  DeleteKnowledgeBaseDocumentsCommand,
} from "@aws-sdk/client-bedrock-agent";
import {
  BedrockAgentRuntimeClient,
  RetrieveCommand,
} from "@aws-sdk/client-bedrock-agent-runtime";
import { S3Client, CopyObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  UpdateCommand,
  PutCommand,
  DeleteCommand,
} from "@aws-sdk/lib-dynamodb";

const REGION = process.env.AWS_REGION || "ap-south-1";
const JOBS_TABLE = process.env.JOBS_TABLE;
const LOCKS_TABLE = process.env.LOCKS_TABLE;
const S3_BUCKET = process.env.S3_BUCKET;
// Lock TTL — generous backstop so a long ingest never trips the reconciler;
// the reconciler only reclaims locks held well past this.
const LOCK_TTL_MS = parseInt(process.env.LOCK_TTL_MS ?? String(60 * 60 * 1000), 10);

const agent = new BedrockAgentClient({ region: REGION });
const runtime = new BedrockAgentRuntimeClient({ region: REGION });
const s3 = new S3Client({ region: REGION });
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

const AURORA_RESUMING = /resuming after being auto-paused|is resuming|auto-paused|paused/i;
const TERMINAL = new Set(["COMPLETE", "FAILED", "STOPPED"]);

// ── job row helpers ────────────────────────────────────────────
async function getJob(jobId) {
  const out = await ddb.send(new GetCommand({ TableName: JOBS_TABLE, Key: { jobId } }));
  if (!out.Item) throw new Error(`job ${jobId} not found`);
  return out.Item;
}

async function patchJob(jobId, fields) {
  const names = {};
  const values = {};
  const sets = [];
  for (const [k, v] of Object.entries(fields)) {
    names[`#${k}`] = k;
    values[`:${k}`] = v;
    sets.push(`#${k} = :${k}`);
  }
  // Keep the gsi2 status mirror in sync whenever status changes.
  if (fields.status !== undefined) {
    names["#gsi2sk"] = "gsi2sk";
    values[":gsi2sk"] = fields.status;
    sets.push("#gsi2sk = :gsi2sk");
  }
  await ddb.send(
    new UpdateCommand({
      TableName: JOBS_TABLE,
      Key: { jobId },
      UpdateExpression: `SET ${sets.join(", ")}`,
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    })
  );
}

const nowIso = () => new Date().toISOString();

// ── actions ────────────────────────────────────────────────────
async function acquire(job) {
  const now = Date.now();
  try {
    await ddb.send(
      new PutCommand({
        TableName: LOCKS_TABLE,
        Item: {
          dataSourceId: job.dataSourceId,
          jobId: job.jobId,
          acquiredAt: now,
          expiresAt: now + LOCK_TTL_MS,
        },
        ConditionExpression: "attribute_not_exists(dataSourceId)",
      })
    );
    return { acquired: true };
  } catch (err) {
    if (err?.name === "ConditionalCheckFailedException") return { acquired: false };
    throw err;
  }
}

async function release(job) {
  // Only delete the lock if THIS job owns it (avoid releasing a successor's lock).
  try {
    await ddb.send(
      new DeleteCommand({
        TableName: LOCKS_TABLE,
        Key: { dataSourceId: job.dataSourceId },
        ConditionExpression: "jobId = :j",
        ExpressionAttributeValues: { ":j": job.jobId },
      })
    );
  } catch (err) {
    if (err?.name !== "ConditionalCheckFailedException") throw err;
  }
  return { released: true };
}

async function prepare(job) {
  await patchJob(job.jobId, { status: "fetching", startedAt: nowIso() });
  switch (job.kind) {
    case "upload":
    case "metadata":
    case "crawl":
    case "github":
      // S3 already reflects the desired state (written at enqueue time). For
      // crawl/github the v2 fetch route scrapes the pages/files into S3 BEFORE
      // enqueuing (KB-INGESTION-REWORK-PLAN §1, Option A), so the worker just
      // ingests — no fetch here.
      return { prepared: true };
    case "promote": {
      // payload.copies = [{ from, to }] — dev S3 key → prod S3 key (+ sidecars).
      const copies = job.payload?.copies ?? [];
      for (const { from, to } of copies) {
        await s3.send(
          new CopyObjectCommand({
            Bucket: S3_BUCKET,
            CopySource: `${S3_BUCKET}/${from}`,
            Key: to,
          })
        );
      }
      return { prepared: true, copied: copies.length };
    }
    default:
      throw new Error(`unknown job kind '${job.kind}'`);
  }
}

async function warmVectorStore(kbId) {
  const probe = () =>
    runtime.send(
      new RetrieveCommand({
        knowledgeBaseId: kbId,
        retrievalQuery: { text: "warmup" },
        retrievalConfiguration: { vectorSearchConfiguration: { numberOfResults: 1 } },
      })
    );
  try {
    await probe();
    return;
  } catch (err) {
    if (!AURORA_RESUMING.test(String(err?.message ?? err))) return;
  }
  for (let i = 0; i < 15; i++) {
    try {
      await probe();
      return;
    } catch (err) {
      if (!AURORA_RESUMING.test(String(err?.message ?? err))) return;
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
}

async function start(job) {
  await warmVectorStore(job.kbId);
  const out = await agent.send(
    new StartIngestionJobCommand({
      knowledgeBaseId: job.kbId,
      dataSourceId: job.dataSourceId,
    })
  );
  const ingestionJobId = out.ingestionJob?.ingestionJobId;
  await patchJob(job.jobId, { status: "ingesting", ingestionJobId });
  return { ingestionJobId };
}

async function poll(job) {
  const out = await agent.send(
    new GetIngestionJobCommand({
      knowledgeBaseId: job.kbId,
      dataSourceId: job.dataSourceId,
      ingestionJobId: job.ingestionJobId,
    })
  );
  const j = out.ingestionJob ?? {};
  const ingestStatus = j.status ?? "IN_PROGRESS";
  return { ingestStatus, terminal: TERMINAL.has(ingestStatus), stats: j.statistics ?? {} };
}

const DOC_INDEXED = new Set(["INDEXED"]);
const DOC_FAILED = new Set(["FAILED", "METADATA_UPDATE_FAILED", "NOT_FOUND", "IGNORED"]);

/** Per-JOB truth. The ingestion-job statistics are per-SYNC: all uploads share one
 *  S3 data source, so a doc indexed by a concurrent job's sync reports 0 here even
 *  though it landed. Ask Bedrock for THIS job's own documents' status directly so
 *  the queue reflects what actually happened to the files the operator added.
 *  Best-effort: returns null on any error and the caller falls back to sync stats. */
async function verifyDocs(job) {
  const keys = Array.isArray(job.payload?.s3Keys) ? job.payload.s3Keys : [];
  if (keys.length === 0 || !S3_BUCKET) return null;
  const ids = keys.map((k) => ({
    dataSourceType: "S3",
    s3: { uri: String(k).startsWith("s3://") ? k : `s3://${S3_BUCKET}/${k}` },
  }));
  const details = [];
  for (let i = 0; i < ids.length; i += 10) {
    const out = await agent.send(
      new GetKnowledgeBaseDocumentsCommand({
        knowledgeBaseId: job.kbId,
        dataSourceId: job.dataSourceId,
        documentIdentifiers: ids.slice(i, i + 10),
      })
    );
    for (const d of out.documentDetails ?? []) details.push(d);
  }
  let failed = 0, pending = 0;
  const reasons = [];
  // Track WHICH docs verified INDEXED (not just how many) so promote cleanup can
  // delete the dev originals per-document instead of all-or-nothing.
  const indexedUris = [];
  for (const d of details) {
    const s = d.status ?? "";
    if (DOC_INDEXED.has(s)) {
      const uri = d.identifier?.s3?.uri;
      if (uri) indexedUris.push(uri);
    } else if (DOC_FAILED.has(s)) {
      failed += 1;
      if (d.statusReason) reasons.push(`${s}: ${d.statusReason}`);
    } else pending += 1;
  }
  return { requested: keys.length, returned: details.length, indexed: indexedUris.length, failed, pending, reasons, indexedUris };
}

async function finalize(job, input) {
  const ingestStatus = input?.ingestStatus ?? "FAILED";
  const stats = { ...(input?.stats ?? {}) };

  // Verify this job's own documents (only meaningful once the sync completed).
  let verify = null;
  if (ingestStatus === "COMPLETE") {
    try {
      verify = await verifyDocs(job);
    } catch (e) {
      console.log("verifyDocs failed (falling back to sync stats):", e?.message);
    }
  }
  if (verify) {
    stats.docsRequested = verify.requested;
    stats.docsIndexed = verify.indexed;
    stats.docsFailed = verify.failed;
    if (verify.pending) stats.docsPending = verify.pending;
  }

  let status;
  let error = input?.error ?? "";
  if (ingestStatus !== "COMPLETE") {
    status = "failed";
    error = error || `ingestion ${ingestStatus}`;
  } else if (verify) {
    // Decide from THIS job's documents, not the shared sync's aggregate counts.
    if (verify.failed > 0 && verify.indexed === 0) {
      status = "failed";
      error = reasons0(verify) || "all documents failed to index";
    } else if (verify.failed > 0 || verify.pending > 0) {
      status = "partial";
      error = reasons0(verify);
    } else {
      status = "succeeded";
    }
  } else {
    // Couldn't verify per-doc (no s3Keys, e.g. metadata-only) → sync stats.
    const failedDocs =
      (stats.numberOfDocumentsFailed ?? 0) + (stats.numberOfMetadataDocumentsFailed ?? 0);
    status = failedDocs > 0 ? "partial" : "succeeded";
  }

  // MOVE: delete each dev original whose PROD counterpart is confirmed indexed —
  // per-document, not all-or-nothing. A partial promote (some docs still pending
  // in prod's eventually-consistent Aurora index) still moves the docs that DID
  // land, instead of leaving the whole batch duplicated in dev ∩ prod; the docs
  // not yet indexed stay in dev for the retry. Gating cleanup on the whole batch
  // being "succeeded" was the source of the dev∩prod overlap. Best-effort per
  // doc; a cleanup hiccup leaves that doc in BOTH (recoverable) and never fails
  // the promote, which already landed in prod.
  if (job.kind === "promote" && (status === "succeeded" || status === "partial") && verify) {
    const r = await moveCleanupDev(job, verify.indexedUris ?? []);
    if (r) {
      stats.devMoved = r.moved;
      if (r.failed) {
        stats.devMoveFailed = r.failed;
        error = error || `${r.failed} dev original(s) not cleaned up — remove manually`;
      }
    }
  }

  await patchJob(job.jobId, { status, stats, finishedAt: nowIso(), error });
  return { status };
}

/** Remove the dev originals after a promote is confirmed live in prod. */
async function moveCleanupDev(job, indexedProdUris = []) {
  const devKeys = Array.isArray(job.payload?.devKeys) ? job.payload.devKeys : [];
  const devKbId = job.payload?.devKbId;
  const devDataSourceId = job.payload?.devDataSourceId;
  if (devKeys.length === 0 || !S3_BUCKET) return null;
  // Clean a dev original ONLY once its prod counterpart is confirmed indexed.
  // dev/<x> promotes to prod/<x>, so a dev key is cleanable iff its prod URI is
  // in the verified-indexed set. Docs still pending in prod are left for retry.
  const indexed = new Set(indexedProdUris);
  const cleanable = devKeys.filter(
    (dk) => indexed.has(`s3://${S3_BUCKET}/${dk.replace(/^dev\//, "prod/")}`),
  );
  let moved = 0, failed = 0;
  for (const dk of cleanable) {
    try {
      await s3.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: dk }));
      await s3.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: `${dk}.metadata.json` }));
      if (devKbId && devDataSourceId) {
        await agent.send(
          new DeleteKnowledgeBaseDocumentsCommand({
            knowledgeBaseId: devKbId,
            dataSourceId: devDataSourceId,
            documentIdentifiers: [{ dataSourceType: "S3", s3: { uri: `s3://${S3_BUCKET}/${dk}` } }],
          })
        );
      }
      moved += 1;
    } catch (e) {
      failed += 1;
      console.log("moveCleanupDev failed for", dk, e?.message);
    }
  }
  return { moved, failed };
}

function reasons0(v) {
  return v.reasons && v.reasons.length ? v.reasons[0].slice(0, 200) : "";
}

export const handler = async (event) => {
  const { action, jobId } = event;
  console.log("kb-ingest-worker:", action, jobId);
  const job = await getJob(jobId);
  switch (action) {
    case "acquire":
      return acquire(job);
    case "prepare":
      return prepare(job);
    case "start":
      return start(job);
    case "poll":
      return poll(job);
    case "finalize":
      return finalize(job, event);
    case "release":
      return release(job);
    default:
      throw new Error(`unknown action '${action}'`);
  }
};
