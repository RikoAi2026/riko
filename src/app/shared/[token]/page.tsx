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

interface SharedBill {
  tally_id: number;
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
  const [showLedger, setShowLedger] = useState(false);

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
        // No bill-wise breakup → the ledger IS the detail; open it by default
        // instead of hiding the only thing there is to see behind a toggle.
        if ((row.bills?.length ?? 0) === 0 && (row.ledger_entries?.length ?? 0) > 0) setShowLedger(true);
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
  // Some parties carry a real running balance but no bill-wise breakup (an
  // aggregated ledger — the same "bill-level detail unavailable" case the
  // app shows elsewhere). Bill-summing alone would show ₹0 / "settled" for
  // them even though they owe money, so fall back to the ledger's own
  // closing balance whenever there are no bill rows to sum.
  const totalOutstanding =
    bills.length > 0 ? billsSum : Math.abs(Number(data?.balance_info?.closing_balance ?? 0));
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

            {/* Bills */}
            <p style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: 1, color: "var(--text-4, #6b7280)", margin: "24px 0 8px" }}>
              Open bills
            </p>
            <div
              style={{
                background: "var(--bg-surface, #fff)",
                border: "1px solid var(--border, #e5e7eb)",
                borderRadius: 12,
                overflowX: "auto",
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
                          ? "This account is tracked as a running ledger balance rather than itemized bills — see the total above, and the full ledger below."
                          : "No open bills — your account is fully settled. Thank you!"}
                      </td>
                    </tr>
                  ) : (
                    bills.map((b, i) => (
                      <tr key={`${b.tally_id}-${i}`} style={{ borderTop: "1px solid var(--border, #eef0f2)" }}>
                        <td style={{ padding: "10px 12px", color: "var(--text-1, #111827)" }}>
                          {b.invoice_number || b.bill_name || `#${b.tally_id}`}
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

            {/* Ledger (collapsible) */}
            {(data.ledger_entries?.length ?? 0) > 0 && (
              <div style={{ marginTop: 20 }}>
                <button
                  type="button"
                  onClick={() => setShowLedger((s) => !s)}
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: GREEN,
                    background: "transparent",
                    border: "none",
                    cursor: "pointer",
                    padding: 0,
                  }}
                >
                  {showLedger ? "▾ Hide full ledger" : `▸ View full ledger (${data.ledger_entries!.length} entries)`}
                </button>
                {showLedger && (
                  <div
                    style={{
                      marginTop: 8,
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
              </div>
            )}

            <p style={{ fontSize: 11, color: "var(--text-4, #9ca3af)", marginTop: 24, textAlign: "center" }}>
              Sent via Riko · figures read live from the books. Questions? Reply to the reminder you received.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
