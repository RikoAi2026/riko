import "server-only";
import {
  CloudWatchLogsClient,
  PutLogEventsCommand,
  CreateLogGroupCommand,
  CreateLogStreamCommand,
} from "@aws-sdk/client-cloudwatch-logs";
import {
  CloudWatchClient,
  PutMetricDataCommand,
  type MetricDatum,
} from "@aws-sdk/client-cloudwatch";

/* ═══════════════════════════════════════════════════════════════
   gap-telemetry (server-only) — the back-channel for questions the
   chat brain could NOT answer. Every honest decline (A2) emits one
   structured JSON record so the backlog of "what to build next"
   grows from real usage (docs/architecture/legacy-brain.md, Phase A′).

   TWO sinks, both fire-and-forget and fail-silent — telemetry must
   never slow or break a turn that already failed:
     • CloudWatch Logs  → one JSON line per gap (group /riko/chat/
       gap-feedback). Holds the high-cardinality signal (raw question,
       tenant, planner hypothesis) — queried via Logs Insights.
     • CloudWatch Metric → ChatGap count, dims [Env, GapType] ONLY
       (low cardinality). Raw question/tenant are NEVER metric
       dimensions (cardinality rule, §9 Phase A′).
   ═══════════════════════════════════════════════════════════════ */

const REGION = process.env.AWS_REGION?.trim() || "ap-south-1";
const LOG_GROUP = process.env.GAP_LOG_GROUP?.trim() || "/riko/chat/gap-feedback";
const NAMESPACE = process.env.GAP_METRICS_NAMESPACE?.trim() || "Riko/Chat";
const ENV = (process.env.KB_CHAT_ENV?.trim() || process.env.NODE_ENV || "dev").toLowerCase();
const DISABLED = process.env.GAP_TELEMETRY_DISABLED === "1";

let _logs: CloudWatchLogsClient | null = null;
function logs(): CloudWatchLogsClient {
  return (_logs ??= new CloudWatchLogsClient({ region: REGION }));
}
let _cw: CloudWatchClient | null = null;
function cw(): CloudWatchClient {
  return (_cw ??= new CloudWatchClient({ region: REGION }));
}

export type GapType = "known_gap" | "novel" | "entity_abandoned" | "empty_data";

export interface GapSample {
  gapType: GapType;
  question: string;
  /** Planner hypothesis of the metric/report that WOULD answer it (the roadmap signal). */
  neededTool?: string;
  neededData?: string;
  intentGuess?: string;
  companyId?: number | string;
  companyName?: string;
  period?: string;
  plannedTools?: string[];
  planner?: string;
}

/** Log streams we've already ensured this process — CreateLogStream is idempotent
 *  but we avoid the round-trip on the hot path after the first write per stream. */
const ensured = new Set<string>();
async function ensureStream(stream: string): Promise<void> {
  if (ensured.has(stream)) return;
  // Create group + stream if absent; ResourceAlreadyExists is the happy path.
  try {
    await logs().send(new CreateLogGroupCommand({ logGroupName: LOG_GROUP }));
  } catch {
    /* already exists / no perms — PutLogEvents below will reveal a real problem */
  }
  try {
    await logs().send(
      new CreateLogStreamCommand({ logGroupName: LOG_GROUP, logStreamName: stream }),
    );
  } catch {
    /* already exists */
  }
  ensured.add(stream);
}

/**
 * Record one unanswerable-question gap. Fire-and-forget: returns immediately and
 * never throws. No-op when GAP_TELEMETRY_DISABLED=1.
 */
export function recordChatGap(sample: GapSample): void {
  if (DISABLED) return;
  void emit(sample).catch(() => {
    /* best-effort — never surface to the caller */
  });
}

async function emit(sample: GapSample): Promise<void> {
  const ts = Date.now();
  const stream = `${ENV}/${new Date(ts).toISOString().slice(0, 10)}`; // env/YYYY-MM-DD
  const record = { evt: "chat_gap", env: ENV, surface: "legacy", ...sample, ts: new Date(ts).toISOString() };

  // Structured log (high-cardinality signal).
  try {
    await ensureStream(stream);
    await logs().send(
      new PutLogEventsCommand({
        logGroupName: LOG_GROUP,
        logStreamName: stream,
        logEvents: [{ timestamp: ts, message: JSON.stringify(record) }],
      }),
    );
  } catch {
    /* swallow — the metric below still records the count */
  }

  // Count metric (low-cardinality dims only).
  try {
    const metricData: MetricDatum[] = [
      {
        MetricName: "ChatGap",
        Unit: "Count",
        Value: 1,
        Dimensions: [
          { Name: "Env", Value: ENV },
          { Name: "GapType", Value: sample.gapType },
          // Which chat surface produced the gap. The riko-agent service writes
          // Surface="agent" into this same metric, so the two are directly comparable
          // while both are live (docs/architecture/legacy-brain.md). NOTE: adding a dimension starts a
          // NEW metric series — ChatGap history before the cutover lives on the 2-dim
          // series; annotate any dashboard that graphs it.
          { Name: "Surface", Value: "legacy" },
        ],
      },
    ];
    await cw().send(new PutMetricDataCommand({ Namespace: NAMESPACE, MetricData: metricData }));
  } catch {
    /* swallow */
  }
}

export { LOG_GROUP as GAP_LOG_GROUP, NAMESPACE as GAP_METRICS_NAMESPACE };
