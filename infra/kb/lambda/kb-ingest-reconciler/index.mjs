// Queue safety reconciler (KB-INGESTION-REWORK-PLAN §4.4).
//
// Runs on a 1-min EventBridge schedule. The Step Functions worker holds a
// per-data-source lock for the life of an ingestion; if an execution dies
// (deploy, crash, timeout) the lock could wedge the data source forever. This
// sweeps for locks held past their expiresAt, marks the owning job failed (if it
// hasn't already finished), and releases the lock so the next queued job can run.
//
// Locks table is tiny (≤ one row per data source), so a Scan is fine.
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  ScanCommand,
  GetCommand,
  UpdateCommand,
  DeleteCommand,
} from "@aws-sdk/lib-dynamodb";

const REGION = process.env.AWS_REGION || "ap-south-1";
const JOBS_TABLE = process.env.JOBS_TABLE;
const LOCKS_TABLE = process.env.LOCKS_TABLE;

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
const TERMINAL = new Set(["succeeded", "failed", "partial", "canceled"]);

export const handler = async () => {
  const now = Date.now();
  const out = await ddb.send(
    new ScanCommand({
      TableName: LOCKS_TABLE,
      FilterExpression: "expiresAt < :now",
      ExpressionAttributeValues: { ":now": now },
    })
  );
  const stale = out.Items ?? [];
  let reclaimed = 0;
  for (const lock of stale) {
    const { dataSourceId, jobId } = lock;
    // Mark the owning job failed only if it's still mid-flight.
    if (jobId) {
      const j = await ddb.send(new GetCommand({ TableName: JOBS_TABLE, Key: { jobId } }));
      const job = j.Item;
      if (job && !TERMINAL.has(job.status)) {
        await ddb.send(
          new UpdateCommand({
            TableName: JOBS_TABLE,
            Key: { jobId },
            UpdateExpression: "SET #s = :f, #g = :f, finishedAt = :t, #e = :e",
            ExpressionAttributeNames: { "#s": "status", "#g": "gsi2sk", "#e": "error" },
            ExpressionAttributeValues: {
              ":f": "failed",
              ":t": new Date().toISOString(),
              ":e": "reclaimed by reconciler (execution did not finish)",
            },
          })
        );
      }
    }
    // Release the wedged lock (only if still the stale one we saw).
    await ddb.send(
      new DeleteCommand({
        TableName: LOCKS_TABLE,
        Key: { dataSourceId },
        ConditionExpression: "expiresAt = :exp",
        ExpressionAttributeValues: { ":exp": lock.expiresAt },
      })
    ).catch((err) => {
      if (err?.name !== "ConditionalCheckFailedException") throw err;
    });
    reclaimed++;
  }
  console.log(`reconciler: reclaimed ${reclaimed}/${stale.length} stale lock(s)`);
  return { reclaimed };
};
