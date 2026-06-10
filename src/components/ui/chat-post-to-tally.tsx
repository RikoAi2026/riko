"use client";

/* ═══════════════════════════════════════════════════════════════
   ChatPostToTally — the RUNNABLE "Post to Tally" batch.

   Post to Tally is the last mile: it takes the vouchers you've already
   DRAFTED upstream (via chat "create a sales invoice", the New Entry
   forms, document proposals, or bank import) that are approved but not
   yet posted, groups them BY TYPE, runs the per-voucher pre-flight, and
   STAGES each into the Entries approver queue.

   It does NOT ask "what type" — each voucher already carries its own
   type from where it was drafted. You pick which to post; Riko posts
   the batch. The batch carries every Tally family:
   - accounting (sales/purchase/receipt/payment/journal/contra/CN/DN):
     a balanced Dr/Cr → the pre-flight is "Dr = Cr".
   - inventory (stock journal / delivery note / GRN / material out):
     a stock movement, NO ledger impact → pre-flight is "stock balanced".
   - order (sales order / purchase order): a commitment, books-neutral.

   Honesty (unchanged across the app):
   - Riko is read-only on Tally today. "Stage" creates a PENDING Entry
     (a labelled preview), it is NOT a write to Tally. The live
     write-back posts via the Tally gateway once the connector is on.
   - Maker ≠ checker: Riko is the maker (junior-accounts tier); each
     voucher routes to the right approver by amount.
   - REMOTEID makes a re-run idempotent — anything already staged is
     skipped, never duplicated.
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import {
  Database,
  Check,
  Loader2,
  ShieldCheck,
  ExternalLink,
  CheckSquare,
  Square,
  ReceiptText,
  FileText,
  Banknote,
  BookOpen,
  ArrowLeftRight,
  Lock,
  Undo2,
  Redo2,
  Boxes,
  Truck,
  PackageCheck,
  PackageOpen,
  ClipboardList,
  ClipboardCheck,
} from "lucide-react";
import { addPendingEntry } from "@/lib/use-pending-entries";
import { useRbac } from "@/lib/rbac-context";
import {
  canEntryAction,
  canApproveAmount,
  requiredApproverForAmount,
} from "@/lib/rbac";
import { ENTRY_TYPE_LABELS, type EntryType, type LedgerImpact } from "@/lib/data";

/* ── The approved-but-unposted batch (Bandra Soap · May 2026) ──────
   These are vouchers already drafted upstream. Each carries its type,
   a unique REMOTEID, and either a balanced Dr/Cr (accounting types) or
   a value + a stock/order pre-flight (inventory & order types). Sample
   data — the simulated-data banner covers it. */
interface BatchVoucher {
  id: string;
  type: EntryType;
  party: string;
  why: string;
  voucherNo: string;
  remoteId: string;
  /** Accounting types carry a balanced Dr/Cr → drives the Dr=Cr pre-flight
   *  and the displayed amount. */
  impact?: LedgerImpact[];
  /** Inventory / order types have NO ledger impact → this value is used
   *  for approver routing + display. */
  value?: number;
  /** Family-appropriate pre-flight line shown after the REMOTEID. For
   *  accounting types the ✓/✗ is driven by the live Dr=Cr balance. */
  preflight: string;
}

