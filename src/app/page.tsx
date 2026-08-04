"use client";

import { useEffect, useRef, useState } from "react";
import { Sidebar, type TabId } from "@/components/layout/sidebar";
import { BottomNav } from "@/components/layout/bottom-nav";
import { MoreDrawer } from "@/components/layout/more-drawer";
import { RikoMark } from "@/components/ui/riko-mark";
import { CompanySwitcher } from "@/components/screens-shared/company-switcher";
import { SimulatedDataBanner } from "@/components/ui/simulated-data-banner";
import Dashboard from "@/components/screens/dashboard";
import { ChatScreen as Chat } from "@/components/screens/chat";
import Outstandings from "@/components/screens/outstandings";
import { DaybookScreen as DayBook } from "@/components/screens/daybook";
import { SalesScreen as Sales } from "@/components/screens/sales";
import { InventoryScreen as Inventory } from "@/components/screens/inventory";
import { ReportsScreen as Reports } from "@/components/screens/reports";
import { ClientsScreen as Clients } from "@/components/screens/clients";
import { GstScreen as Gst } from "@/components/screens/gst";
import { TdsScreen as Tds } from "@/components/screens/tds";
import { BankReconScreen as BankRecon } from "@/components/screens/bank-recon";
import { SettingsScreen as Settings } from "@/components/screens/settings";
import { TemplatesScreen as Templates } from "@/components/screens/templates";
import { UploadTemplatesScreen as UploadTemplates } from "@/components/screens/upload-templates";
import { EntriesScreen as Entries } from "@/components/screens/entries";
import { CreateEntryScreen as CreateEntry } from "@/components/screens/create-entry";
import { WorkScreen as Work } from "@/components/screens/work";
import { TodayScreen as Today } from "@/components/screens/today";
import { ICICIDeskScreen as ICICIDesk } from "@/components/screens/icici-rm";
import { AccessScreen as Access } from "@/components/screens/access";
import { DeliverablePreviewPane } from "@/components/work/deliverable-preview-pane";
import { BatchUploadTray } from "@/components/upload/batch-upload-tray";
import { FinancingLeadModal } from "@/components/banking/financing-lead-modal";
import { ToastHost } from "@/components/ui/toast-host";
import { ThemeToggle } from "@/components/theme-toggle";
// Language toggle hidden for now (see header below). Restore with the render.
// import { LanguageToggle } from "@/components/language-toggle";
import { RoleSwitcher } from "@/components/role-switcher";
import { useRbac } from "@/lib/rbac-context";
import { isTabVisible, SHOW_ROLE_SWITCHER, DEFAULT_LANDING_TAB, WIP_TABS_HIDDEN } from "@/lib/feature-flags";
import { useCompany } from "@/lib/company-context";
import { useAuth } from "@/lib/auth-context";
import { AuthScreen } from "@/components/auth/auth-screen";
import { ConnectorModal, ConnectorBanner, DashboardEmpty } from "@/components/auth/connector-onboarding";
import { ProfileMenu } from "@/components/auth/profile-menu";
import { useOnboardingGate } from "@/lib/onboarding";
import { CreditsScreen as Credits } from "@/components/screens/credits";
import { CreditBadge } from "@/components/credits/credit-badge";
import { TrialBadge } from "@/components/credits/trial-badge";
import { TrialBanner } from "@/components/credits/trial-banner";
import { TrialEndedModal } from "@/components/credits/trial-ended-modal";
import { PaymentCelebration } from "@/components/credits/payment-celebration";
import { ArrowLeft } from "lucide-react";

