"use client";

/* ═══════════════════════════════════════════════════════════════
   CFO Desk — an always-on advisory surface for the business owner.

   Reads like a real CFO sitting across from you: a plain-language
   verdict, what's working vs what's dragging, a ranked "do this now"
   list (with ₹ impact + one-click drills), a cashflow-protection
   block, who's reliable vs who's dragging your cash right now, the
   months ahead, and an "ask your CFO" handoff.

   All figures come from useCfoDesk() — a pure composition of the
   live hooks (no new RPCs). Deterministic voice (no LLM in v1).
   Honest: anchored "as of {month}", NA-safe, the payment-speed
   limitation is stated on screen, COGS/working-capital caveats
   labelled. Dark navy is NOT used — light theme + Riko green.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import {
  Gauge,
  ArrowRight,
  Sparkles,
  TrendingUp,
  ListChecks,
  Wallet,
  Users,
  CalendarClock,
  MessageCircleQuestion,
  ChevronRight,
} from "lucide-react";
import { RikoMark } from "@/components/ui/riko-mark";
import { SimulatedDataBanner } from "@/components/ui/simulated-data-banner";
import { PROPOSAL_EMOJI_ICON } from "@/components/screens-shared/agent-in-residence";
import {
  useCfoDesk,
  retryCfoExtra,
  type Tone,
  type CfoDrill,
  type CfoVital,
  type CfoPoint,
  type CfoAction,
  type CfoCustomer,
} from "@/lib/cfo-desk";

/* ---------- shared helpers ---------- */

const toneColor = (t: Tone): string =>
  t === "good" ? "var(--green)" : t === "watch" ? "var(--yellow)" : "var(--red)";

function iconFor(emoji: string) {
  return PROPOSAL_EMOJI_ICON[emoji.replace(/️/g, "")] ?? Sparkles;
}

function runDrill(drill: CfoDrill): void {
  if (drill.kind === "ask") {
    window.dispatchEvent(new CustomEvent("riko:ask-riko", { detail: drill.text }));
  } else if (drill.kind === "tab") {
    window.dispatchEvent(new CustomEvent("riko:navigate", { detail: drill.tab }));
  } else if (drill.kind === "outstanding") {
    window.dispatchEvent(new CustomEvent("riko:navigate", { detail: "outstanding" }));
    window.setTimeout(
      () => window.dispatchEvent(new CustomEvent("riko:outstanding-tab", { detail: drill.sub })),
      90,
    );
  }
}

/* ---------- section heading ---------- */

function SectionTitle({
  icon: Icon,
  children,
}: {
  icon: React.ComponentType<{ size?: number; style?: React.CSSProperties }>;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 mb-3">
      <Icon size={15} style={{ color: "var(--text-3)" }} />
      <h2 className="text-[13px] font-semibold uppercase tracking-wide" style={{ color: "var(--text-2)" }}>
        {children}
      </h2>
    </div>
  );
}

/* ---------- 1. the CFO read (narrative) ---------- */

function CfoNarrative({ lines, worried }: { lines: string[]; worried: boolean }) {
  if (!lines.length) return null;
  return (
    <div
      className="rounded-xl p-4 sm:p-5 flex gap-3 sm:gap-4"
      style={{
        background: "color-mix(in srgb, var(--green) 6%, var(--bg-surface))",
        border: "1px solid color-mix(in srgb, var(--green) 22%, var(--border))",
      }}
    >
      <div className="flex-shrink-0 pt-0.5" style={{ color: "var(--green)" }}>
        <RikoMark size={28} mode={worried ? "worried" : "idle"} ariaLabel="Riko, your CFO" />
      </div>
      <div className="space-y-2 min-w-0">
        {lines.map((l, i) => (
          <p
            key={i}
            className="text-[13.5px] leading-relaxed"
            style={{ color: i === 0 ? "var(--text-1)" : "var(--text-2)", fontWeight: i === 0 ? 600 : 400 }}
          >
            {l}
          </p>
        ))}
      </div>
    </div>
  );
}

/* ---------- 2. vitals (health verdict band) ---------- */

