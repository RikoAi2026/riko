"use client";

/* ═══════════════════════════════════════════════════════════════
   Create Entry — manual master/voucher creation, saved to Riko's books.

   Three tabs: Voucher · Ledger · Stocks (group creation is deliberately
   NOT exposed to users). Every creator writes sync-shape rows (negative
   tally_id, created_via_app = true, pushed_to_tally = false) so the
   connector can push them into Tally on its next sync; each form shows a
   paginated list of the records created here with their push status.

   Dropdowns are live data, keyed to the selected company:
   - Voucher Type ← get_distinct_voucher_types
   - Ledger / Party ← get_company_ledgers
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  FileText,
  BookOpen,
  Package,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  CloudUpload,
  ChevronDown,
  Search,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useRpc, useLiveCompany } from "@/lib/live-data";
import { useAuth } from "@/lib/auth-context";
import {
  createVoucher,
  createLedger,
  createStockItem,
  listAppCreatedRecords,
  listPendingBills,
  type PendingBill,
  type LedgerOption,
  type StockItemOption,
  type CreateVoucherResult,
  type LedgerGroupOption,
  type StockGroupOption,
  type UnitOption,
  type CreateLedgerResult,
  type CreateStockItemResult,
  type AppRecordType,
  type AppCreatedRecord,
} from "@/lib/create-entry-live";

/* ── Tabs ───────────────────────────────────────────────────── */

type CreateTab = "voucher" | "ledger" | "stocks";

const TABS: { key: CreateTab; label: string; icon: LucideIcon }[] = [
  { key: "voucher", label: "Voucher", icon: FileText },
  { key: "ledger", label: "Ledger", icon: BookOpen },
  { key: "stocks", label: "Stocks", icon: Package },
];

/* ── Shared field styles ────────────────────────────────────── */

const fieldStyle: React.CSSProperties = {
  background: "var(--bg-surface)",
  border: "1px solid var(--border)",
  color: "var(--text-1)",
};

const labelCls = "block text-[12px] font-semibold mb-1";
// No width here — header fields add w-full, line-row fields set their own
// widths (w-full + w-[70px] on one element fight in the generated CSS).
const baseFieldCls = "text-[13px] px-3 py-2 rounded-lg outline-none";
const inputCls = `w-full ${baseFieldCls}`;

