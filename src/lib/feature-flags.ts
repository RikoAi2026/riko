/* ═══════════════════════════════════════════════════════════════
   Riko environment mode + client-facing feature gating.

   ONE codebase, TWO deployments:
   - The DEV box (and local) run RIKO_MODE="dev" → every feature visible,
     WIP included. This is the development playground.
   - The CLIENT box runs RIKO_MODE="client" → not-yet-ready features are
     hidden, so a prospect/early-access client sees only the polished set.

   The mode is baked at build time from NEXT_PUBLIC_RIKO_MODE (so it reaches
   client components). The client EC2 box is built with
   `NEXT_PUBLIC_RIKO_MODE=client npm run build`; dev/local omit it → "dev".

   To graduate a feature from hidden → visible on the client box: delete its
   id from CLIENT_HIDDEN_TABS below and redeploy the client bundle. To hide a
   new WIP feature from clients: add its tab id. That one list is the whole
   control surface — no code fork, no divergent branch.

   NOTE: this gates VISIBILITY only. Data is unchanged for now (both boxes read
   the same dev/demo backend). When per-client data tenancy (Stage B) lands,
   RIKO_MODE is also where the data plane can be switched ("demo now, real
   later").
   ═══════════════════════════════════════════════════════════════ */

export type RikoMode = "dev" | "client";

/** Build-time mode. NEXT_PUBLIC_ so it inlines into the client bundle. */
export const RIKO_MODE: RikoMode =
  process.env.NEXT_PUBLIC_RIKO_MODE === "client" ? "client" : "dev";

export const IS_CLIENT_MODE = RIKO_MODE === "client";

/* ─────────────────────────────────────────────────────────────────
   Agentic chat card (riko-agent). Default ON in dev mode, OFF in client mode
   (docs/features/chat.md): the dev box and local get the agentic chat with no
   build-env change, and the client box can never inherit it by accident — the
   master cutover flips client mode on deliberately (integration doc I10).

   NEXT_PUBLIC_AGENT_CHAT overrides either way: "1" forces on, "0" forces off.

   ⚠️ This is a BUILD-TIME value (NEXT_PUBLIC_* inlines into the client bundle),
   so it is NOT the rollback path — flipping it needs a full rebuild + redeploy.
   The runtime kill switch is AGENT_CHAT_DISABLED, read server-side by
   /api/agent/runs; setting it + `systemctl restart riko` reverts to the legacy
   RikoBrainCard in seconds (D2). Requires the riko-agent service reachable via
   /api/agent/runs.
   ───────────────────────────────────────────────────────────────── */
const AGENT_CHAT_OVERRIDE = process.env.NEXT_PUBLIC_AGENT_CHAT;
export const AGENT_CHAT_ENABLED =
  AGENT_CHAT_OVERRIDE === "1" ? true : AGENT_CHAT_OVERRIDE === "0" ? false : !IS_CLIENT_MODE;

/* ─────────────────────────────────────────────────────────────────
   The hide-list — tab ids hidden from clients (RIKO_MODE="client").
   Tab ids match sidebar.tsx navGroups. PROPOSED DEFAULT — adjust freely;
   this is the single knob for what clients can and can't see.

   Shown to clients by default (polished / live-wired / core story):
     dashboard · chat · outstanding · inventory · daybook · sales · settings
     (today/work/gst/reports/entries hidden — not ready yet)
   ───────────────────────────────────────────────────────────────── */
export const CLIENT_HIDDEN_TABS: ReadonlySet<string> = new Set<string>([
  "today",            // morning-brief surface — not complete yet (client lands on Dashboard)
  "work",             // Procedures / Jobs / Skills hub — not complete yet
  "gst",              // GST agent — not complete yet
  // "reports" is client-visible: the full Reports screen (all report types)
  // is shown to clients — the RPCs it needs are all on the prod gateway.
  "entries",          // voucher entry + maker-checker queue — WIP, kept on dev only
  "create-entry",     // Create Entry (voucher/ledger/group/stock creation → push-to-tally) — WIP, dev only
  "upload-templates", // "Imports" — OCR/batch-import pipeline still WIP (live OCR is debug-only)
  "icici",            // "ICICI Desk" — bank-partner-specific demo scenario, not general-client
  "tds",              // mock-heavy compliance — not live-wired yet
  "bankrecon",        // mock-heavy reconciliation — not live-wired yet
  "clients",          // CA-firm portfolio — different persona (SMB clients don't need it)
  "templates",        // "Messages" — comms template catalog, still mock
  "cfo",              // CFO Desk — flagship advisory surface, dev-first until verified
  "access",           // RBAC admin (Roles / Team / Customer Assignment) — backend in shadow, dev-only until enforced
]);

/* ─────────────────────────────────────────────────────────────────
   TEMPORARY merge freeze (2026-06-18, user directive). While we merge
   dev features INTO new.rikoai.in, the DEV box shows the SAME product
   surface as new.rikoai.in — i.e. it ALSO hides the CLIENT_HIDDEN_TABS
   WIP set. This is PRODUCT-TAB visibility only: every dev-only DIAGNOSTIC
   stays on dev — the "Why this answer" chat trace, the get_* function
   names, the /debug/* routes, and the /admin console — because those gate
   on IS_CLIENT_MODE / debugRoutesVisible(), NOT on this flag (RIKO_MODE is
   still "dev"). To restore dev's full feature surface later, flip this one
   line back to false (then rebuild + redeploy the dev box).
   ───────────────────────────────────────────────────────────────── */
