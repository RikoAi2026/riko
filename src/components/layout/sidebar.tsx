"use client";

import { useEffect, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  LayoutDashboard,
  MessageSquare,
  ArrowDownToLine,
  BookOpen,
  TrendingUp,
  Package,
  FileText,
  Users,
  Landmark,
  Receipt,
  Building,
  Banknote,
  Settings,
  FileSpreadsheet,
  Workflow,
  Sun,
  Send,
  Upload,
  Coins,
  Gauge,
  ShieldCheck,
  Shield,
  MoreHorizontal,
} from "lucide-react";
import { ThemeToggle } from "../theme-toggle";
import { RikoMark } from "@/components/ui/riko-mark";
import { useRbac } from "@/lib/rbac-context";
import { usePlatformAdmin } from "@/lib/platform-admin";
import { ENTRIES } from "@/lib/data";
import { canApproveAmount, canEntryAction } from "@/lib/rbac";
import { isTabVisible, IS_CLIENT_MODE } from "@/lib/feature-flags";

type NavItem = { id: string; label: string; icon: LucideIcon };

/*
 * Grouped navigation — a subtle separator appears between groups.
 */
const navGroups: NavItem[][] = [
  // Home
  [
    { id: "today", label: "Today", icon: Sun },
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    { id: "chat", label: "Chat", icon: MessageSquare },
    { id: "work", label: "Work", icon: Workflow },
  ],
  // Operations
  [
    { id: "entries", label: "Entries", icon: FileSpreadsheet },
    { id: "outstanding", label: "Outstanding", icon: ArrowDownToLine },
    { id: "inventory", label: "Inventory", icon: Package },
    { id: "daybook", label: "Day Book", icon: BookOpen },
  ],
  // Analysis
  [
    { id: "cfo", label: "CFO", icon: Gauge },
    { id: "sales", label: "Sales", icon: TrendingUp },
    { id: "reports", label: "Reports", icon: FileText },
  ],
  // Compliance
  [
    { id: "gst", label: "GST", icon: Landmark },
    { id: "tds", label: "TDS", icon: Receipt },
    { id: "bankrecon", label: "Bank Recon", icon: Building },
  ],
  // CA + Banking
  [
    { id: "clients", label: "Clients", icon: Users },
    { id: "icici", label: "ICICI Desk", icon: Banknote },
  ],
  // Admin
  [
    { id: "admin", label: "Admin", icon: Shield },
    { id: "templates", label: "Messages", icon: Send },
    { id: "upload-templates", label: "Imports", icon: Upload },
    { id: "access", label: "Access", icon: ShieldCheck },
    { id: "settings", label: "Settings", icon: Settings },
  ],
];

const navItems: readonly NavItem[] = navGroups.flat();

export type TabId = (typeof navItems)[number]["id"];

/* The short, always-visible primary rail. Everything else collapses
   under "More" so the first impression is ~5 doors, not 18 — the
   desktop mirror of the mobile bottom-nav's 4+More model.

   Client mode (new.rikoai.in) leads with Dashboard (the sign-in landing)
   and drops the tabs hidden there (today / work / icici); dev keeps the
   full developer rail. */
const PRIMARY_IDS: readonly string[] = IS_CLIENT_MODE
  ? ["dashboard", "chat", "entries", "outstanding"]
  : ["today", "chat", "work", "cfo", "entries", "outstanding", "icici"];

interface SidebarProps {
  activeTab: string;
  onTabChange: (tab: string) => void;
}

