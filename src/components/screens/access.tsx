"use client";

/* ═══════════════════════════════════════════════════════════════
   Access — the RBAC admin surface (Settings → Access).

   Roles & Permissions · Team Members + Invite · Activity (audit).
   Registry-driven (MODULES) permission checklist; per-user overrides
   + customer (party) assignment in the member detail. Calls the
   guarded rbac_* RPCs (owner-immutable / no self-escalation enforced
   server-side). Until the backend rollout (R8) these RPCs aren't live
   — the screen then shows a clear "not yet live" state, never fake data.
   ═══════════════════════════════════════════════════════════════ */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ShieldCheck, Users, Plus, X, Pencil, Copy, Trash2, ChevronRight, Search,
  Check, Ban, ScrollText, Lock, UserPlus, Save,
} from "lucide-react";
import { SimulatedDataBanner } from "@/components/ui/simulated-data-banner";
import { MODULES, type ModuleDef } from "@/lib/rbac";
import { useRbac } from "@/lib/rbac-context";
import { refreshMyAccess } from "@/lib/access-live";
import { useRpc, type LiveCompanyRow } from "@/lib/live-data";
import * as A from "@/lib/rbac-admin";

const CUSTOMER_ACCESS = [
  { v: "all_customers", label: "All customers" },
  { v: "assigned_customers_only", label: "Assigned only" },
  { v: "no_customer_access", label: "No customer access" },
];
const toast = (msg: string) =>
  typeof window !== "undefined" && window.dispatchEvent(new CustomEvent("riko:toast", { detail: msg }));

const MODULE_GROUPS = (() => {
  const g = new Map<string, ModuleDef[]>();
  for (const m of MODULES) g.set(m.group, [...(g.get(m.group) ?? []), m]);
  return [...g.entries()];
})();

/* ---------- Role editor modal ---------- */

