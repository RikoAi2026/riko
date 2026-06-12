"use client";

/* ═══════════════════════════════════════════════════════════════
   Day Book — LIVE screen. Per-type voucher totals trace to curated
   DB functions via src/lib/daybook-live.ts. The day-wise voucher
   LIST is a flagged catalog gap (no get_daybook_vouchers function
   exists) and the screen says so — it does NOT render an invented
   table. Date filtering happens inside the functions on the DATE
   column (no client-side timezone arithmetic — IST/UTC boundary
   drift is structurally impossible in this path). No mock fallback.
   ═══════════════════════════════════════════════════════════════ */

import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import {
  Plus,
  ArrowRight,
  BookOpen,
  Info,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";
import { ENTRIES } from "@/lib/data";
import { usePendingEntries } from "@/lib/use-pending-entries";
import { AgentInResidence } from "@/components/screens-shared/agent-in-residence";
import {
  useDaybookData,
  fetchRange,
  retryLiveDaybook,
  type DaybookRangeKey,
} from "@/lib/daybook-live";

const TYPE_COLORS: Record<string, string> = {
  Sales: "var(--green)",
  Purchase: "var(--orange)",
  Receipt: "var(--blue)",
  Payment: "var(--red)",
  Journal: "var(--purple)",
  Contra: "var(--teal, #00BCD4)",
};

/** Indian-grouped rupees (1,23,45,678). */
const inr = (v: number) => "₹" + Math.round(v).toLocaleString("en-IN");

const RANGE_ORDER: DaybookRangeKey[] = ["anchor-month", "prev-month", "quarter", "fy"];

export function DaybookScreen() {
  const { data, loading, error, isLive, cid } = useDaybookData();
  const [activeRange, setActiveRange] = useState<DaybookRangeKey>("anchor-month");
  const pendingLive = usePendingEntries();

  useEffect(() => {
    if (data) void fetchRange(cid, activeRange);
  }, [data, cid, activeRange]);

  // Draft/pending callout — the write-side queue (session store + the
  // hand-authored samples); this is workflow state, not book data.
  const draftCount =
    ENTRIES.filter((e) => e.state === "draft").length +
    pendingLive.filter((e) => e.state === "draft").length;
  const pendingCount =
    ENTRIES.filter((e) => e.state === "pending").length +
    pendingLive.filter((e) => e.state === "pending").length;

  const rangeRows = data?.byRange[activeRange];
  const rangeTotal = rangeRows ? rangeRows.reduce((s, r) => s + r.amount, 0) : 0;

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.1 }}
      transition={{ duration: 0.4 }}
      className="px-4 py-4 max-w-6xl w-full"
    >
      <div className="flex items-start justify-between gap-3 mb-1 flex-wrap">
        <h2 className="text-lg font-bold" style={{ color: "var(--text-1)" }}>
          Day Book
        </h2>
        <button
          onClick={() => window.dispatchEvent(new CustomEvent("riko:navigate", { detail: "entries" }))}
          className="flex items-center gap-1.5 text-[11px] font-semibold px-3 py-2 rounded-lg cursor-pointer"
          style={{ background: "var(--green)", color: "#fff" }}
        >
          <Plus size={12} />
          New entry
        </button>
      </div>
      <p className="text-[11px] mb-4" style={{ color: "var(--text-4)" }}>
        {data
          ? `Anchored to ${data.anchorLabel} (latest voucher month on the books) · ${data.types.length} voucher types`
          : "Live voucher totals from the migrated books"}
      </p>

      {(draftCount > 0 || pendingCount > 0) && (
        <button
          onClick={() => window.dispatchEvent(new CustomEvent("riko:navigate", { detail: "entries" }))}
          className="w-full mb-4 rounded-lg p-3 flex items-center gap-3 cursor-pointer text-left"
          style={{
            background: "color-mix(in srgb, var(--yellow) 8%, var(--bg-surface))",
            border: "1px solid color-mix(in srgb, var(--yellow) 25%, transparent)",
          }}
        >
          <BookOpen size={14} style={{ color: "var(--yellow)" }} />
          <span className="flex-1 text-[11.5px]" style={{ color: "var(--text-2)" }}>
            <strong>{draftCount + pendingCount}</strong> entr{draftCount + pendingCount === 1 ? "y" : "ies"} waiting in the
            approval queue ({draftCount} draft · {pendingCount} pending)
          </span>
          <ArrowRight size={12} style={{ color: "var(--text-4)" }} />
        </button>
      )}

      <AgentInResidence
        config={{
          header: {
            icon: BookOpen,
            title: "Day Book agent",
            subtitle: data
              ? `${data.types.length} voucher types on the books · per-type totals from the ledger, window-scoped.`
              : "Scans posted vouchers for duplicates, outliers and GST gaps.",
          },
          proposalIds: ["p-db-001", "p-db-002", "p-db-003", "p-db-004"],
          procedureSlugs: ["voucher-anomaly-scan", "voucher-proposal"],
        }}
      />

      {isLive === false && (
        <StateCard
          icon={<Info size={14} style={{ color: "var(--text-3)" }} />}
          title="Live data not configured"
          body="Day Book reads only the migrated books. Set RIKO_API_BASE + RIKO_DEV_USER_ID on the server to enable it."
        />
      )}
      {loading && (
        <StateCard
          icon={<RefreshCw size={14} className="animate-spin" style={{ color: "var(--green)" }} />}
          title="Reading voucher types…"
          body="get_distinct_voucher_types · get_voucher_types_data · get_voucher_total_amount per type"
        />
      )}
      {error && (
        <StateCard
          icon={<AlertTriangle size={14} style={{ color: "var(--red)" }} />}
          title="Live day book fetch failed"
          body={error}
          action={
            <button
              onClick={retryLiveDaybook}
              className="flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer"
              style={{ background: "var(--red)", color: "#fff" }}
            >
              Retry <ArrowRight size={11} />
            </button>
          }
        />
      )}

      {data && (
        <>
          {/* Anchored range pills — windows are pure dates compared to
              invoice_date inside the fns (no TZ math anywhere). */}
          <div className="flex items-center gap-1.5 mb-4 flex-wrap">
            {RANGE_ORDER.map((key) => {
              const r = data.ranges[key];
              const active = activeRange === key;
              return (
                <button
                  key={key}
                  onClick={() => setActiveRange(key)}
                  className="text-[11px] font-medium px-3 py-1.5 rounded-md cursor-pointer"
                  style={{
                    background: active ? "var(--bg-surface)" : "transparent",
                    color: active ? "var(--text-1)" : "var(--text-3)",
                    border: `1px solid ${active ? "var(--text-3)" : "var(--border)"}`,
                  }}
                  title={`${r.from} → ${r.to}`}
                >
                  {r.label}
                </button>
              );
            })}
            <span className="text-[10px]" style={{ color: "var(--text-4)" }}>
              {data.ranges[activeRange].from} → {data.ranges[activeRange].to}
            </span>
          </div>

          {/* Per-type totals for the window — one get_voucher_total_amount
              call per type; the sum row adds the fn outputs for display. */}
          {!rangeRows ? (
            <StateCard
              icon={<RefreshCw size={14} className="animate-spin" style={{ color: "var(--green)" }} />}
              title="Totalling the window…"
              body={`get_voucher_total_amount × ${data.types.length} types`}
            />
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
                {rangeRows.slice(0, 8).map((r) => (
                  <div
                    key={r.type}
                    className="rounded-md p-3"
                    style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
                  >
                    <div className="flex items-center gap-1.5 mb-1">
                      <span
                        aria-hidden
                        style={{ width: 5, height: 5, borderRadius: 999, background: TYPE_COLORS[r.type] ?? "var(--text-3)" }}
                      />
                      <p className="text-[10px] uppercase tracking-wider font-medium" style={{ color: "var(--text-4)" }}>
                        {r.type}
                      </p>
                    </div>
                    <p
                      className="text-lg font-semibold tabular-nums"
                      style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
                    >
                      {r.amount !== 0 ? inr(r.amount) : "₹0"}
                    </p>
                  </div>
                ))}
              </div>

              {/* Type mix bar — widths are fn totals over the fn-total sum. */}
              <div
                className="rounded-md p-4 mb-5"
                style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
              >
                <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
                  Voucher mix by value — {data.ranges[activeRange].label}
                </p>
                <p className="text-[10px] mb-3" style={{ color: "var(--text-4)" }}>
                  Σ window total {inr(rangeTotal)} · get_voucher_total_amount per type
                </p>
                <div className="flex h-3 rounded-full overflow-hidden gap-0.5">
                  {rangeRows
                    .filter((r) => r.amount > 0)
                    .map((r) => (
                      <div
                        key={r.type}
                        style={{
                          width: `${Math.max(1, (r.amount / Math.max(1, rangeTotal)) * 100)}%`,
                          background: TYPE_COLORS[r.type] ?? "var(--text-4)",
                        }}
                        title={`${r.type}: ${inr(r.amount)}`}
                      />
                    ))}
                </div>
                <div className="flex gap-3 mt-2 flex-wrap">
                  {rangeRows
                    .filter((r) => r.amount > 0)
                    .map((r) => (
                      <span key={r.type} className="flex items-center gap-1 text-[10px]" style={{ color: "var(--text-4)" }}>
                        <span style={{ width: 6, height: 6, borderRadius: 999, background: TYPE_COLORS[r.type] ?? "var(--text-4)" }} />
                        {r.type} · {inr(r.amount)}
                      </span>
                    ))}
                </div>
              </div>
            </>
          )}

          {/* THE flagged gap — stated, not papered over. */}
          <div
            className="rounded-lg p-4 mb-5 flex items-start gap-3"
            style={{
              background: "color-mix(in srgb, var(--yellow) 8%, var(--bg-surface))",
              border: "1px solid color-mix(in srgb, var(--yellow) 25%, transparent)",
            }}
          >
            <AlertTriangle size={14} style={{ color: "var(--yellow)", flexShrink: 0, marginTop: 2 }} />
            <div>
              <p className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>
                Voucher list unavailable — backend gap
              </p>
              <p className="text-[10.5px] mt-0.5 leading-relaxed" style={{ color: "var(--text-3)" }}>
                The curated function library has no function that lists vouchers for a date
                (type, party, amount per voucher) or exposes per-voucher debit/credit legs from
                voucher_ledger_entries. The day-wise table needs a{" "}
                <code className="text-[10px]">get_daybook_vouchers(p_company_id, p_start_date, p_end_date)</code>{" "}
                RPC added to the catalog — flagged, not improvised. The per-voucher Dr=Cr
                consistency check is blocked by the same gap.
              </p>
            </div>
          </div>

          {/* All-time per-type totals — get_voucher_types_data. */}
          {data.lifetime.length > 0 && (
            <div
              className="rounded-md overflow-hidden"
              style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
            >
              <p className="text-xs font-semibold px-4 pt-3 pb-1" style={{ color: "var(--text-2)" }}>
                All-time voucher totals by type
              </p>
              <p className="text-[10px] px-4 pb-2" style={{ color: "var(--text-4)" }}>
                get_voucher_types_data · full history on the books
              </p>
              <table className="w-full text-xs">
                <thead>
                  <tr style={{ background: "var(--bg-secondary)" }}>
                    <th className="px-4 py-2 text-left font-medium text-[10px]" style={{ color: "var(--text-4)" }}>Voucher type</th>
                    <th className="px-4 py-2 text-right font-medium text-[10px]" style={{ color: "var(--text-4)" }}>Total amount</th>
                  </tr>
                </thead>
                <tbody>
                  {data.lifetime.map((l, idx) => (
                    <tr key={l.type} style={{ borderTop: "1px solid var(--border)", background: idx % 2 ? "color-mix(in srgb, var(--bg-secondary) 50%, transparent)" : "transparent" }}>
                      <td className="px-4 py-2" style={{ color: "var(--text-1)" }}>
                        <span className="inline-flex items-center gap-1.5">
                          <span style={{ width: 6, height: 6, borderRadius: 999, background: TYPE_COLORS[l.type] ?? "var(--text-4)" }} />
                          {l.type}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums font-semibold" style={{ color: "var(--text-1)" }}>
                        {inr(l.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </motion.div>
  );
}

function StateCard({ icon, title, body, action }: { icon: React.ReactNode; title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="mb-4 rounded-lg p-4 flex items-start gap-3" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <span className="flex-shrink-0 mt-0.5">{icon}</span>
      <div className="flex-1 min-w-0">
        <p className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>{title}</p>
        <p className="text-[10.5px] mt-0.5" style={{ color: "var(--text-3)" }}>{body}</p>
      </div>
      {action}
    </div>
  );
}
