"use client";

/* ═══════════════════════════════════════════════════════════════
   Platform Overview + Users & Orgs — the "finish the dashboard" panels,
   adapted to OUR stack (orgs/members + credits, not subscriptions).

   Honest by construction: KPIs that have a live source render real
   numbers; platform-wide totals that need admin-only RPCs (orgs,
   members, credits issued) show NA with a "P2" note rather than a
   fabricated figure. Per-org member + role management already lives in
   the Access screen — Users & Orgs links there instead of duplicating it.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useMemo, useState } from "react";
import { Building2, Users, ArrowUpRight, Database } from "lucide-react";
import { StatCard, type StatCardData } from "@/components/ui/stat-card";
import { useRpc, type LiveCompanyRow } from "@/lib/live-data";
import { listKb, parseScope } from "@/lib/rag-admin";

function goToAccess() {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("riko:navigate", { detail: "access" }));
}

export function PlatformOverview() {
  const companiesRes = useRpc<LiveCompanyRow>("get_user_companies", {});
  const companies = useMemo(() => companiesRes.data ?? [], [companiesRes.data]);
  const [kb, setKb] = useState<{ docs: number; chunks: number } | null>(null);

  useEffect(() => {
    if (!companies.length) return;
    void listKb(companies[0].id).then((r) => {
      const stat = r.documents.filter((d) => parseScope(d.scope).kind === "static");
      setKb({ docs: stat.length, chunks: stat.reduce((s, d) => s + (d.chunk_count || 0), 0) });
    });
  }, [companies]);

  const cards: StatCardData[] = [
    { label: "Companies (Tally books)", value: companiesRes.loading ? "…" : String(companies.length), sub: "live · get_user_companies", accent: "var(--green)" },
    { label: "Static KB documents", value: kb ? String(kb.docs) : companiesRes.loading ? "…" : "0", sub: kb ? `${kb.chunks} embedded chunks` : "rag/list", accent: "var(--blue)" },
    { label: "Organisations", value: "NA", sub: "admin RPC (P2)", accent: "var(--text-4)" },
    { label: "Members", value: "NA", sub: "admin RPC (P2)", accent: "var(--text-4)" },
    { label: "Credits issued", value: "NA", sub: "admin RPC (P2)", accent: "var(--text-4)" },
    { label: "RAG queries", value: "NA", sub: "telemetry (P2)", accent: "var(--text-4)" },
  ];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">{cards.map((c) => <StatCard key={c.label} {...c} />)}</div>
      <div className="rounded-lg p-3 text-[12px] flex items-start gap-2" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-3)" }}>
        <Database size={14} className="mt-0.5 flex-shrink-0" style={{ color: "var(--text-4)" }} />
        <span>Platform-wide totals (orgs, members, credits, query volume) light up when the admin stat RPCs + RAG telemetry land in P2. Everything marked live reads from real endpoints now.</span>
      </div>
    </div>
  );
}

export function UsersOrgs() {
  const companiesRes = useRpc<LiveCompanyRow>("get_user_companies", {});
  const companies = useMemo(() => companiesRes.data ?? [], [companiesRes.data]);

  return (
    <div className="space-y-3">
      <div className="rounded-lg p-3 flex items-center justify-between gap-3 flex-wrap" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
        <div className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--text-2)" }}>
          <Users size={14} style={{ color: "var(--text-4)" }} />
          Per-org members, roles and customer assignment are managed in the Access screen.
        </div>
        <button onClick={goToAccess} className="text-[12.5px] font-semibold flex items-center gap-1.5 px-3 py-1.5 rounded-md"
          style={{ background: "color-mix(in srgb, var(--green) 12%, transparent)", color: "var(--green)" }}>
          Open Access <ArrowUpRight size={14} />
        </button>
      </div>

      <div>
        <p className="text-[11px] uppercase tracking-wider font-semibold mb-1.5" style={{ color: "var(--text-3)" }}>
          Companies on this gateway {companies.length ? `(${companies.length})` : ""}
        </p>
        {companiesRes.loading ? (
          <p className="text-[12.5px] py-6 text-center" style={{ color: "var(--text-4)" }}>Loading…</p>
        ) : companies.length === 0 ? (
          <p className="text-[12.5px] py-6 text-center" style={{ color: "var(--text-4)" }}>No companies reachable (live mode off on this box).</p>
        ) : (
          <div className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
            {companies.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5" style={{ borderBottom: "1px solid var(--border)", background: "var(--bg-surface)" }}>
                <div className="flex items-center gap-2.5 min-w-0">
                  <Building2 size={15} style={{ color: "var(--text-4)" }} className="flex-shrink-0" />
                  <span className="text-[13px] truncate" style={{ color: "var(--text-1)" }}>{c.name}</span>
                </div>
                <span className="text-[11px] tabular-nums" style={{ color: "var(--text-4)" }}>tenant {c.id}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
