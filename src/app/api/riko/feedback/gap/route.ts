/* ═══════════════════════════════════════════════════════════════
   /api/riko/feedback/gap — the chat gap back-channel (see
   docs/architecture/legacy-brain.md). The client-side brain POSTs here whenever it has to
   decline a question (no tool / known gap). We forward the record to
   CloudWatch (structured log + count metric) so the "what to build
   next" backlog grows from real usage.

   Fire-and-forget by contract: validate cheaply, hand off to the
   fail-silent recorder, and return 204 immediately. The caller never
   waits on telemetry and a failure here must never affect the reply.
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import { recordChatGap, type GapType } from "@/lib/server/gap-telemetry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const GAP_TYPES: ReadonlySet<string> = new Set([
  "known_gap",
  "novel",
  "entity_abandoned",
  "empty_data",
]);

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    gapType?: string;
    question?: string;
    neededTool?: string;
    neededData?: string;
    intentGuess?: string;
    companyId?: number | string;
    companyName?: string;
    period?: string;
    plannedTools?: unknown;
    planner?: string;
  };

  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question) return new NextResponse(null, { status: 204 });

  const gapType = (GAP_TYPES.has(String(body.gapType)) ? body.gapType : "novel") as GapType;
  const plannedTools = Array.isArray(body.plannedTools)
    ? body.plannedTools.filter((t): t is string => typeof t === "string")
    : undefined;

  recordChatGap({
    gapType,
    question: question.slice(0, 1000),
    neededTool: typeof body.neededTool === "string" ? body.neededTool.slice(0, 200) : undefined,
    neededData: typeof body.neededData === "string" ? body.neededData.slice(0, 300) : undefined,
    intentGuess: typeof body.intentGuess === "string" ? body.intentGuess.slice(0, 120) : undefined,
    companyId: body.companyId,
    companyName: typeof body.companyName === "string" ? body.companyName : undefined,
    period: typeof body.period === "string" ? body.period : undefined,
    plannedTools,
    planner: typeof body.planner === "string" ? body.planner : undefined,
  });

  return new NextResponse(null, { status: 204 });
}
