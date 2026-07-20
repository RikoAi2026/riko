"use client";

/* ═══════════════════════════════════════════════════════════════
   inventory-live — the Inventory screen's ONLY data source.

   Functions used (curated rpc catalog — no raw SQL, ever):
   - get_stock_items_paginated(p_company_id, p_limit, p_offset)
       → tally_id, name, hsn_code, unit_name, qty, amount,
         avg_purchase_rate, avg_selling_rate, purchase_count,
         sales_count, total_count   (the item table)
   - get_inventory_forecasting_data(p_company_id, p_months)
       → stock_item_name, current_stock, reorder_point,
         months_of_stock, avg_monthly_sales, last_sale_date,
         suggested_order_qty        (status + dead-stock fields)
       JOIN NOTE: this overload returns stock_item_id (table PK),
       not tally_id — rows are joined to the item table BY NAME
       (both read the same stock_items table, names are exact).
   - get_stock_in_hand_balances(p_company_id, p_from_date, p_to_date)
       → opening_stock, closing_stock (BOOKS valuation, SIGNED —
         a negative value is shown negative, never abs()'d)
   - get_monthly_sales_data(p_company_id) — anchor month only (the
     RDS copy is a frozen snapshot; "today" windows would be empty).

   ITEM DRILL-IN (per-item detail sheet, lazy per click):
   - get_item_overview(p_company_id, p_item_tally_id) → hsn, unit,
       closing balance/rate/value (SIGNED), cgst/sgst/igst rates,
       last sale/purchase date+rate, lifetime sold/purchased totals
   - get_item_transactions(p_item_tally_id, p_company_id, p_limit)
       → voucher_id, invoice_date, voucher_type, party_name, qty,
         rate, amount (recent voucher lines for this item)
   - get_item_top_parties(p_company_id, p_item_tally_id, p_limit)
       → party_kind (customer/vendor), party_name, total_qty,
         total_amount, last_transaction_date
   - get_item_monthly_movement(p_company_id, p_item_tally_id,
       p_months) → month, in/out/net qty, in/out amount

   Known catalog gaps (flagged, NOT improvised):
   - get_inventory_items 500s at source (broken SQL) — paginated
     variant used instead.
   - No function exposes stock_item_batch_allocations → godown /
     batch split CANNOT be shown. The screen renders an explicit
     gap note instead of inventing a split.
   - No per-month stock valuation / COGS function → the old
     month-by-month snapshot strip is replaced by the single
     opening/closing pair the balances function provides.
   - Unit conversions (alt_unit + factor) are not exposed by any
     function — quantities are shown in unit_name as returned.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import {
  rpc,
  num,
  iso,
  addDays,
  parseMonthLabel,
  resolveLiveCompany,
} from "./founder-briefing-live";
import { useLiveMode, useLiveCompany } from "./live-data";

/* ---------- row shapes from the functions ---------- */

interface StockPageRow {
  tally_id: number;
  name: string;
  hsn_code: string | null;
  unit_name: string | null;
  qty: number;
  amount: number;
  avg_purchase_rate: number;
  avg_selling_rate: number;
  purchase_count: number;
  sales_count: number;
  total_count: number;
}
interface ForecastRow {
  stock_item_name: string;
  current_stock: number;
  reorder_point: number;
  months_of_stock: number;
  avg_monthly_sales: number;
  last_sale_date: string | null;
  suggested_order_qty: number;
}
interface BalancesRow {
  opening_stock: number;
  closing_stock: number;
}
interface MonthlyRow {
  month_label: string;
  total_sales: number;
}

/* ---------- the screen's shapes ---------- */

export interface LiveStockItem {
  tallyId: number;
  name: string;
  hsn: string;
  unit: string;
  qty: number;
  /** Item value as returned by get_stock_items_paginated.amount. */
  value: number;
  avgPurchaseRate: number;
  avgSellingRate: number;
  purchaseCount: number;
  salesCount: number;
  /** From get_inventory_forecasting_data (joined by name). */
  reorderPoint: number | null;
  monthsOfStock: number | null;
  avgMonthlySales: number | null;
  lastSaleDate: string | null;
  suggestedOrderQty: number | null;
  /** qty<=0 → out · qty<reorder_point → low · else ok (fn fields only). */
  status: "ok" | "low" | "out";
}

export interface LiveInventory {
  items: LiveStockItem[];
  /** total_count straight from get_stock_items_paginated. */
  totalSkus: number;
  /** Σ items.value — display aggregation of the fn's amount column
   *  (no per-company stock-value total fn exists in the catalog). */
  sumItemValue: number;
  inStock: number;
  lowStock: number;
  outOfStock: number;
  /** get_stock_in_hand_balances over the anchored window — SIGNED
   *  books valuation (negative = credit balance, shown negative). */
  booksOpening: number | null;
  booksClosing: number | null;
  /** Anchored window the balances were computed over. */
  windowFrom: string;
  windowTo: string;
  /** Dead stock per fn fields: qty>0 AND (no last_sale_date OR
   *  avg_monthly_sales=0 OR months_of_stock>=999). */
  dead: {
    items: LiveStockItem[];
    count: number;
    totalValue: number;
    pctOfItemValue: number;
  };
}

