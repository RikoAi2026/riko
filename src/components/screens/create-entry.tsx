"use client";

/* ═══════════════════════════════════════════════════════════════
   Create Entry — manual master/voucher creation, saved to Riko's books.

   Four tabs: Voucher · Ledger · Groups · Stocks. The Voucher tab is live:
   it drafts a balanced Dr/Cr voucher against REAL company ledgers and
   saves it through the gateway's create_voucher RPC into the same tables
   the Tally sync writes (voucher + voucher_ledger_entries), flagged
   pushed_to_tally = false until the connector pushes it into Tally.
   Ledger / Groups / Stocks creation are placeholders for now.

   Dropdowns are live data, keyed to the selected company:
   - Voucher Type ← get_distinct_voucher_types
   - Ledger / Party ← get_company_ledgers
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  FileText,
  BookOpen,
  FolderTree,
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
  type LedgerOption,
  type StockItemOption,
  type CreateVoucherResult,
} from "@/lib/create-entry-live";

/* ── Tabs ───────────────────────────────────────────────────── */

type CreateTab = "voucher" | "ledger" | "groups" | "stocks";

const TABS: { key: CreateTab; label: string; icon: LucideIcon }[] = [
  { key: "voucher", label: "Voucher", icon: FileText },
  { key: "ledger", label: "Ledger", icon: BookOpen },
  { key: "groups", label: "Groups", icon: FolderTree },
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
  side: "debit" | "credit";
  amount: string;
}

let lineKey = 1;
const newLine = (side: LineDraft["side"]): LineDraft => ({
  key: lineKey++,
  ledgerId: "",
  side,
  amount: "",
});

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
          Create vouchers, ledgers, groups and stock items — saved in Riko now, pushed to
          Tally on the next sync.
        </p>
      </div>

      {/* Tab bar (same idiom as Entries) */}
      <div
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
      {activeTab === "ledger" && (
        <ComingSoon icon={BookOpen} noun="Ledger" what="ledger accounts" />
      )}
      {activeTab === "groups" && (
        <ComingSoon icon={FolderTree} noun="Group" what="ledger groups" />
      )}
      {activeTab === "stocks" && (
        <ComingSoon icon={Package} noun="Stock item" what="stock items" />
      )}
    </div>
  );
}

/* ── Placeholder tabs ───────────────────────────────────────── */