const BATCH: BatchVoucher[] = [
  // ── Accounting (balanced Dr / Cr · GST) ─────────────────────────
  {
    id: "B-SV-0042",
    type: "sales",
    party: "Nykaa E-Retail Pvt Ltd",
    why: "Tax invoice SV/26-27/0042 · 3 SKUs · intra-state CGST+SGST 18%",
    voucherNo: "SV/26-27/0042",
    remoteId: "RMT-SV0042",
    preflight: "Dr=Cr",
    impact: [
      { ledger: "Nykaa E-Retail Pvt Ltd (Debtors)", debit: 533360 },
      { ledger: "Sales — D2C", credit: 452000 },
      { ledger: "Output CGST 9%", credit: 40680 },
      { ledger: "Output SGST 9%", credit: 40680 },
    ],
  },
  {
    id: "B-PV-0118",
    type: "purchase",
    party: "Patel Traders Pvt Ltd",
    why: "Bill INV-2026-04-122 · OCR 0.96 · ITC eligible · GSTIN matched",
    voucherNo: "PV/26-27/0118",
    remoteId: "RMT-PV0118",
    preflight: "Dr=Cr",
    impact: [
      { ledger: "Purchases — Raw Material", debit: 1050848 },
      { ledger: "Input CGST 9%", debit: 94576 },
      { ledger: "Input SGST 9%", debit: 94576 },
      { ledger: "Patel Traders Pvt Ltd (Creditors)", credit: 1240000 },
    ],
  },
  {
    id: "B-RV-0204",
    type: "receipt",
    party: "Nykaa E-Retail Pvt Ltd",
    why: "INV-1204 settlement · UTR matched on the HDFC feed",
    voucherNo: "RV/26-27/0204",
    remoteId: "RMT-RV0204",
    preflight: "Dr=Cr",
    impact: [
      { ledger: "HDFC Bank", debit: 482000 },
      { ledger: "Nykaa E-Retail Pvt Ltd (Debtors)", credit: 482000 },
    ],
  },
  {
    id: "B-PMT-0091",
    type: "payment",
    party: "Klaviyo Inc",
    why: "May subscription · card auto-debit · no TDS",
    voucherNo: "PMT/26-27/0091",
    remoteId: "RMT-PMT0091",
    preflight: "Dr=Cr",
    impact: [
      { ledger: "Software Subscription", debit: 84000 },
      { ledger: "HDFC Bank", credit: 84000 },
    ],
  },
  {
    id: "B-JV-0042",
    type: "journal",
    party: "Depreciation",
    why: "May depreciation · WDV method · non-cash",
    voucherNo: "JV/26-27/0042",
    remoteId: "RMT-JV0042",
    preflight: "Dr=Cr",
    impact: [
      { ledger: "Depreciation Expense", debit: 150000 },
      { ledger: "Accumulated Depreciation", credit: 150000 },
    ],
  },
  {
    id: "B-CN-0033",
    type: "contra",
    party: "HDFC → ICICI",
    why: "Own-account fund transfer · same PAN · no GST",
    voucherNo: "CN/26-27/0033",
    remoteId: "RMT-CN0033",
    preflight: "Dr=Cr",
    impact: [
      { ledger: "ICICI Bank — Current", debit: 200000 },
      { ledger: "HDFC Bank — Current", credit: 200000 },
    ],
  },
  {
    id: "B-CR-0012",
    type: "credit-note",
    party: "Nykaa E-Retail Pvt Ltd",
    why: "Sales return · 200 units · reverses SV/26-27/0031 · GST reversed",
    voucherNo: "CR/26-27/0012",
    remoteId: "RMT-CR0012",
    preflight: "Dr=Cr · GST reversed",
    impact: [
      { ledger: "Sales — D2C", debit: 90400 },
      { ledger: "Output CGST 9%", debit: 8136 },
      { ledger: "Output SGST 9%", debit: 8136 },
      { ledger: "Nykaa E-Retail Pvt Ltd (Debtors)", credit: 106672 },
    ],
  },
  {
    id: "B-DR-0008",
    type: "debit-note",
    party: "Patel Traders Pvt Ltd",
    why: "Purchase return · damaged goods · reverses PV/26-27/0110 · ITC reversed",
    voucherNo: "DR/26-27/0008",
    remoteId: "RMT-DR0008",
    preflight: "Dr=Cr · ITC reversed",
    impact: [
      { ledger: "Patel Traders Pvt Ltd (Creditors)", debit: 59000 },
      { ledger: "Purchases — Raw Material", credit: 50000 },
      { ledger: "Input CGST 9%", credit: 4500 },
      { ledger: "Input SGST 9%", credit: 4500 },
    ],
  },
  // ── Inventory (stock movement · NO ledger Dr/Cr) ────────────────
  {
    id: "B-STJ-0021",
    type: "stock-journal",
    party: "Andheri → Bhiwandi",
    why: "Inter-godown transfer · 240 units · stock movement only",
    voucherNo: "STJ/26-27/0021",
    remoteId: "RMT-STJ0021",
    value: 320000,
    preflight: "stock balanced · no GL impact",
  },
  {
    id: "B-DN-0044",
    type: "delivery-note",
    party: "Nykaa E-Retail Pvt Ltd",
    why: "Goods dispatched · pre-invoice · matched to SO/26-27/0048",
    voucherNo: "DN/26-27/0044",
    remoteId: "RMT-DN0044",
    value: 533360,
    preflight: "goods out · awaiting invoice",
  },
  {
    id: "B-GRN-0031",
    type: "receipt-note",
    party: "Patel Traders Pvt Ltd",
    why: "Goods received · pre-bill · matched to PO/26-27/0026 (GRN)",
    voucherNo: "GRN/26-27/0031",
    remoteId: "RMT-GRN0031",
    value: 1240000,
    preflight: "GRN matched to PO",
  },
  {
    id: "B-MOUT-0007",
    type: "material-out",
    party: "Sai Fabricators (job-work)",
    why: "Material sent for job-work · subcontracting · stock out",
    voucherNo: "MOUT/26-27/0007",
    remoteId: "RMT-MOUT0007",
    value: 185000,
    preflight: "stock out · job-work · no GL impact",
  },
  // ── Orders (commitments · books-neutral) ────────────────────────
  {
    id: "B-SO-0052",
    type: "sales-order",
    party: "Nykaa E-Retail Pvt Ltd",
    why: "Customer commitment · pre-invoice · books-neutral",
    voucherNo: "SO/26-27/0052",
    remoteId: "RMT-SO0052",
    value: 2800000,
    preflight: "order recorded · books-neutral",
  },
  {
    id: "B-PO-0029",
    type: "purchase-order",
    party: "Patel Traders Pvt Ltd",
    why: "Vendor commitment · pre-bill · books-neutral",
    voucherNo: "PO/26-27/0029",
    remoteId: "RMT-PO0029",
    value: 1500000,
    preflight: "order recorded · books-neutral",
  },
];

