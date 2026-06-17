"use client";

/* ═══════════════════════════════════════════════════════════════
   Knowledge & RAG — the centerpiece of the admin console.

   Productizes the dev-only /debug/brain + /debug/ocr surfaces into one
   operations panel over the NEW AWS RAG (Bedrock Titan + pgvector +
   riko-brain). Four sub-tabs:
     • Documents  — list KB docs (static + a customer's scope), add text
     • Query      — run the brain or scoped retrieval, see hits + the
                    provenance trace (our edge over the old KB admin)
     • OCR        — upload an invoice/receipt → Textract → review/confirm
     • Coverage   — KB size by scope; query telemetry is honest-NA (P2)

   Everything runs against live endpoints; where a capability needs
   backend that doesn't exist yet (doc delete, file/URL ingest, query
   telemetry) it's shown as a clearly-staged "P2" state, never faked.
   ═══════════════════════════════════════════════════════════════ */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Database, FileText, Search, Loader2, Check, X, AlertTriangle,
  Trash2, Brain, ScanLine, BookOpen, Layers, Building2, Plus, Send,
} from "lucide-react";
import { StatCard, type StatCardData } from "@/components/ui/stat-card";
import { useRpc, type LiveCompanyRow } from "@/lib/live-data";
import { listKb, ingestText, parseScope, type KbDoc } from "@/lib/rag-admin";
import { askRikoBrain, queryKb, type BrainAnswer, type KbHit } from "@/lib/riko-brain";
import {
  presignAndUpload, pollOcrStatus, getOcrFileUrl, confirmOcr, type OcrStatus,
} from "@/lib/ocr-live";

type Sub = "docs" | "query" | "ocr" | "coverage";
const SUBS: { id: Sub; label: string; icon: typeof Database }[] = [
  { id: "docs", label: "Documents", icon: BookOpen },
  { id: "query", label: "Query playground", icon: Brain },
  { id: "ocr", label: "OCR intake", icon: ScanLine },
  { id: "coverage", label: "Coverage", icon: Layers },
];

const toast = (msg: string) =>
  typeof window !== "undefined" && window.dispatchEvent(new CustomEvent("riko:toast", { detail: msg }));