function ComingSoon({ icon: Icon, noun, what }: { icon: LucideIcon; noun: string; what: string }) {
  return (
    <div
      className="rounded-xl p-8 flex flex-col items-center text-center gap-2"
      style={{ background: "var(--bg-surface)", border: "1px dashed var(--border)" }}
    >
      <Icon size={28} style={{ color: "var(--text-4)" }} />
      <div className="text-sm font-bold" style={{ color: "var(--text-2)" }}>
        {noun} creation is coming soon
      </div>
      <p className="text-[12px] max-w-sm" style={{ color: "var(--text-4)" }}>
        Creating {what} from Riko lands here next. The Voucher tab is live today — new
        vouchers are saved to your books and queued for push to Tally.
      </p>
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

  /* Form state — line 0 of `lines` is the Party (first ledger); the rest are
     added on demand via "Add ledger". Stock lines start empty. */
  const [voucherType, setVoucherType] = useState("");
  const [date, setDate] = useState(today());
  const [voucherNo, setVoucherNo] = useState("");
  const [reference, setReference] = useState("");
  const [narration, setNarration] = useState("");
  const [lines, setLines] = useState<LineDraft[]>([newLine("debit")]);
  const [stocks, setStocks] = useState<StockDraft[]>([]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<CreateVoucherResult | null>(null);

  const updateLine = (key: number, patch: Partial<LineDraft>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const updateStock = (key: number, patch: Partial<StockDraft>) =>
    setStocks((ss) => ss.map((s) => (s.key === key ? { ...s, ...patch } : s)));

  const amountOf = (l: LineDraft) => {
    const n = parseFloat(l.amount);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
  };
  const totalDr = lines.reduce((s, l) => s + (l.side === "debit" ? amountOf(l) : 0), 0);
  const totalCr = lines.reduce((s, l) => s + (l.side === "credit" ? amountOf(l) : 0), 0);
  const balanced = Math.abs(totalDr - totalCr) < 0.005 && totalDr > 0;

  // Stock line helpers. qty × rate = line value (informational; not in the
  // ledger balance — the nominal ledger is entered as a ledger line).
  const numOr0 = (v: string) => {
    const n = parseFloat(v);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  const stockValueOf = (s: StockDraft) => Math.round(numOr0(s.qty) * numOr0(s.rate) * 100) / 100;
  const stockTotal = stocks.reduce((sum, s) => sum + stockValueOf(s), 0);

  const linesComplete = lines.length >= 2 && lines.every((l) => l.ledgerId !== "" && amountOf(l) > 0);
  // Every started stock row must be fully filled (item + qty). Zero rows is fine.
  const stocksValid = stocks.every((s) => s.stockId !== "" && numOr0(s.qty) > 0);
  const canSubmit =
    cid > 0 && !saving && voucherType !== "" && date !== "" && linesComplete && balanced && stocksValid;

  const submit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    setSaved(null);
    try {
      const result = await createVoucher({
        companyId: cid,
        voucherType,
        invoiceDate: date,
        lines: lines.map((l) => ({
          ledger_tally_id: Number(l.ledgerId),
          debit: l.side === "debit" ? amountOf(l) : 0,
          credit: l.side === "credit" ? amountOf(l) : 0,
        })),
        stockLines: stocks.map((s) => ({
          stock_item_tally_id: Number(s.stockId),
          quantity: numOr0(s.qty),
          rate: numOr0(s.rate),
        })),
        invoiceNumber: voucherNo,
        // The party IS the first ledger line.
        partyLedgerTallyId: lines[0]?.ledgerId ? Number(lines[0].ledgerId) : null,
        reference,
        narration,
        enteredBy: user?.email,
      });
      setSaved(result);
      window.dispatchEvent(
        new CustomEvent("riko:toast", {
          detail: `${result.voucher_type} voucher saved · ${fmtINR(result.total_amount)}`,
        }),
      );
      // Keep type/date (fast repeat entry); clear the rest of the draft.
      setVoucherNo("");
      setReference("");
      setNarration("");
      setLines([newLine("debit")]);
      setStocks([]);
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
        </div>
      </div>

      {/* Ledger lines — line 0 is the Party; the rest via "Add ledger" */}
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
              First line is the party; add the balancing ledger(s) below.
            </div>
          </div>
          <button
            onClick={() => setLines((ls) => [...ls, newLine(totalDr <= totalCr ? "debit" : "credit")])}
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
          {lines.map((l, idx) => {
            const isParty = idx === 0;
            const removable = !isParty && lines.length > 2;
            return (
              <div key={l.key} className="flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  {isParty && (
                    <span
                      className="block text-[11px] font-semibold mb-1"
                      style={{ color: "var(--text-3)" }}
                    >
                      Party
                    </span>
                  )}
                  <SearchCombobox
                    items={ledgerItems}
                    value={l.ledgerId}
                    onChange={(v) => updateLine(l.key, { ledgerId: v })}
                    placeholder={isParty ? "Select party ledger" : "Select ledger"}
                    loading={ledgersQ.loading}
                    ariaLabel={isParty ? "Party ledger" : "Ledger"}
                    noun="ledgers"
                  />
                </div>
                <select
                  value={l.side}
                  onChange={(e) => updateLine(l.key, { side: e.target.value as LineDraft["side"] })}
                  className={`${baseFieldCls} w-[70px] flex-shrink-0 ${isParty ? "self-end" : ""}`}
                  style={fieldStyle}
                  aria-label="Dr or Cr"
                >
                  <option value="debit">Dr</option>
                  <option value="credit">Cr</option>
                </select>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={l.amount}
                  onChange={(e) => updateLine(l.key, { amount: e.target.value })}
                  placeholder="0.00"
                  className={`${baseFieldCls} w-[120px] flex-shrink-0 text-right tabular-nums ${isParty ? "self-end" : ""}`}
                  style={fieldStyle}
                  aria-label="Amount"
                />
                <button
                  onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                  disabled={!removable}
                  className={`p-2 rounded-lg cursor-pointer transition-opacity hover:opacity-80 disabled:opacity-30 disabled:cursor-not-allowed flex-shrink-0 ${isParty ? "self-end" : ""}`}
                  style={{ color: "var(--red)" }}
                  aria-label="Remove line"
                  title={
                    isParty
                      ? "The first line is the party"
                      : lines.length <= 2
                        ? "A voucher needs at least two lines"
                        : "Remove line"
                  }
                >
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })}
        </div>

        {/* Totals + balance state */}
        <div
          className="flex items-center justify-between pt-3 text-[13px]"
          style={{ borderTop: "1px solid var(--border)" }}
        >
          <div className="flex items-center gap-4 tabular-nums" style={{ color: "var(--text-2)" }}>
            <span>
              Dr <span className="font-bold">{fmtINR(totalDr)}</span>
            </span>
            <span>
              Cr <span className="font-bold">{fmtINR(totalCr)}</span>
            </span>
          </div>
          <span
            className="text-[12px] font-bold px-2.5 py-1 rounded-full"
            style={
              balanced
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
            {balanced
              ? "Balanced"
              : totalDr + totalCr === 0
                ? "Enter amounts"
                : `Off by ${fmtINR(Math.abs(totalDr - totalCr))}`}
          </span>
        </div>
      </div>

      {/* Stock items (inventory) — optional */}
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
                        // autofill rate from the item's suggested rate when empty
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
            <div
              className="flex items-center justify-end gap-2 pt-2 text-[12px]"
              style={{ borderTop: "1px solid var(--border)", color: "var(--text-3)" }}
            >
              Stock value{" "}
              <span className="font-bold tabular-nums" style={{ color: "var(--text-2)" }}>
                {fmtINR(stockTotal)}
              </span>
            </div>
          </div>
        )}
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
    </div>
  );
}