export default function Home() {
  const { user, loading: authLoading, signOut } = useAuth();
  const onboarding = useOnboardingGate(!!user);
  const [tab, setTab] = useState<TabId>(DEFAULT_LANDING_TAB as TabId);
  const [moreOpen, setMoreOpen] = useState(false);
  // Connector onboarding (client mode, not connected): the download modal
  // auto-opens on first render and can be closed; the top-bar warning persists
  // and reopens it. See useOnboardingGate / connector-onboarding.tsx.
  const [connectorOpen, setConnectorOpen] = useState(true);
  // Cross-tab chat handoff: any screen can dispatch a question into Chat.
  // Example: clicking a Causal Chain node on Dashboard opens Chat with
  // "Why am I losing money?" already sent.
  const [pendingChatQuestion, setPendingChatQuestion] = useState<string | null>(null);
  // When an insight card (or any caller) asks in "brain" mode, force the live
  // brain path so the question can never be hijacked into a canned procedure.
  const [pendingChatForceLive, setPendingChatForceLive] = useState(false);
  const askRiko = (q: string, opts?: { forceLive?: boolean }) => {
    setPendingChatQuestion(q);
    setPendingChatForceLive(opts?.forceLive ?? false);
    setTab("chat");
  };

  // Global deliverable-preview state. Previously lived inside WorkScreen
  // which meant chat / Today couldn't open the preview pane — they
  // weren't in the WorkScreen render tree. Lifted here so any surface
  // can fire `riko:open-deliverable` and the pane just opens.
  const [previewJobId, setPreviewJobId] = useState<string | null>(null);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  // Global BatchUploadTray state — Addendum F. Opens from any
  // surface via `riko:open-batch-tray` event (chat paperclip,
  // Today, Entries, etc).
  const [batchTrayOpen, setBatchTrayOpen] = useState(false);
  const { role, roleConfig } = useRbac();
  const { current: COMPANY, resetToDefault, isCustomSelection } = useCompany();

  /* Role-switch behavior: ALWAYS redirect to the new role's homeTab.
     Prior behavior only redirected if the current tab was forbidden —
     but that left users on tabs the role technically "can see" yet
     shouldn't be their landing page (e.g. Sales role has dashboard.view
     but lands on full CFO dashboard instead of their Sales home).
     Always-redirect makes "viewing as X" a clean point-in-time switch. */
  useEffect(() => {
    // Full dev: "viewing as X" jumps to X's homeTab. When the WIP set is
    // hidden (new.rikoai.in, or the dev box under the merge freeze) some
    // homeTabs (e.g. admin → Today) are hidden, so always land on the safe
    // default — Dashboard — at sign-in.
    const home = WIP_TABS_HIDDEN ? DEFAULT_LANDING_TAB : roleConfig.homeTab;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTab(home as TabId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role]);

  /* The WIP set is hidden in client mode AND on the dev box under the merge
     freeze (HIDE_WIP_TABS_ON_DEV). If any navigation path (riko:navigate, a
     role's homeTab, a deep link) lands on a hidden tab, bounce to the default
     landing (Dashboard) so nobody reaches a hidden screen. No-op only when the
     freeze is off in dev — isTabVisible is always true then. */
  useEffect(() => {
    if (!isTabVisible(tab)) setTab(DEFAULT_LANDING_TAB as TabId);
  }, [tab]);

  /* Listen for cross-screen navigation events (e.g. Day Book links to
     Entries, Bank Recon "Create matching entry" → Entries). Any screen
     can dispatch `window.dispatchEvent(new CustomEvent("riko:navigate",
     { detail: "<tabId>" }))` to jump tabs. */
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (typeof detail !== "string") return;
      // Skills merged into the Work / Library hub — redirect the legacy
      // "knowledge" route to Work and open its Skills sub-tab.
      if (detail === "knowledge") {
        setTab("work");
        window.setTimeout(
          () => window.dispatchEvent(new CustomEvent("riko:open-skills")),
          80,
        );
        return;
      }
      setTab(detail as TabId);
    };
    window.addEventListener("riko:navigate", handler as EventListener);
    return () => window.removeEventListener("riko:navigate", handler as EventListener);
  }, []);

  /* Deep link: an email / notification CTA can point at /?tab=<tabId> to land
     the user on a screen (e.g. the weekly "turn on Auto-Reminders" nudge links
     to /?tab=outstanding). Two effects because the user who clicks an email
     link is usually LOGGED OUT: we must not lose the target while they sign in.

     (1) Capture the target once on mount (before auth resolves) into a ref, and
         strip the param immediately so it's one-shot — a later refresh won't
         re-pin the tab. */
  const deepLinkTabRef = useRef<string | null>(null);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const target = params.get("tab");
    if (!target) return;
    deepLinkTabRef.current = target;
    params.delete("tab");
    const qs = params.toString();
    window.history.replaceState(
      null,
      "",
      window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash,
    );
  }, []);
  /* (2) Apply the captured target once the user is authenticated. Depends on
     user + role so it runs in the same commit as (and just after) the role-home
     effect above — the deep-linked tab therefore wins over the role default at
     sign-in. Cleared after applying so it lands exactly once. */
  useEffect(() => {
    if (!user) return;
    const target = deepLinkTabRef.current;
    if (!target) return;
    deepLinkTabRef.current = null;
    if (isTabVisible(target)) setTab(target as TabId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, role]);

  /* riko:ask-riko — any screen can fire this with a question string;
     we push it into chat and switch tabs. Mirrors askRiko() but works
     across the global event bus for components that don't have the
     callback wired through props (e.g. JobDetail's Re-run button). */
  useEffect(() => {
    const handler = (e: Event) => {
      // Back-compat: most callers fire a bare question string. Insight cards
      // fire { ask, mode } so a data card forces the brain (mode === "brain").
      const d = (e as CustomEvent<string | { ask: string; mode?: "brain" | "procedure" }>).detail;
      if (typeof d === "string") {
        askRiko(d);
      } else if (d && typeof d.ask === "string") {
        askRiko(d.ask, { forceLive: d.mode === "brain" });
      }
    };
    window.addEventListener("riko:ask-riko", handler as EventListener);
    return () => window.removeEventListener("riko:ask-riko", handler as EventListener);
  }, []);

  /* riko:open-deliverable — any surface (chat, Today, Work, Files)
     can fire { jobId, deliverableKey } to slide the preview pane in.
     The pane is mounted globally below so it doesn't depend on
     WorkScreen being in the render tree. */
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ jobId: string; deliverableKey: string }>).detail;
      if (detail && typeof detail.jobId === "string" && typeof detail.deliverableKey === "string") {
        setPreviewJobId(detail.jobId);
        setPreviewKey(detail.deliverableKey);
      }
    };
    window.addEventListener("riko:open-deliverable", handler as EventListener);
    return () =>
      window.removeEventListener("riko:open-deliverable", handler as EventListener);
  }, []);

  /* riko:open-batch-tray — fired from chat paperclip multi-file flow
     OR from Today / Entries "Drop files" buttons. Opens the global
     BatchUploadTray modal. */
  useEffect(() => {
    const handler = () => setBatchTrayOpen(true);
    window.addEventListener("riko:open-batch-tray", handler);
    return () => window.removeEventListener("riko:open-batch-tray", handler);
  }, []);

  /* BottomNav owns its own role-aware tab picking (via pickBottomTabs).
     Every id it emits is already a valid TabId — no need for a lookup
     map here. */
  const handleBottomNav = (id: string) => {
    setTab(id as TabId);
  };

  // Auth gate — no session → the login/signup screen (the old app's
  // gate + demo bypass). All hooks above run unconditionally first.
  if (authLoading) return <div className="min-h-[100dvh]" style={{ background: "var(--bg-primary)" }} />;
  if (!user) return <AuthScreen />;
  // Self-serve onboarding gate (client mode): a signed-in user with no
  // connected company sees "Connect your Tally", not the shared demo books.
  if (onboarding.loading) return <div className="min-h-[100dvh]" style={{ background: "var(--bg-primary)" }} />;
  // Client mode, signed in, no connected company → the app shell loads with an
  // EMPTY dashboard (never demo books), a persistent connector warning bar, and
  // an auto-opening, closeable connector-download modal. (Dev box: always false.)
  const notConnected = onboarding.showOnboarding;
  const firstName = (user.fullName || "").trim().split(/\s+/)[0];

  return (
    <div className="flex app-h-screen overflow-hidden">
      <Sidebar activeTab={tab} onTabChange={(id) => setTab(id as TabId)} />

      <main className="flex-1 flex flex-col min-h-0 overflow-hidden md:pl-[72px]">
        <header
          className="sticky top-0 z-40 flex-shrink-0 flex items-center justify-between px-4 py-3 backdrop-blur-lg md:px-6"
          style={{
            background: "color-mix(in srgb, var(--bg-secondary) 80%, transparent)",
            borderBottom: "1px solid var(--border)",
          }}
        >
          {/* min-w-0 + flex-1 left, shrink-0 right: the company name
              truncates instead of pushing EN/theme off the screen edge. */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            {isCustomSelection && (
              <button
                onClick={() => { resetToDefault(); setTab("clients"); }}
                className="flex items-center gap-1 text-[12px] font-semibold px-2 py-1 rounded-md cursor-pointer transition-colors"
                style={{
                  background: "color-mix(in srgb, var(--purple) 15%, transparent)",
                  color: "var(--purple)",
                  border: "1px solid color-mix(in srgb, var(--purple) 30%, transparent)",
                }}
                title="Back to client portfolio"
              >
                <ArrowLeft size={12} />
                Portfolio
              </button>
            )}
            <div className="flex md:hidden items-center justify-center" style={{ color: "var(--text-1)" }}>
              <RikoMark size={28} mode="idle" />
            </div>
            {/* Live mode: the header IS the company switcher (the one
                control kept when the LiveAwsPanel strip was retired);
                mock mode keeps the static demo identity. */}
            {notConnected ? (
              <div>
                <h1
                  className="text-base md:text-lg font-bold leading-tight tracking-tight"
                  style={{ color: "var(--text-1)" }}
                >
                  {firstName ? `${firstName}'s workspace` : "Your workspace"}
                </h1>
                <p className="text-[12px] md:text-[12px] mt-0.5" style={{ color: "#F59E0B" }}>
                  Tally not connected
                </p>
              </div>
            ) : (
              <CompanySwitcher
                fallback={
                  <div>
                    <h1
                      className="text-base md:text-lg font-bold leading-tight tracking-tight"
                      style={{ color: "var(--text-1)" }}
                    >
                      {COMPANY.shortName}
                    </h1>
                    <p className="text-[12px] md:text-[12px] mt-0.5" style={{ color: "var(--text-4)" }}>
                      Tally · read-only
                    </p>
                  </div>
                }
              />
            )}
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
            {/* Connected status — the marketing system's pulsing live dot,
                carrying the honesty line: connected, and read-only. */}
            {!notConnected && (
              <span
                className="hidden md:inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-semibold"
                style={{
                  background: "color-mix(in srgb, var(--green) 8%, transparent)",
                  color: "var(--green)",
                  border: "1px solid color-mix(in srgb, var(--green) 25%, transparent)",
                }}
              >
                <span className="riko-live-dot" />
                Tally · read-only
              </span>
            )}
            <TrialBadge />
            <CreditBadge />
            {SHOW_ROLE_SWITCHER && <RoleSwitcher />}
            {/* Language toggle hidden for now — i18n only covers ~18 strings
                in 3 components; restore when real Hindi/Hinglish coverage lands.
                <LanguageToggle /> */}
            <div className="md:hidden">
              <ThemeToggle />
            </div>
            {/* Profile — edit name/phone (email read-only) + sign out. */}
            <ProfileMenu />
          </div>
        </header>

        <TrialBanner />
        {notConnected ? <ConnectorBanner onOpen={() => setConnectorOpen(true)} /> : <SimulatedDataBanner />}

        {/* Chat owns the full height below the header so its composer
            pins to the bottom (Ramp / Claude style). Every other screen
            keeps the padded, vertically-scrolling content area. */}
        {notConnected ? (
          <div className="flex-1 min-h-0 overflow-y-auto pb-[calc(60px+max(env(safe-area-inset-bottom,0px),8px))] md:pb-0">
            <div className="p-4 md:p-6">
              <DashboardEmpty onConnect={() => setConnectorOpen(true)} fullName={user.fullName} />
            </div>
          </div>
        ) : tab === "chat" ? (
          <div className="flex flex-1 min-h-0">
            <Chat
              initialQuestion={pendingChatQuestion}
              initialForceLive={pendingChatForceLive}
              onQuestionConsumed={() => {
                setPendingChatQuestion(null);
                setPendingChatForceLive(false);
              }}
              onOpenTab={(id) => setTab(id as TabId)}
            />
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto pb-[calc(60px+max(env(safe-area-inset-bottom,0px),8px))] md:pb-0">
            <div className="p-4 md:p-6">
              {tab === "today" && <Today onAskRiko={askRiko} />}
              {tab === "dashboard" && <Dashboard onAskRiko={askRiko} />}
              {tab === "work" && <Work />}
              {tab === "clients" && <Clients />}
              {tab === "icici" && <ICICIDesk />}
              {tab === "gst" && <Gst />}
              {tab === "tds" && <Tds />}
              {tab === "bankrecon" && <BankRecon />}
              {tab === "outstanding" && <Outstandings />}
              {tab === "entries" && <Entries />}
              {tab === "create-entry" && <CreateEntry />}
              {tab === "daybook" && <DayBook />}
              {tab === "sales" && <Sales />}
              {tab === "inventory" && <Inventory />}
              {tab === "reports" && <Reports />}
              {tab === "settings" && <Settings />}
              {tab === "access" && <Access />}
              {tab === "templates" && <Templates />}
              {tab === "upload-templates" && <UploadTemplates />}
              {tab === "credits" && <Credits />}
            </div>
          </div>
        )}
      </main>

      <BottomNav
        activeTab={tab}
        onTabChange={handleBottomNav}
        onOpenMore={() => setMoreOpen(true)}
      />

      <MoreDrawer
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        activeTab={tab}
        onTabChange={(id) => setTab(id as TabId)}
      />

      {/* Global deliverable preview pane. Lives here so chat / Today /
          Files / Work can all open it via the `riko:open-deliverable`
          event. Stays mounted; only opens when both ids are non-null. */}
      <DeliverablePreviewPane
        jobId={previewJobId}
        deliverableKey={previewKey}
        onClose={() => {
          setPreviewJobId(null);
          setPreviewKey(null);
        }}
      />

      {/* Global batch-upload tray — Addendum F. Any surface fires
          riko:open-batch-tray and this opens. */}
      <BatchUploadTray
        open={batchTrayOpen}
        onClose={() => setBatchTrayOpen(false)}
      />

      {/* Global ICICI bill-discounting lead modal — opened from the chat
          financing offer card via the `riko:open-financing-lead` event. */}
      <FinancingLeadModal />

      {/* Connector onboarding modal — client mode, not connected. Auto-opens
          on first render; closeable; the top-bar ConnectorBanner reopens it. */}
      {notConnected && (
        <ConnectorModal
          open={connectorOpen}
          onClose={() => setConnectorOpen(false)}
          fullName={user.fullName}
          email={user.email}
          onSignOut={signOut}
        />
      )}

      {/* Full-screen paywall the moment a trial lapses (get_subscription_status
          is_locked). Blocks the app until the user upgrades (Yearly Razorpay
          checkout) or signs out. */}
      <TrialEndedModal />

      {/* Payment-success confetti — global so it fires from the Credits switch,
          the trial banner AND the trial-ended modal alike. */}
      <PaymentCelebration />

      {/* Global toast host — renders every `riko:toast` event (save to
          Drive, post to Tally, skill edits, …). */}
      <ToastHost />

      {/* No app-wide challenge-claim popup: rewards are claimed from the
          Credits screen, not by a modal that interrupts whatever the user is
          doing. (Removed with challenge-claim-watcher/-modal.) */}
    </div>
  );
}
