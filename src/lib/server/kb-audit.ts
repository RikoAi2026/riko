import "server-only";
import {
  CloudWatchLogsClient,
  CreateLogStreamCommand,
  PutLogEventsCommand,
} from "@aws-sdk/client-cloudwatch-logs";
import type { KbScope } from "./bedrock-kb";

/* ═══════════════════════════════════════════════════════════════
   kb-audit (server-only) — durable audit log for the ONE mutating
   action that touches production: promotion (dev → prod).

   Sink is CloudWatch Logs (group /riko/kb/promote-audit, created by the
   KbAudit CDK stack). Supabase is intentionally not used — this app holds
   no service-role key (src/lib/supabase.ts), so it cannot write Supabase
   server-side. CloudWatch Logs is queryable via Logs Insights and needs
   only a narrow logs:PutLogEvents grant.

   Best-effort: a durable-write failure must never fail a promotion that
   already succeeded. We always emit a console line as the fallback record
   and report whether the durable write landed.
   ═══════════════════════════════════════════════════════════════ */

const REGION = process.env.AWS_REGION?.trim() || "ap-south-1";
const LOG_GROUP = process.env.KB_AUDIT_LOG_GROUP?.trim() || "/riko/kb/promote-audit";

let _logs: CloudWatchLogsClient | null = null;
function logs(): CloudWatchLogsClient {
  return (_logs ??= new CloudWatchLogsClient({ region: REGION }));
}

export interface PromotionAudit {
  who: string; // operator email / sub
  scope: KbScope;
  target: string; // e.g. KB-STATIC-prod
  keys: string[]; // dev S3 keys requested
  promoted: string[]; // prod S3 keys written
}

/**
 * Persist one promotion to the audit log. Returns true if the durable write
 * landed, false if it fell back to console-only. Never throws.
 */
export async function recordPromotionAudit(a: PromotionAudit): Promise<boolean> {
  const at = new Date().toISOString();
  const record = { event: "kb-promote", at, ...a };
  // Fallback record — always present in the app logs even if CWL is unreachable.
  console.log(`[kb-promote] ${JSON.stringify(record)}`);

  try {
    // One stream per UTC day keeps the group tidy and avoids unbounded streams.
    const streamName = at.slice(0, 10); // YYYY-MM-DD
    try {
      await logs().send(
        new CreateLogStreamCommand({ logGroupName: LOG_GROUP, logStreamName: streamName }),
      );
    } catch (e) {
      // Stream already exists on subsequent same-day promotions — expected.
      if (!(e instanceof Error) || e.name !== "ResourceAlreadyExistsException") throw e;
    }
    await logs().send(
      new PutLogEventsCommand({
        logGroupName: LOG_GROUP,
        logStreamName: streamName,
        // Sequence tokens are no longer required by PutLogEvents.
        logEvents: [{ timestamp: Date.parse(at), message: JSON.stringify(record) }],
      }),
    );
    return true;
  } catch {
    return false; // console fallback already written above
  }
}

export { LOG_GROUP as KB_AUDIT_LOG_GROUP };
