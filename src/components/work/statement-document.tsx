"use client";

/* ═══════════════════════════════════════════════════════════════
   StatementDocument — the party ledger as a clean statement.

   The most-asked artifact in Indian B2B ("bhai, statement bhej do"):
   opening balance → dated entries with voucher numbers → running
   balance → closing, plus the ageing strip. Rendered as a paper-style
   document for the pdf deliverable of the customer-statement skill.

   Honesty: neutral statement of facts per OUR books — not a demand
   notice; the footer invites the party to flag mismatches. Sample
   data (the simulated-data banner covers it); the math foots:
   opening + debits − credits = closing = the Outstanding figure.
   ═══════════════════════════════════════════════════════════════ */

import type { Job } from "@/lib/procedures";

interface StatementLine {
  date: string;
  particulars: string;
  vch: string;
  debit?: number;
  credit?: number;
  balance: number;
}

const OPENING = 386000;
const LINES: StatementLine[] = [
  { date: "8 Apr 2026", particulars: "Tax Invoice", vch: "SV/26-27/0012", debit: 236000, balance: 622000 },
  { date: "18 Apr 2026", particulars: "Receipt · NEFT", vch: "RV/26-27/0166", credit: 386000, balance: 236000 },
  { date: "26 Apr 2026", particulars: "Tax Invoice", vch: "SV/26-27/0018", debit: 412000, balance: 648000 },
  { date: "5 May 2026", particulars: "Receipt · NEFT", vch: "RV/26-27/0181", credit: 236000, balance: 412000 },
  { date: "9 May 2026", particulars: "Tax Invoice", vch: "SV/26-27/0024", debit: 354000, balance: 766000 },
  { date: "14 May 2026", particulars: "Credit Note · sales return", vch: "CR/26-27/0009", credit: 53000, balance: 713000 },
  { date: "22 May 2026", particulars: "Receipt · NEFT", vch: "RV/26-27/0204", credit: 482000, balance: 231000 },
  { date: "28 May 2026", particulars: "Tax Invoice", vch: "SV/26-27/0031", debit: 106672, balance: 337672 },
  { date: "2 Jun 2026", particulars: "Tax Invoice", vch: "SV/26-27/0036", debit: 96688, balance: 434360 },
  { date: "4 Jun 2026", particulars: "Receipt · UPI", vch: "RV/26-27/0217", credit: 50000, balance: 384360 },
  { date: "5 Jun 2026", particulars: "Tax Invoice", vch: "SV/26-27/0039", debit: 149000, balance: 533360 },
];
const CLOSING = 533360;
const TOTAL_DR = LINES.reduce((s, l) => s + (l.debit ?? 0), 0);
const TOTAL_CR = LINES.reduce((s, l) => s + (l.credit ?? 0), 0);