function ScopeBadge({ scope }: { scope: string }) {
  const p = parseScope(scope);
  const isStatic = p.kind === "static";
  return (
    <span
      className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
      style={{
        background: isStatic ? "color-mix(in srgb, var(--blue) 12%, transparent)" : "color-mix(in srgb, var(--green) 12%, transparent)",
        color: isStatic ? "var(--blue)" : "var(--green)",
      }}
    >
      {isStatic ? "Static KB" : `Customer · ${p.tenantId ?? "?"}`}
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

/* ───────────────────────── Documents ───────────────────────── */

function DocumentsTab({ tenantId }: { tenantId: number | null }) {
  const [docs, setDocs] = useState<KbDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "static" | "customer">("all");
  const [addOpen, setAddOpen] = useState(false);
  const [scope, setScope] = useState<"static" | "customer">("static");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    if (tenantId == null) return;
    setLoading(true);
    void listKb(tenantId).then((r) => {
      setDocs(r.documents);
      setErr(r.ok ? null : r.error);
      setLoading(false);
    });
  }, [tenantId]);
  useEffect(load, [load]);

  const save = async () => {
    if (!title.trim() || text.trim().length < 40) return toast("Title + at least 40 characters of text.");
    setSaving(true);
    const res = await ingestText({
      scope,
      tenantId: scope === "customer" ? tenantId ?? undefined : undefined,
      title: title.trim(),
      text: text.trim(),
    });
    setSaving(false);
    if (res.ok) {
      toast(`Added to ${scope === "static" ? "static" : "customer"} KB${res.chunks ? ` · ${res.chunks} chunks` : ""}`);
      setTitle(""); setText(""); setAddOpen(false); load();
    } else toast(res.error ?? "Ingest failed");
  };

  const shown = docs.filter((d) => filter === "all" || parseScope(d.scope).kind === filter);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex gap-1 p-1 rounded-lg" style={{ background: "var(--bg-secondary)" }}>
          {(["all", "static", "customer"] as const).map((f) => (
            <button key={f} onClick={() => setFilter(f)} className="px-2.5 py-1 rounded-md text-[12px] font-medium capitalize"
              style={{ background: filter === f ? "var(--bg-surface)" : "transparent", color: filter === f ? "var(--text-1)" : "var(--text-3)" }}>
              {f}
            </button>
          ))}
        </div>
        <button onClick={() => setAddOpen((v) => !v)} className="riko-btn-primary"><Plus size={14} /> Add knowledge</button>
      </div>

      {addOpen && (
        <div className="rounded-lg p-3 space-y-2.5" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
          <div className="flex items-center gap-2">
            <select value={scope} onChange={(e) => setScope(e.target.value as "static" | "customer")} className="riko-input" style={{ width: "auto" }}>
              <option value="static">Static KB (all customers)</option>
              <option value="customer" disabled={tenantId == null}>This customer only</option>
            </select>
            <span className="text-[11px]" style={{ color: "var(--text-4)" }}>
              {scope === "static" ? "Accounting / GST / Tally rules — shared." : "Private to the selected customer; never mixes with static."}
            </span>
          </div>
          <input value={title} onChange={(e) => setTitle(e.target.value)} className="riko-input" placeholder="Title (e.g. 'TDS rate table FY25-26')" />
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} className="riko-input" style={{ fontFamily: "inherit", resize: "vertical" }} placeholder="The knowledge text (min 40 chars). Chunked + embedded with Titan on save." />
          <div className="flex items-center justify-between">
            <span className="text-[11px] flex items-center gap-1.5" style={{ color: "var(--text-4)" }}>
              <Stage label="P2" /> File / URL / GitHub ingest needs backend — text works now.
            </span>
            <button onClick={save} disabled={saving} className="riko-btn-primary"><Send size={13} /> {saving ? "Embedding…" : "Add to KB"}</button>
          </div>
        </div>
      )}

      {loading ? (
        <p className="text-[13px] py-8 text-center" style={{ color: "var(--text-4)" }}><Loader2 size={14} className="inline animate-spin mr-1" /> Loading knowledge base…</p>
      ) : err ? (
        <div className="rounded-lg p-3 text-[12.5px]" style={{ background: "color-mix(in srgb, var(--yellow) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--yellow) 30%, transparent)", color: "var(--text-2)" }}>
          Knowledge base not reachable on this box ({err}). The RAG endpoints are env-gated; this populates once they’re wired.
        </div>
      ) : shown.length === 0 ? (
        <p className="text-[12.5px] py-8 text-center" style={{ color: "var(--text-4)" }}>No documents in this scope yet.</p>
      ) : (
        <div className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
          {shown.map((d, i) => (
            <div key={`${d.scope}:${d.title}:${i}`} className="flex items-center justify-between gap-3 px-3.5 py-2.5" style={{ borderBottom: "1px solid var(--border)", background: "var(--bg-surface)" }}>
              <div className="flex items-center gap-2.5 min-w-0">
                <FileText size={15} style={{ color: "var(--text-4)" }} className="flex-shrink-0" />
                <span className="text-[13px] truncate" style={{ color: "var(--text-1)" }}>{d.title}</span>
                <ScopeBadge scope={d.scope} />
              </div>
              <div className="flex items-center gap-3 flex-shrink-0">
                <span className="text-[11.5px] tabular-nums" style={{ color: "var(--text-3)" }}>{d.chunk_count} chunks</span>
                <span className="text-[11px] tabular-nums" style={{ color: "var(--text-4)" }}>{(d.updated_at ?? "").slice(0, 10)}</span>
                <button title="Delete (activates with backend — P2)" disabled className="p-1 rounded" style={{ color: "var(--text-4)", opacity: 0.4, cursor: "not-allowed" }}><Trash2 size={13} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ───────────────────────── Query playground ───────────────────────── */

const SAMPLES = [
  "When is GSTR-2B generated and why does it matter?",
  "What were my sales this month?",
  "A customer broke their promise to pay twice — what should I do?",
  "Who owes me money right now?",
];

function HitRow({ hit }: { hit: KbHit }) {
  const pct = Math.round((hit.similarity ?? 0) * 100);
  return (
    <div className="rounded-md p-2.5" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-[12px] font-semibold truncate" style={{ color: "var(--text-1)" }}>{hit.title}</span>
        <span className="text-[10.5px] font-bold tabular-nums" style={{ color: pct >= 60 ? "var(--green)" : pct >= 40 ? "var(--yellow)" : "var(--text-4)" }}>{pct}%</span>
      </div>
      <div className="h-1 rounded-full mb-1.5" style={{ background: "var(--bg-secondary)" }}>
        <div className="h-1 rounded-full" style={{ width: `${pct}%`, background: "var(--green)" }} />
      </div>
      <p className="text-[11.5px] leading-snug line-clamp-3" style={{ color: "var(--text-3)" }}>{hit.content}</p>
    </div>
  );
}

function QueryTab({ tenantId }: { tenantId: number | null }) {
  const [mode, setMode] = useState<"brain" | "retrieval">("brain");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [ans, setAns] = useState<BrainAnswer | null>(null);
  const [hits, setHits] = useState<{ static: KbHit[]; customer: KbHit[] } | null>(null);
  const [showTrace, setShowTrace] = useState(false);

  const run = async (question: string) => {
    if (!question.trim() || busy) return;
    setBusy(true); setAns(null); setHits(null);
    try {
      if (mode === "brain") setAns(await askRikoBrain(question.trim()));
      else setHits(await queryKb(question.trim(), String(tenantId ?? ""), 5));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Query failed");
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-1 p-1 rounded-lg w-fit" style={{ background: "var(--bg-secondary)" }}>
        {([["brain", "Ask Riko (full brain)"], ["retrieval", "Test KB retrieval"]] as const).map(([m, label]) => (
          <button key={m} onClick={() => { setMode(m); setAns(null); setHits(null); }} className="px-3 py-1 rounded-md text-[12px] font-medium"
            style={{ background: mode === m ? "var(--bg-surface)" : "transparent", color: mode === m ? "var(--text-1)" : "var(--text-3)" }}>
            {label}
          </button>
        ))}
      </div>

      <div className="flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && run(q)} className="riko-input"
          placeholder={mode === "brain" ? "Ask about the business or GST/TDS/Tally rules…" : "Phrase to retrieve against the KB…"} />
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

      {/* Full-brain answer + provenance */}
      {ans && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full"
              style={{ background: ans.deterministic ? "color-mix(in srgb, var(--green) 14%, transparent)" : "color-mix(in srgb, var(--yellow) 14%, transparent)", color: ans.deterministic ? "var(--green)" : "var(--yellow)" }}>
              {ans.deterministic ? "DETERMINISTIC" : "SYNTHESIZED"}
            </span>
            <span className="text-[11px]" style={{ color: "var(--text-4)" }}>
              {ans.trace.totalMs}ms · planner {ans.trace.planner} · tools: {ans.trace.plannedTools.join(", ") || "none"} · KB {ans.trace.kbMs}ms
            </span>
            {ans.trace.validator.unprovenFigures.length > 0 && (
              <span className="text-[11px] font-bold flex items-center gap-1" style={{ color: "var(--red)" }}>
                <AlertTriangle size={12} /> {ans.trace.validator.unprovenFigures.length} unproven · {ans.trace.validator.replaced ? "replaced" : "repaired"}
              </span>
            )}
          </div>
          <div className="rounded-lg p-3.5 text-[13.5px] leading-relaxed whitespace-pre-wrap" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-1)" }}>
            {ans.answer}
          </div>
          {(ans.trace.kbStatic.length > 0 || ans.trace.kbCustomer.length > 0) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <p className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-3)" }}>Static KB hits</p>
                {ans.trace.kbStatic.length ? ans.trace.kbStatic.map((h, i) => <HitRow key={i} hit={h} />) : <p className="text-[11.5px]" style={{ color: "var(--text-4)" }}>none</p>}
              </div>
              <div className="space-y-1.5">
                <p className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-3)" }}>Customer KB hits</p>
                {ans.trace.kbCustomer.length ? ans.trace.kbCustomer.map((h, i) => <HitRow key={i} hit={h} />) : <p className="text-[11.5px]" style={{ color: "var(--text-4)" }}>none</p>}
              </div>
            </div>
          )}
          <button onClick={() => setShowTrace((v) => !v)} className="text-[11.5px] px-2 py-1 rounded" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-3)" }}>
            {showTrace ? "Hide" : "Show"} full trace
          </button>
          {showTrace && (
            <pre className="text-[10.5px] rounded-lg p-3 overflow-auto" style={{ maxHeight: 360, background: "#0B1F12", color: "#a5f3fc" }}>{JSON.stringify(ans.trace, null, 2)}</pre>
          )}
        </div>
      )}

      {/* Retrieval-only */}
      {hits && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          <div className="space-y-1.5">
            <p className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-3)" }}>Static KB ({hits.static.length})</p>
            {hits.static.length ? hits.static.map((h, i) => <HitRow key={i} hit={h} />) : <p className="text-[11.5px]" style={{ color: "var(--text-4)" }}>No hits ≥ threshold.</p>}
          </div>
          <div className="space-y-1.5">
            <p className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-3)" }}>Customer KB ({hits.customer.length})</p>
            {hits.customer.length ? hits.customer.map((h, i) => <HitRow key={i} hit={h} />) : <p className="text-[11.5px]" style={{ color: "var(--text-4)" }}>No hits ≥ threshold.</p>}
          </div>
        </div>
      )}
    </div>
  );
}

