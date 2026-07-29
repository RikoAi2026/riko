"use client";

/* ═══════════════════════════════════════════════════════════════
   Admin Console — the internal Riko-staff operations surface.

   PLATFORM admin (Riko team), distinct from the per-org RBAC Access
   screen (Owner/Admin of a customer org). Gated by usePlatformAdmin()
   (server-decided via the proxy whoami); dev-box only (hidden on the
   client box via CLIENT_HIDDEN_TABS). Sub-tabs:
     • Overview        — platform KPIs (live where sourced; honest NA else)
     • Knowledge & RAG — the new AWS RAG ops centerpiece
     • Users & Orgs    — companies + a jump into Access
     • Agent           — agentic-chat registry: tool steering, prompt, pricing, tunables
     • Activity        — audit log (activates with the RBAC backend, P2)
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import { ShieldCheck, Gauge, Users, ScrollText, Lock, ScanLine, Database, Wrench, Coins, Bot } from "lucide-react";
import { SimulatedDataBanner } from "@/components/ui/simulated-data-banner";
import { usePlatformAdmin } from "@/lib/platform-admin";
import { KnowledgeKb2 } from "@/components/admin/knowledge-kb2";
import { OcrIntake } from "@/components/admin/ocr-intake";
import { PlatformOverview, UsersOrgs } from "@/components/admin/platform-sections";
import { ToolsPanel } from "@/components/admin/tools-panel";
import { CreditsPanel } from "@/components/admin/credits-panel";
import { AgentPanel } from "@/components/admin/agent-panel";

type Tab = "overview" | "knowledge2" | "ocr" | "users" | "credits" | "tools" | "agent" | "activity";
const TABS: { id: Tab; label: string; icon: typeof Gauge }[] = [
  { id: "overview", label: "Overview", icon: Gauge },
  { id: "knowledge2", label: "Knowledge", icon: Database },
  { id: "ocr", label: "Document OCR", icon: ScanLine },
  { id: "users", label: "Users & Orgs", icon: Users },
  { id: "credits", label: "Credits", icon: Coins },
  { id: "tools", label: "Tools", icon: Wrench },
  { id: "agent", label: "Agent", icon: Bot },
  { id: "activity", label: "Activity", icon: ScrollText },
];

function ActivityTab() {
  return (
    <div className="rounded-lg p-6 text-center" style={{ border: "1px dashed var(--border)", background: "var(--bg-surface)" }}>
      <ScrollText size={22} className="mx-auto mb-2" style={{ color: "var(--text-4)" }} />
      <p className="text-[13px] font-semibold" style={{ color: "var(--text-2)" }}>Audit activity</p>
      <p className="text-[12px] mt-1" style={{ color: "var(--text-4)" }}>
        Platform + RBAC audit trail activates with the backend rollout (rbac_audit_log). Staged for P2.
      </p>
    </div>
  );
}

export function AdminScreen() {
  const { loading, isPlatformAdmin, email } = usePlatformAdmin();
  const [tab, setTab] = useState<Tab>("overview");

  if (loading) {
    return <div className="py-16 text-center text-[13px]" style={{ color: "var(--text-4)" }}>Checking access…</div>;
  }

  if (!isPlatformAdmin) {
    return (
      <div>
        <div className="rounded-xl p-8 text-center" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
          <Lock size={26} className="mx-auto mb-3" style={{ color: "var(--text-4)" }} />
          <h1 className="text-lg font-bold" style={{ color: "var(--text-1)" }}>Admins only</h1>
          <p className="text-[13px] mt-1.5" style={{ color: "var(--text-3)" }}>
            The admin console is restricted to the Riko platform team. Your account{email ? ` (${email})` : ""} isn’t on the admin list.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl space-y-5 pb-8">
      <SimulatedDataBanner />

      <div className="flex items-start gap-3">
        <span className="flex-shrink-0 w-9 h-9 rounded-lg flex items-center justify-center" style={{ background: "color-mix(in srgb, var(--green) 12%, transparent)", color: "var(--green)" }}>
          <ShieldCheck size={18} />
        </span>
        <div className="flex-1">
          <h1 className="text-xl font-bold leading-tight" style={{ color: "var(--text-1)" }}>Admin Console</h1>
          <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}>
            Riko platform operations — users, knowledge base, and RAG{email ? ` · signed in as ${email}` : ""}
          </p>
        </div>
      </div>

      <div className="flex gap-1 p-1 rounded-lg w-fit overflow-x-auto" style={{ background: "var(--bg-secondary)" }}>
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} onClick={() => setTab(id)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12.5px] font-medium whitespace-nowrap transition-colors"
            style={{ background: tab === id ? "var(--bg-surface)" : "transparent", color: tab === id ? "var(--text-1)" : "var(--text-3)", boxShadow: tab === id ? "0 1px 2px rgba(0,0,0,0.06)" : "none" }}>
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      {tab === "overview" && <PlatformOverview />}
      {tab === "knowledge2" && <KnowledgeKb2 />}
      {tab === "ocr" && <OcrIntake />}
      {tab === "users" && <UsersOrgs />}
      {tab === "credits" && <CreditsPanel />}
      {tab === "tools" && <ToolsPanel />}
      {tab === "agent" && <AgentPanel />}
      {tab === "activity" && <ActivityTab />}
    </div>
  );
}