const AGEING = [
  { bucket: "0–30 days", amount: 480360 },
  { bucket: "31–60 days", amount: 53000 },
  { bucket: "61–90 days", amount: 0 },
  { bucket: "90+ days", amount: 0 },
];

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export function StatementDocument({ job }: { job: Job }) {
  return (
    <div className="px-4 py-5 sm:px-6">
      {/* The paper */}
      <div
        className="mx-auto max-w-[720px] rounded-md overflow-hidden"
        style={{ background: "#fff", border: "1px solid var(--border)", boxShadow: "0 1px 6px rgba(15,23,42,0.06)" }}
      >
        {/* Letterhead */}
        <div className="px-6 pt-6 pb-4" style={{ borderBottom: "2px solid var(--text-1)" }}>
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <p className="text-[15px] font-bold" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>
                Bandra Soap Pvt Ltd
              </p>
              <p className="text-[10.5px] mt-0.5" style={{ color: "var(--text-3)" }}>
                Plot 14, Linking Road, Bandra West, Mumbai 400050 · GSTIN 27AABCS1234L1Z5
              </p>
            </div>
            <div className="text-right">
              <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--text-2)" }}>
                Statement of Account
              </p>
              <p className="text-[10.5px] mt-0.5 tabular-nums" style={{ color: "var(--text-3)" }}>
                {job.period ?? "1 Apr – 10 Jun 2026"} · as of 10 Jun 2026
              </p>
            </div>
          </div>
          <div className="mt-3 rounded px-3 py-2" style={{ background: "var(--bg-secondary)" }}>
            <p className="text-[10px] uppercase tracking-wider font-bold" style={{ color: "var(--text-4)" }}>
              Party
            </p>
            <p className="text-[12.5px] font-semibold" style={{ color: "var(--text-1)" }}>
              Nykaa E-Retail Pvt Ltd
            </p>
            <p className="text-[10.5px]" style={{ color: "var(--text-3)" }}>
              GSTIN 27AAACN6153K1Z5 · Sundry Debtor
            </p>
          </div>
        </div>

        {/* Ledger table */}
        <div className="px-6 py-4 overflow-x-auto">
          <table className="w-full text-[11.5px]" style={{ borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ borderBottom: "1.5px solid var(--text-1)" }}>
                {["Date", "Particulars", "Vch No", "Debit", "Credit", "Balance"].map((h, i) => (
                  <th
                    key={h}
                    className={`py-1.5 font-bold text-[10px] uppercase tracking-wider ${i >= 3 ? "text-right" : "text-left"}`}
                    style={{ color: "var(--text-3)" }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr style={{ borderBottom: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
                <td className="py-1.5" style={{ color: "var(--text-2)" }}>1 Apr 2026</td>
                <td className="py-1.5 font-semibold" style={{ color: "var(--text-1)" }}>Opening balance</td>
                <td style={{ color: "var(--text-4)" }}>—</td>
                <td className="text-right tabular-nums" style={{ color: "var(--text-4)" }}>—</td>
                <td className="text-right tabular-nums" style={{ color: "var(--text-4)" }}>—</td>
                <td className="text-right tabular-nums font-semibold" style={{ color: "var(--text-1)" }}>
                  {inr(OPENING)} Dr
                </td>
              </tr>
              {LINES.map((l) => (
                <tr key={l.vch} style={{ borderBottom: "1px solid var(--border)" }}>
                  <td className="py-1.5 whitespace-nowrap" style={{ color: "var(--text-2)" }}>{l.date}</td>
                  <td className="py-1.5" style={{ color: "var(--text-2)" }}>{l.particulars}</td>
                  <td className="whitespace-nowrap tabular-nums" style={{ color: "var(--text-3)" }}>{l.vch}</td>
                  <td className="text-right tabular-nums" style={{ color: l.debit ? "var(--text-1)" : "var(--text-4)" }}>
                    {l.debit ? inr(l.debit) : "—"}
                  </td>
                  <td className="text-right tabular-nums" style={{ color: l.credit ? "var(--green)" : "var(--text-4)" }}>
                    {l.credit ? inr(l.credit) : "—"}
                  </td>
                  <td className="text-right tabular-nums" style={{ color: "var(--text-2)" }}>{inr(l.balance)} Dr</td>
                </tr>
              ))}
              <tr style={{ borderTop: "1.5px solid var(--text-1)" }}>
                <td className="py-2 font-bold" style={{ color: "var(--text-1)" }} colSpan={3}>
                  Closing balance · 10 Jun 2026
                </td>
                <td className="text-right tabular-nums py-2 font-semibold" style={{ color: "var(--text-2)" }}>
                  {inr(TOTAL_DR)}
                </td>
                <td className="text-right tabular-nums py-2 font-semibold" style={{ color: "var(--text-2)" }}>
                  {inr(TOTAL_CR)}
                </td>
                <td className="text-right tabular-nums py-2 font-bold" style={{ color: "var(--text-1)" }}>
                  {inr(CLOSING)} Dr
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Ageing strip */}
        <div className="px-6 pb-4">
          <p className="text-[10px] uppercase tracking-wider font-bold mb-1.5" style={{ color: "var(--text-4)" }}>
            Ageing of closing balance
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {AGEING.map((a) => (
              <div
                key={a.bucket}
                className="rounded px-2.5 py-2"
                style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}
              >
                <p className="text-[10px]" style={{ color: "var(--text-4)" }}>{a.bucket}</p>
                <p
                  className="text-[12.5px] font-semibold tabular-nums"
                  style={{ color: a.amount > 0 ? "var(--text-1)" : "var(--text-4)" }}
                >
                  {inr(a.amount)}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Honesty footer */}
        <div className="px-6 py-3" style={{ borderTop: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
          <p className="text-[10px] leading-relaxed" style={{ color: "var(--text-3)" }}>
            Statement of account per the books of Bandra Soap Pvt Ltd as of the last sync · E&OE.
            This is a statement of facts, not a demand notice. If your records differ, please share
            your last entries — voucher numbers above make the reconciliation quick.
          </p>
        </div>
      </div>
    </div>
  );
}