/* ───────────────────────── OCR intake ───────────────────────── */

function fmtField(v: string | null): string {
  return v == null || v === "" ? "—" : v;
}

function OcrTab({ tenantId }: { tenantId: number | null }) {
  const [phase, setPhase] = useState<string>("idle");
  const [status, setStatus] = useState<OcrStatus | null>(null);
  const [fileUrl, setFileUrl] = useState<{ url: string; mime: string | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || tenantId == null) return;
    setErr(null); setStatus(null); setFileUrl(null);
    try {
      setPhase("presigning");
      const docId = await presignAndUpload(tenantId, file, (p) => setPhase(p));
      setPhase("processing");
      void getOcrFileUrl(docId).then((f) => setFileUrl({ url: f.url, mime: f.mime })).catch(() => {});
      const final = await pollOcrStatus(docId, (s) => setStatus(s));
      setStatus(final);
      setPhase("done");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "OCR failed");
      setPhase("idle");
    }
  };

  const decide = async (action: "confirm" | "reject") => {
    const id = status?.document.id;
    if (!id) return;
    const r = await confirmOcr(id, action).catch((e) => ({ ok: false, status: e instanceof Error ? e.message : "failed" }));
    toast(r.ok ? `Document ${action}ed` : `Failed: ${r.status}`);
    if (r.ok) setStatus((s) => (s ? { ...s, document: { ...s.document, processing_status: action === "confirm" ? "confirmed" : "rejected" } } : s));
  };

  const fd = status?.financeDocument;
  const conf = status?.document.confidence_score ? Math.round(Number(status.document.confidence_score) * 100) : null;

  return (
    <div className="space-y-3">
      <div className="rounded-lg p-3 flex items-center justify-between gap-3 flex-wrap" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
        <div className="text-[12.5px]" style={{ color: "var(--text-2)" }}>
          Upload an invoice / receipt / bill (PDF, PNG, JPEG · 10MB). Textract extracts fields; Riko classifies + validates.
          <span className="ml-1.5"><Stage label="P2" /> a full review-queue list of all pending docs needs a backend list endpoint.</span>
        </div>
        <label className="riko-btn-primary" style={{ cursor: tenantId == null ? "not-allowed" : "pointer" }}>
          <ScanLine size={14} /> Upload document
          <input type="file" accept="application/pdf,image/png,image/jpeg" onChange={onFile} disabled={tenantId == null} style={{ display: "none" }} />
        </label>
      </div>

      {phase !== "idle" && phase !== "done" && (
        <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}><Loader2 size={13} className="inline animate-spin mr-1.5" />{phase === "presigning" ? "Getting upload URL…" : phase === "uploading" ? "Uploading to S3…" : "Extracting with Textract…"}</p>
      )}
      {err && <p className="text-[12.5px]" style={{ color: "var(--red)" }}>{err}</p>}

      {status && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
            <div className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wider" style={{ borderBottom: "1px solid var(--border)", color: "var(--text-3)" }}>Original</div>
            {fileUrl ? (
              fileUrl.mime?.startsWith("image/")
                ? <img src={fileUrl.url} alt="uploaded document" style={{ width: "100%", maxHeight: 360, objectFit: "contain", background: "#fff" }} />
                : <iframe src={fileUrl.url} title="document" style={{ width: "100%", height: 360, border: 0, background: "#fff" }} />
            ) : <p className="text-[12px] p-4" style={{ color: "var(--text-4)" }}>Preview unavailable.</p>}
          </div>
          <div className="rounded-lg p-3 space-y-2" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>{status.document.document_type ?? "document"} · {status.document.processing_status}</span>
              {conf != null && <span className="text-[11px] font-bold tabular-nums" style={{ color: conf >= 85 ? "var(--green)" : "var(--yellow)" }}>{conf}% conf</span>}
            </div>
            {[
              ["Counterparty", fd?.counterparty_name], ["Document #", fd?.document_number], ["Date", fd?.document_date],
              ["Currency", fd?.currency], ["Subtotal", fd?.subtotal], ["Tax", fd?.tax_amount], ["Total", fd?.total_amount],
            ].map(([k, v]) => (
              <div key={k} className="flex items-center justify-between text-[12.5px]">
                <span style={{ color: "var(--text-4)" }}>{k}</span>
                <span className="tabular-nums" style={{ color: "var(--text-1)" }}>{fmtField(v ?? null)}</span>
              </div>
            ))}
            {(status.document.processing_status === "extracted" || status.document.processing_status === "needs_review") && (
              <div className="flex gap-2 pt-1">
                <button onClick={() => decide("confirm")} className="riko-btn-primary" style={{ flex: 1 }}><Check size={13} /> Confirm</button>
                <button onClick={() => decide("reject")} className="text-[13px] font-semibold px-3 py-2 rounded-md flex items-center justify-center gap-1.5" style={{ flex: 1, background: "color-mix(in srgb, var(--red) 10%, transparent)", color: "var(--red)" }}><X size={13} /> Reject</button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ───────────────────────── Coverage ───────────────────────── */

function CoverageTab({ tenantId }: { tenantId: number | null }) {
  const [docs, setDocs] = useState<KbDoc[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (tenantId == null) return;
    setLoading(true);
    void listKb(tenantId).then((r) => { setDocs(r.documents); setLoading(false); });
  }, [tenantId]);

  const staticDocs = docs.filter((d) => parseScope(d.scope).kind === "static");
  const custDocs = docs.filter((d) => parseScope(d.scope).kind === "customer");
  const chunks = (arr: KbDoc[]) => arr.reduce((s, d) => s + (d.chunk_count || 0), 0);

  const cards: StatCardData[] = [
    { label: "Static KB docs", value: loading ? "…" : String(staticDocs.length), sub: `${chunks(staticDocs)} chunks`, accent: "var(--blue)" },
    { label: "Customer KB docs", value: loading ? "…" : String(custDocs.length), sub: `${chunks(custDocs)} chunks`, accent: "var(--green)" },
    { label: "Total embedded chunks", value: loading ? "…" : String(chunks(docs)), sub: "Titan v2 · 1024-dim", accent: "var(--text-3)" },
    { label: "Query telemetry", value: "NA", sub: "activates with backend (P2)", accent: "var(--text-4)" },
  ];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{cards.map((c) => <StatCard key={c.label} {...c} />)}</div>
      <div className="rounded-lg p-3 text-[12px]" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-3)" }}>
        Volume, hit-rate and latency analytics need a query-telemetry table on the RAG stack — staged for P2. Coverage above is live from <code>rag/list</code>.
      </div>
    </div>
  );
}

