"use client";

/* ═══════════════════════════════════════════════════════════════
   ChatContextStrip — the "Riko knows this company + remembers"
   signal above the chat thread. A compact company line + a
   "What Riko remembers" popover.

   In LIVE mode the popover pulls REAL facts from the same gateway
   RPCs the rest of the app uses (revenue, receivable parties, top
   debtor, SKU count) — no invented numbers, and it honestly omits
   what isn't tracked live (recent activity, CC/OD limits). When live
   mode is off (the static Vercel demo) it falls back to a clearly
   labelled illustrative card. Fetches lazily — only when opened.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { Brain, ChevronDown, Building2, History } from "lucide-react";
import { useCompany } from "@/lib/company-context";
import { useLiveMode, useLiveCompany, useRpc, type LiveCompanyRow } from "@/lib/live-data";
import { useDashboardData } from "@/lib/dashboard-live";
import { useInventoryData } from "@/lib/inventory-live";

interface MemorySection {
  label: string;
  items: string[];
}

function fmtCr(n: number): string {
  const s = n < 0 ? "−" : "";
  const a = Math.abs(n);
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(2)}Cr`;
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(2)}L`;
  return `${s}₹${Math.round(a).toLocaleString("en-IN")}`;
}

/** "2024-04-01" → "Apr'24" */
function shortDate(iso: string): string {
  const m = iso?.match(/^(\d{4})-(\d{2})/);
  if (!m) return iso ?? "";
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1];
  return `${mon}'${m[1].slice(2)}`;
}

