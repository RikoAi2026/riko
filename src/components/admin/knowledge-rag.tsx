"use client";

/* ═══════════════════════════════════════════════════════════════
   Knowledge & RAG — operator console over the managed Bedrock KB.

   Four tabs:
     Summary          state of the KB (counts, by-bucket, telemetry)
     Documents        bucket-first CRUD; dev authors, prod serves
     Query playground single-env test + prod-vs-dev before/after
     Push to prod     promote tested dev drafts → prod (confirm token)

   Buckets = Static / Advisory / Company (= the "customer" scope, pooled
   per-tenant, view-only in v1). Each logical document is correlated across
   dev+prod by env-stripped S3 key (src/lib/kb-merge.ts) and shown once with
   Draft/Live + DEV/PROD presence. All mutations land in dev; promotion COPIES
   into prod (dev keeps the master). Customer scope is view-only and the
   server rejects any customer write.

   Loading (T13/T14): each bucket carries its own load state. Static + Advisory
   load eagerly in parallel on mount; the per-tenant Company bucket is large and
   view-only, so it loads lazily the first time it's expanded. The server drains
   Bedrock's pagination (no silent 100-cap); the client renders each bucket in
   pages of PAGE with a per-bucket "Load more".

   Wired to src/lib/kb-ops.ts (managed KB). The legacy pgvector bindings
   (rag-admin / riko-brain) and OCR intake have moved out of this section.
   ═══════════════════════════════════════════════════════════════ */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  LayoutDashboard, BookOpen, Brain, ArrowUpFromLine, FileText, Loader2,
  Plus, Search, Trash2, Pencil, Upload, Globe, GitBranch, Check, X, AlertTriangle,
  ShieldCheck, Lock, ChevronRight, ChevronDown, ExternalLink,
} from "lucide-react";
import { StatCard, type StatCardData } from "@/components/ui/stat-card";
import { EnvBadge } from "@/components/ui/env-badge";
import { useRpc, type LiveCompanyRow } from "@/lib/live-data";
import { mergeDocs, keyFromUri, type LogicalDoc, type RawKbDoc } from "@/lib/kb-merge";
import {
  listDocuments, addDocument, deleteDocument, updateDocumentMeta,
  retrieve, impactTest, promote, crawlPreview, startCrawl, getCrawlJob,
  githubPreview, startGithubIngest, getGithubJob,
  type KbScope, type KbSearchType, type KbHit, type ImpactSide, type KbDocumentDetail,
  type CrawlMode, type CrawlJob, type GithubJob, type RepoFile,
} from "@/lib/kb-ops";

const toast = (msg: string) =>
  typeof window !== "undefined" && window.dispatchEvent(new CustomEvent("riko:toast", { detail: msg }));

/** Page size for the client-side "Load more" within a bucket (T13). */
const PAGE = 20;

/** Accepted upload types — one source of truth so the file-picker filter and
 *  the on-screen "supported types" hint never drift apart. */
const UPLOAD_ACCEPT = ".pdf,.txt,.md,.html,.doc,.docx,.csv,.xls,.xlsx,.jpeg,.jpg";
const UPLOAD_TYPES_LABEL = "PDF · TXT · MD · HTML · DOC · DOCX · CSV · XLS · XLSX · JPG / JPEG";
/** Max upload size — must stay ≤ nginx client_max_body_size on the box (50M). */
const MAX_UPLOAD_MB = 50;

type Sub = "summary" | "docs" | "query" | "push";
const SUBS: { id: Sub; label: string; icon: typeof BookOpen }[] = [
  { id: "summary", label: "Summary", icon: LayoutDashboard },
  { id: "docs", label: "Documents", icon: BookOpen },
  { id: "query", label: "Query playground", icon: Brain },
  { id: "push", label: "Push to prod", icon: ArrowUpFromLine },
];

const BUCKETS: { scope: KbScope; label: string; sub: string }[] = [
  { scope: "static", label: "Static", sub: "all-customer canon" },
  { scope: "advisory", label: "Advisory", sub: "admin / CA canon" },
  { scope: "customer", label: "Company", sub: "per-tenant · view-only" },
];
const WRITABLE: KbScope[] = ["static", "advisory"];
const isWritable = (s: KbScope) => WRITABLE.includes(s);
const bucketLabel = (s: KbScope) => BUCKETS.find((b) => b.scope === s)?.label ?? s;

/** Per-bucket load state. Company starts "idle" and loads on first expand. */
type BucketStatus = "idle" | "loading" | "ready" | "error";
interface BucketState {
  docs: LogicalDoc[];
  status: BucketStatus;
  error: string | null;
}
type BucketStore = Record<KbScope, BucketState>;

function toRaw(docs: KbDocumentDetail[] | undefined): RawKbDoc[] {
  return (docs ?? []).map((d) => ({ uri: d.identifier?.s3?.uri, status: d.status, updatedAt: d.updatedAt }));
}

/** Load dev + prod for a scope in parallel and merge into logical docs. */
async function loadBucket(scope: KbScope): Promise<{ docs: LogicalDoc[]; error: string | null }> {
  const [dev, prod] = await Promise.all([listDocuments("dev", scope), listDocuments("prod", scope)]);
  const error = !dev.ok ? dev.error : !prod.ok ? prod.error : null;
  return { docs: mergeDocs(toRaw(dev.data?.documents), toRaw(prod.data?.documents)), error };
}

/* ───────────── badges ───────────── */

function ScopeBadge({ scope }: { scope: KbScope }) {
  const color = scope === "static" ? "var(--blue)" : scope === "advisory" ? "var(--purple)" : "var(--green)";
  return (
    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap"
      style={{ background: `color-mix(in srgb, ${color} 12%, transparent)`, color }}>
      {bucketLabel(scope)}
    </span>
  );
}

/** live (in prod) / draft (dev only) / indexing / failed — from presence + status. */
function LifecycleBadge({ doc }: { doc: LogicalDoc }) {
  const status = (doc.inDev ? doc.devStatus : doc.prodStatus) ?? "";
  const failed = status.includes("FAILED");
  const indexing = !failed && status !== "" && status !== "INDEXED";
  if (failed) {
    return <Badge tone="var(--red)" bg={16}>failed</Badge>;
  }
  if (indexing) {
    return (
      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full inline-flex items-center gap-1 whitespace-nowrap"
        style={{ background: "color-mix(in srgb, var(--blue) 12%, transparent)", color: "var(--blue)" }}>
        <Loader2 size={10} className="animate-spin" /> indexing…
      </span>
    );
  }
  return doc.inProd
    ? <Badge tone="var(--green)" bg={14}>live</Badge>
    : <Badge tone="#B45309" bg={16}>draft</Badge>;
}

function Badge({ children, tone, bg }: { children: React.ReactNode; tone: string; bg: number }) {
  return (
    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap"
      style={{ background: `color-mix(in srgb, ${tone} ${bg}%, transparent)`, color: tone }}>
      {children}
    </span>
  );
}

function EnvDot({ env, on }: { env: "dev" | "prod"; on: boolean }) {
  const color = env === "dev" ? "var(--green)" : "var(--blue)";
  return (
    <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded inline-flex items-center gap-1 uppercase tracking-wide"
      style={on
        ? { background: `color-mix(in srgb, ${color} 13%, transparent)`, color }
        : { background: "var(--bg-secondary)", color: "var(--text-4)" }}>
      {env === "dev" ? <ShieldCheck size={9} /> : <Lock size={9} />}{env}
    </span>
  );
}

function Stage({ label }: { label: string }) {
  return (
    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded" style={{ background: "var(--bg-secondary)", color: "var(--text-4)", border: "1px solid var(--border)" }}>
      {label}
    </span>
  );
}

