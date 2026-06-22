"use client";

/* ═══════════════════════════════════════════════════════════════
   live-data — client hooks for the AWS live-data layer.

   Everything here is OPT-IN at runtime: the hooks first ask
   /api/riko/health whether the server proxy is configured
   (RIKO_API_BASE + RIKO_DEV_USER_ID env). When it is not — e.g. the
   Vercel deployment — every hook resolves to "off" and the Live
   panels render nothing, leaving the simulated prototype untouched.

   Data path when ON (the EC2 box):
   browser → /api/riko/* (Next route handler, injects dev auth)
           → API Gateway → Lambda (finance-api / rpc-api)
           → RDS Postgres (riko-dev-migration, the proven copy).
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState, useSyncExternalStore } from "react";
import { IS_CLIENT_MODE } from "./feature-flags";
import { getValidIdToken } from "./auth-context";

/* ---------- live-mode detection (module-cached, one probe per load) ---------- */

let livePromise: Promise<boolean> | null = null;

export function checkLiveMode(): Promise<boolean> {
  if (!livePromise) {
    livePromise = fetch("/api/riko/health")
      .then((r) => r.ok)
      .catch(() => false);
  }
  return livePromise;
}

/** null = still checking; true/false = resolved. */
export function useLiveMode(): boolean | null {
  const [live, setLive] = useState<boolean | null>(null);
  useEffect(() => {
    let mounted = true;
    checkLiveMode().then((v) => {
      if (mounted) setLive(v);
    });
    return () => {
      mounted = false;
    };
  }, []);
  return live;
}

/* ---------- selected live company (shared across all Live panels) ---------- */

const COMPANY_KEY = "riko_live_company";
// 0 = unset sentinel. The panel auto-selects the first company returned by
// get_user_companies, so company IDs are never hardcoded (they changed
// wholesale when the source project moved to Riko Dev).
let currentCompany = 0;
if (typeof window !== "undefined") {
  try {
    const saved = window.localStorage.getItem(COMPANY_KEY);
    if (saved && Number(saved) > 0) currentCompany = Number(saved);
  } catch {
    /* ignore */
  }
}

const companyListeners = new Set<() => void>();

export function setLiveCompany(id: number): void {
  currentCompany = id;
  try {
    window.localStorage.setItem(COMPANY_KEY, String(id));
  } catch {
    /* ignore */
  }
  companyListeners.forEach((l) => l());
}

function subscribeCompany(cb: () => void): () => void {
  companyListeners.add(cb);
  return () => companyListeners.delete(cb);
}

export function useLiveCompany(): number {
  // Server snapshot is 0 (unset) — never a hardcoded company id, so a user with
  // no company is never shown someone else's books even for a render frame.
  return useSyncExternalStore(subscribeCompany, () => currentCompany, () => 0);
}

/** Non-hook read of the selected live company (0 = unset). */
export function getLiveCompany(): number {
  return currentCompany;
}

/* ---------- client-mode connection gate ----------
   CLIENT build only (app.rikoai.in). A brand-new self-serve signup has no
   connected Tally company yet; until they connect, the data layer must return
   EMPTY — never the shared-dev demo books (Bandra Soap et al.). The onboarding
   gate (src/lib/onboarding.ts) resolves the user's real companies, JWT-scoped,
   and calls setClientConnected(); useRpc / useFinance then short-circuit to
   empty while not connected. The dev box is unaffected (IS_CLIENT_MODE is false
   there), so its shared-dev demo stays intact. Defense-in-depth: even though
   page.tsx renders an empty dashboard (no data screens mount) for an
   unconnected user, any stray live hook still returns empty. */
let clientConnected: boolean | null = null; // null = unknown / not yet resolved

/** Onboarding gate calls this once it knows whether THIS user owns a company. */
export function setClientConnected(v: boolean): void {
  clientConnected = v;
}

export function getClientConnected(): boolean | null {
  return clientConnected;
}

/** True when we must NOT hit the shared-dev backend (client build, not connected). */
function dataSuppressed(): boolean {
  return IS_CLIENT_MODE && clientConnected === false;
}

/* ---------- fetch hooks ---------- */

export interface LiveResult<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

interface Envelope {
  success?: boolean;
  data?: unknown;
  error?: { message?: string } | string;
}

function envelopeError(j: Envelope, status: number): string {
  if (typeof j.error === "string") return j.error;
  if (j.error?.message) return j.error.message;
  return `HTTP ${status}`;
}

/**
 * POST /api/riko/rpc/{fn} with named args. Pass args = null to skip
 * (e.g. while live mode is still unresolved). Rows come back as the
 * SQL function's to_jsonb(row) objects.
 */
/* In-flight + short-TTL dedup. Many components each ask for the same data (every
   screen calls get_user_companies), which otherwise fires a STORM of identical
   network requests. Collapse identical (fn,args) calls within the window to ONE
   request whose result is shared. Reads only; failures are never cached so a
   retry can recover. The real per-user token (x-riko-token) is attached here —
   the proxy turns it into Authorization: Bearer; the old shared-dev fallback is
   disabled in prod, so without it the live screens 401 for every signed-in user. */
const RPC_DEDUP_MS = 8000;
const rpcShared = new Map<string, { ts: number; promise: Promise<{ data?: unknown[]; error?: string }> }>();