function fmtINR(v: number): string {
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/* ── Voucher form state ─────────────────────────────────────── */

interface LineDraft {
  key: number;
  ledgerId: string; // ledger tally_id as string ("" = unset)
  /* A line is either a debit or a credit, never both — the UI renders this as
     two columns (Debit | Credit) but only the active side holds the value. */
  side: "debit" | "credit";
  amount: string;
  /* true while the amount is the auto-calculated GST (Duties & Taxes ledger
     + stock items with a GST rate); a manual edit clears it. */
  autoGst: boolean;
}

let lineKey = 1;
const newLine = (side: LineDraft["side"]): LineDraft => ({
  key: lineKey++,
  ledgerId: "",
  side,
  amount: "",
  autoGst: false,
});

/* GST helpers for Duties & Taxes ledger lines: the taxable base comes from
   the voucher's stock lines (qty × rate × the item's GST rate). CGST/SGST
   ledgers carry half the rate each; IGST (or an unnamed tax ledger) the full
   rate. */
const DUTIES_GROUP = "duties & taxes";
const gstFactorFor = (ledgerName: string): number =>
  /\b[cs]gst\b/i.test(ledgerName) ? 0.5 : 1;

/* One inventory (stock) row of the draft. */
interface StockDraft {
  key: number;
  stockId: string; // stock tally_id as string ("" = unset)
  qty: string;
  rate: string;
}

let stockKey = 1;
const newStock = (): StockDraft => ({ key: stockKey++, stockId: "", qty: "", rate: "" });

const today = () => new Date().toISOString().slice(0, 10);

/* Tally's built-in accounting voucher types — always present in any company,
   even before one is used. Merged with the company's actual distinct types
   (get_distinct_voucher_types) so the dropdown always offers the full set. */
const STANDARD_VOUCHER_TYPES = [
  "Contra",
  "Payment",
  "Receipt",
  "Journal",
  "Sales",
  "Purchase",
  "Credit Note",
  "Debit Note",
];

/* Tally's sales-invoice conventions: the party on a Sales voucher is a
   debtor/creditor ledger, and the nominal side is a "Sales Accounts" ledger. */
const normGroup = (g: string | null | undefined) => (g ?? "").trim().toLowerCase();
const SALES_PARTY_GROUPS = new Set(["sundry debtors", "sundry creditors"]);
const SALES_LEDGER_GROUP = "sales accounts";

/* Ledger lines carry their own Dr/Cr; the party ledger is not typed, it
   auto-balances the voucher by taking whatever is needed on the short side.
   This set is Tally's convention for which side the party sits on per voucher
   type, and it seeds the default side of a new ledger line (the opposite one). */
const PARTY_DEBIT_TYPES = new Set(["sales", "debit note", "payment"]);

/* Pure-accounting voucher types never carry inventory in Tally — the Stock
   items block is hidden (and any drafted stock lines dropped) for these. */
const NO_STOCK_TYPES = new Set(["receipt", "payment", "contra", "journal"]);

/* Against Reference (bill-wise), like Tally: Receipt/Journal settle the
   party's pending SALES bills (receivables); Payment settles pending
   PURCHASE bills (payables). */
const AGST_REF_TYPES: Record<string, "receivable" | "payable"> = {
  receipt: "receivable",
  journal: "receivable",
  payment: "payable",
};

export function CreateEntryScreen() {
  const [activeTab, setActiveTab] = useState<CreateTab>("voucher");

  return (
    <div className="max-w-4xl space-y-5">
      {/* Header */}
      <div>
        <h1 className="text-xl md:text-2xl font-bold" style={{ color: "var(--text-1)" }}>
          Create Entry
        </h1>
        <p className="text-[13px] mt-0.5" style={{ color: "var(--text-3)" }}>
          Create vouchers, ledgers and stock items — saved in Riko now, pushed to
          Tally on the next sync.
        </p>
      </div>

      {/* Tab bar (same idiom as Entries) */}
      <div
        data-testid="create-entry-tabs"
        className="flex items-center gap-1 overflow-x-auto -mx-4 px-4 pb-1"
        style={{ borderBottom: "1px solid var(--border)" }}
      >
        {TABS.map((t) => {
          const active = activeTab === t.key;
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              onClick={() => setActiveTab(t.key)}
              className="flex items-center gap-1.5 text-xs font-semibold px-3 py-2.5 whitespace-nowrap cursor-pointer transition-colors"
              style={{
                color: active ? "var(--text-1)" : "var(--text-3)",
                borderBottom: active ? "2px solid var(--green)" : "2px solid transparent",
                marginBottom: "-1px",
              }}
            >
              <Icon size={13} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === "voucher" && <VoucherForm />}
      {activeTab === "ledger" && <LedgerForm />}
      {activeTab === "stocks" && <StockItemForm />}
    </div>
  );
}

/* ── Search combobox ────────────────────────────────────────────
   Searchable single-select over an id/label/sub list. A company can have
   tens of thousands of ledgers (co 77 ≈ 30k), so a native <select> that
   renders every option janks the browser — this renders only the matches
   (capped) while keeping every item reachable by typing. Reused for both
   ledgers and stock items. */
interface ComboItem {
  id: string;
  label: string;
  sub?: string | null;
}

function SearchCombobox({
  items,
  value,
  onChange,
  placeholder,
  loading,
  ariaLabel,
  noun,
}: {
  items: ComboItem[];
  value: string; // item id as string ("" = unset)
  onChange: (v: string) => void;
  placeholder: string;
  loading?: boolean;
  ariaLabel: string;
  noun: string; // plural, e.g. "ledgers" / "stock items"
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);

  const selected = useMemo(() => items.find((it) => it.id === value) ?? null, [items, value]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? items.filter(
          (it) =>
            it.label.toLowerCase().includes(q) || (it.sub ?? "").toLowerCase().includes(q),
        )
      : items;
    return list.slice(0, 100);
  }, [items, query]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const pick = (it: ComboItem) => {
    onChange(it.id);
    setOpen(false);
    setQuery("");
  };

  return (
    <div ref={wrapRef} className="relative w-full">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`${baseFieldCls} w-full flex items-center justify-between gap-2 text-left`}
        style={fieldStyle}
        aria-label={ariaLabel}
      >
        <span className="truncate" style={{ color: selected ? "var(--text-1)" : "var(--text-4)" }}>
          {loading ? `Loading ${noun}…` : selected ? selected.label : placeholder}
        </span>
        <span className="flex items-center gap-1 flex-shrink-0">
          {selected && (
            <span
              onClick={(e) => {
                e.stopPropagation();
                onChange("");
              }}
              className="p-0.5 rounded cursor-pointer hover:opacity-70"
              style={{ color: "var(--text-4)" }}
              aria-label="Clear selection"
            >
              <X size={13} />
            </span>
          )}
          <ChevronDown size={14} style={{ color: "var(--text-4)" }} />
        </span>
      </button>

      {open && (
        <div
          className="absolute z-30 mt-1 w-full rounded-lg overflow-hidden"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border)",
            boxShadow: "0 12px 32px rgba(0,0,0,0.28)",
          }}
        >
          <div className="p-2" style={{ borderBottom: "1px solid var(--border)" }}>
            <div
              className="flex items-center gap-2 px-2 py-1.5 rounded-md"
              style={{ background: "var(--bg-secondary)" }}
            >
              <Search size={13} style={{ color: "var(--text-4)" }} />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search ${noun}…`}
                className="w-full bg-transparent outline-none text-[13px]"
                style={{ color: "var(--text-1)" }}
              />
            </div>
          </div>
          <div className="max-h-64 overflow-y-auto">
            {matches.length === 0 ? (
              <div className="px-3 py-3 text-[12px]" style={{ color: "var(--text-4)" }}>
                {loading ? "Loading…" : `No ${noun} match.`}
              </div>
            ) : (
              matches.map((it) => {
                const isSel = it.id === value;
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => pick(it)}
                    className="w-full text-left px-3 py-2 flex flex-col cursor-pointer"
                    style={{
                      background: isSel
                        ? "color-mix(in srgb, var(--green) 12%, transparent)"
                        : "transparent",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = "var(--bg-hover)";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = isSel
                        ? "color-mix(in srgb, var(--green) 12%, transparent)"
                        : "transparent";
                    }}
                  >
                    <span className="text-[13px] truncate" style={{ color: "var(--text-1)" }}>
                      {it.label}
                    </span>
                    {it.sub && (
                      <span className="text-[11px] truncate" style={{ color: "var(--text-4)" }}>
                        {it.sub}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
          {query.trim() === "" && items.length > matches.length && (
            <div
              className="px-3 py-1.5 text-[11px]"
              style={{ color: "var(--text-4)", borderTop: "1px solid var(--border)" }}
            >
              Showing {matches.length} of {items.length.toLocaleString("en-IN")} — type to search
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ── Voucher tab ────────────────────────────────────────────── */

function VoucherForm() {
  const cid = useLiveCompany();
  const { user } = useAuth();

  /* Live dropdown data, keyed to the selected company. */
  const typesQ = useRpc<string>(
    "get_distinct_voucher_types",
    cid ? { p_company_id: cid } : null,
  );
  // p_limit above the largest company's ledger count (co 77 ≈ 30.5k) so every
  // ledger loads; the searchable combobox keeps a 30k list usable.
  const ledgersQ = useRpc<LedgerOption>(
    "get_company_ledgers",
    cid ? { p_company_id: cid, p_search: null, p_limit: 40000, p_offset: 0 } : null,
  );
  // Stock items for the inventory section (a few hundred to ~900 per company).
  const stockQ = useRpc<StockItemOption>(
    "get_company_stock_items",
    cid ? { p_company_id: cid, p_search: null, p_limit: 20000, p_offset: 0 } : null,
  );

  // All distinct voucher types from Tally: the built-in accounting types
  // (always available) unioned with the company's actual distinct types.
  const voucherTypes = useMemo(() => {
    const fromDb = (typesQ.data ?? []).filter(
      (t): t is string => typeof t === "string" && t.trim().length > 0,
    );
    const seen = new Set<string>();
    const out: string[] = [];
    for (const t of [...STANDARD_VOUCHER_TYPES, ...fromDb]) {
      const name = t.trim();
      const key = name.toLowerCase();
      if (name && !seen.has(key)) {
        seen.add(key);
        out.push(name);
      }
    }
    return out;
  }, [typesQ.data]);

  const ledgers = useMemo(() => ledgersQ.data ?? [], [ledgersQ.data]);
  const stockItems = useMemo(() => stockQ.data ?? [], [stockQ.data]);

  // Combobox-ready item lists (memoized so a 30k list isn't re-mapped per render).
  const ledgerItems = useMemo<ComboItem[]>(
    () =>
      ledgers.map((l) => ({
        id: String(l.ledger_tally_id),
        label: l.ledger_name,
        sub: l.primary_group,
      })),
    [ledgers],
  );
  const stockComboItems = useMemo<ComboItem[]>(
    () =>
      stockItems.map((s) => ({
        id: String(s.stock_tally_id),
        label: s.name,
        sub: [s.stock_group_name, s.unit_name].filter(Boolean).join(" · ") || null,
      })),
    [stockItems],
  );

  /* Form state. Party is a header field (Tally's "Party A/c name"); ledger
     lines start as one Dr/Cr row, add/remove for the rest. Stock lines
     start empty. */
  const [voucherType, setVoucherType] = useState("");
  const [date, setDate] = useState(today());
  const [voucherNo, setVoucherNo] = useState("");
  const [reference, setReference] = useState("");
  const [partyId, setPartyId] = useState("");
  const [salesLedgerId, setSalesLedgerId] = useState("");
  const [narration, setNarration] = useState("");
  const [lines, setLines] = useState<LineDraft[]>([newLine("debit")]);
  const [stocks, setStocks] = useState<StockDraft[]>([]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<CreateVoucherResult | null>(null);
  const [savedTick, setSavedTick] = useState(0);

  const isSales = voucherType.trim().toLowerCase() === "sales";

  /* Which side Tally puts the party on for this voucher type, and therefore
     the side a fresh ledger line defaults to (the opposite one — that is where
     the nominal/bank leg sits). Any line can be moved to the other column. */
  const partyDebits = PARTY_DEBIT_TYPES.has(voucherType.trim().toLowerCase());
  const defaultLineSide: LineDraft["side"] = partyDebits ? "credit" : "debit";

  /* Party options: a Sales voucher's party is a Sundry Debtor/Creditor;
     every other type offers all ledgers. */
  const partyItems = useMemo<ComboItem[]>(
    () =>
      isSales
        ? ledgerItems.filter((it) => SALES_PARTY_GROUPS.has(normGroup(it.sub)))
        : ledgerItems,
    [ledgerItems, isSales],
  );

  /* Sales-ledger options: the company's "Sales Accounts" ledgers. */
  const salesLedgerItems = useMemo<ComboItem[]>(
    () => ledgerItems.filter((it) => normGroup(it.sub) === SALES_LEDGER_GROUP),
    [ledgerItems],
  );

  /* Ledger-line options: party ledgers (Sundry Debtors/Creditors) are picked
     in the Party field, so the lines offer everything EXCEPT them. */
  const lineLedgerItems = useMemo<ComboItem[]>(
    () => ledgerItems.filter((it) => !SALES_PARTY_GROUPS.has(normGroup(it.sub))),
    [ledgerItems],
  );

  /* The dropdowns are company-keyed, so a company switch would leave stale
     selections pointing at another company's ledgers — clear the whole draft. */
  const prevCid = useRef(cid);
  useEffect(() => {
    if (prevCid.current === cid) return;
    prevCid.current = cid;
    setVoucherType("");
    setDate(today());
    setVoucherNo("");
    setReference("");
    setPartyId("");
    setSalesLedgerId("");
    setNarration("");
    setLines([newLine("debit")]);
    setStocks([]);
    setError(null);
    setSaved(null);
  }, [cid]);

  /* Keep the Sales-only fields consistent with the voucher type: drop a
     party outside Sundry Debtors/Creditors when switching TO Sales, and
     drop the sales ledger when switching away. */
  useEffect(() => {
    if (!isSales) {
      setSalesLedgerId("");
      return;
    }
    if (partyId && !partyItems.some((it) => it.id === partyId)) setPartyId("");
  }, [isSales, partyId, partyItems]);

  /* Receipt/Payment/Contra/Journal are pure-accounting vouchers — no
     inventory in Tally. Hide the Stock items block and drop any drafted
     stock lines when switching to one of them. */
  const noStock = NO_STOCK_TYPES.has(voucherType.trim().toLowerCase());
  useEffect(() => {
    if (noStock) setStocks([]);
  }, [noStock]);

  /* ── Against Reference (bill-wise) ──────────────────────────────────
     For Receipt/Journal (receivables) and Payment (payables): once a party
     is picked, load their pending bills and let the user allocate this
     voucher's amount against them (Agst Ref). Unallocated remainder is
     saved as On Account, exactly like Tally. */
  const agstKind = AGST_REF_TYPES[voucherType.trim().toLowerCase()] ?? null;
  const partyName = useMemo(
    () => ledgers.find((l) => String(l.ledger_tally_id) === partyId)?.ledger_name ?? null,
    [ledgers, partyId],
  );
  const [pendingBills, setPendingBills] = useState<PendingBill[] | null>(null);
  const [billsLoading, setBillsLoading] = useState(false);
  /* Receipt/Journal: user TYPES an amount per bill. Payment: user only TICKS
     which purchase bills this payment settles — the amounts come from the
     ledger lines (see selectedAllocs below), so nothing is typed. */
  const [billAllocs, setBillAllocs] = useState<Record<string, string>>({});
  const [billSel, setBillSel] = useState<Record<string, boolean>>({});
  const agstSelectMode = agstKind === "payable";

  useEffect(() => {
    setBillAllocs({});
    setBillSel({});
    setPendingBills(null);
    if (!cid || !agstKind || !partyName) return;
    let mounted = true;
    setBillsLoading(true);
    listPendingBills(cid, partyName, agstKind)
      .then((rows) => {
        if (!mounted) return;
        setPendingBills(rows);
        setBillsLoading(false);
      })
      .catch(() => {
        if (!mounted) return;
        setPendingBills([]);
        setBillsLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [cid, agstKind, partyName]);

  const allocOf = (name: string) => {
    const n = parseFloat(billAllocs[name] ?? "");
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
  };
  const allocTotal = Object.keys(billAllocs).reduce((s, k) => s + allocOf(k), 0);

  const updateLine = (key: number, patch: Partial<LineDraft>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  /* Two columns, one value: typing in the Debit box moves the line to the debit
     side (emptying Credit) and vice versa. Clearing the column the line is NOT
     on is a no-op — otherwise backspacing in the empty box would wipe the
     amount held by the other one. */
  const setLineSide = (key: number, side: LineDraft["side"], raw: string) =>
    setLines((ls) =>
      ls.map((l) => {
        if (l.key !== key) return l;
        if (raw.trim() === "" && l.side !== side) return l;
        return { ...l, side, amount: raw, autoGst: false };
      }),
    );
  const updateStock = (key: number, patch: Partial<StockDraft>) =>
    setStocks((ss) => ss.map((s) => (s.key === key ? { ...s, ...patch } : s)));

  const amountOf = (l: LineDraft) => {
    const n = parseFloat(l.amount);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
  };

  // Stock line helpers. qty × rate = the stock line's amount.
  const numOr0 = (v: string) => {
    const n = parseFloat(v);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  const stockValueOf = (s: StockDraft) => Math.round(numOr0(s.qty) * numOr0(s.rate) * 100) / 100;
  const stockTotal = stocks.reduce((sum, s) => sum + stockValueOf(s), 0);

  /* GST base from the stock lines: Σ line value × the item's own GST rate.
     Feeds the auto-filled amount of Duties & Taxes ledger lines. */
  const stockGstTotal = stocks.reduce((sum, s) => {
    const item = stockItems.find((x) => String(x.stock_tally_id) === s.stockId);
    const rate = item?.gst_rate != null ? Number(item.gst_rate) : 0;
    return sum + (stockValueOf(s) * (Number.isFinite(rate) ? rate : 0)) / 100;
  }, 0);

  const ledgerOf = (id: string) => ledgers.find((l) => String(l.ledger_tally_id) === id);
  const isDutiesLedger = (led?: LedgerOption) => normGroup(led?.primary_group) === DUTIES_GROUP;
  const autoGstAmount = (led: LedgerOption) =>
    Math.round(stockGstTotal * gstFactorFor(led.ledger_name) * 100) / 100;

  /* Keep auto-filled GST lines in step as stock lines change; manually
     edited amounts (autoGst=false) are never touched. */
  useEffect(() => {
    setLines((ls) =>
      ls.map((l) => {
        if (!l.autoGst || l.ledgerId === "") return l;
        const led = ledgers.find((x) => String(x.ledger_tally_id) === l.ledgerId);
        if (!led || normGroup(led.primary_group) !== DUTIES_GROUP) return l;
        const amt = Math.round(stockGstTotal * gstFactorFor(led.ledger_name) * 100) / 100;
        const next = amt > 0 ? String(amt) : "";
        return next === l.amount ? l : { ...l, amount: next };
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stockGstTotal]);

  /* Each ledger line carries its own Dr/Cr. On a Sales voucher the stock total
     flows in through the selected Sales ledger, which sits opposite the party.
     The party ledger is never typed: it takes whatever balances the voucher, on
     whichever side is short. So the voucher total is the larger of the two
     sides — after the party line is added, both sides equal it. */
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const linesDr = lines.reduce((s, l) => s + (l.side === "debit" ? amountOf(l) : 0), 0);
  const linesCr = lines.reduce((s, l) => s + (l.side === "credit" ? amountOf(l) : 0), 0);
  const salesAmt = isSales && salesLedgerId !== "" ? round2(stockTotal) : 0;
  const drTotal = round2(linesDr + (partyDebits ? 0 : salesAmt));
  const crTotal = round2(linesCr + (partyDebits ? salesAmt : 0));
  const partyAmt = round2(Math.abs(drTotal - crTotal));
  const partyIsDebit = drTotal < crTotal;
  const grandTotal = Math.max(drTotal, crTotal);
  /* Dr already equals Cr, so the party line would be ₹0 and the voucher would
     save with no party leg (and nothing for bill allocations to attach to). */
  const partyHasNothingToBalance = grandTotal > 0 && partyAmt <= 0.005;

  /* Payment (select mode): the allocation amounts are DERIVED from the ledger
     lines — the party's balancing amount is applied to the ticked bills
     oldest-first, each taking at most its outstanding. Whatever is left over is
     saved On Account by create_voucher. Nothing to type, and it can never
     over-allocate. Receipt/Journal keep the typed per-bill amounts.

     Note this settles against partyAmt, NOT the voucher total: bills hang off
     the party's ledger entry, and once lines can sit on either side the two
     diverge (e.g. Bank Dr 5,000 with Discount Cr 500 → party carries 4,500). */
  const outstandingOf = (b: PendingBill) => {
    const n = Number(b.outstanding_amount ?? 0);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
  };
  const selectedAllocs = useMemo(() => {
    if (!agstSelectMode || !pendingBills) return [] as { name: string; amount: number }[];
    let left = partyAmt;
    const out: { name: string; amount: number }[] = [];
    for (const b of pendingBills) {
      if (!billSel[b.bill_name]) continue;
      if (left <= 0.005) break;
      const amt = Math.round(Math.min(outstandingOf(b), left) * 100) / 100;
      if (amt > 0.005) {
        out.push({ name: b.bill_name, amount: amt });
        left = Math.round((left - amt) * 100) / 100;
      }
    }
    return out;
  }, [agstSelectMode, pendingBills, billSel, partyAmt]);
  const selectedAllocMap = useMemo(
    () => new Map(selectedAllocs.map((a) => [a.name, a.amount])),
    [selectedAllocs],
  );
  /* The allocations actually saved, and their total, for whichever mode. */
  const effectiveAllocs = agstSelectMode
    ? selectedAllocs
    : Object.keys(billAllocs)
        .filter((name) => allocOf(name) > 0)
        .map((name) => ({ name, amount: allocOf(name) }));
  const allocatedTotal = agstSelectMode
    ? Math.round(selectedAllocs.reduce((s, a) => s + a.amount, 0) * 100) / 100
    : allocTotal;

  // Untouched rows are ignored; a started row must be fully filled.
  const lineStarted = (l: LineDraft) => l.ledgerId !== "" || l.amount.trim() !== "";
  const linesValid = lines.every((l) => !lineStarted(l) || (l.ledgerId !== "" && amountOf(l) > 0));
  // Every started stock row must be fully filled (item + qty). Zero rows is fine.
  const stocksValid = stocks.every((s) => s.stockId !== "" && numOr0(s.qty) > 0);
  // Select mode derives amounts from partyAmt, so it can't over-allocate.
  const overAllocated = !agstSelectMode && allocTotal - partyAmt > 0.005;
  const canSubmit =
    cid > 0 &&
    !saving &&
    voucherType !== "" &&
    date !== "" &&
    partyId !== "" &&
    linesValid &&
    stocksValid &&
    grandTotal > 0 &&
    !partyHasNothingToBalance &&
    !overAllocated &&
    !(isSales && stockTotal > 0 && salesLedgerId === "");

  const submit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    setSaved(null);
    // Build balanced Dr/Cr rows for create_voucher: each ledger line goes on
    // its own side, the Sales ledger carries the stock total opposite the
    // party, and the party takes the remainder on whichever side is short.
    const asSides = (amt: number, debit: boolean) => ({
      debit: debit ? amt : 0,
      credit: debit ? 0 : amt,
    });
    const voucherLines = [
      { ledger_tally_id: Number(partyId), ...asSides(partyAmt, partyIsDebit) },
      ...(salesAmt > 0
        ? [{ ledger_tally_id: Number(salesLedgerId), ...asSides(salesAmt, !partyDebits) }]
        : []),
      ...lines
        .filter((l) => l.ledgerId !== "" && amountOf(l) > 0)
        .map((l) => ({
          ledger_tally_id: Number(l.ledgerId),
          ...asSides(amountOf(l), l.side === "debit"),
        })),
    ];
    try {
      const result = await createVoucher({
        companyId: cid,
        voucherType,
        invoiceDate: date,
        lines: voucherLines,
        stockLines: stocks.map((s) => ({
          stock_item_tally_id: Number(s.stockId),
          quantity: numOr0(s.qty),
          rate: numOr0(s.rate),
        })),
        billAllocations: effectiveAllocs,
        invoiceNumber: voucherNo,
        partyLedgerTallyId: partyId ? Number(partyId) : null,
        reference,
        narration,
        enteredBy: user?.email,
      });
      setSaved(result);
      setSavedTick((t) => t + 1);
      window.dispatchEvent(
        new CustomEvent("riko:toast", {
          detail: `${result.voucher_type} voucher saved · ${fmtINR(result.total_amount)}`,
        }),
      );
      // Keep type/date (fast repeat entry); clear the rest of the draft.
      setVoucherNo("");
      setReference("");
      setPartyId("");
      setSalesLedgerId("");
      setNarration("");
      setLines([newLine(defaultLineSide)]);
      setStocks([]);
      setBillAllocs({});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save voucher");
    } finally {
      setSaving(false);
    }
  };

  if (!cid) {
    return (
      <div
        className="rounded-xl p-6 text-[13px]"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", color: "var(--text-3)" }}
      >
        Select a live company (top-left switcher) to create vouchers.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Success banner */}
      {saved && (
        <div
          className="flex items-start gap-2.5 rounded-xl px-4 py-3"
          style={{
            background: "color-mix(in srgb, var(--green) 8%, transparent)",
            border: "1px solid color-mix(in srgb, var(--green) 30%, transparent)",
          }}
        >
          <CheckCircle2 size={16} className="mt-0.5 flex-shrink-0" style={{ color: "var(--green)" }} />
          <div className="text-[13px]" style={{ color: "var(--text-2)" }}>
            <span className="font-bold" style={{ color: "var(--green)" }}>
              Voucher saved.
            </span>{" "}
            {saved.voucher_type} · {fmtINR(saved.total_amount)}
            {saved.party_name ? ` · ${saved.party_name}` : ""} · {saved.lines} ledger line
            {saved.lines === 1 ? "" : "s"}
            {saved.stock_lines > 0
              ? ` · ${saved.stock_lines} stock item${saved.stock_lines === 1 ? "" : "s"}`
              : ""}
            <div className="flex items-center gap-1.5 mt-1 text-[12px]" style={{ color: "var(--text-4)" }}>
              <CloudUpload size={12} />
              Queued for Tally — pushed on the connector&apos;s next sync.
            </div>
          </div>
        </div>
      )}

      {/* Error banner */}
      {error && (
        <div
          className="flex items-start gap-2.5 rounded-xl px-4 py-3"
          style={{
            background: "color-mix(in srgb, var(--red) 8%, transparent)",
            border: "1px solid color-mix(in srgb, var(--red) 30%, transparent)",
          }}
        >
          <AlertCircle size={16} className="mt-0.5 flex-shrink-0" style={{ color: "var(--red)" }} />
          <div className="text-[13px]" style={{ color: "var(--text-2)" }}>
            <span className="font-bold" style={{ color: "var(--red)" }}>
              Could not save:
            </span>{" "}
            {error}
          </div>
        </div>
      )}

      {/* Header fields */}
      <div
        className="rounded-xl p-4 md:p-5 space-y-4"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        {/* Tally order: Date, then Voucher Type. Narration is at the very
            bottom of the voucher (below the entries). */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              Date <span style={{ color: "var(--red)" }}>*</span>
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={inputCls}
              style={fieldStyle}
            />
          </div>
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              Voucher Type <span style={{ color: "var(--red)" }}>*</span>
            </label>
            <select
              value={voucherType}
              onChange={(e) => setVoucherType(e.target.value)}
              className={inputCls}
              style={fieldStyle}
            >
              <option value="">
                {typesQ.loading ? "Loading types…" : "Select voucher type"}
              </option>
              {voucherTypes.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              Voucher No.
            </label>
            <input
              type="text"
              value={voucherNo}
              onChange={(e) => setVoucherNo(e.target.value)}
              placeholder="Optional"
              className={inputCls}
              style={fieldStyle}
            />
          </div>
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              Reference
            </label>
            <input
              type="text"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="Bill / order ref (optional)"
              className={inputCls}
              style={fieldStyle}
            />
          </div>
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              Party <span style={{ color: "var(--red)" }}>*</span>
            </label>
            <SearchCombobox
              items={partyItems}
              value={partyId}
              onChange={setPartyId}
              placeholder="Party A/c name"
              loading={ledgersQ.loading}
              ariaLabel="Party ledger"
              noun="ledgers"
            />
          </div>
          {isSales && (
            <div>
              <label className={labelCls} style={{ color: "var(--text-3)" }}>
                Sales Ledger
              </label>
              <SearchCombobox
                items={salesLedgerItems}
                value={salesLedgerId}
                onChange={setSalesLedgerId}
                placeholder="Sales A/c ledger"
                loading={ledgersQ.loading}
                ariaLabel="Sales ledger"
                noun="sales ledgers"
              />
            </div>
          )}
        </div>
      </div>

      {/* Against Reference (bill-wise) — Receipt/Journal settle pending SALES
          bills, Payment settles pending PURCHASE bills, like Tally. */}
      {agstKind && partyId !== "" && (
        <div
          className="rounded-xl p-4 md:p-5 space-y-3"
          style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
        >
          <div>
            <div className="text-[13px] font-bold" style={{ color: "var(--text-1)" }}>
              Against Reference{" "}
              <span className="font-normal" style={{ color: "var(--text-4)" }}>
                (pending {agstKind === "receivable" ? "sales" : "purchase"} bills)
              </span>
            </div>
            <div className="text-[11px] mt-0.5" style={{ color: "var(--text-4)" }}>
              {agstSelectMode
                ? `Tick the bills this payment settles — the amounts come from the ledger lines
                   (applied oldest-first), and any remainder is saved On Account.`
                : `Allocate this voucher against ${partyName}'s open bills — the unallocated
                   remainder is saved On Account.`}{" "}
              Only bills dated on or before the voucher date settle in Tally.
            </div>
          </div>

          {billsLoading ? (
            <div className="flex items-center gap-2 text-[12px] px-1 py-1.5" style={{ color: "var(--text-4)" }}>
              <Loader2 size={13} className="animate-spin" /> Loading pending bills…
            </div>
          ) : !pendingBills || pendingBills.length === 0 ? (
            <div className="text-[12px] px-1 py-1.5" style={{ color: "var(--text-4)" }}>
              No pending {agstKind === "receivable" ? "sales" : "purchase"} bills for {partyName}.
            </div>
          ) : (
            <div className="space-y-1.5">
              {/* Column labels */}
              <div
                className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide"
                style={{ color: "var(--text-4)" }}
              >
                {agstSelectMode && <div className="w-[18px] flex-shrink-0" aria-hidden="true" />}
                <div className="flex-1 min-w-0">Bill</div>
                <div className="w-[104px] flex-shrink-0 text-right">Outstanding</div>
                <div className="w-[120px] flex-shrink-0 text-right">
                  {agstSelectMode ? "Settling" : "Allocate"}
                </div>
              </div>
              {pendingBills.map((b) => {
                const out = Number(b.outstanding_amount ?? 0);
                const overdue = Number(b.days_overdue ?? 0);
                const ticked = billSel[b.bill_name] === true;
                const settling = selectedAllocMap.get(b.bill_name) ?? 0;
                return (
                  <div key={b.bill_name} className="flex items-center gap-2">
                    {agstSelectMode && (
                      <input
                        type="checkbox"
                        checked={ticked}
                        onChange={(e) =>
                          setBillSel((m) => ({ ...m, [b.bill_name]: e.target.checked }))
                        }
                        className="w-[18px] h-[18px] flex-shrink-0 cursor-pointer"
                        style={{ accentColor: "var(--green)" }}
                        aria-label={`Settle bill ${b.bill_name}`}
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] font-semibold truncate" style={{ color: "var(--text-1)" }}>
                        {b.bill_name}
                      </div>
                      <div className="text-[11px] truncate" style={{ color: "var(--text-4)" }}>
                        {[
                          b.invoice_date ? String(b.invoice_date).slice(0, 10) : null,
                          b.due_date ? `due ${String(b.due_date).slice(0, 10)}` : null,
                          overdue > 0 ? `${overdue}d overdue` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </div>
                    <span
                      className="w-[104px] flex-shrink-0 text-right text-[13px] tabular-nums"
                      style={{ color: "var(--text-2)" }}
                    >
                      {fmtINR(out)}
                    </span>
                    {agstSelectMode ? (
                      /* derived from the ledger lines — read-only */
                      <span
                        className="w-[120px] flex-shrink-0 text-right text-[13px] font-semibold tabular-nums"
                        style={{ color: settling > 0 ? "var(--green)" : "var(--text-4)" }}
                      >
                        {ticked ? (settling > 0 ? fmtINR(settling) : "—") : ""}
                      </span>
                    ) : (
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        value={billAllocs[b.bill_name] ?? ""}
                        onChange={(e) =>
                          setBillAllocs((m) => ({ ...m, [b.bill_name]: e.target.value }))
                        }
                        placeholder="0.00"
                        className={`${baseFieldCls} w-[120px] flex-shrink-0 text-right tabular-nums`}
                        style={fieldStyle}
                        aria-label={`Allocate against bill ${b.bill_name}`}
                      />
                    )}
                  </div>
                );
              })}
              <div
                className="flex items-center justify-between pt-2 text-[12px]"
                style={{ borderTop: "1px solid var(--border)", color: "var(--text-3)" }}
              >
                <span className="tabular-nums">
                  Allocated{" "}
                  <span className="font-bold" style={{ color: "var(--text-2)" }}>
                    {fmtINR(allocatedTotal)}
                  </span>
                  {partyAmt > 0 && allocatedTotal < partyAmt - 0.005 && (
                    <span> · On Account {fmtINR(partyAmt - allocatedTotal)}</span>
                  )}
                  {agstSelectMode && partyAmt <= 0 && (
                    <span> · enter the amount in the ledger lines below</span>
                  )}
                </span>
                {overAllocated && (
                  <span className="font-bold" style={{ color: "var(--red)" }}>
                    Exceeds the party amount ({fmtINR(partyAmt)})
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Stock items (inventory) — before the ledger lines, optional. Hidden
          entirely for pure-accounting types (Receipt/Payment/Contra/Journal). */}
      {!noStock && (
      <div
        className="rounded-xl p-4 md:p-5 space-y-3"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[13px] font-bold" style={{ color: "var(--text-1)" }}>
              Stock items{" "}
              <span className="font-normal" style={{ color: "var(--text-4)" }}>
                (optional)
              </span>
            </div>
            <div className="text-[11px] mt-0.5" style={{ color: "var(--text-4)" }}>
              Item · quantity · rate — saved as the voucher&apos;s inventory lines.
            </div>
          </div>
          <button
            onClick={() => setStocks((ss) => [...ss, newStock()])}
            className="flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1.5 rounded-lg cursor-pointer transition-opacity hover:opacity-90"
            style={{
              background: "color-mix(in srgb, var(--green) 12%, transparent)",
              color: "var(--green)",
              border: "1px solid color-mix(in srgb, var(--green) 25%, transparent)",
            }}
          >
            <Plus size={12} />
            Add stock item
          </button>
        </div>

        {stocks.length === 0 ? (
          <div className="text-[12px] px-1 py-1.5" style={{ color: "var(--text-4)" }}>
            No stock items. Add one if this voucher carries inventory (e.g. a Sales / Purchase invoice).
          </div>
        ) : (
          <div className="space-y-2">
            {/* Column labels — widths mirror the row's fixed-width fields so
                Qty / Rate / Value sit exactly above their inputs. */}
            <div
              className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide"
              style={{ color: "var(--text-4)" }}
            >
              <div className="flex-1 min-w-0">Item</div>
              <div className="w-[76px] flex-shrink-0 text-right">Qty</div>
              <span className="text-[12px] flex-shrink-0 invisible" aria-hidden="true">
                ×
              </span>
              <div className="w-[90px] flex-shrink-0 text-right">Rate</div>
              <div className="w-[104px] flex-shrink-0 text-right">Amount</div>
              <div className="w-[30px] flex-shrink-0" aria-hidden="true" />
            </div>
            {stocks.map((st) => (
              <div key={st.key} className="flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <SearchCombobox
                    items={stockComboItems}
                    value={st.stockId}
                    onChange={(v) => {
                      const item = stockItems.find((s) => String(s.stock_tally_id) === v);
                      updateStock(st.key, {
                        stockId: v,
                        rate:
                          st.rate.trim() === "" && item?.rate != null && Number(item.rate) > 0
                            ? String(item.rate)
                            : st.rate,
                      });
                    }}
                    placeholder="Select stock item"
                    loading={stockQ.loading}
                    ariaLabel="Stock item"
                    noun="stock items"
                  />
                </div>
                <input
                  type="number"
                  min="0"
                  step="any"
                  inputMode="decimal"
                  value={st.qty}
                  onChange={(e) => updateStock(st.key, { qty: e.target.value })}
                  placeholder="Qty"
                  className={`${baseFieldCls} w-[76px] flex-shrink-0 text-right tabular-nums`}
                  style={fieldStyle}
                  aria-label="Quantity"
                />
                <span className="text-[12px] flex-shrink-0" style={{ color: "var(--text-4)" }}>
                  ×
                </span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={st.rate}
                  onChange={(e) => updateStock(st.key, { rate: e.target.value })}
                  placeholder="Rate"
                  className={`${baseFieldCls} w-[90px] flex-shrink-0 text-right tabular-nums`}
                  style={fieldStyle}
                  aria-label="Rate"
                />
                <span
                  className="w-[104px] flex-shrink-0 text-right text-[13px] tabular-nums"
                  style={{ color: "var(--text-2)" }}
                >
                  {fmtINR(stockValueOf(st))}
                </span>
                <button
                  onClick={() => setStocks((ss) => ss.filter((x) => x.key !== st.key))}
                  className="p-2 rounded-lg cursor-pointer transition-opacity hover:opacity-80 flex-shrink-0"
                  style={{ color: "var(--red)" }}
                  aria-label="Remove stock item"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            {/* Total sits directly under the Amount column (widths mirror a row). */}
            <div
              className="flex items-center gap-2 pt-2 text-[12px]"
              style={{ borderTop: "1px solid var(--border)", color: "var(--text-3)" }}
            >
              <div className="flex-1 min-w-0 text-right font-semibold">Total</div>
              <span
                className="w-[104px] flex-shrink-0 text-right text-[13px] font-bold tabular-nums"
                style={{ color: "var(--text-1)" }}
              >
                {fmtINR(stockTotal)}
              </span>
              <div className="w-[30px] flex-shrink-0" aria-hidden="true" />
            </div>
          </div>
        )}
      </div>
      )}

      {/* Ledger lines — two Dr/Cr rows by default; add/remove the rest */}
      <div
        className="rounded-xl p-4 md:p-5 space-y-3"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[13px] font-bold" style={{ color: "var(--text-1)" }}>
              Ledger lines
            </div>
            <div className="text-[11px] mt-0.5" style={{ color: "var(--text-4)" }}>
              Enter each line under Debit or Credit — the party ledger balances the voucher
              automatically.
            </div>
          </div>
          <button
            onClick={() => setLines((ls) => [...ls, newLine(defaultLineSide)])}
            className="flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1.5 rounded-lg cursor-pointer transition-opacity hover:opacity-90"
            style={{
              background: "color-mix(in srgb, var(--green) 12%, transparent)",
              color: "var(--green)",
              border: "1px solid color-mix(in srgb, var(--green) 25%, transparent)",
            }}
          >
            <Plus size={12} />
            Add ledger
          </button>
        </div>

        <div className="space-y-2">
          {/* Column labels — widths mirror the row's fixed-width fields so
              Debit / Credit sit exactly above their inputs. */}
          <div
            className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide"
            style={{ color: "var(--text-4)" }}
          >
            <div className="flex-1 min-w-0">Particulars</div>
            <div className="w-[104px] flex-shrink-0 text-right">Debit</div>
            <div className="w-[104px] flex-shrink-0 text-right">Credit</div>
            <div className="w-[30px] flex-shrink-0" aria-hidden="true" />
          </div>
          {lines.map((l) => {
            const led = ledgerOf(l.ledgerId);
            const halfRate = led ? gstFactorFor(led.ledger_name) === 0.5 : false;
            return (
              <div key={l.key}>
                <div className="flex items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <SearchCombobox
                      items={lineLedgerItems}
                      value={l.ledgerId}
                      onChange={(v) => {
                        // Duties & Taxes ledger + stock GST available → auto-fill
                        // the GST amount (still editable).
                        const picked = ledgerOf(v);
                        if (picked && isDutiesLedger(picked)) {
                          const amt = autoGstAmount(picked);
                          if (amt > 0) {
                            updateLine(l.key, { ledgerId: v, amount: String(amt), autoGst: true });
                            return;
                          }
                        }
                        updateLine(l.key, { ledgerId: v, autoGst: false });
                      }}
                      placeholder="Select ledger"
                      loading={ledgersQ.loading}
                      ariaLabel="Ledger"
                      noun="ledgers"
                    />
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={l.side === "debit" ? l.amount : ""}
                    onChange={(e) => setLineSide(l.key, "debit", e.target.value)}
                    placeholder="0.00"
                    className={`${baseFieldCls} w-[104px] flex-shrink-0 text-right tabular-nums`}
                    style={fieldStyle}
                    aria-label="Debit"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={l.side === "credit" ? l.amount : ""}
                    onChange={(e) => setLineSide(l.key, "credit", e.target.value)}
                    placeholder="0.00"
                    className={`${baseFieldCls} w-[104px] flex-shrink-0 text-right tabular-nums`}
                    style={fieldStyle}
                    aria-label="Credit"
                  />
                  <button
                    onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                    disabled={lines.length <= 1}
                    className="p-2 rounded-lg cursor-pointer transition-opacity hover:opacity-80 disabled:opacity-30 disabled:cursor-not-allowed flex-shrink-0"
                    style={{ color: "var(--red)" }}
                    aria-label="Remove line"
                    title={lines.length <= 1 ? "Keep at least one ledger line" : "Remove line"}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                {l.autoGst && amountOf(l) > 0 && (
                  <div className="text-[11px] mt-1 px-1" style={{ color: "var(--text-4)" }}>
                    GST auto-calculated from the stock items
                    {halfRate ? " (half rate — CGST/SGST)" : ""} · edit the amount to override
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Dr / Cr totals of what has been typed, then the party leg that
            balances them, then the voucher total. Column widths mirror a row so
            the Debit and Credit sums line up under their inputs. */}
        <div className="space-y-1.5 pt-3" style={{ borderTop: "1px solid var(--border)" }}>
          {salesAmt > 0 && (
            <div className="flex items-center gap-2 text-[12px]" style={{ color: "var(--text-3)" }}>
              <div className="flex-1 min-w-0 text-right">Stock via Sales ledger</div>
              <span className="w-[104px] flex-shrink-0 text-right tabular-nums">
                {partyDebits ? "" : fmtINR(salesAmt)}
              </span>
              <span className="w-[104px] flex-shrink-0 text-right tabular-nums">
                {partyDebits ? fmtINR(salesAmt) : ""}
              </span>
              <div className="w-[30px] flex-shrink-0" aria-hidden="true" />
            </div>
          )}
          {partyAmt > 0 && (
            <div className="flex items-center gap-2 text-[12px]" style={{ color: "var(--text-3)" }}>
              <div className="flex-1 min-w-0 text-right">
                {partyName ?? "Party"} <span style={{ color: "var(--text-4)" }}>(auto-balance)</span>
              </div>
              <span className="w-[104px] flex-shrink-0 text-right tabular-nums">
                {partyIsDebit ? fmtINR(partyAmt) : ""}
              </span>
              <span className="w-[104px] flex-shrink-0 text-right tabular-nums">
                {partyIsDebit ? "" : fmtINR(partyAmt)}
              </span>
              <div className="w-[30px] flex-shrink-0" aria-hidden="true" />
            </div>
          )}
          <div
            className="flex items-center gap-2 pt-1.5 text-[13px]"
            style={{ borderTop: "1px solid var(--border)", color: "var(--text-2)" }}
          >
            <div className="flex-1 min-w-0 text-right font-semibold">Total</div>
            <span
              className="w-[104px] flex-shrink-0 text-right font-bold tabular-nums"
              style={{ color: "var(--text-1)" }}
            >
              {fmtINR(grandTotal)}
            </span>
            <span
              className="w-[104px] flex-shrink-0 text-right font-bold tabular-nums"
              style={{ color: "var(--text-1)" }}
            >
              {fmtINR(grandTotal)}
            </span>
            <div className="w-[30px] flex-shrink-0" aria-hidden="true" />
          </div>
          {partyHasNothingToBalance && (
            <div className="text-[11px] pt-1" style={{ color: "var(--yellow)" }}>
              Debits already equal credits, so the party ledger has nothing to carry. Move or clear a
              line so the party takes the voucher amount.
            </div>
          )}
        </div>
      </div>

      {/* Narration — last, matching Tally's voucher structure */}
      <div
        className="rounded-xl p-4 md:p-5"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <label className={labelCls} style={{ color: "var(--text-3)" }}>
          Narration
        </label>
        <input
          type="text"
          value={narration}
          onChange={(e) => setNarration(e.target.value)}
          placeholder="Being… (optional)"
          className={inputCls}
          style={fieldStyle}
        />
      </div>

      {/* Submit */}
      <div className="flex items-center justify-end gap-3">
        <span className="text-[12px]" style={{ color: "var(--text-4)" }}>
          Saved to your Riko books · pushed to Tally on next sync
        </span>
        <button
          onClick={submit}
          disabled={!canSubmit}
          className="flex items-center gap-1.5 text-xs font-semibold px-4 py-2.5 rounded-lg cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed"
          style={{ background: "var(--green)", color: "white" }}
        >
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
          {saving ? "Saving…" : "Create voucher"}
        </button>
      </div>

      <AppCreatedList type="voucher" noun="vouchers" refreshKey={savedTick} />
    </div>
  );
}

/* ── Shared banners + submit row for the master forms ───────────── */

function MasterBanner({ kind, children }: { kind: "ok" | "err"; children: React.ReactNode }) {
  const color = kind === "ok" ? "var(--green)" : "var(--red)";
  const Icon = kind === "ok" ? CheckCircle2 : AlertCircle;
  return (
    <div
      className="flex items-start gap-2.5 rounded-xl px-4 py-3"
      style={{
        background: `color-mix(in srgb, ${color} 8%, transparent)`,
        border: `1px solid color-mix(in srgb, ${color} 30%, transparent)`,
      }}
    >
      <Icon size={16} className="mt-0.5 flex-shrink-0" style={{ color }} />
      <div className="text-[13px]" style={{ color: "var(--text-2)" }}>
        {children}
      </div>
    </div>
  );
}

function MasterSubmitRow({
  saving,
  canSubmit,
  onSubmit,
  noun,
}: {
  saving: boolean;
  canSubmit: boolean;
  onSubmit: () => void;
  noun: string;
}) {
  return (
    <div className="flex items-center justify-end gap-3">
      <span className="text-[12px]" style={{ color: "var(--text-4)" }}>
        Saved to your Riko books · pushed to Tally on next sync
      </span>
      <button
        onClick={onSubmit}
        disabled={!canSubmit}
        className="flex items-center gap-1.5 text-xs font-semibold px-4 py-2.5 rounded-lg cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed"
        style={{ background: "var(--green)", color: "white" }}
      >
        {saving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
        {saving ? "Saving…" : `Create ${noun}`}
      </button>
    </div>
  );
}

function SelectCompanyNote() {
  return (
    <div
      className="rounded-xl p-6 text-[13px]"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", color: "var(--text-3)" }}
    >
      Select a live company (top-left switcher) to create entries.
    </div>
  );
}

/* ── App-created records list ───────────────────────────────────
   Paginated list under each creation form: ONLY records created through
   the app (created_via_app), never synced-from-Tally rows, each with its
   push status. refreshKey bumps after every successful save. */

const LIST_PAGE_SIZE = 10;

function AppCreatedList({
  type,
  noun,
  refreshKey,
}: {
  type: AppRecordType;
  noun: string; // plural, e.g. "vouchers"
  refreshKey: number;
}) {
  const cid = useLiveCompany();
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<AppCreatedRecord[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* Back to page 1 when the company changes or a new record is saved. */
  useEffect(() => {
    setPage(0);
  }, [cid, refreshKey]);

  useEffect(() => {
    if (!cid) return;
    let mounted = true;
    setLoading(true);
    setError(null);
    listAppCreatedRecords(cid, type, LIST_PAGE_SIZE, page * LIST_PAGE_SIZE)
      .then((r) => {
        if (!mounted) return;
        setRows(r);
        setLoading(false);
      })
      .catch((e) => {
        if (!mounted) return;
        setError(e instanceof Error ? e.message : "Failed to load records");
        setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [cid, type, page, refreshKey]);

  const total = rows && rows.length > 0 ? Number(rows[0].total_count) : 0;
  const from = page * LIST_PAGE_SIZE + 1;
  const to = page * LIST_PAGE_SIZE + (rows?.length ?? 0);
  const lastPage = total > 0 ? Math.ceil(total / LIST_PAGE_SIZE) - 1 : 0;

  const fmtWhen = (iso: string | null) => {
    if (!iso) return "";
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? ""
      : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  };

  return (
    <div
      className="rounded-xl p-4 md:p-5 space-y-3"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <div>
        <div className="text-[13px] font-bold" style={{ color: "var(--text-1)" }}>
          Created in Riko — {noun}
        </div>
        <div className="text-[11px] mt-0.5" style={{ color: "var(--text-4)" }}>
          Only {noun} created here (not synced from Tally), with their push status.
        </div>
      </div>

      {error ? (
        <div className="text-[12px] px-1 py-1.5" style={{ color: "var(--red)" }}>
          {error}
        </div>
      ) : loading && !rows ? (
        <div className="flex items-center gap-2 text-[12px] px-1 py-1.5" style={{ color: "var(--text-4)" }}>
          <Loader2 size={13} className="animate-spin" /> Loading…
        </div>
      ) : !rows || rows.length === 0 ? (
        <div className="text-[12px] px-1 py-1.5" style={{ color: "var(--text-4)" }}>
          Nothing created here yet — {noun} you create above will appear in this list.
        </div>
      ) : (
        <div className="space-y-1.5" style={{ opacity: loading ? 0.6 : 1 }}>
          {rows.map((r) => {
            const amt = r.amount != null ? Number(r.amount) : null;
            return (
              <div
                key={r.record_id}
                className="flex items-center gap-3 px-3 py-2 rounded-lg"
                style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}
              >
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-semibold truncate" style={{ color: "var(--text-1)" }}>
                    {r.title}
                  </div>
                  <div className="text-[11px] truncate" style={{ color: "var(--text-4)" }}>
                    {[r.subtitle, r.created_by, fmtWhen(r.created_at)].filter(Boolean).join(" · ")}
                  </div>
                </div>
                {amt != null && amt !== 0 && (
                  <span
                    className="text-[13px] tabular-nums flex-shrink-0"
                    style={{ color: "var(--text-2)" }}
                  >
                    {fmtINR(amt)}
                  </span>
                )}
                <span
                  className="flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded-full flex-shrink-0"
                  style={
                    r.pushed_to_tally
                      ? {
                          background: "color-mix(in srgb, var(--green) 12%, transparent)",
                          color: "var(--green)",
                        }
                      : {
                          background: "color-mix(in srgb, var(--yellow) 12%, transparent)",
                          color: "var(--yellow)",
                        }
                  }
                >
                  {r.pushed_to_tally ? <CheckCircle2 size={11} /> : <CloudUpload size={11} />}
                  {r.pushed_to_tally ? "Pushed to Tally" : "Pending push"}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {total > LIST_PAGE_SIZE && (
        <div
          className="flex items-center justify-between pt-2 text-[12px]"
          style={{ borderTop: "1px solid var(--border)", color: "var(--text-3)" }}
        >
          <span>
            Showing {from}–{to} of {total}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={page === 0 || loading}
              className="px-2.5 py-1 rounded-lg font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              style={fieldStyle}
            >
              Previous
            </button>
            <button
              onClick={() => setPage((p) => Math.min(lastPage, p + 1))}
              disabled={page >= lastPage || loading}
              className="px-2.5 py-1 rounded-lg font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              style={fieldStyle}
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Ledger tab — new ledger master, mapped to the ledger table ──── */

const GST_REG_TYPES = ["Regular", "Composition", "Consumer", "Unregistered", "Overseas"];

function LedgerForm() {
  const cid = useLiveCompany();
  const { user } = useAuth();

  /* "Under" dropdown ← the company's ledger_groups. */
  const groupsQ = useRpc<LedgerGroupOption>(
    "get_company_ledger_groups",
    cid ? { p_company_id: cid, p_search: null, p_limit: 500, p_offset: 0 } : null,
  );
  const groupItems = useMemo<ComboItem[]>(
    () =>
      (groupsQ.data ?? []).map((g) => ({
        id: String(g.group_tally_id),
        label: g.name,
        sub:
          g.parent_name && normGroup(g.parent_name) !== "primary"
            ? `under ${g.parent_name}`
            : g.nature_of_group,
      })),
    [groupsQ.data],
  );

  const [name, setName] = useState("");
  const [groupId, setGroupId] = useState("");
  const [alias, setAlias] = useState("");
  const [obAmount, setObAmount] = useState("");
  const [obType, setObType] = useState<"Dr" | "Cr">("Dr");
  const [mailingName, setMailingName] = useState("");
  const [street, setStreet] = useState("");
  const [city, setCity] = useState("");
  const [stateName, setStateName] = useState("");
  const [country, setCountry] = useState("");
  const [pinCode, setPinCode] = useState("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [pan, setPan] = useState("");
  const [gstin, setGstin] = useState("");
  const [gstRegType, setGstRegType] = useState("");
  const [creditLimit, setCreditLimit] = useState("");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<CreateLedgerResult | null>(null);
  const [savedTick, setSavedTick] = useState(0);

  const clearForm = () => {
    setName("");
    setGroupId("");
    setAlias("");
    setObAmount("");
    setObType("Dr");
    setMailingName("");
    setStreet("");
    setCity("");
    setStateName("");
    setCountry("");
    setPinCode("");
    setMobile("");
    setEmail("");
    setPan("");
    setGstin("");
    setGstRegType("");
    setCreditLimit("");
  };

  /* Company switch clears the draft — the group selection is company-keyed. */
  const prevCid = useRef(cid);
  useEffect(() => {
    if (prevCid.current === cid) return;
    prevCid.current = cid;
    clearForm();
    setError(null);
    setSaved(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid]);

  const numOrNull = (v: string) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : null;
  };
  const ob = numOrNull(obAmount);
  const canSubmit = cid > 0 && !saving && name.trim() !== "" && groupId !== "";

  const submit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    setSaved(null);
    try {
      const result = await createLedger({
        companyId: cid,
        ledgerName: name.trim(),
        groupTallyId: Number(groupId),
        alias,
        openingBalance: ob,
        openingBalanceType: ob != null && ob !== 0 ? obType : null,
        mailingName,
        street,
        city,
        state: stateName,
        country,
        pinCode,
        mobile,
        email,
        pan,
        gstin,
        gstRegistrationType: gstRegType,
        creditLimit: numOrNull(creditLimit),
        createdBy: user?.email,
      });
      setSaved(result);
      setSavedTick((t) => t + 1);
      window.dispatchEvent(
        new CustomEvent("riko:toast", { detail: `Ledger "${result.ledger_name}" saved` }),
      );
      clearForm();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save ledger");
    } finally {
      setSaving(false);
    }
  };

  if (!cid) return <SelectCompanyNote />;

  return (
    <div className="space-y-4">
      {saved && (
        <MasterBanner kind="ok">
          <span className="font-bold" style={{ color: "var(--green)" }}>
            Ledger saved.
          </span>{" "}
          {saved.ledger_name} · under {saved.ledger_group}
          {saved.opening_balance ? ` · opening ${fmtINR(saved.opening_balance)} ${saved.opening_balance_type ?? ""}` : ""}
          <div className="flex items-center gap-1.5 mt-1 text-[12px]" style={{ color: "var(--text-4)" }}>
            <CloudUpload size={12} />
            Queued for Tally — pushed on the connector&apos;s next sync.
          </div>
        </MasterBanner>
      )}
      {error && (
        <MasterBanner kind="err">
          <span className="font-bold" style={{ color: "var(--red)" }}>
            Could not save:
          </span>{" "}
          {error}
        </MasterBanner>
      )}

      {/* Identity */}
      <div
        className="rounded-xl p-4 md:p-5 space-y-4"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              Name <span style={{ color: "var(--red)" }}>*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ledger name"
              className={inputCls}
              style={fieldStyle}
            />
          </div>
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              Under <span style={{ color: "var(--red)" }}>*</span>
            </label>
            <SearchCombobox
              items={groupItems}
              value={groupId}
              onChange={setGroupId}
              placeholder="Select ledger group"
              loading={groupsQ.loading}
              ariaLabel="Ledger group"
              noun="groups"
            />
          </div>
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              Alias
            </label>
            <input
              type="text"
              value={alias}
              onChange={(e) => setAlias(e.target.value)}
              placeholder="Optional"
              className={inputCls}
              style={fieldStyle}
            />
          </div>
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              Opening Balance
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={obAmount}
                onChange={(e) => setObAmount(e.target.value)}
                placeholder="0.00"
                className={`${baseFieldCls} flex-1 min-w-0 text-right tabular-nums`}
                style={fieldStyle}
                aria-label="Opening balance"
              />
              <select
                value={obType}
                onChange={(e) => setObType(e.target.value as "Dr" | "Cr")}
                className={`${baseFieldCls} w-[70px] flex-shrink-0`}
                style={fieldStyle}
                aria-label="Opening balance type"
              >
                <option value="Dr">Dr</option>
                <option value="Cr">Cr</option>
              </select>
            </div>
          </div>
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              Credit Limit
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={creditLimit}
              onChange={(e) => setCreditLimit(e.target.value)}
              placeholder="Optional"
              className={`${inputCls} text-right tabular-nums`}
              style={fieldStyle}
            />
          </div>
        </div>
      </div>

      {/* Mailing & contact */}
      <div
        className="rounded-xl p-4 md:p-5 space-y-4"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="text-[13px] font-bold" style={{ color: "var(--text-1)" }}>
          Mailing &amp; contact{" "}
          <span className="font-normal" style={{ color: "var(--text-4)" }}>
            (optional)
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {(
            [
              ["Mailing name", mailingName, setMailingName, "Defaults to the ledger name"],
              ["Street", street, setStreet, ""],
              ["City", city, setCity, ""],
              ["State", stateName, setStateName, ""],
              ["Country", country, setCountry, ""],
              ["PIN code", pinCode, setPinCode, ""],
              ["Mobile", mobile, setMobile, ""],
              ["Email", email, setEmail, ""],
            ] as const
          ).map(([label, value, set, ph]) => (
            <div key={label}>
              <label className={labelCls} style={{ color: "var(--text-3)" }}>
                {label}
              </label>
              <input
                type="text"
                value={value}
                onChange={(e) => set(e.target.value)}
                placeholder={ph || "Optional"}
                className={inputCls}
                style={fieldStyle}
              />
            </div>
          ))}
        </div>
      </div>

      {/* Tax registration */}
      <div
        className="rounded-xl p-4 md:p-5 space-y-4"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="text-[13px] font-bold" style={{ color: "var(--text-1)" }}>
          Tax registration{" "}
          <span className="font-normal" style={{ color: "var(--text-4)" }}>
            (optional)
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              GSTIN
            </label>
            <input
              type="text"
              value={gstin}
              onChange={(e) => setGstin(e.target.value)}
              placeholder="Optional"
              className={inputCls}
              style={fieldStyle}
            />
          </div>
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              GST Registration Type
            </label>
            <select
              value={gstRegType}
              onChange={(e) => setGstRegType(e.target.value)}
              className={inputCls}
              style={fieldStyle}
            >
              <option value="">Not set</option>
              {GST_REG_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              PAN
            </label>
            <input
              type="text"
              value={pan}
              onChange={(e) => setPan(e.target.value)}
              placeholder="Optional"
              className={inputCls}
              style={fieldStyle}
            />
          </div>
        </div>
      </div>

      <MasterSubmitRow saving={saving} canSubmit={canSubmit} onSubmit={submit} noun="ledger" />

      <AppCreatedList type="ledger" noun="ledgers" refreshKey={savedTick} />
    </div>
  );
}

/* ── Stocks tab — new stock item master, mapped to stock_items ───── */

function StockItemForm() {
  const cid = useLiveCompany();
  const { user } = useAuth();

  const groupsQ = useRpc<StockGroupOption>(
    "get_company_stock_groups",
    cid ? { p_company_id: cid } : null,
  );
  const unitsQ = useRpc<UnitOption>("get_company_units", cid ? { p_company_id: cid } : null);

  const groupItems = useMemo<ComboItem[]>(
    () =>
      (groupsQ.data ?? []).map((g) => ({
        id: g.stock_group_name,
        label: g.stock_group_name,
        sub: null,
      })),
    [groupsQ.data],
  );
  const unitItems = useMemo<ComboItem[]>(
    () => (unitsQ.data ?? []).map((u) => ({ id: u.unit_name, label: u.unit_name, sub: null })),
    [unitsQ.data],
  );

  const [name, setName] = useState("");
  const [groupName, setGroupName] = useState("");
  const [unitName, setUnitName] = useState("");
  const [hsn, setHsn] = useState("");
  const [gstRate, setGstRate] = useState("");
  const [qty, setQty] = useState("");
  const [rate, setRate] = useState("");
  const [description, setDescription] = useState("");
  const [partNo, setPartNo] = useState("");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<CreateStockItemResult | null>(null);
  const [savedTick, setSavedTick] = useState(0);

  const clearForm = () => {
    setName("");
    setGroupName("");
    setUnitName("");
    setHsn("");
    setGstRate("");
    setQty("");
    setRate("");
    setDescription("");
    setPartNo("");
  };

  const prevCid = useRef(cid);
  useEffect(() => {
    if (prevCid.current === cid) return;
    prevCid.current = cid;
    clearForm();
    setError(null);
    setSaved(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid]);

  const numOr0 = (v: string) => {
    const n = parseFloat(v);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  const numOrNull = (v: string) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : null;
  };
  const openingValue = Math.round(numOr0(qty) * numOr0(rate) * 100) / 100;

  /* Unit is required: Tally can't import a stock item without a base unit. */
  const canSubmit = cid > 0 && !saving && name.trim() !== "" && unitName !== "";

  const submit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    setSaved(null);
    try {
      const g = (groupsQ.data ?? []).find((x) => x.stock_group_name === groupName);
      const u = (unitsQ.data ?? []).find((x) => x.unit_name === unitName);
      const result = await createStockItem({
        companyId: cid,
        name: name.trim(),
        unitName,
        unitId: u?.unit_id ?? null,
        stockGroupName: groupName || undefined,
        stockGroupId: g?.stock_group_id ?? null,
        hsnCode: hsn,
        gstRate: numOrNull(gstRate),
        openingQty: numOrNull(qty),
        openingRate: numOrNull(rate),
        description,
        partNo,
        createdBy: user?.email,
      });
      setSaved(result);
      setSavedTick((t) => t + 1);
      window.dispatchEvent(
        new CustomEvent("riko:toast", { detail: `Stock item "${result.name}" saved` }),
      );
      clearForm();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save stock item");
    } finally {
      setSaving(false);
    }
  };

  if (!cid) return <SelectCompanyNote />;

  return (
    <div className="space-y-4">
      {saved && (
        <MasterBanner kind="ok">
          <span className="font-bold" style={{ color: "var(--green)" }}>
            Stock item saved.
          </span>{" "}
          {saved.name}
          {saved.unit_name ? ` · ${saved.unit_name}` : ""}
          {saved.opening_qty ? ` · opening ${saved.opening_qty} @ ${fmtINR(saved.opening_rate)}` : ""}
          <div className="flex items-center gap-1.5 mt-1 text-[12px]" style={{ color: "var(--text-4)" }}>
            <CloudUpload size={12} />
            Queued for Tally — pushed on the connector&apos;s next sync.
          </div>
        </MasterBanner>
      )}
      {error && (
        <MasterBanner kind="err">
          <span className="font-bold" style={{ color: "var(--red)" }}>
            Could not save:
          </span>{" "}
          {error}
        </MasterBanner>
      )}

      <div
        className="rounded-xl p-4 md:p-5 space-y-4"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              Name <span style={{ color: "var(--red)" }}>*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Stock item name"
              className={inputCls}
              style={fieldStyle}
            />
          </div>
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              Under
            </label>
            <SearchCombobox
              items={groupItems}
              value={groupName}
              onChange={setGroupName}
              placeholder="Primary"
              loading={groupsQ.loading}
              ariaLabel="Stock group"
              noun="stock groups"
            />
          </div>
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              Unit <span style={{ color: "var(--red)" }}>*</span>
            </label>
            <SearchCombobox
              items={unitItems}
              value={unitName}
              onChange={setUnitName}
              placeholder="Base unit (e.g. PCS)"
              loading={unitsQ.loading}
              ariaLabel="Unit"
              noun="units"
            />
          </div>
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              HSN Code
            </label>
            <input
              type="text"
              value={hsn}
              onChange={(e) => setHsn(e.target.value)}
              placeholder="Optional"
              className={inputCls}
              style={fieldStyle}
            />
          </div>
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              GST Rate (%)
            </label>
            <input
              type="number"
              min="0"
              max="100"
              step="0.01"
              inputMode="decimal"
              value={gstRate}
              onChange={(e) => setGstRate(e.target.value)}
              placeholder="e.g. 18"
              className={`${inputCls} text-right tabular-nums`}
              style={fieldStyle}
            />
          </div>
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              Part No.
            </label>
            <input
              type="text"
              value={partNo}
              onChange={(e) => setPartNo(e.target.value)}
              placeholder="Optional"
              className={inputCls}
              style={fieldStyle}
            />
          </div>
        </div>
        <div>
          <label className={labelCls} style={{ color: "var(--text-3)" }}>
            Description
          </label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional"
            className={inputCls}
            style={fieldStyle}
          />
        </div>
      </div>

      {/* Opening stock */}
      <div
        className="rounded-xl p-4 md:p-5 space-y-3"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="text-[13px] font-bold" style={{ color: "var(--text-1)" }}>
          Opening stock{" "}
          <span className="font-normal" style={{ color: "var(--text-4)" }}>
            (optional)
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              Quantity
            </label>
            <input
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              placeholder="0"
              className={`${inputCls} text-right tabular-nums`}
              style={fieldStyle}
            />
          </div>
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              Rate
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              placeholder="0.00"
              className={`${inputCls} text-right tabular-nums`}
              style={fieldStyle}
            />
          </div>
          <div>
            <label className={labelCls} style={{ color: "var(--text-3)" }}>
              Value
            </label>
            <div
              className={`${baseFieldCls} w-full text-right tabular-nums`}
              style={{ ...fieldStyle, color: "var(--text-2)" }}
              aria-label="Opening value"
            >
              {fmtINR(openingValue)}
            </div>
          </div>
        </div>
      </div>

      <MasterSubmitRow saving={saving} canSubmit={canSubmit} onSubmit={submit} noun="stock item" />

      <AppCreatedList type="stock_item" noun="stock items" refreshKey={savedTick} />
    </div>
  );
}