/* ───────────── Documents ───────────── */

function DocumentsTab({ store, reload, ensureScope }: {
  store: BucketStore; reload: (s?: KbScope) => void; ensureScope: (s: KbScope) => void;
}) {
  const [envFilter, setEnvFilter] = useState<"all" | "dev" | "prod">("all");
  const [q, setQ] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [open, setOpen] = useState<Record<KbScope, boolean>>({ static: true, advisory: true, customer: false });
  const [visible, setVisible] = useState<Record<KbScope, number>>({ static: PAGE, advisory: PAGE, customer: PAGE });

  const matchEnv = (d: LogicalDoc) =>
    envFilter === "all" ? true : envFilter === "dev" ? d.inDev : d.inProd;
  const matchQ = (d: LogicalDoc) => !q.trim() || d.fileName.toLowerCase().includes(q.trim().toLowerCase());

  // Counts reflect only buckets that have actually loaded (Company stays out of
  // the totals until it's been opened — see T14 lazy load).
  const counts = useMemo(() => {
    const loaded = BUCKETS.flatMap((b) => (store[b.scope].status === "ready" ? store[b.scope].docs : []));
    return { all: loaded.length, dev: loaded.filter((d) => d.inDev).length, prod: loaded.filter((d) => d.inProd).length };
  }, [store]);

  const toggleBucket = (scope: KbScope) => {
    const opening = !open[scope];
    setOpen((o) => ({ ...o, [scope]: opening }));
    if (opening) ensureScope(scope); // first expand of an idle bucket triggers its load
  };

  const bump = (scope: KbScope) => setVisible((v) => ({ ...v, [scope]: v[scope] + PAGE }));

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex gap-1 p-1 rounded-lg" style={{ background: "var(--bg-secondary)" }}>
            {(["all", "dev", "prod"] as const).map((f) => (
              <button key={f} onClick={() => setEnvFilter(f)} className="px-2.5 py-1 rounded-md text-[12px] font-medium capitalize"
                style={{ background: envFilter === f ? "var(--bg-surface)" : "transparent", color: envFilter === f ? "var(--text-1)" : "var(--text-3)" }}>
                {f === "all" ? `All (${counts.all})` : f === "dev" ? `Dev (${counts.dev})` : `Prod (${counts.prod})`}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: "var(--text-4)" }} />
            <input value={q} onChange={(e) => setQ(e.target.value)} className="riko-input" style={{ width: 200, paddingLeft: 28 }} placeholder="Search documents…" />
          </div>
        </div>
        <button onClick={() => setAddOpen((v) => !v)} className="riko-btn-primary"><Plus size={14} /> Add knowledge</button>
      </div>

      {addOpen && <AddPanel onDone={() => { setAddOpen(false); reload(); }} reload={reload} />}

      <Legend />

      {BUCKETS.map((b) => {
        const st = store[b.scope];
        const isOpen = open[b.scope];
        const filtered = st.docs.filter(matchEnv).filter(matchQ);
        const shown = filtered.slice(0, visible[b.scope]);
        const countLabel =
          st.status === "ready" ? `· ${st.docs.length} docs`
            : st.status === "loading" ? "· loading…"
            : st.status === "idle" ? "· tap to load"
            : "· unavailable";
        return (
          <div key={b.scope} className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
            <button onClick={() => toggleBucket(b.scope)} className="w-full flex items-center gap-2 px-3 py-2 text-left"
              style={{ background: "var(--bg-secondary)" }}>
              {isOpen ? <ChevronDown size={14} style={{ color: "var(--text-4)" }} /> : <ChevronRight size={14} style={{ color: "var(--text-4)" }} />}
              <ScopeBadge scope={b.scope} />
              <span className="text-[11px]" style={{ color: "var(--text-3)" }}>{b.sub}</span>
              <span className="text-[11px] tabular-nums" style={{ color: "var(--text-4)" }}>{countLabel}</span>
              {!isWritable(b.scope) && <Stage label="view-only" />}
            </button>

            {isOpen && (
              <div style={{ borderTop: "1px solid var(--border)" }}>
                {st.status === "loading" ? (
                  <p className="text-[12.5px] py-6 text-center" style={{ color: "var(--text-4)" }}>
                    <Loader2 size={13} className="inline animate-spin mr-1" /> Loading {b.label}…
                  </p>
                ) : st.status === "idle" ? (
                  <p className="text-[12px] py-6 text-center" style={{ color: "var(--text-4)" }}>Expand to load this bucket.</p>
                ) : st.status === "error" ? (
                  <div className="m-3 rounded-lg p-3 text-[12.5px]" style={{ background: "color-mix(in srgb, var(--yellow) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--yellow) 30%, transparent)", color: "var(--text-2)" }}>
                    Knowledge base not reachable on this box ({st.error}). The KB endpoints are env-gated; this populates once dev creds + KB IDs are wired.
                  </div>
                ) : filtered.length === 0 ? (
                  <p className="text-[12px] py-5 text-center" style={{ color: "var(--text-4)" }}>
                    {st.docs.length === 0 ? `No documents in ${b.label} yet.` : "No matches for this filter."}
                  </p>
                ) : (
                  <>
                    {shown.map((d) => <DocRow key={d.key} doc={d} scope={b.scope} reload={reload} />)}
                    {filtered.length > shown.length && (
                      <button onClick={() => bump(b.scope)} className="w-full py-2 text-[12px] font-medium"
                        style={{ color: "var(--green)", background: "var(--bg-surface)" }}>
                        Load more ({filtered.length - shown.length} more)
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}

      <p className="text-[11px]" style={{ color: "var(--text-4)" }}>
        Per-doc chunk counts aren&apos;t shown: this console reaches the KB through Bedrock + S3 only, and chunk totals live
        in Aurora (no direct DB binding here). Shown as NA rather than estimated — see the Summary tab.
      </p>
    </div>
  );
}

function Legend() {
  return (
    <div className="flex items-center gap-3 flex-wrap text-[11px]" style={{ color: "var(--text-4)" }}>
      <span className="flex items-center gap-1.5"><Badge tone="var(--green)" bg={14}>live</Badge> in prod</span>
      <span className="flex items-center gap-1.5"><Badge tone="#B45309" bg={16}>draft</Badge> dev only</span>
      <span className="flex items-center gap-1.5"><EnvDot env="dev" on /> <EnvDot env="prod" on /> presence</span>
    </div>
  );
}

function DocRow({ doc, scope, reload }: { doc: LogicalDoc; scope: KbScope; reload: (s?: KbScope) => void }) {
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const writable = isWritable(scope);
  const devKey = keyFromUri(doc.devUri);

  const onDelete = async () => {
    if (!devKey) return;
    if (!confirm(`Delete "${doc.fileName}" from dev? This de-indexes it.`)) return;
    setBusy(true);
    const r = await deleteDocument("dev", scope, devKey);
    setBusy(false);
    toast(r.ok ? `Deleted ${doc.fileName} from dev` : r.error ?? "Delete failed");
    if (r.ok) reload(scope);
  };

  return (
    <>
      <div className="flex items-center justify-between gap-3 px-3.5 py-2.5" style={{ borderBottom: "1px solid var(--border)", background: "var(--bg-surface)" }}>
        <div className="flex items-center gap-2.5 min-w-0">
          <FileText size={15} style={{ color: "var(--text-4)" }} className="flex-shrink-0" />
          <span className="text-[13px] truncate" style={{ color: "var(--text-1)" }}>{doc.fileName}</span>
          <LifecycleBadge doc={doc} />
          <EnvDot env="dev" on={doc.inDev} />
          <EnvDot env="prod" on={doc.inProd} />
        </div>
        <div className="flex items-center gap-3 flex-shrink-0">
          <span className="text-[11px] tabular-nums" style={{ color: "var(--text-4)" }}>{(doc.updatedAt ?? "").slice(0, 10)}</span>
          {writable && doc.inDev ? (
            <>
              <button onClick={() => setEditing((v) => !v)} disabled={busy} title="Edit metadata" className="p-1 rounded" style={{ color: "var(--text-4)" }}><Pencil size={13} /></button>
              <button onClick={onDelete} disabled={busy} title="Delete from dev" className="p-1 rounded" style={{ color: "var(--text-4)" }}>{busy ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}</button>
            </>
          ) : (
            <button disabled title={writable ? "Promote-only in prod" : "Company KB is view-only in v1"} className="p-1 rounded" style={{ color: "var(--text-4)", opacity: 0.4, cursor: "not-allowed" }}><Trash2 size={13} /></button>
          )}
        </div>
      </div>
      {editing && devKey && (
        <EditMetaRow scope={scope} devKey={devKey} onDone={() => { setEditing(false); reload(scope); }} />
      )}
    </>
  );
}

function EditMetaRow({ scope, devKey, onDone }: { scope: KbScope; devKey: string; onDone: () => void }) {
  const [docType, setDocType] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!docType.trim()) return toast("doc_type is required.");
    setBusy(true);
    const r = await updateDocumentMeta("dev", scope, devKey, { doc_type: docType.trim() });
    setBusy(false);
    toast(r.ok ? "Metadata updated · re-ingesting" : r.error ?? "Update failed");
    if (r.ok) onDone();
  };
  return (
    <div className="flex items-center gap-2 px-3.5 py-2.5 flex-wrap" style={{ borderBottom: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
      <span className="text-[11px]" style={{ color: "var(--text-4)" }}>New metadata (current values aren&apos;t returned by the list API):</span>
      <input value={docType} onChange={(e) => setDocType(e.target.value)} className="riko-input" style={{ width: 150 }} placeholder="doc_type" />
      <button onClick={save} disabled={busy} className="riko-btn-primary">{busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Save</button>
    </div>
  );
}

function AddPanel({ onDone, reload }: { onDone: () => void; reload: (s?: KbScope) => void }) {
  const [source, setSource] = useState<"file" | "web" | "github">("file");
  const [scope, setScope] = useState<KbScope>("static");

  return (
    <div className="rounded-lg p-3 space-y-2.5" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-4)" }}>Source</span>
        <div className="flex gap-1 p-1 rounded-lg" style={{ background: "var(--bg-secondary)" }}>
          {([["file", "File upload", Upload], ["web", "Web link", Globe], ["github", "GitHub", GitBranch]] as const).map(([id, label, Icon]) => (
            <button key={id} onClick={() => setSource(id)} className="px-2.5 py-1 rounded-md text-[12px] font-medium flex items-center gap-1.5"
              style={{ background: source === id ? "var(--bg-surface)" : "transparent", color: source === id ? "var(--text-1)" : "var(--text-3)" }}>
              <Icon size={13} /> {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[11.5px]" style={{ color: "var(--text-4)" }}>Bucket</span>
        <select value={scope} onChange={(e) => setScope(e.target.value as KbScope)} className="riko-input" style={{ width: "auto" }}>
          <option value="static">Static KB — all customers</option>
          <option value="advisory">Advisory KB — admin / CA canon</option>
          <option value="customer" disabled>Company KB — view-only (v2)</option>
        </select>
      </div>

      {source === "file" ? <FileAdd scope={scope} reload={reload} />
        : source === "web" ? <WebAdd scope={scope} onDone={onDone} />
        : <GithubAdd scope={scope} onDone={onDone} />}
    </div>
  );
}

/** One queued/in-flight/finished upload, tracked so the panel can show explicit
 *  per-file status (no more silent failures, and visible progress). */
type UpStatus = "queued" | "uploading" | "done" | "error";
interface UpItem {
  id: number;
  name: string;
  status: UpStatus;
  message?: string;
}

const fmtMB = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function FileAdd({ scope, reload }: { scope: KbScope; reload: (s?: KbScope) => void }) {
  // Each picked file becomes an item with its own visible status. Uploads run
  // ONE AT A TIME (a queue): Bedrock allows a single ingestion job per data
  // source, so firing them in parallel would make all but one conflict. You can
  // keep adding files while others are in flight — they join the queue.
  const [items, setItems] = useState<UpItem[]>([]);
  const seq = useRef(0);
  const running = useRef(false);
  const queue = useRef<{ id: number; file: File; scope: KbScope }[]>([]);

  const patch = (id: number, p: Partial<UpItem>) =>
    setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));

  const pump = useCallback(async () => {
    if (running.current) return; // a drain is already in progress
    running.current = true;
    try {
      while (queue.current.length) {
        const { id, file, scope: s } = queue.current.shift()!;
        patch(id, { status: "uploading" });
        // doc_type is a required metadata field but no longer a user-chosen
        // category — send a neutral default.
        const r = await addDocument("dev", s, file, { doc_type: "document" });
        if (r.ok) {
          patch(id, {
            status: "done",
            message: r.data?.note ?? "Uploaded · indexing started",
          });
          reload(s); // refresh the bucket so the new draft appears
        } else {
          // `||` so an empty error message still shows something actionable.
          patch(id, { status: "error", message: r.error || "Upload failed" });
        }
      }
    } finally {
      running.current = false;
    }
  }, [reload]);

  const onFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = ""; // let the same file be re-picked after an error
    if (!files.length) return;
    const added: UpItem[] = [];
    for (const file of files) {
      const id = ++seq.current;
      if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
        // Reject oversize files client-side — clearer and instant, and it never
        // hits the nginx 50M cap (which would 413 with an opaque body).
        added.push({
          id,
          name: file.name,
          status: "error",
          message: `File size too big — max ${MAX_UPLOAD_MB} MB (this file is ${fmtMB(file.size)}).`,
        });
      } else {
        added.push({ id, name: file.name, status: "queued" });
        queue.current.push({ id, file, scope });
      }
    }
    setItems((xs) => [...xs, ...added]);
    void pump();
  };

  const active = items.some((x) => x.status === "queued" || x.status === "uploading");

  return (
    <>
      <div className="flex items-center justify-between flex-wrap gap-2">
        <span className="text-[11px] flex items-center gap-1.5" style={{ color: "var(--text-4)" }}>
          <EnvBadge env="dev" /> Lands as a Draft in dev. Test it in the playground, then push from Push to prod.
        </span>
        {/* Not disabled while uploading — you can queue more files mid-upload. */}
        <label className="riko-btn-primary" style={{ cursor: "pointer" }}>
          {active ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
          {active ? "Add more…" : "Choose file(s)"}
          <input type="file" multiple onChange={onFiles} style={{ display: "none" }} accept={UPLOAD_ACCEPT} />
        </label>
      </div>

      {items.length > 0 && (
        <ul className="space-y-1">
          {items.map((it) => <UploadRow key={it.id} item={it} />)}
        </ul>
      )}

      <p className="text-[11px]" style={{ color: "var(--text-4)" }}>
        Supported file types: {UPLOAD_TYPES_LABEL} · max {MAX_UPLOAD_MB} MB. Multiple files upload one at a time.
      </p>
    </>
  );
}

function UploadRow({ item }: { item: UpItem }) {
  const tone =
    item.status === "done" ? "var(--green)"
      : item.status === "error" ? "var(--red)"
      : "var(--text-3)";
  const icon =
    item.status === "uploading" ? <Loader2 size={13} className="animate-spin" style={{ color: "var(--blue)" }} />
      : item.status === "queued" ? <Loader2 size={13} style={{ color: "var(--text-4)", opacity: 0.6 }} />
      : item.status === "done" ? <Check size={13} style={{ color: "var(--green)" }} />
      : <AlertTriangle size={13} style={{ color: "var(--red)" }} />;
  const label =
    item.status === "uploading" ? "Uploading…"
      : item.status === "queued" ? "Queued"
      : item.message;
  return (
    <li className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[12px]"
      style={{ border: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
      <span className="flex-shrink-0">{icon}</span>
      <span className="truncate" style={{ color: "var(--text-1)", maxWidth: 220 }}>{item.name}</span>
      <span className="truncate ml-auto text-right" style={{ color: tone }}>{label}</span>
    </li>
  );
}

function WebAdd({ scope, onDone }: { scope: KbScope; onDone: () => void }) {
  const [url, setUrl] = useState("");
  const [mode, setMode] = useState<CrawlMode>("single");
  const [maxDepth, setMaxDepth] = useState(3);
  const [force, setForce] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<{ count: number; links: string[]; ceiling: number; capped: boolean } | null>(null);
  const [job, setJob] = useState<CrawlJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Firecrawl ran out of credits → show a distinct upgrade prompt, not a generic error.
  const [creditExhausted, setCreditExhausted] = useState(false);
  // Guard against setState after the panel closes mid-crawl (the poll loop).
  // Set true on mount / false on cleanup — NOT just false on cleanup: React
  // StrictMode (Next dev default) does mount→unmount→remount, and a
  // cleanup-only effect would leave alive.current stuck false after the
  // remount, silently discarding every async result (dead Preview/Crawl).
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const validUrl = (() => { try { new URL(url.trim()); return true; } catch { return false; } })();

  const doPreview = async () => {
    if (!validUrl || previewing) return;
    setPreviewing(true); setError(null); setCreditExhausted(false); setPreview(null);
    const r = await crawlPreview("dev", scope, url.trim(), mode);
    if (!alive.current) return;
    setPreviewing(false);
    if (r.ok && r.data) setPreview({ count: r.data.count, links: r.data.links, ceiling: r.data.ceiling, capped: r.data.capped });
    else { setError(r.error ?? "Preview failed"); setCreditExhausted(r.status === 402); }
  };

  const poll = async (id: string) => {
    const r = await getCrawlJob(id);
    if (!alive.current) return;
    if (!r.ok || !r.data) { setBusy(false); setError(r.error ?? "Lost track of the crawl job"); return; }
    setJob(r.data.job);
    const s = r.data.job.status;
    if (s === "running" || s === "ingesting") { setTimeout(() => poll(id), 2000); return; }
    setBusy(false);
    if (s === "done") {
      const j = r.data.job;
      const skip = j.skipped ? `, skipped ${j.skipped} already-crawled` : "";
      toast(j.ingested > 0
        ? `Crawled ${j.ingested} new page(s)${skip} into dev · indexing`
        : `Nothing new — ${j.skipped} page(s) already crawled`);
      onDone();
    } else { setError(r.data.job.error ?? "Crawl failed"); setCreditExhausted(r.data.job.errorCode === "firecrawl_credits"); }
  };

  const doCrawl = async () => {
    if (!validUrl || busy) return;
    setBusy(true); setError(null); setCreditExhausted(false); setJob(null);
    const r = await startCrawl("dev", scope, url.trim(), mode, { maxDepth, force });
    if (!alive.current) return;
    if (!r.ok || !r.data) { setBusy(false); setError(r.error ?? "Crawl failed to start"); setCreditExhausted(r.status === 402); return; }
    poll(r.data.job.id);
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex gap-1 p-1 rounded-lg" style={{ background: "var(--bg-secondary)" }}>
          {([["single", "Single page"], ["sitemap", "Sitemap"], ["crawl", "Domain crawl"]] as const).map(([m, label]) => (
            <button key={m} onClick={() => { setMode(m); setPreview(null); }} className="px-2.5 py-1 rounded-md text-[12px] font-medium"
              style={{ background: mode === m ? "var(--bg-surface)" : "transparent", color: mode === m ? "var(--text-1)" : "var(--text-3)" }}>{label}</button>
          ))}
        </div>
        {mode === "crawl" && (
          <label className="text-[11.5px] flex items-center gap-1.5" style={{ color: "var(--text-4)" }}>depth
            <input type="number" min={1} max={5} value={maxDepth} onChange={(e) => setMaxDepth(Number(e.target.value))} className="riko-input" style={{ width: 60 }} />
          </label>
        )}
        {mode === "sitemap" && (
          <span className="text-[11px]" style={{ color: "var(--text-4)" }}>Ingests the whole sitemap</span>
        )}
        <label className="text-[11.5px] flex items-center gap-1.5" style={{ color: "var(--text-4)", cursor: "pointer" }} title="By default, pages already crawled are skipped to save Firecrawl cost. Tick to re-fetch and refresh them.">
          <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} /> Re-crawl existing
        </label>
      </div>

      <div className="flex gap-2">
        <div className="relative" style={{ flex: 1 }}>
          <Globe size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: "var(--text-4)" }} />
          <input value={url} onChange={(e) => setUrl(e.target.value)} className="riko-input" style={{ width: "100%", paddingLeft: 28 }}
            placeholder={mode === "single" ? "https://example.com/page" : mode === "sitemap" ? "https://example.com (or /sitemap.xml)" : "https://example.com"} />
        </div>
        {mode !== "single" && (
          <button onClick={doPreview} disabled={!validUrl || previewing || busy} className="text-[13px] font-semibold px-3 py-2 rounded-md flex items-center gap-1.5"
            style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-2)", opacity: (!validUrl || previewing || busy) ? 0.6 : 1 }}>
            {previewing ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />} Preview
          </button>
        )}
        <button onClick={doCrawl} disabled={!validUrl || busy} className="riko-btn-primary" style={{ flexShrink: 0 }}>
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Globe size={13} />} {busy ? "Crawling…" : "Crawl & ingest"}
        </button>
      </div>

      {preview && (
        <div className="rounded-md p-2.5 text-[11.5px]" style={{ border: "1px solid var(--border)", background: "var(--bg-secondary)", color: "var(--text-3)" }}>
          <span style={{ color: "var(--text-2)", fontWeight: 600 }}>{preview.count}</span> URL(s) will be ingested.
          {preview.capped && (
            <span style={{ color: "#B45309" }}> Hit the {preview.ceiling}-page safety cap — raise KB_CRAWL_MAX_PAGES to ingest more.</span>
          )}
          {preview.links.length > 0 && (
            <ul className="mt-1.5 space-y-0.5 max-h-28 overflow-y-auto">
              {preview.links.slice(0, 12).map((l) => <li key={l} className="truncate">{l}</li>)}
              {preview.links.length > 12 && <li style={{ color: "var(--text-4)" }}>…and {preview.links.length - 12} more</li>}
            </ul>
          )}
        </div>
      )}

      {job && (job.status === "running" || job.status === "ingesting") && (
        <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
          <Loader2 size={12} className="inline animate-spin mr-1.5" />
          {job.status === "ingesting" ? `Ingesting ${job.ingested} page(s)…`
            : job.mode === "single" ? "Fetching page…"
            : `Crawling — ${job.scraped} page(s) fetched${job.discovered ? ` of ${job.discovered}` : ""}${job.skipped ? ` · ${job.skipped} skipped` : ""}…`}
        </p>
      )}

      {error && creditExhausted && (
        <div className="rounded-md p-2.5 text-[12px] space-y-1.5"
          style={{ background: "color-mix(in srgb, var(--red) 12%, transparent)", border: "1px solid color-mix(in srgb, var(--red) 35%, transparent)", color: "var(--text-1)" }}>
          <div className="flex items-center gap-1.5" style={{ fontWeight: 600 }}>
            <AlertTriangle size={13} style={{ color: "var(--red)" }} /> Firecrawl is out of credits
          </div>
          <p style={{ color: "var(--text-3)" }}>
            The current Firecrawl plan&apos;s crawl credits are used up, so web-link ingestion is paused.
            Upgrade the plan to resume — all other knowledge-base features are unaffected.
          </p>
          <a href="https://www.firecrawl.dev/pricing" target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold" style={{ color: "var(--red)" }}>
            Upgrade Firecrawl plan <ExternalLink size={11} />
          </a>
        </div>
      )}
      {error && !creditExhausted && (
        <div className="rounded-md p-2.5 text-[12px]" style={{ background: "color-mix(in srgb, var(--yellow) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--yellow) 30%, transparent)", color: "var(--text-2)" }}>{error}</div>
      )}

      <p className="text-[11px] flex items-center gap-1.5" style={{ color: "var(--text-4)" }}>
        <EnvBadge env="dev" /> Crawled pages land as Drafts in dev. Test in the playground, then push from Push to prod. Requires Firecrawl configured server-side.
      </p>
    </div>
  );
}

function GithubAdd({ scope, onDone }: { scope: KbScope; onDone: () => void }) {
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("");
  const [subpath, setSubpath] = useState("");
  const [force, setForce] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<
    { repo: string; branch: string; files: RepoFile[]; ceiling: number; capped: boolean; truncated: boolean } | null
  >(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [job, setJob] = useState<GithubJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set true on mount / false on cleanup (StrictMode-safe — see WebAdd).
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const validRepo = repo.trim().length > 0;

  const doPreview = async () => {
    if (!validRepo || previewing) return;
    setPreviewing(true); setError(null); setPreview(null); setJob(null);
    const r = await githubPreview("dev", scope, repo.trim(), { branch: branch.trim(), subpath: subpath.trim() });
    if (!alive.current) return;
    setPreviewing(false);
    if (r.ok && r.data) {
      setPreview({ repo: r.data.repo, branch: r.data.branch, files: r.data.files, ceiling: r.data.ceiling, capped: r.data.capped, truncated: r.data.truncated });
      setSelected(new Set(r.data.files.map((f) => f.path))); // default: all selected
    } else setError(r.error ?? "Preview failed");
  };

  const poll = async (id: string) => {
    const r = await getGithubJob(id);
    if (!alive.current) return;
    if (!r.ok || !r.data) { setBusy(false); setError(r.error ?? "Lost track of the ingest job"); return; }
    setJob(r.data.job);
    const s = r.data.job.status;
    if (s === "running" || s === "ingesting") { setTimeout(() => poll(id), 2000); return; }
    setBusy(false);
    if (s === "done") {
      const j = r.data.job;
      const skip = j.skipped ? `, skipped ${j.skipped} already-ingested` : "";
      toast(j.ingested > 0
        ? `Ingested ${j.ingested} file(s)${skip} into dev · indexing`
        : `Nothing new — ${j.skipped} file(s) already ingested`);
      onDone();
    } else setError(r.data.job.error ?? "Ingest failed");
  };

  const doIngest = async () => {
    if (!preview || busy || selected.size === 0) return;
    setBusy(true); setError(null); setJob(null);
    const r = await startGithubIngest("dev", scope, repo.trim(), { branch: branch.trim(), subpath: subpath.trim(), paths: [...selected], force });
    if (!alive.current) return;
    if (!r.ok || !r.data) { setBusy(false); setError(r.error ?? "Ingest failed to start"); return; }
    poll(r.data.job.id);
  };

  const visible = preview ? preview.files.filter((f) => f.path.toLowerCase().includes(filter.toLowerCase())) : [];
  const toggle = (path: string) =>
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(path)) n.delete(path); else n.add(path);
      return n;
    });

  return (
    <div className="space-y-2.5">
      <div className="flex gap-2 flex-wrap">
        <div className="relative" style={{ flex: "1 1 240px" }}>
          <GitBranch size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: "var(--text-4)" }} />
          <input value={repo} onChange={(e) => { setRepo(e.target.value); setPreview(null); }} className="riko-input" style={{ width: "100%", paddingLeft: 28 }}
            placeholder="owner/repo  (or a github.com URL)" />
        </div>
        <input value={branch} onChange={(e) => { setBranch(e.target.value); setPreview(null); }} className="riko-input" style={{ width: 130 }} placeholder="branch (default)" />
        <input value={subpath} onChange={(e) => { setSubpath(e.target.value); setPreview(null); }} className="riko-input" style={{ width: 150 }} placeholder="subpath (e.g. docs/)" />
        <button onClick={doPreview} disabled={!validRepo || previewing || busy} className="text-[13px] font-semibold px-3 py-2 rounded-md flex items-center gap-1.5"
          style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-2)", opacity: (!validRepo || previewing || busy) ? 0.6 : 1 }}>
          {previewing ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />} Preview
        </button>
      </div>

      {preview && (
        <div className="rounded-md p-2.5 space-y-2" style={{ border: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
          <div className="flex items-center justify-between gap-2 flex-wrap text-[11.5px]" style={{ color: "var(--text-3)" }}>
            <span>
              <span style={{ color: "var(--text-2)", fontWeight: 600 }}>{preview.files.length}</span> doc file(s) in <span style={{ color: "var(--text-2)" }}>{preview.repo}</span>@{preview.branch}
              {" · "}<span style={{ color: "var(--text-2)", fontWeight: 600 }}>{selected.size}</span> selected
            </span>
            <span className="flex items-center gap-2">
              <button onClick={() => setSelected(new Set(preview.files.map((f) => f.path)))} className="underline" style={{ color: "var(--text-3)" }}>All</button>
              <button onClick={() => setSelected(new Set())} className="underline" style={{ color: "var(--text-3)" }}>None</button>
            </span>
          </div>
          {preview.capped && (
            <p className="text-[11px]" style={{ color: "#B45309" }}>Hit the {preview.ceiling}-file cap — raise KB_GITHUB_MAX_FILES to list more.</p>
          )}
          {preview.truncated && (
            <p className="text-[11px]" style={{ color: "#B45309" }}>Repo tree was too large for GitHub to return in full — some files may be missing. Narrow with a subpath.</p>
          )}
          {preview.files.length === 0 ? (
            <p className="text-[11.5px]" style={{ color: "var(--text-4)" }}>No doc files (.md/.mdx/.txt/.rst/.adoc) found{subpath.trim() ? ` under ${subpath.trim()}` : ""}.</p>
          ) : (
            <>
              <input value={filter} onChange={(e) => setFilter(e.target.value)} className="riko-input" style={{ width: "100%" }} placeholder="Filter files…" />
              <ul className="space-y-0.5 max-h-56 overflow-y-auto">
                {visible.map((f) => (
                  <li key={f.path}>
                    <label className="flex items-center gap-2 text-[11.5px] cursor-pointer py-0.5" style={{ color: "var(--text-2)" }}>
                      <input type="checkbox" checked={selected.has(f.path)} onChange={() => toggle(f.path)} />
                      <span className="truncate" style={{ flex: 1 }}>{f.path}</span>
                      <span style={{ color: "var(--text-4)" }}>{f.size ? `${(f.size / 1024).toFixed(1)} KB` : ""}</span>
                    </label>
                  </li>
                ))}
                {visible.length === 0 && <li className="text-[11.5px]" style={{ color: "var(--text-4)" }}>No files match “{filter}”.</li>}
              </ul>
            </>
          )}
          <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
            <label className="text-[11.5px] flex items-center gap-1.5" style={{ color: "var(--text-4)", cursor: "pointer" }} title="By default, files already ingested are skipped. Tick to re-fetch and refresh them.">
              <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} /> Re-ingest existing
            </label>
            <button onClick={doIngest} disabled={busy || selected.size === 0} className="riko-btn-primary" style={{ opacity: (busy || selected.size === 0) ? 0.6 : 1 }}>
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} {busy ? "Ingesting…" : `Ingest ${selected.size} file(s)`}
            </button>
          </div>
        </div>
      )}

      {job && (job.status === "running" || job.status === "ingesting") && (
        <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
          <Loader2 size={12} className="inline animate-spin mr-1.5" />
          {job.status === "ingesting"
            ? `Ingesting ${job.ingested}/${job.selected} file(s)${job.skipped ? ` · ${job.skipped} skipped` : ""}…`
            : "Listing repo…"}
        </p>
      )}

      {error && (
        <div className="rounded-md p-2.5 text-[12px]" style={{ background: "color-mix(in srgb, var(--yellow) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--yellow) 30%, transparent)", color: "var(--text-2)" }}>{error}</div>
      )}

      <p className="text-[11px] flex items-center gap-1.5" style={{ color: "var(--text-4)" }}>
        <EnvBadge env="dev" /> Public repos only. Docs (.md/.mdx/.txt/.rst/.adoc) land as Drafts in dev. Test in the playground, then push from Push to prod.
      </p>
    </div>
  );
}

/* ───────────── Query playground ───────────── */

function HitCard({ hit }: { hit: KbHit }) {
  const pct = Math.round((hit.score ?? 0) * 100);
  const uri = hit.location?.s3Location?.uri ?? "";
  const name = uri ? uri.split("/").pop() : "hit";
  return (
    <div className="rounded-md p-2.5" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-[12px] font-semibold truncate" style={{ color: "var(--text-1)" }}>{name}</span>
        <span className="text-[10.5px] font-bold tabular-nums" style={{ color: pct >= 60 ? "var(--green)" : pct >= 40 ? "var(--yellow)" : "var(--text-4)" }}>{pct}%</span>
      </div>
      <div className="h-1 rounded-full mb-1.5" style={{ background: "var(--bg-secondary)" }}>
        <div className="h-1 rounded-full" style={{ width: `${pct}%`, background: "var(--green)" }} />
      </div>
      <p className="text-[11.5px] leading-snug line-clamp-3" style={{ color: "var(--text-3)" }}>{hit.content?.text}</p>
    </div>
  );
}

function ImpactColumn({ side, title }: { side: ImpactSide | null; title: string }) {
  return (
    <div className="rounded-lg p-3" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-3)" }}>{title}</span>
        {side && <EnvBadge env={side.env} label={side.env} />}
      </div>
      {!side ? <p className="text-[12px]" style={{ color: "var(--text-4)" }}>—</p>
        : !side.ok ? <p className="text-[12px]" style={{ color: "var(--red)" }}>{side.error ?? "failed"}</p>
        : (
          <>
            <p className="text-[12.5px] leading-relaxed whitespace-pre-wrap mb-2" style={{ color: "var(--text-1)" }}>{side.answer || "(no answer)"}</p>
            {(side.hits ?? []).map((h, i) => <HitCard key={i} hit={h} />)}
          </>
        )}
    </div>
  );
}

const SAMPLES = ["When is GSTR-2B generated and why does it matter?", "What is the TDS rate on professional fees?", "GST late filing penalty"];

function QueryTab() {
  const companies = useRpc<LiveCompanyRow>("get_user_companies", {}).data ?? [];
  const [mode, setMode] = useState<"impact" | "single">("impact");
  // Target = the shared canon (Static / Advisory — always present, like prod) OR
  // a specific company from the DB (scope=customer, company_id = that company's
  // id, used for the tenant-filtered backend call). Encoded as
  // "scope:<static|advisory>" | "company:<id>" so one <select> drives both.
  const [target, setTarget] = useState("scope:static");
  const [searchType, setSearchType] = useState<KbSearchType>("HYBRID");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [impact, setImpact] = useState<{ baseline: ImpactSide; candidate: ImpactSide } | null>(null);
  const [hits, setHits] = useState<KbHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isCompany = target.startsWith("company:");
  const scope: KbScope = isCompany ? "customer" : (target.slice("scope:".length) as KbScope);
  const companyId = isCompany ? target.slice("company:".length) : undefined;
  const targetLabel = isCompany
    ? (companies.find((c) => String(c.id) === companyId)?.name ?? "Company")
    : bucketLabel(scope);

  const run = async (question: string) => {
    if (!question.trim() || busy) return;
    setBusy(true); setImpact(null); setHits(null); setError(null);
    const cid = companyId; // undefined for Static/Advisory; the company's id otherwise
    if (mode === "impact") {
      const r = await impactTest(scope, question.trim(), cid);
      if (r.ok && r.data) setImpact(r.data); else setError(r.error ?? "Impact test failed");
    } else {
      const r = await retrieve({ env: "dev", scope, query: question.trim(), searchType, companyId: cid });
      if (r.ok && r.data) setHits(r.data.hits); else setError(r.error ?? "Retrieve failed");
    }
    setBusy(false);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex gap-1 p-1 rounded-lg" style={{ background: "var(--bg-secondary)" }}>
          {([["impact", "Before / after (prod vs dev)"], ["single", "Single test"]] as const).map(([m, label]) => (
            <button key={m} onClick={() => {
              setMode(m); setImpact(null); setHits(null);
              // Companies aren't a before/after target (view-only, nothing staged
              // to preview) — fall back to Static if one was selected in Single.
              if (m === "impact" && target.startsWith("company:")) setTarget("scope:static");
            }} className="px-3 py-1 rounded-md text-[12px] font-medium"
              style={{ background: mode === m ? "var(--bg-surface)" : "transparent", color: mode === m ? "var(--text-1)" : "var(--text-3)" }}>{label}</button>
          ))}
        </div>
        <label className="text-[11.5px] flex items-center gap-1.5" style={{ color: "var(--text-4)" }}>target
          <select value={target} onChange={(e) => setTarget(e.target.value)} className="riko-input" style={{ width: "auto" }}>
            <option value="scope:static">Static — all customers</option>
            <option value="scope:advisory">Advisory — admin / CA</option>
            {/* Companies are spot-check targets for Single test only — before/after
                previews staged changes, which live in the writable canon. */}
            {mode === "single" && companies.length > 0 && (
              <optgroup label="Companies">
                {companies.map((c) => <option key={c.id} value={`company:${c.id}`}>{c.name}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        {mode === "single" && (
          <label className="text-[11.5px] flex items-center gap-1.5" style={{ color: "var(--text-4)" }}>search
            <select value={searchType} onChange={(e) => setSearchType(e.target.value as KbSearchType)} className="riko-input" style={{ width: "auto" }}>
              <option value="HYBRID">Hybrid</option><option value="SEMANTIC">Semantic</option>
            </select>
          </label>
        )}
      </div>

      <div className="flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && run(q)} className="riko-input" style={{ flex: 1 }}
          placeholder={mode === "impact" ? "Test query — compares prod (today) vs dev (with your staged changes)…" : "Phrase to retrieve against dev…"} />
        <button onClick={() => run(q)} disabled={busy} className="riko-btn-primary" style={{ flexShrink: 0 }}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />} {busy ? "Running…" : "Run"}
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {SAMPLES.map((s) => (
          <button key={s} onClick={() => { setQ(s); run(s); }} disabled={busy} className="text-[11px] px-2 py-1 rounded-full"
            style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-3)" }}>{s}</button>
        ))}
      </div>

      {error && (
        <div className="rounded-lg p-3 text-[12.5px]" style={{ background: "color-mix(in srgb, var(--yellow) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--yellow) 30%, transparent)", color: "var(--text-2)" }}>{error}</div>
      )}

      {impact && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <ImpactColumn side={impact.baseline} title="Baseline (prod) — what users get today" />
          <ImpactColumn side={impact.candidate} title="Candidate (dev) — with your staged change" />
        </div>
      )}
      {hits && (
        <div className="space-y-1.5">
          <p className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-3)" }}>{targetLabel} hits ({hits.length})</p>
          {hits.length ? hits.map((h, i) => <HitCard key={i} hit={h} />) : <p className="text-[11.5px]" style={{ color: "var(--text-4)" }}>No hits ≥ threshold.</p>}
        </div>
      )}
    </div>
  );
}

/* ───────────── Push to prod ───────────── */

function PushTab({ store, reload }: { store: BucketStore; reload: (s?: KbScope) => void }) {
  // Only writable scopes can be promoted, and those load eagerly — so the
  // draft set is always complete here without touching the lazy Company bucket.
  const drafts = useMemo(
    () => WRITABLE.flatMap((s) => store[s].docs.filter((d) => d.inDev && !d.inProd)),
    [store],
  );
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [promoting, setPromoting] = useState(false);
  const [results, setResults] = useState<Record<string, "ok" | string>>({});
  const [visible, setVisible] = useState(PAGE);

  const toggle = (key: string) =>
    setPicked((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });

  // Select-all spans the WHOLE draft set, not just the paginated slice, so one
  // click stages every dev-only doc for promotion regardless of how many rows
  // are currently rendered.
  const allPicked = drafts.length > 0 && drafts.every((d) => picked.has(d.key));
  const toggleAll = () => setPicked(allPicked ? new Set() : new Set(drafts.map((d) => d.key)));

  const shown = drafts.slice(0, visible);
  const pickedDocs = drafts.filter((d) => picked.has(d.key));
  const scopesInPlay = [...new Set(pickedDocs.map((d) => d.scope as KbScope))];
  const targets = scopesInPlay.map((s) => `KB-${s.toUpperCase()}-prod`).join(", ");

  const doPromote = async () => {
    // No typed confirm token — a single clear confirmation, then the client
    // sends the per-scope token automatically. The server still gates on it
    // (platform-admin + writable-scope + token) and audit-logs every promote.
    if (!confirm(`Promote ${picked.size} document(s) to ${targets}?\n\nThis copies them into production for real users and is audit-logged.`)) {
      return;
    }
    setPromoting(true);
    const next: Record<string, "ok" | string> = {};
    for (const scope of scopesInPlay) {
      const token = `KB-${scope.toUpperCase()}-prod`;
      const docs = pickedDocs.filter((d) => d.scope === scope);
      const devKeys = docs.map((d) => keyFromUri(d.devUri)).filter((k): k is string => !!k);
      const r = await promote(scope, devKeys, token);
      if (!r.ok || !r.data) {
        for (const d of docs) next[d.key] = r.error ?? "promote failed";
        continue;
      }
      const failedKeys = new Set(r.data.failed.map((f) => f.key));
      for (const d of docs) {
        const dk = keyFromUri(d.devUri);
        next[d.key] = dk && failedKeys.has(dk)
          ? (r.data.failed.find((f) => f.key === dk)?.error ?? "failed")
          : "ok";
      }
    }
    setResults(next);
    setPromoting(false);
    const anyOk = Object.values(next).some((v) => v === "ok");
    if (anyOk) { toast("Promotion complete — prod re-indexing"); reload(); }
  };

  if (drafts.length === 0) {
    return (
      <div className="rounded-lg p-3" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
        <p className="text-[12.5px] py-6 text-center" style={{ color: "var(--text-4)" }}>
          Nothing staged for promotion — everything in dev is already live. Add or edit a doc, test it, then come back to push it live.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="rounded-lg p-3 text-[12.5px] flex items-start gap-2" style={{ background: "color-mix(in srgb, var(--yellow) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--yellow) 30%, transparent)", color: "var(--text-2)" }}>
        <AlertTriangle size={15} className="flex-shrink-0 mt-0.5" style={{ color: "var(--yellow)" }} />
        <span>Promotion <strong>copies</strong> the tested dev document into prod (dev keeps the master). It writes production answers for real users — every promotion is audit-logged.</span>
      </div>

      <div className="flex items-center justify-between gap-3 px-1">
        <button onClick={toggleAll} className="flex items-center gap-2 text-[12.5px] font-medium" style={{ color: "var(--text-2)" }}>
          <span className="w-4 h-4 rounded flex items-center justify-center flex-shrink-0"
            style={{ border: `1.5px solid ${allPicked ? "var(--green)" : "var(--border)"}`, background: allPicked ? "var(--green)" : "transparent", color: "#fff" }}>
            {allPicked && <Check size={11} />}
          </span>
          {allPicked ? "Deselect all" : `Select all ${drafts.length} dev doc${drafts.length === 1 ? "" : "s"}`}
        </button>
        <span className="text-[11.5px] tabular-nums" style={{ color: "var(--text-4)" }}>{picked.size} selected</span>
      </div>

      <div className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
        {shown.map((d) => {
          const res = results[d.key];
          return (
            <div key={d.key} className="flex items-center justify-between gap-3 px-3.5 py-2.5" style={{ borderBottom: "1px solid var(--border)", background: "var(--bg-surface)" }}>
              <div className="flex items-center gap-2.5 min-w-0">
                <button onClick={() => toggle(d.key)} className="w-4 h-4 rounded flex items-center justify-center flex-shrink-0"
                  style={{ border: `1.5px solid ${picked.has(d.key) ? "var(--green)" : "var(--border)"}`, background: picked.has(d.key) ? "var(--green)" : "transparent", color: "#fff" }}>
                  {picked.has(d.key) && <Check size={11} />}
                </button>
                <FileText size={15} style={{ color: "var(--text-4)" }} className="flex-shrink-0" />
                <span className="text-[13px] truncate" style={{ color: "var(--text-1)" }}>{d.fileName}</span>
                <ScopeBadge scope={d.scope as KbScope} />
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                {res === "ok" ? <span className="text-[11px] flex items-center gap-1" style={{ color: "var(--green)" }}><Check size={12} /> promoted</span>
                  : res ? <span className="text-[11px] flex items-center gap-1" style={{ color: "var(--red)" }}><X size={12} /> {res}</span>
                  : <Badge tone="#B45309" bg={16}>draft</Badge>}
              </div>
            </div>
          );
        })}
        {drafts.length > shown.length && (
          <button onClick={() => setVisible((v) => v + PAGE)} className="w-full py-2 text-[12px] font-medium"
            style={{ color: "var(--green)", background: "var(--bg-surface)" }}>
            Load more ({drafts.length - shown.length} more)
          </button>
        )}
      </div>

      <div className="rounded-lg p-3 space-y-2" style={{ background: "color-mix(in srgb, var(--green) 5%, transparent)", border: "1px solid color-mix(in srgb, var(--green) 28%, transparent)" }}>
        {picked.size === 0 ? (
          <p className="text-[12px]" style={{ color: "var(--text-3)" }}>Select drafts above to promote.</p>
        ) : (
          <>
            <p className="text-[12.5px] font-semibold" style={{ color: "var(--text-1)" }}>Promote {picked.size} doc(s) to {targets}</p>
            <button onClick={doPromote} disabled={promoting} className="riko-btn-primary">
              {promoting ? <Loader2 size={13} className="animate-spin" /> : <ArrowUpFromLine size={13} />} Promote {picked.size} to prod
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/* ───────────── Summary ───────────── */

function SummaryTab({ store, ensureScope }: { store: BucketStore; ensureScope: (s: KbScope) => void }) {
  const writable = WRITABLE.flatMap((s) => store[s].docs);
  const writableLoading = WRITABLE.some((s) => store[s].status === "loading");
  const company = store.customer;
  const companyReady = company.status === "ready";

  const loadedDocs = [...writable, ...(companyReady ? company.docs : [])];
  const dev = loadedDocs.filter((d) => d.inDev).length;
  const prod = loadedDocs.filter((d) => d.inProd).length;
  const drafts = WRITABLE.reduce((n, s) => n + store[s].docs.filter((d) => d.inDev && !d.inProd).length, 0);
  const v = (n: number) => (writableLoading ? "…" : String(n));

  const cards: StatCardData[] = [
    { label: "Documents loaded", value: v(loadedDocs.length), sub: `${dev} dev · ${prod} prod${companyReady ? "" : " · company not loaded"}`, accent: "var(--blue)" },
    { label: "Buckets", value: "3", sub: "static · advisory · company", accent: "var(--green)" },
    { label: "Company documents", value: companyReady ? String(company.docs.length) : "—", sub: companyReady ? "per-tenant · view-only" : "loads on demand", accent: "var(--purple)" },
    { label: "Drafts pending", value: v(drafts), sub: "awaiting promote", accent: "var(--yellow)" },
  ];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{cards.map((c) => <StatCard key={c.label} {...c} />)}</div>

      <p className="text-[10px] uppercase tracking-wider font-semibold mt-1" style={{ color: "var(--text-4)" }}>By bucket</p>
      <div className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
        {BUCKETS.map((b) => {
          const st = store[b.scope];
          return (
            <div key={b.scope} className="flex items-center justify-between gap-3 px-3.5 py-2.5" style={{ borderBottom: "1px solid var(--border)", background: "var(--bg-surface)" }}>
              <div className="flex items-center gap-2.5"><ScopeBadge scope={b.scope} /><span className="text-[11.5px]" style={{ color: "var(--text-3)" }}>{b.sub}</span></div>
              <div className="flex items-center gap-3">
                {st.status === "idle" ? (
                  <button onClick={() => ensureScope(b.scope)} className="text-[11px] font-medium px-2 py-0.5 rounded"
                    style={{ color: "var(--green)", border: "1px solid color-mix(in srgb, var(--green) 30%, transparent)" }}>Load</button>
                ) : st.status === "loading" ? (
                  <span className="text-[11.5px]" style={{ color: "var(--text-4)" }}>…</span>
                ) : st.status === "error" ? (
                  <span className="text-[11.5px]" style={{ color: "var(--text-4)" }}>unavailable</span>
                ) : (
                  <span className="text-[11.5px] tabular-nums" style={{ color: "var(--text-3)" }}>{st.docs.length} docs</span>
                )}
                <EnvDot env="dev" on={st.docs.some((d) => d.inDev)} />
                <EnvDot env="prod" on={st.docs.some((d) => d.inProd)} />
              </div>
            </div>
          );
        })}
      </div>

      <div className="rounded-lg p-3 text-[12px]" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-3)" }}>
        Query telemetry (volume, hit-rate, p50/p95 latency) and per-doc chunk totals live in the AWS CloudWatch dashboard / Aurora.
        This console talks to the KB through Bedrock + S3 only and has no direct Aurora binding, so chunk counts are shown as <strong>NA</strong> rather than estimated.
      </div>
    </div>
  );
}

/* ───────────── Section shell ───────────── */

export function KnowledgeRag() {
  const [sub, setSub] = useState<Sub>("summary");
  // Per-scope load state. Writable buckets start "loading" (set here, in the
  // useState initializer — NOT via a synchronous setState in an effect) and the
  // mount effect only kicks off the async fetch. Company starts "idle" and
  // loads lazily on first expand (T14).
  const [store, setStore] = useState<BucketStore>({
    static: { docs: [], status: "loading", error: null },
    advisory: { docs: [], status: "loading", error: null },
    customer: { docs: [], status: "idle", error: null },
  });
  // Companies are loaded for future per-company filtering (v2); kept warm here.
  useRpc<LiveCompanyRow>("get_user_companies", {});

  const apply = useCallback((scope: KbScope, docs: LogicalDoc[], error: string | null) => {
    setStore((s) => ({ ...s, [scope]: { docs, status: error ? "error" : "ready", error } }));
  }, []);

  // Fire-and-forget fetch; the state write happens in the async .then, so this
  // is safe to call from the mount effect (no synchronous setState there).
  const fetchScope = useCallback((scope: KbScope) => {
    void loadBucket(scope).then(({ docs, error }) => apply(scope, docs, error));
  }, [apply]);

  useEffect(() => {
    fetchScope("static");
    fetchScope("advisory");
  }, [fetchScope]);

  // Lazy-load a bucket on first need (Company on expand). Called from event
  // handlers, so flipping idle→loading synchronously here is fine.
  const ensureScope = useCallback((scope: KbScope) => {
    if (store[scope].status !== "idle") return;
    setStore((s) => ({ ...s, [scope]: { ...s[scope], status: "loading" } }));
    fetchScope(scope);
  }, [store, fetchScope]);

  // Reload one scope, or every already-loaded scope (keeps Company lazy if it
  // was never opened). Called from event handlers after a mutation.
  const reload = useCallback((scope?: KbScope) => {
    const scopes: KbScope[] = scope
      ? [scope]
      : (Object.keys(store) as KbScope[]).filter((s) => store[s].status === "ready" || store[s].status === "error");
    for (const sc of scopes) {
      setStore((s) => ({ ...s, [sc]: { ...s[sc], status: "loading" } }));
      fetchScope(sc);
    }
  }, [store, fetchScope]);

  const draftCount = useMemo(
    () => WRITABLE.reduce((n, s) => n + store[s].docs.filter((d) => d.inDev && !d.inProd).length, 0),
    [store],
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex gap-1 p-1 rounded-lg overflow-x-auto" style={{ background: "var(--bg-secondary)" }}>
          {SUBS.map(({ id, label, icon: Icon }) => (
            <button key={id} onClick={() => setSub(id)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12.5px] font-medium whitespace-nowrap"
              style={{ background: sub === id ? "var(--bg-surface)" : "transparent", color: sub === id ? "var(--text-1)" : "var(--text-3)" }}>
              <Icon size={14} /> {label}
              {id === "push" && draftCount > 0 && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full tabular-nums" style={{ background: "color-mix(in srgb, var(--yellow) 16%, transparent)", color: "#B45309" }}>{draftCount}</span>
              )}
            </button>
          ))}
        </div>
        <EnvBadge env="dev" label="dev authors · prod serves" />
      </div>

      {sub === "summary" && <SummaryTab store={store} ensureScope={ensureScope} />}
      {sub === "docs" && <DocumentsTab store={store} reload={reload} ensureScope={ensureScope} />}
      {sub === "query" && <QueryTab />}
      {sub === "push" && <PushTab store={store} reload={reload} />}
    </div>
  );
}
