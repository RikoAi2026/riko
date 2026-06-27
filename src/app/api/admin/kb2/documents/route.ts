/* ═══════════════════════════════════════════════════════════════
   /api/admin/kb2/documents — document read/add/delete over the v2 KBs.
     GET    ?env=&kind=           list documents (proprietary; customer = [])
     POST   multipart             add → S3 + ENQUEUE an ingest job (fire-and-forget)
     DELETE json {env,kind,key}   delete object + sidecar + de-index (direct)

   Writes are proprietary-only (customer is view-only). Platform-admin gated.
   The POST does NOT wait on Bedrock — it returns a jobId; the durable queue
   ingests. See kb-jobs.ts / KB-INGESTION-REWORK-PLAN §4.
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, kbErrorResponse } from "@/lib/server/bedrock-kb";
import { resolvePlatformAdmin } from "@/lib/server/platform-admin";
import {
  parseKbEnv,
  parseKind,
  parseSourceType,
  isWritableKind,
  listV2Documents,
  deleteV2Document,
  type SourceType,
} from "@/lib/server/kb-v2";
import { enqueueUpload } from "@/lib/server/kb-jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function fstr(form: FormData, key: string): string | undefined {
  const v = form.get(key);
  return typeof v === "string" && v.length ? v : undefined;
}

function requireWritable(kind: string): NextResponse | null {
  if (!isWritableKind(kind)) {
    return NextResponse.json(
      { error: `The ${kind} KB is view-only; add/delete are not permitted.` },
      { status: 403 },
    );
  }
  return null;
}

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const sp = req.nextUrl.searchParams;
    const env = parseKbEnv(sp.get("env"));
    const kind = parseKind(sp.get("kind"));
    const documents = await listV2Documents(env, kind);
    return NextResponse.json({ env, kind, documents });
  } catch (err) {
    return kbErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const form = await req.formData();
    const env = parseKbEnv(fstr(form, "env"));
    const kind = parseKind(fstr(form, "kind"));
    const guard = requireWritable(kind);
    if (guard) return guard;

    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "file is required" }, { status: 400 });
    }
    const sourceTypeRaw = fstr(form, "source_type");
    const sourceType: SourceType | undefined = sourceTypeRaw ? parseSourceType(sourceTypeRaw) : undefined;

    const who = resolvePlatformAdmin(req);
    const result = await enqueueUpload({
      env,
      kind,
      sourceType,
      fileName: file.name,
      body: new Uint8Array(await file.arrayBuffer()),
      contentType: file.type || undefined,
      envelope: {
        doc_type: fstr(form, "doc_type") ?? "document",
        source_type: sourceType,
        effective_date: fstr(form, "effective_date"),
      },
      requestedBy: who.email ?? who.sub ?? "admin",
    });
    return NextResponse.json({ env, kind, queued: true, ...result });
  } catch (err) {
    return kbErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const body = (await req.json().catch(() => ({}))) as { env?: string; kind?: string; key?: string };
    const env = parseKbEnv(body.env);
    const kind = parseKind(body.kind);
    const guard = requireWritable(kind);
    if (guard) return guard;
    if (!body.key) return NextResponse.json({ error: "key is required" }, { status: 400 });
    await deleteV2Document(env, kind, body.key);
    return NextResponse.json({ env, kind, key: body.key, deleted: true });
  } catch (err) {
    return kbErrorResponse(err);
  }
}