function VitalCard({ v }: { v: CfoVital }) {
  const c = toneColor(v.tone);
  return (
    <div
      className="rounded-lg overflow-hidden"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <div className="h-1" style={{ background: c }} />
      <div className="px-3 py-2.5">
        <div className="flex items-center gap-1.5 mb-1">
          <span className="w-1.5 h-1.5 rounded-full" style={{ background: c }} />
          <p className="text-[10px] uppercase tracking-wider font-medium" style={{ color: "var(--text-4)" }}>
            {v.label}
          </p>
        </div>
        <p
          className="text-[15px] font-bold tabular-nums leading-tight"
          style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
        >
          {v.value}
        </p>
        <p className="text-[10.5px] mt-1 leading-snug" style={{ color: "var(--text-3)" }}>
          {v.verdict}
        </p>
      </div>
    </div>
  );
}

/* ---------- 3. strengths / drags ---------- */

function PointRow({ p }: { p: CfoPoint }) {
  const Icon = iconFor(p.icon);
  const c = toneColor(p.tone);
  return (
    <div className="flex items-start gap-2.5 py-2">
      <span
        className="flex-shrink-0 mt-0.5 w-6 h-6 rounded-md flex items-center justify-center"
        style={{ background: `color-mix(in srgb, ${c} 12%, transparent)`, color: c }}
      >
        <Icon size={13} />
      </span>
      <p className="text-[12.5px] leading-snug flex-1 min-w-0" style={{ color: "var(--text-2)" }}>
        {p.text}
      </p>
    </div>
  );
}

function PointColumn({
  title,
  accent,
  points,
  empty,
}: {
  title: string;
  accent: string;
  points: CfoPoint[];
  empty: string;
}) {
  return (
    <div className="rounded-lg p-3.5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <div className="flex items-center gap-1.5 mb-1.5">
        <span className="w-2 h-2 rounded-full" style={{ background: accent }} />
        <h3 className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>
          {title}
        </h3>
      </div>
      {points.length ? (
        <div className="divide-y" style={{ borderColor: "var(--border)" }}>
          {points.map((p) => (
            <PointRow key={p.id} p={p} />
          ))}
        </div>
      ) : (
        <p className="text-[11.5px] py-2" style={{ color: "var(--text-4)" }}>
          {empty}
        </p>
      )}
    </div>
  );
}

/* ---------- 4. action list ---------- */

function ActionCard({ a, rank }: { a: CfoAction; rank: number }) {
  return (
    <button
      onClick={() => runDrill(a.drill)}
      className="w-full text-left rounded-lg p-3.5 flex items-start gap-3 transition-colors cursor-pointer group"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-hover)")}
      onMouseLeave={(e) => (e.currentTarget.style.background = "var(--bg-surface)")}
    >
      <span
        className="flex-shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold"
        style={{ background: "color-mix(in srgb, var(--green) 14%, transparent)", color: "var(--green)" }}
      >
        {rank}
      </span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[13px] font-semibold" style={{ color: "var(--text-1)" }}>
            {a.title}
          </p>
          {a.impactDisplay && (
            <span
              className="flex-shrink-0 text-[12px] font-bold tabular-nums"
              style={{ color: "var(--green)", fontFamily: "'Space Grotesk', sans-serif" }}
            >
              {a.impactDisplay}
            </span>
          )}
        </div>
        <p className="text-[11.5px] mt-0.5 leading-snug" style={{ color: "var(--text-3)" }}>
          {a.why}
        </p>
      </div>
      <ChevronRight
        size={16}
        className="flex-shrink-0 mt-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
        style={{ color: "var(--text-4)" }}
      />
    </button>
  );
}

/* ---------- 5. cashflow focus ---------- */

