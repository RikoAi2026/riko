"use client";

/* ═══════════════════════════════════════════════════════════════
   VoucherDetailSheet — the verifiable LEAF of the dashboard drill.
   Shows one voucher's header + its Dr/Cr ledger lines exactly as
   posted in Tally (get_drill_voucher_ledger_lines), with a balance
   check. This is "verifiable against your books" — the bottom of
   every drill for Receipt/Payment/Journal/Contra/Purchase vouchers.
   (Sales vouchers open the richer LiveInvoiceSheet instead.)
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { X, Loader2, AlertTriangle, CheckCircle2, ShieldCheck } from "lucide-react";
import { fetchVoucherDetail, type VoucherDetail } from "@/lib/drilldown-live";
import { useCompany } from "@/lib/company-context";
import { ExportMenu } from "@/components/reports/ExportMenu";
import { type ReportDoc } from "@/lib/report-export";

interface Props {
  open: boolean;
  onClose: () => void;
  cid: number;
  tallyId: number | null;
}

const inr = (v: number) => "₹" + Math.round(Math.abs(v)).toLocaleString("en-IN");

export function VoucherDetailSheet({ open, onClose, cid, tallyId }: Props) {
  const [data, setData] = useState<VoucherDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || tallyId == null || cid <= 0) return;
    let alive = true;
    setLoading(true);
    setError(null);
    setData(null);
    fetchVoucherDetail(cid, tallyId)
      .then((d) => {
        if (alive) {
          setData(d);
          setLoading(false);
        }
      })
      .catch((e) => {
        if (alive) {
          setError(e instanceof Error ? e.message : "Could not load voucher");
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [open, cid, tallyId]);

  const h = data?.header;
  const company = useCompany().current?.name ?? "Your company";
  // Build a downloadable/shareable doc from the posted ledger lines.
  const voucherDoc: ReportDoc | null =
    data && data.lines.length > 0
      ? {
          id: `voucher:${tallyId}`,
          title: h ? `${h.voucher_type_name}${h.invoice_number ? ` ${h.invoice_number}` : ""}` : `Voucher #${tallyId ?? ""}`,
          company,
          periodLabel: h?.invoice_date ? new Date(h.invoice_date).toLocaleDateString("en-IN") : `Voucher #${tallyId ?? ""}`,
          generatedAt: new Date().toLocaleString("en-IN"),
          summary: [
            ...(h?.party_name ? [{ label: "Party", value: h.party_name }] : []),
            { label: "Date", value: h?.invoice_date ? new Date(h.invoice_date).toLocaleDateString("en-IN") : "—" },
            { label: "Amount", value: inr(data.sumDebit) },
            { label: "Status", value: data.balanced ? "Balanced (Dr = Cr)" : "Dr ≠ Cr" },
          ],
          sections: [
            {
              name: "Ledger lines",
              columns: ["Ledger", "Debit", "Credit"],
              rows: [
                ...data.lines.map((l) => [l.ledger_name, l.debit ? inr(l.debit) : "—", l.credit ? inr(l.credit) : "—"]),
                ["Total", inr(data.sumDebit), inr(data.sumCredit)],
              ],
              note: h?.remarks ? `Narration: ${h.remarks}` : undefined,
            },
          ],
        }
      : null;

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-[96]"
            style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(2px)" }}
            onClick={onClose}
          />
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="fixed inset-0 z-[97] flex items-center justify-center p-4 pointer-events-none"
          >
            <div
              className="w-full max-w-lg rounded-lg overflow-hidden pointer-events-auto flex flex-col max-h-[88vh]"
              style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", boxShadow: "0 24px 60px rgba(0,0,0,0.5)" }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="px-5 py-3 flex items-start justify-between gap-3" style={{ borderBottom: "1px solid var(--border)" }}>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold truncate" style={{ color: "var(--text-1)" }}>
                    {h ? `${h.voucher_type_name}${h.invoice_number ? ` · ${h.invoice_number}` : ""}` : "Voucher"}
                  </h3>
                  <p className="text-[12px] mt-0.5" style={{ color: "var(--text-4)" }}>
                    {h?.party_name ? `${h.party_name} · ` : ""}
                    {h?.invoice_date ? new Date(h.invoice_date).toLocaleDateString("en-IN") : ""}
                    {` · voucher #${tallyId}`}
                  </p>
                </div>
                <button onClick={onClose} className="p-1.5 rounded-md cursor-pointer flex-shrink-0" style={{ color: "var(--text-3)" }} aria-label="Close">
                  <X size={16} />
                </button>
              </div>

              {/* Body */}
              <div className="px-5 py-4 overflow-y-auto">
                {loading ? (
                  <div className="flex items-center gap-2 py-6 justify-center" style={{ color: "var(--text-4)" }}>
                    <Loader2 size={14} className="animate-spin" />
                    <span className="text-[12px]">Reading the voucher from your books…</span>
                  </div>
                ) : error ? (
                  <div className="flex items-start gap-2 px-3 py-2 rounded-md" style={{ background: "color-mix(in srgb, var(--red) 8%, var(--bg-primary))", border: "1px solid color-mix(in srgb, var(--red) 25%, var(--border))" }}>
                    <AlertTriangle size={13} style={{ color: "var(--red)", flexShrink: 0, marginTop: 1 }} />
                    <p className="text-[12px]" style={{ color: "var(--text-2)" }}>{error}</p>
                  </div>
                ) : data && data.lines.length > 0 ? (
                  <>
                    {voucherDoc && (
                      <div className="mb-3">
                        <ExportMenu doc={voucherDoc} />
                      </div>
                    )}
                    {/* Dr/Cr ledger table */}
                    <div className="rounded-md overflow-hidden" style={{ border: "1px solid var(--border)" }}>
                      <div className="grid grid-cols-[1fr_auto_auto] gap-x-4 px-3 py-1.5 text-[12px] uppercase tracking-wider font-semibold" style={{ background: "var(--bg-primary)", color: "var(--text-4)" }}>
                        <span>Ledger</span>
                        <span className="text-right w-20">Debit</span>
                        <span className="text-right w-20">Credit</span>
                      </div>
                      {data.lines.map((l, i) => (
                        <div
                          key={`${l.ledger_name}-${i}`}
                          className="grid grid-cols-[1fr_auto_auto] gap-x-4 px-3 py-2 text-[12px] items-center"
                          style={{ borderTop: "1px solid var(--border)", color: "var(--text-2)" }}
                        >
                          <span className="truncate">
                            {l.ledger_name}
                            {l.group_name ? <span className="text-[12px] ml-1" style={{ color: "var(--text-4)" }}>{l.group_name}</span> : null}
                          </span>
                          <span className="text-right w-20 tabular-nums" style={{ color: l.debit ? "var(--text-1)" : "var(--text-4)" }}>{l.debit ? inr(l.debit) : "—"}</span>
                          <span className="text-right w-20 tabular-nums" style={{ color: l.credit ? "var(--text-1)" : "var(--text-4)" }}>{l.credit ? inr(l.credit) : "—"}</span>
                        </div>
                      ))}
                      {/* Totals */}
                      <div className="grid grid-cols-[1fr_auto_auto] gap-x-4 px-3 py-2 text-[12px] font-bold items-center" style={{ borderTop: "2px solid var(--border)", background: "var(--bg-primary)", color: "var(--text-1)" }}>
                        <span>Total</span>
                        <span className="text-right w-20 tabular-nums">{inr(data.sumDebit)}</span>
                        <span className="text-right w-20 tabular-nums">{inr(data.sumCredit)}</span>
                      </div>
                    </div>

                    {/* Balance + verifiability */}
                    <div className="flex items-center gap-2 mt-3">
                      {data.balanced ? (
                        <span className="flex items-center gap-1 text-[12px] font-semibold px-2 py-1 rounded-md" style={{ color: "var(--green)", background: "color-mix(in srgb, var(--green) 12%, transparent)" }}>
                          <CheckCircle2 size={11} /> Balanced · Dr = Cr
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 text-[12px] font-semibold px-2 py-1 rounded-md" style={{ color: "var(--orange)", background: "color-mix(in srgb, var(--orange) 12%, transparent)" }}>
                          <AlertTriangle size={11} /> Dr ≠ Cr (partial lines)
                        </span>
                      )}
                    </div>

                    {h?.remarks ? (
                      <p className="text-[12px] mt-3 leading-relaxed" style={{ color: "var(--text-3)" }}>
                        <span className="font-semibold" style={{ color: "var(--text-4)" }}>Narration: </span>{h.remarks}
                      </p>
                    ) : null}

                    <div className="flex items-center gap-1.5 mt-3 text-[12px]" style={{ color: "var(--text-4)" }}>
                      <ShieldCheck size={11} style={{ color: "var(--green)" }} />
                      Straight from your Tally books — these are the exact posted ledger lines.
                    </div>
                  </>
                ) : (
                  <p className="text-[12px] py-6 text-center" style={{ color: "var(--text-4)" }}>No ledger lines found for this voucher.</p>
                )}
              </div>

              {/* Footer */}
              <div className="px-5 py-3 flex items-center justify-end" style={{ borderTop: "1px solid var(--border)" }}>
                <button onClick={onClose} className="text-[12px] font-semibold px-4 py-2 rounded-md cursor-pointer" style={{ background: "var(--bg-hover)", color: "var(--text-1)", border: "1px solid var(--border)" }}>
                  Close
                </button>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
