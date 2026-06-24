/* ═══════════════════════════════════════════════════════════════
   /api/admin/kb/documents — document-level CRUD over a KB.
     GET    ?env=&scope=&type=S3   list documents + INDEXED status
     POST   multipart              add / replace (upload + ingest)
     PATCH  json {env,scope,key,…} edit metadata envelope (re-ingest)
     DELETE json {env,scope,key}   delete object + sidecar + de-index

   Keyed by {env, scope}; platform-admin gated. Reads are allowed for
   all scopes (Customer is view-only); every WRITE rejects scope=customer.
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import {
  requireAdmin,
  requireWritableScope,
  kbErrorResponse,
  parseEnv,
  parseScope,
  parseDsType,
  listDocuments,
  uploadDocument,
  updateMetadata,
  deleteDocument,
  startIngestion,
  normalizeEnvelope,
} from "@/lib/server/bedrock-kb";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function fstr(form: FormData, key: string): string | undefined {
  const v = form.get(key);
  return typeof v === "string" && v.length ? v : undefined;
}

// List — read-only, all scopes.
export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const sp = req.nextUrl.searchParams;
    const env = parseEnv(sp.get("env"));
    const scope = parseScope(sp.get("scope"));
    const type = parseDsType(sp.get("type"));
    const documents = await listDocuments(env, scope, type);
    return NextResponse.json({ env, scope, type, documents });
  } catch (err) {
    return kbErrorResponse(err);
  }
}

// Add / replace — multipart upload (writable scopes only).
export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const form = await req.formData();
    const env = parseEnv(fstr(form, "env"));
    const scope = parseScope(fstr(form, "scope"));
    const guard = requireWritableScope(scope);
    if (guard) return guard;

    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "file is required" }, { status: 400 });
    }
    const envelope = normalizeEnvelope(
      {
        doc_type: fstr(form, "doc_type") ?? "",
        effective_date: fstr(form, "effective_date"),
        company_id: fstr(form, "company_id"),
      },
      scope,
    );
    const uploaded = await uploadDocument({
      env,
      scope,
      fileName: file.name,
      body: new Uint8Array(await file.arrayBuffer()),
      contentType: file.type || undefined,
      envelope,
    });
    // The file is now in S3. Triggering ingestion can conflict if another job is
    // already running for this data source (Bedrock allows one at a time) — that
    // happens with rapid/concurrent uploads. Treat that as non-fatal: the file is
    // uploaded and the in-flight job (or the next one) will index it. Any other
    // failure (incl. an exhausted Aurora resume) still surfaces via kbErrorResponse.
    let job = null;
    let note: string | undefined;
    try {
      job = await startIngestion(env, scope, "S3");
    } catch (e) {
      const m = e instanceof Error ? e.message : "";
      if (/ongoing ingestion job|ConflictException|already.*in progress/i.test(m)) {
        note = "An indexing job is already running — this file will be included by it.";
      } else {
        throw e;
      }
    }
    return NextResponse.json({ env, scope, uploaded, job, note });
  } catch (err) {
    return kbErrorResponse(err);
  }
}

// Edit metadata — rewrite the sidecar + re-ingest (writable scopes only).
export async function PATCH(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const body = (await req.json().catch(() => ({}))) as {
      env?: string;
      scope?: string;
      key?: string;
      doc_type?: string;
      effective_date?: string;
      company_id?: string;
    };
    const env = parseEnv(body.env);
    const scope = parseScope(body.scope);
    const guard = requireWritableScope(scope);
    if (guard) return guard;
    if (!body.key) return NextResponse.json({ error: "key is required" }, { status: 400 });

    const envelope = normalizeEnvelope(
      {
        doc_type: body.doc_type ?? "",
        effective_date: body.effective_date,
        company_id: body.company_id,
      },
      scope,
    );
    const job = await updateMetadata(env, scope, body.key, envelope);
    return NextResponse.json({ env, scope, key: body.key, job });
  } catch (err) {
    return kbErrorResponse(err);
  }
}

// Delete — object + sidecar + de-index (writable scopes only).
export async function DELETE(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const body = (await req.json().catch(() => ({}))) as {
      env?: string;
      scope?: string;
      key?: string;
    };
    const env = parseEnv(body.env);
    const scope = parseScope(body.scope);
    const guard = requireWritableScope(scope);
    if (guard) return guard;
    if (!body.key) return NextResponse.json({ error: "key is required" }, { status: 400 });

    await deleteDocument(env, scope, body.key);
    return NextResponse.json({ env, scope, key: body.key, deleted: true });
  } catch (err) {
    return kbErrorResponse(err);
  }
}