function CashStat({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="rounded-lg px-3 py-2.5" style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}>
      <p className="text-[10px] uppercase tracking-wider font-medium mb-1" style={{ color: "var(--text-4)" }}>
        {label}
      </p>
      <p
        className="text-[14px] font-bold tabular-nums leading-tight"
        style={{ color: accent ?? "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
      >
        {value}
      </p>
    </div>
  );
}

/* ---------- 6. customer payment standing ---------- */

function CustomerRow({ c, dragging }: { c: CfoCustomer; dragging: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-[12.5px] font-medium truncate" style={{ color: "var(--text-1)" }}>
          {c.name}
        </p>
        <p className="text-[10.5px]" style={{ color: "var(--text-4)" }}>
          {dragging
            ? `${c.daysOverdue}d overdue${c.oldestBill ? ` · ${c.oldestBill}` : ""}${c.churnRisk && /high/i.test(c.churnRisk) ? " · at-risk" : ""}`
            : c.note}
        </p>
      </div>
      <div className="flex items-center gap-2 flex-shrink-0">
        <span
          className="text-[12.5px] font-bold tabular-nums"
          style={{ color: dragging ? "var(--red)" : "var(--text-2)", fontFamily: "'Space Grotesk', sans-serif" }}
        >
          {c.amountDisplay}
        </span>
        {dragging && (
          <button
            onClick={() =>
              runDrill({ kind: "ask", text: `Tell me about ${c.name} — what's overdue and what should I do?` })
            }
            className="text-[10.5px] font-medium px-2 py-1 rounded-md cursor-pointer"
            style={{ background: "color-mix(in srgb, var(--red) 10%, transparent)", color: "var(--red)" }}
          >
            Chase
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------- the screen ---------- */

export function CFO() {
  const desk = useCfoDesk();
  const [, force] = useState(0);

  // Re-render once the supplementary (bill-level) fetch lands.
  useEffect(() => {
    if (desk.isLive && !desk.extraReady) {
      const t = window.setInterval(() => force((n) => n + 1), 1200);
      return () => window.clearInterval(t);
    }
  }, [desk.isLive, desk.extraReady]);

  /* Non-live (e.g. Vercel without the gateway): the desk needs live books. */
  if (desk.isLive === false) {
    return (
      <div className="max-w-2xl mx-auto py-16 text-center space-y-3">
        <RikoMark size={56} mode="idle" />
        <h1 className="text-lg font-bold" style={{ color: "var(--text-1)" }}>
          Your CFO Desk
        </h1>
        <p className="text-[13px]" style={{ color: "var(--text-3)" }}>
          The CFO Desk reads your live Tally books to give a real-time read on cash, profit and collections. Connect
          the books to switch it on.
        </p>
      </div>
    );
  }

  if (desk.loading && !desk.vitals.length) {
    return (
      <div className="max-w-3xl mx-auto py-20 flex flex-col items-center gap-3">
        <RikoMark size={40} mode="thinking" />
        <p className="text-[13px]" style={{ color: "var(--text-3)" }}>
          Reading your books…
        </p>
      </div>
    );
  }

  const worried = desk.vitals.some((v) => v.tone === "bad");
  const cf = desk.cashflow;
  const cust = desk.customers;
  const outlook = desk.outlook;
  const maxAbsTrend = cf ? Math.max(1, ...cf.trend.map((t) => Math.abs(t.net))) : 1;

  return (
    <div className="max-w-3xl mx-auto space-y-6 pb-8">
      <SimulatedDataBanner />

      {/* Header */}
      <div className="flex items-start gap-3">
        <span
          className="flex-shrink-0 w-9 h-9 rounded-lg flex items-center justify-center"
          style={{ background: "color-mix(in srgb, var(--green) 12%, transparent)", color: "var(--green)" }}
        >
          <Gauge size={18} />
        </span>
        <div>
          <h1 className="text-xl font-bold leading-tight" style={{ color: "var(--text-1)" }}>
            Your CFO
          </h1>
          <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}>
            {desk.companyName}
            {desk.anchorLabel ? ` · as of ${desk.anchorLabel}` : ""} · a live read on the business
          </p>
        </div>
      </div>

      {/* 1. The read */}
      <CfoNarrative lines={desk.narrative} worried={worried} />

      {/* 2. Vitals */}
      {desk.vitals.length > 0 && (
        <div>
          <SectionTitle icon={Sparkles}>The verdict</SectionTitle>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
            {desk.vitals.map((v) => (
              <VitalCard key={v.key} v={v} />
            ))}
          </div>
        </div>
      )}

      {/* 3. Strengths / drags */}
      {(desk.strengths.length > 0 || desk.drags.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <PointColumn
            title="What's working"
            accent="var(--green)"
            points={desk.strengths}
            empty="Nothing standing out as a strength this period."
          />
          <PointColumn
            title="What I'd watch"
            accent="var(--yellow)"
            points={desk.drags}
            empty="Nothing pressing to flag right now."
          />
        </div>
      )}

      {/* 4. Actions */}
      {desk.actions.length > 0 && (
        <div>
          <SectionTitle icon={ListChecks}>Do these now</SectionTitle>
          <div className="space-y-2.5">
            {desk.actions.map((a, i) => (
              <ActionCard key={a.id} a={a} rank={i + 1} />
            ))}
          </div>
        </div>
      )}

      {/* 5. Cashflow focus */}
      {cf && (
        <div>
          <SectionTitle icon={Wallet}>Protecting your cash</SectionTitle>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
            {cf.cashDisplay && <CashStat label="Cash & bank" value={cf.cashDisplay} />}
            {cf.netFlowDisplay && (
              <CashStat
                label="Net cash / month"
                value={cf.netFlowDisplay}
                accent={cf.netFlowDisplay.startsWith("−") ? "var(--red)" : "var(--green)"}
              />
            )}
            {cf.runwayLabel && <CashStat label="Runway" value={cf.runwayLabel} />}
            {cf.dsoLabel && <CashStat label="Collections (DSO)" value={cf.dsoLabel} />}
            {cf.workingCapitalDisplay && <CashStat label="Working capital" value={cf.workingCapitalDisplay} />}
            {cf.overdueReceivablesDisplay && (
              <CashStat label="Stuck in overdue" value={cf.overdueReceivablesDisplay} accent="var(--red)" />
            )}
          </div>
          {cf.trend.length > 0 && (
            <div className="mt-3 rounded-lg p-3" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
              <p className="text-[10px] uppercase tracking-wider font-medium mb-2" style={{ color: "var(--text-4)" }}>
                Net cash flow — last {cf.trend.length} months
              </p>
              <div className="flex items-end gap-1.5 h-16">
                {cf.trend.map((t, i) => {
                  const h = Math.max(4, (Math.abs(t.net) / maxAbsTrend) * 56);
                  return (
                    <div key={i} className="flex-1 flex flex-col items-center justify-end gap-1" title={`${t.label}: ${t.net}`}>
                      <div
                        className="w-full rounded-sm"
                        style={{ height: `${h}px`, background: t.net >= 0 ? "var(--green)" : "var(--red)", opacity: 0.85 }}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <p className="text-[10.5px] mt-2 leading-snug" style={{ color: "var(--text-4)" }}>
            Working capital is receivables minus payables (operating proxy — no full balance sheet in the books
            extract). COGS is purchase-based, so margins are directional.
          </p>
        </div>
      )}

      {/* 6. Customer payment standing */}
      {cust && (
        <div>
          <SectionTitle icon={Users}>Who pays you well — and who's dragging cash</SectionTitle>
          {!desk.extraReady ? (
            <p className="text-[12px] py-3" style={{ color: "var(--text-4)" }}>
              Reading bill-level aging…
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-lg p-3.5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
                <div className="flex items-center gap-1.5 mb-1">
                  <span className="w-2 h-2 rounded-full" style={{ background: "var(--green)" }} />
                  <h3 className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>
                    Reliable right now
                  </h3>
                </div>
                {cust.reliable.length ? (
                  <div className="divide-y" style={{ borderColor: "var(--border)" }}>
                    {cust.reliable.map((c) => (
                      <CustomerRow key={c.name} c={c} dragging={false} />
                    ))}
                  </div>
                ) : (
                  <p className="text-[11.5px] py-2" style={{ color: "var(--text-4)" }}>
                    No top customers without open overdue.
                  </p>
                )}
              </div>
              <div className="rounded-lg p-3.5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
                <div className="flex items-center gap-1.5 mb-1">
                  <span className="w-2 h-2 rounded-full" style={{ background: "var(--red)" }} />
                  <h3 className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>
                    Dragging your cash
                  </h3>
                </div>
                {cust.dragging.length ? (
                  <div className="divide-y" style={{ borderColor: "var(--border)" }}>
                    {cust.dragging.map((c) => (
                      <CustomerRow key={c.name} c={c} dragging />
                    ))}
                  </div>
                ) : (
                  <p className="text-[11.5px] py-2" style={{ color: "var(--text-4)" }}>
                    No accounts are dragging your cash right now.
                  </p>
                )}
              </div>
            </div>
          )}
          <p className="text-[10.5px] mt-2 leading-snug" style={{ color: "var(--text-4)" }}>
            {cust.speedNote}
          </p>
        </div>
      )}

      {/* 7. Forward outlook */}
      {outlook && (
        <div>
          <SectionTitle icon={CalendarClock}>The months ahead</SectionTitle>
          {outlook.recommendation && (
            <p className="text-[12.5px] leading-relaxed mb-3" style={{ color: "var(--text-2)" }}>
              {outlook.recommendation}
            </p>
          )}
          {outlook.scenarios.length > 0 ? (
            <div className="space-y-2">
              {outlook.scenarios.map((sc) => (
                <div
                  key={sc.name}
                  className="flex items-center justify-between gap-3 rounded-lg px-3.5 py-2.5"
                  style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="text-[12.5px] font-medium" style={{ color: "var(--text-1)" }}>
                        {sc.name}
                      </p>
                      <span
                        className="text-[9px] px-1.5 py-0.5 rounded uppercase tracking-wide font-medium"
                        style={{
                          background: sc.basis === "computed" ? "color-mix(in srgb, var(--green) 12%, transparent)" : "var(--bg-secondary)",
                          color: sc.basis === "computed" ? "var(--green)" : "var(--text-4)",
                        }}
                      >
                        {sc.basis}
                      </span>
                    </div>
                    <p className="text-[10.5px] mt-0.5" style={{ color: "var(--text-4)" }}>
                      {sc.lever}
                    </p>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p
                      className="text-[12.5px] font-bold tabular-nums"
                      style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
                    >
                      {sc.runwayLabel}
                    </p>
                    {sc.deltaLabel && (
                      <p
                        className="text-[10.5px] tabular-nums"
                        style={{ color: sc.deltaLabel.startsWith("+") ? "var(--green)" : "var(--text-4)" }}
                      >
                        {sc.deltaLabel}
                      </p>
                    )}
                  </div>
                </div>
              ))}
              <button
                onClick={() => runDrill({ kind: "ask", text: "Walk me through my cash runway scenarios in detail" })}
                className="flex items-center gap-1.5 text-[12px] font-medium mt-1 cursor-pointer"
                style={{ color: "var(--green)" }}
              >
                Explore the levers <ArrowRight size={13} />
              </button>
            </div>
          ) : (
            !desk.extraReady && (
              <p className="text-[12px] py-2" style={{ color: "var(--text-4)" }}>
                Modelling the scenarios…
              </p>
            )
          )}
        </div>
      )}

      {/* 8. Ask your CFO */}
      <div>
        <SectionTitle icon={MessageCircleQuestion}>Ask your CFO</SectionTitle>
        <div className="flex flex-wrap gap-2">
          {desk.starters.map((q) => (
            <button
              key={q}
              onClick={() => runDrill({ kind: "ask", text: q })}
              className="text-[12px] px-3 py-2 rounded-lg cursor-pointer transition-colors flex items-center gap-1.5"
              style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", color: "var(--text-2)" }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-hover)")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "var(--bg-surface)")}
            >
              <TrendingUp size={12} style={{ color: "var(--green)" }} />
              {q}
            </button>
          ))}
        </div>
      </div>

      {desk.isLive && !desk.extraReady && (
        <button onClick={() => retryCfoExtra()} className="sr-only" aria-hidden tabIndex={-1}>
          refresh
        </button>
      )}
    </div>
  );
}