export function Sidebar({ activeTab, onTabChange }: SidebarProps) {
  const { canSee, role, roleConfig } = useRbac();
  const { isPlatformAdmin } = usePlatformAdmin();
  /* The Admin console is platform-staff-gated (not RBAC-module gated):
     show it only to platform admins; every other tab uses canSee. */
  const canShow = (id: string) => (id === "admin" ? isPlatformAdmin : canSee(id));

  /* Count of entries pending my approval — drives the red Entries badge. */
  const pendingApprovalCount = ENTRIES.filter(
    (e) =>
      e.state === "pending" &&
      canApproveAmount(role, e.amount) &&
      canEntryAction(role, e.type, "approve") &&
      e.createdByRole !== role,
  ).length;

  /* Every visible section, grouped + RBAC-filtered. Client mode
     (new.rikoai.in) renders these directly — no "More" collapse. */
  const visibleGroups = navGroups
    .map((g) => g.filter((n) => canShow(n.id) && isTabVisible(n.id)))
    .filter((g) => g.length > 0);

  /* Primary rail — the short, calm, always-visible set (dev only). */
  const primaryItems = IS_CLIENT_MODE
    ? []
    : PRIMARY_IDS.map((id) => navItems.find((n) => n.id === id)).filter(
        (n): n is NavItem => !!n && canShow(n.id) && isTabVisible(n.id),
      );

  /* More — everything else, still grouped + RBAC-filtered. Empty in
     client mode, where every section already shows above. */
  const moreGroups = IS_CLIENT_MODE
    ? []
    : navGroups
        .map((g) =>
          g.filter(
            (n) =>
              !(PRIMARY_IDS as readonly string[]).includes(n.id) && canShow(n.id) && isTabVisible(n.id),
          ),
        )
        .filter((g) => g.length > 0);
  const moreIds = new Set(moreGroups.flat().map((n) => n.id));

  const [moreExpanded, setMoreExpanded] = useState(false);
  /* Auto-open More whenever the active screen lives there, so users
     never lose track of where they are (e.g. the sales role lands on
     "sales", which sits in More). */
  useEffect(() => {
    if (moreIds.has(activeTab)) setMoreExpanded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const renderItem = ({ id, label, icon: Icon }: NavItem) => {
    const active = activeTab === id;
    return (
      <button
        key={id}
        onClick={() => onTabChange(id)}
        className="relative flex flex-col items-center justify-center w-full py-1.5 rounded-lg transition-colors cursor-pointer"
        style={{
          background: active
            ? "color-mix(in srgb, var(--green) 15%, transparent)"
            : "transparent",
        }}
        title={label}
        onMouseEnter={(e) => {
          if (!active)
            (e.currentTarget as HTMLElement).style.background =
              "var(--bg-hover)";
        }}
        onMouseLeave={(e) => {
          if (!active)
            (e.currentTarget as HTMLElement).style.background = "transparent";
        }}
      >
        {active && (
          <div
            className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-6 rounded-r"
            style={{ background: "var(--green)" }}
          />
        )}
        <div className="relative">
          <Icon
            size={20}
            style={{ color: active ? "var(--green)" : "var(--text-3)" }}
          />
          {id === "entries" && pendingApprovalCount > 0 && (
            <span
              className="absolute -top-1.5 -right-2 min-w-[16px] h-[16px] px-1 rounded-full flex items-center justify-center text-[9px] font-bold"
              style={{
                background: "var(--red)",
                color: "white",
                fontFamily: "'Space Grotesk', sans-serif",
              }}
              aria-label={`${pendingApprovalCount} entries pending your approval`}
            >
              {pendingApprovalCount}
            </span>
          )}
        </div>
        <span
          className="text-[9.5px] mt-0.5 leading-none font-medium"
          style={{ color: active ? "var(--green)" : "var(--text-4)" }}
        >
          {label}
        </span>
      </button>
    );
  };

  return (
    <aside
      className="hidden md:flex flex-col items-center pt-3 pb-2 fixed left-0 top-0 h-full z-40 min-h-0"
      style={{
        width: 72,
        background: "var(--bg-secondary)",
        borderRight: "1px solid var(--border)",
      }}
    >
      {/* Brand mark — animated orbital mascot per Brand Manual section
          02. Replaces the previous "R" letter so the brand has a
          living presence in the chrome, not just a gradient square. */}
      <div className="mb-3 flex-shrink-0">
        <RikoMark size={32} mode="idle" />
      </div>

      {/* Nav items — scrollable when the list outgrows the viewport
          (iPad landscape ~768px, 13" laptops, browser zoom > 100%).
          Hidden scrollbar so the 72px rail stays visually clean. */}
      <nav
        className="flex-1 min-h-0 flex flex-col items-center gap-0.5 w-full px-2 overflow-y-auto"
        style={{
          scrollbarWidth: "none",
          msOverflowStyle: "none",
        }}
      >
        <style>{`nav::-webkit-scrollbar { display: none; }`}</style>
        {/* Client mode (new.rikoai.in) — every section visible,
            grouped with separators, no "More" collapse. */}
        {IS_CLIENT_MODE &&
          visibleGroups.map((group, gi) => (
            <div
              key={gi}
              className="w-full flex flex-col items-center gap-0.5"
            >
              {group.map(renderItem)}
              {gi < visibleGroups.length - 1 && (
                <div
                  className="my-1"
                  style={{ width: "70%", height: 1, background: "var(--border)" }}
                  aria-hidden
                />
              )}
            </div>
          ))}

        {/* Primary rail — short + calm (dev) */}
        {!IS_CLIENT_MODE && (
          <div className="w-full flex flex-col items-center gap-0.5">
            {primaryItems.map(renderItem)}
          </div>
        )}

        {/* More — everything else, one tap away (dev) */}
        {moreGroups.length > 0 && (
          <>
            <div
              className="my-1"
              style={{ width: "70%", height: 1, background: "var(--border)" }}
              aria-hidden
            />
            <button
              onClick={() => setMoreExpanded((v) => !v)}
              className="flex flex-col items-center justify-center w-full py-1.5 rounded-lg transition-colors cursor-pointer"
              style={{ background: "transparent" }}
              title={moreExpanded ? "Show fewer sections" : "More sections"}
              aria-expanded={moreExpanded}
              onMouseEnter={(e) =>
                ((e.currentTarget as HTMLElement).style.background =
                  "var(--bg-hover)")
              }
              onMouseLeave={(e) =>
                ((e.currentTarget as HTMLElement).style.background =
                  "transparent")
              }
            >
              <MoreHorizontal size={20} style={{ color: "var(--text-3)" }} />
              <span
                className="text-[9.5px] mt-0.5 leading-none font-medium"
                style={{ color: "var(--text-4)" }}
              >
                {moreExpanded ? "Less" : "More"}
              </span>
            </button>
            {moreExpanded &&
              moreGroups.map((group, gi) => (
                <div
                  key={gi}
                  className="w-full flex flex-col items-center gap-0.5"
                >
                  {group.map(renderItem)}
                  {gi < moreGroups.length - 1 && (
                    <div
                      className="my-1"
                      style={{
                        width: "70%",
                        height: 1,
                        background: "var(--border)",
                      }}
                      aria-hidden
                    />
                  )}
                </div>
              ))}
          </>
        )}
      </nav>

      {/* Role badge — anchored at bottom, never scrolls with the nav */}
      <div className="flex flex-col items-center gap-1.5 flex-shrink-0 pt-2">
        <span
          className="flex items-center justify-center rounded-full text-[12px] leading-none cursor-help transition-transform hover:scale-110"
          style={{
            width: 24,
            height: 24,
            background: `color-mix(in srgb, ${roleConfig.color} 15%, transparent)`,
            border: `1px solid color-mix(in srgb, ${roleConfig.color} 35%, transparent)`,
          }}
          title={`Viewing as ${roleConfig.name}`}
          aria-label={`Current role: ${roleConfig.name}`}
          data-role={role}
        >
          {roleConfig.icon}
        </span>
        {/* Theme toggle at bottom */}
        <div className="pt-1">
          <ThemeToggle />
        </div>
      </div>
    </aside>
  );
}