function SectionList({ sections, footer }: { sections: MemorySection[]; footer: string }) {
  return (
    <>
      <div className="flex flex-col gap-2.5">
        {sections.map((sec) => (
          <div key={sec.label}>
            <div
              className="text-[12px] font-semibold uppercase tracking-wider mb-1"
              style={{ color: "var(--text-4)" }}
            >
              {sec.label}
            </div>
            <ul className="flex flex-col gap-0.5">
              {sec.items.map((it, i) => (
                <li key={i} className="text-[12px] leading-snug" style={{ color: "var(--text-2)" }}>
                  {it}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="text-[12px] mt-2.5 pt-2" style={{ color: "var(--text-4)", borderTop: "1px solid var(--border)" }}>
        {footer}
      </p>
    </>
  );
}

/** The popover body — mounted only when the popover is open, so the
 *  live RPCs fire lazily (and hit the dashboard cache if already warm). */
function MemoryBody({ companyShort, companyFy }: { companyShort: string; companyFy: string }) {
  const live = useLiveMode();
  const dash = useDashboardData();
  const inv = useInventoryData();

  // Live mode still resolving → brief loading state (no fabricated memory).
  if (live === null) {
    return (
      <div className="flex items-center gap-2 py-3">
        <span
          className="inline-block w-3 h-3 rounded-full border-2 border-t-transparent animate-spin"
          style={{ borderColor: "var(--green)", borderTopColor: "transparent" }}
        />
        <span className="text-[12px]" style={{ color: "var(--text-3)" }}>
          Checking your live books…
        </span>
      </div>
    );
  }
  // Live mode OFF → no fabricated memory; invite connecting real books.
  if (!live) {
    return (
      <SectionList
        sections={[
          { label: "Prefers", items: ["Hinglish nudges · WhatsApp reminders", "Amounts in lakhs / crores"] },
        ]}
        footer="Connect your Tally + GST books and Riko will show what it knows about your business here."
      />
    );
  }

  const d = dash.data;
  const sections: MemorySection[] = [];

  // Profile — name is in the title; FY + revenue/net come from the books.
  // Neutral descriptor (the live company isn't necessarily D2C/skincare).
  const profile: string[] = [`Tally + GST books · ${companyFy}`];
  if (d) {
    const win = `${shortDate(d.windowFrom)}–${shortDate(d.windowTo)}`;
    const rev = d.pnl?.total_revenue ?? d.salesTotal;
    if (rev != null) profile.push(`Revenue ${fmtCr(rev)} (${win})`);
    if (d.pnl) profile.push(`Net ${fmtCr(d.pnl.net_profit)} · margin ${d.pnl.net_margin_percent.toFixed(1)}%`);
  }
  sections.push({ label: "Profile", items: profile });

  // Knows your books — only lines we can actually pull.
  if (d) {
    const books: string[] = [];
    if (d.receivableParties != null) {
      books.push(
        `${d.receivableParties} parties owe you${d.receivablesTotal != null ? ` ${fmtCr(d.receivablesTotal)}` : ""}`,
      );
    }
    if (d.topReceivable) books.push(`Top debtor: ${d.topReceivable.name} · ${fmtCr(d.topReceivable.amount)}`);
    if (d.payableParties != null) {
      books.push(
        `${d.payableParties} vendors you owe${d.payablesTotal != null ? ` ${fmtCr(d.payablesTotal)}` : ""}`,
      );
    }
    if (d.expenseLedgers?.[0]) {
      books.push(`Biggest cost: ${d.expenseLedgers[0].ledger_name} · ${fmtCr(d.expenseLedgers[0].total_amount)}`);
    }
    if (inv.data?.totalSkus) books.push(`${inv.data.totalSkus} SKUs across godowns`);
    if (books.length) sections.push({ label: "Knows your books", items: books });
  }

  // Preferences are UI settings, not financial claims — safe to keep.
  sections.push({
    label: "Prefers",
    items: ["Hinglish nudges · WhatsApp reminders", "Amounts in lakhs / crores"],
  });

  if ((dash.loading || inv.loading) && sections.length <= 2) {
    return (
      <div className="flex items-center gap-2 py-3">
        <span
          className="inline-block w-3 h-3 rounded-full border-2 border-t-transparent animate-spin"
          style={{ borderColor: "var(--green)", borderTopColor: "transparent" }}
        />
        <span className="text-[12px]" style={{ color: "var(--text-3)" }}>
          Reading your live books…
        </span>
      </div>
    );
  }

  return (
    <SectionList
      sections={sections}
      footer={`Live from your Tally + GST · ${companyShort}. Recent activity and bank limits aren't tracked live yet.`}
    />
  );
}

export function ChatContextStrip({ onOpenHistory }: { onOpenHistory?: () => void }) {
  const { current: COMPANY } = useCompany();
  const [open, setOpen] = useState(false);

  // When live mode is on the brain answers about the LIVE company (the one
  // in the header switcher), so the strip + memory card must name THAT
  // company — not the mock context — or the label lies about whose numbers
  // these are. Resolve it the same way the CompanySwitcher does.
  const live = useLiveMode();
  const liveCid = useLiveCompany();
  const liveCompanies = useRpc<LiveCompanyRow>("get_user_companies", live ? {} : null);
  const liveName =
    live && liveCompanies.data ? liveCompanies.data.find((c) => c.id === liveCid)?.name : undefined;
  const displayName = liveName ?? COMPANY.shortName;

  // Esc closes the memory popover (click-away handles outside clicks).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div
      className="relative flex items-center justify-between gap-2 px-4 py-1.5 flex-shrink-0"
      style={{ borderBottom: "1px solid var(--border)", background: "var(--bg-surface)" }}
    >
      <div className="flex items-center gap-2 min-w-0">
        {onOpenHistory && (
          <button
            onClick={onOpenHistory}
            title="Chats"
            className="lg:hidden inline-flex p-1 rounded cursor-pointer flex-shrink-0"
            style={{ color: "var(--text-3)" }}
          >
            <History size={15} />
          </button>
        )}
        <Building2 size={13} style={{ color: "var(--green)", flexShrink: 0 }} />
        <span className="text-[12px] font-semibold truncate" style={{ color: "var(--text-1)" }}>
          {displayName}
        </span>
        <span className="text-[12px] hidden sm:inline truncate" style={{ color: "var(--text-3)" }}>
          · {COMPANY.fy} · reads your Tally + GST
        </span>
      </div>

      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 text-[12px] font-semibold px-2 py-1 rounded-md cursor-pointer flex-shrink-0 transition-opacity hover:opacity-90"
        style={{ color: "var(--green)", background: "color-mix(in srgb, var(--green) 12%, transparent)" }}
        aria-expanded={open}
      >
        <Brain size={12} />
        <span className="hidden sm:inline">What Riko remembers</span>
        <span className="sm:hidden">Memory</span>
        <ChevronDown size={11} />
      </button>

      {open && (
        <>
          {/* click-away */}
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            className="absolute right-3 top-[42px] z-50 w-[300px] max-w-[90vw] rounded-xl p-3 shadow-lg"
            style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
          >
            <div className="flex items-center gap-1.5 mb-2">
              <Brain size={13} style={{ color: "var(--green)" }} />
              <span className="text-[12px] font-bold" style={{ color: "var(--text-1)" }}>
                What Riko remembers about {displayName}
              </span>
            </div>
            <MemoryBody companyShort={displayName} companyFy={COMPANY.fy} />
          </div>
        </>
      )}
    </div>
  );
}
