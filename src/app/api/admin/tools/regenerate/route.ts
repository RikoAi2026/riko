import { NextResponse, type NextRequest } from "next/server";
import { LambdaClient, InvokeCommand } from "@aws-sdk/client-lambda";
import { requireAdmin } from "@/lib/server/bedrock-kb";
import { refreshCatalogNow } from "@/lib/server/tool-catalog-source";

/* ═══════════════════════════════════════════════════════════════
   POST /api/admin/tools/regenerate — admin-only "Refresh chat now".

   Invokes the gen-chat-tools Lambda (reads ai_tool_definitions → writes
   chat-tools.json to S3), then force-refreshes the server's cached catalog so
   browsers pick up the change on their next /api/tools/catalog poll. This is the
   on-demand alternative to the nightly EventBridge run — the web tier is DB-free,
   so only the in-VPC Lambda can regenerate the artifact.

   IAM: the web EC2 instance role needs lambda:InvokeFunction on the generator.
   ═══════════════════════════════════════════════════════════════ */
export const dynamic = "force-dynamic";

const REGION = process.env.AWS_REGION?.trim() || "ap-south-1";
const FN = process.env.RIKO_GEN_TOOLS_FUNCTION?.trim() || "riko-dev-gen-chat-tools";

let _lambda: LambdaClient | null = null;
const lambda = (): LambdaClient => (_lambda ??= new LambdaClient({ region: REGION }));

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const out = await lambda().send(
      new InvokeCommand({ FunctionName: FN, InvocationType: "RequestResponse" }),
    );
    const payload = out.Payload ? JSON.parse(Buffer.from(out.Payload).toString("utf8")) : null;
    if (out.FunctionError) {
      return NextResponse.json({ error: `generator error: ${out.FunctionError}`, payload }, { status: 502 });
    }
    // Re-read the freshly written S3 artifact into the server cache.
    const snap = await refreshCatalogNow();
    return NextResponse.json({
      ok: true,
      generated: payload,
      source: snap.source,
      count: snap.count,
      generatedAt: snap.generatedAt,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "regenerate failed" },
      { status: 502 },
    );
  }
}