function sharedRpc(fn: string, argsKey: string): Promise<{ data?: unknown[]; error?: string }> {
  const key = `${fn}:${argsKey}`;
  const hit = rpcShared.get(key);
  if (hit && Date.now() - hit.ts < RPC_DEDUP_MS) return hit.promise;
  const promise = (async () => {
    const token = await getValidIdToken().catch(() => null);
    try {
      const r = await fetch(`/api/riko/rpc/${fn}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(token ? { "x-riko-token": token } : {}) },
        body: argsKey,
      });
      const j = (await r.json()) as Envelope;
      if (!r.ok || j.success === false) {
        rpcShared.delete(key); // never cache a failure
        return { error: envelopeError(j, r.status) };
      }
      return { data: (j.data as unknown[]) ?? [] };
    } catch (e) {
      rpcShared.delete(key);
      return { error: e instanceof Error ? e.message : "fetch failed" };
    }
  })();
  rpcShared.set(key, { ts: Date.now(), promise });
  return promise;
}

export function useRpc<T = Record<string, unknown>>(
  fn: string,
  args: Record<string, unknown> | null,
): LiveResult<T[]> {
  const suppressed = dataSuppressed();
  const [state, setState] = useState<LiveResult<T[]>>({
    data: suppressed ? ([] as T[]) : null,
    loading: args !== null && !suppressed,
    error: null,
  });
  const argsKey = args === null ? null : JSON.stringify(args);

  useEffect(() => {
    if (argsKey === null) return;
    // Client build, not connected → empty, without touching the shared dev
    // identity (no demo-data leak). See setClientConnected().
    if (dataSuppressed()) {
      setState({ data: [] as T[], loading: false, error: null });
      return;
    }
    let mounted = true;
    setState({ data: null, loading: true, error: null });
    void sharedRpc(fn, argsKey).then(({ data, error }) => {
      if (!mounted) return;
      if (error) setState({ data: null, loading: false, error });
      else setState({ data: (data as T[]) ?? [], loading: false, error: null });
    });
    return () => {
      mounted = false;
    };
  }, [fn, argsKey]);

  return state;
}

/**
 * GET /api/riko/finance/{path}. The finance-api summary routes return
 * a single-element array (e.g. data: [-2391190.51]).
 */
export function useFinance<T = unknown>(path: string | null): LiveResult<T> {
  const suppressed = dataSuppressed();
  const [state, setState] = useState<LiveResult<T>>({ data: null, loading: path !== null && !suppressed, error: null });

  useEffect(() => {
    if (path === null) return;
    // Client build, not connected → no shared-dev fetch (no demo-data leak).
    if (dataSuppressed()) {
      setState({ data: null, loading: false, error: null });
      return;
    }
    let mounted = true;
    setState({ data: null, loading: true, error: null });
    void (async () => {
      // Per-user identity (see useRpc): attach the real Cognito token so finance
      // figures are scoped to THIS user, not the disabled shared-dev fallback.
      const token = await getValidIdToken().catch(() => null);
      try {
        const r = await fetch(`/api/riko/finance/${path}`, {
          headers: token ? { "x-riko-token": token } : undefined,
        });
        const j = (await r.json()) as Envelope;
        if (!mounted) return;
        if (!r.ok || j.success === false) {
          setState({ data: null, loading: false, error: envelopeError(j, r.status) });
        } else {
          setState({ data: j.data as T, loading: false, error: null });
        }
      } catch (e) {
        if (mounted) setState({ data: null, loading: false, error: e instanceof Error ? e.message : "fetch failed" });
      }
    })();
    return () => {
      mounted = false;
    };
  }, [path]);

  return state;
}

/* ---------- row shapes for the wired RPCs (mirrors rpc-catalog OUT columns) ---------- */

export interface LiveCompanyRow {
  id: number;
  name: string;
}

/** The selected live company's real name, or undefined when live mode is
 *  off / still resolving. Mirrors the chat header's resolution so the
 *  header, chat, procedures and spawned jobs all name the SAME company —
 *  never the hardcoded mock default. Callers fall back to the mock
 *  context (COMPANY.shortName) only when this is undefined (mock build). */
export function useLiveCompanyName(): string | undefined {
  const live = useLiveMode() === true;
  const cid = useLiveCompany();
  const companies = useRpc<LiveCompanyRow>("get_user_companies", live ? {} : null);
  return live && companies.data
    ? companies.data.find((c) => c.id === cid)?.name
    : undefined;
}

export interface LedgerReceivableRow {
  party_name: string;
  ledger_group: string | null;
  outstanding_amount: number;
  contact_number: string | null;
}

export interface LedgerPayableRow {
  party_name: string;
  ledger_group: string | null;
  total_outstanding: number | null;
  outstanding_amount: number | null;
}

export interface PrioritizedPayableRow {
  vendor_name: string;
  total_payable: number;
  overdue_amount: number;
  days_overdue: number;
  urgency_score: number;
  payment_strategy: string;
}

export interface TopCustomerRow {
  party_name: string;
  total_sales: number;
  invoice_count: number;
  avg_invoice_value: number;
  last_sale_date: string | null;
}

export interface MonthlySalesRow {
  month_label: string;
  total_sales: number;
}

export interface StockItemRow {
  name: string;
  qty: number;
  rate: number | null;
  amount: number | null;
  hsn_code: string | null;
  stock_group_name: string | null;
  unit_name: string | null;
}

export interface CashBankRow {
  total_cash_bank: number;
  cash_in_hand: number;
  bank_accounts: number;
}

export interface PnlRow {
  total_revenue: number;
  total_cogs: number;
  gross_profit: number;
  gross_margin_percent: number;
  indirect_expenses: number;
  net_profit: number;
  net_margin_percent: number;
  revenue_transactions: number;
  opex_transactions: number;
}