interface State {
  data: LiveInventory | null;
  loading: boolean;
  error: string | null;
}

/* ---------- module cache + pub-sub (same pattern as outstanding-live) ---------- */

const cache = new Map<number, LiveInventory>();
const errors = new Map<number, string>();
const pending = new Set<number>();
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

const PAGE = 400;
const MAX_PAGES = 5;

async function fetchLiveInventory(force = false): Promise<void> {
  const company = await resolveLiveCompany();
  if (!company) return;
  const cid = company.id;
  if (!force && (cache.has(cid) || pending.has(cid))) return;
  if (pending.has(cid)) return;
  pending.add(cid);
  errors.delete(cid);
  try {
    /* Anchor the balances window to the latest month with sales —
       the RDS copy is frozen; a "today" window would read zero. */
    const monthly = await rpc<MonthlyRow>("get_monthly_sales_data", { p_company_id: cid });
    const parsed = monthly
      .map((m) => ({ p: parseMonthLabel(m.month_label), total: num(m.total_sales) }))
      .filter((x): x is { p: NonNullable<ReturnType<typeof parseMonthLabel>>; total: number } => x.p !== null)
      .sort((a, b) => a.p.end.getTime() - b.p.end.getTime());
    const latest = parsed.filter((x) => x.total > 0).pop();
    const windowTo = latest ? iso(latest.p.end) : iso(new Date());
    const windowFrom = latest ? iso(addDays(latest.p.end, -364)) : iso(addDays(new Date(), -364));

    /* Item table — page until total_count satisfied. */
    const items: StockPageRow[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      // Optional params are OMITTED, not null'd — the fn's ILIKE filter
      // treats an explicit NULL search as "match nothing" (verified:
      // null → 0 rows, omitted → full 379).
      const rows = await rpc<StockPageRow>("get_stock_items_paginated", {
        p_company_id: cid,
        p_limit: PAGE,
        p_offset: page * PAGE,
      });
      items.push(...rows);
      if (rows.length < PAGE) break;
    }

    const [forecast, balances] = await Promise.all([
      rpc<ForecastRow>("get_inventory_forecasting_data", { p_company_id: cid, p_months: 6 }).catch(
        () => [] as ForecastRow[],
      ),
      rpc<BalancesRow>("get_stock_in_hand_balances", {
        p_company_id: cid,
        p_from_date: windowFrom,
        p_to_date: windowTo,
      }).catch(() => [] as BalancesRow[]),
    ]);

    if (!items.length) {
      // Live mode with an empty item master is an EMPTY state, not an
      // error — cache it so the screen renders "no stock items".
      cache.set(cid, {
        items: [],
        totalSkus: 0,
        sumItemValue: 0,
        inStock: 0,
        lowStock: 0,
        outOfStock: 0,
        booksOpening: balances[0] ? num(balances[0].opening_stock) : null,
        booksClosing: balances[0] ? num(balances[0].closing_stock) : null,
        windowFrom,
        windowTo,
        dead: { items: [], count: 0, totalValue: 0, pctOfItemValue: 0 },
      });
      notify();
      return;
    }

    const fcByName = new Map(forecast.map((f) => [f.stock_item_name, f]));

    const mapped: LiveStockItem[] = items
      .map((r) => {
        const f = fcByName.get(r.name);
        const qty = num(r.qty);
        const reorderPoint = f ? num(f.reorder_point) : null;
        const status: LiveStockItem["status"] =
          qty <= 0 ? "out" : reorderPoint && qty < reorderPoint ? "low" : "ok";
        return {
          tallyId: r.tally_id,
          name: r.name,
          hsn: r.hsn_code ?? "",
          unit: r.unit_name ?? "",
          qty,
          value: num(r.amount),
          avgPurchaseRate: num(r.avg_purchase_rate),
          avgSellingRate: num(r.avg_selling_rate),
          purchaseCount: num(r.purchase_count),
          salesCount: num(r.sales_count),
          reorderPoint,
          monthsOfStock: f ? num(f.months_of_stock) : null,
          avgMonthlySales: f ? num(f.avg_monthly_sales) : null,
          lastSaleDate: f?.last_sale_date ?? null,
          suggestedOrderQty: f ? num(f.suggested_order_qty) : null,
          status,
        };
      })
      .sort((a, b) => b.value - a.value);

    const sumItemValue = mapped.reduce((s, i) => s + i.value, 0);
    // Denominator for the dead-stock % — use the GROSS positive item value, not
    // the net sumItemValue. Some items carry a negative closing_value (Tally
    // negative stock), which nets sumItemValue down; dividing a positive-only
    // dead subset by that net total can exceed 100%. Positive basis keeps the
    // ratio a true share of on-hand stock value (≤ 100%).
    const grossItemValue = mapped.reduce((s, i) => s + Math.max(0, i.value), 0);
    const deadItems = mapped
      .filter(
        (i) =>
          i.qty > 0 &&
          (i.lastSaleDate === null ||
            (i.avgMonthlySales ?? 0) === 0 ||
            (i.monthsOfStock ?? 0) >= 999),
      )
      .sort((a, b) => b.value - a.value);
    const deadValue = deadItems.reduce((s, i) => s + i.value, 0);

    cache.set(cid, {
      items: mapped,
      totalSkus: num(items[0].total_count) || mapped.length,
      sumItemValue,
      inStock: mapped.filter((i) => i.status === "ok").length,
      lowStock: mapped.filter((i) => i.status === "low").length,
      outOfStock: mapped.filter((i) => i.status === "out").length,
      booksOpening: balances[0] ? num(balances[0].opening_stock) : null,
      booksClosing: balances[0] ? num(balances[0].closing_stock) : null,
      windowFrom,
      windowTo,
      dead: {
        items: deadItems,
        count: deadItems.length,
        totalValue: deadValue,
        pctOfItemValue: grossItemValue > 0 ? Math.round((deadValue / grossItemValue) * 100) : 0,
      },
    });
    notify();
  } catch (e) {
    errors.set(cid, e instanceof Error ? e.message : "Live inventory fetch failed");
    notify();
  } finally {
    pending.delete(cid);
  }
}