/* ───────────────────────── Section shell ───────────────────────── */

export function KnowledgeRag() {
  const [sub, setSub] = useState<Sub>("docs");
  const companiesRes = useRpc<LiveCompanyRow>("get_user_companies", {});
  const companies = useMemo(() => companiesRes.data ?? [], [companiesRes.data]);
  const [tenantId, setTenantId] = useState<number | null>(null);
  useEffect(() => {
    if (tenantId == null && companies.length) setTenantId(companies[0].id);
  }, [companies, tenantId]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex gap-1 p-1 rounded-lg" style={{ background: "var(--bg-secondary)" }}>
          {SUBS.map(({ id, label, icon: Icon }) => (
            <button key={id} onClick={() => setSub(id)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12.5px] font-medium"
              style={{ background: sub === id ? "var(--bg-surface)" : "transparent", color: sub === id ? "var(--text-1)" : "var(--text-3)" }}>
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1.5 text-[12px]" style={{ color: "var(--text-3)" }}>
          <Building2 size={13} /> Customer scope:
          <select value={tenantId ?? ""} onChange={(e) => setTenantId(Number(e.target.value))} className="riko-input" style={{ width: "auto" }}>
            {companies.length === 0 && <option value="">—</option>}
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      </div>

      {sub === "docs" && <DocumentsTab tenantId={tenantId} />}
      {sub === "query" && <QueryTab tenantId={tenantId} />}
      {sub === "ocr" && <OcrTab tenantId={tenantId} />}
      {sub === "coverage" && <CoverageTab tenantId={tenantId} />}
    </div>
  );
}
