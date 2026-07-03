"use client";

/* ═══════════════════════════════════════════════════════════════
   Knowledge (v2) — operator console over the NEW 4-KB topology + the
   durable ingestion queue (KB-INGESTION-REWORK-PLAN §5). Runs alongside the
   legacy "Knowledge & RAG" tab during the parallel cutover.

   Sub-tabs:
     Overview    KB health (status + retrieval heartbeat per env) + a live queue strip
     Documents   fire-and-forget add (→ enqueue), list, delete, promote dev→prod
     Queue       the durable job log — status, retry (whole job), cancel
     Test        retrieval playground across dev / prod / dev+prod

   Everything writes through the durable queue: "Add" uploads to S3 and enqueues
   an ingest job, then returns immediately. The Queue tab (DynamoDB-backed) is the
   source of truth and survives refresh/redeploy. Customer KB is view-only (a Test
   target only). Wired to src/lib/kb2-ops.ts.
   ═══════════════════════════════════════════════════════════════ */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  LayoutDashboard, BookOpen, ListChecks, Brain, FileText, Loader2, Plus, Search,
  Trash2, Upload, Check, X, AlertTriangle, RotateCw, ArrowUpFromLine, ChevronRight,
  Globe, GitBranch, ExternalLink, Database,
} from "lucide-react";
import { EnvBadge } from "@/components/ui/env-badge";
import { useRpc, type LiveCompanyRow } from "@/lib/live-data";
import {
  listDocumentsV2, listDocumentsPageV2, kbHealthV2, addDocumentV2, deleteDocumentV2, listJobsV2, retryJobV2, cancelJobV2,
  retrieveV2, promoteV2, keyFromUriV2, crawlPreview, startCrawl, githubPreview, startGithub, getChatConfig,
  type KbV2Env, type SourceType, type SearchType, type JobStatus, type KbJob,
  type KbHit, type KbV2DocumentDetail, type KbHealthV2, type CrawlMode, type RepoFile, type CrawlProgress,
} from "@/lib/kb2-ops";

const toast = (msg: string) =>
  typeof window !== "undefined" && window.dispatchEvent(new CustomEvent("riko:toast", { detail: msg }));

const UPLOAD_ACCEPT = ".pdf,.txt,.md,.html,.doc,.docx,.csv,.xls,.xlsx,.jpeg,.jpg";
const UPLOAD_TYPES_LABEL = "PDF · TXT · MD · HTML · DOC · DOCX · CSV · XLS · XLSX · JPG";
const MAX_UPLOAD_MB = 50;
const fmtMB = (b: number) => `${(b / 1024 / 1024).toFixed(1)} MB`;

type Sub = "overview" | "docs" | "queue" | "test";
const SUBS: { id: Sub; label: string; icon: typeof BookOpen }[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "docs", label: "Documents", icon: BookOpen },
  { id: "queue", label: "Queue", icon: ListChecks },
  { id: "test", label: "Test", icon: Brain },
];

const SOURCE_TYPES: SourceType[] = ["static", "advisory"];

/** dev/proprietary/static/foo.pdf → { fileName, sourceType }. */
function parseProprietaryKey(key: string | null): { fileName: string; sourceType: SourceType | null } {
  if (!key) return { fileName: "—", sourceType: null };
  const parts = key.split("/");
  const fileName = parts[parts.length - 1] || key;
  const st = parts[1] === "proprietary" ? parts[2] : undefined;
  const sourceType = st === "static" || st === "advisory" ? st : null;
  return { fileName, sourceType };
}

/* ───────────── shared bits ───────────── */

function EnvToggle({ env, onChange }: { env: KbV2Env; onChange: (e: KbV2Env) => void }) {
  return (
    <div className="flex gap-1 p-1 rounded-lg" style={{ background: "var(--bg-secondary)" }}>
      {(["dev", "prod"] as const).map((e) => (
        <button key={e} onClick={() => onChange(e)} className="px-2.5 py-1 rounded-md text-[12px] font-medium capitalize"
          style={{ background: env === e ? "var(--bg-surface)" : "transparent", color: env === e ? "var(--text-1)" : "var(--text-3)" }}>
          {e}
        </button>
      ))}
    </div>
  );
}

function SourceTypeBadge({ st }: { st: SourceType | null }) {
  if (!st) return null;
  const color = st === "static" ? "var(--blue)" : "var(--purple)";
  return (
    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap"
      style={{ background: `color-mix(in srgb, ${color} 12%, transparent)`, color }}>{st}</span>
  );
}

const JOB_TONE: Record<JobStatus, string> = {
  queued: "var(--text-4)", fetching: "var(--blue)", ingesting: "var(--blue)",
  succeeded: "var(--green)", partial: "#B45309", failed: "var(--red)", canceled: "var(--text-4)",
};

function JobStatusBadge({ status }: { status: JobStatus }) {
  const tone = JOB_TONE[status];
  const spin = status === "ingesting" || status === "fetching";
  return (
    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full inline-flex items-center gap-1 whitespace-nowrap"
      style={{ background: `color-mix(in srgb, ${tone} 13%, transparent)`, color: tone }}>
      {spin && <Loader2 size={10} className="animate-spin" />}{status}
    </span>
  );
}

/* ═══════════════════════ Documents ═══════════════════════ */

const DOCS_PAGE_SIZE = 50;