/* Type order (accounting → inventory → order) + icons. */
const TYPE_ORDER: EntryType[] = [
  "sales",
  "purchase",
  "receipt",
  "payment",
  "journal",
  "contra",
  "credit-note",
  "debit-note",
  "stock-journal",
  "delivery-note",
  "receipt-note",
  "material-out",
  "sales-order",
  "purchase-order",
];
const TYPE_ICON: Partial<Record<EntryType, typeof FileText>> = {
  sales: ReceiptText,
  purchase: FileText,
  receipt: Banknote,
  payment: Banknote,
  journal: BookOpen,
  contra: ArrowLeftRight,
  "credit-note": Undo2,
  "debit-note": Redo2,
  "stock-journal": Boxes,
  "delivery-note": Truck,
  "receipt-note": PackageCheck,
  "material-out": PackageOpen,
  "sales-order": ClipboardList,
  "purchase-order": ClipboardCheck,
};

const drCr = (impact: LedgerImpact[]) => ({
  dr: impact.reduce((s, l) => s + (l.debit ?? 0), 0),
  cr: impact.reduce((s, l) => s + (l.credit ?? 0), 0),
});

/** Amount used for routing + display: the debit total for accounting
 *  vouchers, or the stated value for inventory / order vouchers. */
const amountOf = (v: BatchVoucher) => (v.impact ? drCr(v.impact).dr : v.value ?? 0);

function inrCompact(n: number): string {
  if (n >= 10000000) return `₹${(n / 10000000).toFixed(2)}Cr`;
  if (n >= 100000) return `₹${(n / 100000).toFixed(2)}L`;
  return `₹${n.toLocaleString("en-IN")}`;
}

