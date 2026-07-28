"use client";

/* ═══════════════════════════════════════════════════════════════
   /shared/[token] — PUBLIC party statement.

   The landing page for the "View Statement & Pay" link in payment-
   reminder emails / WhatsApp. No login: the token IS the credential.
   It calls get_shared_party_bills(p_token) — a SECURITY DEFINER RDS
   function that resolves the token to a company + party and returns
   their open bills + ledger (the same rows the owner sees under
   Outstanding). Tokens can expire; an invalid/expired one shows a
   friendly notice rather than app chrome.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { VoucherInvoice } from "@/components/screens/daybook";

interface SharedBill {
  tally_id: number;
  company_id?: number | null;
  bill_name: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  bill_amount: number | null;
  adjusted_amount: number | null;
  outstanding_amount: number | null;
  due_date: string | null;
  days_overdue: number | null;
  voucher_type_name: string | null;
  remarks: string | null;
}
interface SharedLedgerEntry {
  id: number;
  ledger_name: string;
  group_name: string | null;
  debit: number | null;
  credit: number | null;
  voucher_type_name: string | null;
  invoice_date: string | null;
  invoice_number: string | null;
  total_amount: number | null;
}
interface SharedBalance {
  opening_balance: number;
  closing_balance: number;
  opening_balance_type: string;
  closing_balance_type: string;
}
interface SharedStatement {
  party_name?: string;
  company_id?: number;
  type?: "receivable" | "payable";
  /** Net outstanding for the party, computed server-side the SAME way the
   *  Outstanding page does (get_calculated_group_ledgers.calculated_balance) —
   *  nets out receipts/on-account credits. Preferred for the headline total
   *  when present; otherwise the client derives it from ledger_entries. */
  total_outstanding?: number | null;
  bills?: SharedBill[];
  ledger_entries?: SharedLedgerEntry[];
  balance_info?: SharedBalance | null;
  error?: string;
}

const inr = (n: number | null | undefined) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(
    Number(n ?? 0),
  );

const GREEN = "#16a34a";