function DocumentsTab() {
  const [env, setEnv] = useState<KbV2Env>("dev");
  const [docs, setDocs] = useState<KbV2DocumentDetail[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [stFilter, setStFilter] = useState<"all" | SourceType>("all");
  const [addOpen, setAddOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [promotingAll, setPromotingAll] = useState(false);

  // Lazy cursor pagination — one page is fetched per view, never the whole set
  // on mount (the table is forward-only; Prev replays a stored token). Search
  // and the source-type filter act on the loaded page only; the bulk "Move all
  // to prod" action enumerates the full set server-side, on demand.
  const [pageIndex, setPageIndex] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  // cursorsRef[i] is the Bedrock token that fetches page i (index 0 = first
  // page = undefined). A ref, not state, so appending it never re-triggers the
  // fetch effect — only env + pageIndex drive a fetch.
  const cursorsRef = useRef<(string | undefined)[]>([undefined]);

  // setState happens in the async .then (not synchronously in the effect), so
  // this is safe to call from the mount/page effect. Loading is flipped in the
  // navigation handlers (events), never the effect.
  const fetchPage = useCallback(() => {
    void listDocumentsPageV2(env, "proprietary", { cursor: cursorsRef.current[pageIndex], limit: DOCS_PAGE_SIZE }).then((r) => {
      if (r.ok && r.data) {
        setDocs(r.data.documents);
        // An empty page never advertises a next page, even if Bedrock hands back
        // a trailing token — otherwise an empty KB shows a dead Next button.
        setNextCursor(r.data.documents.length > 0 ? (r.data.nextCursor ?? null) : null);
        setStatus("ready");
      } else { setStatus("error"); setError(r.error ?? "Failed to load documents"); }
    });
  }, [env, pageIndex]);

  useEffect(() => { fetchPage(); }, [fetchPage]);

  const changeEnv = (e: KbV2Env) => {
    setEnv(e); setStatus("loading"); setError(null); setDocs([]); setSelected(new Set());
    cursorsRef.current = [undefined]; setPageIndex(0); setNextCursor(null);
  };
  const changeFilter = (f: "all" | SourceType) => setStFilter(f);
  const changeQuery = (v: string) => setQ(v);

  const goNext = () => {
    if (nextCursor == null) return;
    cursorsRef.current[pageIndex + 1] = nextCursor;
    setStatus("loading"); setPageIndex((p) => p + 1);
  };
  const goPrev = () => {
    if (pageIndex === 0) return;
    setStatus("loading"); setPageIndex((p) => Math.max(0, p - 1));
  };

  // Search + source-type filter act on the LOADED page only (cursor listing
  // can't filter server-side). Selection (a Set of keys) persists across pages.
  const rows = docs.map((d) => {
    const key = keyFromUriV2(d.identifier?.s3?.uri);
    return { key, status: d.status, updatedAt: d.updatedAt, ...parseProprietaryKey(key) };
  }).filter((r) => stFilter === "all" || r.sourceType === stFilter)
    .filter((r) => !q.trim() || r.fileName.toLowerCase().includes(q.trim().toLowerCase()));

  const pageKeys = rows.map((r) => r.key).filter((k): k is string => !!k);
  const allPageSelected = pageKeys.length > 0 && pageKeys.every((k) => selected.has(k));
  const somePageSelected = pageKeys.some((k) => selected.has(k));

  const toggleSel = (key: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key); else n.add(key);
      return n;
    });

  // Select / clear every doc on THIS page (the only docs loaded). To push the
  // whole dev set, use "Move all to prod" — it enumerates server-side.
  const toggleSelectAll = () =>
    setSelected((s) => {
      const n = new Set(s);
      if (allPageSelected) pageKeys.forEach((k) => n.delete(k));
      else pageKeys.forEach((k) => n.add(k));
      return n;
    });

  const onDelete = async (key: string, fileName: string) => {
    const msg = env === "prod"
      ? `Remove "${fileName}" from PROD? This rolls it out of live retrieval. The dev original is already gone (moved), so re-add it in dev to restore.`
      : `Delete "${fileName}" from dev? This de-indexes it.`;
    if (!confirm(msg)) return;
    const r = await deleteDocumentV2(env, "proprietary", key);
    toast(r.ok ? `${env === "prod" ? "Removed from prod" : "Deleted"}: ${fileName}` : r.error ?? "Delete failed");
    if (r.ok) fetchPage();
  };

  // Promote is per-source-type (different S3 prefixes): group keys, queue one
  // promotion job per source_type, and report the combined outcome.
  const promoteKeys = async (keys: string[]) => {
    const groups = new Map<SourceType, string[]>();
    for (const k of keys) {
      const st = parseProprietaryKey(k).sourceType;
      if (!st) continue;
      const arr = groups.get(st);
      if (arr) arr.push(k);
      else groups.set(st, [k]);
    }
    if (groups.size === 0) { toast("Could not determine source type for the selection."); return false; }
    const results = await Promise.all([...groups].map(([st, ks]) => promoteV2(st, ks, "promote")));
    const ok = results.filter((r) => r.ok).length;
    const failed = results.find((r) => !r.ok);
    toast(ok === results.length
      ? `Queued ${groups.size} move job(s) (${keys.length} docs) → prod · dev clears once each is live`
      : `${ok}/${results.length} moves queued · ${failed?.error ?? "some failed"}`);
    return ok > 0;
  };

  const onPromote = async () => {
    const keys = [...selected];
    if (keys.length === 0) return;
    const groups = new Map<SourceType, string[]>();
    for (const k of keys) {
      const st = parseProprietaryKey(k).sourceType;
      if (st) groups.set(st, [...(groups.get(st) ?? []), k]);
    }
    const summary = [...groups].map(([st, ks]) => `${ks.length} ${st}`).join(" + ");
    if (!confirm(`Move ${keys.length} doc(s) (${summary}) to PROD? They're copied to prod and indexed, then removed from dev once prod is live.`)) return;
    if (await promoteKeys(keys)) setSelected(new Set());
  };

  // Bulk "move EVERY dev doc to prod". Enumerates the full set server-side ON
  // DEMAND (one fetch, only on this click — never on page load), so it covers
  // docs beyond the loaded page.
  const onPromoteAll = async () => {
    if (!confirm("Move EVERY dev proprietary doc to prod? All docs are copied to prod and indexed, then removed from dev once prod is live.")) return;
    setPromotingAll(true);
    try {
      const r = await listDocumentsV2("dev", "proprietary");
      if (!r.ok || !r.data) { toast(r.error ?? "Could not list documents to promote"); return; }
      const keys = r.data.documents
        .map((d) => keyFromUriV2(d.identifier?.s3?.uri))
        .filter((k): k is string => !!k);
      if (keys.length === 0) { toast("No promotable documents found in dev."); return; }
      if (await promoteKeys(keys)) setSelected(new Set());
    } finally {
      setPromotingAll(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <EnvToggle env={env} onChange={changeEnv} />
          <div className="flex gap-1 p-1 rounded-lg" style={{ background: "var(--bg-secondary)" }}>
            {(["all", "static", "advisory"] as const).map((f) => (
              <button key={f} onClick={() => changeFilter(f)} className="px-2.5 py-1 rounded-md text-[12px] font-medium capitalize"
                style={{ background: stFilter === f ? "var(--bg-surface)" : "transparent", color: stFilter === f ? "var(--text-1)" : "var(--text-3)" }}>{f}</button>
            ))}
          </div>
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: "var(--text-4)" }} />
            <input value={q} onChange={(e) => changeQuery(e.target.value)} className="riko-input" style={{ width: 180, paddingLeft: 28 }} placeholder="Search…" />
          </div>
        </div>
        <div className="flex items-center gap-2">
          {env === "dev" && selected.size > 0 && (
            <button onClick={onPromote} className="text-[13px] font-semibold px-3 py-2 rounded-md flex items-center gap-1.5"
              style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-2)" }}>
              <ArrowUpFromLine size={13} /> Move {selected.size} to prod
            </button>
          )}
          {env === "dev" && (() => {
            // No docs in dev → nothing to promote. Page 0 empty means the KB is
            // empty (later pages only exist if page 0 had docs); also covers the
            // initial loading state, where docs is still [].
            const noDevDocs = docs.length === 0 && pageIndex === 0;
            const disabled = promotingAll || noDevDocs;
            return (
              <button onClick={onPromoteAll} disabled={disabled}
                title={noDevDocs ? "No dev docs to move" : "Enumerate every dev doc and move it all to prod (covers docs beyond this page)"}
                className="text-[13px] font-semibold px-3 py-2 rounded-md flex items-center gap-1.5"
                style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-2)", opacity: disabled ? 0.6 : 1, cursor: disabled ? "not-allowed" : "pointer" }}>
                {promotingAll ? <Loader2 size={13} className="animate-spin" /> : <ArrowUpFromLine size={13} />} Move all to prod
              </button>
            );
          })()}
          {env === "dev" && <button onClick={() => setAddOpen((v) => !v)} className="riko-btn-primary"><Plus size={14} /> Add knowledge</button>}
        </div>
      </div>

      {addOpen && env === "dev" && <AddPanel onQueued={() => fetchPage()} />}

      {env === "prod" && (
        <p className="text-[11.5px] flex items-center gap-1.5" style={{ color: "var(--text-4)" }}>
          <EnvBadge env="prod" /> Prod content arrives by moving docs up from dev. Removing a doc here rolls it back out of live retrieval.
        </p>
      )}

      {status === "loading" ? (
        <p className="text-[12.5px] py-6 text-center" style={{ color: "var(--text-4)" }}>
          <Loader2 size={13} className="inline animate-spin mr-1" /> Loading {env} documents…
        </p>
      ) : status === "error" ? (
        <div className="rounded-lg p-3 text-[12.5px]" style={{ background: "color-mix(in srgb, var(--yellow) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--yellow) 30%, transparent)", color: "var(--text-2)" }}>
          {error}
        </div>
      ) : (
        <>
          {rows.length === 0 && (
            <p className="text-[12px] py-6 text-center" style={{ color: "var(--text-4)" }}>
              {docs.length === 0
                ? (pageIndex > 0 ? "No documents on this page." : `No documents in ${env} proprietary yet.`)
                : "No matches on this page (search/filter only see the current page)."}
            </p>
          )}
          {env === "dev" && rows.length > 0 && (
            <div className="flex items-center gap-2.5 px-3.5 py-2 rounded-lg" style={{ border: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
              <input type="checkbox" checked={allPageSelected}
                ref={(el) => { if (el) el.indeterminate = somePageSelected && !allPageSelected; }}
                onChange={toggleSelectAll} title="Select every doc on this page" />
              <span className="text-[12px]" style={{ color: "var(--text-3)" }}>
                {selected.size > 0 ? `${selected.size} selected` : `Select all on this page (${rows.length})`}
              </span>
            </div>
          )}
          {rows.length > 0 && (
          <div className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
          {rows.map((r) => (
            <div key={r.key} className="flex items-center justify-between gap-3 px-3.5 py-2.5"
              style={{ borderBottom: "1px solid var(--border)", background: "var(--bg-surface)" }}>
              <div className="flex items-center gap-2.5 min-w-0">
                {env === "dev" && r.key && (
                  <input type="checkbox" checked={selected.has(r.key)} onChange={() => toggleSel(r.key!)} />
                )}
                <FileText size={15} style={{ color: "var(--text-4)" }} className="flex-shrink-0" />
                <span className="text-[13px] truncate" style={{ color: "var(--text-1)" }}>{r.fileName}</span>
                <SourceTypeBadge st={r.sourceType} />
                {r.status && r.status !== "INDEXED" && (
                  <span className="text-[10px]" style={{ color: "var(--text-4)" }}>{r.status}</span>
                )}
              </div>
              <div className="flex items-center gap-3 flex-shrink-0">
                <span className="text-[11px] tabular-nums" style={{ color: "var(--text-4)" }}>{(r.updatedAt ?? "").slice(0, 10)}</span>
                {r.key ? (
                  <button onClick={() => onDelete(r.key!, r.fileName)}
                    title={env === "prod" ? "Remove from prod (roll back out of live)" : "Delete from dev"}
                    className="p-1 rounded" style={{ color: env === "prod" ? "#B45309" : "var(--text-4)" }}><Trash2 size={13} /></button>
                ) : (
                  <span style={{ width: 21 }} />
                )}
              </div>
            </div>
          ))}
          </div>
          )}
          {(pageIndex > 0 || nextCursor != null) && (
            <div className="flex items-center justify-center gap-3 pt-1">
              <button onClick={goPrev} disabled={pageIndex === 0}
                className="text-[12px] px-2.5 py-1 rounded-md" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-2)", opacity: pageIndex === 0 ? 0.5 : 1 }}>Prev</button>
              <span className="text-[12px] tabular-nums" style={{ color: "var(--text-4)" }}>Page {pageIndex + 1}</span>
              <button onClick={goNext} disabled={nextCursor == null}
                className="text-[12px] px-2.5 py-1 rounded-md" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-2)", opacity: nextCursor == null ? 0.5 : 1 }}>Next</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

type UpStatus = "queued" | "uploading" | "done" | "error";
interface UpItem { id: number; name: string; status: UpStatus; message?: string }

type AddSource = "file" | "web" | "github";

function AddPanel({ onQueued }: { onQueued: () => void }) {
  const [source, setSource] = useState<AddSource>("file");
  const [sourceType, setSourceType] = useState<SourceType>("static");
  return (
    <div className="rounded-lg p-3 space-y-2.5" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex gap-1 p-1 rounded-lg" style={{ background: "var(--bg-secondary)" }}>
          {([["file", "File", Upload], ["web", "Web link", Globe], ["github", "GitHub", GitBranch]] as const).map(([id, label, Icon]) => (
            <button key={id} onClick={() => setSource(id)} className="px-2.5 py-1 rounded-md text-[12px] font-medium flex items-center gap-1.5"
              style={{ background: source === id ? "var(--bg-surface)" : "transparent", color: source === id ? "var(--text-1)" : "var(--text-3)" }}>
              <Icon size={13} /> {label}
            </button>
          ))}
        </div>
        <span className="text-[11.5px] ml-1" style={{ color: "var(--text-4)" }}>source type</span>
        <div className="flex gap-1 p-1 rounded-lg" style={{ background: "var(--bg-secondary)" }}>
          {SOURCE_TYPES.map((st) => (
            <button key={st} onClick={() => setSourceType(st)} className="px-2.5 py-1 rounded-md text-[12px] font-medium capitalize"
              style={{ background: sourceType === st ? "var(--bg-surface)" : "transparent", color: sourceType === st ? "var(--text-1)" : "var(--text-3)" }}>{st}</button>
          ))}
        </div>
      </div>

      {source === "file" ? <FileAdd sourceType={sourceType} onQueued={onQueued} />
        : source === "web" ? <WebAdd sourceType={sourceType} onQueued={onQueued} />
        : <GithubAdd sourceType={sourceType} onQueued={onQueued} />}

      <p className="text-[11px] flex items-center gap-1.5" style={{ color: "var(--text-4)" }}>
        <EnvBadge env="dev" /> Lands in dev as a queued job — track it in the Queue tab, test it, then push to prod.
      </p>
    </div>
  );
}

function FileAdd({ sourceType, onQueued }: { sourceType: SourceType; onQueued: () => void }) {
  const [items, setItems] = useState<UpItem[]>([]);
  const seq = useRef(0);
  const patch = (id: number, p: Partial<UpItem>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));

  const onFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!files.length) return;
    for (const file of files) {
      const id = ++seq.current;
      if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
        setItems((xs) => [...xs, { id, name: file.name, status: "error", message: `Too big — max ${MAX_UPLOAD_MB} MB (${fmtMB(file.size)}).` }]);
        continue;
      }
      setItems((xs) => [...xs, { id, name: file.name, status: "uploading" }]);
      // Fire-and-forget: upload + enqueue. The durable queue serializes ingestion.
      const r = await addDocumentV2("dev", "proprietary", file, { sourceType, doc_type: "document" });
      if (r.ok) { patch(id, { status: "done", message: "Queued · indexing in background" }); onQueued(); }
      else patch(id, { status: "error", message: r.error || "Upload failed" });
    }
  };

  return (
    <>
      <div className="flex items-center justify-between flex-wrap gap-2">
        <span className="text-[11px]" style={{ color: "var(--text-4)" }}>Types: {UPLOAD_TYPES_LABEL} · max {MAX_UPLOAD_MB} MB · each file is its own queued job.</span>
        <label className="riko-btn-primary" style={{ cursor: "pointer" }}>
          <Upload size={13} /> Choose file(s)
          <input type="file" multiple onChange={onFiles} style={{ display: "none" }} accept={UPLOAD_ACCEPT} />
        </label>
      </div>
      {items.length > 0 && (
        <ul className="space-y-1">
          {items.map((it) => {
            const tone = it.status === "done" ? "var(--green)" : it.status === "error" ? "var(--red)" : "var(--text-3)";
            const icon = it.status === "uploading" ? <Loader2 size={13} className="animate-spin" style={{ color: "var(--blue)" }} />
              : it.status === "done" ? <Check size={13} style={{ color: "var(--green)" }} />
              : it.status === "error" ? <AlertTriangle size={13} style={{ color: "var(--red)" }} />
              : <Loader2 size={13} style={{ color: "var(--text-4)" }} />;
            return (
              <li key={it.id} className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[12px]"
                style={{ border: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
                <span className="flex-shrink-0">{icon}</span>
                <span className="truncate" style={{ color: "var(--text-1)", maxWidth: 240 }}>{it.name}</span>
                <span className="truncate ml-auto text-right" style={{ color: tone }}>{it.status === "uploading" ? "Uploading…" : it.message}</span>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function crawlProgressLabel(p: CrawlProgress): string {
  switch (p.phase) {
    case "discovering": return "Discovering URLs…";
    case "scraping": return p.total
      ? `Scraping pages — ${p.done ?? 0}/${p.total}${p.failed ? ` · ${p.failed} failed` : ""}`
      : "Scraping…";
    case "crawling": return p.total ? `Crawling domain — ${p.done ?? 0}/${p.total} pages` : `Crawling domain — ${p.done ?? 0} pages found…`;
    case "writing": return `Saving ${p.total ?? 0} page(s)…`;
    case "ingesting": return `Queueing ${p.total ?? 0} page(s) for indexing…`;
    default: return "Working…";
  }
}

function WebAdd({ sourceType, onQueued }: { sourceType: SourceType; onQueued: () => void }) {
  const [url, setUrl] = useState("");
  const [mode, setMode] = useState<CrawlMode>("single");
  const [maxDepth, setMaxDepth] = useState(3);
  const [force, setForce] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<{ count: number; links: string[]; capped: boolean; ceiling: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<CrawlProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const validUrl = (() => { try { new URL(url.trim()); return true; } catch { return false; } })();

  const doPreview = async () => {
    if (!validUrl || previewing) return;
    setPreviewing(true); setError(null); setPreview(null);
    const r = await crawlPreview("dev", sourceType, url.trim(), mode);
    setPreviewing(false);
    if (r.ok && r.data) setPreview(r.data); else setError(r.error ?? "Preview failed");
  };

  const doCrawl = async () => {
    if (!validUrl || busy) return;
    setBusy(true); setError(null); setProgress(null);
    const r = await startCrawl("dev", sourceType, url.trim(), mode, { maxDepth, force }, setProgress);
    setBusy(false); setProgress(null);
    if (r.ok && r.data) {
      const d = r.data;
      toast(d.jobId
        ? `Queued ${d.ingested} page(s)${d.skipped ? `, skipped ${d.skipped}` : ""}${d.failed ? `, ${d.failed} failed` : ""} · indexing`
        : `Nothing new — ${d.skipped} page(s) already ingested`);
      // Surface partial failures (e.g. credits ran out mid-crawl) instead of
      // letting a "success" toast hide that most of the sitemap wasn't fetched.
      setError(d.failed ? (d.failureReason ?? `${d.failed} page(s) failed to fetch. Re-run the same URL to retry them.`) : null);
      setPreview(null); onQueued();
    } else setError(r.error ?? "Crawl failed");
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
            <input type="number" min={1} max={5} value={maxDepth} onChange={(e) => setMaxDepth(Number(e.target.value))} className="riko-input" style={{ width: 56 }} />
          </label>
        )}
        <label className="text-[11.5px] flex items-center gap-1.5" style={{ color: "var(--text-4)", cursor: "pointer" }} title="Re-fetch pages already crawled">
          <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} /> Re-crawl existing
        </label>
      </div>
      <div className="flex gap-2">
        <div className="relative" style={{ flex: 1 }}>
          <Globe size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: "var(--text-4)" }} />
          <input value={url} onChange={(e) => { setUrl(e.target.value); setPreview(null); }} className="riko-input" style={{ width: "100%", paddingLeft: 28 }}
            placeholder={mode === "single" ? "https://example.com/page" : mode === "sitemap" ? "https://example.com (or /sitemap.xml)" : "https://example.com"} />
        </div>
        {mode !== "single" && (
          <button onClick={doPreview} disabled={!validUrl || previewing || busy} className="text-[13px] font-semibold px-3 py-2 rounded-md flex items-center gap-1.5"
            style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-2)", opacity: (!validUrl || previewing || busy) ? 0.6 : 1 }}>
            {previewing ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />} Preview
          </button>
        )}
        <button onClick={doCrawl} disabled={!validUrl || busy} className="riko-btn-primary" style={{ flexShrink: 0 }}>
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Globe size={13} />} {busy ? "Fetching…" : "Crawl & queue"}
        </button>
      </div>
      {busy && (
        <div className="rounded-md p-2.5 text-[12px]" style={{ border: "1px solid var(--border)", background: "var(--bg-secondary)", color: "var(--text-2)" }}>
          <div className="flex items-center gap-2">
            <Loader2 size={13} className="animate-spin flex-shrink-0" style={{ color: "var(--blue)" }} />
            <span className="truncate">{progress ? crawlProgressLabel(progress) : "Starting…"}</span>
            {progress?.url && <span className="truncate ml-auto text-[10.5px]" style={{ color: "var(--text-4)", maxWidth: 220 }}>{progress.url}</span>}
          </div>
          {progress?.total ? (
            <div className="mt-1.5 h-1.5 rounded-full overflow-hidden" style={{ background: "var(--bg-surface)" }}>
              <div style={{ width: `${Math.min(100, Math.round(((progress.done ?? 0) / progress.total) * 100))}%`, height: "100%", background: "var(--blue)", transition: "width .2s" }} />
            </div>
          ) : null}
        </div>
      )}
      {preview && (
        <div className="rounded-md p-2.5 text-[11.5px]" style={{ border: "1px solid var(--border)", background: "var(--bg-secondary)", color: "var(--text-3)" }}>
          <span style={{ color: "var(--text-2)", fontWeight: 600 }}>{preview.count}</span> URL(s) discovered.
          {preview.capped && <span style={{ color: "#B45309" }}> Hit the {preview.ceiling}-page cap.</span>}
          {preview.links.length > 0 && (
            <ul className="mt-1.5 space-y-0.5 max-h-28 overflow-y-auto">
              {preview.links.slice(0, 12).map((l) => <li key={l} className="truncate">{l}</li>)}
              {preview.links.length > 12 && <li style={{ color: "var(--text-4)" }}>…and {preview.links.length - 12} more</li>}
            </ul>
          )}
        </div>
      )}
      {error && <div className="rounded-md p-2.5 text-[12px]" style={{ background: "color-mix(in srgb, var(--yellow) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--yellow) 30%, transparent)", color: "var(--text-2)" }}>{error}</div>}
      <p className="text-[11px]" style={{ color: "var(--text-4)" }}>Fetched via Firecrawl (server-side). Larger sitemaps/crawls take longer — you&apos;ll see live progress here, then the queue indexes.</p>
    </div>
  );
}

function GithubAdd({ sourceType, onQueued }: { sourceType: SourceType; onQueued: () => void }) {
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("");
  const [subpath, setSubpath] = useState("");
  const [force, setForce] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<{ repo: string; branch: string; files: RepoFile[]; capped: boolean; ceiling: number; truncated: boolean } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const validRepo = repo.trim().length > 0;

  const doPreview = async () => {
    if (!validRepo || previewing) return;
    setPreviewing(true); setError(null); setPreview(null);
    const r = await githubPreview("dev", sourceType, repo.trim(), { branch: branch.trim(), subpath: subpath.trim() });
    setPreviewing(false);
    if (r.ok && r.data) { setPreview(r.data); setSelected(new Set(r.data.files.map((f) => f.path))); }
    else setError(r.error ?? "Preview failed");
  };

  const doIngest = async () => {
    if (!preview || busy || selected.size === 0) return;
    setBusy(true); setError(null);
    const r = await startGithub("dev", sourceType, repo.trim(), { branch: branch.trim(), subpath: subpath.trim(), paths: [...selected], force });
    setBusy(false);
    if (r.ok && r.data) {
      const d = r.data;
      toast(d.jobId
        ? `Queued ${d.ingested} file(s)${d.skipped ? `, skipped ${d.skipped}` : ""}${d.failed ? `, ${d.failed} failed` : ""} · indexing`
        : `Nothing new — ${d.skipped} file(s) already ingested`);
      setError(d.failed ? (d.failureReason ?? `${d.failed} file(s) could not be fetched.`) : null);
      onQueued();
    } else setError(r.error ?? "Ingest failed");
  };

  const visible = preview ? preview.files.filter((f) => f.path.toLowerCase().includes(filter.toLowerCase())) : [];
  const toggle = (path: string) => setSelected((s) => { const n = new Set(s); if (n.has(path)) n.delete(path); else n.add(path); return n; });

  return (
    <div className="space-y-2.5">
      <div className="flex gap-2 flex-wrap">
        <div className="relative" style={{ flex: "1 1 240px" }}>
          <GitBranch size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: "var(--text-4)" }} />
          <input value={repo} onChange={(e) => { setRepo(e.target.value); setPreview(null); }} className="riko-input" style={{ width: "100%", paddingLeft: 28 }} placeholder="owner/repo  (or a github.com URL)" />
        </div>
        <input value={branch} onChange={(e) => { setBranch(e.target.value); setPreview(null); }} className="riko-input" style={{ width: 120 }} placeholder="branch" />
        <input value={subpath} onChange={(e) => { setSubpath(e.target.value); setPreview(null); }} className="riko-input" style={{ width: 140 }} placeholder="subpath (docs/)" />
        <button onClick={doPreview} disabled={!validRepo || previewing || busy} className="text-[13px] font-semibold px-3 py-2 rounded-md flex items-center gap-1.5"
          style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-2)", opacity: (!validRepo || previewing || busy) ? 0.6 : 1 }}>
          {previewing ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />} Preview
        </button>
      </div>
      {preview && (
        <div className="rounded-md p-2.5 space-y-2" style={{ border: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
          <div className="flex items-center justify-between gap-2 flex-wrap text-[11.5px]" style={{ color: "var(--text-3)" }}>
            <span><span style={{ color: "var(--text-2)", fontWeight: 600 }}>{preview.files.length}</span> doc file(s) in {preview.repo}@{preview.branch} · <span style={{ color: "var(--text-2)", fontWeight: 600 }}>{selected.size}</span> selected</span>
            <span className="flex items-center gap-2">
              <button onClick={() => setSelected(new Set(preview.files.map((f) => f.path)))} className="underline" style={{ color: "var(--text-3)" }}>All</button>
              <button onClick={() => setSelected(new Set())} className="underline" style={{ color: "var(--text-3)" }}>None</button>
            </span>
          </div>
          {preview.truncated && <p className="text-[11px]" style={{ color: "#B45309" }}>Repo tree too large to return in full — narrow with a subpath.</p>}
          {preview.files.length === 0 ? (
            <p className="text-[11.5px]" style={{ color: "var(--text-4)" }}>No doc files (.md/.mdx/.txt/.rst/.adoc) found.</p>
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
            <label className="text-[11.5px] flex items-center gap-1.5" style={{ color: "var(--text-4)", cursor: "pointer" }} title="Re-fetch files already ingested">
              <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} /> Re-ingest existing
            </label>
            <button onClick={doIngest} disabled={busy || selected.size === 0} className="riko-btn-primary" style={{ opacity: (busy || selected.size === 0) ? 0.6 : 1 }}>
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} {busy ? "Fetching…" : `Queue ${selected.size} file(s)`}
            </button>
          </div>
        </div>
      )}
      {error && <div className="rounded-md p-2.5 text-[12px]" style={{ background: "color-mix(in srgb, var(--yellow) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--yellow) 30%, transparent)", color: "var(--text-2)" }}>{error}</div>}
      <p className="text-[11px] flex items-center gap-1.5" style={{ color: "var(--text-4)" }}>Public repos only · docs (.md/.mdx/.txt/.rst/.adoc) <a href="https://github.com" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5" style={{ color: "var(--text-3)" }}>github.com <ExternalLink size={10} /></a></p>
    </div>
  );
}

/* ═══════════════════════ Queue ═══════════════════════ */

function useJobs(env: KbV2Env, pollMs = 4000) {
  const [jobs, setJobs] = useState<KbJob[]>([]);
  const [loaded, setLoaded] = useState(false);
  const alive = useRef(true);
  // setState in the .then (not synchronously in the effect) — poll-safe.
  const tick = useCallback(() => {
    void listJobsV2(env, "proprietary", 50).then((r) => {
      if (!alive.current) return;
      if (r.ok && r.data) setJobs(r.data.jobs);
      setLoaded(true);
    });
  }, [env]);
  useEffect(() => {
    alive.current = true;
    tick();
    const t = setInterval(tick, pollMs);
    return () => { alive.current = false; clearInterval(t); };
  }, [tick, pollMs]);
  return { jobs, loaded, reload: tick };
}

// Job errors arrive in two shapes: the worker writes plain sentences ("all
// documents failed to index"), but a step that throws lands here as the raw
// Step Functions Lambda failure Cause — a JSON blob
// {errorType,errorMessage,trace[]}. Turn those blobs into one human sentence
// (mapping the few we actually hit) and pass plain strings through untouched.
function humanizeJobError(raw: string | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return raw;
  let parsed: { errorType?: string; errorMessage?: string };
  try { parsed = JSON.parse(trimmed); } catch { return raw; }
  const type = parsed.errorType ?? "";
  const msg = parsed.errorMessage ?? "";
  if (/NoSuchKey/i.test(type) || /specified key does not exist/i.test(msg))
    return "A source file was missing in storage — it may have been moved or removed before the job ran.";
  if (/Timedout|Timeout/i.test(type) || /timed out/i.test(msg))
    return "The job timed out before finishing — retry; very large batches can exceed the time limit.";
  if (/AccessDenied|Unauthorized/i.test(type) || /not authorized|access denied/i.test(msg))
    return "Permission denied while accessing storage or the knowledge base.";
  if (/Throttl|TooManyRequests/i.test(type) || /throttl|rate exceeded/i.test(msg))
    return "The service was busy (rate-limited) — retry in a moment.";
  // Unknown JSON error: show its message, never the stack trace.
  return msg || type || "The job failed for an unknown reason.";
}

function QueueTab() {
  const [env, setEnv] = useState<KbV2Env>("dev");
  const { jobs, loaded, reload } = useJobs(env);

  const onRetry = async (jobId: string) => {
    const r = await retryJobV2(jobId);
    toast(r.ok ? "Re-queued" : r.error ?? "Retry failed");
    if (r.ok) void reload();
  };
  const onCancel = async (jobId: string) => {
    const r = await cancelJobV2(jobId);
    toast(r.ok ? "Cancelled" : r.error ?? "Cancel failed");
    if (r.ok) void reload();
  };

  const isTerminal = (s: JobStatus) => ["succeeded", "failed", "partial", "canceled"].includes(s);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <EnvToggle env={env} onChange={setEnv} />
        <span className="text-[11px]" style={{ color: "var(--text-4)" }}>auto-refreshing · proprietary KB</span>
      </div>
      {!loaded ? (
        <p className="text-[12.5px] py-6 text-center" style={{ color: "var(--text-4)" }}>
          <Loader2 size={13} className="inline animate-spin mr-1" /> Loading queue…
        </p>
      ) : jobs.length === 0 ? (
        <p className="text-[12px] py-6 text-center" style={{ color: "var(--text-4)" }}>No jobs yet in {env}.</p>
      ) : (
        <div className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
          {jobs.map((j) => {
            const fileName = (j.payload?.fileName as string) || (j.kind === "promote" ? "promotion" : j.kind);
            const stats = j.stats ?? {};
            // Prefer the per-JOB counts (docsIndexed/docsFailed) the worker derives
            // from this job's own documents. The numberOf* fields are per-SYNC and
            // mislead when uploads share one data source (a doc indexed by a
            // concurrent sync shows 0 here). Fall back to sync stats for old jobs.
            const indexed = stats.docsIndexed ?? stats.numberOfNewDocumentsIndexed ?? 0;
            const failedDocs = stats.docsFailed ?? ((stats.numberOfDocumentsFailed ?? 0) + (stats.numberOfMetadataDocumentsFailed ?? 0));
            return (
              <div key={j.jobId} className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                style={{ borderBottom: "1px solid var(--border)", background: "var(--bg-surface)" }}>
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded uppercase" style={{ background: "var(--bg-secondary)", color: "var(--text-4)" }}>{j.kind}</span>
                  <span className="text-[13px] truncate" style={{ color: "var(--text-1)" }}>{fileName}</span>
                  {j.sourceType && <SourceTypeBadge st={j.sourceType} />}
                  <JobStatusBadge status={j.status} />
                </div>
                <div className="flex items-center gap-3 flex-shrink-0 min-w-0">
                  {isTerminal(j.status) && (() => {
                    const showsCount = j.status === "succeeded" || j.status === "partial";
                    const errMsg = humanizeJobError(j.error);
                    const text = showsCount
                      ? `${indexed} indexed${failedDocs ? `, ${failedDocs} failed` : ""}`
                      : errMsg;
                    if (!text) return null;
                    const isError = !showsCount && !!errMsg;
                    return (
                      <span
                        className={`text-[11px] truncate ${showsCount ? "tabular-nums" : ""}`}
                        title={isError ? errMsg : undefined}
                        style={{ maxWidth: 280, color: isError || failedDocs > 0 ? "#B45309" : "var(--text-4)" }}>
                        {text}
                      </span>
                    );
                  })()}
                  <span className="text-[11px] tabular-nums" style={{ color: "var(--text-4)" }}>{(j.createdAt ?? "").slice(5, 16).replace("T", " ")}</span>
                  {j.status === "queued" && (
                    <button onClick={() => onCancel(j.jobId)} title="Cancel" className="p-1 rounded" style={{ color: "var(--text-4)" }}><X size={13} /></button>
                  )}
                  {isTerminal(j.status) && j.status !== "canceled" && (
                    <button onClick={() => onRetry(j.jobId)} title="Re-run whole job" className="p-1 rounded" style={{ color: "var(--text-4)" }}><RotateCw size={13} /></button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════ Test ═══════════════════════ */

type TaggedHit = KbHit & { _origin?: "dev" | "prod" };

function HitCard({ hit }: { hit: TaggedHit }) {
  const pct = Math.round((hit.score ?? 0) * 100);
  const uri = hit.location?.s3Location?.uri ?? "";
  const name = uri ? uri.split("/").pop() : "hit";
  return (
    <div className="rounded-md p-2.5" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-[12px] font-semibold truncate flex items-center gap-1.5 min-w-0" style={{ color: "var(--text-1)" }}>
          {hit._origin === "dev" && (
            <span className="text-[9px] font-bold uppercase px-1 py-0.5 rounded flex-shrink-0" title="Added by the staged dev docs"
              style={{ background: "color-mix(in srgb, var(--blue) 18%, transparent)", color: "var(--blue)" }}>new</span>
          )}
          <span className="truncate">{name}</span>
        </span>
        <span className="text-[10.5px] font-bold tabular-nums" style={{ color: pct >= 60 ? "var(--green)" : pct >= 40 ? "var(--yellow)" : "var(--text-4)" }}>{pct}%</span>
      </div>
      <p className="text-[11.5px] leading-snug line-clamp-3" style={{ color: "var(--text-3)" }}>{hit.content?.text}</p>
    </div>
  );
}

function HitColumn({ title, env, note, hits, busy, error }: { title: string; env?: KbV2Env; note?: string; hits: TaggedHit[] | null; busy: boolean; error: string | null }) {
  return (
    <div className="rounded-lg p-3" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-3)" }}>{title}</span>
        {env ? <EnvBadge env={env} /> : note ? <span className="text-[10px]" style={{ color: "var(--text-4)" }}>{note}</span> : null}
      </div>
      {busy ? <p className="text-[12px]" style={{ color: "var(--text-4)" }}><Loader2 size={12} className="inline animate-spin mr-1" /> running…</p>
        : error ? <p className="text-[12px]" style={{ color: "var(--red)" }}>{error}</p>
        : !hits ? <p className="text-[12px]" style={{ color: "var(--text-4)" }}>—</p>
        : hits.length === 0 ? <p className="text-[11.5px]" style={{ color: "var(--text-4)" }}>No hits ≥ threshold.</p>
        : <div className="space-y-1.5">{hits.map((h, i) => <HitCard key={i} hit={h} />)}</div>}
    </div>
  );
}

/** Candidate B = "prod after promoting the staged dev docs". We can't query a
 *  not-yet-promoted union, so retrieve both KBs and merge by score (same model +
 *  vector metric → scores are comparable). Under MOVE, dev ∩ prod = ∅, so every
 *  dev hit is a genuine addition (tagged "new"). A close proxy for post-promotion
 *  prod, not a bit-identical single index. */
function mergeHits(devHits: KbHit[], prodHits: KbHit[], k: number): TaggedHit[] {
  const all: TaggedHit[] = [
    ...prodHits.map((h) => ({ ...h, _origin: "prod" as const })),
    ...devHits.map((h) => ({ ...h, _origin: "dev" as const })),
  ];
  const byKey = new Map<string, TaggedHit>();
  for (const h of all) {
    const key = `${h.location?.s3Location?.uri ?? ""}|${(h.content?.text ?? "").slice(0, 80)}`;
    const prev = byKey.get(key);
    if (!prev || (h.score ?? 0) > (prev.score ?? 0)) byKey.set(key, h);
  }
  return [...byKey.values()].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, k);
}

const SAMPLES = ["When is GSTR-2B generated?", "TDS rate on professional fees", "GST late filing penalty"];
const TEST_K = 8;

function TestTab() {
  const companies = useRpc<LiveCompanyRow>("get_user_companies", {}).data ?? [];
  const [target, setTarget] = useState<"dev" | "prod" | "compare">("compare");
  // scope = proprietary (static/advisory/all) OR a company (customer KB).
  const [scope, setScope] = useState("prop:all");
  const [searchType, setSearchType] = useState<SearchType>("HYBRID");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [dev, setDev] = useState<{ hits: TaggedHit[] | null; error: string | null }>({ hits: null, error: null });
  const [prod, setProd] = useState<{ hits: TaggedHit[] | null; error: string | null }>({ hits: null, error: null });
  const [cand, setCand] = useState<{ hits: TaggedHit[] | null; error: string | null }>({ hits: null, error: null });

  const isCompany = scope.startsWith("company:");
  const companyId = isCompany ? scope.slice("company:".length) : undefined;
  const sourceType: SourceType | undefined =
    scope === "prop:static" ? "static" : scope === "prop:advisory" ? "advisory" : undefined;
  const kind = isCompany ? "customer" : "proprietary";

  const runOne = async (env: KbV2Env, query: string) => {
    const r = await retrieveV2({ env, kind, query, sourceType, companyId, searchType, numberOfResults: TEST_K });
    return r.ok && r.data ? { hits: r.data.hits as TaggedHit[], error: null } : { hits: null, error: r.error ?? "Retrieve failed" };
  };

  const run = async (question: string) => {
    const query = question.trim();
    if (!query || busy) return;
    setBusy(true);
    setDev({ hits: null, error: null }); setProd({ hits: null, error: null }); setCand({ hits: null, error: null });
    if (target === "dev") {
      setDev(await runOne("dev", query));
    } else if (target === "prod") {
      setProd(await runOne("prod", query));
    } else {
      // Compare A/B: baseline = current prod; candidate = prod + staged dev merged.
      const [d, p] = await Promise.all([runOne("dev", query), runOne("prod", query)]);
      setProd(p);
      if (d.error || p.error) setCand({ hits: null, error: d.error ?? p.error });
      else setCand({ hits: mergeHits(d.hits ?? [], p.hits ?? [], TEST_K), error: null });
    }
    setBusy(false);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex gap-1 p-1 rounded-lg" style={{ background: "var(--bg-secondary)" }}>
          {([["compare", "Compare A/B"], ["prod", "Prod (live)"], ["dev", "Dev (staged)"]] as const).map(([t, label]) => (
            <button key={t} onClick={() => setTarget(t)} className="px-3 py-1 rounded-md text-[12px] font-medium"
              style={{ background: target === t ? "var(--bg-surface)" : "transparent", color: target === t ? "var(--text-1)" : "var(--text-3)" }}>{label}</button>
          ))}
        </div>
        <label className="text-[11.5px] flex items-center gap-1.5" style={{ color: "var(--text-4)" }}>scope
          <select value={scope} onChange={(e) => setScope(e.target.value)} className="riko-input" style={{ width: "auto" }}>
            <option value="prop:all">Proprietary — all</option>
            <option value="prop:static">Proprietary — static</option>
            <option value="prop:advisory">Proprietary — advisory</option>
            {companies.length > 0 && (
              <optgroup label="Company (customer KB)">
                {companies.map((c) => <option key={c.id} value={`company:${c.id}`}>{c.name}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        <label className="text-[11.5px] flex items-center gap-1.5" style={{ color: "var(--text-4)" }}>search
          <select value={searchType} onChange={(e) => setSearchType(e.target.value as SearchType)} className="riko-input" style={{ width: "auto" }}>
            <option value="HYBRID">Hybrid</option><option value="SEMANTIC">Semantic</option>
          </select>
        </label>
      </div>

      <div className="flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && run(q)} className="riko-input" style={{ flex: 1 }}
          placeholder={target === "compare" ? "Compare current prod vs prod + staged dev…" : `Retrieve against ${target === "dev" ? "dev (staged)" : "prod (live)"}…`} />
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

      {target === "compare" && (
        <p className="text-[11px]" style={{ color: "var(--text-4)" }}>
          Baseline = current prod (A). Candidate = prod + the staged dev docs, merged by score (B) — <span style={{ color: "var(--blue)" }}>new</span> tags mark what promoting would add. A close proxy for post-promotion prod, not bit-identical.
        </p>
      )}

      <div className={`grid gap-3 ${target === "compare" ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"}`}>
        {target === "dev" && <HitColumn title="Dev (staged)" env="dev" hits={dev.hits} busy={busy} error={dev.error} />}
        {target === "prod" && <HitColumn title="Prod (live)" env="prod" hits={prod.hits} busy={busy} error={prod.error} />}
        {target === "compare" && <>
          <HitColumn title="Prod (live) · baseline" env="prod" hits={prod.hits} busy={busy} error={prod.error} />
          <HitColumn title="Prod + Dev · candidate" note="post-promotion preview" hits={cand.hits} busy={busy} error={cand.error} />
        </>}
      </div>
    </div>
  );
}

/* ═══════════════════════ Overview ═══════════════════════ */

function OverviewTab({ go }: { go: (s: Sub) => void }) {
  const [health, setHealth] = useState<{ dev: KbHealthV2 | null; prod: KbHealthV2 | null }>({ dev: null, prod: null });
  const [healthLoaded, setHealthLoaded] = useState(false);
  const [chatMode, setChatMode] = useState<"dev" | "prod" | "both" | null>(null);
  const { jobs, loaded } = useJobs("dev");

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    // setState in the .then, not synchronously in the effect. Health = KB status
    // (GetKnowledgeBase) + a live retrieval heartbeat — two cheap calls per env,
    // no document drain, so it can't throttle the list API like the old counts.
    void Promise.all([kbHealthV2("dev"), kbHealthV2("prod")]).then(([d, p]) => {
      if (!alive.current) return;
      setHealth({ dev: d.ok ? d.data : null, prod: p.ok ? p.data : null });
      setHealthLoaded(true);
    });
    void getChatConfig().then((r) => {
      if (alive.current && r.ok && r.data) setChatMode(r.data.chatReadMode);
    });
    return () => { alive.current = false; };
  }, []);

  const active = jobs.filter((j) => !["succeeded", "failed", "partial", "canceled"].includes(j.status));
  const recent = jobs.slice(0, 5);

  const chatReadLabel =
    chatMode === "both" ? "dev + prod (staged + live)"
    : chatMode === "dev" ? "dev only (staged)"
    : chatMode === "prod" ? "prod only (live)"
    : null;

  return (
    <div className="space-y-4">
      {/* This deployment's chat retrieval scope — operator visibility only; never
          shown in the user-facing chat. Confirms the box's KB_CHAT_ENV is correct. */}
      <div className="rounded-lg px-3 py-2 flex items-center gap-2 text-[12px]" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-3)" }}>
        <Database size={13} style={{ color: "var(--text-4)", flexShrink: 0 }} />
        <span>This deployment&apos;s chat reads:&nbsp;
          <span className="font-semibold" style={{ color: "var(--text-1)" }}>{chatReadLabel ?? "…"}</span>
        </span>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <HealthCard dev={health.dev} prod={health.prod} loaded={healthLoaded} />
        <HeartbeatCard dev={health.dev} prod={health.prod} loaded={healthLoaded} />
        <Stat label="Active jobs · dev" value={loaded ? active.length : null} suffix="in flight" tone={active.length > 0 ? "var(--blue)" : undefined} />
      </div>

      <div className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
        <button onClick={() => go("queue")} className="w-full flex items-center justify-between px-3 py-2 text-left" style={{ background: "var(--bg-secondary)" }}>
          <span className="text-[12px] font-semibold" style={{ color: "var(--text-2)" }}>Recent queue activity (dev)</span>
          <span className="text-[11px] flex items-center gap-1" style={{ color: "var(--text-4)" }}>Open Queue <ChevronRight size={12} /></span>
        </button>
        {!loaded ? (
          <p className="text-[12px] py-4 text-center" style={{ color: "var(--text-4)" }}><Loader2 size={12} className="inline animate-spin mr-1" /> loading…</p>
        ) : recent.length === 0 ? (
          <p className="text-[12px] py-4 text-center" style={{ color: "var(--text-4)" }}>No jobs yet — add knowledge in the Documents tab.</p>
        ) : recent.map((j) => (
          <div key={j.jobId} className="flex items-center justify-between gap-3 px-3.5 py-2" style={{ borderTop: "1px solid var(--border)", background: "var(--bg-surface)" }}>
            <span className="text-[12.5px] truncate" style={{ color: "var(--text-1)" }}>{(j.payload?.fileName as string) || j.kind}</span>
            <JobStatusBadge status={j.status} />
          </div>
        ))}
      </div>
    </div>
  );
}

function Stat({ label, value, suffix, tone }: { label: string; value: number | null; suffix: string; tone?: string }) {
  return (
    <div className="rounded-lg p-3" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
      <p className="text-[11px]" style={{ color: "var(--text-4)" }}>{label}</p>
      <p className="text-[22px] font-bold tabular-nums mt-0.5" style={{ color: tone ?? "var(--text-1)" }}>{value ?? "—"}</p>
      <p className="text-[10.5px]" style={{ color: "var(--text-4)" }}>{suffix}</p>
    </div>
  );
}

function HealthDot({ color }: { color: string }) {
  return <span style={{ width: 6, height: 6, borderRadius: "50%", background: color, flexShrink: 0 }} />;
}

/** KB control-plane status per env — green ● ACTIVE means the KB is healthy. */
function HealthCard({ dev, prod, loaded }: { dev: KbHealthV2 | null; prod: KbHealthV2 | null; loaded: boolean }) {
  const row = (env: string, h: KbHealthV2 | null) => {
    const color = h == null ? "var(--text-4)" : h.status === "ACTIVE" ? "var(--green)" : "var(--red)";
    return (
      <div className="flex items-center justify-between" key={env}>
        <span className="text-[11px] uppercase" style={{ color: "var(--text-4)" }}>{env}</span>
        <span className="text-[12px] font-semibold flex items-center gap-1.5" style={{ color }}>
          <HealthDot color={color} /> {h?.status ?? (loaded ? "unreachable" : "…")}
        </span>
      </div>
    );
  };
  const model = dev?.embeddingModel ?? prod?.embeddingModel;
  return (
    <div className="rounded-lg p-3" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
      <p className="text-[11px] mb-1.5" style={{ color: "var(--text-4)" }}>KB status</p>
      <div className="space-y-1">{row("dev", dev)}{row("prod", prod)}</div>
      <p className="text-[10.5px] mt-1.5 truncate" style={{ color: "var(--text-4)" }}>{model ?? "embedding model"}</p>
    </div>
  );
}

/** Live retrieval heartbeat per env — proves the KB actually answers right now,
 *  with round-trip latency. A failed retrieve shows "down" instead of a time. */
function HeartbeatCard({ dev, prod, loaded }: { dev: KbHealthV2 | null; prod: KbHealthV2 | null; loaded: boolean }) {
  const row = (env: string, h: KbHealthV2 | null) => {
    const r = h?.retrieval;
    const color = r == null ? "var(--text-4)" : r.ok ? "var(--green)" : "var(--red)";
    return (
      <div className="flex items-center justify-between" key={env}>
        <span className="text-[11px] uppercase" style={{ color: "var(--text-4)" }}>{env}</span>
        <span className="text-[12px] font-semibold tabular-nums flex items-center gap-1.5" style={{ color }}>
          {r == null ? (loaded ? <><X size={11} /> down</> : "…") : r.ok ? <><Check size={11} /> {r.latencyMs}ms</> : <><X size={11} /> down</>}
        </span>
      </div>
    );
  };
  return (
    <div className="rounded-lg p-3" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
      <p className="text-[11px] mb-1.5" style={{ color: "var(--text-4)" }}>Retrieval heartbeat</p>
      <div className="space-y-1">{row("dev", dev)}{row("prod", prod)}</div>
      <p className="text-[10.5px] mt-1.5" style={{ color: "var(--text-4)" }}>live query latency</p>
    </div>
  );
}

/* ═══════════════════════ Shell ═══════════════════════ */

export function KnowledgeKb2() {
  const [sub, setSub] = useState<Sub>("overview");
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1 p-1 rounded-lg w-fit" style={{ background: "var(--bg-secondary)" }}>
        {SUBS.map((s) => {
          const Icon = s.icon;
          return (
            <button key={s.id} onClick={() => setSub(s.id)} className="px-3 py-1.5 rounded-md text-[12.5px] font-medium flex items-center gap-1.5"
              style={{ background: sub === s.id ? "var(--bg-surface)" : "transparent", color: sub === s.id ? "var(--text-1)" : "var(--text-3)" }}>
              <Icon size={14} /> {s.label}
            </button>
          );
        })}
      </div>
      {sub === "overview" && <OverviewTab go={setSub} />}
      {sub === "docs" && <DocumentsTab />}
      {sub === "queue" && <QueueTab />}
      {sub === "test" && <TestTab />}
    </div>
  );
}