// Per-box, build-time override. Default TRUE keeps the merge-freeze surface on
// dev.rikoai.in (13.204.168.132). The features/experiment box 3.6.36.123 is built
// with NEXT_PUBLIC_HIDE_WIP_TABS=false so it shows the FULL WIP surface. (Client
// box is governed by IS_CLIENT_MODE, not this flag.)
export const HIDE_WIP_TABS_ON_DEV = process.env.NEXT_PUBLIC_HIDE_WIP_TABS !== "false";

/** Are the CLIENT_HIDDEN_TABS hidden in THIS build right now? Always in
 *  client mode; on the dev box only while the merge freeze above is on.
 *  Drives BOTH tab visibility AND the lean (grouped, no "More") nav layout,
 *  so a frozen dev box mirrors new.rikoai.in's product surface. */
export const WIP_TABS_HIDDEN: boolean =
  IS_CLIENT_MODE || (RIKO_MODE === "dev" && HIDE_WIP_TABS_ON_DEV);

/* ─────────────────────────────────────────────────────────────────
   WIP tabs explicitly re-enabled on the DEV box (dev.rikoai.in) for review,
   even while the merge freeze (HIDE_WIP_TABS_ON_DEV) is on. This surfaces a
   specific WIP feature for dev without lifting the whole freeze and WITHOUT
   exposing it to clients — these stay in CLIENT_HIDDEN_TABS, so the client
   box (IS_CLIENT_MODE) still hides them. To graduate one to clients later,
   move it out of CLIENT_HIDDEN_TABS instead.
   ───────────────────────────────────────────────────────────────── */
export const DEV_VISIBLE_WIP_TABS: ReadonlySet<string> = new Set<string>([
  // "reports" graduated to clients (removed from CLIENT_HIDDEN_TABS).
  "create-entry", // push-to-tally voucher creation — reviewable on dev, hidden from clients
  "access",       // RBAC admin — backend is applied on dev (migrations 003/004, gateway
                  // enforcement behind RBAC_ENFORCE, currently off). Reviewable on dev;
                  // stays in CLIENT_HIDDEN_TABS so the client box keeps hiding it.
]);

/** Is a nav tab / screen visible right now? Tabs outside the WIP set are
 *  always visible; the CLIENT_HIDDEN_TABS WIP set is hidden whenever
 *  WIP_TABS_HIDDEN is true (client, or dev under the merge freeze) — except
 *  for tabs in DEV_VISIBLE_WIP_TABS, which are shown on the dev box (not client). */
export function isTabVisible(id: string): boolean {
  if (!CLIENT_HIDDEN_TABS.has(id)) return true;
  // Dev box only: let explicitly re-enabled WIP tabs through even under the freeze.
  if (!IS_CLIENT_MODE && DEV_VISIBLE_WIP_TABS.has(id)) return true;
  return !WIP_TABS_HIDDEN;
}

/** Where the app lands after sign-in, and the safe bounce target when a
 *  navigation hits a hidden tab. "today" is itself a WIP tab, so whenever
 *  the WIP set is hidden (client, or dev under the merge freeze) land on
 *  Dashboard; otherwise (full dev) keep Today. */
export const DEFAULT_LANDING_TAB = WIP_TABS_HIDDEN ? "dashboard" : "today";

/** Internal /debug/* routes (brain, ocr, validate) are dev-only — never client. */
export function debugRoutesVisible(): boolean {
  return RIKO_MODE === "dev";
}

/** In client mode the role switcher is hidden and the role is locked to the
 *  founder/admin view (clients shouldn't see the dev role-impersonation tool). */
export const SHOW_ROLE_SWITCHER = RIKO_MODE === "dev";

/* ─────────────────────────────────────────────────────────────────
   Function-name / internal-source redaction.

   We don't expose our RPC/function names (get_*), planner internals, or the
   AWS data-plane path to customers. These are DEV-ONLY provenance details. On
   the client box they're stripped; the customer-facing trust signal ("read
   live from your Tally · read-only", "every figure traced") stays.
   ───────────────────────────────────────────────────────────────── */

/** Drop a function-name / internal citation in client mode. Pass the WHOLE
 *  suffix INCLUDING its leading separator so it collapses cleanly:
 *  `Sales by month{fnCite(" · get_party_sales_by_month")}` →
 *  dev: "Sales by month · get_party_sales_by_month"; client: "Sales by month". */
export const fnCite = (text: string): string => (IS_CLIENT_MODE ? "" : text);

/** Pick a dev vs client variant — use when the client needs a plain-English
 *  replacement (keeps trust without naming internals) rather than nothing. */
export function clientSafe<T>(dev: T, client: T): T {
  return IS_CLIENT_MODE ? client : dev;
}