export default function SharedStatementPage() {
  const params = useParams();
  const token = String((params as Record<string, string>)?.token ?? "");

  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [data, setData] = useState<SharedStatement | null>(null);
  // Which detail view is showing — the bill-wise breakup or the running ledger.
  const [tab, setTab] = useState<"bills" | "ledger">("bills");
  // The bill the customer tapped → opens the SAME full tax invoice the owner
  // sees in the app (VoucherInvoice), scoped to the party's company id from the
  // statement. null = no invoice open.
  const [invoice, setInvoice] = useState<
    { date: string; invoice: string; type: string; party: string; amount: number; tallyId: number } | null
  >(null);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/riko/rpc/get_shared_party_bills", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ p_token: token }),
        });
        const j = (await res.json()) as { success?: boolean; data?: SharedStatement[]; error?: unknown };
        if (!alive) return;
        if (!res.ok || j.success === false) {
          setErr("This statement link can't be opened right now. Please try again later.");
          return;
        }
        const row = Array.isArray(j.data) ? j.data[0] : (j.data as SharedStatement | undefined);
        if (!row || row.error) {
          setErr(row?.error ?? "This statement link is invalid or has expired.");
          return;
        }
        setData(row);
        // No bill-wise breakup → the ledger IS the detail; land on that tab
        // instead of an empty Bills tab.
        if ((row.bills?.length ?? 0) === 0 && (row.ledger_entries?.length ?? 0) > 0) setTab("ledger");
      } catch {
        if (alive) setErr("Couldn't load the statement — please check your connection and try again.");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [token]);

  const bills = data?.bills ?? [];
  const billsSum = bills.reduce((s, b) => s + Number(b.outstanding_amount ?? 0), 0);

  // NET outstanding — the SAME basis as the Outstanding page (net ledger
  // balance), derived from the party's ledger entries the RPC already returns:
  //   opening (signed by Dr/Cr) + Σdebit − Σcredit.
  // This nets out receipts / on-account credits, unlike summing gross per-bill
  // amounts (which over-states — e.g. Buy More: ₹16,97,186 vs the real
  // ₹5,72,377). The stored closing_balance is unreliable here (often 0), so we
  // compute the running balance ourselves.
  const ledgerEntries = data?.ledger_entries ?? [];
  const ledgerFlow = ledgerEntries.reduce(
    (s, e) => s + (Number(e.debit ?? 0) - Number(e.credit ?? 0)),
    0,
  );
  const opening = Number(data?.balance_info?.opening_balance ?? 0);
  const openingSigned = data?.balance_info?.opening_balance_type === "Cr" ? -opening : opening;
  const ledgerNet = Math.abs(openingSigned + ledgerFlow);

  // Prefer the server-computed net (get_shared_party_bills.total_outstanding,
  // once that RPC is updated); otherwise derive it from the ledger entries
  // above. Bill-sum / stored closing balance are last-resort fallbacks.
  const totalOutstanding =
    data?.total_outstanding != null
      ? Math.abs(Number(data.total_outstanding))
      : ledgerEntries.length > 0
        ? ledgerNet
        : bills.length > 0
          ? billsSum
          : Math.abs(Number(data?.balance_info?.closing_balance ?? 0));
  const noBillWiseData = bills.length === 0 && totalOutstanding > 0;
  const oldest = bills.reduce((m, b) => Math.max(m, Number(b.days_overdue ?? 0)), 0);
  const noun = data?.type === "payable" ? "payable" : "receivable";

  return (
    <div style={{ minHeight: "100dvh", background: "var(--bg-primary, #f3f4f6)" }}>
      {/* Brand header */}
      <div style={{ background: "#0b1220", color: "#fff", padding: "22px 16px", textAlign: "center" }}>
        <p style={{ fontSize: 20, fontWeight: 800, color: GREEN, letterSpacing: "-0.5px" }}>Riko</p>
        <p style={{ fontSize: 11, letterSpacing: 2, textTransform: "uppercase", color: "#9ca3af", marginTop: 2 }}>
          Account Statement
        </p>
      </div>

      <div style={{ maxWidth: 720, margin: "0 auto", padding: "20px 16px 48px" }}>
        {loading && (
          <p style={{ textAlign: "center", color: "var(--text-4, #6b7280)", fontSize: 14, marginTop: 40 }}>
            Loading your statement…
          </p>
        )}

        {!loading && err && (
          <div
            style={{
              background: "var(--bg-surface, #fff)",
              border: "1px solid var(--border, #e5e7eb)",
              borderRadius: 14,
              padding: 28,
              textAlign: "center",
              marginTop: 24,
            }}
          >
            <p style={{ fontSize: 15, fontWeight: 700, color: "var(--text-1, #111827)" }}>Statement unavailable</p>
            <p style={{ fontSize: 13, color: "var(--text-3, #6b7280)", marginTop: 8, lineHeight: 1.6 }}>{err}</p>
          </div>
        )}

        {!loading && !err && data && (
          <>
            <h1 style={{ fontSize: 20, fontWeight: 800, color: "var(--text-1, #111827)" }}>{data.party_name}</h1>
            <p style={{ fontSize: 13, color: "var(--text-3, #6b7280)", marginTop: 2 }}>
              Outstanding {noun} statement · read live from the books
            </p>

            {/* Summary */}
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 16,
                background: "color-mix(in srgb, #16a34a 6%, var(--bg-surface, #fff))",
                border: "1px solid color-mix(in srgb, #16a34a 22%, var(--border, #e5e7eb))",
                borderRadius: 14,
                padding: 18,
                marginTop: 16,
              }}
            >
              <div style={{ flex: "1 1 160px" }}>
                <p style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 1, color: "var(--text-4, #6b7280)" }}>
                  Total outstanding
                </p>
                <p style={{ fontSize: 22, fontWeight: 800, color: "var(--text-1, #111827)", marginTop: 4 }}>
                  {inr(totalOutstanding)}
                </p>
              </div>
              <div style={{ flex: "1 1 100px" }}>
                <p style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 1, color: "var(--text-4, #6b7280)" }}>
                  Open bills
                </p>
                <p style={{ fontSize: 22, fontWeight: 800, color: "var(--text-1, #111827)", marginTop: 4 }}>
                  {bills.length}
                </p>
              </div>
              <div style={{ flex: "1 1 100px" }}>
                <p style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 1, color: "var(--text-4, #6b7280)" }}>
                  Oldest overdue
                </p>
                <p style={{ fontSize: 22, fontWeight: 800, color: oldest > 0 ? "#dc2626" : "var(--text-1, #111827)", marginTop: 4 }}>
                  {oldest}d
                </p>
              </div>
            </div>

            {/* Tabs — Bills (bill-wise breakup) vs Ledger (running account).
                The Ledger tab only appears when the party carries ledger entries. */}
            {(() => {
              const hasLedger = (data.ledger_entries?.length ?? 0) > 0;
              const tabs: { id: "bills" | "ledger"; label: string }[] = [
                { id: "bills", label: bills.length > 0 ? `Bills (${bills.length})` : "Bills" },
                ...(hasLedger ? [{ id: "ledger" as const, label: `Ledger (${data.ledger_entries!.length})` }] : []),
              ];
              return (
                <div
                  style={{
                    display: "flex",
                    gap: 4,
                    marginTop: 24,
                    borderBottom: "1px solid var(--border, #e5e7eb)",
                  }}
                >
                  {tabs.map((t) => {
                    const active = tab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTab(t.id)}
                        style={{
                          fontSize: 13,
                          fontWeight: 700,
                          color: active ? GREEN : "var(--text-3, #6b7280)",
                          background: "transparent",
                          border: "none",
                          borderBottom: `2px solid ${active ? GREEN : "transparent"}`,
                          cursor: "pointer",
                          padding: "8px 12px",
                          marginBottom: -1,
                        }}
                      >
                        {t.label}
                      </button>
                    );
                  })}
                </div>
              );
            })()}

            {/* Bills tab */}
            {tab === "bills" && (
              <>
                {bills.length > 0 && (
                  <p style={{ fontSize: 11, color: "var(--text-4, #9ca3af)", margin: "10px 2px 8px" }}>
                    Tap a bill to view its invoice
                  </p>
                )}
                <div
                  style={{
                    background: "var(--bg-surface, #fff)",
                    border: "1px solid var(--border, #e5e7eb)",
                    borderRadius: 12,
                    overflowX: "auto",
                    marginTop: bills.length > 0 ? 0 : 12,
                  }}
                >
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5, minWidth: 460 }}>
                    <thead>
                      <tr style={{ background: "var(--bg-secondary, #f9fafb)", color: "var(--text-4, #6b7280)", textAlign: "left" }}>
                        <th style={{ padding: "10px 12px", fontWeight: 600 }}>Bill / Invoice</th>
                        <th style={{ padding: "10px 12px", fontWeight: 600 }}>Date</th>
                        <th style={{ padding: "10px 12px", fontWeight: 600 }}>Due</th>
                        <th style={{ padding: "10px 12px", fontWeight: 600, textAlign: "right" }}>Overdue</th>
                        <th style={{ padding: "10px 12px", fontWeight: 600, textAlign: "right" }}>Outstanding</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bills.length === 0 ? (
                        <tr>
                          <td colSpan={5} style={{ padding: 20, textAlign: "center", color: "var(--text-4, #6b7280)" }}>
                            {noBillWiseData
                              ? "This account is tracked as a running ledger balance rather than itemized bills — see the total above, and the Ledger tab."
                              : "No open bills — your account is fully settled. Thank you!"}
                          </td>
                        </tr>
                      ) : (
                        bills.map((b, i) => (
                          <tr
                            key={`${b.tally_id}-${i}`}
                            onClick={() =>
                              setInvoice({
                                date: b.invoice_date ?? "",
                                invoice: b.invoice_number || b.bill_name || `#${b.tally_id}`,
                                type: b.voucher_type_name || "Sales",
                                party: data.party_name ?? "",
                                amount: Number(b.bill_amount ?? b.outstanding_amount ?? 0),
                                tallyId: b.tally_id,
                              })
                            }
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                (e.currentTarget as HTMLElement).click();
                              }
                            }}
                            title="View invoice"
                            style={{ borderTop: "1px solid var(--border, #eef0f2)", cursor: "pointer" }}
                          >
                            <td style={{ padding: "10px 12px", color: GREEN, fontWeight: 600 }}>
                              {b.invoice_number || b.bill_name || `#${b.tally_id}`}
                              <span style={{ color: "var(--text-4, #9ca3af)", fontWeight: 400 }}> ›</span>
                            </td>
                            <td style={{ padding: "10px 12px", color: "var(--text-3, #6b7280)" }}>{b.invoice_date ?? "—"}</td>
                            <td style={{ padding: "10px 12px", color: "var(--text-3, #6b7280)" }}>{b.due_date ?? "—"}</td>
                            <td style={{ padding: "10px 12px", textAlign: "right", color: Number(b.days_overdue) > 0 ? "#dc2626" : "var(--text-3, #6b7280)" }}>
                              {Number(b.days_overdue ?? 0)}d
                            </td>
                            <td style={{ padding: "10px 12px", textAlign: "right", fontWeight: 600, color: "var(--text-1, #111827)" }}>
                              {inr(b.outstanding_amount)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {/* Ledger tab */}
            {tab === "ledger" && (data.ledger_entries?.length ?? 0) > 0 && (
              <div
                style={{
                  marginTop: 12,
                  background: "var(--bg-surface, #fff)",
                  border: "1px solid var(--border, #e5e7eb)",
                  borderRadius: 12,
                  overflowX: "auto",
                }}
              >
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5, minWidth: 480 }}>
                  <thead>
                    <tr style={{ background: "var(--bg-secondary, #f9fafb)", color: "var(--text-4, #6b7280)", textAlign: "left" }}>
                      <th style={{ padding: "10px 12px", fontWeight: 600 }}>Date</th>
                      <th style={{ padding: "10px 12px", fontWeight: 600 }}>Voucher</th>
                      <th style={{ padding: "10px 12px", fontWeight: 600, textAlign: "right" }}>Debit</th>
                      <th style={{ padding: "10px 12px", fontWeight: 600, textAlign: "right" }}>Credit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.ledger_entries!.map((l) => (
                      <tr key={l.id} style={{ borderTop: "1px solid var(--border, #eef0f2)" }}>
                        <td style={{ padding: "8px 12px", color: "var(--text-3, #6b7280)" }}>{l.invoice_date ?? "—"}</td>
                        <td style={{ padding: "8px 12px", color: "var(--text-2, #374151)" }}>
                          {l.voucher_type_name || "—"}
                          {l.invoice_number ? ` · ${l.invoice_number}` : ""}
                        </td>
                        <td style={{ padding: "8px 12px", textAlign: "right", color: "var(--text-1, #111827)" }}>
                          {l.debit ? inr(l.debit) : "—"}
                        </td>
                        <td style={{ padding: "8px 12px", textAlign: "right", color: "var(--text-1, #111827)" }}>
                          {l.credit ? inr(l.credit) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <p style={{ fontSize: 11, color: "var(--text-4, #9ca3af)", marginTop: 24, textAlign: "center" }}>
              Sent via Riko · figures read live from the books. Questions? Reply to the reminder you received.
            </p>

            {/* Full tax invoice for the tapped bill — the same document the owner
                sees in the app, scoped to the party's company id. */}
            {invoice && (
              <VoucherInvoice
                v={invoice}
                shareToken={token}
                companyId={data.company_id ?? undefined}
                onClose={() => setInvoice(null)}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