function RoleEditor({ roleId, onClose }: { roleId: string | "new"; onClose: (changed: boolean) => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [custAccess, setCustAccess] = useState("all_customers");
  const [enabled, setEnabled] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(roleId !== "new");
  const [saving, setSaving] = useState(false);
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    if (roleId === "new") return;
    // Built-in template (offline fallback, backend not live yet): load its
    // grants locally and render read-only — no network call to fail on.
    if (A.isTemplateRoleId(roleId)) {
      const t = A.SYSTEM_ROLE_TEMPLATES.find((x) => x.id === roleId);
      setName(t?.name ?? "");
      setDescription(t?.description ?? "");
      setCustAccess(t?.default_customer_access_type ?? "all_customers");
      setEnabled(new Set(A.SYSTEM_ROLE_TEMPLATE_MODULES[t?.name ?? ""] ?? []));
      setLocked(true);
      setLoading(false);
      return;
    }
    void A.roleDetail(roleId).then((r) => {
      const d = r.one;
      if (d) {
        setName(d.name);
        setDescription(d.description ?? "");
        setCustAccess(d.default_customer_access_type);
        setEnabled(new Set(Object.entries(d.permissions).filter(([, p]) => p.can_access).map(([k]) => k)));
        setLocked(d.name.toLowerCase() === "owner");
      }
      setLoading(false);
    });
  }, [roleId]);

  const toggle = (k: string) =>
    setEnabled((s) => {
      const n = new Set(s);
      n.has(k) ? n.delete(k) : n.add(k);
      return n;
    });

  const save = async () => {
    if (!name.trim()) return toast("Role name is required");
    setSaving(true);
    const modules: A.ModuleGrant[] = MODULES.filter((m) => enabled.has(m.key)).map((m) => ({
      module_key: m.key, can_access: true, can_view: true,
    }));
    const res =
      roleId === "new"
        ? await A.createRole(name.trim(), description.trim(), custAccess, modules)
        : await A.updateRole(roleId, name.trim(), description.trim(), custAccess, modules);
    setSaving(false);
    if (res.ok) {
      toast(roleId === "new" ? "Role created" : "Role updated");
      onClose(true);
    } else {
      toast(res.error ?? "Save failed");
    }
  };

  return (
    <Modal title={roleId === "new" ? "Create role" : locked ? `${name || "Role"} · read-only` : "Edit role"} onClose={() => onClose(false)}>
      {loading ? (
        <p className="text-[13px] py-6 text-center" style={{ color: "var(--text-4)" }}>Loading…</p>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Role name">
              <input value={name} disabled={locked} onChange={(e) => setName(e.target.value)} className="riko-input" placeholder="e.g. Field Sales" />
            </Field>
            <Field label="Default customer access">
              <select value={custAccess} disabled={locked} onChange={(e) => setCustAccess(e.target.value)} className="riko-input">
                {CUSTOMER_ACCESS.map((c) => <option key={c.v} value={c.v}>{c.label}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Description">
            <input value={description} disabled={locked} onChange={(e) => setDescription(e.target.value)} className="riko-input" placeholder="What this role can do" />
          </Field>

          <div>
            <p className="text-[11px] uppercase tracking-wider font-semibold mb-2" style={{ color: "var(--text-3)" }}>
              Module access
            </p>
            <div className="space-y-3 max-h-[40vh] overflow-y-auto pr-1">
              {MODULE_GROUPS.map(([group, mods]) => (
                <div key={group}>
                  <p className="text-[10px] uppercase tracking-wider mb-1" style={{ color: "var(--text-4)" }}>{group}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {mods.map((m) => (
                      <button
                        key={m.key}
                        disabled={locked}
                        onClick={() => toggle(m.key)}
                        className="flex items-center gap-2 px-2.5 py-1.5 rounded-md text-left text-[12.5px] transition-colors"
                        style={{
                          border: "1px solid var(--border)",
                          background: enabled.has(m.key) ? "color-mix(in srgb, var(--green) 10%, transparent)" : "var(--bg-surface)",
                          color: "var(--text-1)",
                          cursor: locked ? "default" : "pointer",
                        }}
                      >
                        <span
                          className="w-4 h-4 rounded flex items-center justify-center flex-shrink-0"
                          style={{
                            background: enabled.has(m.key) ? "var(--green)" : "transparent",
                            border: enabled.has(m.key) ? "none" : "1.5px solid var(--border)",
                          }}
                        >
                          {enabled.has(m.key) && <Check size={11} color="white" />}
                        </span>
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {!locked && (
            <div className="flex items-center justify-between pt-1">
              <p className="text-[11px]" style={{ color: "var(--text-4)" }}>Changes apply to everyone with this role.</p>
              <button onClick={save} disabled={saving} className="riko-btn-primary">
                <Save size={14} /> {saving ? "Saving…" : "Save role"}
              </button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

/* ---------- Invite modal ---------- */

function InviteModal({ roles, preview, onClose }: { roles: A.RoleRow[]; preview: boolean; onClose: (changed: boolean) => void }) {
  const [email, setEmail] = useState("");
  const [roleId, setRoleId] = useState(roles[0]?.id ?? "");
  const [custAccess, setCustAccess] = useState("all_customers");
  const [sending, setSending] = useState(false);

  const send = async () => {
    if (!/^[^@]+@[^@]+\.[^@]+$/.test(email.trim())) return toast("Enter a valid email");
    if (!roleId) return toast("Pick a role");
    if (preview) return toast("Invites activate once access management is live");
    setSending(true);
    const res = await A.inviteUser(email.trim(), roleId, "all_companies", custAccess, [], []);
    setSending(false);
    if (res.ok) {
      toast(`Invitation recorded for ${email.trim()} — they join your org on sign-up.`);
      onClose(true);
    } else toast(res.error ?? "Invite failed");
  };

  return (
    <Modal title="Invite team member" onClose={() => onClose(false)}>
      <div className="space-y-3">
        <Field label="Email"><input value={email} onChange={(e) => setEmail(e.target.value)} className="riko-input" placeholder="teammate@company.com" /></Field>
        <Field label="Role">
          <select value={roleId} onChange={(e) => setRoleId(e.target.value)} className="riko-input">
            {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </Field>
        <Field label="Customer access">
          <select value={custAccess} onChange={(e) => setCustAccess(e.target.value)} className="riko-input">
            {CUSTOMER_ACCESS.map((c) => <option key={c.v} value={c.v}>{c.label}</option>)}
          </select>
        </Field>
        <p className="text-[11px]" style={{ color: "var(--text-4)" }}>
          Assign specific customers after they accept, from the member’s detail. They sign up with this email to join your organisation.
        </p>
        <div className="flex justify-end">
          <button onClick={send} disabled={sending} className="riko-btn-primary"><UserPlus size={14} /> {sending ? "Sending…" : "Send invite"}</button>
        </div>
      </div>
    </Modal>
  );
}

/* ---------- Member detail (overrides + customer assignment) ---------- */

function MemberDetailPanel({ userId, roles, companies, onClose }: {
  userId: string; roles: A.RoleRow[]; companies: LiveCompanyRow[]; onClose: (changed: boolean) => void;
}) {
  const [d, setD] = useState<A.MemberDetail | null>(null);
  const [companyId, setCompanyId] = useState<number | null>(companies[0]?.id ?? null);
  const [parties, setParties] = useState<A.CompanyParty[]>([]);
  const [assigned, setAssigned] = useState<Set<number>>(new Set());
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    void A.memberDetail(userId).then((r) => {
      setD(r.one);
      setAssigned(new Set((r.one?.assigned_parties ?? []).map((p) => p.ledger_id)));
    });
  }, [userId]);
  useEffect(load, [load]);

  useEffect(() => {
    if (companyId == null) return;
    void A.listCompanyParties(companyId, search).then((r) => setParties(r.data ?? []));
  }, [companyId, search]);

  const saveCustomers = async () => {
    if (companyId == null) return;
    setBusy(true);
    const res = await A.assignCustomers(userId, companyId, [...assigned]);
    setBusy(false);
    if (res.ok) { toast("Customer assignment saved"); refreshMyAccess(); load(); }
    else toast(res.error ?? "Save failed");
  };
  const changeRole = async (rid: string) => {
    const res = await A.updateMember(userId, rid, null, null, null);
    if (res.ok) { toast("Role updated"); refreshMyAccess(); load(); onClose(true); } else toast(res.error ?? "Failed");
  };
  const changeAccessType = async (t: string) => {
    const res = await A.updateMember(userId, null, null, null, t);
    if (res.ok) { toast("Customer access updated"); load(); } else toast(res.error ?? "Failed");
  };
  const deactivate = async () => {
    const res = await A.deactivateMember(userId);
    if (res.ok) { toast("User deactivated"); onClose(true); } else toast(res.error ?? "Failed");
  };

  return (
    <Modal title={d?.full_name ?? "Member"} onClose={() => onClose(false)} wide>
      {!d ? (
        <p className="text-[13px] py-6 text-center" style={{ color: "var(--text-4)" }}>Loading…</p>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <p className="text-[13px] font-semibold" style={{ color: "var(--text-1)" }}>{d.email}</p>
              <p className="text-[11px]" style={{ color: "var(--text-4)" }}>Status: {d.status}</p>
            </div>
            {d.status !== "deactivated" && (
              <button onClick={deactivate} className="text-[12px] font-medium px-3 py-1.5 rounded-md flex items-center gap-1.5"
                style={{ background: "color-mix(in srgb, var(--red) 10%, transparent)", color: "var(--red)" }}>
                <Ban size={13} /> Deactivate
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Role">
              <select value={d.role_id ?? ""} onChange={(e) => changeRole(e.target.value)} className="riko-input">
                {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </Field>
            <Field label="Customer access">
              <select value={d.customer_access_type} onChange={(e) => changeAccessType(e.target.value)} className="riko-input">
                {CUSTOMER_ACCESS.map((c) => <option key={c.v} value={c.v}>{c.label}</option>)}
              </select>
            </Field>
          </div>

          {/* effective permissions (read-only resolved view) */}
          <div>
            <p className="text-[11px] uppercase tracking-wider font-semibold mb-1.5" style={{ color: "var(--text-3)" }}>Effective access</p>
            <div className="flex flex-wrap gap-1.5">
              {MODULES.filter((m) => d.effective_permissions[m.key]?.can_access).map((m) => (
                <span key={m.key} className="text-[11px] px-2 py-0.5 rounded-full"
                  style={{ background: "color-mix(in srgb, var(--green) 10%, transparent)", color: "var(--green)" }}>{m.label}</span>
              ))}
            </div>
          </div>

          {/* customer (party) assignment */}
          {d.customer_access_type === "assigned_customers_only" && (
            <div className="rounded-lg p-3" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>Assigned customers</p>
                <select value={companyId ?? ""} onChange={(e) => setCompanyId(Number(e.target.value))} className="riko-input" style={{ width: "auto" }}>
                  {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div className="flex items-center gap-2 mb-2 px-2 py-1.5 rounded-md" style={{ border: "1px solid var(--border)" }}>
                <Search size={13} style={{ color: "var(--text-4)" }} />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customers…"
                  className="flex-1 bg-transparent text-[12.5px] outline-none" style={{ color: "var(--text-1)" }} />
              </div>
              <div className="max-h-48 overflow-y-auto divide-y" style={{ borderColor: "var(--border)" }}>
                {parties.length === 0 ? (
                  <p className="text-[11.5px] py-3 text-center" style={{ color: "var(--text-4)" }}>No customers found for this company.</p>
                ) : parties.map((p) => (
                  <label key={p.ledger_id} className="flex items-center gap-2 py-1.5 cursor-pointer">
                    <input type="checkbox" checked={assigned.has(p.ledger_id)}
                      onChange={() => setAssigned((s) => { const n = new Set(s); n.has(p.ledger_id) ? n.delete(p.ledger_id) : n.add(p.ledger_id); return n; })} />
                    <span className="text-[12.5px]" style={{ color: "var(--text-1)" }}>{p.ledger_name}</span>
                  </label>
                ))}
              </div>
              <div className="flex justify-end mt-2">
                <button onClick={saveCustomers} disabled={busy} className="riko-btn-primary"><Save size={13} /> {busy ? "Saving…" : "Save customers"}</button>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

/* ---------- small shared bits ---------- */

function Modal({ title, children, onClose, wide }: { title: string; children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-[140] flex items-start justify-center p-4 overflow-y-auto" style={{ background: "rgba(0,0,0,0.45)" }} onClick={onClose}>
      <div className={`w-full ${wide ? "max-w-2xl" : "max-w-lg"} rounded-2xl my-8`} style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3" style={{ borderBottom: "1px solid var(--border)" }}>
          <h3 className="text-[14px] font-bold" style={{ color: "var(--text-1)" }}>{title}</h3>
          <button onClick={onClose} className="p-1 rounded-md cursor-pointer" style={{ color: "var(--text-4)" }}><X size={16} /></button>
        </div>
        <div className="px-5 py-4">{children}</div>
      </div>
    </div>
  );
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[10px] uppercase tracking-wider font-medium block mb-1" style={{ color: "var(--text-4)" }}>{label}</span>
      {children}
    </label>
  );
}

/* ---------- the screen ---------- */

type Tab = "roles" | "team" | "activity";

export function AccessScreen() {
  const { isOwner } = useRbac();
  const [tab, setTab] = useState<Tab>("team");
  const [roles, setRoles] = useState<A.RoleRow[]>([]);
  const [members, setMembers] = useState<A.MemberRow[]>([]);
  const [audit, setAudit] = useState<A.AuditRow[]>([]);
  const [notLive, setNotLive] = useState(false);
  const [usingTemplates, setUsingTemplates] = useState(false);
  const [loading, setLoading] = useState(true);
  const [editRole, setEditRole] = useState<string | "new" | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [detailUser, setDetailUser] = useState<string | null>(null);

  const companiesRes = useRpc<LiveCompanyRow>("get_user_companies", {});
  const companies = useMemo(() => companiesRes.data ?? [], [companiesRes.data]);

  const reload = useCallback(async () => {
    setLoading(true);
    const [r, m, a] = await Promise.all([A.listRoles(), A.listMembers(), A.listAudit(80)]);
    if (!r.ok && !m.ok) setNotLive(true);
    // Backend live with real org roles → use them. Otherwise fall back to the
    // built-in system-role templates so the role pickers + Roles tab are
    // populated and explorable (not an empty/broken control) until rollout.
    const liveRoles = r.ok && (r.data?.length ?? 0) > 0 ? r.data! : null;
    setRoles(liveRoles ?? A.SYSTEM_ROLE_TEMPLATES);
    setUsingTemplates(!liveRoles);
    setMembers(m.data ?? []);
    setAudit(a.data ?? []);
    setLoading(false);
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  return (
    <div className="max-w-6xl space-y-5 pb-8">
      <SimulatedDataBanner />
      <div className="flex items-start gap-3">
        <span className="flex-shrink-0 w-9 h-9 rounded-lg flex items-center justify-center" style={{ background: "color-mix(in srgb, var(--green) 12%, transparent)", color: "var(--green)" }}>
          <ShieldCheck size={18} />
        </span>
        <div className="flex-1">
          <h1 className="text-xl font-bold leading-tight" style={{ color: "var(--text-1)" }}>Access</h1>
          <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}>Roles, team members, and customer assignment {isOwner && "· you’re the Owner"}</p>
        </div>
      </div>

      {usingTemplates && (
        <div className="rounded-lg p-3 text-[12.5px]" style={{ background: "color-mix(in srgb, var(--yellow) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--yellow) 30%, transparent)", color: "var(--text-2)" }}>
          Access management activates with the backend rollout. Showing the built-in role templates below — invites and edits commit once it’s deployed.
        </div>
      )}

      {/* tabs */}
      <div className="flex gap-1 p-1 rounded-lg w-fit" style={{ background: "var(--bg-secondary)" }}>
        {([["team", "Team", Users], ["roles", "Roles", ShieldCheck], ["activity", "Activity", ScrollText]] as const).map(([t, label, Icon]) => (
          <button key={t} onClick={() => setTab(t)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12.5px] font-medium transition-colors"
            style={{ background: tab === t ? "var(--bg-surface)" : "transparent", color: tab === t ? "var(--text-1)" : "var(--text-3)", boxShadow: tab === t ? "0 1px 2px rgba(0,0,0,0.06)" : "none" }}>
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="text-[13px] py-10 text-center" style={{ color: "var(--text-4)" }}>Loading…</p>
      ) : tab === "team" ? (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button onClick={() => setInviteOpen(true)} className="riko-btn-primary"><Plus size={14} /> Invite user</button>
          </div>
          {members.length === 0 ? (
            <Empty label="No team members yet. Invite your team to get started." />
          ) : (
            <div className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
              {members.map((m) => (
                <button key={m.auth_user_id} onClick={() => setDetailUser(m.auth_user_id)}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left transition-colors"
                  style={{ borderBottom: "1px solid var(--border)", background: "var(--bg-surface)" }}>
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium truncate" style={{ color: "var(--text-1)" }}>{m.full_name}</p>
                    <p className="text-[11px] truncate" style={{ color: "var(--text-4)" }}>{m.email}</p>
                  </div>
                  <div className="flex items-center gap-3 flex-shrink-0">
                    <span className="text-[11.5px]" style={{ color: "var(--text-3)" }}>{m.role_name ?? "—"}</span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: m.status === "active" ? "color-mix(in srgb, var(--green) 12%, transparent)" : "var(--bg-secondary)", color: m.status === "active" ? "var(--green)" : "var(--text-4)" }}>{m.status}</span>
                    <span className="text-[11px]" style={{ color: "var(--text-4)" }}>
                      {m.customer_access_type === "assigned_customers_only" ? `${m.assigned_customer_count} customers` : m.customer_access_type === "no_customer_access" ? "no customers" : "all customers"}
                    </span>
                    <ChevronRight size={15} style={{ color: "var(--text-4)" }} />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : tab === "roles" ? (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button onClick={() => (usingTemplates ? toast("Role management activates with the backend rollout") : setEditRole("new"))} className="riko-btn-primary"><Plus size={14} /> Create role</button>
          </div>
          {roles.length === 0 ? <Empty label="No roles yet." /> : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {roles.map((r) => (
                <div key={r.id} className="rounded-lg p-3.5" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <p className="text-[13px] font-semibold" style={{ color: "var(--text-1)" }}>{r.name}</p>
                      {r.is_system_role && <Lock size={11} style={{ color: "var(--text-4)" }} />}
                    </div>
                    <div className="flex items-center gap-1">
                      <button onClick={() => setEditRole(r.id)} title="Edit" className="p-1 rounded cursor-pointer" style={{ color: "var(--text-4)" }}><Pencil size={13} /></button>
                      <button onClick={async () => { if (usingTemplates) return toast("Role management activates with the backend rollout"); const res = await A.duplicateRole(r.id, `${r.name} copy`); if (res.ok) { toast("Duplicated"); void reload(); } else toast(res.error ?? "Failed"); }} title="Duplicate" className="p-1 rounded cursor-pointer" style={{ color: "var(--text-4)" }}><Copy size={13} /></button>
                      {!r.is_system_role && (
                        <button onClick={async () => { const res = await A.deleteRole(r.id); if (res.ok) { toast("Deleted"); void reload(); } else toast(res.error ?? "Can’t delete"); }} title="Delete" className="p-1 rounded cursor-pointer" style={{ color: "var(--red)" }}><Trash2 size={13} /></button>
                      )}
                    </div>
                  </div>
                  <p className="text-[11.5px] mt-0.5 leading-snug" style={{ color: "var(--text-3)" }}>{r.description}</p>
                  <p className="text-[11px] mt-2" style={{ color: "var(--text-4)" }}>{r.user_count} {r.user_count === 1 ? "user" : "users"} · {r.module_count} modules</p>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
          {audit.length === 0 ? <Empty label="No activity yet." /> : audit.map((a) => (
            <div key={a.id} className="flex items-center justify-between gap-3 px-4 py-2.5" style={{ borderBottom: "1px solid var(--border)", background: "var(--bg-surface)" }}>
              <div className="min-w-0">
                <p className="text-[12.5px]" style={{ color: "var(--text-1)" }}>{a.action}{a.target_type ? ` · ${a.target_type}` : ""}</p>
                <p className="text-[10.5px] truncate" style={{ color: "var(--text-4)" }}>{a.actor_email ?? a.actor_user_id ?? "system"}</p>
              </div>
              <span className="text-[10.5px] flex-shrink-0" style={{ color: "var(--text-4)" }}>{a.created_at?.slice(0, 16).replace("T", " ")}</span>
            </div>
          ))}
        </div>
      )}

      {editRole !== null && <RoleEditor roleId={editRole} onClose={(c) => { setEditRole(null); if (c) void reload(); }} />}
      {inviteOpen && <InviteModal roles={roles} preview={usingTemplates} onClose={(c) => { setInviteOpen(false); if (c) void reload(); }} />}
      {detailUser && <MemberDetailPanel userId={detailUser} roles={roles} companies={companies} onClose={(c) => { setDetailUser(null); if (c) void reload(); }} />}
    </div>
  );
}

function Empty({ label }: { label: string }) {
  return <p className="text-[12.5px] py-10 text-center" style={{ color: "var(--text-4)" }}>{label}</p>;
}