/** Manual retry from the error state. */
export function retryLiveInventory(): void {
  void fetchLiveInventory(true);
}

/* ---------- the hook ---------- */

export function useInventoryData(): State & { isLive: boolean | null } {
  const live = useLiveMode();
  const cid = useLiveCompany();
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    subs.add(bump);
    return () => {
      subs.delete(bump);
    };
  }, []);
  useEffect(() => {
    if (live) void fetchLiveInventory();
  }, [live, cid]);

  const data = live ? (cache.get(cid) ?? null) : null;
  const error = live ? (errors.get(cid) ?? null) : null;
  const loading = live === true && !data && !error;
  return { data, loading, error, isLive: live };
}

/* ---------- per-item drill-in (lazy, fetched on row click) ---------- */

export interface ItemOverview {
  name: string;
  hsn_code: string | null;
  unit_name: string | null;
  /** SIGNED — negative stock (consumed without booked purchases) stays negative. */
  closing_balance: number;
  closing_rate: number;
  closing_value: number;
  cgst_rate: number | null;
  sgst_rate: number | null;
  igst_rate: number | null;
  last_sale_date: string | null;
  last_sale_rate: number;
  last_purchase_date: string | null;
  last_purchase_rate: number;
  total_sold_qty: number;
  total_sold_amount: number;
  total_purchased_qty: number;
  total_purchased_amount: number;
  avg_purchase_rate: number;
  avg_sale_rate: number;
}
export interface ItemTxRow {
  voucher_id: number;
  invoice_date: string | null;
  voucher_type: string | null;
  party_name: string | null;
  qty: number;
  rate: number;
  amount: number;
}
export interface ItemPartyRow {
  party_kind: string | null;
  party_name: string | null;
  total_qty: number;
  total_amount: number;
  last_transaction_date: string | null;
}
export interface ItemMovementRow {
  month: string;
  in_qty: number;
  out_qty: number;
  net_qty: number;
  in_amount: number;
  out_amount: number;
}
export interface ItemDetail {
  overview: ItemOverview | null;
  transactions: ItemTxRow[];
  parties: ItemPartyRow[];
  movement: ItemMovementRow[];
}

const itemDetailCache = new Map<string, ItemDetail>();

/** All four item fns in parallel — cached per (company, item). */
export async function fetchItemDetail(cid: number, tallyId: number): Promise<ItemDetail> {
  const key = `${cid}:${tallyId}`;
  const hit = itemDetailCache.get(key);
  if (hit) return hit;
  const safe = async <T,>(p: Promise<T[]>): Promise<T[]> => {
    try {
      return await p;
    } catch {
      return [];
    }
  };
  const [overview, transactions, parties, movement] = await Promise.all([
    safe(rpc<ItemOverview>("get_item_overview", { p_company_id: cid, p_item_tally_id: tallyId })),
    safe(rpc<ItemTxRow>("get_item_transactions", { p_item_tally_id: tallyId, p_company_id: cid, p_limit: 25 })),
    safe(rpc<ItemPartyRow>("get_item_top_parties", { p_company_id: cid, p_item_tally_id: tallyId, p_limit: 10 })),
    safe(rpc<ItemMovementRow>("get_item_monthly_movement", { p_company_id: cid, p_item_tally_id: tallyId, p_months: 24 })),
  ]);
  const detail: ItemDetail = {
    overview: overview[0] ?? null,
    transactions,
    parties,
    movement,
  };
  itemDetailCache.set(key, detail);
  return detail;
}
