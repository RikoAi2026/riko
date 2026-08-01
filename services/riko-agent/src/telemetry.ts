/* ═══════════════════════════════════════════════════════════════
   Gap telemetry — the back-channel for questions the agent could NOT fully answer
   (see docs/architecture/environments.md, telemetry grant). Every honest shortfall emits one structured record, so the
   "what to build next" backlog grows from real usage rather than from anecdote.

   Deliberately the SAME sinks as the legacy brain's src/lib/server/gap-telemetry.ts —
   log group /riko/chat/gap-feedback, metric namespace Riko/Chat — so existing dashboards
   and Logs Insights queries keep working straight through the cutover. The `Surface`
   dimension (legacy | agent) is what makes the two comparable while both are live.

   Emitted from the SERVICE, not the browser: the legacy path POSTs from the client, which
   loses the signal whenever the user navigates away from a failed answer. Server-side, the
   record is written on the same code path that produced the shortfall.

   Fire-and-forget and fail-silent by contract: a run that already fell short must never
   also be slowed or broken by its own telemetry.

   ⚠️ Needs IAM the boxes did not have before this cutover: logs:PutLogEvents on
   /riko/chat/* and cloudwatch:PutMetricData for namespace Riko/Chat (runbook S1). Without
   it these writes are silently dropped — which is precisely how the legacy brain's gap
   telemetry has been failing unnoticed on both boxes.
   ═══════════════════════════════════════════════════════════════ */

import {
  CloudWatchLogsClient,
  PutLogEventsCommand,
  CreateLogGroupCommand,
  CreateLogStreamCommand,
} from "@aws-sdk/client-cloudwatch-logs";
import { CloudWatchClient, PutMetricDataCommand } from "@aws-sdk/client-cloudwatch";

const REGION = process.env.AWS_REGION?.trim() || "ap-south-1";
const LOG_GROUP = process.env.GAP_LOG_GROUP?.trim() || "/riko/chat/gap-feedback";
const NAMESPACE = process.env.GAP_METRICS_NAMESPACE?.trim() || "Riko/Chat";
const ENV = (process.env.KB_CHAT_ENV?.trim() || process.env.NODE_ENV || "dev").toLowerCase();
const DISABLED = process.env.GAP_TELEMETRY_DISABLED === "1";
const SURFACE = "agent";

/** The shortfalls the agent can detect. The first four are things the legacy plan-once
 *  brain structurally could not report — they only exist because the loop is observable. */
export type AgentGapType =
  /** final_answer declared aspects it could not cover. */
  | "uncovered_aspect"
  /** the figure guard stripped an ungrounded number from the narrative (a fabrication
   *  caught — the most important signal here, since it means the model tried). */
  | "figure_guard_stripped"
  /** the user pressed Stop — usually "this is taking too long", a latency signal. */
  | "stopped_early"
  /** the loop hit its iteration cap / a tool kept failing → honest partial. */
  | "incomplete_run"
  /** the run failed outright. */
  | "run_failed"
  /** the model wrote non-English (CJK) text. Both models in the chain are Chinese-origin,
   *  so this is a known drift mode worth trending — a rising count means the prompt rule is
   *  losing and the guard is carrying the load. */
  | "non_english_output";

export interface AgentGapSample {
  gapType: AgentGapType;
  question: string;
  runId: string;
  companyId?: number;
  /** Aspect labels / stripped figures / failure reason — the detail worth grepping for. */
  detail?: string;
  /** Tools the loop actually called, so a gap can be read against what it tried. */
  toolsUsed?: string[];
  iterations?: number;
  model?: string;
}

let _logs: CloudWatchLogsClient | null = null;
const logs = () => (_logs ??= new CloudWatchLogsClient({ region: REGION }));
let _cw: CloudWatchClient | null = null;
const cw = () => (_cw ??= new CloudWatchClient({ region: REGION }));

/** Streams already ensured this process — CreateLogStream is idempotent, but we skip the
 *  round-trip after the first write per stream. */
const ensured = new Set<string>();
async function ensureStream(stream: string): Promise<void> {
  if (ensured.has(stream)) return;
  try {
    await logs().send(new CreateLogGroupCommand({ logGroupName: LOG_GROUP }));
  } catch {
    /* exists, or no perms — PutLogEvents below reveals a real problem */
  }
  try {
    await logs().send(new CreateLogStreamCommand({ logGroupName: LOG_GROUP, logStreamName: stream }));
  } catch {
    /* exists */
  }
  ensured.add(stream);
}

/**
 * Record one agent shortfall. Returns immediately, never throws, no-op when
 * GAP_TELEMETRY_DISABLED=1. Safe to call from inside the answer path.
 */
export function recordAgentGap(sample: AgentGapSample): void {
  if (DISABLED) return;
  void emit(sample).catch(() => {
    /* best-effort — never surface to the caller */
  });
}

async function emit(sample: AgentGapSample): Promise<void> {
  const ts = Date.now();
  const stream = `${ENV}/${new Date(ts).toISOString().slice(0, 10)}`; // env/YYYY-MM-DD
  const record = {
    evt: "chat_gap",
    env: ENV,
    surface: SURFACE,
    ...sample,
    question: sample.question.slice(0, 1000),
    detail: sample.detail?.slice(0, 1000),
    ts: new Date(ts).toISOString(),
  };

  // Structured log — carries the high-cardinality signal (raw question, tenant, run id).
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

  // Count metric. LOW-CARDINALITY dims only: raw question / tenant / runId are NEVER
  // dimensions (they would explode the metric's cost and cardinality).
  try {
    await cw().send(
      new PutMetricDataCommand({
        Namespace: NAMESPACE,
        MetricData: [
          {
            MetricName: "ChatGap",
            Unit: "Count",
            Value: 1,
            Dimensions: [
              { Name: "Env", Value: ENV },
              { Name: "GapType", Value: sample.gapType },
              { Name: "Surface", Value: SURFACE },
            ],
          },
        ],
      }),
    );
  } catch {
    /* swallow */
  }
}