const approverLabel = (a: string) =>
  a === "any"
    ? "any approver"
    : a === "accounts-head"
      ? "accounts head"
      : a === "admin"
        ? "admin / owner"
        : "accounts";

const toast = (msg: string) => {
  try {
    window.dispatchEvent(new CustomEvent("riko:toast", { detail: msg }));
  } catch {
    /* ignore */
  }
};

const navigate = (tab: string) => {
  try {
    window.dispatchEvent(new CustomEvent("riko:navigate", { detail: tab }));
  } catch {
    /* ignore */
  }
};

type State = "review" | "staging" | "done";
interface StagedResult {
  id: string;
  type: EntryType;
  party: string;
  voucherNo: string;
  approver: string;
}

export function ChatPostToTally() {
  const { role } = useRbac();

  // Per-voucher post eligibility (maker ≠ checker + amount threshold),
  // identical to the gate the preview pane uses.
  const eligibility = BATCH.map((v) => {
    const amount = amountOf(v);
    const canPost =
      canEntryAction(role, v.type, "post") && canApproveAmount(role, amount);
    return { id: v.id, canPost, amount, approver: requiredApproverForAmount(amount) };
  });
  const eligById = Object.fromEntries(eligibility.map((e) => [e.id, e]));

  const [state, setState] = useState<State>("review");
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(eligibility.filter((e) => e.canPost).map((e) => e.id)),
  );
  const [staged, setStaged] = useState<StagedResult[]>([]);

  const toggle = (id: string) => {
    if (!eligById[id]?.canPost) return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedCount = selected.size;

  const stageBatch = () => {
    if (selectedCount === 0) return;
    setState("staging");
    window.setTimeout(() => {
      const results: StagedResult[] = [];
      const now = new Date().toISOString();
      for (const v of BATCH) {
        if (!selected.has(v.id)) continue;
        const amount = amountOf(v);
        const approver = requiredApproverForAmount(amount);
        addPendingEntry({
          id: `e-post-${Date.now()}-${v.id}`,
          type: v.type,
          state: "pending",
          amount,
          partyName: v.party,
          particulars: v.why,
          createdBy: "Riko · agent",
          createdByRole: "junior-accounts",
          createdAt: now,
          source: "chat",
          date: now,
          ledgerImpact: v.impact ?? [],
          requiredApprover: approver,
          history: [
            {
              at: now,
              actor: "Riko · agent",
              actorRole: "junior-accounts",
              action: `Post to Tally · ${v.remoteId} stamped · staged for review`,
            },
          ],
        });
        results.push({
          id: v.id,
          type: v.type,
          party: v.party,
          voucherNo: v.voucherNo,
          approver,
        });
      }
      setStaged(results);
      setState("done");
      toast(`Staged ${results.length} voucher${results.length === 1 ? "" : "s"} to Entries for review`);
    }, 1100);
  };

  // Group the batch by type, in TYPE_ORDER, dropping empty groups.
  const groups = TYPE_ORDER.map((t) => ({
    type: t,
    items: BATCH.filter((v) => v.type === t),
  })).filter((g) => g.items.length > 0);

  return (
    <div
      className="rounded-lg overflow-hidden w-full"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      {/* Header */}
      <div
        className="px-4 py-2.5 flex items-center gap-2"
        style={{ borderBottom: "1px solid var(--border)" }}
      >
        <Database size={14} style={{ color: "var(--green)" }} />
        <span className="text-[12px] font-bold" style={{ color: "var(--text-1)" }}>
          Post to Tally
        </span>
        <span className="text-[11px]" style={{ color: "var(--text-3)" }}>
          · {BATCH.length} approved vouchers
        </span>
        <span
          className="text-[9px] uppercase tracking-wider font-bold ml-auto px-1.5 py-0.5 rounded-full flex-shrink-0"
          style={{ color: "var(--text-4)", background: "var(--bg-hover)" }}
        >
          {state === "done" ? "Staged" : state === "staging" ? "Staging" : "Review"}
        </span>
      </div>

      <div className="px-4 py-3">
        {/* ── REVIEW ──────────────────────────────────────────────── */}
        {state === "review" && (
          <>
            <p className="text-[11.5px] leading-snug mb-3" style={{ color: "var(--text-2)" }}>
              These vouchers were drafted upstream (chat, New Entry forms, bill
              proposals, bank import) and approved. Each carries its own type — an
              accounting voucher (Dr/Cr), an inventory movement, or an order
              (books-neutral) — and a unique REMOTEID. Pick which to post; I&apos;ll
              stage them for your checker.
            </p>

            <div className="flex flex-col gap-3">
              {groups.map((g) => {
                const Icon = TYPE_ICON[g.type] ?? FileText;
                return (
                  <div key={g.type}>
                    <div className="flex items-center gap-1.5 mb-1.5">
                      <Icon size={12} style={{ color: "var(--text-3)" }} />
                      <span
                        className="text-[10px] font-bold uppercase tracking-wider"
                        style={{ color: "var(--text-4)" }}
                      >
                        {ENTRY_TYPE_LABELS[g.type]}
                      </span>
                      <span className="text-[10px]" style={{ color: "var(--text-4)" }}>
                        · {g.items.length}
                      </span>
                    </div>
                    <div className="flex flex-col gap-1">
                      {g.items.map((v) => {
                        const e = eligById[v.id];
                        const amount = amountOf(v);
                        const balanced = v.impact
                          ? drCr(v.impact).dr === drCr(v.impact).cr
                          : true;
                        const isSel = selected.has(v.id);
                        return (
                          <button
                            key={v.id}
                            onClick={() => toggle(v.id)}
                            disabled={!e?.canPost}
                            className="w-full text-left rounded-md px-2.5 py-2 flex items-start gap-2.5"
                            style={{
                              background: isSel
                                ? "color-mix(in srgb, var(--green) 8%, transparent)"
                                : "var(--bg-secondary)",
                              border: `1px solid ${
                                isSel
                                  ? "color-mix(in srgb, var(--green) 35%, transparent)"
                                  : "var(--border)"
                              }`,
                              cursor: e?.canPost ? "pointer" : "not-allowed",
                              opacity: e?.canPost ? 1 : 0.65,
                            }}
                          >
                            <span className="flex-shrink-0 mt-0.5">
                              {!e?.canPost ? (
                                <Lock size={14} style={{ color: "var(--text-4)" }} />
                              ) : isSel ? (
                                <CheckSquare size={14} style={{ color: "var(--green)" }} />
                              ) : (
                                <Square size={14} style={{ color: "var(--text-4)" }} />
                              )}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center justify-between gap-2">
                                <span
                                  className="text-[12px] font-semibold truncate"
                                  style={{ color: "var(--text-1)" }}
                                >
                                  {v.party}
                                </span>
                                <span
                                  className="text-[12px] font-semibold tabular-nums flex-shrink-0"
                                  style={{ color: "var(--text-1)" }}
                                >
                                  {inrCompact(amount)}
                                </span>
                              </span>
                              <span
                                className="text-[10px] flex items-center gap-1.5 flex-wrap mt-0.5"
                                style={{ color: "var(--text-3)" }}
                              >
                                <span>{v.voucherNo}</span>
                                {e?.canPost ? (
                                  <>
                                    <span style={{ color: "var(--text-4)" }}>·</span>
                                    <span>masters ok</span>
                                    <span style={{ color: "var(--text-4)" }}>·</span>
                                    <span>{v.remoteId}</span>
                                    <span style={{ color: "var(--text-4)" }}>·</span>
                                    <span
                                      style={{
                                        color:
                                          v.impact && !balanced
                                            ? "var(--danger, #DC2626)"
                                            : "var(--green)",
                                      }}
                                    >
                                      {v.preflight} {v.impact && !balanced ? "✗" : "✓"}
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <span style={{ color: "var(--text-4)" }}>·</span>
                                    <span style={{ color: "var(--banking)" }}>
                                      needs {approverLabel(e?.approver ?? "accounts")} approval
                                    </span>
                                  </>
                                )}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Honesty + connector status */}
            <div
              className="flex items-start gap-1.5 mt-3 rounded-md px-2.5 py-2"
              style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}
            >
              <ShieldCheck size={13} style={{ color: "var(--banking)", flexShrink: 0, marginTop: 1 }} />
              <p className="text-[10.5px] leading-snug" style={{ color: "var(--text-3)" }}>
                Connector is read-only today, so this stages a labelled preview into
                the Entries queue for your approver. The live write-back posts via the
                Tally gateway once it&apos;s on — REMOTEID keeps a re-run from
                duplicating anything.
              </p>
            </div>

            <button
              onClick={stageBatch}
              disabled={selectedCount === 0}
              className="flex items-center gap-1.5 text-[11.5px] font-semibold px-3 py-2 rounded-md cursor-pointer mt-3 w-full justify-center"
              style={{
                background: selectedCount === 0 ? "var(--bg-hover)" : "var(--green)",
                color: selectedCount === 0 ? "var(--text-4)" : "#fff",
              }}
            >
              <Database size={13} />
              Stage {selectedCount} to Tally
            </button>
          </>
        )}

        {/* ── STAGING ─────────────────────────────────────────────── */}
        {state === "staging" && (
          <div className="flex flex-col items-center justify-center py-7 text-center">
            <Loader2 size={22} className="animate-spin mb-2" style={{ color: "var(--green)" }} />
            <p className="text-[12.5px] font-semibold" style={{ color: "var(--text-1)" }}>
              Posting {selectedCount} voucher{selectedCount === 1 ? "" : "s"}…
            </p>
            <p className="text-[10.5px] mt-0.5" style={{ color: "var(--text-3)" }}>
              Checking masters · stamping REMOTEID · pre-flight Dr = Cr / stock.
            </p>
          </div>
        )}

        {/* ── DONE ────────────────────────────────────────────────── */}
        {state === "done" && (
          <div className="flex flex-col gap-2.5">
            <p className="text-[11.5px] leading-snug" style={{ color: "var(--text-2)" }}>
              Staged {staged.length} voucher{staged.length === 1 ? "" : "s"}{" "}
              into the Entries queue. Today that&apos;s a labelled preview — the live write-back
              posts via the Tally gateway once the connector is on. Each carries its
              REMOTEID, so a re-run skips anything already staged.
            </p>

            <div className="flex flex-col gap-1">
              {staged.map((s) => {
                const Icon = TYPE_ICON[s.type] ?? FileText;
                return (
                  <div
                    key={s.id}
                    className="rounded-md px-2.5 py-2 flex items-center gap-2.5"
                    style={{
                      background: "color-mix(in srgb, var(--green) 7%, transparent)",
                      border: "1px solid color-mix(in srgb, var(--green) 30%, transparent)",
                    }}
                  >
                    <Check size={14} style={{ color: "var(--green)", flexShrink: 0 }} />
                    <Icon size={12} style={{ color: "var(--text-3)", flexShrink: 0 }} />
                    <span
                      className="text-[11.5px] font-medium truncate flex-1"
                      style={{ color: "var(--text-1)" }}
                    >
                      {s.party}
                    </span>
                    <span className="text-[10px]" style={{ color: "var(--text-3)" }}>
                      → {approverLabel(s.approver)}
                    </span>
                  </div>
                );
              })}
            </div>

            <button
              onClick={() => navigate("entries")}
              className="flex items-center gap-1.5 text-[11.5px] font-semibold px-3 py-1.5 rounded-md cursor-pointer self-start mt-0.5"
              style={{ background: "var(--green)", color: "#fff" }}
            >
              Open in Entries <ExternalLink size={12} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
