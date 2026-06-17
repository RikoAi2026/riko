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
  "reports",          // MIS / report templates — not complete yet
  "entries",          // voucher entry + maker-checker queue — WIP, kept on dev only
  "upload-templates", // "Imports" — OCR/batch-import pipeline still WIP (live OCR is debug-only)
  "icici",            // "ICICI Desk" — bank-partner-specific demo scenario, not general-client
  "tds",              // mock-heavy compliance — not live-wired yet
  "bankrecon",        // mock-heavy reconciliation — not live-wired yet
  "clients",          // CA-firm portfolio — different persona (SMB clients don't need it)
  "templates",        // "Messages" — comms template catalog, still mock
  "cfo",              // CFO Desk — flagship advisory surface, dev-first until verified
  "access",           // RBAC admin (Roles / Team / Customer Assignment) — backend in shadow, dev-only until enforced
  "admin",            // internal Riko-staff admin console (platform ops + RAG) — dev-box only
]);

/** Is a nav tab / screen visible in the current mode? Dev mode shows all. */
export function isTabVisible(id: string): boolean {
  return RIKO_MODE === "dev" || !CLIENT_HIDDEN_TABS.has(id);
}

/** Where the app lands after sign-in, and the safe bounce target when a
 *  navigation hits a hidden tab. Client mode lands on Dashboard (Today is
 *  hidden there); dev keeps Today. */
export const DEFAULT_LANDING_TAB = IS_CLIENT_MODE ? "dashboard" : "today";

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
