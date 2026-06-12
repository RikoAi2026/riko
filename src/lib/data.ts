// Bandra Soap Pvt Ltd — Real financial data from Supabase
export const COMPANY = {
  name: "Bandra Soap Pvt Ltd",
  shortName: "Bandra Soap",
  id: 31,
  industry: "D2C Skincare",
  fy: "FY 2024-25",
  tag: "D2C",
  /** Bank details surfaced in the reminder footer when
   *  `addBankAccount` is on (Biz Analyst pattern). In production
   *  these would be read from the Tally company master. */
  bankDetails: {
    bankName: "HDFC Bank",
    accountHolder: "Bandra Soap Pvt Ltd",
    accountNumber: "50200012345678",
    ifsc: "HDFC0001234",
    branch: "Bandra West, Mumbai",
  },
};

export const R = {
  rev: 92523799.82,
  cogs: 16149566.25,
  gp: 76374233.57,
  indExp: 99822194.91,
  ebit: -21626613.55,
  tax: 746830.34,
  netPL: -22373443.89,
  interest: 4139254,
  ebitda: -17447190.92,
  ful: 7544904.66,
  orc: 2431340.41,
  cac: 16178033.01,
  mkt: 23229388.83,
  emp: 17662822.75,
  ovh: 23959711.22,
  cash: 559740.07,
  debtors: 867461.15,
  stkO: 1682164.24,
  stkC: 7696660.63,
  cred: 3427107.48,
  prov: 166727.82,
  unsec: 5816355.66,
  sCap: 1000000,
  res: 17868514.06,
  ms: [1677132, 1299457, 1107495, 784452, 552102, 427548, 410892, 456291, 466020, 1175899, 416726, 360930],
  fy24: 20130027.95,
  gstDr: 10789269.72,
  gstCr: 10328648.72,
};

const eq = R.sCap + R.res;
const avgI = (R.stkO + R.stkC) / 2;
const ca = R.cash + R.debtors + R.stkC + 38100 + 85434 + 75000 + 3476 + 746830 + 460621;
const cl = R.cred + R.prov;
const fy25 = R.ms.reduce((a, b) => a + b, 0);

export const K = {
  gm: (R.gp / R.rev) * 100,
  cr: ca / cl,
  qr: (ca - R.stkC) / cl,
  de: R.unsec / eq,
  dso: (R.debtors / R.rev) * 365,
  dpo: (R.cred / R.cogs) * 365,
  dio: (avgI / R.cogs) * 365,
  burn: Math.abs(R.netPL) / 12,
  yoy: ((fy25 / R.fy24) - 1) * 100,
  itcEx: R.gstDr - R.gstCr,
  opexR: (R.indExp / R.rev) * 100,
  ccc: 0,
  ca,
  cl,
};
K.ccc = K.dso + K.dio - K.dpo;

export const MONTHS = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];

export const fL = (v: number) => (Math.abs(v) / 1e5).toFixed(1);
export const fCr = (v: number) => (Math.abs(v) / 1e7).toFixed(2);

/**
 * Unified Indian currency formatter.
 * Automatically picks lakhs (L) or crores (Cr) based on magnitude.
 * Use this everywhere for consistency — avoids mixing ₹92.52M, ₹9,25,23,800, ₹0.93Cr.
 *
 * Examples:
 *   formatINR(559740)      → "₹5.6L"
 *   formatINR(92523799)    → "₹9.25Cr"
 *   formatINR(12450)       → "₹12,450"
 *   formatINR(-17447190)   → "-₹1.74Cr"
 *   formatINR(1234, {raw:true}) → "₹1,234" (forces Indian notation, no L/Cr)
 */
export function formatINR(
  v: number,
  opts: { raw?: boolean; precision?: number; showSign?: boolean } = {}
): string {
  const { raw = false, precision, showSign = false } = opts;
  const sign = v < 0 ? "-" : showSign && v > 0 ? "+" : "";
  const abs = Math.abs(v);

  if (raw || abs < 1e5) {
    return `${sign}₹${abs.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
  }

  if (abs < 1e7) {
    const p = precision ?? (abs < 1e6 ? 1 : 1);
    return `${sign}₹${(abs / 1e5).toFixed(p)}L`;
  }

  const p = precision ?? 2;
  return `${sign}₹${(abs / 1e7).toFixed(p)}Cr`;
}

/** Format ISO yyyy-mm-dd as "5 Apr 2026" (with year) or "5 Apr"
 *  (without year, if includeYear is false). Returns "—" for null /
 *  undefined / unparseable inputs — caller doesn't need to null-check. */
export function formatDate(
  iso: string | null | undefined,
  opts: { includeYear?: boolean } = {},
): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    ...(opts.includeYear !== false ? { year: "numeric" } : {}),
  });
}

/** Shortcut: compact lakhs/crores badge without ₹ prefix (for places where ₹ is separate) */
export function compactINR(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (abs < 1e5) return `${sign}${abs.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
  if (abs < 1e7) return `${sign}${(abs / 1e5).toFixed(1)}L`;
  return `${sign}${(abs / 1e7).toFixed(2)}Cr`;
}

/** Each receivable row now carries Tally-aware fields the auto-reminder
 *  eligibility engine reads. `amount` is the NET outstanding (Tally's
 *  closing Dr balance — already post-on-account, per Snehal's 12 May
 *  correction). `onAccount` is the unmatched receipts/credits sitting
 *  unallocated on the party ledger — relevant for the contra-detection
 *  lock. `avgPayDays` is null when no payment history exists in Tally
 *  receipts (signals "first-time customer" or "contra-only relationship").
 *  `daysSinceLastActivity` is days since the most recent voucher on the
 *  party ledger (proxy for "is this relationship alive?"). */
export interface Receivable {
  name: string;
  amount: number;          // Net outstanding (Tally closing Dr balance)
  days: number;            // Oldest unpaid bill age in days
  bills: number;           // Count of unpaid bills (from Tally bill-wise)
  priority: "P1" | "P2" | "P3";
  /** On-account credit sitting unallocated in Tally party ledger. */
  onAccount?: number;
  /** Average days from invoice to receipt — null when no payment history. */
  avgPayDays?: number | null;
  /** Days since the most recent voucher in the party ledger. */
  daysSinceLastActivity?: number;
  /** True for aggregated ledgers (Website Debtors, generic Sales) that
   *  can't be reminded — no single recipient. */
  isAggregatedLedger?: boolean;
  // ── Credflow-parity fields (May 2026 comp analysis additions) ──
  /** Date of most recent payment received (ISO yyyy-mm-dd). Null
   *  for parties with no payment history. */
  lastPaymentDate?: string | null;
  /** Per-party payment terms in days, overriding the global default.
   *  Surfaces as "Credit Period" on the customer-facing card. */
  paymentTermsDays?: number;
  /** Manually scheduled follow-up date (ISO yyyy-mm-dd). Operator
   *  sets it when a party says "call me back next week." */
  nextFollowUpDate?: string;
  /** Promise-to-pay amount the customer committed to. Auto-reminders
   *  pause until promiseDate when this is set. */
  promiseAmount?: number;
  /** Promise-to-pay committed date (ISO yyyy-mm-dd). */
  promiseDate?: string;
  /** Free-text operator note. Visible on the row + drillable. */
  remark?: string;
}

export const RECEIVABLES: Receivable[] = [
  // ── Fresh demo parties (May 7 mtg deliverable) ──
  // Exercise the Monitor's primary use-cases: queued today, queued tomorrow,
  // paused (promise-to-pay), and a near-threshold firm-stage party. All have
  // contacts so they pass the gate; days are < maxOverdueThresholdDays (180)
  // so they don't fall into manual-handoff. Place at top so the demo reads
  // automation-first instead of red-noise-first.
  //
  // The 4 fresh parties are AUTO-ENROLL candidates (clean active relationships).
  // Amazon — current (not overdue) ₹18L invoice on 60-day terms. This is the
  // receivable that backs the ICICI bill-discounting offer in chat; kept as a
  // real row so tapping through from the offer shows the actual invoice in AR.
  { name: "Amazon Seller Services Pvt Ltd", amount: 1800000, days: 14, bills: 1, priority: "P3",
    onAccount: 0,      avgPayDays: 58, daysSinceLastActivity: 14,
    lastPaymentDate: "2026-03-20", paymentTermsDays: 60,
    remark: "Inv BSP/SV/26-27/0042 · due 11 Jul · ICICI bill-discounting candidate" },
  { name: "Mehra Trading Co",            amount:  85000, days:  18, bills:  4, priority: "P3",
    onAccount: 0,      avgPayDays: 22, daysSinceLastActivity:   8,
    lastPaymentDate: "2026-04-22", paymentTermsDays: 30 },
  { name: "FreshKart Wholesale Pvt Ltd", amount: 240000, days:   5, bills:  8, priority: "P3",
    onAccount: 8000,   avgPayDays: 18, daysSinceLastActivity:   3,
    lastPaymentDate: "2026-05-02", paymentTermsDays: 30 },
  { name: "Pune Pharmacy Distributors",  amount: 110000, days: 152, bills:  6, priority: "P2",
    onAccount: 25000,  avgPayDays: 78, daysSinceLastActivity:  45,
    lastPaymentDate: "2025-12-01", paymentTermsDays: 60,
    promiseAmount: 50000, promiseDate: "2026-05-25", remark: "Promise via WA on 10 May" },
  { name: "Surat Apparel Hub",           amount: 620000, days:  67, bills: 12, priority: "P2",
    onAccount: 12000,  avgPayDays: 38, daysSinceLastActivity:  21,
    lastPaymentDate: "2026-02-10", paymentTermsDays: 45,
    nextFollowUpDate: "2026-05-20", remark: "Awaiting GST credit note" },

  // ── Existing super-overdue tail (manual handoff) ──
  // These exercise the LOCK and REVIEW buckets — old relationships, on-account
  // ratios > 1, aggregated ledgers, no payment history.
  { name: "Nykaa E-Retail Pvt Ltd",       amount: 1261337, days: 2195, bills: 298, priority: "P1",
    onAccount: 400000, avgPayDays: null, daysSinceLastActivity: 380,
    lastPaymentDate: null, remark: "Dispute since Apr 2023 — legal review" },
  { name: "Website Debtors",              amount: 1251122, days: 1431, bills: 548, priority: "P1",
    onAccount: 0,      avgPayDays: null, daysSinceLastActivity: 200, isAggregatedLedger: true,
    lastPaymentDate: null, remark: "Aggregated D2C ledger" },
  { name: "LLC Olimpiya",                 amount:  449626, days: 1107, bills:   1, priority: "P2",
    onAccount: 510000, avgPayDays: null, daysSinceLastActivity: 1107,
    lastPaymentDate: null, remark: "Contra reconciliation pending" },
  { name: "One97 Communications (Paytm)", amount:  355000, days: 2132, bills: 180, priority: "P1",
    onAccount: 410000, avgPayDays: null, daysSinceLastActivity: 720,
    lastPaymentDate: "2024-05-15", remark: "Settlement under review" },
  { name: "Prodsol Biotech Pvt Ltd",      amount:  289756, days: 1593, bills:  17, priority: "P3",
    onAccount: 95000,  avgPayDays: null, daysSinceLastActivity: 150,
    lastPaymentDate: null, nextFollowUpDate: "2026-06-01" },
  { name: "Nykaa E-Retail (2)",           amount:  306667, days: 2132, bills:  60, priority: "P2",
    onAccount: 0,      avgPayDays: null, daysSinceLastActivity: 800,
    lastPaymentDate: null, remark: "No contact — closed account?" },
  { name: "Scale Global Debtors",         amount:  270334, days: 1078, bills:   9, priority: "P3",
    onAccount: 310000, avgPayDays: null, daysSinceLastActivity: 600,
    lastPaymentDate: null },
  { name: "Buy More (Counfreedise)",      amount:  257865, days:  954, bills:  63, priority: "P3",
    onAccount: 230000, avgPayDays: null, daysSinceLastActivity:  90,
    lastPaymentDate: "2024-12-12", remark: "Contra reconciliation pending" },
  { name: "NYKAA Mumbai 2",               amount:  292810, days: 2132, bills:  35, priority: "P2",
    onAccount: 180000, avgPayDays: null, daysSinceLastActivity: 250,
    lastPaymentDate: null, remark: "Likely write-off" },
  { name: "Bigfoot/Shiprocket",           amount:  177730, days: 2166, bills: 173, priority: "P3",
    onAccount:  50000, avgPayDays: null, daysSinceLastActivity: 900,
    lastPaymentDate: null },
];

export const DAYBOOK = [
  { date: "30 Apr 2025", invoice: 1, type: "Purchase", name: "Amazon - Creations", amount: 95086 },
  { date: "30 Apr 2025", invoice: 3, type: "Purchase", name: "Amazon - Creations", amount: 19821 },
  { date: "30 Apr 2025", invoice: 5, type: "Purchase", name: "Amazon - Creations", amount: 108621 },
  { date: "30 Apr 2025", invoice: 7, type: "Purchase", name: "Amazon - Creations", amount: 228186 },
  { date: "30 Apr 2025", invoice: 9, type: "Purchase", name: "Amazon - Creations", amount: 86047 },
  { date: "30 Apr 2025", invoice: 10, type: "Purchase", name: "GOOGLE INDIA PVT LTD", amount: 163988 },
  { date: "30 Apr 2025", invoice: 12, type: "Purchase", name: "GOOGLE INDIA PVT LTD", amount: 17148 },
  { date: "30 Apr 2025", invoice: 15, type: "Sales", name: "Website D2C", amount: 342100 },
  { date: "30 Apr 2025", invoice: 16, type: "Sales", name: "Nykaa Marketplace", amount: 198500 },
  { date: "30 Apr 2025", invoice: 17, type: "Receipt", name: "Nykaa E-Retail", amount: 125000 },
  { date: "29 Apr 2025", invoice: 18, type: "Sales", name: "Amazon Seller", amount: 87200 },
  { date: "29 Apr 2025", invoice: 19, type: "Purchase", name: "Raw Material Supplier", amount: 45600 },
  { date: "29 Apr 2025", invoice: 20, type: "Payment", name: "Shiprocket Logistics", amount: 32100 },
  { date: "29 Apr 2025", invoice: 21, type: "Journal", name: "Depreciation Entry", amount: 3400 },
  { date: "28 Apr 2025", invoice: 22, type: "Sales", name: "Flipkart Marketplace", amount: 156800 },
  { date: "28 Apr 2025", invoice: 23, type: "Receipt", name: "Paytm Settlement", amount: 89000 },
];

/** Godown (warehouse) registry. Inventory SKUs live in one godown at a time;
 *  transfers go through Stock Journal entries. Mirrors Tally's godown master. */
export interface Godown {
  id: string;
  name: string;
  city: string;
  lastCountedDate: string; // ISO — last time a physical count happened
  lastReconciledAt?: string; // ISO — last time we produced Stock Journals
}

export const GODOWNS: Godown[] = [
  { id: "bhiwandi", name: "Bhiwandi WH",  city: "Mumbai",  lastCountedDate: "2026-02-18" }, // 62 days ago — stale, drives the banner
  { id: "chennai",  name: "Chennai WH",   city: "Chennai", lastCountedDate: "2026-04-03", lastReconciledAt: "2026-04-03T16:00:00+05:30" }, // 18 days ago — fresh
];

export interface InventoryItem {
  name: string;
  sku: string;
  qty: number;          // Book qty from Tally (canonical)
  value: number;        // Book value from Tally (method-applied)
  reorder: number;      // Reorder % (0-100 UI scale)
  status: "ok" | "low" | "out";
  godownId: string;     // Which godown holds this SKU
  // Physical-count snapshot (only present after last reconciliation)
  physicalQty?: number;
  physicalCountDate?: string; // ISO
  varianceQty?: number;
  variancePct?: number;       // 0.05 = 5%
  // FIFO cost layers — populated for select SKUs so the cost-layer drawer
  // (optional P1) can show how book value was built up purchase-by-purchase.
  costLayers?: Array<{ purchaseDate: string; qty: number; rate: number }>;
  wacRate?: number; // Weighted-avg rate — for WAC-configured companies
}

export const INVENTORY: InventoryItem[] = [
  { name: "100 Gm Riko Jar", sku: "SKU-001", qty: 12042, value: 892100, reorder: 85, status: "ok", godownId: "bhiwandi",
    physicalQty: 12020, physicalCountDate: "2026-02-18", varianceQty: -22, variancePct: -0.0018,
    costLayers: [
      { purchaseDate: "2025-11-12", qty: 4000, rate: 72 },
      { purchaseDate: "2026-01-08", qty: 5000, rate: 75 },
      { purchaseDate: "2026-03-04", qty: 3042, rate: 78 },
    ],
  },
  { name: "100 Gm Riko Jar Cap", sku: "SKU-002", qty: 0, value: 0, reorder: 0, status: "out", godownId: "bhiwandi" },
  { name: "100 Gm Riko Jar - SF", sku: "SKU-003", qty: 4168, value: 0, reorder: 0, status: "ok", godownId: "bhiwandi" },
  { name: "100 GM BROWN GLASS JAR WITH CAP & LID CHINA", sku: "SKU-004", qty: 0, value: 0, reorder: 0, status: "out", godownId: "bhiwandi" },
  { name: "100 GM CHINA SURAH K TOAN PASTE TUBE", sku: "SKU-005", qty: 0, value: 0, reorder: 0, status: "out", godownId: "chennai" },
  { name: "150 Gm Riko Jar New Tube", sku: "SKU-006", qty: 8520, value: 1245000, reorder: 92, status: "ok", godownId: "chennai",
    physicalQty: 8520, physicalCountDate: "2026-04-03", varianceQty: 0, variancePct: 0,
    costLayers: [
      { purchaseDate: "2025-12-20", qty: 3000, rate: 142 },
      { purchaseDate: "2026-02-15", qty: 3500, rate: 146 },
      { purchaseDate: "2026-03-22", qty: 2020, rate: 150 },
    ],
  },
  { name: "Niacinamide Serum 30ml", sku: "SKU-007", qty: 3200, value: 480000, reorder: 78, status: "low", godownId: "chennai",
    physicalQty: 3180, physicalCountDate: "2026-04-03", varianceQty: -20, variancePct: -0.00625,
    costLayers: [
      { purchaseDate: "2026-01-20", qty: 1500, rate: 148 },
      { purchaseDate: "2026-03-10", qty: 1700, rate: 152 },
    ],
  },
  { name: "Vitamin C Face Wash 100ml", sku: "SKU-008", qty: 5600, value: 672000, reorder: 88, status: "ok", godownId: "bhiwandi",
    physicalQty: 5500, physicalCountDate: "2026-02-18", varianceQty: -100, variancePct: -0.0179,
  },
  { name: "Retinol Night Cream 50g", sku: "SKU-009", qty: 1200, value: 360000, reorder: 45, status: "low", godownId: "bhiwandi" },
  { name: "Sunscreen SPF50 60ml", sku: "SKU-010", qty: 7800, value: 936000, reorder: 95, status: "ok", godownId: "chennai",
    physicalQty: 7800, physicalCountDate: "2026-04-03", varianceQty: 0, variancePct: 0,
  },
];

/** Tally's configured valuation method, surfaced read-only in the UI.
 *  The user picks this inside Tally at FY boundary; Riko just displays it. */
export const TALLY_VALUATION = {
  method: "FIFO" as "FIFO" | "WAC" | "LIFO" | "Standard",
  recalculatedAt: "2026-04-05T10:00:00+05:30",
  source: "tally" as const,
  // Short educational line shown in the FIFO chip tooltip.
  description:
    "First-In-First-Out: oldest stock is consumed first. Your Tally is configured for FIFO — change it inside Tally at FY boundary.",
};

/** Month-end stock snapshots. Drives the snapshot strip and locks
 *  closed months so users can't accidentally edit them. */
export interface StockSnapshot {
  month: string;          // "Mar 2026"
  monthIso: string;       // "2026-03"
  openingValue: number;
  closingValue: number;
  cogs: number;
  method: "FIFO" | "WAC" | "LIFO" | "Standard";
  status: "locked" | "open";
  reconciledAt?: string;  // ISO — last physical count for this month
}

export const STOCK_SNAPSHOTS: StockSnapshot[] = [
  { month: "Jan 2026", monthIso: "2026-01", openingValue: 6_85_000, closingValue: 7_20_000, cogs: 8_40_000, method: "FIFO", status: "locked", reconciledAt: "2026-02-03" },
  { month: "Feb 2026", monthIso: "2026-02", openingValue: 7_20_000, closingValue: 7_42_000, cogs: 9_12_000, method: "FIFO", status: "locked", reconciledAt: "2026-03-02" },
  { month: "Mar 2026", monthIso: "2026-03", openingValue: 7_42_000, closingValue: 76_90_000, cogs: 12_48_000, method: "FIFO", status: "locked", reconciledAt: "2026-04-03" },
  { month: "Apr 2026", monthIso: "2026-04", openingValue: 76_90_000, closingValue: 77_15_000, cogs: 2_80_000, method: "FIFO", status: "open" }, // current month, no recon yet
];

/** Variance routing thresholds. 5% is the boundary between "minor"
 *  (rolls into one bulk Stock Journal → Accounts) and "major"
 *  (one Stock Journal per SKU → Accounts Head). */
export const VARIANCE_THRESHOLDS = {
  /** Anything within this fraction is considered a "match" (green). */
  match: 0.02,   // ±2%
  /** Anything within this fraction is "minor" and bulk-routed. */
  minor: 0.05,   // ±5%
  /** Beyond this is "major" and per-SKU routed to Accounts Head. */
  // >minor is major, implicit
} as const;

/** Physical-count upload sample. Drives the 4-step reconciliation
 *  modal's Step 3 variance preview. Uses the existing BatchUploadRow
 *  shape but with inventory-specific fields layered on. */
export interface PhysicalCountRow {
  sku: string;
  skuName: string;
  godownId: string;
  bookQty: number;     // From Tally
  physicalQty: number; // From user's uploaded sheet
  uom: string;         // Unit of measure
  adjustmentValue: number; // (physicalQty - bookQty) * rate (signed)
  status: "matched" | "minor" | "major" | "new-sku" | "uom-warn";
  reason: "Damaged" | "Pilferage" | "Count error" | "Expiry" | "Inter-godown transit" | "Other" | "New SKU" | "—";
  note?: string;
}

export const PHYSICAL_COUNT_SAMPLE: {
  fileName: string;
  godownId: string;
  month: string;
  totalRows: number;
  rows: PhysicalCountRow[];
} = {
  fileName: "physical-count-bhiwandi-apr-2026.csv",
  godownId: "bhiwandi",
  month: "Apr 2026",
  totalRows: 14,
  rows: [
    // ── Matched (±2%) ── 7 rows
    { sku: "SKU-001", skuName: "100 Gm Riko Jar",                       godownId: "bhiwandi", bookQty: 12042, physicalQty: 12030, uom: "pcs", adjustmentValue:   -936, status: "matched", reason: "—" },
    { sku: "SKU-003", skuName: "100 Gm Riko Jar - SF",                   godownId: "bhiwandi", bookQty:  4168, physicalQty:  4168, uom: "pcs", adjustmentValue:      0, status: "matched", reason: "—" },
    { sku: "SKU-008", skuName: "Vitamin C Face Wash 100ml",              godownId: "bhiwandi", bookQty:  5600, physicalQty:  5612, uom: "pcs", adjustmentValue:  +1440, status: "matched", reason: "—", note: "Auto-match · within tolerance" },
    { sku: "SKU-011", skuName: "Peppermint Lip Balm 15g",                godownId: "bhiwandi", bookQty:  2400, physicalQty:  2395, uom: "pcs", adjustmentValue:   -475, status: "matched", reason: "—" },
    { sku: "SKU-012", skuName: "Aloe Hand Wash 250ml",                   godownId: "bhiwandi", bookQty:  1850, physicalQty:  1848, uom: "pcs", adjustmentValue:   -170, status: "matched", reason: "—" },
    { sku: "SKU-013", skuName: "Coconut Body Butter 100g",               godownId: "bhiwandi", bookQty:  1200, physicalQty:  1200, uom: "pcs", adjustmentValue:      0, status: "matched", reason: "—" },
    { sku: "SKU-014", skuName: "Charcoal Face Mask 80g",                 godownId: "bhiwandi", bookQty:   900, physicalQty:   895, uom: "pcs", adjustmentValue:   -475, status: "matched", reason: "—" },

    // ── Minor variance (2-5%) ── 3 rows — ALL roll into one bulk Stock Journal
    { sku: "SKU-015", skuName: "Tea Tree Shampoo 200ml",                 godownId: "bhiwandi", bookQty:  3400, physicalQty:  3290, uom: "pcs", adjustmentValue:  -12_100, status: "minor",   reason: "Count error",     note: "3.2% short — likely miscount on last receipt" },
    { sku: "SKU-016", skuName: "Rose Water Toner 150ml",                 godownId: "bhiwandi", bookQty:   800, physicalQty:   765, uom: "pcs", adjustmentValue:   -4_200, status: "minor",   reason: "Damaged",         note: "4.4% short — broken bottles at receipt dock" },
    { sku: "SKU-017", skuName: "Lavender Conditioner 200ml",             godownId: "bhiwandi", bookQty:  1600, physicalQty:  1542, uom: "pcs", adjustmentValue:   -9_280, status: "minor",   reason: "Count error",     note: "3.6% short" },

    // ── Major variance (>5%) ── 3 rows — each becomes its own Stock Journal (Accounts Head approval)
    { sku: "SKU-018", skuName: "Ubtan Face Pack 100g",                   godownId: "bhiwandi", bookQty:   600, physicalQty:   420, uom: "pcs", adjustmentValue: -1_48_500, status: "major",   reason: "Pilferage",       note: "30% short · significant loss · requires Accounts Head review" },
    { sku: "SKU-019", skuName: "Saffron Eye Cream 20g",                  godownId: "bhiwandi", bookQty:   180, physicalQty:   132, uom: "pcs", adjustmentValue:   -38_400, status: "major",   reason: "Expiry",          note: "27% short · batch expiry writeoff" },
    { sku: "SKU-020", skuName: "Gold Facial Kit 5pc",                    godownId: "bhiwandi", bookQty:   240, physicalQty:   198, uom: "pcs", adjustmentValue:   -1_18_800, status: "major",   reason: "Inter-godown transit", note: "17% variance · 42 units in transit to Chennai WH" },

    // ── New SKU (not in master) ── 1 row — flagged as error, needs SKU master creation first
    { sku: "SKU-NEW-01", skuName: "Multani Mitti Clay 200g (unreg)",     godownId: "bhiwandi", bookQty:     0, physicalQty:   320, uom: "pcs", adjustmentValue:    0, status: "new-sku", reason: "New SKU", note: "Not in SKU master — create via Entries queue" },
  ],
};

/** Helpers for status counts (used by Step 3 summary chips). */
export function countPhysicalStatuses() {
  const rows = PHYSICAL_COUNT_SAMPLE.rows;
  return {
    matched: rows.filter((r) => r.status === "matched").length,
    minor:   rows.filter((r) => r.status === "minor").length,
    major:   rows.filter((r) => r.status === "major").length,
    newSku:  rows.filter((r) => r.status === "new-sku").length,
    uomWarn: rows.filter((r) => r.status === "uom-warn").length,
    majorNetAdjustment: rows.filter((r) => r.status === "major").reduce((s, r) => s + Math.abs(r.adjustmentValue), 0),
    minorNetAdjustment: rows.filter((r) => r.status === "minor").reduce((s, r) => s + Math.abs(r.adjustmentValue), 0),
  };
}

/** "Days since last physical count" for a godown. Used by tab status
 *  dot colors and the stale-count banner. Reference point: 21 Apr 2026. */
export function daysSinceCount(godown: Godown): number {
  const today = new Date("2026-04-21");
  const last = new Date(godown.lastCountedDate);
  return Math.floor((today.getTime() - last.getTime()) / (1000 * 60 * 60 * 24));
}

export const HEALTH_SCORES = [
  { label: "Profitability", score: 85, color: "var(--green)" },
  { label: "Liquidity", score: 62, color: "var(--yellow)" },
  { label: "Efficiency", score: 35, color: "var(--red)" },
  { label: "Growth", score: 15, color: "var(--red)" },
];

export const ALERTS = [
  { type: "danger", icon: "🔴", message: `Net Loss ₹${fL(Math.abs(R.netPL))}L — burn ₹${fL(K.burn)}L/mo` },
  { type: "warning", icon: "🟡", message: `Cash runway: ${(R.cash / K.burn).toFixed(1)} months` },
  { type: "warning", icon: "🟡", message: `Revenue down ${Math.abs(K.yoy).toFixed(0)}% YoY` },
  { type: "info", icon: "🔵", message: `₹${fL(K.itcEx)}L excess GST ITC` },
];

export const WATERFALL = [
  { label: "Revenue", value: R.rev, color: "var(--green)", bold: true },
  { label: "(-) COGS", value: -R.cogs, color: "var(--text-3)", bold: false },
  { label: "= Gross Profit", value: R.gp, color: "var(--green)", bold: true },
  { label: "(-) Fulfilment", value: -R.ful, color: "var(--text-4)", bold: false },
  { label: "(-) ORC", value: -R.orc, color: "var(--text-4)", bold: false },
  { label: "(-) CAC", value: -R.cac, color: "var(--orange)", bold: false },
  { label: "(-) Marketing", value: -R.mkt, color: "var(--red)", bold: false },
  { label: "(-) Employees", value: -R.emp, color: "var(--text-4)", bold: false },
  { label: "(-) Overheads", value: -R.ovh, color: "var(--text-4)", bold: false },
  { label: "(-) Finance", value: -R.interest, color: "var(--text-4)", bold: false },
  { label: "= EBITDA", value: R.ebitda, color: "var(--red)", bold: true },
];

export const CHAT_PROMPTS = [
  { icon: "💸", query: `Why am I losing ₹${fL(K.burn)}L every month?` },
  { icon: "📊", query: "Calculate my current ratio" },
  { icon: "🔄", query: "Where is my cash stuck?" },
  { icon: "📈", query: `Revenue trend this year` },
  { icon: "🏛️", query: `₹${fL(K.itcEx)}L excess ITC — how to claim?` },
  { icon: "📋", query: "Generate board-ready summary" },
];

/* ============================================================
   CA MODE — Multi-client portfolio (NXTLVL & Associates)
   ============================================================ */
export const CA_FIRM = {
  name: "NXTLVL & Associates",
  registrationNo: "FRN 012345W",
  principal: "CA Rajesh Sharma",
  clientCount: 18,
};

export type ClientStatus = "critical" | "warning" | "healthy";

/** Next-action framing — derived from the client's `issues[]` + `status`.
 *  Not a new data field in the product; just a UX rephrasing of what's
 *  already there. Priority is derived from status (critical → urgent,
 *  warning → high, healthy → medium). */
export interface ClientNextAction {
  verb: string;       // "File" / "Call" / "Review" / "Pay" / "Draft"
  detail: string;     // "GSTR-3B for Bandra Soap"
  deadline?: string;  // ISO date
}

export interface Client {
  id: number;
  name: string;
  industry: string;
  /** Derived client-side from `industry` string — used for the industry
   *  filter dropdown + revenue-mix donut. Not a product-side field. */
  industryGroup: "Manufacturing" | "Retail" | "D2C" | "Services" | "FMCG" | "Trading" | "Healthcare" | "Food" | "Other";
  revenue: string;
  revenueValue: number;        // numeric for sorting
  revenueYoY: number;          // delta fraction: 0.12 = +12%, -0.18 = -18%
  revenueTrend: number[];      // 12-month rev series for sparkline (Tally-derivable)
  netPL: string;
  healthScore: number;
  status: ClientStatus;
  issues: string[];
  nextAction: ClientNextAction;
  misStatus: "Pending" | "In progress" | "Delivered";
  lastSync: string;
  contact: string;
  gstin?: string;
}

/* ── 18-client portfolio — full shape ── */
export const CLIENTS: Client[] = [
  {
    id: 31, name: "Bandra Soap Pvt Ltd", industry: "D2C Skincare", industryGroup: "D2C",
    revenue: "9.25Cr", revenueValue: 9.25e7, revenueYoY: -0.18,
    revenueTrend: [68, 72, 78, 82, 76, 70, 66, 62, 58, 54, 50, 48],
    netPL: "-2.24Cr", healthScore: 48, status: "critical",
    issues: ["Runway 0.3mo", "GSTR-3B for March overdue (1d)", "₹4.6L excess ITC"],
    nextAction: { verb: "Call", detail: "Yogesh re: runway + overdue GSTR-3B", deadline: "2026-04-22" },
    misStatus: "Pending", lastSync: "2h ago",
    contact: "+91 98765 43210", gstin: "27AABCB1234F1Z5",
  },
  {
    id: 91, name: "Surat Textiles Pvt Ltd", industry: "Manufacturing · Surat", industryGroup: "Manufacturing",
    revenue: "18.4Cr", revenueValue: 18.4e7, revenueYoY: -0.08,
    revenueTrend: [95, 98, 92, 88, 85, 82, 78, 75, 72, 68, 62, 58],
    netPL: "-1.12Cr", healthScore: 54, status: "critical",
    issues: ["Burn rate ₹24L/mo", "GSTR-1 for March overdue (10d)"],
    nextAction: { verb: "File", detail: "GSTR-1 for March · 10 days overdue", deadline: "2026-04-11" },
    misStatus: "Pending", lastSync: "4h ago",
    contact: "+91 98765 99001", gstin: "24AABCS5678G1Z2",
  },
  {
    id: 42, name: "Kothari Traders", industry: "Retail · Ahmedabad", industryGroup: "Retail",
    revenue: "4.12Cr", revenueValue: 4.12e7, revenueYoY: 0.11,
    revenueTrend: [62, 64, 66, 68, 72, 70, 74, 72, 76, 78, 80, 82],
    netPL: "+38.2L", healthScore: 76, status: "warning",
    issues: ["MIS due in 3 days", "TDS payment pending"],
    nextAction: { verb: "Draft", detail: "MIS report for March", deadline: "2026-04-23" },
    misStatus: "In progress", lastSync: "5h ago",
    contact: "+91 98765 11223", gstin: "24AAACK2345H1Z7",
  },
  {
    id: 63, name: "Mumbai Distributors", industry: "FMCG · Mumbai", industryGroup: "FMCG",
    revenue: "7.65Cr", revenueValue: 7.65e7, revenueYoY: 0.06,
    revenueTrend: [70, 72, 74, 72, 76, 78, 76, 80, 78, 82, 80, 84],
    netPL: "+52.3L", healthScore: 71, status: "warning",
    issues: ["Advance Tax Q4 due Apr 15", "High debtor days (67)"],
    nextAction: { verb: "Pay", detail: "Advance Tax Q4 (3 days left)", deadline: "2026-04-23" },
    misStatus: "Pending", lastSync: "3h ago",
    contact: "+91 98765 55667", gstin: "27AABCM9876L1Z1",
  },
  {
    id: 57, name: "Patel Industries", industry: "Manufacturing · Pune", industryGroup: "Manufacturing",
    revenue: "12.8Cr", revenueValue: 12.8e7, revenueYoY: 0.15,
    revenueTrend: [78, 80, 82, 84, 86, 88, 86, 90, 88, 92, 94, 96],
    netPL: "+1.42Cr", healthScore: 88, status: "healthy",
    issues: [],
    nextAction: { verb: "Review", detail: "Q4 board deck with owner" },
    misStatus: "Delivered", lastSync: "1h ago",
    contact: "+91 98765 33445", gstin: "27AABCP4455K1Z3",
  },
  {
    id: 78, name: "Sai Enterprises", industry: "Services · Bangalore", industryGroup: "Services",
    revenue: "2.34Cr", revenueValue: 2.34e7, revenueYoY: 0.22,
    revenueTrend: [55, 58, 62, 66, 70, 74, 76, 80, 82, 86, 88, 90],
    netPL: "+18.7L", healthScore: 82, status: "healthy",
    issues: [],
    nextAction: { verb: "Review", detail: "FY25 closing P&L with owner", deadline: "2026-04-30" },
    misStatus: "Delivered", lastSync: "30m ago",
    contact: "+91 98765 77889", gstin: "29AABCS2222B1Z5",
  },
  {
    id: 102, name: "Krishna Foods Pvt Ltd", industry: "Food · Mumbai", industryGroup: "Food",
    revenue: "6.82Cr", revenueValue: 6.82e7, revenueYoY: 0.04,
    revenueTrend: [72, 74, 72, 76, 74, 78, 76, 80, 78, 82, 80, 84],
    netPL: "+28.4L", healthScore: 74, status: "warning",
    issues: ["GSTR-3B for March overdue (1d)", "Bank recon pending for March"],
    nextAction: { verb: "File", detail: "GSTR-3B for March · overdue", deadline: "2026-04-20" },
    misStatus: "In progress", lastSync: "6h ago",
    contact: "+91 98765 88220", gstin: "27AABCK3456F1Z9",
  },
  {
    id: 115, name: "Gupta Hardware Co", industry: "Trading · Delhi", industryGroup: "Trading",
    revenue: "5.48Cr", revenueValue: 5.48e7, revenueYoY: -0.03,
    revenueTrend: [80, 78, 76, 74, 76, 72, 70, 68, 72, 70, 68, 66],
    netPL: "+12.8L", healthScore: 68, status: "warning",
    issues: ["Mar GSTR-2B mismatch ₹1.8L unresolved", "Stock write-off pending"],
    nextAction: { verb: "Reconcile", detail: "Mar GSTR-2B mismatch before May cycle", deadline: "2026-05-14" },
    misStatus: "Pending", lastSync: "8h ago",
    contact: "+91 98765 22001", gstin: "07AABCG4567M1Z1",
  },
  {
    id: 128, name: "Reliance Retail - Bandra", industry: "Retail · Mumbai", industryGroup: "Retail",
    revenue: "24.6Cr", revenueValue: 24.6e7, revenueYoY: 0.09,
    revenueTrend: [82, 84, 85, 86, 88, 88, 90, 92, 90, 94, 92, 96],
    netPL: "+1.88Cr", healthScore: 86, status: "healthy",
    issues: [],
    nextAction: { verb: "Finalize", detail: "FY25 closing entries + P&L", deadline: "2026-04-30" },
    misStatus: "Delivered", lastSync: "45m ago",
    contact: "+91 98765 11111", gstin: "27AABCR5432L1Z4",
  },
  {
    id: 141, name: "Joshi Pharma Traders", industry: "Healthcare · Pune", industryGroup: "Healthcare",
    revenue: "3.88Cr", revenueValue: 3.88e7, revenueYoY: 0.18,
    revenueTrend: [60, 62, 64, 68, 70, 72, 76, 78, 82, 84, 86, 88],
    netPL: "+42.1L", healthScore: 79, status: "warning",
    issues: ["Debtors aging 60d+"],
    nextAction: { verb: "Review", detail: "Debtors aging & collection plan", deadline: "2026-04-28" },
    misStatus: "Delivered", lastSync: "2h ago",
    contact: "+91 98765 33311", gstin: "27AABCJ6789N1Z2",
  },
  {
    id: 155, name: "Sri Balaji Exports", industry: "Trading · Chennai", industryGroup: "Trading",
    revenue: "11.2Cr", revenueValue: 11.2e7, revenueYoY: 0.21,
    revenueTrend: [65, 68, 72, 74, 78, 82, 84, 86, 88, 92, 94, 98],
    netPL: "+88.6L", healthScore: 81, status: "healthy",
    issues: [],
    nextAction: { verb: "Review", detail: "FY25 draft with owner", deadline: "2026-04-28" },
    misStatus: "In progress", lastSync: "1h ago",
    contact: "+91 98765 66522", gstin: "33AABCS9876P1Z8",
  },
  {
    id: 167, name: "Agarwal Tractors LLP", industry: "Manufacturing · Indore", industryGroup: "Manufacturing",
    revenue: "14.5Cr", revenueValue: 14.5e7, revenueYoY: -0.12,
    revenueTrend: [88, 86, 84, 82, 80, 78, 76, 74, 72, 70, 68, 66],
    netPL: "-48.2L", healthScore: 58, status: "critical",
    issues: ["Debtors 95d+", "Advance Tax shortfall"],
    nextAction: { verb: "Escalate", detail: "Advance Tax shortfall to owner", deadline: "2026-04-24" },
    misStatus: "Pending", lastSync: "12h ago",
    contact: "+91 98765 40403", gstin: "23AABCA1122Q1Z9",
  },
  {
    id: 182, name: "Green Leaf Organics", industry: "D2C · Bangalore", industryGroup: "D2C",
    revenue: "1.64Cr", revenueValue: 1.64e7, revenueYoY: 0.35,
    revenueTrend: [40, 44, 48, 52, 58, 62, 66, 70, 74, 78, 82, 86],
    netPL: "+4.2L", healthScore: 72, status: "warning",
    issues: ["New SKU batch pending valuation"],
    nextAction: { verb: "Value", detail: "New SKU batch (36 items)" },
    misStatus: "Delivered", lastSync: "15m ago",
    contact: "+91 98765 70707", gstin: "29AABCG7788R1Z3",
  },
  {
    id: 196, name: "Arora Logistics Pvt Ltd", industry: "Services · Gurgaon", industryGroup: "Services",
    revenue: "8.9Cr", revenueValue: 8.9e7, revenueYoY: 0.07,
    revenueTrend: [75, 76, 78, 76, 80, 78, 82, 80, 84, 82, 86, 84],
    netPL: "+62.4L", healthScore: 75, status: "warning",
    issues: ["Vendor advance ₹2.1L un-adjusted"],
    nextAction: { verb: "Adjust", detail: "Vendor advance ₹2.1L entry" },
    misStatus: "In progress", lastSync: "4h ago",
    contact: "+91 98765 88877", gstin: "06AABCA3344S1Z5",
  },
  {
    id: 208, name: "Mehta Jewels & Co", industry: "Retail · Jaipur", industryGroup: "Retail",
    revenue: "6.3Cr", revenueValue: 6.3e7, revenueYoY: -0.02,
    revenueTrend: [78, 76, 74, 76, 74, 72, 74, 72, 70, 72, 70, 68],
    netPL: "+22.8L", healthScore: 69, status: "warning",
    issues: ["GSTR-3B for March overdue (1d)", "Closing stock valuation pending"],
    nextAction: { verb: "File", detail: "GSTR-3B for March · overdue", deadline: "2026-04-20" },
    misStatus: "Pending", lastSync: "7h ago",
    contact: "+91 98765 55544", gstin: "08AABCM5566T1Z8",
  },
  {
    id: 221, name: "Nexus Electronics Pvt Ltd", industry: "Trading · Hyderabad", industryGroup: "Trading",
    revenue: "16.8Cr", revenueValue: 16.8e7, revenueYoY: 0.14,
    revenueTrend: [72, 74, 76, 78, 80, 82, 84, 86, 88, 90, 92, 94],
    netPL: "+1.12Cr", healthScore: 84, status: "healthy",
    issues: [],
    nextAction: { verb: "File", detail: "GSTR-9 annual return prep", deadline: "2026-05-15" },
    misStatus: "Delivered", lastSync: "1h ago",
    contact: "+91 98765 99988", gstin: "36AABCN7788U1Z2",
  },
  {
    id: 234, name: "Bhatia Exports", industry: "Trading · Ludhiana", industryGroup: "Trading",
    revenue: "4.9Cr", revenueValue: 4.9e7, revenueYoY: -0.24,
    revenueTrend: [90, 88, 84, 80, 76, 72, 68, 64, 60, 56, 52, 48],
    netPL: "-18.4L", healthScore: 52, status: "critical",
    issues: ["Sync stopped 18d ago", "3 unfiled returns", "Owner unreachable"],
    nextAction: { verb: "Escalate", detail: "Sync stopped 18d — contact owner" },
    misStatus: "Pending", lastSync: "18d ago",
    contact: "+91 98765 11100", gstin: "03AABCB8899V1Z6",
  },
  {
    id: 247, name: "Om Infra Builders", industry: "Services · Ahmedabad", industryGroup: "Services",
    revenue: "0.0Cr", revenueValue: 0, revenueYoY: 0,
    revenueTrend: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    netPL: "+0", healthScore: 0, status: "warning",
    issues: ["Onboarding — Tally sync not set up"],
    nextAction: { verb: "Onboard", detail: "Tally sync setup call", deadline: "2026-04-28" },
    misStatus: "Pending", lastSync: "Never",
    contact: "+91 98765 22233", gstin: "24AABCO9900W1Z9",
  },
];

/** Industry-group revenue mix for the donut. Derived entirely from
 *  the existing CLIENTS data (industryGroup is a client-side bucket
 *  on top of the free-text `industry` field, not a new backend field). */
export function computeIndustryMix() {
  const mix = new Map<string, number>();
  for (const c of CLIENTS) {
    mix.set(c.industryGroup, (mix.get(c.industryGroup) ?? 0) + c.revenueValue);
  }
  const total = [...mix.values()].reduce((s, v) => s + v, 0);
  const groupColors: Record<string, string> = {
    Manufacturing: "var(--blue)",
    Retail: "var(--purple)",
    D2C: "var(--green)",
    Services: "var(--orange)",
    FMCG: "var(--yellow)",
    Trading: "var(--red)",
    Healthcare: "#06B6D4",
    Food: "#EC4899",
    Other: "var(--text-4)",
  };
  return [...mix.entries()]
    .map(([group, value]) => ({
      group,
      value,
      pct: value / Math.max(total, 1),
      color: groupColors[group] ?? "var(--text-4)",
    }))
    .sort((a, b) => b.value - a.value);
}

/** Compliance calendar — builds per-filing buckets for the next 21
 *  days. Each bucket lists affected clients. Drives the horizontal
 *  timeline strip at the top of Client Portfolio. */
export interface ComplianceDeadline {
  date: string;          // ISO
  dayLabel: string;      // "Mon 20"
  monthLabel: string;    // "Apr"
  items: Array<{
    filing: string;      // "GSTR-3B", "GSTR-1", "TDS Payment", etc.
    section?: string;
    clients: string[];   // client names affected
    severity: "urgent" | "soon" | "upcoming";
  }>;
}

export function computeComplianceCalendar(): ComplianceDeadline[] {
  // Only filings Riko actually automates, dated per CBIC + CBDT
  // statutory rules:
  //
  // GST monthly cycle (for April 2026 data, filed in May):
  //   • GSTR-1: due 11th of following month (CBIC Rule 59)
  //   • GSTR-2B: auto-generates 14th (ITC statement)
  //   • GSTR-2B recon window: 14th → 19th
  //   • GSTR-3B: due 20th of following month (CBIC Rule 61)
  //
  // TDS (CBDT Rules 30 + 31A):
  //   • Monthly deposit: 7th of following month
  //   • March deposit: 30 April (special)
  //   • Q4 return (24Q/26Q): 31 May
  //   • Form 16 / 16A: 15 June of AY
  //
  // Out of scope for Riko: FSSAI, e-way bills, Professional Tax,
  // engagement letters.
  const base: Array<{
    date: string;
    filing: string;
    section?: string;
    severity: "urgent" | "soon" | "upcoming";
    clientNames: string[];
  }> = [
    { date: "2026-04-22", filing: "Advance Tax recon",   section: "FY25 year-end",        severity: "urgent",   clientNames: ["Bandra Soap Pvt Ltd", "Agarwal Tractors LLP", "Mumbai Distributors"] },
    { date: "2026-04-23", filing: "MIS delivery",        section: "CA workflow · March",  severity: "urgent",   clientNames: ["Kothari Traders", "Bandra Soap Pvt Ltd", "Mumbai Distributors"] },
    { date: "2026-04-24", filing: "TDS Q4 return prep",  section: "Form 24Q/26Q",         severity: "urgent",   clientNames: ["Bandra Soap Pvt Ltd", "Surat Textiles Pvt Ltd", "Gupta Hardware Co", "Agarwal Tractors LLP"] },
    { date: "2026-04-28", filing: "FY25 closing review", section: "CA workflow",          severity: "soon",     clientNames: ["Sri Balaji Exports", "Reliance Retail - Bandra", "Sai Enterprises", "Joshi Pharma Traders"] },
    { date: "2026-04-30", filing: "TDS Payment (Mar)",   section: "CBDT Rule 30 · special March deadline", severity: "soon", clientNames: ["Bandra Soap Pvt Ltd", "Surat Textiles Pvt Ltd", "Gupta Hardware Co", "Mehta Jewels & Co", "Agarwal Tractors LLP", "Arora Logistics Pvt Ltd"] },
    { date: "2026-04-30", filing: "Bank reconciliation", section: "Month-end",            severity: "soon",     clientNames: ["Bandra Soap Pvt Ltd", "Surat Textiles Pvt Ltd", "Krishna Foods Pvt Ltd", "Gupta Hardware Co", "Agarwal Tractors LLP", "Arora Logistics Pvt Ltd"] },
    { date: "2026-04-30", filing: "Physical stock count", section: "Month-end · closing stock", severity: "soon", clientNames: ["Bandra Soap Pvt Ltd", "Nexus Electronics Pvt Ltd", "Gupta Hardware Co", "Mehta Jewels & Co"] },
    { date: "2026-05-07", filing: "TDS Payment (Apr)",   section: "CBDT Rule 30 · monthly",severity: "upcoming", clientNames: ["Bandra Soap Pvt Ltd", "Surat Textiles Pvt Ltd", "Gupta Hardware Co", "Mehta Jewels & Co"] },
    { date: "2026-05-11", filing: "GSTR-1 (Apr)",        section: "CBIC Rule 59 · file by 11th", severity: "upcoming", clientNames: ["Bandra Soap Pvt Ltd", "Surat Textiles Pvt Ltd", "Bhatia Exports", "Kothari Traders", "Krishna Foods Pvt Ltd", "Gupta Hardware Co", "Om Infra Builders"] },
    { date: "2026-05-14", filing: "GSTR-2B ITC match",   section: "2B drops — recon window 14-19", severity: "upcoming", clientNames: ["Bandra Soap Pvt Ltd", "Surat Textiles Pvt Ltd", "Krishna Foods Pvt Ltd", "Gupta Hardware Co", "Mehta Jewels & Co"] },
    { date: "2026-05-20", filing: "GSTR-3B (Apr)",       section: "CBIC Rule 61 · file by 20th", severity: "upcoming", clientNames: ["Bandra Soap Pvt Ltd", "Surat Textiles Pvt Ltd", "Krishna Foods Pvt Ltd", "Gupta Hardware Co", "Mehta Jewels & Co"] },
    { date: "2026-05-31", filing: "TDS Q4 return",       section: "Form 24Q + 26Q · CBDT Rule 31A", severity: "upcoming", clientNames: ["Bandra Soap Pvt Ltd", "Surat Textiles Pvt Ltd", "Gupta Hardware Co", "Mumbai Distributors", "Agarwal Tractors LLP"] },
    { date: "2026-06-15", filing: "Form 16 / 16A",        section: "CBDT Rule 31 · all deductees", severity: "upcoming", clientNames: ["Bandra Soap Pvt Ltd", "Surat Textiles Pvt Ltd", "Patel Industries", "Mumbai Distributors", "Nexus Electronics Pvt Ltd", "Reliance Retail - Bandra", "Arora Logistics Pvt Ltd"] },
  ];

  // Group by date
  const byDate = new Map<string, ComplianceDeadline>();
  for (const b of base) {
    if (!byDate.has(b.date)) {
      const d = new Date(b.date);
      byDate.set(b.date, {
        date: b.date,
        dayLabel: d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric" }),
        monthLabel: d.toLocaleDateString("en-IN", { month: "short" }),
        items: [],
      });
    }
    byDate.get(b.date)!.items.push({
      filing: b.filing,
      section: b.section,
      clients: b.clientNames,
      severity: b.severity,
    });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/* ============================================================
   COMPLIANCE CALENDAR — Indian regulatory due dates
   ============================================================ */
export type ComplianceSeverity = "urgent" | "soon" | "upcoming";

/** A compliance item, optionally wired to a Riko Procedure. When
 *  `procedure_slug` is set, the "Prepare" button dispatches
 *  riko:ask-riko with the procedure name + period so chat fires
 *  ChatProcedureLaunch instead of a dead console.log. */
export interface ComplianceItem {
  date: string;
  dateShort: string;
  title: string;
  section: string;
  clients: number;
  amount: string;
  severity: ComplianceSeverity;
  description: string;
  procedure_slug?: string;
  procedure_period?: string;
}

export const COMPLIANCE_ITEMS: ComplianceItem[] = [
  { date: "31 May 2026", dateShort: "31 May", title: "TDS Return (Q4)",     section: "24Q, 26Q",            clients: 4, amount: "₹2.32L",       severity: "urgent"   as ComplianceSeverity, description: "Quarterly TDS return — 18 deductees · 3 PAN flags to resolve", procedure_slug: "quick-tds-return", procedure_period: "Q4 FY 2025-26" },
  { date: "10 Jun 2026", dateShort: "10 Jun", title: "GSTR-1 Filing",       section: "Outward supplies",    clients: 2, amount: "—",            severity: "urgent"   as ComplianceSeverity, description: "192 invoices — B2B 142, B2C 38, exports 12",                  procedure_slug: "gstr-1-outward-prep", procedure_period: "May 2026" },
  { date: "15 Jun 2026", dateShort: "15 Jun", title: "TDS Payment",         section: "194Q, 194J, 194C",    clients: 3, amount: "₹68K",         severity: "soon"     as ComplianceSeverity, description: "Monthly TDS deposit for May 2026" },
  { date: "20 Jun 2026", dateShort: "20 Jun", title: "GSTR-3B Filing",      section: "Monthly return",      clients: 5, amount: "ITC ₹4.61L",   severity: "soon"     as ComplianceSeverity, description: "Bandra Soap ITC refund eligible — output ₹2.18L vs ITC ₹6.79L", procedure_slug: "gstr-3b-summary-prep", procedure_period: "May 2026" },
  { date: "30 Jun 2026", dateShort: "30 Jun", title: "Form 16A Issuance",   section: "TDS certificates",    clients: 6, amount: "—",            severity: "upcoming" as ComplianceSeverity, description: "12 Form 16As pending across deductees",                       procedure_slug: "batch-form-16a", procedure_period: "Q4 FY 2025-26" },
  { date: "15 Jul 2026", dateShort: "15 Jul", title: "Advance Tax Q1",      section: "Income Tax",          clients: 4, amount: "₹12.3L",       severity: "upcoming" as ComplianceSeverity, description: "15% advance tax instalment for FY26" },
  { date: "18 Jul 2026", dateShort: "18 Jul", title: "CMP-08 Filing",       section: "Composition scheme",  clients: 1, amount: "—",            severity: "upcoming" as ComplianceSeverity, description: "Q1 payment for composition taxpayer" },
  { date: "31 Jul 2026", dateShort: "31 Jul", title: "ITR Due Date",        section: "Income Tax",          clients: 6, amount: "—",            severity: "upcoming" as ComplianceSeverity, description: "Individual + non-audit ITR filing deadline" },
];

/* ============================================================
   THIS WEEK — Action queue for founders
   ============================================================ */
export type ActionPriority = "urgent" | "high" | "medium";
export type ActionCategory = "collect" | "compliance" | "cash" | "operations" | "review";

export const THIS_WEEK_ACTIONS = [
  {
    id: "a1",
    priority: "urgent" as ActionPriority,
    category: "collect" as ActionCategory,
    icon: "📞",
    title: "Call Nykaa AR team",
    context: "₹12.6L stuck across 298 bills, 2,195 days overdue",
    cta: "View ledger",
    impact: "+₹12.6L to cash",
  },
  {
    id: "a2",
    priority: "urgent" as ActionPriority,
    category: "compliance" as ActionCategory,
    icon: "🏛️",
    title: "File GSTR-3B by 20 Apr",
    context: "₹4.61L ITC refund eligible — don't leave cash with govt",
    cta: "Generate GSTR-3B",
    impact: "+₹4.61L refund",
  },
  {
    id: "a3",
    priority: "high" as ActionPriority,
    category: "cash" as ActionCategory,
    icon: "💸",
    title: "Review Sep CAC spike",
    context: "₹6.8L spent, ₹2.1L revenue — worst ROAS of the year",
    cta: "Open investigation",
    impact: "Fix burn",
  },
  {
    id: "a4",
    priority: "high" as ActionPriority,
    category: "operations" as ActionCategory,
    icon: "📦",
    title: "Reorder Niacinamide Serum",
    context: "45 days stock left at current run-rate",
    cta: "Create PO",
    impact: "Avoid stockout",
  },
  {
    id: "a5",
    priority: "medium" as ActionPriority,
    category: "review" as ActionCategory,
    icon: "📊",
    title: "Approve March MIS for your CA",
    context: "Rajesh Sharma sent it 2 days ago",
    cta: "Review & approve",
    impact: "Close books",
  },
];

/* ============================================================
   AGENT PROPOSALS — the four-agent architecture made concrete

   Riko ships four agents that share a tool layer and a context
   kernel (Supabase materialised views). Each agent emits proposals,
   never actions. A proposal is an audit-logged row in this array
   in the prototype; in production it lives in agent_proposals.

   Why typed: the LLM's job is intent → tool selection → synthesis,
   not arithmetic. Every number on a card traces to evidence rows
   from a deterministic SQL tool — not a token prediction.
   ============================================================ */

/** Which agent produced this proposal. Drives the badge + the
 *  default action affordance set. */
export type AgentKind = "triage" | "chat" | "writeback" | "monitor";

/** State machine. proposed → shown → (approved | dismissed |
 *  corrected | expired) → (executed | rolled_back). */
export type AgentProposalState =
  | "proposed"      // Just emitted, hasn't been shown to user yet
  | "shown"         // User has seen the card in their feed
  | "approved"      // User tapped Approve, awaiting executor pickup
  | "executed"      // Executor (Riko-Agent / WA sender) completed it
  | "dismissed"     // User explicitly said no
  | "corrected"     // User edited the proposed action before approving
  | "expired"       // Crossed expires_at without user action
  | "superseded"    // A newer proposal replaced this one
  | "rolled_back";  // Executed but then undone

/** Card kind drives the visual grammar of the payload. Each agent
 *  can emit any kind, but most have a default. */
export type AgentProposalKind =
  | "collect"       // Triage: chase outstanding
  | "compliance"    // Triage / Monitor: filings, statutory deadlines
  | "cash"          // Triage: runway, burn, working capital
  | "operations"    // Triage / Monitor: stock, ops
  | "review"        // Triage: human-loop ("approve MIS for CA")
  | "voucher"       // Write-back: voucher draft for Tally
  | "answer"        // Chat: a follow-up suggested after a chat turn
  | "alert";        // Monitor: threshold crossed

/** Confidence the agent assigns to its own proposal. Surfaces as
 *  a small pill so the user can calibrate trust. */
export type AgentConfidence = "high" | "medium" | "low";

/** Each evidence row points at the rows that produced the numbers
 *  on the card. tap → opens the underlying voucher list. */
export interface AgentEvidence {
  /** Short label shown inline ("298 bills · oldest 2,195d"). */
  summary: string;
  /** Reference to the tool that produced it. */
  tool: string;
  /** Example row count + sample rows (for the drill-down). */
  rowCount: number;
  /** Sample rows the drill-down expands to show. Real implementation
   *  would lazy-load from the tool; in the prototype this is static. */
  sampleRows?: Array<{ label: string; value: string }>;
}

/** The proposed action — what happens when user taps Approve.
 *  `effect` describes what the executor does; `cta` is the button
 *  label the user sees. */
export interface AgentAction {
  cta: string;
  effect:
    | "open_party_ledger"
    | "open_settings"
    | "open_chat"
    | "open_outstanding"
    | "open_gst"
    | "open_inventory"
    | "send_whatsapp"
    | "write_voucher_to_tally"
    | "snooze"
    | "schedule_payment";
  /** Optional payload — party name, voucher draft, etc. */
  payload?: Record<string, unknown>;
}

/** A single proposal row. */
export interface AgentProposal {
  id: string;
  agent: AgentKind;
  kind: AgentProposalKind;
  state: AgentProposalState;
  /** Urgency drives sort order + colour. */
  urgency: "urgent" | "high" | "medium" | "low";
  /** ISO timestamp the agent emitted this. */
  proposedAt: string;
  /** ISO timestamp this expires if untouched. Triage defaults to
   *  end-of-day; Monitor alerts decay over 7d. */
  expiresAt?: string;
  /** When state moves to executed/dismissed/superseded, this is set. */
  resolvedAt?: string;
  /** If this proposal supersedes a previous one, the prior id.
   *  Drives the "we proposed this yesterday — still relevant" note. */
  supersedesId?: string;
  /** If a newer proposal replaced this one, points forward. */
  supersededById?: string;
  /** Human-facing card body. */
  headline: string;
  subtitle: string;
  /** Confidence the agent itself assigns. */
  confidence: AgentConfidence;
  /** Concrete expected impact in ₹, where calculable.
   *  Positive = cash in, negative = cash out, null = non-cash. */
  expectedValue?: number;
  /** Optional emoji icon for the card. */
  icon?: string;
  /** Evidence the LLM was given as context — drives the drill-down. */
  evidence: AgentEvidence;
  /** What happens on Approve. */
  action: AgentAction;
  /** When set, the proposal card surfaces a secondary "Run full
   *  Procedure ▸" CTA that launches the named Procedure via chat
   *  (using the askRiko() handoff). The primary one-shot action stays
   *  available — the Procedure path is the "full workpaper, not just
   *  the one action" alternative. */
  procedure_slug?: string;
  /** Optional period hint passed to the chat command synthesis.
   *  Defaults to current month if absent. */
  procedure_period?: string;
}

/** Lean proposal shape for cards DERIVED from live data at render time
 *  (no evidence/action state machine — the ask routes to the skill).
 *  Rendered by AgentInResidence when a screen passes liveProposals. */
export interface LiveStripProposal {
  id: string;
  urgency: AgentProposal["urgency"];
  headline: string;
  subtitle: string;
  /** ₹ impact where calculable; negative = cash out. */
  expectedValue?: number;
  /** Emoji key — rendered as the mapped Lucide icon, never as emoji. */
  icon?: string;
  /** Question dispatched via riko:ask-riko; phrased for the launch gate. */
  ask: string;
}

export const AGENT_PROPOSALS: AgentProposal[] = [
  // ── TRIAGE AGENT · today's batch (ran 06:00 IST) ─────────────
  {
    id: "p-tri-001",
    agent: "triage",
    kind: "collect",
    state: "shown",
    urgency: "urgent",
    proposedAt: "2026-05-22T06:00:00+05:30",
    expiresAt: "2026-05-22T20:00:00+05:30",
    supersedesId: "p-tri-001-y", // proposed yesterday too, user didn't action
    headline: "Call Nykaa AR team",
    subtitle: "₹12.6L stuck across 298 bills · oldest 2,195 days overdue",
    confidence: "high",
    expectedValue: 1260000,
    icon: "📞",
    evidence: {
      summary: "298 bills · oldest 2,195d · ₹12.6L",
      tool: "get_outstanding_by_party(party='Nykaa E-Retail')",
      rowCount: 298,
      sampleRows: [
        { label: "INV-1142 · 14 Mar 2024", value: "₹78,400" },
        { label: "INV-1167 · 27 Mar 2024", value: "₹56,200" },
        { label: "INV-1198 · 04 Apr 2024", value: "₹1,28,900" },
        { label: "+ 295 more bills", value: "₹11,96,500" },
      ],
    },
    action: {
      cta: "Open Nykaa ledger",
      effect: "open_party_ledger",
      payload: { partyName: "Nykaa E-Retail" },
    },
    procedure_slug: "monthly-receivables-dunning",
    procedure_period: "May 2026",
  },
  {
    id: "p-tri-002",
    agent: "triage",
    kind: "compliance",
    state: "shown",
    urgency: "urgent",
    proposedAt: "2026-05-22T06:00:00+05:30",
    expiresAt: "2026-05-22T20:00:00+05:30",
    headline: "GSTR-3B due 20 May · ₹4.61L ITC refund eligible",
    subtitle: "Don't leave cash with the government — match 2B first, file second",
    confidence: "high",
    expectedValue: 461000,
    icon: "🏛️",
    evidence: {
      summary: "GSTR-2B reconciled · ₹4.61L net ITC available",
      tool: "compute_gstr3b_position(period='2026-04')",
      rowCount: 1,
      sampleRows: [
        { label: "Output tax (CGST + SGST)", value: "₹2,18,400" },
        { label: "Input credit (matched 2B)", value: "₹6,79,200" },
        { label: "Net refund eligible", value: "₹4,60,800" },
      ],
    },
    action: {
      cta: "Open GST screen",
      effect: "open_gst",
    },
    procedure_slug: "gstr-2b-recon",
    procedure_period: "May 2026",
  },
  {
    id: "p-tri-003",
    agent: "triage",
    kind: "cash",
    state: "approved",
    urgency: "high",
    proposedAt: "2026-05-22T06:00:00+05:30",
    resolvedAt: "2026-05-22T08:14:00+05:30",
    headline: "Send WhatsApp reminder batch · 14 parties",
    subtitle: "Auto-reminder eligible · ₹8.4L outstanding · gentle tone",
    confidence: "high",
    expectedValue: 840000,
    icon: "📲",
    evidence: {
      summary: "14 parties · all WABA-approved · gentle tone",
      tool: "get_reminder_eligible_parties()",
      rowCount: 14,
      sampleRows: [
        { label: "Lakme Cosmetics · ₹84,300", value: "8d overdue" },
        { label: "Shoppers Stop · ₹2,18,000", value: "12d overdue" },
        { label: "Health & Glow · ₹47,500", value: "5d overdue" },
        { label: "+ 11 more parties", value: "₹4,90,200 total" },
      ],
    },
    action: {
      cta: "Open reminder monitor",
      effect: "open_settings",
    },
  },
  // ── MONITOR AGENT · threshold crossed overnight ─────────────
  {
    id: "p-mon-001",
    agent: "monitor",
    kind: "alert",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-22T03:42:00+05:30",
    expiresAt: "2026-05-29T03:42:00+05:30",
    headline: "Stock cover for Niacinamide Serum dropped to 22d",
    subtitle: "Reorder lead time is 14d · 8d gap if you don't PO this week",
    confidence: "high",
    icon: "📦",
    evidence: {
      summary: "22d cover · 14d lead · 8d projected gap",
      tool: "compute_stock_cover(sku='NIAC-SER-30ML')",
      rowCount: 1,
      sampleRows: [
        { label: "Current stock", value: "412 units" },
        { label: "30d rolling sell-through", value: "18.7 units/day" },
        { label: "Days of cover", value: "22d" },
        { label: "Vendor lead time (Mumbai Pkg Ltd)", value: "14d" },
      ],
    },
    action: {
      cta: "Open inventory",
      effect: "open_inventory",
    },
  },
  // ── WRITE-BACK AGENT · voucher draft awaiting approval ──────
  {
    id: "p-wb-001",
    agent: "writeback",
    kind: "voucher",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-22T09:04:00+05:30",
    expiresAt: "2026-05-23T09:04:00+05:30",
    headline: "Receipt voucher · Nykaa ₹5.24L",
    subtitle: "HDFC bank statement matched today · Cr Nykaa · Dr HDFC Bank",
    confidence: "high",
    expectedValue: 524000,
    icon: "✍️",
    evidence: {
      summary: "Bank entry matched 1 invoice (INV-2841) on amount + party",
      tool: "match_bank_entry_to_invoice(entry_id='hdfc-2026-05-22-09:04')",
      rowCount: 1,
      sampleRows: [
        { label: "Bank: HDFC · today 09:04 IST", value: "₹5,24,000" },
        { label: "Match: INV-2841 · Nykaa", value: "₹5,24,000" },
        { label: "Match score", value: "98% (party + amount)" },
        { label: "Proposed Cr ledger", value: "Nykaa E-Retail" },
        { label: "Proposed Dr ledger", value: "HDFC Bank · 50200012345678" },
      ],
    },
    action: {
      cta: "Approve & write to Tally",
      effect: "write_voucher_to_tally",
      payload: {
        voucherType: "Receipt",
        amount: 524000,
        party: "Nykaa E-Retail",
        invoiceRef: "INV-2841",
      },
    },
  },
  // ── ENTRIES · OCR purchase-bill batch drafted ──────────────
  {
    id: "p-ent-001",
    agent: "writeback",
    kind: "voucher",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-22T08:30:00+05:30",
    expiresAt: "2026-05-23T08:30:00+05:30",
    headline: "5 purchase bills read · vouchers drafted",
    subtitle:
      "Patel Traders, Sandalwood Suppliers + 3 more · Dr expense + Input GST, Cr creditor · review and post",
    confidence: "high",
    expectedValue: -3762000,
    icon: "📄",
    evidence: {
      summary: "5 of 5 bills extracted ≥ 0.94 confidence · party ledgers matched",
      tool: "ocr_extract_and_draft(folder='inbox/bills/may')",
      rowCount: 5,
      sampleRows: [
        { label: "Patel Traders · INV-122", value: "₹12,40,000" },
        { label: "Sandalwood Suppliers · 887", value: "₹6,18,000" },
        { label: "Input GST (ITC) total", value: "₹2,14,000" },
        { label: "Avg OCR confidence", value: "0.95" },
      ],
    },
    action: { cta: "Review drafted vouchers", effect: "open_chat" },
    procedure_slug: "voucher-proposal",
    procedure_period: "May 2026",
  },
  // ── ENTRIES · spreadsheet sales import drafted ─────────────
  {
    id: "p-ent-002",
    agent: "writeback",
    kind: "voucher",
    state: "shown",
    urgency: "medium",
    proposedAt: "2026-05-22T08:10:00+05:30",
    expiresAt: "2026-05-24T08:10:00+05:30",
    headline: "Nykaa sales sheet · 126 rows ready as invoices",
    subtitle:
      "Saved column mapping applied · 124 clean, 2 need a GSTIN · review and post",
    confidence: "high",
    expectedValue: 9800000,
    icon: "📊",
    evidence: {
      summary: "126 rows · mapping 'Nykaa monthly' reused · 2 exceptions flagged",
      tool: "spreadsheet_to_vouchers(file='nykaa-may.xlsx')",
      rowCount: 126,
      sampleRows: [
        { label: "Clean rows", value: "124" },
        { label: "Missing GSTIN", value: "2 (flagged)" },
        { label: "Total invoice value", value: "₹98,00,000" },
      ],
    },
    action: { cta: "Review import", effect: "open_chat" },
    procedure_slug: "spreadsheet-import",
    procedure_period: "May 2026",
  },
  // ── ENTRIES · bank-feed receipt match (settlement) ─────────
  {
    id: "p-ent-003",
    agent: "writeback",
    kind: "voucher",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-22T09:15:00+05:30",
    expiresAt: "2026-05-23T09:15:00+05:30",
    headline: "Receipt voucher · Nykaa ₹4.82L settled",
    subtitle:
      "INV-1204 · UTR matched on the HDFC feed · Dr HDFC Bank, Cr Nykaa (Debtors)",
    confidence: "high",
    expectedValue: 482000,
    icon: "✍",
    evidence: {
      summary: "Bank credit matched 1 invoice (INV-1204) on amount + party",
      tool: "match_bank_entry_to_invoice(entry_id='hdfc-2026-05-22-09:15')",
      rowCount: 1,
      sampleRows: [
        { label: "Bank: HDFC · 09:15 IST", value: "₹4,82,000" },
        { label: "Match: INV-1204 · Nykaa", value: "₹4,82,000" },
        { label: "Match score", value: "99% (party + amount)" },
      ],
    },
    action: { cta: "Review receipt voucher", effect: "open_chat" },
    procedure_slug: "voucher-proposal",
    procedure_period: "May 2026",
  },
  // ── CHAT AGENT · follow-up suggested after yesterday's turn ─
  {
    id: "p-chat-001",
    agent: "chat",
    kind: "answer",
    state: "shown",
    urgency: "medium",
    proposedAt: "2026-05-21T16:32:00+05:30",
    expiresAt: "2026-05-23T16:32:00+05:30",
    headline: "Follow up on Nykaa's payment promise",
    subtitle: 'Yesterday you asked "Did Nykaa pay this month?" · Riko found 1 promise',
    confidence: "medium",
    icon: "💬",
    evidence: {
      summary: "Last promise · 18 Nov · ₹12.6L · no receipt landed yet",
      tool: "get_party_promise_log(party='Nykaa E-Retail')",
      rowCount: 1,
      sampleRows: [
        { label: "Promise via WhatsApp", value: "18 Nov 2025 · 14:22 IST" },
        { label: "Promised amount", value: "₹12,60,000" },
        { label: "Promised by date", value: "30 Nov 2025" },
        { label: "Receipt vouchers since", value: "0" },
      ],
    },
    action: {
      cta: "Set follow-up + WhatsApp Nykaa",
      effect: "send_whatsapp",
      payload: { partyName: "Nykaa E-Retail" },
    },
  },
  // ── TRIAGE · dismissed example (yesterday) ──────────────────
  {
    id: "p-tri-004",
    agent: "triage",
    kind: "review",
    state: "dismissed",
    urgency: "medium",
    proposedAt: "2026-05-21T06:00:00+05:30",
    resolvedAt: "2026-05-21T11:18:00+05:30",
    headline: "Approve March MIS for your CA",
    subtitle: "Rajesh Sharma sent it 2 days ago · still waiting on your sign-off",
    confidence: "medium",
    icon: "📊",
    evidence: {
      summary: "MIS sent by CA · awaiting client approval",
      tool: "get_pending_ca_artifacts()",
      rowCount: 1,
      sampleRows: [
        { label: "MIS · March 2026", value: "Sent 19 May 2026" },
        { label: "From", value: "Rajesh Sharma (CA)" },
        { label: "Action required", value: "Client approval" },
      ],
    },
    action: {
      cta: "Open reports",
      effect: "open_settings",
    },
  },
  // ── TRIAGE · CAC investigation (high urgency) ───────────────
  {
    id: "p-tri-005",
    agent: "triage",
    kind: "cash",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-22T06:00:00+05:30",
    expiresAt: "2026-05-22T20:00:00+05:30",
    headline: "Investigate September CAC spike",
    subtitle: "₹6.8L spent · ₹2.1L revenue · worst ROAS of the year by 3.1x",
    confidence: "high",
    icon: "🔥",
    evidence: {
      summary: "Sep ROAS 0.31 · 12-mo mean 1.42 · σ 0.28",
      tool: "compute_channel_roas(period='2025-09', channel='Meta+Google')",
      rowCount: 1,
      sampleRows: [
        { label: "Sep marketing spend", value: "₹6,82,000" },
        { label: "Sep attributable revenue", value: "₹2,11,400" },
        { label: "Sep ROAS", value: "0.31x" },
        { label: "12-mo rolling ROAS", value: "1.42x" },
        { label: "Deviation from mean", value: "−3.97σ" },
      ],
    },
    action: {
      cta: "Open investigation",
      effect: "open_chat",
    },
  },
  // ── TRIAGE · stock reorder (high urgency, hits inventory) ──
  {
    id: "p-tri-006",
    agent: "triage",
    kind: "operations",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-22T06:00:00+05:30",
    expiresAt: "2026-05-22T20:00:00+05:30",
    supersedesId: "p-mon-001", // Triage picked this up from Monitor's overnight event
    headline: "Reorder Niacinamide Serum",
    subtitle: "Monitor flagged stock cover overnight · 22d left, 14d lead time",
    confidence: "high",
    icon: "📦",
    evidence: {
      summary: "Bridges Monitor's 03:42 IST alert into a today action",
      tool: "join(stock_cover, vendor_lead_time, recent_run_rate)",
      rowCount: 1,
      sampleRows: [
        { label: "Triggered by Monitor at", value: "03:42 IST" },
        { label: "Current stock", value: "412 units" },
        { label: "30d sell-through", value: "18.7 units/day" },
        { label: "Vendor lead time", value: "14d (Mumbai Pkg Ltd)" },
        { label: "Projected gap if no PO", value: "8d" },
      ],
    },
    action: {
      cta: "Create PO",
      effect: "open_inventory",
    },
    procedure_slug: "reorder-recommendations",
    procedure_period: "May 2026",
  },
  // ── MONITOR · executed example (yesterday's promise) ────────
  {
    id: "p-mon-002",
    agent: "monitor",
    kind: "alert",
    state: "executed",
    urgency: "medium",
    proposedAt: "2026-05-21T03:30:00+05:30",
    resolvedAt: "2026-05-21T19:00:00+05:30",
    headline: "Cash position moved >2σ from rolling mean",
    subtitle: "Receipt of ₹8.4L from marketplace dump — outside normal range",
    confidence: "high",
    expectedValue: 840000,
    icon: "📈",
    evidence: {
      summary: "Bank Δ ₹8.4L · 2.3σ above 30d mean",
      tool: "detect_cash_anomaly()",
      rowCount: 1,
      sampleRows: [
        { label: "Daily mean (30d)", value: "₹1.2L" },
        { label: "Today's net inflow", value: "₹9.6L" },
        { label: "σ", value: "₹3.6L" },
        { label: "z-score", value: "2.3" },
      ],
    },
    action: {
      cta: "View",
      effect: "open_outstanding",
    },
  },

  // ═══════════════════════════════════════════════════════════
  // BHANDARI · stock keeper persona · powers Inventory's
  // <AgentInResidence> strip. Four new proposals added for
  // Sketch A from the Outstanding+Items addendum.
  // ═══════════════════════════════════════════════════════════

  // ── Dead-stock liquidation — top recommendation ────────────
  {
    id: "p-bhd-001",
    agent: "triage",
    kind: "operations",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-26T06:30:00+05:30",
    expiresAt: "2026-05-30T20:00:00+05:30",
    headline: "Liquidate 'Holi Edition Gift Set' at 40% off",
    subtitle: "612 units locked · ₹7.34L tied up · 4-week ROI on cash recovery",
    confidence: "high",
    expectedValue: 320000,
    icon: "🎁",
    evidence: {
      summary: "Holi Edition · 4 months since peak velocity · 612 units locked",
      tool: "score_liquidation_options(sku='HOLI-EDN-2026')",
      rowCount: 1,
      sampleRows: [
        { label: "Current stock", value: "612 units" },
        { label: "Tied-up cash at COGS", value: "₹2,96,820" },
        { label: "Projected recovery at 40% off MRP", value: "₹3,20,000" },
        { label: "Sell-through estimate", value: "~4 weeks" },
        { label: "Alternative: write-off", value: "−₹2.96L hit + tax benefit" },
      ],
    },
    action: {
      cta: "Draft liquidation campaign",
      effect: "open_inventory",
    },
    procedure_slug: "dead-stock-liquidation",
    procedure_period: "May 2026",
  },

  // ── Sandalwood Oil Bar reorder ─────────────────────────────
  {
    id: "p-bhd-002",
    agent: "monitor",
    kind: "alert",
    state: "shown",
    urgency: "urgent",
    proposedAt: "2026-05-26T04:18:00+05:30",
    expiresAt: "2026-05-29T20:00:00+05:30",
    headline: "Reorder Sandalwood Oil Bar (100g) — 18d cover left",
    subtitle: "Vendor lead time 14d · Mysuru Sandalwood Co. · cash impact ₹6.18L",
    confidence: "high",
    expectedValue: -618400,
    icon: "🪵",
    evidence: {
      summary: "Cover 18d · lead 14d · 4d safety margin (target ≥7d)",
      tool: "compute_reorder_signal(sku='SAND-OIL-100G')",
      rowCount: 1,
      sampleRows: [
        { label: "Current stock", value: "1,420 units (Bhiwandi)" },
        { label: "30d sell-through", value: "78.9 units/day" },
        { label: "Days of cover", value: "18d" },
        { label: "Vendor lead time", value: "14d (Mysuru Sandalwood Co.)" },
        { label: "Recommended order qty", value: "2,800 units (45d cover)" },
        { label: "Cash outflow if approved", value: "₹6,18,400" },
      ],
    },
    action: {
      cta: "Draft PO to Mysuru Sandalwood Co.",
      effect: "open_inventory",
    },
    procedure_slug: "reorder-recommendations",
    procedure_period: "May 2026",
  },

  // ── Variance investigation ─────────────────────────────────
  {
    id: "p-bhd-003",
    agent: "monitor",
    kind: "alert",
    state: "shown",
    urgency: "medium",
    proposedAt: "2026-05-26T07:42:00+05:30",
    expiresAt: "2026-05-30T20:00:00+05:30",
    headline: "Investigate -0.32% MoM variance on Sandalwood Oil Bar",
    subtitle: "April: -0.18% · May: -0.32% · widening trend across 2 godowns",
    confidence: "medium",
    expectedValue: -42400,
    icon: "🔍",
    evidence: {
      summary: "Variance widening 14 bps MoM · ₹42.4K shrinkage equivalent",
      tool: "compute_variance_trend(sku='SAND-OIL-100G', periods=2)",
      rowCount: 1,
      sampleRows: [
        { label: "April variance", value: "-0.18% (22 units)" },
        { label: "May variance", value: "-0.32% (38 units)" },
        { label: "₹ equivalent (May)", value: "₹42,400 at COGS" },
        { label: "Likely causes", value: "Damage during transit · breakage during packing" },
        { label: "Bhiwandi vs Chennai", value: "Bhiwandi -0.41% · Chennai -0.08%" },
      ],
    },
    action: {
      cta: "Investigate",
      effect: "open_inventory",
    },
    procedure_slug: "physical-stock-variance",
    procedure_period: "May 2026",
  },

  // ── Slow-moving SKU watchlist ──────────────────────────────
  {
    id: "p-bhd-004",
    agent: "monitor",
    kind: "operations",
    state: "shown",
    urgency: "low",
    proposedAt: "2026-05-26T06:15:00+05:30",
    expiresAt: "2026-06-15T20:00:00+05:30",
    headline: "3 SKUs slipping into slow-moving (60-180d band)",
    subtitle: "Khus Aftershave · Hibiscus Hair Oil · Refill Pouches — flag before they go dead",
    confidence: "medium",
    icon: "🐢",
    evidence: {
      summary: "3 SKUs · ₹16.46L locked · aging into the 60-180d slow-moving band",
      tool: "scan_slow_moving(age_band='60-180d')",
      rowCount: 3,
      sampleRows: [
        { label: "Khus Aftershave (50ml) · 880 units", value: "78d since last peak · ₹4,57,600 locked" },
        { label: "Hibiscus Hair Oil (200ml) · 1,920 units", value: "94d · ₹6,52,800 locked" },
        { label: "Refill Pouches (assorted) · 5,640 units", value: "112d · ₹5,35,800 locked" },
      ],
    },
    action: {
      cta: "Open watchlist",
      effect: "open_inventory",
    },
  },

  /* ── OUTSTANDING — 3 new proposals routed to the AR/AP agent ──── */
  {
    id: "p-out-001",
    agent: "monitor",
    kind: "collect",
    state: "shown",
    urgency: "urgent",
    proposedAt: "2026-05-26T00:02:00+05:30",
    expiresAt: "2026-05-28T20:00:00+05:30",
    headline: "Maharashtra-Pune-Premium tipped into 91+ overnight",
    subtitle:
      "₹12L outstanding · 124 days · first time in 91+ in 18 months · call before the auto-reminder fires tomorrow",
    confidence: "high",
    expectedValue: 1200000,
    icon: "📞",
    evidence: {
      summary: "1 party · 8 bills · oldest invoice 124d · ₹12,00,000 outstanding",
      tool: "detect_bucket_movement(window_hours=24)",
      rowCount: 8,
      sampleRows: [
        { label: "INV-1102 · 22 Jan 2026 (124d)", value: "₹3,40,000" },
        { label: "INV-1118 · 14 Feb 2026 (101d)", value: "₹4,18,000" },
        { label: "INV-1124 · 26 Feb 2026 (89d)", value: "₹2,12,000" },
        { label: "+ 5 more bills", value: "₹2,30,000" },
      ],
    },
    action: {
      cta: "Open Pune-Premium ledger",
      effect: "open_party_ledger",
      payload: { partyName: "Maharashtra-Pune-Premium" },
    },
    procedure_slug: "monthly-receivables-dunning",
    procedure_period: "May 2026",
  },
  {
    id: "p-out-002",
    agent: "monitor",
    kind: "collect",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-25T18:30:00+05:30",
    expiresAt: "2026-05-27T20:00:00+05:30",
    headline: "Smytten promised payment by 24 May — missed",
    subtitle:
      "₹8.84L · promise broken 2 days ago · escalate to Firm tone or call before next batch",
    confidence: "high",
    expectedValue: 884000,
    icon: "💔",
    evidence: {
      summary: "1 party · promised 24 May, no payment received as of 26 May",
      tool: "check_promise_to_pay(party='Smytten Pvt Ltd')",
      rowCount: 1,
      sampleRows: [
        { label: "Promise logged 18 May (Kavya)", value: "₹8,84,000 by 24 May" },
        { label: "Status on 26 May 06:00 IST", value: "0 received · 2d overdue on promise" },
      ],
    },
    action: {
      cta: "Open Smytten follow-up",
      effect: "open_party_ledger",
      payload: { partyName: "Smytten Pvt Ltd" },
    },
  },
  {
    id: "p-out-003",
    agent: "triage",
    kind: "cash",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-26T06:15:00+05:30",
    expiresAt: "2026-05-27T20:00:00+05:30",
    headline: "Pinehill payable batch ready · 14 vendors · ₹38.5L",
    subtitle:
      "Keeps HDFC balance above the ₹10L floor · 5 MSME vendors inside the 45-day window",
    confidence: "high",
    expectedValue: -3850000,
    icon: "💰",
    evidence: {
      summary: "14 vendors · ₹38,50,000 total · HDFC balance after batch ₹11.2L",
      tool: "size_payable_batch(cash_floor=1000000)",
      rowCount: 14,
      sampleRows: [
        { label: "Shiprocket Logistics · MSME", value: "₹4,68,200" },
        { label: "Sandalwood Suppliers Co · MSME", value: "₹6,18,400" },
        { label: "Aroma Compounds Mumbai · MSME", value: "₹2,84,000" },
        { label: "+ 11 more vendors", value: "₹24,79,400" },
      ],
    },
    action: {
      cta: "Open payables batch",
      effect: "open_inventory", // routes to payables tab
    },
    procedure_slug: "monthly-payables",
    procedure_period: "May 2026",
  },

  /* ── SALES — 5 new proposals routed to the Sales agent strip ──── */
  {
    id: "p-sal-001",
    agent: "monitor",
    kind: "alert",
    state: "shown",
    urgency: "urgent",
    proposedAt: "2026-05-26T06:00:00+05:30",
    expiresAt: "2026-05-29T20:00:00+05:30",
    headline: "Nykaa orders down 32% WoW — call before churn",
    subtitle:
      "₹4.8L LTV at risk · biggest customer pulling back · no CRM touch in last 90 days",
    confidence: "high",
    expectedValue: 480000,
    icon: "📉",
    evidence: {
      summary: "Nykaa weekly order count: 38 → 26 (-32%). Revenue ₹14.2L → ₹9.4L (-34%).",
      tool: "detect_customer_anomaly(party='Nykaa E-Retail', window='WoW')",
      rowCount: 1,
      sampleRows: [
        { label: "Last week (W20)", value: "38 orders · ₹14,18,000" },
        { label: "This week (W21)", value: "26 orders · ₹9,40,400" },
        { label: "Last CRM contact", value: "92 days ago (Yogesh, QBR cancelled)" },
      ],
    },
    action: {
      cta: "Open Nykaa health",
      effect: "open_party_ledger",
      payload: { partyName: "Nykaa E-Retail" },
    },
    procedure_slug: "top-customer-health-scan",
    procedure_period: "May 2026",
  },
  {
    id: "p-sal-002",
    agent: "monitor",
    kind: "alert",
    state: "shown",
    urgency: "medium",
    proposedAt: "2026-05-26T06:00:00+05:30",
    expiresAt: "2026-06-02T20:00:00+05:30",
    headline: "Channel mix shifted: D2C up 15%, B2B down 22% MoM",
    subtitle:
      "Marketing efficiency on D2C up, but losing B2B momentum at higher margin · investigate",
    confidence: "medium",
    icon: "🔀",
    evidence: {
      summary: "D2C share 41% → 47% · B2B share 31% → 24% (May vs April)",
      tool: "compute_channel_delta(period='2026-05', compare='2026-04')",
      rowCount: 4,
      sampleRows: [
        { label: "D2C revenue", value: "₹24.8L (+15% MoM)" },
        { label: "Marketplace revenue", value: "₹17.2L (+3% MoM)" },
        { label: "B2B revenue", value: "₹12.6L (-22% MoM)" },
        { label: "Influencer revenue", value: "₹4.5L (+8% MoM)" },
      ],
    },
    action: {
      cta: "Open channel breakdown",
      effect: "open_party_ledger",
    },
    procedure_slug: "channel-performance-memo",
    procedure_period: "May 2026",
  },
  {
    id: "p-sal-003",
    agent: "monitor",
    kind: "alert",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-25T18:00:00+05:30",
    expiresAt: "2026-06-08T20:00:00+05:30",
    headline: "Holi Edition under-performing vs launch forecast",
    subtitle:
      "₹4.2L revenue vs ₹7.0L forecast · 60% sell-through after 5 weeks · adjust pricing or pull ad spend",
    confidence: "high",
    expectedValue: -280000,
    icon: "🎁",
    evidence: {
      summary: "Holi Edition · 612 units sold of 1,020 launched · 408 in stock at age 38d",
      tool: "compute_sku_velocity(sku='Holi Edition')",
      rowCount: 3,
      sampleRows: [
        { label: "Units sold", value: "612 of 1,020 (60% sell-through)" },
        { label: "Revenue", value: "₹4,20,000 vs ₹7,00,000 forecast" },
        { label: "Ad spend on SKU", value: "₹2,18,400 (52% of revenue — too high)" },
      ],
    },
    action: {
      cta: "Open SKU page",
      effect: "open_inventory",
    },
    procedure_slug: "top-customer-health-scan",
    procedure_period: "May 2026",
  },
  {
    id: "p-sal-004",
    agent: "monitor",
    kind: "alert",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-26T06:30:00+05:30",
    expiresAt: "2026-06-02T20:00:00+05:30",
    headline: "Vetiver Body Wash returns rate 2% → 8% this month",
    subtitle:
      "4x normal returns rate · 23 of 287 May orders returned · QA issue or new packaging problem?",
    confidence: "high",
    icon: "↩️",
    evidence: {
      summary: "Vetiver Body Wash returns: April 6/300 (2%), May 23/287 (8%)",
      tool: "compute_returns_rate(sku='Vetiver Body Wash 250ml')",
      rowCount: 3,
      sampleRows: [
        { label: "April returns", value: "6 of 300 (2.0%)" },
        { label: "May returns to date", value: "23 of 287 (8.0%)" },
        { label: "Common reason", value: "leakage (cited on 18 of 23)" },
      ],
    },
    action: {
      cta: "Ask Riko about Vetiver returns",
      effect: "open_party_ledger",
    },
  },
  {
    id: "p-sal-005",
    agent: "monitor",
    kind: "alert",
    state: "shown",
    urgency: "urgent",
    proposedAt: "2026-05-26T06:00:00+05:30",
    expiresAt: "2026-05-31T20:00:00+05:30",
    headline: "Revenue tracking 12% below May plan with 5 days left",
    subtitle:
      "₹59.08L actual vs ₹67L plan · 12% gap · which lever pulls? Discount push / B2B follow-up / marketplace spike",
    confidence: "high",
    expectedValue: -790000,
    icon: "🎯",
    evidence: {
      summary: "Plan ₹67,00,000 · Actual MTD ₹59,08,142 · Gap ₹7,91,858 with 5 days remaining",
      tool: "compute_forecast_variance(period='2026-05', plan_source='board_deck')",
      rowCount: 3,
      sampleRows: [
        { label: "May plan", value: "₹67,00,000" },
        { label: "May actual (MTD)", value: "₹59,08,142" },
        { label: "Gap", value: "₹7,91,858 (-12%)" },
      ],
    },
    action: {
      cta: "Open forecast view",
      effect: "open_inventory",
    },
    procedure_slug: "sales-forecast-update",
    procedure_period: "May 2026",
  },

  /* ═══════════════════════════════════════════════════════════════
     Addendum E proposals — GST / TDS / Bank Recon / Reports /
     Day Book. ~18 new proposals so every operational screen has
     real work to surface in its AgentInResidence strip.
     ═══════════════════════════════════════════════════════════════ */

  /* ─── GST (4) ─── */
  {
    id: "p-gst-001",
    agent: "triage",
    kind: "compliance",
    state: "shown",
    urgency: "urgent",
    proposedAt: "2026-05-26T06:00:00+05:30",
    expiresAt: "2026-06-20T23:59:00+05:30",
    headline: "GSTR-3B due 20 Jun · drafts ready · ₹4.61L ITC refund eligible",
    subtitle: "Run the prep skill, review the 2B-to-3B recon, file before the window closes.",
    confidence: "high",
    expectedValue: 461000,
    icon: "🏛️",
    evidence: {
      summary: "Output tax ₹2.18L vs ITC ₹6.79L = ₹4.61L net refund",
      tool: "compute_gstr3b_position(period='2026-05')",
      rowCount: 1,
      sampleRows: [
        { label: "Output tax", value: "₹2,18,400" },
        { label: "ITC claimed", value: "₹6,79,200" },
        { label: "Net refund", value: "₹4,60,800" },
      ],
    },
    action: { cta: "Open GST screen", effect: "open_gst" },
    procedure_slug: "gstr-3b-summary-prep",
    procedure_period: "May 2026",
  },
  {
    id: "p-gst-002",
    agent: "monitor",
    kind: "alert",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-25T11:30:00+05:30",
    headline: "Vendor GSTIN mismatch on 5 invoices — fix before next filing",
    subtitle: "Sandalwood Suppliers + 4 others — portal status doesn't match Tally master.",
    confidence: "high",
    expectedValue: -52000,
    icon: "⚠️",
    evidence: {
      summary: "5 vendors · ₹52K ITC at risk if not corrected",
      tool: "validate_vendor_gstins()",
      rowCount: 5,
      sampleRows: [
        { label: "Sandalwood Suppliers", value: "Format invalid (typo)" },
        { label: "Maharashtra Distributors", value: "Portal cancelled" },
        { label: "Punjab Trading Co", value: "Different legal name" },
      ],
    },
    action: { cta: "Open GST screen", effect: "open_gst" },
    procedure_slug: "vendor-gstin-validation",
  },
  {
    id: "p-gst-004",
    agent: "triage",
    kind: "compliance",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-26T08:00:00+05:30",
    expiresAt: "2026-06-10T23:59:00+05:30",
    headline: "GSTR-1 due 10 Jun · outward supplies prep ready",
    subtitle: "192 invoices for May — B2B 142, B2C 38, exports 12. Review classifications + HSN.",
    confidence: "high",
    icon: "📤",
    evidence: {
      summary: "192 invoices classified across 4 schedules",
      tool: "prepare_gstr1_schedules(period='2026-05')",
      rowCount: 4,
      sampleRows: [
        { label: "B2B", value: "142 invoices · ₹3.4Cr" },
        { label: "B2C", value: "38 invoices · ₹84L" },
        { label: "CDNR", value: "0 invoices" },
        { label: "Exports", value: "12 invoices · ₹64L" },
      ],
    },
    action: { cta: "Open GST screen", effect: "open_gst" },
    procedure_slug: "gstr-1-outward-prep",
    procedure_period: "May 2026",
  },

  /* ─── TDS (4) ─── */
  {
    id: "p-tds-001",
    agent: "triage",
    kind: "compliance",
    state: "shown",
    urgency: "urgent",
    proposedAt: "2026-05-26T06:00:00+05:30",
    expiresAt: "2026-05-31T23:59:00+05:30",
    headline: "Q4 TDS return due in 5d — draft ready for ₹2.32L across 18 deductees",
    subtitle: "Section 192 ₹1.4L · 194Q ₹52K · 194J ₹28K · 194C ₹8K · 194I ₹4K. 3 PAN validation flags.",
    confidence: "high",
    expectedValue: -232400,
    icon: "⚖️",
    evidence: {
      summary: "18 deductees · ₹2.32L total · 5 sections · 3 PAN flags",
      tool: "compute_tds_quarterly(quarter='Q4-FY26')",
      rowCount: 18,
      sampleRows: [
        { label: "Section 192 (salary)", value: "₹1,40,800 · 8 deductees" },
        { label: "Section 194Q (purchase)", value: "₹52,400 · 1 deductee" },
        { label: "Section 194J (professional)", value: "₹28,200 · 5 deductees" },
      ],
    },
    action: { cta: "Open TDS screen", effect: "open_chat" },
    procedure_slug: "quick-tds-return",
  },
  {
    id: "p-tds-002",
    agent: "triage",
    kind: "compliance",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-26T07:00:00+05:30",
    expiresAt: "2026-06-15T23:59:00+05:30",
    headline: "12 Form 16As pending issue — Reliance + 11 others waiting",
    subtitle: "Generate batch once the Q4 return is filed (recommended sequence). Deductees waiting since Apr.",
    confidence: "high",
    icon: "📄",
    evidence: {
      summary: "12 certificates pending · earliest waiting since 18 Apr",
      tool: "list_pending_form_16a()",
      rowCount: 12,
      sampleRows: [
        { label: "Reliance Retail", value: "Section 194Q · ₹52K · waiting 38d" },
        { label: "Rajesh Kumar (consultant)", value: "Section 194J · ₹14K · waiting 32d" },
        { label: "+ 10 more", value: "₹1,82K combined" },
      ],
    },
    action: { cta: "Open TDS screen", effect: "open_chat" },
    procedure_slug: "batch-form-16a",
  },
  {
    id: "p-tds-003",
    agent: "monitor",
    kind: "alert",
    state: "shown",
    urgency: "medium",
    proposedAt: "2026-05-22T14:30:00+05:30",
    headline: "Section 194Q threshold crossed on Reliance — ₹52L YTD",
    subtitle: "First time this FY. Confirm the 0.1% rate applied vs default 5% is correct.",
    confidence: "high",
    icon: "📈",
    evidence: {
      summary: "Reliance YTD purchase ₹52,40,000 · crossed ₹50L on 18 May",
      tool: "track_194q_thresholds()",
      rowCount: 1,
      sampleRows: [
        { label: "Threshold trigger date", value: "18 May 2026" },
        { label: "YTD purchase value", value: "₹52,40,000" },
        { label: "Rate applied", value: "0.1% (verify)" },
      ],
    },
    action: { cta: "Open TDS screen", effect: "open_chat" },
  },
  {
    id: "p-tds-004",
    agent: "monitor",
    kind: "alert",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-25T16:00:00+05:30",
    headline: "26AS reconciliation: 3 entries on portal not in your TDS book",
    subtitle: "Likely from deductors who haven't shared certificate data yet. Reach out before filing.",
    confidence: "medium",
    icon: "🔍",
    evidence: {
      summary: "3 portal entries unmatched · ₹78K total credit",
      tool: "reconcile_26as_vs_book()",
      rowCount: 3,
      sampleRows: [
        { label: "ABC Pvt Ltd · ₹42K · 12 Apr", value: "On portal, not in book" },
        { label: "XYZ Solutions · ₹28K · 4 May", value: "On portal, not in book" },
        { label: "PQR Industries · ₹8K · 18 May", value: "On portal, not in book" },
      ],
    },
    action: { cta: "Open TDS screen", effect: "open_chat" },
  },

  /* ─── Bank Recon (4) ─── */
  {
    id: "p-bnk-001",
    agent: "triage",
    kind: "review",
    state: "shown",
    urgency: "urgent",
    proposedAt: "2026-05-26T08:30:00+05:30",
    headline: "1 high-value mismatch needs your call — ₹12.4L credit on HDFC 22-May, no invoice match",
    subtitle: "Could be a customer receipt, investor inflow, or refund. Your call before I post anything.",
    confidence: "low",
    expectedValue: 1240000,
    icon: "🚨",
    evidence: {
      summary: "₹12.4L credit · UTR doesn't match any open invoice",
      tool: "find_high_value_unmatched(threshold=500000)",
      rowCount: 1,
      sampleRows: [
        { label: "Date", value: "22 May 2026" },
        { label: "Amount", value: "₹12,40,000" },
        { label: "UTR", value: "AXIS24052612345678" },
        { label: "Remitter", value: "MASKED CUSTOMER" },
      ],
    },
    action: { cta: "Open Bank Recon", effect: "open_chat" },
  },
  {
    id: "p-bnk-002",
    agent: "triage",
    kind: "voucher",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-26T09:00:00+05:30",
    headline: "23 transactions unmatched — 8 ready for one-click posting",
    subtitle: "Triple-match (UTR + amount + party) confirmed on 8 of them. Under your ₹5L floor.",
    confidence: "high",
    expectedValue: -642000,
    icon: "🔁",
    evidence: {
      summary: "8 safe · 7 partial · 8 need investigation",
      tool: "score_bank_match_safety(bank='HDFC-4521')",
      rowCount: 23,
      sampleRows: [
        { label: "Auto-post ready", value: "8 entries · ₹6,42,000" },
        { label: "Partial match", value: "7 entries · ₹3,16,000" },
        { label: "Investigation needed", value: "8 entries · ₹15,80,000" },
      ],
    },
    action: { cta: "Open Bank Recon", effect: "open_chat" },
    procedure_slug: "quick-post-adjustments",
  },
  {
    id: "p-bnk-003",
    agent: "monitor",
    kind: "alert",
    state: "shown",
    urgency: "medium",
    proposedAt: "2026-05-21T15:00:00+05:30",
    headline: "Inter-company transfer detected: ICICI → HDFC ₹3L on 20-May",
    subtitle: "Looks like a treasury sweep. Confirm + tag for ledger contra entry.",
    confidence: "high",
    icon: "🔄",
    evidence: {
      summary: "₹3L matched ICICI debit ↔ HDFC credit · same day",
      tool: "detect_inter_company_transfers()",
      rowCount: 1,
      sampleRows: [
        { label: "ICICI debit", value: "₹3,00,000 · 20 May 14:42" },
        { label: "HDFC credit", value: "₹3,00,000 · 20 May 14:45" },
        { label: "Lag", value: "3 minutes" },
      ],
    },
    action: { cta: "Open Bank Recon", effect: "open_chat" },
    procedure_slug: "bank-recon",
  },
  {
    id: "p-bnk-004",
    agent: "monitor",
    kind: "operations",
    state: "shown",
    urgency: "low",
    proposedAt: "2026-05-26T06:30:00+05:30",
    headline: "HDFC 4521 fresh — synced 1d ago, reconcile while transactions are fresh",
    subtitle: "23 unmatched · 8 ready for one-click. Best moment to close out the week.",
    confidence: "high",
    icon: "⏰",
    evidence: {
      summary: "Last sync 1d ago · 23 entries pending review",
      tool: "get_bank_sync_status()",
      rowCount: 1,
      sampleRows: [
        { label: "Bank", value: "HDFC Current 4521" },
        { label: "Last synced", value: "25 May 2026, 06:00 IST" },
        { label: "Pending entries", value: "23" },
      ],
    },
    action: { cta: "Open Bank Recon", effect: "open_chat" },
    procedure_slug: "bank-recon",
  },

  /* ─── Reports (3) ─── */
  {
    id: "p-rep-001",
    agent: "monitor",
    kind: "alert",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-25T11:00:00+05:30",
    headline: "P&L vs MIS shows ₹50K delta on COGS — cross-check needed",
    subtitle: "MIS uses month-end inventory; P&L uses moving average. May's Holi launch makes them diverge.",
    confidence: "high",
    expectedValue: -50000,
    icon: "📊",
    evidence: {
      summary: "1 line flagged · 11 of 12 tie-outs clean",
      tool: "audit_pnl_vs_mis(period='2026-05')",
      rowCount: 1,
      sampleRows: [
        { label: "MIS COGS", value: "₹4,42,00,000" },
        { label: "P&L COGS", value: "₹4,37,00,000" },
        { label: "Delta", value: "₹50,000 (MIS > P&L)" },
      ],
    },
    action: { cta: "Open Reports", effect: "open_chat" },
    procedure_slug: "report-consistency-audit",
    procedure_period: "May 2026",
  },
  {
    id: "p-rep-002",
    agent: "triage",
    kind: "review",
    state: "shown",
    urgency: "medium",
    proposedAt: "2026-05-25T07:30:00+05:30",
    headline: "Rajesh has been waiting 2 days on April MIS approval",
    subtitle: "He sent the partner pack draft on 24 May. Quick read + approve gets him unblocked.",
    confidence: "high",
    icon: "👤",
    evidence: {
      summary: "MIS sent 24 May 11:42 · no response yet",
      tool: "track_external_review(report='monthly-mis', recipient='Rajesh')",
      rowCount: 1,
      sampleRows: [
        { label: "Sent", value: "24 May, 11:42 AM" },
        { label: "Recipient", value: "Rajesh (Bandra CA)" },
        { label: "Waiting", value: "2 days" },
      ],
    },
    action: { cta: "Open Reports", effect: "open_chat" },
    procedure_slug: "monthly-mis",
    procedure_period: "April 2026",
  },

  /* ─── Day Book (4) ─── */
  {
    id: "p-db-001",
    agent: "monitor",
    kind: "alert",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-26T08:00:00+05:30",
    headline: "3 anomalies flagged this week — Paytm ₹2.1L receipt on 22-May looks unusual",
    subtitle: "Paytm's 90d mean is ₹64K. This receipt is ~3.3σ from normal. Confirm before close.",
    confidence: "medium",
    icon: "🔬",
    evidence: {
      summary: "3 anomalies · 1 outlier · 1 duplicate · 1 GST gap",
      tool: "voucher_anomaly_scan(lookback=7)",
      rowCount: 3,
      sampleRows: [
        { label: "Paytm ₹2.1L on 22-May", value: "Amount outlier (3.3σ)" },
        { label: "Nykaa INV-2841 ₹5.24L", value: "Duplicate on 22-May" },
        { label: "5 sales vouchers", value: "GST tag missing" },
      ],
    },
    action: { cta: "Open Day Book", effect: "open_chat" },
    procedure_slug: "voucher-anomaly-scan",
  },
  {
    id: "p-db-002",
    agent: "triage",
    kind: "compliance",
    state: "shown",
    urgency: "urgent",
    proposedAt: "2026-05-26T08:30:00+05:30",
    headline: "Missing GST on 5 sales vouchers (₹18.4L) — fix before next filing",
    subtitle: "All to GSTIN-registered parties. CGST/SGST lines missing. Edit + repost.",
    confidence: "high",
    expectedValue: -184000,
    icon: "⚠️",
    evidence: {
      summary: "5 vouchers · ₹18.4L revenue · GST ledger lines missing",
      tool: "detect_missing_gst_tags()",
      rowCount: 5,
      sampleRows: [
        { label: "Smytten Pvt Ltd · 22-May · ₹8.84L", value: "Missing CGST + SGST" },
        { label: "Reliance Retail · 23-May · ₹5.20L", value: "Missing IGST" },
        { label: "+ 3 more", value: "₹4.36L combined" },
      ],
    },
    action: { cta: "Open Day Book", effect: "open_chat" },
    procedure_slug: "voucher-anomaly-scan",
  },
  {
    id: "p-db-003",
    agent: "monitor",
    kind: "alert",
    state: "shown",
    urgency: "high",
    proposedAt: "2026-05-22T09:25:00+05:30",
    headline: "Duplicate voucher: Nykaa INV-2841 ₹5.24L appears twice on 22-May",
    subtitle: "Posted at 09:14 and 09:23 by Sunil. Likely a re-entry slip. Delete one?",
    confidence: "high",
    expectedValue: -524000,
    icon: "🪢",
    evidence: {
      summary: "Same party + amount + same day · ₹5.24L impact",
      tool: "detect_voucher_duplicates(lookback=7)",
      rowCount: 1,
      sampleRows: [
        { label: "First entry", value: "INV-2841 · 22-May 09:14 · Sunil" },
        { label: "Second entry", value: "INV-2841 · 22-May 09:23 · Sunil" },
        { label: "Amount each", value: "₹5,24,000" },
      ],
    },
    action: { cta: "Open Day Book", effect: "open_chat" },
    procedure_slug: "voucher-anomaly-scan",
  },
  {
    id: "p-db-004",
    agent: "triage",
    kind: "voucher",
    state: "shown",
    urgency: "medium",
    proposedAt: "2026-05-26T07:15:00+05:30",
    headline: "12 bank-matched vouchers ready for write-back",
    subtitle: "Friday's HDFC sync paid off — clean matches with party, amount, and UTR.",
    confidence: "high",
    expectedValue: 840000,
    icon: "✅",
    evidence: {
      summary: "12 vouchers · ₹8.4L · UTR match confirmed",
      tool: "list_bank_matched_pending_writeback()",
      rowCount: 12,
      sampleRows: [
        { label: "Nykaa receipt ₹5.24L", value: "UTR confirmed 22-May" },
        { label: "Amazon receipt ₹1.80L", value: "UTR confirmed 23-May" },
        { label: "+ 10 more", value: "₹1.36L combined" },
      ],
    },
    action: { cta: "Open Day Book", effect: "open_chat" },
    procedure_slug: "voucher-proposal",
  },
];

/** Sort proposals for the Today feed: open states first by urgency,
 *  then resolved states (collapsed by default). */
export function sortAgentProposals(proposals: AgentProposal[]): AgentProposal[] {
  const urgencyRank: Record<AgentProposal["urgency"], number> = {
    urgent: 0,
    high: 1,
    medium: 2,
    low: 3,
  };
  const isOpen = (s: AgentProposalState) =>
    s === "proposed" || s === "shown" || s === "approved";
  return [...proposals].sort((a, b) => {
    const aOpen = isOpen(a.state) ? 0 : 1;
    const bOpen = isOpen(b.state) ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;
    if (a.urgency !== b.urgency) return urgencyRank[a.urgency] - urgencyRank[b.urgency];
    return new Date(b.proposedAt).getTime() - new Date(a.proposedAt).getTime();
  });
}

/** Human-readable label + colour for an agent kind. Drives the
 *  pill in the card header. */
export const AGENT_BADGES: Record<AgentKind, { label: string; color: string }> = {
  triage: { label: "Triage", color: "var(--green)" },
  chat: { label: "Chat", color: "var(--blue)" },
  writeback: { label: "Write-back", color: "var(--purple)" },
  monitor: { label: "Monitor", color: "var(--orange)" },
};

/** Human-readable state label. */
export const AGENT_STATE_LABELS: Record<AgentProposalState, string> = {
  proposed: "New",
  shown: "Open",
  approved: "Approved",
  executed: "Done",
  dismissed: "Dismissed",
  corrected: "Edited",
  expired: "Expired",
  superseded: "Replaced",
  rolled_back: "Rolled back",
};

/* ============================================================
   WHATSAPP MESSAGE TEMPLATES
   ============================================================ */
export const WHATSAPP_TEMPLATES = {
  reminder: (partyName: string, amount: string, days: number) => ({
    preview: `Hi ${partyName},\n\nFriendly reminder from Bandra Soap Pvt Ltd: an invoice of ${amount} has been pending for ${days.toLocaleString("en-IN")} days.\n\nPlease share payment status at your earliest convenience.\n\nFor any questions: +91 98765 43210\n\nBest regards,\nBandra Soap team`,
    businessName: "Bandra Soap Pvt Ltd",
    sentTime: new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
  }),
};

/* ============================================================
   RUNWAY PROJECTION
   ============================================================ */
export const RUNWAY = {
  currentCash: R.cash,
  monthlyBurn: K.burn,
  monthsLeft: R.cash / K.burn,
  zeroDate: (() => {
    const days = Math.floor((R.cash / K.burn) * 30);
    const target = new Date();
    target.setDate(target.getDate() + days);
    return target.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  })(),
  daysLeft: Math.floor((R.cash / K.burn) * 30),
};

/* ============================================================
   LANGUAGE TRANSLATIONS — minimal Hindi/English pairs
   ============================================================ */
export const I18N = {
  en: {
    thisWeek: "This Week",
    actionQueue: "Priority actions for your business",
    runwayLeft: "Runway",
    daysRemaining: "days left",
    zeroCashOn: "At current burn, cash hits zero around",
    yourDashboard: "Your Dashboard",
    ask: "Ask Riko anything...",
    emptyChat: "What do you want to know?",
    sales: "Sales",
    purchases: "Purchases",
    cash: "Cash",
    overdue: "Overdue",
    healthy: "Healthy",
    critical: "Critical",
    warning: "Needs attention",
    working: "Working…",
    stepActive: "doing this now",
    workingNote: "No streaming tokens. Riko surfaces named sub-tasks as they finish.",
  },
  hi: {
    thisWeek: "इस हफ्ते",
    actionQueue: "आपके बिज़नेस के ज़रूरी काम",
    runwayLeft: "कैश रनवे",
    daysRemaining: "दिन बाकी",
    zeroCashOn: "इस रफ्तार से, कैश ख़त्म होगा",
    yourDashboard: "आपका डैशबोर्ड",
    ask: "Riko से कुछ भी पूछो...",
    emptyChat: "क्या जानना है?",
    sales: "बिक्री",
    purchases: "खरीदी",
    cash: "कैश",
    overdue: "बकाया",
    healthy: "ठीक",
    critical: "गंभीर",
    warning: "ध्यान दें",
    working: "काम चल रहा है…",
    stepActive: "अभी कर रहा हूँ",
    workingNote: "कोई streaming नहीं। Riko हर sub-task पूरा होते ही दिखाता है।",
  },
} as const;

export type Lang = keyof typeof I18N;

/* ============================================================
   GST AGENT — INFINI integration mock data
   ============================================================ */

export const GSTINS = [
  { id: "27AAAAB1234C1Z5", label: "Maharashtra", state: "MH", primary: true, status: "Active" },
  { id: "07AAAAB1234C1Z3", label: "Delhi", state: "DL", primary: false, status: "Active" },
  { id: "24AAAAB1234C1Z1", label: "Gujarat", state: "GJ", primary: false, status: "Suspended" },
];

export const GST_DATA_FRESHNESS = {
  gstr2b: { asOf: "14 Apr 2026", nextRefresh: "14 May 2026", type: "static", period: "March 2026" },
  gstr2a: { asOf: "2 hours ago", type: "live", period: "March 2026" },
  tallySync: { asOf: "2 hours ago", status: "healthy" },
};

/** 2B reconciliation status buckets. Matches Suvit's 5-category
 *  pattern (help.suvit.io/articles/gst-reco-overview):
 *   - matched:       auto-matched by system
 *   - manual_matched: human accepted a near-match as OK (audit trail)
 *   - partial_match: some fields match but not all (e.g. invoice # matches but amount differs)
 *   - mismatch:      materially different — needs investigation
 *   - missing_portal: in Tally, not in 2B (supplier hasn't filed)
 *   - missing_tally:  in 2B, not in Tally (invoice not yet booked)
 */
export type ReconStatus =
  | "matched"
  | "manual_matched"
  | "partial_match"
  | "mismatch"
  | "missing_portal"
  | "missing_tally";

export const RECONCILIATION = {
  period: "March 2026",
  totalTallyInvoices: 147,
  totalPortalInvoices: 143,
  // Match breakdown — all 3 "successful" buckets; auto is the default,
  // manual is when a CA explicitly accepted a near-match (audit trail),
  // partial is when some fields agreed but not all (e.g. tax split).
  matched: 118,        // auto-matched by system
  manualMatched: 6,    // human-accepted near-matches
  partialMatch: 4,     // some fields match, some don't (e.g. tax split)
  mismatches: 7,
  missingFromPortal: 8,
  missingFromTally: 4,
  // 118 + 6 + 4 + 7 + 8 + 4 = 147 ✓
  matchedValue: 3_900_000,       // 39L — auto-matched only
  manualMatchedValue: 230_000,   // 2.3L — near-matches accepted
  partialMatchValue: 100_000,    // 1L — split-level partial matches
  mismatchValue: 310000, // 3.1L
  itcAtRiskValue: 570000, // 5.7L
  lastRunAt: "12 Apr 2026, 11:42 AM",
  /** Per-invoice recon lines — a representative sample (production
   *  would hold all ~147 rows). Covers ~12 suppliers so Vendor view
   *  aggregation shows meaningful per-supplier counts. */
  lines: [
    // GOOGLE INDIA — 3 invoices, all matched
    { id: "r1",  supplier: "GOOGLE INDIA PVT LTD",    gstin: "29AACCG0527D1Z8", tallyAmt: 163988, portalAmt: 163988, status: "matched" as ReconStatus,        invoiceNo: "G-4412",       date: "30 Mar 2026" },
    { id: "r2",  supplier: "GOOGLE INDIA PVT LTD",    gstin: "29AACCG0527D1Z8", tallyAmt:  82400, portalAmt:  82400, status: "matched" as ReconStatus,        invoiceNo: "G-4389",       date: "22 Mar 2026" },
    { id: "r3",  supplier: "GOOGLE INDIA PVT LTD",    gstin: "29AACCG0527D1Z8", tallyAmt:  42100, portalAmt:  42100, status: "matched" as ReconStatus,        invoiceNo: "G-4352",       date: "08 Mar 2026" },
    // Amazon - Creations — 4 invoices, 1 mismatch
    { id: "r4",  supplier: "Amazon - Creations",      gstin: "29AAHCA9099B1Z4", tallyAmt: 228186, portalAmt: 228186, status: "matched" as ReconStatus,        invoiceNo: "AMZ-9921",     date: "28 Mar 2026" },
    { id: "r5",  supplier: "Amazon - Creations",      gstin: "29AAHCA9099B1Z4", tallyAmt: 108621, portalAmt: 108621, status: "matched" as ReconStatus,        invoiceNo: "AMZ-9885",     date: "20 Mar 2026" },
    { id: "r6",  supplier: "Amazon - Creations",      gstin: "29AAHCA9099B1Z4", tallyAmt:  95086, portalAmt:  92500, status: "mismatch" as ReconStatus,        invoiceNo: "AMZ-9820",     date: "14 Mar 2026", issue: "Portal shows ₹92,500 vs Tally ₹95,086 — ₹2,586 diff" },
    { id: "r7",  supplier: "Amazon - Creations",      gstin: "29AAHCA9099B1Z4", tallyAmt:  19821, portalAmt:  19821, status: "matched" as ReconStatus,        invoiceNo: "AMZ-9744",     date: "05 Mar 2026" },
    // Shiprocket — 2 invoices, 1 mismatch
    { id: "r8",  supplier: "Shiprocket Logistics",    gstin: "07AAGCS5867P1Z9", tallyAmt:  32100, portalAmt:  31500, status: "mismatch" as ReconStatus,        invoiceNo: "SR-2301",      date: "25 Mar 2026", issue: "Portal shows ₹31,500 vs Tally ₹32,100 — ₹600 tax diff" },
    { id: "r9",  supplier: "Shiprocket Logistics",    gstin: "07AAGCS5867P1Z9", tallyAmt:  28400, portalAmt:  28400, status: "matched" as ReconStatus,        invoiceNo: "SR-2256",      date: "12 Mar 2026" },
    // Nykaa Mumbai 2 — 2 invoices, both missing from portal (supplier hasn't filed)
    { id: "r10", supplier: "Nykaa Mumbai 2",          gstin: "27AADCN7487G1ZF", tallyAmt: 146500, portalAmt: null,   status: "missing_portal" as ReconStatus,  invoiceNo: "NYK-MH-1182",  date: "22 Mar 2026", issue: "Supplier has not filed GSTR-1 yet" },
    { id: "r11", supplier: "Nykaa Mumbai 2",          gstin: "27AADCN7487G1ZF", tallyAmt:  98400, portalAmt: null,   status: "missing_portal" as ReconStatus,  invoiceNo: "NYK-MH-1141",  date: "10 Mar 2026", issue: "Supplier has not filed GSTR-1 yet" },
    // Paytm — 1 invoice, missing from portal
    { id: "r12", supplier: "Paytm (One97 Communications)", gstin: "07AAACT2727Q1ZV", tallyAmt:  89000, portalAmt: null, status: "missing_portal" as ReconStatus, invoiceNo: "PYT-2245",    date: "20 Mar 2026", issue: "Supplier has not filed GSTR-1 yet" },
    // Raw Material Supplier — 1 invoice, missing from portal
    { id: "r13", supplier: "Raw Material Supplier Co",gstin: "24AAACR1234P1Z2", tallyAmt: 145600, portalAmt: null,   status: "missing_portal" as ReconStatus,  invoiceNo: "RMS-0845",     date: "18 Mar 2026", issue: "Supplier has not filed GSTR-1 yet" },
    // Mumbai Packaging — 1 invoice, in 2B but not in Tally
    { id: "r14", supplier: "Mumbai Packaging Ltd",    gstin: "27AAACM5555P1Z2", tallyAmt: null,   portalAmt:  58400, status: "missing_tally" as ReconStatus,   invoiceNo: "MPL-3301",     date: "15 Mar 2026", issue: "Invoice in 2B but not recorded in Tally" },
    // Flipkart — 2 matched
    { id: "r15", supplier: "Flipkart Marketplace",    gstin: "29AACCF0123P1Z8", tallyAmt: 156800, portalAmt: 156800, status: "matched" as ReconStatus,        invoiceNo: "FLP-8821",     date: "28 Mar 2026" },
    { id: "r16", supplier: "Flipkart Marketplace",    gstin: "29AACCF0123P1Z8", tallyAmt:  94200, portalAmt:  94200, status: "matched" as ReconStatus,        invoiceNo: "FLP-8740",     date: "15 Mar 2026" },
    // Freshworks — manual_matched (₹5 rounding, CA accepted)
    { id: "r17", supplier: "Freshworks India",        gstin: "33AADCF1122K1ZX", tallyAmt:  14850, portalAmt:  14845, status: "manual_matched" as ReconStatus, invoiceNo: "FD-88112",     date: "10 Mar 2026", issue: "₹5 rounding diff — manually accepted within tolerance" },
    // Razorpay — partial_match (invoice # + amount match, but tax split differs)
    { id: "r18", supplier: "Razorpay Software",       gstin: "29AADCR1155P1Z8", tallyAmt:  42600, portalAmt:  42600, status: "partial_match" as ReconStatus,  invoiceNo: "RZP-10045",    date: "18 Mar 2026", issue: "Amount matches but tax split differs — portal shows IGST ₹7,668, books have CGST+SGST" },
    // Kiran Labels — 1 mismatch
    { id: "r19", supplier: "Kiran Labels & Stickers", gstin: "24AAACK7777K1Z5", tallyAmt:  98500, portalAmt:  96000, status: "mismatch" as ReconStatus,        invoiceNo: "KLS-0412",     date: "09 Mar 2026", issue: "Portal ₹96,000 vs Tally ₹98,500 — rounding in rate?" },
    // Office Landlord — 1 missing from Tally
    { id: "r20", supplier: "Ajay Mehta (Landlord)",   gstin: "27AJYPM4321M1Z8", tallyAmt: null,   portalAmt:  80000, status: "missing_tally" as ReconStatus,   invoiceNo: "AJM-2025-03",  date: "01 Mar 2026", issue: "March rent invoice in 2B — not yet booked in Tally" },
  ],
};

/** Monthly 2B reconciliation rollup — last 6 months. Powers the
 *  Month view on the Recon tab (Suvit-inspired pattern — helps CAs
 *  spot period-level drift at a glance). Derivable from running the
 *  same reconcile_gstr2b tool per month and storing snapshots in
 *  gst_reconciliation_results. */
export interface ReconciliationMonthly {
  month: string;       // "Mar 2026"
  monthIso: string;    // "2026-03"
  tallyInvoices: number;
  portalInvoices: number;
  matched: number;          // auto-matched
  manualMatched: number;    // human-accepted near-matches
  partialMatch: number;     // some fields agree, some don't
  mismatches: number;
  missingFromPortal: number;
  missingFromTally: number;
  matchedValue: number;     // sum of all 3 match buckets
  itcAtRiskValue: number;
}

export const RECONCILIATION_MONTHLY: ReconciliationMonthly[] = [
  { month: "Oct 2025", monthIso: "2025-10", tallyInvoices: 132, portalInvoices: 130, matched: 119, manualMatched: 4, partialMatch: 2, mismatches: 3, missingFromPortal: 4, missingFromTally: 2, matchedValue: 3_820_000, itcAtRiskValue: 1_80_000 },
  { month: "Nov 2025", monthIso: "2025-11", tallyInvoices: 141, portalInvoices: 138, matched: 124, manualMatched: 5, partialMatch: 2, mismatches: 4, missingFromPortal: 6, missingFromTally: 3, matchedValue: 4_120_000, itcAtRiskValue: 2_40_000 },
  { month: "Dec 2025", monthIso: "2025-12", tallyInvoices: 158, portalInvoices: 154, matched: 138, manualMatched: 5, partialMatch: 3, mismatches: 5, missingFromPortal: 7, missingFromTally: 4, matchedValue: 4_680_000, itcAtRiskValue: 3_15_000 },
  { month: "Jan 2026", monthIso: "2026-01", tallyInvoices: 139, portalInvoices: 136, matched: 119, manualMatched: 6, partialMatch: 3, mismatches: 4, missingFromPortal: 7, missingFromTally: 3, matchedValue: 4_050_000, itcAtRiskValue: 2_85_000 },
  { month: "Feb 2026", monthIso: "2026-02", tallyInvoices: 144, portalInvoices: 141, matched: 124, manualMatched: 6, partialMatch: 3, mismatches: 5, missingFromPortal: 6, missingFromTally: 3, matchedValue: 4_180_000, itcAtRiskValue: 2_60_000 },
  { month: "Mar 2026", monthIso: "2026-03", tallyInvoices: 147, portalInvoices: 143, matched: 118, manualMatched: 6, partialMatch: 4, mismatches: 7, missingFromPortal: 8, missingFromTally: 4, matchedValue: 4_230_000, itcAtRiskValue: 5_70_000 },
];

/** Vendor-level aggregation of the current period's recon lines.
 *  Derived purely from RECONCILIATION.lines — no new data needed.
 *  CAs think at the supplier level ("is Amazon fully matching?"),
 *  not the invoice level. */
export interface ReconciliationVendor {
  supplier: string;
  gstin: string;
  totalInvoices: number;
  totalTallyValue: number;
  totalPortalValue: number;
  matched: number;          // auto-matched
  manualMatched: number;    // human-accepted near-matches
  partialMatch: number;     // some fields agree, some don't
  mismatches: number;
  missingFromPortal: number;
  missingFromTally: number;
  /** Overall status rollup — worst-case wins. */
  status:
    | "all-matched"
    | "has-partial"
    | "has-mismatch"
    | "has-missing-portal"
    | "has-missing-tally";
  /** ITC at risk from missing_portal invoices only. */
  itcAtRisk: number;
}

export function computeReconciliationByVendor(): ReconciliationVendor[] {
  const byGstin = new Map<string, ReconciliationVendor>();
  for (const line of RECONCILIATION.lines) {
    const key = line.gstin;
    const existing = byGstin.get(key) ?? {
      supplier: line.supplier,
      gstin: line.gstin,
      totalInvoices: 0,
      totalTallyValue: 0,
      totalPortalValue: 0,
      matched: 0,
      manualMatched: 0,
      partialMatch: 0,
      mismatches: 0,
      missingFromPortal: 0,
      missingFromTally: 0,
      status: "all-matched" as ReconciliationVendor["status"],
      itcAtRisk: 0,
    };
    existing.totalInvoices++;
    if (line.tallyAmt) existing.totalTallyValue += line.tallyAmt;
    if (line.portalAmt) existing.totalPortalValue += line.portalAmt;
    if (line.status === "matched") existing.matched++;
    if (line.status === "manual_matched") existing.manualMatched++;
    if (line.status === "partial_match") existing.partialMatch++;
    if (line.status === "mismatch") existing.mismatches++;
    if (line.status === "missing_portal") {
      existing.missingFromPortal++;
      if (line.tallyAmt) {
        // Approx ITC at risk — 18% of taxable. (Demo simplification;
        // production would pull per-line tax breakdown from Tally.)
        existing.itcAtRisk += Math.round(line.tallyAmt * 0.18);
      }
    }
    if (line.status === "missing_tally") existing.missingFromTally++;
    byGstin.set(key, existing);
  }
  // Compute rollup status (worst-case wins). Partial-match is its own
  // tier — less severe than a true mismatch but worth flagging.
  const vendors = [...byGstin.values()].map((v) => ({
    ...v,
    status: (v.missingFromPortal > 0
      ? "has-missing-portal"
      : v.missingFromTally > 0
      ? "has-missing-tally"
      : v.mismatches > 0
      ? "has-mismatch"
      : v.partialMatch > 0
      ? "has-partial"
      : "all-matched") as ReconciliationVendor["status"],
  }));
  // Sort: problem vendors first (most to fewest issues), then matched
  return vendors.sort((a, b) => {
    const aIssues = a.mismatches + a.missingFromPortal + a.missingFromTally + a.partialMatch;
    const bIssues = b.mismatches + b.missingFromPortal + b.missingFromTally + b.partialMatch;
    if (aIssues !== bIssues) return bIssues - aIssues;
    return b.totalInvoices - a.totalInvoices;
  });
}

export const PRE_FILING_TRIAGE = {
  gstr1: {
    total: 4,
    blockers: 2,
    warnings: 2,
    items: [
      { severity: "blocker", icon: "🔴", title: "2 buyer GSTINs cancelled/suspended", detail: "Invoices to Sai Enterprises (cancelled 10 Feb) and LLC Olimpiya (suspended) will be rejected by GST portal", fix: "Remove or amend these invoices" },
      { severity: "blocker", icon: "🔴", title: "3 HSN codes missing on B2B invoices", detail: "HSN required for businesses with turnover > ₹5Cr. Currently missing on 3 Amazon Creations invoices", fix: "Add HSN codes in Tally" },
      { severity: "warning", icon: "🟡", title: "Tax anomaly detected", detail: "Invoice #AMZ-9921 (₹2.28L) shows GST rate of 22% — unusual. Verify rate is correct.", fix: "Review in Tally" },
      { severity: "warning", icon: "🟡", title: "Document series gap", detail: "Invoice series jumps from #42 to #45 — missing 43, 44. Declare cancelled series or re-issue.", fix: "Update DOCISSUED section" },
    ],
  },
  gstr3b: {
    total: 3,
    blockers: 1,
    warnings: 2,
    items: [
      { severity: "blocker", icon: "🔴", title: "₹5.7L ITC at risk — 8 suppliers haven't filed GSTR-1", detail: "If you claim this ITC now and suppliers don't file, you'll have to reverse + pay interest", fix: "Send WhatsApp reminders to suppliers OR defer claim" },
      { severity: "warning", icon: "🟡", title: "Cash payable: ₹12,450", detail: "After ITC utilization, net cash payable. Generate challan before filing.", fix: "Auto-generated in wizard" },
      { severity: "warning", icon: "🟡", title: "₹4.61L excess ITC available for refund", detail: "You have unused ITC sitting idle. File refund application (RFD-01) separately after 3B.", fix: "Reminder will be set" },
    ],
  },
};

export type FilingStatus = "draft" | "generated" | "saved" | "submitted" | "filed" | "verified" | "failed";

export const FILING_STATE = {
  gstr1: {
    period: "March 2026",
    dueDate: "11 Apr 2026",
    daysLeft: -6, // overdue
    status: "generated" as FilingStatus,
    currentStep: 2, // 0: generate, 1: validate, 2: save, 3: submit, 4: file, 5: verify
    summary: {
      b2b: { count: 89, value: 6720000 },
      b2cs: { count: 0, value: 1240000 },
      b2cl: { count: 12, value: 580000 },
      cdnr: { count: 3, value: -45000 },
      exports: { count: 0, value: 0 },
      hsnSummary: 14,
      cgst: 480000,
      sgst: 480000,
      igst: 210000,
      totalTax: 1170000,
    },
  },
  gstr3b: {
    period: "March 2026",
    dueDate: "20 Apr 2026",
    daysLeft: 3,
    status: "draft" as FilingStatus,
    currentStep: 0,
    summary: {
      outwardTaxable: 9252380,
      outputTax: 1170000,
      itcAvailable: 1080000,
      itcUtilized: 1080000,
      netCashPayable: 12450,
      itcExcess: 461000,
      reverseCharge: 0,
    },
  },
};

export const FILING_HISTORY = [
  { id: "f1", period: "Feb 2026", type: "GSTR-3B", status: "filed", filedAt: "18 Mar 2026, 6:42 PM", ackNo: "AA270226892345R", signatory: "Yogesh Patel", cashPaid: 18400, itcUsed: 970000 },
  { id: "f2", period: "Feb 2026", type: "GSTR-1", status: "filed", filedAt: "10 Mar 2026, 2:15 PM", ackNo: "AA270226551234R", signatory: "Yogesh Patel", invoices: 82 },
  { id: "f3", period: "Jan 2026", type: "GSTR-3B", status: "filed", filedAt: "19 Feb 2026, 9:20 AM", ackNo: "AA270126334455R", signatory: "Yogesh Patel", cashPaid: 22100, itcUsed: 890000 },
  { id: "f4", period: "Jan 2026", type: "GSTR-1", status: "filed", filedAt: "11 Feb 2026, 4:30 PM", ackNo: "AA270126112233R", signatory: "Yogesh Patel", invoices: 76 },
  { id: "f5", period: "Dec 2025", type: "GSTR-3B", status: "filed", filedAt: "20 Jan 2026, 8:45 PM", ackNo: "AA271225998877R", signatory: "Yogesh Patel", cashPaid: 0, itcUsed: 1020000 },
];

/** GST compliance metrics — every field is grounded in a real
 *  INFINI API response (not a made-up composite score).
 *
 *  - complianceRating: from INFINI `GST Advanced` API (per GSTIN)
 *  - filingStreak / avgDaysBeforeDue / missedDeadlines12m: derived
 *    from INFINI `GSP GST Return Filing` history
 *  - itcMatchRate: derived from GSTR-2B reconciliation (matched / total)
 *  - excessItcUnclaimed: derived from comparing 2B ITC available
 *    vs ITC claimed in filed GSTR-3Bs
 *
 *  Reference: Riko_GST_Agent_Plan_for_Team.pdf §2 "APIs Riko Needs"
 */
export const GST_HEALTH = {
  /** From INFINI GST Advanced API — returned directly, not a composite. */
  complianceRating: "A" as "A+" | "A" | "B" | "C" | "D" | "E",
  /** Months since the last missed/late filing. Mirrors the filing
   *  tracker below — Jul 2025 GSTR-1 was filed late, so streak
   *  counts from Aug 2025 → Mar 2026 = 9 consecutive on-time months.
   *  (Still an A rating because 1 late in 12m is within grace.) */
  filingStreak: 9,
  avgDaysBeforeDue: 3.2,
  missedDeadlines12m: 1, // the Jul 2025 GSTR-1
  itcMatchRate: 87, // %, derived from 2B recon output
  excessItcUnclaimed: 461000, // ₹4.61L, derived from 2B vs 3B diff
};

/** Return filing tracker — last 12 months of GSTR-1 and GSTR-3B
 *  status per month. Adopted from Suvit's dashboard UX
 *  (help.suvit.io/articles/gst-dashboard). Gives CAs a one-glance
 *  read on "am I compliant this FY?". All data derived from the
 *  INFINI `GSP GST Return Filing` + `GSTR Compliance Filing Details`
 *  APIs — no new backend work needed. */
export type FilingCellStatus = "on-time" | "late" | "not-filed" | "processing" | "na";

export interface FilingTrackerMonth {
  month: string; // "Apr '25"
  monthIso: string; // "2025-04"
  gstr1: FilingCellStatus;
  gstr3b: FilingCellStatus;
}

/** 12 months rolling (May 2025 → Apr 2026). Apr 2026 filings are in
 *  progress: GSTR-1 due 11 May, GSTR-3B due 20 May — both still
 *  pending for the current month. */
export const FILING_TRACKER: FilingTrackerMonth[] = [
  { month: "May '25", monthIso: "2025-05", gstr1: "on-time",   gstr3b: "on-time"   },
  { month: "Jun '25", monthIso: "2025-06", gstr1: "on-time",   gstr3b: "on-time"   },
  { month: "Jul '25", monthIso: "2025-07", gstr1: "late",      gstr3b: "on-time"   },
  { month: "Aug '25", monthIso: "2025-08", gstr1: "on-time",   gstr3b: "on-time"   },
  { month: "Sep '25", monthIso: "2025-09", gstr1: "on-time",   gstr3b: "on-time"   },
  { month: "Oct '25", monthIso: "2025-10", gstr1: "on-time",   gstr3b: "on-time"   },
  { month: "Nov '25", monthIso: "2025-11", gstr1: "on-time",   gstr3b: "on-time"   },
  { month: "Dec '25", monthIso: "2025-12", gstr1: "on-time",   gstr3b: "on-time"   },
  { month: "Jan '26", monthIso: "2026-01", gstr1: "on-time",   gstr3b: "on-time"   },
  { month: "Feb '26", monthIso: "2026-02", gstr1: "on-time",   gstr3b: "on-time"   },
  { month: "Mar '26", monthIso: "2026-03", gstr1: "on-time",   gstr3b: "on-time"   },
  { month: "Apr '26", monthIso: "2026-04", gstr1: "not-filed", gstr3b: "not-filed" }, // current month, due May 11 / May 20
];

export const FILING_STATUS_META: Record<FilingCellStatus, { icon: string; label: string; color: string }> = {
  "on-time":   { icon: "✓",  label: "On time",    color: "var(--green)"  },
  "late":      { icon: "🕓", label: "Late",       color: "var(--orange)" },
  "not-filed": { icon: "—",  label: "Not filed",  color: "var(--text-4)" },
  "processing":{ icon: "↻",  label: "Processing", color: "var(--blue)"   },
  "na":        { icon: "—",  label: "N/A",        color: "var(--text-4)" },
};

export const GST_WORKFLOWS = [
  {
    id: "recon",
    icon: "🔍",
    title: "2B Reconciliation",
    subtitle: "Match Tally purchases with GSTR-2B",
    cta: "Run Reconciliation",
    cadence: "Monthly (recommended on 15th)",
    phase: "Phase 2",
    phaseStatus: "ready" as const,
  },
  {
    id: "gstr1",
    icon: "📤",
    title: "File GSTR-1",
    subtitle: "Outward supplies return",
    cta: "Start GSTR-1 Filing",
    cadence: "Monthly, due 11th",
    phase: "Phase 3",
    phaseStatus: "blocked" as const,
    blockReason: "INFINI save/submit/file APIs pending",
  },
  {
    id: "gstr3b",
    icon: "🏛️",
    title: "File GSTR-3B",
    subtitle: "Summary return + tax payment",
    cta: "Start GSTR-3B Filing",
    cadence: "Monthly, due 20th",
    phase: "Phase 4",
    phaseStatus: "blocked" as const,
    blockReason: "INFINI 3B + challan APIs pending",
  },
];

export const BUILD_PHASES = [
  { phase: "Phase 1", label: "Foundation", status: "ready" as const, items: ["GSTIN verification", "Filing history lookup", "INFINI proxy"], weeks: "1-2" },
  { phase: "Phase 2", label: "Reconciliation", status: "ready" as const, items: ["2B async recon engine", "Purchase GST summary RPC", "OTP tools"], weeks: "3-4" },
  { phase: "Phase 3", label: "GSTR-1 Filing", status: "blocked" as const, items: ["Generate JSON", "Validate parties", "Save/submit/file flow"], weeks: "5-6", blocker: "Awaiting INFINI filing API specs" },
  { phase: "Phase 4", label: "GSTR-3B Filing", status: "blocked" as const, items: ["3B generation", "Challan creation", "ITC cross-check"], weeks: "7-8", blocker: "Awaiting INFINI filing API specs" },
  { phase: "Phase 5", label: "Hardening", status: "future" as const, items: ["Production credentials", "MSG91 follow-ups", "Deadline reminders"], weeks: "9-10" },
];

/* ============================================================
   PAYABLES — vendors we owe (item 5)
   ============================================================ */

/** Indian TDS rates by category — Section 194 of the IT Act.
 *  Goods purchases (Raw Material) attract 0% TDS by default; service
 *  categories attract a category-specific rate that Riko applies
 *  automatically when computing net-payable. */
export const TDS_RATE_BY_CATEGORY: Record<string, number> = {
  "Marketing": 0.10,        // 194J — professional services / ads on platform
  "Software": 0.10,         // 194J — software licence fees
  "Logistics": 0.02,        // 194C — transport / contractor work
  "Payment Gateway": 0.05,  // 194J at concessional rate for IT services
  "Raw Material": 0.0,      // Goods purchase — no TDS
  "Professional Services": 0.10,
  "Rent": 0.10,             // 194-I
};

/** Each payable row carries enough to compute net-payable and route
 *  the suggested payment method. Inspired by Ramp's bill-pay shape
 *  (vendor metadata, payment terms, method hint) + Pazy's Indian AP
 *  reality (TDS, MSME statutory countdown). */
export interface Payable {
  name: string;
  gstin: string;
  amount: number;          // Gross outstanding (Tally closing Cr balance)
  days: number;            // Oldest unpaid bill age
  bills: number;
  priority: "P1" | "P2" | "P3";
  msme: boolean;
  category: string;
  contact: string;
  msmeDueDate?: string;
  /** Payment terms (days) — vendor-level default. Determines whether a
   *  bill is "early," "due," or "overdue." */
  paymentTermsDays?: number;
  /** Suggested payment method based on amount + vendor metadata. UPI
   *  for ≤₹5L (NPCI cap), NEFT for larger, Cheque as fallback for
   *  vendors without bank details on file. */
  suggestedPayMethod?: "UPI" | "NEFT" | "RTGS" | "Cheque";
}

export const PAYABLES: Payable[] = [
  { name: "Amazon - Creations (Logistics)", gstin: "29AAHCA9099B1Z4", amount: 842300, days: 18, bills: 23, priority: "P3", msme: false, category: "Logistics", contact: "+91 80 1234 5678", paymentTermsDays: 30, suggestedPayMethod: "NEFT" },
  { name: "GOOGLE INDIA PVT LTD (Ads)", gstin: "29AACCG0527D1Z8", amount: 614200, days: 12, bills: 8, priority: "P3", msme: false, category: "Marketing", contact: "ads-support@google.com", paymentTermsDays: 30, suggestedPayMethod: "NEFT" },
  { name: "Shiprocket Logistics", gstin: "07AAGCS5867P1Z9", amount: 287500, days: 28, bills: 45, priority: "P2", msme: false, category: "Logistics", contact: "+91 98100 22334", paymentTermsDays: 30, suggestedPayMethod: "UPI" },
  { name: "Mumbai Packaging Ltd", gstin: "27AAACM5555P1Z2", amount: 184200, days: 42, bills: 12, priority: "P1", msme: true, category: "Raw Material", contact: "+91 98201 55667", msmeDueDate: "28 Apr 2026", paymentTermsDays: 45, suggestedPayMethod: "UPI" },
  { name: "Kiran Labels & Stickers", gstin: "27AAACK7777P1Z4", amount: 98500, days: 38, bills: 7, priority: "P1", msme: true, category: "Raw Material", contact: "+91 98201 99887", msmeDueDate: "24 Apr 2026", paymentTermsDays: 45, suggestedPayMethod: "UPI" },
  { name: "Raw Material Supplier Co", gstin: "24AAACR1234P1Z2", amount: 156800, days: 22, bills: 9, priority: "P2", msme: false, category: "Raw Material", contact: "+91 98765 44321", paymentTermsDays: 60, suggestedPayMethod: "UPI" },
  { name: "Instamojo Payments", gstin: "29AAACI8901P1Z3", amount: 45200, days: 8, bills: 3, priority: "P3", msme: false, category: "Payment Gateway", contact: "support@instamojo.com", paymentTermsDays: 15, suggestedPayMethod: "UPI" },
  { name: "Facebook India (Ads)", gstin: "29AAACF1111F1Z2", amount: 328900, days: 15, bills: 6, priority: "P2", msme: false, category: "Marketing", contact: "—", paymentTermsDays: 30, suggestedPayMethod: "NEFT" },
  { name: "Zoho Corp (Tally licence)", gstin: "33AAACZ4123P1Z7", amount: 35000, days: 5, bills: 1, priority: "P3", msme: false, category: "Software", contact: "+91 44 4996 5000", paymentTermsDays: 30, suggestedPayMethod: "UPI" },
  { name: "Bombay Printers", gstin: "27AAACB3366P1Z5", amount: 67400, days: 44, bills: 4, priority: "P1", msme: true, category: "Raw Material", contact: "+91 98201 77665", msmeDueDate: "22 Apr 2026", paymentTermsDays: 45, suggestedPayMethod: "UPI" },
];

/** Compute TDS for a payable row. Returns { rate, tds, net }.
 *  Pure function — call inline anywhere. */
export function computePayableTds(p: Payable): {
  rate: number;
  tds: number;
  net: number;
} {
  const rate = TDS_RATE_BY_CATEGORY[p.category] ?? 0;
  const tds = Math.round(p.amount * rate);
  return { rate, tds, net: p.amount - tds };
}

/** Cash-impact summary across a set of payables. Powers the
 *  Ramp-style "if you pay all these, here's what it costs" preview
 *  card above the aging buckets. */
export function computePayableCashImpact(items: Payable[]): {
  gross: number;
  tds: number;
  net: number;
  msmeCount: number;
  msmeAmount: number;
  p1Count: number;
  p1Amount: number;
} {
  let gross = 0;
  let tds = 0;
  let msmeCount = 0;
  let msmeAmount = 0;
  let p1Count = 0;
  let p1Amount = 0;
  for (const p of items) {
    const { tds: rowTds } = computePayableTds(p);
    gross += p.amount;
    tds += rowTds;
    if (p.msme) {
      msmeCount++;
      msmeAmount += p.amount;
    }
    if (p.priority === "P1") {
      p1Count++;
      p1Amount += p.amount;
    }
  }
  return { gross, tds, net: gross - tds, msmeCount, msmeAmount, p1Count, p1Amount };
}

/** Compute days remaining to a party's MSME statutory deadline
 *  (45-day rule under MSMED Act). Returns negative if breached.
 *  Anchored to the demo's stable "today" (20 Apr 2026). */
export function computeMsmeDaysRemaining(msmeDueDate?: string): number | null {
  if (!msmeDueDate) return null;
  const due = new Date(msmeDueDate);
  if (isNaN(due.getTime())) return null;
  const today = new Date("2026-04-20T00:00:00+05:30");
  const ms = due.getTime() - today.getTime();
  return Math.floor(ms / (1000 * 60 * 60 * 24));
}

/* ============================================================
   TOP CUSTOMERS — for Sales > Customers tab (item 7)
   ============================================================ */

export const TOP_CUSTOMERS = [
  { name: "Nykaa E-Retail Pvt Ltd", channel: "Marketplace", revenue: 3240000, orders: 142, aov: 22817, lastOrder: "28 Mar 2026", firstOrder: "04 Apr 2024", ltv: 8920000, cohort: "FY24 Q1", repeat: true },
  { name: "Amazon Seller Central", channel: "Marketplace", revenue: 2850000, orders: 298, aov: 9564, lastOrder: "30 Mar 2026", firstOrder: "15 May 2023", ltv: 11240000, cohort: "FY23 Q1", repeat: true },
  { name: "Flipkart Marketplace", channel: "Marketplace", revenue: 1980000, orders: 187, aov: 10588, lastOrder: "29 Mar 2026", firstOrder: "02 Jun 2024", ltv: 4210000, cohort: "FY24 Q2", repeat: true },
  { name: "Website D2C (rikoskin.com)", channel: "D2C", revenue: 3220000, orders: 821, aov: 3922, lastOrder: "31 Mar 2026", firstOrder: "01 Apr 2023", ltv: 9830000, cohort: "FY23 Q1", repeat: true },
  { name: "Paytm Mall (One97)", channel: "Marketplace", revenue: 890000, orders: 62, aov: 14354, lastOrder: "20 Feb 2026", firstOrder: "10 Jan 2025", ltv: 1240000, cohort: "FY24 Q4", repeat: true },
  { name: "LLC Olimpiya", channel: "B2B Offline", revenue: 452000, orders: 8, aov: 56500, lastOrder: "14 Jan 2026", firstOrder: "18 Feb 2024", ltv: 890000, cohort: "FY23 Q4", repeat: false },
  { name: "Meesho Seller", channel: "Marketplace", revenue: 385000, orders: 45, aov: 8555, lastOrder: "22 Mar 2026", firstOrder: "08 Aug 2025", ltv: 420000, cohort: "FY25 Q2", repeat: true },
  { name: "JioMart (Reliance Retail)", channel: "Marketplace", revenue: 285000, orders: 31, aov: 9194, lastOrder: "12 Mar 2026", firstOrder: "19 Nov 2025", ltv: 310000, cohort: "FY25 Q3", repeat: true },
  { name: "Ajio (Reliance)", channel: "Marketplace", revenue: 142000, orders: 18, aov: 7888, lastOrder: "05 Mar 2026", firstOrder: "12 Feb 2026", ltv: 142000, cohort: "FY25 Q4", repeat: false },
  { name: "Scale Global Debtors", channel: "B2B Offline", revenue: 270000, orders: 4, aov: 67500, lastOrder: "28 Jan 2026", firstOrder: "14 Oct 2024", ltv: 650000, cohort: "FY24 Q3", repeat: false },
];

/* Cohort retention — customers acquired in each quarter, % still active */
export const COHORT_RETENTION = [
  { cohort: "FY23 Q1", acquired: 142, retention: [100, 68, 52, 41, 35, 28, 24, 21] }, // 8 quarters
  { cohort: "FY23 Q2", acquired: 98, retention: [100, 72, 54, 43, 36, 30, 26] },
  { cohort: "FY23 Q3", acquired: 167, retention: [100, 75, 58, 48, 39, 32] },
  { cohort: "FY23 Q4", acquired: 215, retention: [100, 78, 61, 50, 41] },
  { cohort: "FY24 Q1", acquired: 289, retention: [100, 80, 63, 52] },
  { cohort: "FY24 Q2", acquired: 312, retention: [100, 82, 65] },
  { cohort: "FY24 Q3", acquired: 401, retention: [100, 78] },
  { cohort: "FY24 Q4", acquired: 356, retention: [100] },
];

/* AOV trend by month */
export const AOV_TREND = [
  { month: "Apr", aov: 8200 },
  { month: "May", aov: 8450 },
  { month: "Jun", aov: 7980 },
  { month: "Jul", aov: 8120 },
  { month: "Aug", aov: 7650 },
  { month: "Sep", aov: 7420 },
  { month: "Oct", aov: 7180 },
  { month: "Nov", aov: 7640 },
  { month: "Dec", aov: 8820 },
  { month: "Jan", aov: 9240 },
  { month: "Feb", aov: 8980 },
  { month: "Mar", aov: 9420 },
];

/* ============================================================
   RETURNS / CREDIT NOTES — item 11
   (Bandra Soap has ₹1.62 Cr in returns = 17.5% of gross)
   ============================================================ */

export const RETURNS_SUMMARY = {
  totalReturns: 16226404, // 1.62 Cr
  grossSales: 108750204, // 10.87 Cr
  returnRate: 14.9, // % of gross
  returnCount: 847,
  avgReturnValue: 19153,
  trendDirection: "up" as const,
  trendPct: 8.3,
};

/* Returns grouped by sales ledger (channel = ledger name in Tally).
 * Source: credit notes GROUP BY sales ledger vs sales vouchers GROUP BY sales ledger.
 * No reason/category field — Tally credit-note narration is free text, not structured. */
export const RETURNS_BY_CHANNEL = [
  { channel: "Amazon", returns: 7420000, sales: 22800000, rate: 32.5, count: 298 },
  { channel: "Flipkart", returns: 3180000, sales: 19800000, rate: 16.1, count: 187 },
  { channel: "Nykaa", returns: 2850000, sales: 32400000, rate: 8.8, count: 142 },
  { channel: "Website D2C", returns: 1820000, sales: 32200000, rate: 5.7, count: 184 },
  { channel: "Meesho", returns: 620000, sales: 3850000, rate: 16.1, count: 31 },
  { channel: "Others", returns: 336404, sales: 7702204, rate: 4.4, count: 5 },
];

export const TOP_RETURNED_SKUS = [
  { sku: "SKU-004", name: "100 GM BROWN GLASS JAR", returns: 184, rate: 38.2, loss: 920000 },
  { sku: "SKU-005", name: "100 GM CHINA SURAH K TOAN", returns: 142, rate: 28.9, loss: 710000 },
  { sku: "SKU-007", name: "Niacinamide Serum 30ml", returns: 89, rate: 12.4, loss: 534000 },
  { sku: "SKU-006", name: "150 Gm Riko Jar New Tube", returns: 76, rate: 8.1, loss: 456000 },
  { sku: "SKU-001", name: "100 Gm Riko Jar", returns: 54, rate: 4.2, loss: 324000 },
];

/* Top SKUs by revenue — GROUP BY stock_item on sales line items, SUM(amount) DESC.
 * avgSalesRate / avgCostRate come from Tally stock master's Last Sale Rate / Last
 * Purchase Rate (both standard fields). marginPct = (sales-cost)/sales. */
export const TOP_SKUS_BY_REVENUE = [
  { sku: "SKU-001", name: "100 Gm Riko Jar",                 hsn: "33079090", qty: 14820, revenue: 18680000, avgSalesRate: 1260, avgCostRate: 742, marginPct: 41.1 },
  { sku: "SKU-006", name: "150 Gm Riko Jar New Tube",        hsn: "33079090", qty:  9140, revenue: 15640000, avgSalesRate: 1711, avgCostRate: 974, marginPct: 43.1 },
  { sku: "SKU-007", name: "Niacinamide Serum 30ml",          hsn: "33049990", qty:  7180, revenue: 14360000, avgSalesRate: 2000, avgCostRate: 1120, marginPct: 44.0 },
  { sku: "SKU-010", name: "Sunscreen SPF50 60ml",            hsn: "33049990", qty:  8420, revenue: 12630000, avgSalesRate: 1500, avgCostRate: 780, marginPct: 48.0 },
  { sku: "SKU-008", name: "Vitamin C Face Wash 100ml",       hsn: "34022090", qty:  9840, revenue:  9840000, avgSalesRate: 1000, avgCostRate: 540, marginPct: 46.0 },
  { sku: "SKU-005", name: "100 GM CHINA SURAH K TOAN Paste", hsn: "33079090", qty:  4920, revenue:  7380000, avgSalesRate: 1500, avgCostRate: 1080, marginPct: 28.0 },
  { sku: "SKU-004", name: "100 GM BROWN GLASS JAR",          hsn: "3923",     qty:  4820, revenue:  6270000, avgSalesRate: 1300, avgCostRate: 1092, marginPct: 16.0 },
  { sku: "SKU-009", name: "Retinol Night Cream 50g",         hsn: "33049990", qty:  3160, revenue:  4740000, avgSalesRate: 1500, avgCostRate: 720, marginPct: 52.0 },
  { sku: "SKU-003", name: "100 Gm Riko Jar - SF",            hsn: "33079090", qty:  2840, revenue:  2410000, avgSalesRate:  849, avgCostRate: 580, marginPct: 31.7 },
  { sku: "SKU-002", name: "100 Gm Riko Jar Cap",             hsn: "3923",     qty:  2560, revenue:   573000, avgSalesRate:  224, avgCostRate: 170, marginPct: 24.1 },
];

/* Monthly revenue for prior FY (FY24) — used for YoY overlay on the revenue chart.
 * Source: SUM(sales vouchers) GROUP BY month on the prior FY ledger. R.fy24 is the
 * total; this is the month-by-month distribution. Apr..Mar order matches R.ms. */
export const R_FY24_MS = [
  1_420_000, 1_580_000, 1_320_000, 1_190_000, 1_680_000, 1_880_000,
  2_120_000, 1_940_000, 1_620_000, 1_490_000, 1_640_000, 1_720_027,
];

/* Customer concentration ladder — top N / total. Source: TOP_CUSTOMERS sorted. */
export const CUSTOMER_CONCENTRATION = [
  { bucket: "Top 1",  pct: 23.7, revenue: 3240000 },
  { bucket: "Top 3",  pct: 67.8, revenue: 9310000 },
  { bucket: "Top 5",  pct: 85.2, revenue: 11700000 },
  { bucket: "Top 10", pct: 98.9, revenue: 13714000 },
];

/* ============================================================
   CASH FLOW FORECAST — item 9
   ============================================================ */

export const CASH_FORECAST_WEEKS = [
  { week: "W1 (Apr 18-24)", inflow: 320000, outflow: 580000, net: -260000, endBalance: 299740 },
  { week: "W2 (Apr 25-May 1)", inflow: 450000, outflow: 420000, net: 30000, endBalance: 329740 },
  { week: "W3 (May 2-8)", inflow: 380000, outflow: 650000, net: -270000, endBalance: 59740 },
  { week: "W4 (May 9-15)", inflow: 420000, outflow: 480000, net: -60000, endBalance: -260, alert: "Cash negative" },
  { week: "W5 (May 16-22)", inflow: 380000, outflow: 520000, net: -140000, endBalance: -140260, alert: "Deepening deficit" },
  { week: "W6 (May 23-29)", inflow: 410000, outflow: 580000, net: -170000, endBalance: -310260, alert: "Critical" },
];

export const CASH_FORECAST_SCENARIOS = [
  { label: "Base case", endCash30d: 59740, runwayDays: 9, color: "var(--yellow)" },
  { label: "If Nykaa pays ₹12.6L", endCash30d: 1319740, runwayDays: 68, color: "var(--green)" },
  { label: "If GST refund ₹4.6L lands", endCash30d: 519740, runwayDays: 28, color: "var(--blue)" },
  { label: "If marketing cut 30%", endCash30d: 759740, runwayDays: 41, color: "var(--green)" },
  { label: "Worst case (all delays)", endCash30d: -420260, runwayDays: 0, color: "var(--red)" },
];

/* ============================================================
   DEAD STOCK — item 8
   ============================================================ */

export const DEAD_STOCK = [
  { sku: "SKU-010", name: "100 GM CHINA SURAH K TOAN (old)", qty: 452, value: 1130000, lastSold: "2 years ago", category: "Discontinued", recommendation: "Liquidate at 40% off" },
  { sku: "SKU-015", name: "Peel-off Mask 50g", qty: 289, value: 434000, lastSold: "8 months ago", category: "Slow moving", recommendation: "Bundle with fast movers" },
  { sku: "SKU-004", name: "100 GM BROWN GLASS JAR", qty: 186, value: 372000, lastSold: "6 months ago", category: "Slow moving", recommendation: "Return to supplier if possible" },
  { sku: "SKU-022", name: "Glow Cream 30g (FY23 batch)", qty: 124, value: 248000, lastSold: "14 months ago", category: "Expiring soon", recommendation: "Discount 50% before 30 Jun" },
  { sku: "SKU-028", name: "Herbal Toner 100ml", qty: 156, value: 195000, lastSold: "5 months ago", category: "Slow moving", recommendation: "Review pricing" },
  { sku: "SKU-041", name: "Face Wash Duo Pack", qty: 98, value: 147000, lastSold: "7 months ago", category: "Slow moving", recommendation: "Run bundle promo" },
];

export const DEAD_STOCK_SUMMARY = {
  totalSkus: 47,
  totalValue: 3420000, // 34.2L
  pctOfInventory: 44.4,
  avgAge: 9.2, // months
  categoryBreakdown: [
    { category: "Discontinued", count: 12, value: 1620000 },
    { category: "Slow moving", count: 24, value: 1280000 },
    { category: "Expiring soon", count: 11, value: 520000 },
  ],
};

/* ============================================================
   TDS WORKINGS — item 16
   ============================================================ */

export const TDS_SECTIONS = [
  { section: "194Q", desc: "Purchase of goods (>50L/vendor)", transactions: 14, liability: 182400, rate: 0.1, period: "March 2026" },
  { section: "194J", desc: "Professional / technical fees", transactions: 28, liability: 96800, rate: 10, period: "March 2026" },
  { section: "194C", desc: "Contractor payments", transactions: 45, liability: 54200, rate: 2, period: "March 2026" },
  { section: "192", desc: "Salary TDS", transactions: 12, liability: 148600, rate: 0, period: "March 2026" },
  { section: "194I", desc: "Rent payment", transactions: 3, liability: 24000, rate: 10, period: "March 2026" },
  { section: "194H", desc: "Commission / brokerage", transactions: 8, liability: 18500, rate: 5, period: "March 2026" },
];

/** Accurate CBDT deadlines per Income Tax Act, Rule 30 (TDS payment)
 *  and Rule 31A (TDS returns). Reference: CBDT notifications + Rule 31.
 *
 *  Rule 30 — TDS payment:
 *    • Normal months:  7th of following month
 *    • March TDS:      30 April (special deadline)
 *  Rule 31A — Quarterly returns (Form 24Q salary + 26Q non-salary):
 *    • Q1 Apr-Jun:  31 July
 *    • Q2 Jul-Sep:  31 October
 *    • Q3 Oct-Dec:  31 January
 *    • Q4 Jan-Mar:  31 May
 *  Rule 31 — Certificates:
 *    • Form 16 (salary):     15 June of AY
 *    • Form 16A (non-salary): 15 days after each Q's return deadline
 *                             (so Q4 Form 16A = 15 June as well)
 */
export const TDS_UPCOMING = {
  // Most urgent: March TDS payment — Apr 30 (Rule 30 special March deadline)
  marchDepositDueDate: "30 Apr 2026",
  marchDepositAmount: 524500,
  // Next monthly: April TDS payment — May 7 (normal rule)
  aprilDepositDueDate: "7 May 2026",
  aprilDepositAmount: 198400,
  // Q4 FY25-26 return — 31 May 2026 (Rule 31A)
  quarterlyReturnDueDate: "31 May 2026",
  // Form 16 (salary) + Form 16A (Q4 non-salary) — both 15 June
  form16DueDate: "15 Jun 2026",
};

export const TDS_DEDUCTEES = [
  { name: "Priya Sharma (Manager)", pan: "ABCPS1234D", section: "192", amount: 42500, tdsRate: 15, tdsAmount: 6375 },
  { name: "Sunil Shah (Accounts)", pan: "EFGPS5678E", section: "192", amount: 38000, tdsRate: 10, tdsAmount: 3800 },
  { name: "Digital Lab Consultants", pan: "AAACD1111L", section: "194J", amount: 120000, tdsRate: 10, tdsAmount: 12000 },
  { name: "Kiran Labels & Stickers", pan: "AAACK7777K", section: "194C", amount: 98500, tdsRate: 2, tdsAmount: 1970 },
  { name: "Office Landlord (Ajay Mehta)", pan: "AJYPM4321M", section: "194I", amount: 80000, tdsRate: 10, tdsAmount: 8000 },
];

/* ============================================================
   BANK RECONCILIATION — item 17
   ============================================================ */

export const BANK_ACCOUNTS = [
  { id: "hdfc-oca", bank: "HDFC Bank", accountNumber: "XXXXXX7845", type: "Current", balance: 412500, lastReconciled: "31 Mar 2026", status: "reconciled" as const, statementDate: "17 Apr 2026" },
  { id: "icici-oca", bank: "ICICI Bank", accountNumber: "XXXXXX2201", type: "Current", balance: 147240, lastReconciled: "31 Mar 2026", status: "pending" as const, statementDate: "17 Apr 2026", mismatchCount: 8 },
  { id: "sbi-od", bank: "SBI", accountNumber: "XXXXXX9912", type: "OD/CC", balance: -816420, lastReconciled: "28 Feb 2026", status: "pending" as const, statementDate: "17 Apr 2026", mismatchCount: 14 },
  { id: "kotak-savings", bank: "Kotak Mahindra", accountNumber: "XXXXXX4455", type: "Savings", balance: 23800, lastReconciled: "31 Mar 2026", status: "reconciled" as const, statementDate: "17 Apr 2026" },
];

export const BANK_RECON_LINES = [
  { id: "l1", date: "12 Apr 2026", description: "RAZORPAY SETTLEMENT", bankAmount: 184500, tallyAmount: 184500, status: "matched" as const },
  { id: "l2", date: "12 Apr 2026", description: "NEFT-NYKAA-RETAIL-INV4412", bankAmount: 125000, tallyAmount: null, status: "missing_tally" as const, suggestion: "Record as receipt from Nykaa E-Retail" },
  { id: "l3", date: "11 Apr 2026", description: "CHQ-PAYMENT-KIRAN-LABELS", bankAmount: -48200, tallyAmount: -48200, status: "matched" as const },
  { id: "l4", date: "10 Apr 2026", description: "UPI-CRED-TECH-3442", bankAmount: -12500, tallyAmount: null, status: "missing_tally" as const, suggestion: "Record as CRED card payment" },
  { id: "l5", date: "09 Apr 2026", description: "NEFT-SHIPROCKET", bankAmount: -89000, tallyAmount: -82000, status: "mismatch" as const, diff: -7000, suggestion: "₹7,000 diff — check invoice SR-2301" },
  { id: "l6", date: "08 Apr 2026", description: "BANK CHARGES - SMS", bankAmount: -236, tallyAmount: null, status: "missing_tally" as const, suggestion: "Record as bank charges" },
  { id: "l7", date: "08 Apr 2026", description: "INTEREST CREDITED", bankAmount: 1420, tallyAmount: null, status: "missing_tally" as const, suggestion: "Record as interest income" },
  { id: "l8", date: "07 Apr 2026", description: "IMPS-AMAZON-SELLER", bankAmount: 85200, tallyAmount: 85200, status: "matched" as const },
];

export const BANK_RECON_SUMMARY = {
  openingBalanceBank: 486200,
  openingBalanceTally: 486200,
  closingBalanceBank: 147240,
  closingBalanceTally: 162740,
  difference: 15500,
  matchedCount: 42,
  mismatchCount: 3,
  missingInTally: 8,
  missingInBank: 0,
};

/* ============================================================
   PENDING INVITES — item 13
   ============================================================ */
export const PENDING_INVITE_EXPIRY_DAYS = 7;

/* ============================================================
   GST API DATASETS — structured to mirror the consented GST API's
   output sheets so the mock → real swap is a one-line change later.
   Sheet refs are from "Consented GST Advance Consolidated Excel":
     • Cyclic Transactions sheet → CYCLIC_TRANSACTIONS
     • Related Party Sales / Purchases → RELATED_PARTY_*
     • Comparison Sheet (Recurring Revenue %) → RECURRING_REVENUE
     • HSN-wise Sales → HSN_WISE_SALES
     • State-wise Sales → STATE_WISE_SALES
     • Compliance sheet (filing delay days) → FILING_DELAYS
   ============================================================ */

/** Parties that appear as BOTH customer AND supplier in the same FY.
 *  Flagged by the API as potential round-tripping — always worth a CA's
 *  review. Ratio = min(sales,purchases) / max(sales,purchases). */
export const CYCLIC_TRANSACTIONS = [
  {
    partyName: "Patel Traders Pvt Ltd",
    pan: "AABCP1234R",
    gstin: "29AABCP1234R1Z8",
    totalSales: 4520000,
    totalPurchases: 3180000,
    cycleRatio: 0.70,
    severity: "high" as const,
    flag: "Purchases are 70% of sales — investigate",
  },
  {
    partyName: "Mumbai Packaging Ltd",
    pan: "AACCM5555P",
    gstin: "27AACCM5555P1Z2",
    totalSales: 2850000,
    totalPurchases: 640000,
    cycleRatio: 0.22,
    severity: "medium" as const,
    flag: "Material cyclic volume",
  },
  {
    partyName: "Shiprocket Logistics",
    pan: "AAGCS5867P",
    gstin: "07AAGCS5867P1Z9",
    totalSales: 180000,
    totalPurchases: 1540000,
    cycleRatio: 0.12,
    severity: "low" as const,
    flag: "Freight provider; reverse charge likely",
  },
];

/** Transactions flagged as related-party (same group / sister concern /
 *  shared directors). Section 40A(2) disallowance risk + transfer
 *  pricing scrutiny. */
export const RELATED_PARTY_SALES = [
  {
    partyName: "Bandra Soap Exports (sister concern)",
    pan: "AAECB9998R",
    gstin: "27AAECB9998R1Z5",
    relationship: "Common directors",
    taxableValue: 2500000,
    invoiceValue: 2950000,
    invoiceCount: 18,
    flagged: true,
  },
  {
    partyName: "RIKO Cosmetics Pvt Ltd (group)",
    pan: "AABCR7788K",
    gstin: "27AABCR7788K1Z3",
    relationship: "Common ownership > 20%",
    taxableValue: 1180000,
    invoiceValue: 1392400,
    invoiceCount: 12,
    flagged: true,
  },
];

export const RELATED_PARTY_PURCHASES = [
  {
    partyName: "Patel Raw Materials Ltd (director-owned)",
    pan: "AACCP4432N",
    gstin: "27AACCP4432N1Z9",
    relationship: "Director also holds 30% of this party",
    taxableValue: 3640000,
    invoiceValue: 4295200,
    invoiceCount: 42,
    flagged: true,
  },
];

/** Recurring revenue = revenue from PANs that bought in >= 2 months
 *  across the FY. Higher % = stickier business. This is a quality
 *  metric CAs and investors both care about. */
export const RECURRING_REVENUE = {
  fy: "FY 2024-25",
  recurringRevenue: 78744125,
  totalRevenue: 92523800,
  recurringPct: 85.1,
  recurringPartyCount: 147,
  totalCustomerCount: 294,
  newCustomerCount: 87,
  lostCustomerCount: 61,
  // Per-month split: how much of that month's revenue came from repeat vs new customers
  monthly: [
    { month: "Apr", newPct: 32, repeatPct: 68 },
    { month: "May", newPct: 18, repeatPct: 82 },
    { month: "Jun", newPct: 22, repeatPct: 78 },
    { month: "Jul", newPct: 15, repeatPct: 85 },
    { month: "Aug", newPct: 12, repeatPct: 88 },
    { month: "Sep", newPct: 11, repeatPct: 89 },
    { month: "Oct", newPct: 14, repeatPct: 86 },
    { month: "Nov", newPct: 9, repeatPct: 91 },
    { month: "Dec", newPct: 8, repeatPct: 92 },
    { month: "Jan", newPct: 10, repeatPct: 90 },
    { month: "Feb", newPct: 12, repeatPct: 88 },
    { month: "Mar", newPct: 13, repeatPct: 87 },
  ],
};

/** HSN-wise sales — each product/service code with volume + rate.
 *  GSTR-1 Table 12 requires this summary for businesses > ₹5Cr turnover. */
export const HSN_WISE_SALES = [
  { hsn: "33059011", particulars: "Hair oil preparations", invoiceCount: 1245, taxableValue: 34200000, tax: 6156000, invoiceValue: 40356000, avgRate: 18 },
  { hsn: "34022090", particulars: "Organic surface-active agents (face wash)", invoiceCount: 892, taxableValue: 18500000, tax: 3330000, invoiceValue: 21830000, avgRate: 18 },
  { hsn: "33049990", particulars: "Beauty / make-up preparations (serums)", invoiceCount: 648, taxableValue: 14800000, tax: 2664000, invoiceValue: 17464000, avgRate: 18 },
  { hsn: "33051090", particulars: "Shampoos n.e.s.", invoiceCount: 324, taxableValue: 9800000, tax: 1764000, invoiceValue: 11564000, avgRate: 18 },
  { hsn: "33079090", particulars: "Other perfumery / toilet preparations", invoiceCount: 198, taxableValue: 6300000, tax: 1134000, invoiceValue: 7434000, avgRate: 18 },
  { hsn: "34011900", particulars: "Soaps (bar, organic)", invoiceCount: 156, taxableValue: 3900000, tax: 702000, invoiceValue: 4602000, avgRate: 18 },
  { hsn: "3923", particulars: "Plastic packaging (resale)", invoiceCount: 48, taxableValue: 950000, tax: 171000, invoiceValue: 1121000, avgRate: 18 },
  { hsn: "9983", particulars: "Other professional / technical services", invoiceCount: 24, taxableValue: 280000, tax: 50400, invoiceValue: 330400, avgRate: 18 },
];

/** State-wise sales — invoices to parties in each state code.
 *  29 states + 7 UTs but we only carry the ones with material volume. */
export const STATE_WISE_SALES = [
  { stateCode: "27", state: "Maharashtra", invoiceCount: 428, taxableValue: 22500000, tax: 4050000, invoiceValue: 26550000 },
  { stateCode: "29", state: "Karnataka", invoiceCount: 312, taxableValue: 14200000, tax: 2556000, invoiceValue: 16756000 },
  { stateCode: "07", state: "Delhi", invoiceCount: 198, taxableValue: 9800000, tax: 1764000, invoiceValue: 11564000 },
  { stateCode: "09", state: "Uttar Pradesh", invoiceCount: 178, taxableValue: 8400000, tax: 1512000, invoiceValue: 9912000 },
  { stateCode: "06", state: "Haryana", invoiceCount: 148, taxableValue: 6900000, tax: 1242000, invoiceValue: 8142000 },
  { stateCode: "33", state: "Tamil Nadu", invoiceCount: 132, taxableValue: 6200000, tax: 1116000, invoiceValue: 7316000 },
  { stateCode: "24", state: "Gujarat", invoiceCount: 116, taxableValue: 5400000, tax: 972000, invoiceValue: 6372000 },
  { stateCode: "36", state: "Telangana", invoiceCount: 98, taxableValue: 4500000, tax: 810000, invoiceValue: 5310000 },
  { stateCode: "19", state: "West Bengal", invoiceCount: 92, taxableValue: 4100000, tax: 738000, invoiceValue: 4838000 },
  { stateCode: "32", state: "Kerala", invoiceCount: 64, taxableValue: 2800000, tax: 504000, invoiceValue: 3304000 },
  { stateCode: "08", state: "Rajasthan", invoiceCount: 58, taxableValue: 2400000, tax: 432000, invoiceValue: 2832000 },
  { stateCode: "23", state: "Madhya Pradesh", invoiceCount: 42, taxableValue: 1800000, tax: 324000, invoiceValue: 2124000 },
  { stateCode: "03", state: "Punjab", invoiceCount: 38, taxableValue: 1600000, tax: 288000, invoiceValue: 1888000 },
  { stateCode: "30", state: "Goa", invoiceCount: 22, taxableValue: 850000, tax: 153000, invoiceValue: 1003000 },
];

/** Filing delay matrix — 24 months × 2 return types. Zero = on time,
 *  positive = days late. Source: Compliance sheet in the API output. */
export const FILING_DELAYS = {
  months: [
    "Apr-24", "May-24", "Jun-24", "Jul-24", "Aug-24", "Sep-24",
    "Oct-24", "Nov-24", "Dec-24", "Jan-25", "Feb-25", "Mar-25",
    "Apr-25", "May-25", "Jun-25", "Jul-25", "Aug-25", "Sep-25",
    "Oct-25", "Nov-25", "Dec-25", "Jan-26", "Feb-26", "Mar-26",
  ],
  returnTypes: ["GSTR-1", "GSTR-3B"] as const,
  // [row = return type][col = month]
  // Months April 2024 → March 2026. 0 = on time. Recent months show
  // some slippage consistent with the company being under cash pressure.
  delayDays: [
    // GSTR-1: 11th of following month
    [0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 3, 0, 1, 0, 0],
    // GSTR-3B: 20th of following month
    [0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 1, 0, 0, 0, 0, 3, 0, 0, 4, 2, 0, 1, 0],
  ],
};

/** Derived stats used for GST Health scoring. */
export const FILING_STATS = {
  totalMonthsTracked: 48, // 24 months × 2 returns
  onTimeMonths: FILING_DELAYS.delayDays
    .flat()
    .filter((d) => d === 0).length,
  missedDeadlines: FILING_DELAYS.delayDays.flat().filter((d) => d > 7).length,
  avgDelayWhenLate:
    (() => {
      const late = FILING_DELAYS.delayDays.flat().filter((d) => d > 0);
      return late.length
        ? late.reduce((s, d) => s + d, 0) / late.length
        : 0;
    })(),
  maxStreakMonths: 18, // longest on-time streak in window
};

/* ============================================================
   TALLY WRITE-BACK (Phase 1 UX) — entries, approval workflow,
   and OCR extraction. Everything here is mock data for the demo;
   backend + real Tally XML posting is Phase 2.
   ============================================================ */

export type EntryType =
  | "sales"
  | "purchase"
  | "receipt"
  | "payment"
  | "contra"
  | "journal"
  | "credit-note"
  | "debit-note"
  | "stock-journal"
  | "bank-recon"
  /* Addendum G — full Tally Prime catalog */
  | "physical-stock"
  | "material-in"
  | "material-out"
  | "delivery-note"
  | "receipt-note"
  | "rejection-in"
  | "rejection-out"
  | "sales-order"
  | "purchase-order"
  | "job-work-in-order"
  | "job-work-out-order"
  | "reversing-journal"
  | "memo";

export type EntryState =
  | "draft"
  | "pending" // awaiting approval
  | "approved" // approved, awaiting post
  | "posted" // successfully in Tally
  | "rejected";

export type EntrySource =
  | "chat"
  | "daybook"
  | "ocr"
  | "bank-recon"
  | "bulk";

export interface EntryHistoryItem {
  at: string; // ISO timestamp
  actor: string;
  actorRole: string;
  action: string; // "Created via chat" | "Submitted for approval" | "Approved" | ...
  note?: string;
}

export interface LedgerImpact {
  ledger: string;
  debit?: number;
  credit?: number;
}

export interface EntryItem {
  name: string;
  hsn?: string;
  qty: number;
  unit?: string;
  rate: number;
  amount: number;
}

export interface TaxComponents {
  cgst?: number;
  sgst?: number;
  igst?: number;
  cess?: number;
}

export interface Entry {
  id: string;
  type: EntryType;
  state: EntryState;
  amount: number; // Total invoice value incl. tax
  partyName: string;
  partyGstin?: string;
  particulars: string;
  createdBy: string;
  createdByRole: string;
  createdAt: string;
  source: EntrySource;
  date: string; // Voucher date (ISO)
  ledgerImpact: LedgerImpact[];
  items?: EntryItem[];
  taxComponents?: TaxComponents;

  // Lifecycle
  voucherNumber?: string; // assigned on post
  postedAt?: string;
  postedBy?: string;
  rejectionReason?: string;
  rejectedBy?: string;
  rejectedAt?: string;

  // Approval routing
  requiredApprover: "any" | "accounts" | "accounts-head" | "admin";
  history: EntryHistoryItem[];

  // OCR metadata (only if source=ocr)
  ocr?: {
    fileName: string;
    confidence: Record<string, number>; // per-field 0-1
    extractedAt: string;
  };
}

export const ENTRIES: Entry[] = [
  /* ── PENDING APPROVAL (approvers' queue) ─────────────────── */
  {
    id: "e101",
    type: "sales",
    state: "pending",
    amount: 1261337,
    partyName: "Nykaa E-Retail Pvt Ltd",
    partyGstin: "27AAACN6153K1Z5",
    particulars: "March settlement invoice",
    createdBy: "Yogesh Patel",
    createdByRole: "admin",
    createdAt: "2026-04-20T14:30:00+05:30",
    source: "chat",
    date: "2026-04-20",
    ledgerImpact: [
      { ledger: "Nykaa E-Retail (Debtors)", debit: 1261337 },
      { ledger: "Sales — Marketplace", credit: 1069777 },
      { ledger: "Output IGST 18%", credit: 191560 },
    ],
    items: [
      { name: "Riko Face Wash 100ml", hsn: "34022090", qty: 420, rate: 285, amount: 119700 },
      { name: "Riko Niacinamide Serum 30ml", hsn: "33049990", qty: 380, rate: 495, amount: 188100 },
      { name: "Riko SPF 50 Sunscreen 60ml", hsn: "33049990", qty: 260, rate: 640, amount: 166400 },
      { name: "Riko Hair Oil 200ml", hsn: "33059011", qty: 1250, rate: 476, amount: 595577 },
    ],
    taxComponents: { igst: 191560 },
    requiredApprover: "accounts-head",
    history: [
      { at: "2026-04-20T14:29:00+05:30", actor: "Yogesh Patel", actorRole: "admin", action: "Drafted via chat", note: "From: 'Create sales invoice to Nykaa for 12.6L'" },
      { at: "2026-04-20T14:30:00+05:30", actor: "Yogesh Patel", actorRole: "admin", action: "Submitted for approval" },
    ],
  },
  {
    id: "e102",
    type: "purchase",
    state: "pending",
    amount: 32100,
    partyName: "Shiprocket Logistics",
    partyGstin: "07AAGCS5867P1Z9",
    particulars: "Freight charges · Mar 2026 · last-mile delivery",
    createdBy: "Kavya Iyer",
    createdByRole: "junior-accounts",
    createdAt: "2026-04-20T12:15:00+05:30",
    source: "ocr",
    date: "2026-03-31",
    ledgerImpact: [
      { ledger: "Freight & Logistics", debit: 27203 },
      { ledger: "Input CGST 9%", debit: 2448.5 },
      { ledger: "Input SGST 9%", debit: 2448.5 },
      { ledger: "Shiprocket Logistics (Creditor)", credit: 32100 },
    ],
    taxComponents: { cgst: 2448.5, sgst: 2448.5 },
    requiredApprover: "accounts",
    history: [
      { at: "2026-04-20T12:10:00+05:30", actor: "Kavya Iyer", actorRole: "junior-accounts", action: "Uploaded bill · Shiprocket-SR-2301.pdf" },
      { at: "2026-04-20T12:12:00+05:30", actor: "Riko OCR", actorRole: "system", action: "Extracted 11 fields · 94% avg confidence" },
      { at: "2026-04-20T12:15:00+05:30", actor: "Kavya Iyer", actorRole: "junior-accounts", action: "Submitted for approval" },
    ],
    ocr: {
      fileName: "Shiprocket-SR-2301.pdf",
      confidence: {
        vendorName: 0.99, gstin: 0.99, invoiceNo: 0.98, date: 0.95,
        total: 0.99, cgst: 0.91, sgst: 0.91, lineItems: 0.87,
      },
      extractedAt: "2026-04-20T12:12:00+05:30",
    },
  },
  {
    id: "e103",
    type: "purchase",
    state: "pending",
    amount: 228186,
    partyName: "Amazon - Creations",
    partyGstin: "29AAHCA9099B1Z4",
    particulars: "Marketplace commission & fulfilment fees · Mar 2026",
    createdBy: "Kavya Iyer",
    createdByRole: "junior-accounts",
    createdAt: "2026-04-20T10:20:00+05:30",
    source: "ocr",
    date: "2026-03-28",
    ledgerImpact: [
      { ledger: "Channel Commission - Amazon", debit: 193378 },
      { ledger: "Input IGST 18%", debit: 34808 },
      { ledger: "Amazon - Creations (Creditor)", credit: 228186 },
    ],
    taxComponents: { igst: 34808 },
    requiredApprover: "accounts-head",
    history: [
      { at: "2026-04-20T10:18:00+05:30", actor: "Kavya Iyer", actorRole: "junior-accounts", action: "Uploaded bill · AMZ-9921.pdf" },
      { at: "2026-04-20T10:19:00+05:30", actor: "Riko OCR", actorRole: "system", action: "Extracted 14 fields · 96% avg confidence" },
      { at: "2026-04-20T10:20:00+05:30", actor: "Kavya Iyer", actorRole: "junior-accounts", action: "Submitted for approval" },
    ],
    ocr: {
      fileName: "AMZ-9921.pdf",
      confidence: { vendorName: 0.99, gstin: 0.99, invoiceNo: 0.99, date: 0.98, total: 0.99, igst: 0.97, lineItems: 0.92 },
      extractedAt: "2026-04-20T10:19:00+05:30",
    },
  },
  {
    id: "e104",
    type: "payment",
    state: "pending",
    amount: 45000,
    partyName: "Shiprocket Logistics",
    partyGstin: "07AAGCS5867P1Z9",
    particulars: "Advance for April freight",
    createdBy: "Kavya Iyer",
    createdByRole: "junior-accounts",
    createdAt: "2026-04-19T17:00:00+05:30",
    source: "daybook",
    date: "2026-04-19",
    ledgerImpact: [
      { ledger: "Shiprocket Logistics (Creditor)", debit: 45000 },
      { ledger: "HDFC Bank - Current A/c", credit: 45000 },
    ],
    requiredApprover: "accounts",
    history: [
      { at: "2026-04-19T16:58:00+05:30", actor: "Kavya Iyer", actorRole: "junior-accounts", action: "Drafted from Day Book" },
      { at: "2026-04-19T17:00:00+05:30", actor: "Kavya Iyer", actorRole: "junior-accounts", action: "Submitted for approval" },
    ],
  },
  {
    id: "e105",
    type: "receipt",
    state: "pending",
    amount: 89000,
    partyName: "Paytm Settlement (One97 Communications)",
    partyGstin: "07AAACT2727Q1ZV",
    particulars: "Daily settlement · 17 Apr 2026",
    createdBy: "Anjali Desai",
    createdByRole: "field-sales",
    createdAt: "2026-04-18T19:45:00+05:30",
    source: "bank-recon",
    date: "2026-04-17",
    ledgerImpact: [
      { ledger: "HDFC Bank - Current A/c", debit: 89000 },
      { ledger: "Paytm Settlement (Debtors)", credit: 89000 },
    ],
    requiredApprover: "any",
    history: [
      { at: "2026-04-18T19:42:00+05:30", actor: "Anjali Desai", actorRole: "field-sales", action: "Drafted from Bank Recon · matched unmatched bank credit" },
      { at: "2026-04-18T19:45:00+05:30", actor: "Anjali Desai", actorRole: "field-sales", action: "Submitted for approval" },
    ],
  },

  /* ── DRAFTS (creator still editing) ──────────────────────── */
  {
    id: "e110",
    type: "purchase",
    state: "draft",
    amount: 58400,
    partyName: "Mumbai Packaging Ltd",
    partyGstin: "27AAACM5555P1Z2",
    particulars: "Secondary packaging bulk order · April",
    createdBy: "Kavya Iyer",
    createdByRole: "junior-accounts",
    createdAt: "2026-04-20T15:30:00+05:30",
    source: "ocr",
    date: "2026-04-18",
    ledgerImpact: [
      { ledger: "Packaging Materials", debit: 49492 },
      { ledger: "Input CGST 9%", debit: 4454 },
      { ledger: "Input SGST 9%", debit: 4454 },
      { ledger: "Mumbai Packaging Ltd (Creditor)", credit: 58400 },
    ],
    taxComponents: { cgst: 4454, sgst: 4454 },
    requiredApprover: "accounts",
    history: [
      { at: "2026-04-20T15:25:00+05:30", actor: "Kavya Iyer", actorRole: "junior-accounts", action: "Uploaded bill · MPL-3301.pdf" },
      { at: "2026-04-20T15:28:00+05:30", actor: "Riko OCR", actorRole: "system", action: "Extracted 12 fields · 89% avg confidence · 2 fields need review" },
    ],
    ocr: {
      fileName: "MPL-3301.pdf",
      confidence: { vendorName: 0.98, gstin: 0.97, invoiceNo: 0.92, date: 0.78, total: 0.99, cgst: 0.85, sgst: 0.85, lineItems: 0.72 },
      extractedAt: "2026-04-20T15:28:00+05:30",
    },
  },
  {
    id: "e111",
    type: "sales",
    state: "draft",
    amount: 342100,
    partyName: "Website D2C (rikoskin.com)",
    particulars: "Website orders · 19 Apr batch",
    createdBy: "Rahul Mehta",
    createdByRole: "sales",
    createdAt: "2026-04-20T11:00:00+05:30",
    source: "daybook",
    date: "2026-04-19",
    ledgerImpact: [
      { ledger: "Website Debtors (Razorpay)", debit: 342100 },
      { ledger: "Sales — D2C", credit: 290000 },
      { ledger: "Output CGST 9%", credit: 26100 },
      { ledger: "Output SGST 9%", credit: 26100 },
    ],
    taxComponents: { cgst: 26100, sgst: 26100 },
    requiredApprover: "accounts",
    history: [
      { at: "2026-04-20T11:00:00+05:30", actor: "Rahul Mehta", actorRole: "sales", action: "Drafted from Day Book" },
    ],
  },

  /* ── POSTED (successfully in Tally) ───────────────────────── */
  {
    id: "e120",
    type: "sales",
    state: "posted",
    amount: 198500,
    partyName: "Nykaa Marketplace",
    partyGstin: "27AADCN7487G1ZF",
    particulars: "Nykaa marketplace · Mar settlement",
    createdBy: "Priya Sharma",
    createdByRole: "manager",
    createdAt: "2026-04-18T09:30:00+05:30",
    source: "chat",
    date: "2026-04-17",
    ledgerImpact: [
      { ledger: "Nykaa Marketplace (Debtors)", debit: 198500 },
      { ledger: "Sales — Marketplace", credit: 168220 },
      { ledger: "Output IGST 18%", credit: 30280 },
    ],
    taxComponents: { igst: 30280 },
    voucherNumber: "VCH/2026-27/0142",
    postedAt: "2026-04-18T10:15:00+05:30",
    postedBy: "Priya Sharma",
    requiredApprover: "accounts",
    history: [
      { at: "2026-04-18T09:25:00+05:30", actor: "Priya Sharma", actorRole: "manager", action: "Drafted via chat" },
      { at: "2026-04-18T09:30:00+05:30", actor: "Priya Sharma", actorRole: "manager", action: "Posted directly (manager auth · sales voucher)" },
      { at: "2026-04-18T10:15:00+05:30", actor: "Riko → Tally", actorRole: "system", action: "Voucher accepted by Tally · VCH/2026-27/0142" },
    ],
  },
  {
    id: "e121",
    type: "receipt",
    state: "posted",
    amount: 125000,
    partyName: "Nykaa E-Retail Pvt Ltd",
    partyGstin: "27AAACN6153K1Z5",
    particulars: "Part payment · against Feb 2026 invoices",
    createdBy: "Nikhil Kumar",
    createdByRole: "accounts",
    createdAt: "2026-04-17T14:20:00+05:30",
    source: "bank-recon",
    date: "2026-04-17",
    ledgerImpact: [
      { ledger: "HDFC Bank - Current A/c", debit: 125000 },
      { ledger: "Nykaa E-Retail (Debtors)", credit: 125000 },
    ],
    voucherNumber: "VCH/2026-27/0138",
    postedAt: "2026-04-17T14:45:00+05:30",
    postedBy: "Sunil Shah",
    requiredApprover: "accounts",
    history: [
      { at: "2026-04-17T14:15:00+05:30", actor: "Nikhil Kumar", actorRole: "accounts", action: "Drafted from Bank Recon" },
      { at: "2026-04-17T14:20:00+05:30", actor: "Nikhil Kumar", actorRole: "accounts", action: "Submitted for approval" },
      { at: "2026-04-17T14:32:00+05:30", actor: "Sunil Shah", actorRole: "accounts-head", action: "Approved" },
      { at: "2026-04-17T14:40:00+05:30", actor: "Sunil Shah", actorRole: "accounts-head", action: "Posted to Tally" },
      { at: "2026-04-17T14:45:00+05:30", actor: "Riko → Tally", actorRole: "system", action: "Voucher accepted · VCH/2026-27/0138" },
    ],
  },
  {
    id: "e122",
    type: "purchase",
    state: "posted",
    amount: 163988,
    partyName: "GOOGLE INDIA PVT LTD",
    partyGstin: "29AACCG0527D1Z8",
    particulars: "Google Ads · Mar 2026",
    createdBy: "Kavya Iyer",
    createdByRole: "junior-accounts",
    createdAt: "2026-04-16T11:00:00+05:30",
    source: "ocr",
    date: "2026-03-30",
    ledgerImpact: [
      { ledger: "Advertising Expenses", debit: 139 * 1000 },
      { ledger: "Input IGST 18%", debit: 25000 },
      { ledger: "GOOGLE INDIA PVT LTD (Creditor)", credit: 163988 },
    ],
    taxComponents: { igst: 25000 },
    voucherNumber: "VCH/2026-27/0131",
    postedAt: "2026-04-16T12:30:00+05:30",
    postedBy: "Nikhil Kumar",
    requiredApprover: "accounts-head",
    history: [
      { at: "2026-04-16T10:50:00+05:30", actor: "Kavya Iyer", actorRole: "junior-accounts", action: "Uploaded bill · Google-G-4412.pdf" },
      { at: "2026-04-16T10:55:00+05:30", actor: "Riko OCR", actorRole: "system", action: "Extracted 10 fields · 98% avg confidence" },
      { at: "2026-04-16T11:00:00+05:30", actor: "Kavya Iyer", actorRole: "junior-accounts", action: "Submitted for approval" },
      { at: "2026-04-16T12:15:00+05:30", actor: "Sunil Shah", actorRole: "accounts-head", action: "Approved" },
      { at: "2026-04-16T12:25:00+05:30", actor: "Nikhil Kumar", actorRole: "accounts", action: "Posted to Tally" },
      { at: "2026-04-16T12:30:00+05:30", actor: "Riko → Tally", actorRole: "system", action: "Voucher accepted · VCH/2026-27/0131" },
    ],
  },
  {
    id: "e123",
    type: "journal",
    state: "posted",
    amount: 3400,
    partyName: "—",
    particulars: "Depreciation entry · Q4 FY25-26 · straight-line",
    createdBy: "Sunil Shah",
    createdByRole: "accounts-head",
    createdAt: "2026-03-31T18:00:00+05:30",
    source: "chat",
    date: "2026-03-31",
    ledgerImpact: [
      { ledger: "Depreciation", debit: 3400 },
      { ledger: "Accumulated Depreciation - Office Eqmt", credit: 3400 },
    ],
    voucherNumber: "VCH/2025-26/0398",
    postedAt: "2026-03-31T18:05:00+05:30",
    postedBy: "Sunil Shah",
    requiredApprover: "admin",
    history: [
      { at: "2026-03-31T17:55:00+05:30", actor: "Sunil Shah", actorRole: "accounts-head", action: "Drafted via chat" },
      { at: "2026-03-31T18:00:00+05:30", actor: "Sunil Shah", actorRole: "accounts-head", action: "Posted directly (override · year-end close)" },
      { at: "2026-03-31T18:05:00+05:30", actor: "Riko → Tally", actorRole: "system", action: "Voucher accepted · VCH/2025-26/0398" },
    ],
  },

  /* ── REJECTED ─────────────────────────────────────────────── */
  {
    id: "e130",
    type: "purchase",
    state: "rejected",
    amount: 128600,
    partyName: "Unknown Vendor",
    particulars: "Unverified invoice · no matching PO",
    createdBy: "Kavya Iyer",
    createdByRole: "junior-accounts",
    createdAt: "2026-04-15T14:00:00+05:30",
    source: "ocr",
    date: "2026-04-10",
    ledgerImpact: [
      { ledger: "Expenses - Uncategorized", debit: 109000 },
      { ledger: "Input GST (pending classification)", debit: 19600 },
      { ledger: "Unknown Vendor (Creditor)", credit: 128600 },
    ],
    requiredApprover: "accounts-head",
    rejectionReason:
      "Vendor not in master · GSTIN failed GSTN lookup · no PO reference on invoice. Please verify source + re-upload with a clear vendor name.",
    rejectedBy: "Sunil Shah",
    rejectedAt: "2026-04-15T15:30:00+05:30",
    history: [
      { at: "2026-04-15T13:55:00+05:30", actor: "Kavya Iyer", actorRole: "junior-accounts", action: "Uploaded bill · unknown-1.pdf" },
      { at: "2026-04-15T13:58:00+05:30", actor: "Riko OCR", actorRole: "system", action: "Extracted 8 fields · 54% avg confidence" },
      { at: "2026-04-15T14:00:00+05:30", actor: "Kavya Iyer", actorRole: "junior-accounts", action: "Submitted for approval" },
      { at: "2026-04-15T15:30:00+05:30", actor: "Sunil Shah", actorRole: "accounts-head", action: "Rejected", note: "Vendor not in master · GSTIN lookup failed · no PO reference" },
    ],
  },
];

/** Lookup: human-readable label + color per entry state. */
export const ENTRY_STATE_META: Record<EntryState, {
  label: string;
  color: string;
  bgColor: string;
}> = {
  draft: { label: "Draft", color: "var(--text-3)", bgColor: "var(--bg-hover)" },
  pending: { label: "Pending approval", color: "var(--yellow)", bgColor: "color-mix(in srgb, var(--yellow) 12%, transparent)" },
  approved: { label: "Approved · awaiting post", color: "var(--blue)", bgColor: "color-mix(in srgb, var(--blue) 12%, transparent)" },
  posted: { label: "Posted to Tally", color: "var(--green)", bgColor: "color-mix(in srgb, var(--green) 12%, transparent)" },
  rejected: { label: "Rejected", color: "var(--red)", bgColor: "color-mix(in srgb, var(--red) 12%, transparent)" },
};

/** Human-readable label per entry type. */
export const ENTRY_TYPE_LABELS: Record<EntryType, string> = {
  sales: "Sales voucher",
  purchase: "Purchase voucher",
  receipt: "Receipt voucher",
  payment: "Payment voucher",
  contra: "Contra voucher",
  journal: "Journal voucher",
  "credit-note": "Credit note",
  "debit-note": "Debit note",
  "stock-journal": "Stock journal",
  "bank-recon": "Bank recon entry",
  /* Addendum G */
  "physical-stock": "Physical stock",
  "material-in": "Material in (job-work)",
  "material-out": "Material out (job-work)",
  "delivery-note": "Delivery note",
  "receipt-note": "Receipt note (GRN)",
  "rejection-in": "Rejection in",
  "rejection-out": "Rejection out",
  "sales-order": "Sales order",
  "purchase-order": "Purchase order",
  "job-work-in-order": "Job work in order",
  "job-work-out-order": "Job work out order",
  "reversing-journal": "Reversing journal",
  memo: "Memorandum",
};

/* ═══════════════════════════════════════════════════════════════
   Addendum G — Voucher type categorisation + meta
   ═══════════════════════════════════════════════════════════════
   Used by the New Entry modal's type-selector grid (grouping)
   and by the per-type form router (which form shell to render).
   See RIKO_TALLY_VOUCHER_TYPES.md for the full spec.            */

export type EntryTypeCategory = "accounting" | "inventory" | "order" | "other";

export type EntryFormShell =
  | "party-doc"     // Sales, Purchase, CN, DN, SO, PO, Delivery Note, Receipt Note, Rejection In/Out
  | "payment-receipt" // Payment, Receipt
  | "contra"        // Contra
  | "journal"       // Journal
  | "inventory"     // Stock Journal, Physical Stock, Material In/Out
  | "memo";         // Memo, Bank Recon

export interface EntryTypeMeta {
  category: EntryTypeCategory;
  description: string;          // 1-line for the selector card
  formShell: EntryFormShell;    // which form to render
  prefix: string;               // voucher number prefix
  routesTo: string;             // 1-line approval routing hint
}

/* Note: per-type icons are Lucide components (per DESIGN.md — no emoji
 *  as functional iconography). The icon map lives in
 *  components/entries/new-entry-modal.tsx (VOUCHER_TYPE_ICON) where the
 *  rendering happens, keeping this data module React-free. */
export const ENTRY_TYPE_META: Record<EntryType, EntryTypeMeta> = {
  sales:           { category: "accounting", description: "Outward supply · GST chargeable",                   formShell: "party-doc",        prefix: "SV",   routesTo: "Routes by amount · auto" },
  purchase:        { category: "accounting", description: "Inward supply · GST ITC claimable",                 formShell: "party-doc",        prefix: "PV",   routesTo: "Routes by amount · auto" },
  receipt:         { category: "accounting", description: "Money received against a debtor",                  formShell: "payment-receipt",  prefix: "RV",   routesTo: "Routes by amount · auto" },
  payment:         { category: "accounting", description: "Money paid to a creditor or expense ledger",       formShell: "payment-receipt",  prefix: "PMT",  routesTo: "Routes by amount · auto" },
  contra:          { category: "accounting", description: "Fund transfer between own bank/cash accounts",      formShell: "contra",           prefix: "CN",   routesTo: "Accounts or above" },
  journal:         { category: "accounting", description: "Non-cash adjustments · depreciation · accruals",   formShell: "journal",          prefix: "JV",   routesTo: "Accounts or above" },
  "credit-note":   { category: "accounting", description: "Sales return / discount given · reverses sales",   formShell: "party-doc",        prefix: "CR",   routesTo: "Routes by amount · auto" },
  "debit-note":    { category: "accounting", description: "Purchase return / discount received · reverses",   formShell: "party-doc",        prefix: "DR",   routesTo: "Routes by amount · auto" },
  "stock-journal": { category: "inventory",  description: "Inter-godown · production · consumption",          formShell: "inventory",        prefix: "STJ",  routesTo: "Accounts or above" },
  "physical-stock":{ category: "inventory",  description: "Physical count adjustments · year-end",            formShell: "inventory",        prefix: "PHY",  routesTo: "Accounts-Head only · audit-sensitive" },
  "material-in":   { category: "inventory",  description: "Material received for job-work / subcontracting",  formShell: "inventory",        prefix: "MIN",  routesTo: "Accounts or above" },
  "material-out":  { category: "inventory",  description: "Material sent for job-work / subcontracting",      formShell: "inventory",        prefix: "MOUT", routesTo: "Accounts or above" },
  "delivery-note": { category: "inventory",  description: "Goods dispatched · pre-invoice tracker",           formShell: "party-doc",        prefix: "DN",   routesTo: "Any role" },
  "receipt-note":  { category: "inventory",  description: "Goods received · pre-bill tracker (GRN)",          formShell: "party-doc",        prefix: "GRN",  routesTo: "Accounts or above" },
  "rejection-in":  { category: "inventory",  description: "Customer return goods received · pre-CN",          formShell: "party-doc",        prefix: "RJI",  routesTo: "Sales or above" },
  "rejection-out": { category: "inventory",  description: "Vendor return goods sent · pre-DN",                formShell: "party-doc",        prefix: "RJO",  routesTo: "Accounts or above" },
  "sales-order":   { category: "order",      description: "Customer commitment · pre-invoice · books-neutral", formShell: "party-doc",        prefix: "SO",   routesTo: "Sales or above" },
  "purchase-order":{ category: "order",      description: "Vendor commitment · pre-bill · books-neutral",     formShell: "party-doc",        prefix: "PO",   routesTo: "Accounts or above" },
  "job-work-in-order":  { category: "order", description: "Job-work received-order · subcontracting in",       formShell: "party-doc",        prefix: "JWI",  routesTo: "Accounts or above" },
  "job-work-out-order": { category: "order", description: "Job-work sent-order · subcontracting out",          formShell: "party-doc",        prefix: "JWO",  routesTo: "Accounts or above" },
  "reversing-journal":  { category: "accounting", description: "Auto-reverses on a future date · accruals",     formShell: "journal",          prefix: "RJV",  routesTo: "Accounts or above" },
  "bank-recon":    { category: "other",      description: "Bank statement match · Riko layer (not a Tally voucher)", formShell: "memo",         prefix: "BR",   routesTo: "Accounts or above" },
  memo:            { category: "other",      description: "Non-accounting tracker · handshakes · reminders",   formShell: "memo",             prefix: "MEMO", routesTo: "Any role" },
};

export const ENTRY_TYPE_CATEGORY_LABELS: Record<EntryTypeCategory, string> = {
  accounting: "Accounting vouchers",
  inventory: "Inventory vouchers",
  order: "Order vouchers",
  other: "Other",
};

/** Human-readable label per entry source. */
export const ENTRY_SOURCE_LABELS: Record<EntrySource, string> = {
  chat: "Chat",
  daybook: "Day Book",
  ocr: "OCR upload",
  "bank-recon": "Bank recon",
  bulk: "Bulk import",
};

/** Sample OCR extraction for the Upload & OCR screen demo (before the
 *  user clicks "Save as Draft" this represents the AI's extraction in
 *  progress). Fields with confidence < 0.85 get yellow "Verify" highlight. */
export const OCR_SAMPLE = {
  fileName: "Patel-Traders-Invoice-2301.pdf",
  pageCount: 1,
  extractedAt: "just now",
  fields: {
    vendorName: { value: "Patel Raw Materials Ltd", confidence: 0.98 },
    gstin: { value: "27AACCP4432N1Z9", confidence: 0.99 },
    invoiceNumber: { value: "PTL-2301", confidence: 0.95 },
    invoiceDate: { value: "2026-04-15", confidence: 0.88 },
    subtotal: { value: 98500, confidence: 0.99 },
    cgst: { value: 8865, confidence: 0.94 },
    sgst: { value: 8865, confidence: 0.94 },
    total: { value: 116230, confidence: 0.99 },
    category: { value: "Raw Materials", confidence: 0.76 },
    paymentDueDate: { value: "2026-05-30", confidence: 0.72 },
  },
  lineItems: [
    { description: "Shea butter (food grade)", hsn: "15159091", qty: 50, unit: "kg", rate: 1450, amount: 72500, confidence: 0.91 },
    { description: "Essential oil blend — Lavender", hsn: "33012990", qty: 12, unit: "ltr", rate: 2166, amount: 25992, confidence: 0.86 },
  ],
};

/* ═══════════════════════════════════════════════════════════════
   Chat upload samples — drives the "attach file in chat" flow.
   Single PDFs → route to specific Tally voucher types.
   Batch CSV/Excel → route to multiple entries via Entries queue.
   These are DEMO samples: filename-pattern → pre-computed result.
   ═══════════════════════════════════════════════════════════════ */

/** Kind of upload Riko recognized from the filename. Drives the
 *  Exchange card that renders in the chat + the routing to the
 *  right Tally voucher. */
export type UploadKind =
  | "bill" // single PDF invoice/bill → Purchase voucher draft
  | "invoice" // single PDF outward invoice → Sales voucher draft
  | "bank-statement" // PDF bank statement → Receipt/Payment + Bank Recon matches
  | "batch-sales" // CSV/Excel of multiple sales rows
  | "batch-purchase" // CSV/Excel of multiple purchase rows
  | "batch-receipt" // CSV/Excel of collection receipts
  | "batch-expense" // CSV/Excel of expense vouchers
  | "batch-inventory" // CSV/Excel of stock-journal rows
  /* Addendum F — expanded upload kinds */
  | "purchase-order" // PO PDF (outgoing to vendor, not yet billed)
  | "gr-note" // Goods Received Note PDF (matched against PO)
  | "salary-slip" // Single employee payroll PDF
  | "scanned-bill-photo"; // Photo of a paper bill (image, distinct from PDF bill)

export interface UploadKindMeta {
  /** Short label shown on the pill (e.g. "Purchase bill"). */
  label: string;
  /** Tally voucher this upload type becomes. */
  voucherType: EntryType;
  /** One-liner Riko shows describing what it'll do. */
  description: string;
  /** Filename hints that match this kind. Keep lowercased. */
  hints: string[];
}

export const UPLOAD_KIND_META: Record<UploadKind, UploadKindMeta> = {
  bill: {
    label: "Purchase bill",
    voucherType: "purchase",
    description: "Extract vendor, GSTIN, line items, and tax → draft a Purchase voucher.",
    hints: ["bill", "invoice-in", "purchase", "vendor", "shiprocket", "amazon", "google"],
  },
  invoice: {
    label: "Outward invoice",
    voucherType: "sales",
    description: "Extract buyer, HSN codes, and tax → draft a Sales voucher.",
    hints: ["sales", "invoice-out", "outward", "tax-invoice"],
  },
  "bank-statement": {
    label: "Bank statement",
    voucherType: "bank-recon",
    description: "Match debits → Payment vouchers, credits → Receipt vouchers, flag unmatched for review.",
    hints: ["statement", "hdfc", "icici", "axis", "sbi", "passbook", "bank-stmt"],
  },
  "batch-sales": {
    label: "Sales batch",
    voucherType: "sales",
    description: "Every row becomes a Sales voucher. Party-master matched + HSN-coded.",
    hints: ["sales-batch", "invoices", "orders", "website", "shopify", "d2c"],
  },
  "batch-purchase": {
    label: "Purchase batch",
    voucherType: "purchase",
    description: "Every row becomes a Purchase voucher. Flagged if GSTIN fails GSTN lookup.",
    hints: ["purchases", "purchase-batch", "vendor-bills"],
  },
  "batch-receipt": {
    label: "Receipts batch",
    voucherType: "receipt",
    description: "Every row becomes a Receipt voucher against the matching Debtor.",
    hints: ["receipts", "collections", "payments-in", "razorpay", "paytm", "stripe"],
  },
  "batch-expense": {
    label: "Expense batch",
    voucherType: "payment",
    description: "Every row becomes a Payment voucher under the matched expense ledger.",
    hints: ["expense", "expenses", "petty-cash", "reimbursement"],
  },
  "batch-inventory": {
    label: "Inventory update",
    voucherType: "stock-journal",
    description: "Every row becomes a Stock Journal — opening/closing adjustments, transfers, writeoffs.",
    hints: ["inventory", "stock", "sku", "warehouse", "transfer", "wms"],
  },
  /* ─── Addendum F additions ─── */
  "purchase-order": {
    label: "Purchase order",
    voucherType: "purchase",
    description: "Pre-bill PO from us to a vendor — stays in the pending queue until matched against a GRN + Bill.",
    hints: ["po-", "purchase-order", "p-o-"],
  },
  "gr-note": {
    label: "Goods received note",
    voucherType: "purchase",
    description: "Receipt confirmation for goods against a prior PO — feeds the 3-way match skill.",
    hints: ["grn-", "goods-received", "delivery-note", "dn-"],
  },
  "salary-slip": {
    label: "Salary slip",
    voucherType: "payment",
    description: "Per-employee payroll slip — extract net pay + TDS + components → draft a payroll JE.",
    hints: ["salary-slip", "payslip", "pay-stub", "payroll-"],
  },
  "scanned-bill-photo": {
    label: "Scanned bill (photo)",
    voucherType: "purchase",
    description: "Photo of a paper bill — perspective correction + OCR + same fields as a PDF bill.",
    hints: [],
  },
};

/** Heuristic: given a filename, guess the upload kind. If nothing
 *  matches, fall back to "bill" for PDFs and "batch-sales" for
 *  CSV/Excel (the most common cases). */
export function classifyUpload(fileName: string): UploadKind {
  const name = fileName.toLowerCase();
  const isPdf = name.endsWith(".pdf");
  const isBatch = /\.(csv|xls|xlsx)$/.test(name);

  /* Image uploads → scanned-bill-photo */
  if (/\.(jpg|jpeg|png|heic|webp)$/.test(name)) {
    return "scanned-bill-photo";
  }
  if (isPdf) {
    if (UPLOAD_KIND_META["bank-statement"].hints.some((h) => name.includes(h)))
      return "bank-statement";
    if (UPLOAD_KIND_META["purchase-order"].hints.some((h) => name.includes(h)))
      return "purchase-order";
    if (UPLOAD_KIND_META["gr-note"].hints.some((h) => name.includes(h)))
      return "gr-note";
    if (UPLOAD_KIND_META["salary-slip"].hints.some((h) => name.includes(h)))
      return "salary-slip";
    if (UPLOAD_KIND_META.invoice.hints.some((h) => name.includes(h)))
      return "invoice";
    return "bill";
  }
  if (isBatch) {
    if (UPLOAD_KIND_META["batch-inventory"].hints.some((h) => name.includes(h)))
      return "batch-inventory";
    if (UPLOAD_KIND_META["batch-expense"].hints.some((h) => name.includes(h)))
      return "batch-expense";
    if (UPLOAD_KIND_META["batch-receipt"].hints.some((h) => name.includes(h)))
      return "batch-receipt";
    if (UPLOAD_KIND_META["batch-purchase"].hints.some((h) => name.includes(h)))
      return "batch-purchase";
    return "batch-sales";
  }
  // Unknown extension — default to bill, let user confirm.
  return "bill";
}

/* ═══════════════════════════════════════════════════════════════
   Addendum F — Saved column-mapping templates
   ═══════════════════════════════════════════════════════════════
   When a user uploads a CSV/XLSX, Riko first checks against these
   saved mappings. If one matches by filename pattern, the column
   mapping is auto-applied. If not, the user maps it once + we save
   it for next time.
   See RIKO_UPLOAD_CAPABILITIES.md §5 for the full spec.        */

export type CanonicalField =
  | "party_name" | "party_gstin" | "party_pan" | "party_phone" | "party_email" | "party_address" | "party_state"
  | "invoice_no" | "bill_no" | "po_no" | "gr_no" | "receipt_no" | "payment_voucher_no" | "reference_no"
  | "invoice_date" | "bill_date" | "due_date" | "payment_date" | "delivery_date"
  | "period_start" | "period_end"
  | "gross_amount" | "discount_amount" | "taxable_amount"
  | "cgst_amount" | "sgst_amount" | "igst_amount" | "cess_amount"
  | "total_amount" | "net_amount" | "outstanding_amount"
  | "rate" | "quantity" | "unit_of_measure"
  | "sku_id" | "sku_name" | "hsn_code" | "category" | "godown"
  | "utr" | "imps_id" | "cheque_no" | "bank_name" | "account_last4" | "ifsc"
  | "tds_section" | "tds_rate" | "tds_amount" | "deductee_pan"
  | "narration" | "description" | "terms";

export interface ColumnMappingEntry {
  source_column: string;
  canonical_field: CanonicalField;
  confidence_at_save: number;
}

export interface ColumnMappingTemplate {
  id: string;
  business_id: string;
  label: string;
  source_pattern: string; // filename regex (string for serialisation)
  upload_kind: UploadKind;
  mappings: ColumnMappingEntry[];
  defaults?: {
    place_of_supply?: string;
    voucher_type?: string;
  };
  created_at: string;
  last_used_at: string;
  use_count: number;
  accuracy: {
    rows_processed: number;
    rows_corrected: number;
  };
}

export const SAVED_COLUMN_MAPPINGS: ColumnMappingTemplate[] = [
  {
    id: "tmpl-bs-nykaa-settlement",
    business_id: "bandra-soap",
    label: "Bandra Soap × Nykaa Settlement CSV",
    source_pattern: "^nykaa.*settlement.*\\.csv$",
    upload_kind: "batch-sales",
    mappings: [
      { source_column: "Order ID",           canonical_field: "invoice_no",      confidence_at_save: 0.95 },
      { source_column: "Order Date",         canonical_field: "invoice_date",    confidence_at_save: 0.98 },
      { source_column: "Customer Name",      canonical_field: "party_name",      confidence_at_save: 0.96 },
      { source_column: "GSTIN",              canonical_field: "party_gstin",     confidence_at_save: 1.0 },
      { source_column: "Place of Supply",    canonical_field: "party_state",     confidence_at_save: 0.92 },
      { source_column: "SKU",                canonical_field: "sku_id",          confidence_at_save: 0.99 },
      { source_column: "HSN",                canonical_field: "hsn_code",        confidence_at_save: 1.0 },
      { source_column: "Qty",                canonical_field: "quantity",        confidence_at_save: 1.0 },
      { source_column: "Selling Price",      canonical_field: "rate",            confidence_at_save: 0.97 },
      { source_column: "Taxable Value",      canonical_field: "taxable_amount",  confidence_at_save: 0.98 },
      { source_column: "CGST",               canonical_field: "cgst_amount",     confidence_at_save: 0.99 },
      { source_column: "SGST",               canonical_field: "sgst_amount",     confidence_at_save: 0.99 },
      { source_column: "IGST",               canonical_field: "igst_amount",     confidence_at_save: 0.99 },
      { source_column: "Total Amount",       canonical_field: "total_amount",    confidence_at_save: 1.0 },
    ],
    defaults: { voucher_type: "Sales" },
    created_at: "2026-02-14",
    last_used_at: "2026-05-23",
    use_count: 4,
    accuracy: { rows_processed: 126, rows_corrected: 2 },
  },
  {
    id: "tmpl-bs-amazon-sales",
    business_id: "bandra-soap",
    label: "Bandra Soap × Amazon Sales Report",
    source_pattern: "^Amazon.*sales.*\\.xlsx$",
    upload_kind: "batch-sales",
    mappings: [
      { source_column: "Amazon Order ID",     canonical_field: "invoice_no",      confidence_at_save: 0.94 },
      { source_column: "Purchase Date",       canonical_field: "invoice_date",    confidence_at_save: 0.98 },
      { source_column: "Buyer Name",          canonical_field: "party_name",      confidence_at_save: 0.96 },
      { source_column: "Ship State",          canonical_field: "party_state",     confidence_at_save: 0.91 },
      { source_column: "ASIN",                canonical_field: "sku_id",          confidence_at_save: 0.92 },
      { source_column: "HSN Code",            canonical_field: "hsn_code",        confidence_at_save: 1.0 },
      { source_column: "Quantity Purchased",  canonical_field: "quantity",        confidence_at_save: 0.99 },
      { source_column: "Item Price",          canonical_field: "rate",            confidence_at_save: 0.97 },
      { source_column: "Tax-Exclusive Total", canonical_field: "taxable_amount",  confidence_at_save: 0.98 },
      { source_column: "GST Amount",          canonical_field: "igst_amount",     confidence_at_save: 0.85 },
      { source_column: "Item Total",          canonical_field: "total_amount",    confidence_at_save: 1.0 },
    ],
    defaults: { voucher_type: "Sales" },
    created_at: "2026-03-02",
    last_used_at: "2026-05-20",
    use_count: 3,
    accuracy: { rows_processed: 84, rows_corrected: 3 },
  },
  {
    id: "tmpl-bs-hdfc-stmt-csv",
    business_id: "bandra-soap",
    label: "Bandra Soap × HDFC Bank Statement CSV",
    source_pattern: "^HDFC.*statement.*\\.csv$",
    upload_kind: "bank-statement",
    mappings: [
      { source_column: "Date",            canonical_field: "payment_date",   confidence_at_save: 0.99 },
      { source_column: "Narration",       canonical_field: "narration",      confidence_at_save: 1.0 },
      { source_column: "Chq/Ref No",      canonical_field: "reference_no",   confidence_at_save: 0.96 },
      { source_column: "Withdrawal Amt",  canonical_field: "gross_amount",   confidence_at_save: 0.98 },
      { source_column: "Deposit Amt",     canonical_field: "gross_amount",   confidence_at_save: 0.98 },
    ],
    defaults: {},
    created_at: "2026-01-22",
    last_used_at: "2026-05-26",
    use_count: 18,
    accuracy: { rows_processed: 412, rows_corrected: 4 },
  },
  {
    id: "tmpl-bs-vendor-payables",
    business_id: "bandra-soap",
    label: "Bandra Soap × Vendor Payable Ledger",
    source_pattern: "^vendor.*payables.*\\.xlsx$",
    upload_kind: "batch-purchase",
    mappings: [
      { source_column: "Vendor",          canonical_field: "party_name",     confidence_at_save: 0.98 },
      { source_column: "Vendor GSTIN",    canonical_field: "party_gstin",    confidence_at_save: 1.0 },
      { source_column: "Bill No",         canonical_field: "bill_no",        confidence_at_save: 0.99 },
      { source_column: "Bill Date",       canonical_field: "bill_date",      confidence_at_save: 0.99 },
      { source_column: "Due Date",        canonical_field: "due_date",       confidence_at_save: 0.99 },
      { source_column: "Bill Amount",     canonical_field: "total_amount",   confidence_at_save: 0.97 },
      { source_column: "Outstanding",     canonical_field: "outstanding_amount", confidence_at_save: 0.95 },
    ],
    defaults: { voucher_type: "Purchase" },
    created_at: "2026-03-15",
    last_used_at: "2026-05-12",
    use_count: 5,
    accuracy: { rows_processed: 18, rows_corrected: 0 },
  },
  {
    id: "tmpl-nxtlvl-salary",
    business_id: "nxtlvl-tech",
    label: "NXTLVL Practice × Salary Register",
    source_pattern: "^salary.*register.*\\.xlsx$",
    upload_kind: "batch-expense",
    mappings: [
      { source_column: "Employee Name",  canonical_field: "party_name",     confidence_at_save: 0.99 },
      { source_column: "PAN",            canonical_field: "party_pan",      confidence_at_save: 1.0 },
      { source_column: "Net Pay",        canonical_field: "net_amount",     confidence_at_save: 0.98 },
      { source_column: "TDS",            canonical_field: "tds_amount",     confidence_at_save: 0.97 },
      { source_column: "Payment Date",   canonical_field: "payment_date",   confidence_at_save: 0.99 },
    ],
    defaults: { voucher_type: "Payment" },
    created_at: "2026-04-01",
    last_used_at: "2026-05-01",
    use_count: 2,
    accuracy: { rows_processed: 24, rows_corrected: 0 },
  },
];

/* ═══════════════════════════════════════════════════════════════
   Addendum F — Bank statement layout templates
   ═══════════════════════════════════════════════════════════════
   Pre-built layouts for the 7 most common Indian SMB banks. A
   freshly uploaded bank statement is matched against each
   header_signature; top match wins.
   See RIKO_UPLOAD_CAPABILITIES.md §6 for the full spec.         */

export interface BankLayoutTemplate {
  id: string;
  bank: string;
  product: string;
  formats: Array<"csv" | "pdf" | "xlsx">;
  header_signature: string; // regex source (deserialised at use)
  field_layout: {
    date: { column_name?: string; format: string };
    narration: { column_name?: string };
    debit: { column_name?: string; sign_convention: "paired" | "signed" };
    credit: { column_name?: string; sign_convention: "paired" | "signed" };
    reference: { column_name?: string };
    balance: { column_name?: string };
  };
  last_detected_at?: string;
  match_count: number;
}

export const BANK_LAYOUT_TEMPLATES: BankLayoutTemplate[] = [
  {
    id: "bank-hdfc-current-v2",
    bank: "HDFC",
    product: "Current Account",
    formats: ["csv", "pdf"],
    header_signature: "HDFC BANK Statement of Account",
    field_layout: {
      date: { column_name: "Date", format: "DD/MM/YY" },
      narration: { column_name: "Narration" },
      debit: { column_name: "Withdrawal Amt", sign_convention: "paired" },
      credit: { column_name: "Deposit Amt", sign_convention: "paired" },
      reference: { column_name: "Chq/Ref No" },
      balance: { column_name: "Closing Balance" },
    },
    last_detected_at: "2026-05-26",
    match_count: 18,
  },
  {
    id: "bank-icici-current-v1",
    bank: "ICICI",
    product: "Current Account",
    formats: ["csv", "pdf"],
    header_signature: "ICICI Bank · Account Statement",
    field_layout: {
      date: { column_name: "Value Date", format: "DD/MM/YYYY" },
      narration: { column_name: "Transaction Remarks" },
      debit: { column_name: "Withdrawal Amount(INR)", sign_convention: "paired" },
      credit: { column_name: "Deposit Amount(INR)", sign_convention: "paired" },
      reference: { column_name: "Cheque Number" },
      balance: { column_name: "Balance(INR)" },
    },
    last_detected_at: "2026-05-20",
    match_count: 6,
  },
  {
    id: "bank-axis-current-v1",
    bank: "Axis",
    product: "Current Account",
    formats: ["csv", "pdf"],
    header_signature: "Axis Bank Limited · Statement of Account",
    field_layout: {
      date: { column_name: "Tran Date", format: "DD-MM-YYYY" },
      narration: { column_name: "Particulars" },
      debit: { column_name: "Debit", sign_convention: "paired" },
      credit: { column_name: "Credit", sign_convention: "paired" },
      reference: { column_name: "Chq No" },
      balance: { column_name: "Balance" },
    },
    last_detected_at: "2026-04-30",
    match_count: 3,
  },
  {
    id: "bank-kotak-current-v1",
    bank: "Kotak",
    product: "Current Account",
    formats: ["pdf", "csv"],
    header_signature: "Kotak Mahindra Bank · Account Statement",
    field_layout: {
      date: { column_name: "Date", format: "DD-MM-YYYY" },
      narration: { column_name: "Description" },
      debit: { column_name: "Debit", sign_convention: "paired" },
      credit: { column_name: "Credit", sign_convention: "paired" },
      reference: { column_name: "Chq/Ref No." },
      balance: { column_name: "Balance" },
    },
    last_detected_at: "2026-03-12",
    match_count: 1,
  },
  {
    id: "bank-sbi-current-v1",
    bank: "SBI",
    product: "Current Account",
    formats: ["csv", "pdf"],
    header_signature: "State Bank of India · Account Statement",
    field_layout: {
      date: { column_name: "Txn Date", format: "DD MMM YYYY" },
      narration: { column_name: "Description" },
      debit: { column_name: "Debit", sign_convention: "paired" },
      credit: { column_name: "Credit", sign_convention: "paired" },
      reference: { column_name: "Ref No./Cheque No." },
      balance: { column_name: "Balance" },
    },
    match_count: 0,
  },
  {
    id: "bank-bob-current-v1",
    bank: "Bank of Baroda",
    product: "Current Account",
    formats: ["pdf"],
    header_signature: "Bank of Baroda · Statement",
    field_layout: {
      date: { column_name: "Date", format: "DD/MM/YYYY" },
      narration: { column_name: "Narration" },
      debit: { column_name: "Debit", sign_convention: "paired" },
      credit: { column_name: "Credit", sign_convention: "paired" },
      reference: { column_name: "Chq No" },
      balance: { column_name: "Balance" },
    },
    match_count: 0,
  },
  {
    id: "bank-yes-current-v1",
    bank: "Yes Bank",
    product: "Current Account",
    formats: ["csv", "pdf"],
    header_signature: "YES Bank Limited · Account Statement",
    field_layout: {
      date: { column_name: "Date", format: "DD-MM-YYYY" },
      narration: { column_name: "Description" },
      debit: { column_name: "Debit", sign_convention: "paired" },
      credit: { column_name: "Credit", sign_convention: "paired" },
      reference: { column_name: "Reference No" },
      balance: { column_name: "Running Balance" },
    },
    match_count: 0,
  },
];

/* ═══════════════════════════════════════════════════════════════
   Addendum F — Bulk invoice batch mock (the 47-file drop)
   ═══════════════════════════════════════════════════════════════
   Realistic mix for the BatchUploadTray demo: 40 PDFs, 5 photos,
   2 corrupted. Each file has its own status + confidence.       */

export interface BatchUploadFile {
  id: string;
  fileName: string;
  size_kb: number;
  upload_kind: UploadKind;
  status: "queued" | "extracting" | "mapped" | "extracted" | "review" | "failed";
  progress_pct: number; // 0-100 (for extracting state)
  confidence?: number; // 0-1 (once extracted)
  party_extracted?: string;
  amount_extracted?: string;
  failure_reason?: string;
}

export const BULK_INVOICE_BATCH: BatchUploadFile[] = [
  // First 5 high-confidence completed
  { id: "f-01", fileName: "Patel-Traders-INV-2026-04-122.pdf",  size_kb: 142, upload_kind: "bill", status: "extracted", progress_pct: 100, confidence: 0.96, party_extracted: "Patel Traders Pvt Ltd",         amount_extracted: "₹12,40,000" },
  { id: "f-02", fileName: "Sandalwood-Suppliers-Bill-887.pdf",   size_kb: 88,  upload_kind: "bill", status: "extracted", progress_pct: 100, confidence: 0.95, party_extracted: "Sandalwood Suppliers Pvt Ltd",  amount_extracted: "₹6,18,000" },
  { id: "f-03", fileName: "Jio-Fiber-Apr-2026.pdf",              size_kb: 56,  upload_kind: "bill", status: "extracted", progress_pct: 100, confidence: 0.98, party_extracted: "Reliance Jio Infocomm Ltd",     amount_extracted: "₹2,124" },
  { id: "f-04", fileName: "Razorpay-Software-Invoice-Q4.pdf",    size_kb: 72,  upload_kind: "bill", status: "extracted", progress_pct: 100, confidence: 0.94, party_extracted: "Razorpay Software Pvt Ltd",     amount_extracted: "₹2,18,000" },
  { id: "f-05", fileName: "BoxFit-Logistics-INV-04.pdf",         size_kb: 64,  upload_kind: "bill", status: "extracted", progress_pct: 100, confidence: 0.97, party_extracted: "BoxFit Logistics",               amount_extracted: "₹84,000" },
  // Medium confidence
  { id: "f-06", fileName: "Photo-Unknown-Vendor.heic",           size_kb: 1240, upload_kind: "scanned-bill-photo", status: "review", progress_pct: 100, confidence: 0.81, party_extracted: "Unknown vendor (low-confidence)", amount_extracted: "₹14,800" },
  { id: "f-07", fileName: "Petty-Cash-Receipt-Apr-22.jpg",       size_kb: 840,  upload_kind: "scanned-bill-photo", status: "review", progress_pct: 100, confidence: 0.84, party_extracted: "(no party detected)",            amount_extracted: "₹1,240" },
  // Failed
  { id: "f-08", fileName: "Scanned-Bill-Corrupt.pdf",            size_kb: 12,   upload_kind: "bill", status: "failed", progress_pct: 0, failure_reason: "PDF appears corrupted — re-upload?" },
  { id: "f-09", fileName: "IMG_2841-blurry.jpg",                 size_kb: 220,  upload_kind: "scanned-bill-photo", status: "failed", progress_pct: 30, failure_reason: "OCR signal too low — re-scan with better lighting" },
  // Plus a few still extracting (to show animation potential)
  { id: "f-10", fileName: "Office-Supplies-Apr.pdf",             size_kb: 48,   upload_kind: "bill", status: "extracting", progress_pct: 64 },
  { id: "f-11", fileName: "AWS-Cloud-Mar-2026.pdf",              size_kb: 32,   upload_kind: "bill", status: "extracting", progress_pct: 22 },
  { id: "f-12", fileName: "Google-Workspace-Apr.pdf",            size_kb: 36,   upload_kind: "bill", status: "queued",     progress_pct: 0 },
];

export const BULK_INVOICE_BATCH_SUMMARY = {
  total: 47,
  shown: BULK_INVOICE_BATCH.length,
  extracted_high: 41,
  extracted_medium: 4,
  failed: 2,
  total_amount_extracted: "₹38,42,000",
};

/* ── Bank statement upload sample — 14 lines, 9 matched, 5 flagged ── */
export const BANK_STATEMENT_UPLOAD = {
  fileName: "HDFC-Stmt-Mar2026.pdf",
  accountNumber: "HDFC-Current-****6782",
  period: "1 Mar – 31 Mar 2026",
  totalLines: 14,
  matched: 9,
  unmatched: 5,
  openingBalance: 184_500,
  closingBalance: 560_320,
  netFlow: 560_320 - 184_500,
  lines: [
    { date: "2026-03-02", description: "NEFT-Nykaa E-Retail-NEFT/034822", amount: 125_000, type: "credit" as const, match: "Receipt · Nykaa Feb settlement", confidence: 0.98 },
    { date: "2026-03-03", description: "UPI-RZR-Razorpay PGW", amount: 46_250, type: "credit" as const, match: "Receipt · Website D2C batch", confidence: 0.96 },
    { date: "2026-03-05", description: "IMPS-PAYTM-One97 Settle", amount: 89_000, type: "credit" as const, match: "Receipt · Paytm daily settlement", confidence: 0.94 },
    { date: "2026-03-07", description: "RTGS-Amazon-AMZN IN Pay", amount: 182_400, type: "credit" as const, match: "Receipt · Amazon payout batch 12", confidence: 0.97 },
    { date: "2026-03-08", description: "NEFT-Shiprocket-SHIPROCKET", amount: 32_100, type: "debit" as const, match: "Payment · against bill SR-2301", confidence: 0.95 },
    { date: "2026-03-10", description: "UPI-FRESHDESK-Freshworks", amount: 14_850, type: "debit" as const, match: null, confidence: 0.0 },
    { date: "2026-03-12", description: "NEFT-Google India-ADS", amount: 163_988, type: "debit" as const, match: "Payment · Google Ads Mar", confidence: 0.99 },
    { date: "2026-03-14", description: "UPI-RZR-Razorpay PGW", amount: 92_400, type: "credit" as const, match: "Receipt · Website D2C batch", confidence: 0.94 },
    { date: "2026-03-16", description: "Cash DEP-Branch 4422", amount: 50_000, type: "credit" as const, match: null, confidence: 0.0 },
    { date: "2026-03-18", description: "IMPS-MUMBAI PACKAGING", amount: 58_400, type: "debit" as const, match: "Payment · MPL-3301 invoice", confidence: 0.93 },
    { date: "2026-03-22", description: "UPI-UNKNOWN-UPI/932211", amount: 8_200, type: "debit" as const, match: null, confidence: 0.0 },
    { date: "2026-03-25", description: "NEFT-Nykaa E-Retail-NEFT/042918", amount: 142_880, type: "credit" as const, match: "Receipt · Nykaa Mar pt 1", confidence: 0.97 },
    { date: "2026-03-28", description: "Chq-Cleared 002314", amount: 36_500, type: "debit" as const, match: null, confidence: 0.0 },
    { date: "2026-03-30", description: "Bank Charges-QTR", amount: 1_240, type: "debit" as const, match: null, confidence: 0.0 },
  ],
};

/* ── Batch upload samples — show what "42 rows → 42 vouchers" looks like ── */
export interface BatchUploadRow {
  partyName: string;
  particulars: string;
  amount: number;
  status: "ok" | "warning" | "error"; // ok = auto-drafted, warning = needs review, error = skipped
  note?: string; // why warning/error
}

export interface BatchUploadSample {
  kind: UploadKind;
  fileName: string;
  totalRows: number;
  okCount: number; // auto-drafted
  warnCount: number; // drafted but needs review
  errorCount: number; // skipped
  totalValue: number;
  columns: string[]; // what we detected in the file
  rows: BatchUploadRow[]; // preview of first ~6 rows
}

export const BATCH_UPLOAD_SAMPLES: Record<Exclude<UploadKind, "bill" | "invoice" | "bank-statement" | "purchase-order" | "gr-note" | "salary-slip" | "scanned-bill-photo">, BatchUploadSample> = {
  "batch-sales": {
    kind: "batch-sales",
    fileName: "Website-Orders-Mar-2026.csv",
    totalRows: 184,
    okCount: 176,
    warnCount: 6,
    errorCount: 2,
    totalValue: 18_46_300,
    columns: ["order_id", "customer_name", "customer_pan", "state", "hsn", "qty", "rate", "cgst", "sgst", "igst", "total"],
    rows: [
      { partyName: "Priya Shetty", particulars: "ORD-9821 · Face Wash 100ml ×2", amount: 712, status: "ok" },
      { partyName: "Rahul Sharma", particulars: "ORD-9822 · Serum 30ml ×1, Sunscreen ×1", amount: 1_340, status: "ok" },
      { partyName: "Anjali Menon", particulars: "ORD-9823 · Hair Oil 200ml ×3", amount: 1_428, status: "ok" },
      { partyName: "Sandeep K.", particulars: "ORD-9824 · gift-hamper", amount: 2_890, status: "warning", note: "HSN missing for hamper — defaulted to 33049990" },
      { partyName: "Meera Jain", particulars: "ORD-9825 · Face Wash ×5", amount: 1_780, status: "ok" },
      { partyName: "—", particulars: "ORD-9826 · invalid customer", amount: 980, status: "error", note: "No customer_name in row 84" },
    ],
  },
  "batch-purchase": {
    kind: "batch-purchase",
    fileName: "Vendor-Bills-April.xlsx",
    totalRows: 34,
    okCount: 29,
    warnCount: 4,
    errorCount: 1,
    totalValue: 8_92_450,
    columns: ["vendor", "gstin", "invoice_no", "date", "hsn_or_sac", "taxable", "cgst", "sgst", "igst", "total"],
    rows: [
      { partyName: "Mumbai Packaging Ltd", particulars: "INV-3301 · secondary packaging", amount: 58_400, status: "ok" },
      { partyName: "Shiprocket Logistics", particulars: "SR-2412 · Apr freight pt 1", amount: 18_200, status: "ok" },
      { partyName: "GOOGLE INDIA PVT LTD", particulars: "G-4499 · Ads Apr", amount: 81_720, status: "ok" },
      { partyName: "Raw Supplier Co", particulars: "RSC-22 · essential oils", amount: 43_100, status: "warning", note: "GSTIN failed GSTN lookup — verify before posting" },
      { partyName: "Unknown Vendor", particulars: "—", amount: 12_800, status: "error", note: "Vendor not in master + no GSTIN" },
      { partyName: "Freshworks India", particulars: "FD-88112 · CRM April", amount: 14_850, status: "ok" },
    ],
  },
  "batch-receipt": {
    kind: "batch-receipt",
    fileName: "Razorpay-Settlements-Apr.csv",
    totalRows: 62,
    okCount: 60,
    warnCount: 2,
    errorCount: 0,
    totalValue: 14_86_200,
    columns: ["settlement_id", "utr", "date", "amount", "fees", "tax_on_fees", "net"],
    rows: [
      { partyName: "Razorpay Settlement", particulars: "STL-9012 · 5 Apr · net of fees", amount: 92_400, status: "ok" },
      { partyName: "Razorpay Settlement", particulars: "STL-9023 · 6 Apr", amount: 46_250, status: "ok" },
      { partyName: "Razorpay Settlement", particulars: "STL-9034 · 7 Apr", amount: 1_18_900, status: "ok" },
      { partyName: "Razorpay Settlement", particulars: "STL-9045 · 8 Apr", amount: 84_200, status: "warning", note: "Fees above expected 2% — verify MDR" },
      { partyName: "Razorpay Settlement", particulars: "STL-9056 · 9 Apr", amount: 67_110, status: "ok" },
      { partyName: "Razorpay Settlement", particulars: "STL-9067 · 10 Apr", amount: 1_14_500, status: "ok" },
    ],
  },
  "batch-expense": {
    kind: "batch-expense",
    fileName: "Petty-Cash-March.xlsx",
    totalRows: 48,
    okCount: 42,
    warnCount: 5,
    errorCount: 1,
    totalValue: 1_24_820,
    columns: ["date", "description", "category", "amount", "paid_by", "bill_ref"],
    rows: [
      { partyName: "Cab expenses", particulars: "Ola/Uber · client meetings × 8", amount: 8_420, status: "ok" },
      { partyName: "Tea & coffee", particulars: "Office pantry weekly", amount: 3_100, status: "ok" },
      { partyName: "Courier", particulars: "Outbound samples · Blue Dart", amount: 6_280, status: "ok" },
      { partyName: "Meal · team offsite", particulars: "Lunch · Tribhuvan", amount: 12_400, status: "warning", note: "Above ₹10K — needs bill attached" },
      { partyName: "Misc printing", particulars: "Carton labels · 1200 pcs", amount: 4_200, status: "ok" },
      { partyName: "—", particulars: "Uncategorized", amount: 2_800, status: "error", note: "Category blank on row 33" },
    ],
  },
  "batch-inventory": {
    kind: "batch-inventory",
    fileName: "Warehouse-Closing-Apr.csv",
    totalRows: 211,
    okCount: 203,
    warnCount: 7,
    errorCount: 1,
    totalValue: 18_32_100, // valuation delta, not gross value
    columns: ["sku", "sku_name", "godown", "opening_qty", "closing_qty", "adjustment", "reason", "rate"],
    rows: [
      { partyName: "Riko Face Wash 100ml", particulars: "SKU-FW-001 · Bhiwandi WH · -14 units", amount: -3_990, status: "ok", note: "Write-off · damaged" },
      { partyName: "Riko Serum 30ml", particulars: "SKU-SR-002 · Bhiwandi → Chennai · 40 units", amount: 0, status: "ok", note: "Inter-godown transfer" },
      { partyName: "Riko Hair Oil 200ml", particulars: "SKU-HO-003 · Chennai WH · +60 units", amount: 28_560, status: "ok", note: "Stock receipt from production" },
      { partyName: "Riko Sunscreen 60ml", particulars: "SKU-SS-004 · Bhiwandi · -8 units", amount: -5_120, status: "warning", note: "Expiry writeoff — needs Accounts Head sign-off" },
      { partyName: "Riko Gift Hamper", particulars: "SKU-GH-010 · New SKU", amount: 0, status: "warning", note: "No opening qty — create SKU master first" },
      { partyName: "—", particulars: "—", amount: 0, status: "error", note: "Row 177 has no SKU code" },
    ],
  },
};

/** Single-PDF bill extraction sample (reuses OCR_SAMPLE shape but keeps a
 *  chat-specific filename + vendor so demo doesn't feel repetitive).
 *  Drives ExchangeUploadBill in the chat. */
export const CHAT_BILL_UPLOAD = {
  fileName: "Shiprocket-SR-2412.pdf",
  vendorName: "Shiprocket Logistics",
  gstin: "07AAGCS5867P1Z9",
  invoiceNumber: "SR-2412",
  invoiceDate: "2026-04-18",
  total: 18_200,
  cgst: 1_388,
  sgst: 1_388,
  taxable: 15_424,
  voucherType: "purchase" as EntryType,
  ledgerImpact: [
    { ledger: "Freight & Logistics", debit: 15_424 },
    { ledger: "Input CGST 9%", debit: 1_388 },
    { ledger: "Input SGST 9%", debit: 1_388 },
    { ledger: "Shiprocket Logistics (Creditor)", credit: 18_200 },
  ],
  confidence: 0.94,
  lowConfidenceFields: ["HSN/SAC code"],
};

/** Single outward invoice sample. */
export const CHAT_INVOICE_UPLOAD = {
  fileName: "Invoice-Nykaa-Apr-2026.pdf",
  buyerName: "Nykaa E-Retail Pvt Ltd",
  gstin: "27AAACN6153K1Z5",
  invoiceNumber: "RSK/2026-27/042",
  invoiceDate: "2026-04-19",
  total: 3_42_100,
  igst: 52_185,
  taxable: 2_89_915,
  voucherType: "sales" as EntryType,
  ledgerImpact: [
    { ledger: "Nykaa E-Retail (Debtors)", debit: 3_42_100 },
    { ledger: "Sales — Marketplace", credit: 2_89_915 },
    { ledger: "Output IGST 18%", credit: 52_185 },
  ],
  confidence: 0.97,
  lowConfidenceFields: [],
};

/* ═══════════════════════════════════════════════════════════════
   Payment Reminders — drives the AR/AP Outstanding reminder UX
   (per Payment Reminder PRD v2.0). Mock data only; real send
   path goes through MSG91 + Supabase in the production stack.
   ═══════════════════════════════════════════════════════════════ */

/** Source of a party's contact info. "tally" = synced from Tally
 *  master, "manual" = entered by the user (via side-panel or bulk
 *  import). "none" = we don't have a number yet. */
export type ContactSource = "tally" | "manual" | "enriched" | "none";

/** Org roles a contact can hold. Used to filter reminder recipients
 *  ("send to owners only", "send to accounting + finance"). Free-form
 *  designation is captured separately so we don't lose CRM nuance. */
export type ContactRole =
  | "owner"        // Founder, proprietor, MD — decision maker
  | "accounting"   // Accounts/billing person — usually who Tally has
  | "finance"      // CFO, finance manager
  | "purchase"     // Purchasing/procurement
  | "operations"   // Ops/supply chain
  | "sales"        // Sales lead inside the party org
  | "other";       // Anything else

/** One person at a party. Each party can have multiple — typically
 *  starts with the Tally-imported contact (auto-tagged "accounting")
 *  and grows as the SMB owner enriches with founders/buyers/CFO. */
export interface PartyContactPerson {
  /** Stable id for React keys + edit lookups. */
  id: string;
  name: string;
  phone?: string;
  email?: string;
  /** Free-text title — "Director", "Senior Accounts Mgr", etc. */
  designation?: string;
  role: ContactRole;
  /** Default contact for the party — pre-selected for "primary only"
   *  recipient strategy. Exactly one per party should be primary. */
  isPrimary: boolean;
  /** Whether automated reminders go to this person at all. Lets users
   *  add a contact for record-keeping without spamming them. */
  receivesReminders: boolean;
  source: ContactSource;
  /** If they replied STOP to WhatsApp, flag here. Per-contact, not
   *  per-party — one contact opting out shouldn't silence the rest. */
  optedOut?: boolean;
}

export interface PartyContact {
  /** Matches a RECEIVABLES.name — used as the join key. */
  partyName: string;
  /** All known contacts for this party. Empty array = no contacts at all. */
  contacts: PartyContactPerson[];

  // ── Legacy/derived fields (read-only) ─────────────────────────
  // Computed from the primary contact for backward compat with callsites
  // that read `c.phone` / `c.email` / `c.contactPerson` / `c.source` /
  // `c.optedOut` directly. New code should use getPrimaryContact() or
  // getReminderRecipients() helpers below.
  phone?: string;
  email?: string;
  contactPerson?: string;
  source: ContactSource;
  optedOut?: boolean;
}

/** Strategy for picking which contacts at a party receive a reminder. */
export type ReminderRecipientStrategy =
  | { kind: "primary-only" }                          // Just the primary contact (default)
  | { kind: "all-marked" }                            // Everyone with receivesReminders === true
  | { kind: "by-role"; roles: ContactRole[] };        // Anyone whose role matches

/** The 4-tier tone ladder (PRD §3.2 — the existing 3-tier system
 *  enhanced with a Final tier for 180d+ dues). */
export type ReminderTone = "gentle" | "standard" | "firm" | "final";
export type ReminderChannel = "whatsapp" | "email" | "sms";

export interface ReminderTemplate {
  tone: ReminderTone;
  label: string;
  daysBucket: string; // Human label: "7 days", "8-30 days"…
  channel: ReminderChannel;
  /** The raw template. Replace `{party_name}`, `{invoice_no}`,
   *  `{net_amount}`, `{due_date}`, `{days_overdue}`, `{company_name}`,
   *  `{bill_count}`, `{total_net_amount}`, `{oldest_invoice_no}`,
   *  `{oldest_date}` when rendering preview. */
  body: string;
}

/** All 12 canonical templates (3 tones × 3 channels + 3 extra for
 *  the new Final tier). Channels: WA, Email, SMS. Body uses
 *  PRD-approved wording with the fixes applied (FY suffix stripped,
 *  invoice number included, no "Despite our earlier communications"). */
export const REMINDER_TEMPLATES: ReminderTemplate[] = [
  {
    tone: "gentle", label: "Gentle", daysBucket: "≤ 7 days", channel: "whatsapp",
    body: "Dear {party_name}, a gentle reminder that Invoice #{invoice_no} for {net_amount} was due on {due_date}. Kindly arrange payment at your convenience. — {company_name}",
  },
  {
    tone: "standard", label: "Standard", daysBucket: "8 – 30 days", channel: "whatsapp",
    body: "Dear {party_name}, Invoice #{invoice_no} for {net_amount} remains unpaid since {due_date} ({days_overdue} days). We request you to clear this at the earliest. — {company_name}",
  },
  {
    tone: "firm", label: "Firm", daysBucket: "31 – 180 days", channel: "whatsapp",
    body: "Dear {party_name}, this is a follow-up for {net_amount} outstanding since {due_date}. Please contact us urgently to resolve this. — {company_name}",
  },
  {
    tone: "final", label: "Final", daysBucket: "180+ days", channel: "whatsapp",
    body: "Dear {party_name}, final reminder: {net_amount} has been outstanding since {due_date}. Please clear this urgently or contact us to discuss a payment arrangement. — {company_name}",
  },
  {
    tone: "gentle", label: "Gentle · Email", daysBucket: "≤ 7 days", channel: "email",
    body: "Subject: Payment reminder — Invoice #{invoice_no}\n\nDear {party_name},\n\nThis is a gentle reminder that Invoice #{invoice_no} for {net_amount} was due on {due_date}. We'd appreciate your help in clearing this at your earliest convenience.\n\nPlease let us know if you need a fresh copy of the invoice.\n\nRegards,\n{company_name}",
  },
  {
    tone: "standard", label: "Standard · Email", daysBucket: "8 – 30 days", channel: "email",
    body: "Subject: Outstanding — Invoice #{invoice_no} ({days_overdue} days overdue)\n\nDear {party_name},\n\nInvoice #{invoice_no} for {net_amount} has been unpaid since {due_date} — {days_overdue} days past due. Please arrange payment at the earliest and share the UTR for reconciliation.\n\nRegards,\n{company_name}",
  },
  {
    tone: "firm", label: "Firm · Email", daysBucket: "31 – 180 days", channel: "email",
    body: "Subject: Urgent — {net_amount} outstanding\n\nDear {party_name},\n\n{net_amount} remains outstanding since {due_date}. We've extended our usual payment window and need to resolve this now. Please share an update or payment confirmation by return mail.\n\nRegards,\n{company_name}",
  },
  {
    tone: "final", label: "Final · Email", daysBucket: "180+ days", channel: "email",
    body: "Subject: Final notice — {net_amount} overdue since {due_date}\n\nDear {party_name},\n\nThis is a final notice. {net_amount} has been outstanding for over 180 days from {due_date}. We need either payment or a formal payment arrangement within 7 days to avoid escalation.\n\nRegards,\n{company_name}",
  },
  {
    tone: "gentle", label: "Gentle · SMS", daysBucket: "≤ 7 days", channel: "sms",
    body: "{company_name}: Invoice #{invoice_no} for {net_amount} due {due_date}. Kindly arrange payment.",
  },
  {
    tone: "standard", label: "Standard · SMS", daysBucket: "8 – 30 days", channel: "sms",
    body: "{company_name}: {net_amount} outstanding since {due_date} ({days_overdue}d). Please clear at earliest.",
  },
  {
    tone: "firm", label: "Firm · SMS", daysBucket: "31 – 180 days", channel: "sms",
    body: "{company_name}: Urgent — {net_amount} outstanding since {due_date}. Please contact us.",
  },
  {
    tone: "final", label: "Final · SMS", daysBucket: "180+ days", channel: "sms",
    body: "{company_name}: FINAL — {net_amount} overdue since {due_date}. Clear or contact us within 7 days.",
  },
];

/** Multi-bill variant used when a party has more than one unpaid
 *  invoice. Surfaced by the preview modal when bill_count > 1. */
export const REMINDER_MULTI_BILL_SUFFIX =
  "You have {bill_count} unpaid invoices totalling {total_net_amount}. Oldest: #{oldest_invoice_no} from {oldest_date}.";

/** Recommend a tone based on days overdue (the ladder itself). */
export function recommendTone(daysOverdue: number): ReminderTone {
  if (daysOverdue <= 7) return "gentle";
  if (daysOverdue <= 30) return "standard";
  if (daysOverdue <= 180) return "firm";
  return "final";
}

/** Render a template's body with the given variables replaced. Used
 *  by the Preview modal so the user sees the actual message that'll
 *  go out. */
export function renderTemplate(
  body: string,
  vars: Record<string, string | number>,
): string {
  return body.replace(/\{(\w+)\}/g, (_, key) => {
    const v = vars[key];
    return v === undefined ? `{${key}}` : String(v);
  });
}

/** Clean up a company name for reminder templates — strips the
 *  financial-year suffix like "Bandra Soap Pvt Ltd(2020-2024)".
 *  (PRD §3.1) */
export function cleanCompanyName(raw: string): string {
  return raw.replace(/\s*\(\d{4}-\d{4}\)\s*$/, "").trim();
}

/** Per-party reminder configuration. Mirrors the
 *  reminder_settings table in the PRD. */
export interface ReminderSettings {
  partyName: string;
  /** Master on/off switch. Locked to false if the party has no phone. */
  enabled: boolean;
  /** How often the cron loop fires for this party (in days). */
  frequencyDays: 3 | 5 | 7 | 14 | 30;
  channels: ReminderChannel[];
  /** "auto" lets the tone ladder pick based on overdue days. */
  tone: "auto" | ReminderTone;
  /** If set, cron skips this party until this date. */
  pauseUntil?: string;
  /** Hard cap on automated sends before flagging for manual. */
  maxReminders: number;
  /** Count of sends so far (used against maxReminders). */
  sendsSoFar: number;
  /** Next scheduled reminder date (ISO). */
  nextReminderAt?: string;
  /** Last payment date — used by the stop-on-payment rule. */
  lastPaymentAt?: string;
}

export type ReminderStatus =
  | "sent" // delivered to MSG91
  | "delivered" // WhatsApp double-tick
  | "read" // WhatsApp blue-tick
  | "replied" // customer responded
  | "failed" // MSG91 error
  | "opted-out"; // customer replied STOP

export interface ReminderHistoryItem {
  id: string;
  partyName: string;
  sentAt: string; // ISO
  channel: ReminderChannel;
  tone: ReminderTone;
  status: ReminderStatus;
  /** First 80 chars of the message body for the timeline. */
  messagePreview: string;
  /** Days the bill was overdue at send time — for sorting. */
  daysOverdueAtSend: number;
  /** The bills this reminder covered. */
  billsCovered: number;
  netAmountAtSend: number;
  /** Engagement tracking — opened the WA / email (May 7 mtg). */
  openedAt?: string;
  /** Engagement tracking — clicked the embedded pay link. */
  clickedPayLinkAt?: string;
  /** ROI attribution — payment received within 7d after this reminder.
   *  When set, dashboards credit this amount to the reminder. */
  attributedPaymentAmount?: number;
  /** The receipt voucher that paid (drilldown to Day Book). */
  attributedReceiptVoucher?: string;
  /** Who triggered the send — owner if manual, "auto" if cron batch. */
  sentBy?: string;
}

/* ── Party contacts — multi-contact per party ───────────────────
   Each party has 1+ PartyContactPerson entries. The primary (the
   one Tally typically gives you) is auto-tagged "accounting". Power
   users add owners/finance/purchase contacts as enrichment.
   `getPartyContact()` exposes the primary's fields at the top level
   for backward compat with existing callsites. */
const RAW_PARTY_CONTACTS: PartyContact[] = [
  // ── Mehra Trading Co — 2 contacts (owner + accounting) demo ──
  {
    partyName: "Mehra Trading Co",
    contacts: [
      {
        id: "c-mehra-1",
        name: "Amit Mehra",
        phone: "+91 98980 22334",
        email: "amit@mehratrading.com",
        designation: "Founder",
        role: "owner",
        isPrimary: true,
        receivesReminders: true,
        source: "manual",
      },
      {
        id: "c-mehra-2",
        name: "Sneha Mehra",
        phone: "+91 98765 99887",
        email: "ops@mehratrading.com",
        designation: "Accounts Manager",
        role: "accounting",
        isPrimary: false,
        receivesReminders: true,
        source: "tally",
      },
    ],
    source: "manual", // legacy mirror
  },
  // ── FreshKart — single accounting contact ──
  {
    partyName: "FreshKart Wholesale Pvt Ltd",
    contacts: [
      {
        id: "c-freshkart-1",
        name: "Priya Mehta",
        phone: "+91 98765 12345",
        email: "accounts@freshkart.in",
        designation: "Senior Accountant",
        role: "accounting",
        isPrimary: true,
        receivesReminders: true,
        source: "tally",
      },
    ],
    source: "tally",
  },
  // ── Pune Pharmacy — 3 contacts (owner + finance + ops) ──
  {
    partyName: "Pune Pharmacy Distributors",
    contacts: [
      {
        id: "c-pune-1",
        name: "Asha Joshi",
        phone: "+91 98221 88990",
        email: "accounts@punepharmadistro.in",
        designation: "Proprietor",
        role: "owner",
        isPrimary: true,
        receivesReminders: true,
        source: "manual",
      },
      {
        id: "c-pune-2",
        name: "Rajesh Joshi",
        phone: "+91 98765 44550",
        email: "finance@punepharmadistro.in",
        designation: "Finance Manager",
        role: "finance",
        isPrimary: false,
        receivesReminders: true,
        source: "manual",
      },
      {
        id: "c-pune-3",
        name: "Manoj Patel",
        phone: "+91 99887 11223",
        designation: "Warehouse In-Charge",
        role: "operations",
        isPrimary: false,
        receivesReminders: false, // captured for record only — not chased
        source: "manual",
      },
    ],
    source: "manual",
  },
  // ── Surat Apparel — single contact ──
  {
    partyName: "Surat Apparel Hub",
    contacts: [
      {
        id: "c-surat-1",
        name: "Bhavin Patel",
        phone: "+91 99300 55667",
        email: "finance@suratapparel.in",
        designation: "Finance Lead",
        role: "finance",
        isPrimary: true,
        receivesReminders: true,
        source: "manual",
      },
    ],
    source: "manual",
  },
  // ── Existing super-overdue tail (single accounting contact each) ──
  {
    partyName: "Nykaa E-Retail Pvt Ltd",
    contacts: [
      { id: "c-nykaa-1", name: "Sakshi Rao", phone: "+91 98200 44112", email: "ar-mumbai@nykaa.com", role: "accounting", isPrimary: true, receivesReminders: true, source: "tally" },
    ],
    source: "tally",
  },
  {
    partyName: "Website Debtors",
    contacts: [], // Aggregated ledger — no contacts.
    source: "none",
  },
  {
    partyName: "LLC Olimpiya",
    contacts: [
      { id: "c-olimpiya-1", name: "Dmitri Olimpov", phone: "+7 495 123 45 67", email: "acct@olimpiya.ru", role: "accounting", isPrimary: true, receivesReminders: true, source: "manual" },
    ],
    source: "manual",
  },
  {
    partyName: "One97 Communications (Paytm)",
    contacts: [
      { id: "c-paytm-1", name: "Rahul Kohli", phone: "+91 99870 55102", email: "vendor-payments@paytm.com", role: "accounting", isPrimary: true, receivesReminders: true, source: "tally" },
    ],
    source: "tally",
  },
  {
    partyName: "Prodsol Biotech Pvt Ltd",
    contacts: [
      { id: "c-prodsol-1", name: "Meena Shah", phone: "+91 98765 33221", email: "accounts@prodsol.in", role: "accounting", isPrimary: true, receivesReminders: true, source: "tally", optedOut: true },
    ],
    source: "tally",
  },
  {
    partyName: "Nykaa E-Retail (2)",
    contacts: [
      { id: "c-nykaa2-1", name: "Sakshi Rao", phone: "+91 98200 44112", email: "ar-mumbai@nykaa.com", role: "accounting", isPrimary: true, receivesReminders: true, source: "tally" },
    ],
    source: "tally",
  },
  {
    partyName: "Scale Global Debtors",
    contacts: [],
    source: "none",
  },
  {
    partyName: "Buy More (Counfreedise)",
    contacts: [
      { id: "c-buymore-1", name: "—", phone: "+91 87890 11220", role: "accounting", isPrimary: true, receivesReminders: true, source: "manual" },
    ],
    source: "manual",
  },
  {
    partyName: "NYKAA Mumbai 2",
    contacts: [
      { id: "c-nykaam2-1", name: "—", phone: "+91 98200 44112", role: "accounting", isPrimary: true, receivesReminders: true, source: "tally" },
    ],
    source: "tally",
  },
  {
    partyName: "Bigfoot/Shiprocket",
    contacts: [
      { id: "c-bigfoot-1", name: "Varun Bhalla", phone: "+91 90042 00111", email: "ar@shiprocket.com", role: "accounting", isPrimary: true, receivesReminders: true, source: "tally" },
    ],
    source: "tally",
  },
];

/** Backfill the legacy top-level fields (phone/email/contactPerson/optedOut)
 *  from each party's primary contact so old callsites keep working. */
function withPrimaryFields(p: PartyContact): PartyContact {
  const primary = p.contacts.find((c) => c.isPrimary) ?? p.contacts[0];
  if (!primary) return p; // No contacts — leave legacy fields blank.
  return {
    ...p,
    phone: primary.phone ?? p.phone,
    email: primary.email ?? p.email,
    contactPerson: primary.name && primary.name !== "—" ? primary.name : p.contactPerson,
    optedOut: primary.optedOut ?? p.optedOut,
  };
}

export const PARTY_CONTACTS: PartyContact[] = RAW_PARTY_CONTACTS.map(withPrimaryFields);

/* Live contact registry — populated by outstanding-live.ts from the
   ledger functions (contact_number / email straight from Tally). When
   live mode is on, real contacts take precedence over the mock list. */
const LIVE_PARTY_CONTACTS = new Map<string, PartyContact>();

export function registerLivePartyContacts(entries: PartyContact[]): void {
  for (const e of entries) LIVE_PARTY_CONTACTS.set(e.partyName, e);
}

/** Helper to fetch a contact for a party (falls back to none).
 *  Returns the legacy-flat shape with primary fields surfaced for
 *  backward compat — new callers should use getPrimaryContact() or
 *  getReminderRecipients() for richer access. */
export function getPartyContact(partyName: string): PartyContact {
  return (
    LIVE_PARTY_CONTACTS.get(partyName) ??
    PARTY_CONTACTS.find((c) => c.partyName === partyName) ?? {
      partyName,
      contacts: [],
      source: "none" as ContactSource,
    }
  );
}

/** Returns the primary contact for a party, or undefined if the
 *  party has no contacts. */
export function getPrimaryContact(partyName: string): PartyContactPerson | undefined {
  const p = getPartyContact(partyName);
  return p.contacts.find((c) => c.isPrimary) ?? p.contacts[0];
}

/** Resolve the actual recipients for a reminder send to a given party
 *  using the configured strategy. Filters out opted-out contacts. */
export function getReminderRecipients(
  partyName: string,
  strategy: ReminderRecipientStrategy,
): PartyContactPerson[] {
  const p = getPartyContact(partyName);
  const eligible = p.contacts.filter((c) => !c.optedOut && (c.phone || c.email));
  if (eligible.length === 0) return [];

  if (strategy.kind === "primary-only") {
    const primary = eligible.find((c) => c.isPrimary) ?? eligible[0];
    return primary && primary.receivesReminders ? [primary] : [];
  }
  if (strategy.kind === "all-marked") {
    return eligible.filter((c) => c.receivesReminders);
  }
  if (strategy.kind === "by-role") {
    return eligible.filter((c) => c.receivesReminders && strategy.roles.includes(c.role));
  }
  return [];
}

/** Aggregate contact coverage across the receivables list. Drives
 *  the "X primary contacts · Y secondary across Z parties" summary
 *  in the recipient-strategy picker. */
export function computeContactsCoverage() {
  const totalParties = RECEIVABLES.length;
  let partiesWithContact = 0;
  let totalContacts = 0;
  let primaryContacts = 0;
  let secondaryContacts = 0;
  let partiesWithSecondary = 0;
  const byRole: Record<ContactRole, number> = {
    owner: 0, accounting: 0, finance: 0, purchase: 0,
    operations: 0, sales: 0, other: 0,
  };

  for (const r of RECEIVABLES) {
    const p = getPartyContact(r.name);
    if (p.contacts.length > 0) partiesWithContact++;
    totalContacts += p.contacts.length;
    let sec = 0;
    for (const c of p.contacts) {
      if (c.isPrimary) primaryContacts++;
      else { secondaryContacts++; sec++; }
      byRole[c.role]++;
    }
    if (sec > 0) partiesWithSecondary++;
  }

  return {
    totalParties,
    partiesWithContact,
    partiesMissingContact: totalParties - partiesWithContact,
    totalContacts,
    primaryContacts,
    secondaryContacts,
    partiesWithSecondary,
    byRole,
  };
}

/** Friendly label for a ContactRole. */
export const CONTACT_ROLE_LABELS: Record<ContactRole, string> = {
  owner: "Owner",
  accounting: "Accounting",
  finance: "Finance",
  purchase: "Purchase",
  operations: "Operations",
  sales: "Sales",
  other: "Other",
};

/** Color hint per role for chips/pills. Keep neutral — these aren't
 *  alert states. */
export const CONTACT_ROLE_COLORS: Record<ContactRole, string> = {
  owner:      "var(--green)",
  accounting: "var(--blue)",
  finance:    "var(--purple)",
  purchase:   "var(--orange)",
  operations: "var(--text-3)",
  sales:      "var(--yellow)",
  other:      "var(--text-4)",
};

/* ── Per-party reminder settings — demo seeds ── */
export const REMINDER_SETTINGS: ReminderSettings[] = [
  // ── Fresh demo parties exercising Monitor states ──
  {
    // Queued today — Mehra is 18d overdue, sent twice already, gentle ladder
    partyName: "Mehra Trading Co",
    enabled: true,
    frequencyDays: 7,
    channels: ["email", "sms"],
    tone: "auto",
    maxReminders: 5,
    sendsSoFar: 2,
    nextReminderAt: "2026-04-21T10:00:00+05:30",
  },
  {
    // Queued tomorrow — FreshKart is 5d overdue, first reminder
    partyName: "FreshKart Wholesale Pvt Ltd",
    enabled: true,
    frequencyDays: 7,
    channels: ["email"],
    tone: "auto",
    maxReminders: 5,
    sendsSoFar: 0,
    nextReminderAt: "2026-04-22T10:00:00+05:30",
  },
  {
    // Queued tomorrow, firm stage — Pune is 152d overdue, near manual threshold
    partyName: "Pune Pharmacy Distributors",
    enabled: true,
    frequencyDays: 14,
    channels: ["email", "sms"],
    tone: "firm",
    maxReminders: 5,
    sendsSoFar: 4,
    nextReminderAt: "2026-04-22T10:00:00+05:30",
  },
  {
    // Paused — promise-to-pay detected 2d ago, auto-pause for 7d
    partyName: "Surat Apparel Hub",
    enabled: true,
    frequencyDays: 7,
    channels: ["email"],
    tone: "auto",
    maxReminders: 5,
    sendsSoFar: 1,
    nextReminderAt: "2026-04-28T10:00:00+05:30",
    pauseUntil: "2026-04-28",
  },
  // ── Existing super-overdue parties (manual handoff) ──
  {
    partyName: "Nykaa E-Retail Pvt Ltd",
    enabled: true,
    frequencyDays: 7,
    channels: ["email", "sms"],
    tone: "auto",
    maxReminders: 5,
    sendsSoFar: 4,
    nextReminderAt: "2026-04-27",
    lastPaymentAt: "2026-02-18",
  },
  {
    partyName: "One97 Communications (Paytm)",
    enabled: true,
    frequencyDays: 14,
    channels: ["email"],
    tone: "firm",
    maxReminders: 5,
    sendsSoFar: 3,
    nextReminderAt: "2026-05-04",
    pauseUntil: "2026-05-01", // paused while relationship manager contacts
  },
  {
    partyName: "LLC Olimpiya",
    enabled: false, // 180+ days — flagged for manual action
    frequencyDays: 7,
    channels: ["email"],
    tone: "final",
    maxReminders: 3,
    sendsSoFar: 0,
  },
  {
    partyName: "Bigfoot/Shiprocket",
    enabled: true,
    frequencyDays: 7,
    channels: ["email", "sms"],
    tone: "auto",
    maxReminders: 5,
    sendsSoFar: 2,
    nextReminderAt: "2026-04-25",
  },
  {
    partyName: "Prodsol Biotech Pvt Ltd",
    enabled: false, // opted out — respect STOP reply
    frequencyDays: 7,
    channels: ["email"],
    tone: "auto",
    maxReminders: 5,
    sendsSoFar: 2,
  },
  {
    partyName: "Buy More (Counfreedise)",
    enabled: true,
    frequencyDays: 14,
    channels: ["email"],
    tone: "standard",
    maxReminders: 4,
    sendsSoFar: 1,
    nextReminderAt: "2026-04-28",
  },
  {
    partyName: "Nykaa E-Retail (2)",
    enabled: true,
    frequencyDays: 7,
    channels: ["email"],
    tone: "auto",
    maxReminders: 5,
    sendsSoFar: 2,
    nextReminderAt: "2026-04-26",
  },
  {
    partyName: "NYKAA Mumbai 2",
    enabled: true,
    frequencyDays: 7,
    channels: ["email"],
    tone: "auto",
    maxReminders: 5,
    sendsSoFar: 1,
    nextReminderAt: "2026-04-27",
  },
];

export function getReminderSettings(partyName: string): ReminderSettings | undefined {
  return REMINDER_SETTINGS.find((r) => r.partyName === partyName);
}

/* ── Reminder history — who got reminded when, with which channel ── */
export const REMINDER_HISTORY: ReminderHistoryItem[] = [
  { id: "rh-1", partyName: "Nykaa E-Retail Pvt Ltd", sentAt: "2026-04-13T10:02:00+05:30", channel: "whatsapp", tone: "firm", status: "read", messagePreview: "Dear Nykaa, this is a follow-up for ₹12.6L outstanding since…", daysOverdueAtSend: 2189, billsCovered: 298, netAmountAtSend: 1261337 },
  { id: "rh-2", partyName: "Nykaa E-Retail Pvt Ltd", sentAt: "2026-04-06T10:02:00+05:30", channel: "whatsapp", tone: "firm", status: "delivered", messagePreview: "Dear Nykaa, this is a follow-up for ₹12.6L outstanding since…", daysOverdueAtSend: 2182, billsCovered: 298, netAmountAtSend: 1261337 },
  { id: "rh-3", partyName: "Nykaa E-Retail Pvt Ltd", sentAt: "2026-03-30T10:02:00+05:30", channel: "email", tone: "firm", status: "replied", messagePreview: "Subject: Urgent — ₹12.6L outstanding. Dear Nykaa, …", daysOverdueAtSend: 2175, billsCovered: 298, netAmountAtSend: 1261337, openedAt: "2026-03-30T11:18:00+05:30", clickedPayLinkAt: "2026-04-02T15:42:00+05:30", attributedPaymentAmount: 4_50_000, attributedReceiptVoucher: "RV-2604-0042", sentBy: "auto" },
  { id: "rh-4", partyName: "Nykaa E-Retail Pvt Ltd", sentAt: "2026-03-23T10:02:00+05:30", channel: "whatsapp", tone: "standard", status: "read", messagePreview: "Dear Nykaa, Invoice #NYK-2301 for ₹12.6L remains unpaid since…", daysOverdueAtSend: 2168, billsCovered: 298, netAmountAtSend: 1261337 },
  { id: "rh-5", partyName: "Nykaa E-Retail Pvt Ltd", sentAt: "2026-03-16T10:02:00+05:30", channel: "whatsapp", tone: "standard", status: "delivered", messagePreview: "Dear Nykaa, Invoice #NYK-2301 for ₹12.6L remains unpaid since…", daysOverdueAtSend: 2161, billsCovered: 298, netAmountAtSend: 1261337 },

  { id: "rh-6", partyName: "One97 Communications (Paytm)", sentAt: "2026-04-20T10:02:00+05:30", channel: "whatsapp", tone: "firm", status: "delivered", messagePreview: "Dear One97 Communications, this is a follow-up for ₹3.55L outstanding…", daysOverdueAtSend: 2132, billsCovered: 180, netAmountAtSend: 355000 },
  { id: "rh-7", partyName: "One97 Communications (Paytm)", sentAt: "2026-04-06T10:02:00+05:30", channel: "whatsapp", tone: "firm", status: "sent", messagePreview: "Dear One97 Communications, this is a follow-up for ₹3.55L outstanding…", daysOverdueAtSend: 2118, billsCovered: 180, netAmountAtSend: 355000 },
  { id: "rh-8", partyName: "One97 Communications (Paytm)", sentAt: "2026-03-23T10:02:00+05:30", channel: "whatsapp", tone: "firm", status: "read", messagePreview: "Dear One97 Communications, this is a follow-up for ₹3.55L outstanding…", daysOverdueAtSend: 2104, billsCovered: 180, netAmountAtSend: 355000 },

  { id: "rh-9", partyName: "Bigfoot/Shiprocket", sentAt: "2026-04-18T10:02:00+05:30", channel: "email", tone: "final", status: "delivered", messagePreview: "Subject: Final notice — ₹1.78L overdue since…", daysOverdueAtSend: 2166, billsCovered: 173, netAmountAtSend: 177730 },
  { id: "rh-10", partyName: "Bigfoot/Shiprocket", sentAt: "2026-04-11T10:02:00+05:30", channel: "whatsapp", tone: "final", status: "read", messagePreview: "Dear Bigfoot, final reminder: ₹1.78L has been outstanding since…", daysOverdueAtSend: 2159, billsCovered: 173, netAmountAtSend: 177730, openedAt: "2026-04-11T10:14:00+05:30", clickedPayLinkAt: "2026-04-12T09:25:00+05:30", attributedPaymentAmount: 1_77_730, attributedReceiptVoucher: "RV-2604-0067", sentBy: "auto" },

  { id: "rh-11", partyName: "Nykaa E-Retail (2)", sentAt: "2026-04-19T10:02:00+05:30", channel: "whatsapp", tone: "firm", status: "sent", messagePreview: "Dear Nykaa, this is a follow-up for ₹3.06L outstanding since…", daysOverdueAtSend: 2132, billsCovered: 60, netAmountAtSend: 306667 },
  { id: "rh-12", partyName: "NYKAA Mumbai 2", sentAt: "2026-04-20T10:02:00+05:30", channel: "whatsapp", tone: "firm", status: "delivered", messagePreview: "Dear NYKAA Mumbai 2, this is a follow-up for ₹2.93L outstanding since…", daysOverdueAtSend: 2132, billsCovered: 35, netAmountAtSend: 292810 },

  { id: "rh-13", partyName: "Prodsol Biotech Pvt Ltd", sentAt: "2026-03-01T10:02:00+05:30", channel: "whatsapp", tone: "standard", status: "opted-out", messagePreview: "Dear Prodsol, Invoice #PSB-2201 for ₹2.90L remains unpaid since…", daysOverdueAtSend: 1575, billsCovered: 17, netAmountAtSend: 289756 },

  { id: "rh-14", partyName: "Buy More (Counfreedise)", sentAt: "2026-04-14T10:02:00+05:30", channel: "whatsapp", tone: "firm", status: "read", messagePreview: "Dear Buy More, this is a follow-up for ₹2.58L outstanding since…", daysOverdueAtSend: 954, billsCovered: 63, netAmountAtSend: 257865, openedAt: "2026-04-14T10:31:00+05:30", clickedPayLinkAt: "2026-04-17T12:08:00+05:30", attributedPaymentAmount: 2_12_500, attributedReceiptVoucher: "RV-2604-0088", sentBy: "auto" },

  // ── Fresh demo party history (drives Last sent + Open % columns) ──
  // Mehra Trading — 2 sends, 1 opened → 50% open rate
  { id: "rh-15", partyName: "Mehra Trading Co",            sentAt: "2026-04-14T10:02:00+05:30", channel: "whatsapp", tone: "gentle",   status: "read",      messagePreview: "Dear Mehra, a gentle reminder that Invoice #MTC-104 for ₹85,000 was due on…",         daysOverdueAtSend: 11,  billsCovered: 4, netAmountAtSend:  85000, openedAt: "2026-04-14T10:18:00+05:30", sentBy: "auto" },
  { id: "rh-16", partyName: "Mehra Trading Co",            sentAt: "2026-04-07T10:02:00+05:30", channel: "whatsapp", tone: "gentle",   status: "delivered", messagePreview: "Dear Mehra, a gentle reminder that Invoice #MTC-104 for ₹85,000 was due on…",         daysOverdueAtSend:  4,  billsCovered: 4, netAmountAtSend:  85000, sentBy: "auto" },
  // Pune Pharmacy — 4 sends, 2 opened → 50% open rate, near manual threshold
  { id: "rh-17", partyName: "Pune Pharmacy Distributors",  sentAt: "2026-04-08T10:02:00+05:30", channel: "whatsapp", tone: "firm",     status: "read",      messagePreview: "Dear Pune Pharmacy, this is a follow-up for ₹1.10L outstanding since 21 Nov 2025…",  daysOverdueAtSend: 138, billsCovered: 6, netAmountAtSend: 110000, openedAt: "2026-04-08T11:24:00+05:30", sentBy: "auto" },
  { id: "rh-18", partyName: "Pune Pharmacy Distributors",  sentAt: "2026-03-25T10:02:00+05:30", channel: "email",    tone: "firm",     status: "delivered", messagePreview: "Subject: Urgent — ₹1.10L outstanding. Dear Pune Pharmacy…",                          daysOverdueAtSend: 124, billsCovered: 6, netAmountAtSend: 110000, openedAt: "2026-03-25T15:08:00+05:30", sentBy: "auto" },
  { id: "rh-19", partyName: "Pune Pharmacy Distributors",  sentAt: "2026-03-11T10:02:00+05:30", channel: "whatsapp", tone: "firm",     status: "delivered", messagePreview: "Dear Pune Pharmacy, this is a follow-up for ₹1.10L outstanding since 21 Nov 2025…",  daysOverdueAtSend: 110, billsCovered: 6, netAmountAtSend: 110000, sentBy: "auto" },
  { id: "rh-20", partyName: "Pune Pharmacy Distributors",  sentAt: "2026-02-25T10:02:00+05:30", channel: "whatsapp", tone: "standard", status: "delivered", messagePreview: "Dear Pune Pharmacy, Invoice #PPD-072 for ₹1.10L remains unpaid since…",                  daysOverdueAtSend:  96, billsCovered: 6, netAmountAtSend: 110000, sentBy: "auto" },
  // Surat Apparel — replied "paying soon" → auto-pause triggered
  { id: "rh-21", partyName: "Surat Apparel Hub",           sentAt: "2026-04-19T10:02:00+05:30", channel: "whatsapp", tone: "standard", status: "replied",   messagePreview: "Dear Surat Apparel, Invoice #SAH-218 for ₹6.20L remains unpaid since 13 Feb 2026…",   daysOverdueAtSend:  65, billsCovered: 12, netAmountAtSend: 620000, openedAt: "2026-04-19T10:11:00+05:30", sentBy: "auto" },
];

/** Fetch the last N history items for a party, newest first. */
/* Live reminder state — populated from the real followup log
   (get_smart_followups: last_followup_sent + followup_count per party).
   When ANY live state is registered, the mock REMINDER_HISTORY is
   ignored entirely: live mode shows the real log or nothing. */
const LIVE_REMINDER_STATE = new Map<
  string,
  { lastSent: string | null; count: number }
>();

export function registerLiveReminderState(
  entries: { party: string; lastSent: string | null; count: number }[],
): void {
  for (const e of entries)
    LIVE_REMINDER_STATE.set(e.party, { lastSent: e.lastSent, count: e.count });
}

export function getPartyReminderHistory(
  partyName: string,
  limit?: number,
): ReminderHistoryItem[] {
  if (LIVE_REMINDER_STATE.size > 0) {
    const s = LIVE_REMINDER_STATE.get(partyName);
    if (!s || !s.lastSent || s.count === 0) return [];
    // One synthesized entry for the LATEST send — enough for the
    // "last reminded" label + week-window chips. Full per-send detail
    // lives in get_party_followup_history (fetched on demand).
    return [
      {
        id: `live-fu-${partyName}`,
        partyName,
        sentAt: s.lastSent,
        channel: "email",
        tone: "firm",
        status: "sent",
        messagePreview: `${s.count} follow-up${s.count === 1 ? "" : "s"} on the log — latest shown`,
        daysOverdueAtSend: 0,
        billsCovered: 0,
        netAmountAtSend: 0,
        sentBy: "log",
      },
    ];
  }
  const hits = REMINDER_HISTORY.filter((h) => h.partyName === partyName).sort(
    (a, b) => b.sentAt.localeCompare(a.sentAt),
  );
  return limit ? hits.slice(0, limit) : hits;
}

/** Summary: when was this party last reminded? Used by the list
 *  "Last Reminded" column. Returns "Never" when no history. */
export function lastRemindedLabel(partyName: string): string {
  const last = getPartyReminderHistory(partyName, 1)[0];
  if (!last) return "Never";
  const sentAt = new Date(last.sentAt).getTime();
  // Live log entries carry real timestamps — age them against the real
  // clock; the mock timeline stays pinned to the demo "today".
  const today = LIVE_REMINDER_STATE.size > 0
    ? Date.now()
    : new Date("2026-04-20T23:59:59+05:30").getTime(); // align with demo "today"
  const diffMs = today - sentAt;
  const days = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
  if (days === 0) return "Today";
  if (days === 1) return "1d ago";
  if (days < 7) return `${days}d ago`;
  if (days < 14) return "1w ago";
  if (days < 28) return `${Math.floor(days / 7)}w ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

/** 5-tier aging color per the PRD (Green current, Amber 1-30d,
 *  Orange 31-90d, Red 91-180d, Deep-Red 180d+). Centralised so
 *  the list, chip, and card all agree. */
export function agingColor5(days: number): {
  bg: string;
  fg: string;
  label: string;
} {
  if (days <= 0)
    return { bg: "color-mix(in srgb, var(--green) 15%, transparent)", fg: "var(--green)", label: "Current" };
  if (days <= 30)
    return { bg: "color-mix(in srgb, var(--yellow) 18%, transparent)", fg: "var(--yellow)", label: "1-30d" };
  if (days <= 90)
    return { bg: "color-mix(in srgb, var(--orange) 20%, transparent)", fg: "var(--orange)", label: "31-90d" };
  if (days <= 180)
    return { bg: "color-mix(in srgb, var(--red) 22%, transparent)", fg: "var(--red)", label: "91-180d" };
  return { bg: "color-mix(in srgb, #9F1239 28%, transparent)", fg: "#BE123C", label: "180d+" };
}

/** Filter chips for the Outstanding list — these are the exact
 *  buckets called out in the PRD §Priority 2. */
export type ReminderListFilter =
  | "all"
  | "never-reminded"
  | "overdue-30"
  | "no-contact"
  | "reminded-this-week";

export const REMINDER_LIST_FILTERS: Array<{
  id: ReminderListFilter;
  label: string;
}> = [
  { id: "all", label: "All" },
  { id: "never-reminded", label: "Never reminded" },
  { id: "overdue-30", label: "Overdue 30d+" },
  { id: "no-contact", label: "No contact" },
  { id: "reminded-this-week", label: "Reminded this week" },
];

/* ── Bulk Contact Import — long-format CSV ────────────────────────
   One row per CONTACT, party_name as the join key. Scales to N
   contacts per party (HubSpot/Pipedrive/Salesforce convention).
   8 columns: party_name (locked) · contact_name · phone · email ·
   designation · role · is_primary · receives_reminders. */

export type BulkImportStatus =
  | "matched"        // phone+email match an existing PartyContactPerson — no change
  | "new-contact"    // new row for an existing party (additional contact captured)
  | "will-update"    // existing contact's phone or email changed
  | "name-mismatch"  // party name almost matches an existing party (fuzzy <95%)
  | "skipped";       // no phone+email, OR party not in Riko, OR invalid role

export interface BulkImportRow {
  /** Party from RECEIVABLES — locked at template-download time so the
   *  join key can't be typo'd. */
  partyName: string;
  contactName?: string;
  phone?: string;
  email?: string;
  designation?: string;
  role?: ContactRole;
  isPrimary?: boolean;
  receivesReminders?: boolean;
  status: BulkImportStatus;
  /** Optional explanation shown in the preview (e.g. "Phone changed" or
   *  "Closest: Bigfoot/Shiprocket (91% match)"). */
  note?: string;
}

/** Demo seed exercising every status the preview UI handles.
 *  Mirrors the multi-contact shape on PARTY_CONTACTS — Mehra has 2
 *  rows, Pune Pharmacy has 3 rows, etc. */
export const BULK_IMPORT_SAMPLE: BulkImportRow[] = [
  // ── Mehra Trading Co — both contacts already in Riko, both match ──
  { partyName: "Mehra Trading Co",            contactName: "Amit Mehra",   phone: "+91 98980 22334", email: "amit@mehratrading.com",     designation: "Founder",          role: "owner",      isPrimary: true,  receivesReminders: true, status: "matched" },
  { partyName: "Mehra Trading Co",            contactName: "Sneha Mehra",  phone: "+91 98765 99887", email: "ops@mehratrading.com",      designation: "Accounts Manager", role: "accounting", isPrimary: false, receivesReminders: true, status: "matched" },

  // ── FreshKart — Tally contact matches; user is adding a NEW founder row ──
  { partyName: "FreshKart Wholesale Pvt Ltd", contactName: "Priya Mehta",  phone: "+91 98765 12345", email: "accounts@freshkart.in",     designation: "Senior Accountant", role: "accounting", isPrimary: true,  receivesReminders: true, status: "matched" },
  { partyName: "FreshKart Wholesale Pvt Ltd", contactName: "Kunal Shah",   phone: "+91 99887 33445", email: "kunal@freshkart.in",        designation: "Founder",           role: "owner",      isPrimary: false, receivesReminders: true, status: "new-contact", note: "First owner contact captured for this party" },

  // ── Pune Pharmacy — 3 existing rows, all match ──
  { partyName: "Pune Pharmacy Distributors",  contactName: "Asha Joshi",   phone: "+91 98221 88990", email: "accounts@punepharmadistro.in", designation: "Proprietor",       role: "owner",      isPrimary: true,  receivesReminders: true, status: "matched" },
  { partyName: "Pune Pharmacy Distributors",  contactName: "Rajesh Joshi", phone: "+91 98765 44550", email: "finance@punepharmadistro.in",  designation: "Finance Manager",   role: "finance",    isPrimary: false, receivesReminders: true, status: "matched" },
  { partyName: "Pune Pharmacy Distributors",  contactName: "Manoj Patel",  phone: "+91 99887 11223", email: "",                              designation: "Warehouse In-Charge", role: "operations", isPrimary: false, receivesReminders: false, status: "matched" },

  // ── Surat Apparel — existing finance contact matches ──
  { partyName: "Surat Apparel Hub",           contactName: "Bhavin Patel", phone: "+91 99300 55667", email: "finance@suratapparel.in",   designation: "Finance Lead",     role: "finance",    isPrimary: true,  receivesReminders: true, status: "matched" },

  // ── Nykaa E-Retail Pvt Ltd — existing matches; user is updating Sakshi's email ──
  { partyName: "Nykaa E-Retail Pvt Ltd",      contactName: "Sakshi Rao",   phone: "+91 98200 44112", email: "sakshi.rao@nykaa.com",      designation: "AR Lead",          role: "accounting", isPrimary: true,  receivesReminders: true, status: "will-update", note: "Email changed (was ar-mumbai@nykaa.com)" },

  // ── Website Debtors — aggregated ledger, blank row prompts user to fill ──
  { partyName: "Website Debtors",                                                                                                                                                                                                                              status: "skipped",       note: "Aggregated ledger — no contact to import" },

  // ── One97 / Paytm — existing match, user updating phone ──
  { partyName: "One97 Communications (Paytm)", contactName: "Rahul Kohli", phone: "+91 99870 55103", email: "vendor-payments@paytm.com", designation: "Vendor Payments", role: "accounting", isPrimary: true,  receivesReminders: true, status: "will-update", note: "Phone changed (was +91 99870 55102)" },

  // ── Scale Global Debtors — first-time contact captured ──
  { partyName: "Scale Global Debtors",        contactName: "Kiran Patel",  phone: "+91 88220 44556", email: "accounts@scaleglobal.in",   designation: "Accounts Head",    role: "accounting", isPrimary: true,  receivesReminders: true, status: "new-contact", note: "First contact ever captured for this party" },

  // ── BIGFOOT SHIPROCKET — fuzzy name match against "Bigfoot/Shiprocket" ──
  { partyName: "BIGFOOT SHIPROCKET",          contactName: "Varun Bhalla", phone: "+91 90042 00111", email: "ar@shiprocket.com",         designation: "AR Manager",       role: "accounting", isPrimary: true,  receivesReminders: true, status: "name-mismatch",  note: "Closest match: Bigfoot/Shiprocket (91%) — confirm to merge" },

  // ── Sales & Marketing Agencies — not in Riko's RECEIVABLES master ──
  { partyName: "Sales & Marketing Agencies",  contactName: "—",            phone: "+91 99112 23344",                                                                       role: "accounting", isPrimary: true,  receivesReminders: true, status: "skipped",         note: "Party not in Riko receivables master" },
];

/** Aggregate stats for the StepTemplate copy + StepPreview chips.
 *  Computed from PARTY_CONTACTS so the modal text stays honest as
 *  the data evolves. */
export function computeBulkImportTemplateStats() {
  const totalParties = RECEIVABLES.length;
  const totalContacts = PARTY_CONTACTS.reduce((s, p) => s + p.contacts.length, 0);
  const partiesWithContact = PARTY_CONTACTS.filter((p) => p.contacts.length > 0).length;
  const blankRows = totalParties - partiesWithContact;
  const totalRows = totalContacts + blankRows;
  return { totalParties, totalContacts, partiesWithContact, blankRows, totalRows };
}

/** What event triggers a reminder. Surfaced as the primary radio
 *  in the Defaults card per the May 7 meeting MVP spec. */
export type ReminderTriggerType =
  | "on-create"          // Send the moment an invoice is created (post-RERA E-invoice)
  | "weekly"             // Weekly batch — scoops every overdue party once a week
  | "monthly"            // Monthly batch — fires on `triggerDayOfMonth` each month (Biz Analyst-style)
  | "n-days-before-due"  // N days before the due date (gentle nudge)
  | "n-days-after-due";  // N days after the due date (default + safest)

/** Where the system reads payment terms from. Voucher → Ledger → 45-day
 *  fallback per the meeting decision. Surfaces as a visual ladder in the
 *  Defaults card. */
export type PaymentTermsSource = "voucher" | "ledger" | "default";

/** Which columns the reminder body lists per outstanding bill. Mirrors
 *  Biz Analyst's "Choose columns to share" picker — operator picks any
 *  subset; "amount" + "dueOn" are usually mandatory in practice. */
export type ReminderColumnId =
  | "date"        // Invoice date
  | "refNo"       // Reference / voucher number
  | "amount"      // Pending amount (after on-account)
  | "dueOn"       // Due date
  | "overdueDays"; // Days overdue (computed)

export const REMINDER_COLUMN_PRESETS: Array<{
  id: ReminderColumnId;
  label: string;
  blurb: string;
}> = [
  { id: "date",        label: "Date",          blurb: "Invoice date" },
  { id: "refNo",       label: "Ref No.",       blurb: "Voucher number" },
  { id: "amount",      label: "Pending Amount", blurb: "Net outstanding" },
  { id: "dueOn",       label: "Due On",        blurb: "Bill due date" },
  { id: "overdueDays", label: "Overdue Days",  blurb: "Days past due" },
];

/** Who the reminder gets sent to. Default = invoice owner per meeting
 *  consensus (accounting will ignore repeated mails). */
export type ReminderRecipient = "owner" | "accounting" | "both";

/* ── Global reminder automation rules (Settings → Reminders) ── */
export interface ReminderAutomationRules {
  // ── MVP triggers (May 7 meeting) ──────────────────────────────
  /** Master enable toggle. Default OFF — must be consciously enabled. */
  enabled: boolean;
  /** Primary trigger. Default = "n-days-after-due" with offset 1 (i.e.
   *  the day a bill goes overdue, send the gentle reminder). */
  triggerType: ReminderTriggerType;
  /** N for the trigger types that need it (-before-due, -after-due). */
  triggerOffsetDays: number;
  /** Day of month (1-31) for the "monthly" trigger. Days >28 silently
   *  cap to the last day of the current month at send time. Inspired
   *  by Biz Analyst's Monthly scheduler — common SMB pattern is "1st
   *  of every month" for round-up reminders. */
  triggerDayOfMonth: number;
  /** Days to wait before payment terms fall back to default. 45 per
   *  the May 7 meeting (industry-standard SMB term). */
  paymentTermsFallbackDays: number;
  /** Default recipient. "owner" per meeting (accounting will ignore). */
  /** Legacy single-recipient pick (owner/accounting/both). Replaced
   *  by `defaultRecipientStrategy` below — kept for any older callers. */
  defaultRecipient: ReminderRecipient;
  /** Per May-7 mtg + multi-contact extension: which contacts at a
   *  party receive automated sends. Default = primary-only (the
   *  contact that came from Tally), simple. Power users can pick
   *  "all marked" to send to multiple, or "by-role" to filter. */
  defaultRecipientStrategy: ReminderRecipientStrategy;
  /** Tone preset selected by the user. "auto" = ladder by overdue days. */
  defaultTone: "auto" | ReminderTone;
  /** Default cadence between repeat reminders (in days). Applies to
   *  parties without a per-party frequencyDays override. Surfaced
   *  in the Defaults card so users see the repeat cadence upfront,
   *  not buried in Advanced > Schedule. */
  defaultFrequencyDays: number;
  /** Per-event communications — orthogonal to the cadence trigger.
   *  These fire on voucher lifecycle events, not on a periodic
   *  schedule. Both can be on simultaneously with periodic reminders. */
  /** Send invoice + payment link the moment a sales voucher posts
   *  to Tally. Credflow-style "instant invoice delivery" — keeps the
   *  customer in the loop before any reminder ever fires. */
  sendOnInvoiceCreate: boolean;
  /** Send a thank-you / payment confirmation back to the customer
   *  when their receipt voucher lands. Closes the loop, builds trust,
   *  reduces "did you receive my payment?" inbound calls. */
  sendOnPaymentReceived: boolean;

  // ── Schedule & frequency ──────────────────────────────────────
  /** Cron schedule (IST) — 10:00 AM daily per PRD. */
  cronTimeIst: string;
  /** Batch cron: daily max sends across the whole portfolio. */
  dailyBatchLimit: number;
  /** Hard cap on total sends before we stop automated reminders
   *  for a party. */
  maxRemindersPerParty: number;
  /** Parties overdue > this number of days are flagged for manual
   *  outreach (no automated sends). */
  maxOverdueThresholdDays: number;
  /** Quiet-hours window — cron won't fire outside this range. */
  quietHoursStart: string;
  quietHoursEnd: string;
  /** Skip weekends (Sat + Sun) entirely. */
  skipWeekends: boolean;
  /** Skip known Indian public holidays (hardcoded list for demo). */
  skipHolidays: boolean;
  /** Don't auto-remind for outstanding < this value. Prevents
   *  nagging customers for a ₹50 postage bill. */
  minOutstandingAmount: number;
  /** Subtract on_account credits from outstanding before urgency
   *  scoring (PRD §4.3). A party owing 5.7L with 5.1L on account
   *  ranks lower than one owing 1L fresh. */
  onAccountDeduction: boolean;

  // ── Exclusions ────────────────────────────────────────────────
  /** Party names that should NEVER receive automated reminders.
   *  Owner still has the option to send manually via the drawer. */
  blacklistedParties: string[];
  /** Parties marked as "key accounts" — automated channel is forced
   *  to "phone call" only (reminder becomes a to-do, not a WA send). */
  keyAccountParties: string[];

  // ── Escalation ────────────────────────────────────────────────
  /** After this many days with no reply, escalate to a human. */
  escalateAfterDays: number;
  /** Role that gets assigned the escalated party as a to-do. */
  escalateTo: "accounts" | "sales" | "accounts-head" | "admin";
  /** When a party crosses into Final tier, notify the owner on
   *  WhatsApp so they can intervene directly. */
  finalTierAlert: boolean;
  /** Days after final-tier send to keep trying before flagging for
   *  legal / formal recovery. */
  slaAfterFinalDays: number;

  // ── Auto-stop rules ───────────────────────────────────────────
  /** Stop reminders when a receipt voucher lands for the party. */
  stopOnPaymentReceived: boolean;
  /** Window in days: skip a reminder if a payment landed within the
   *  last N days. Credflow's "No reminders if paid recently" pattern —
   *  adds a configurable window to the existing boolean. Default 7d. */
  stopOnPaymentReceivedWindowDays: number;
  /** Suppress reminders when a Post-Dated Cheque is on file for the
   *  party. PDC handling is universal in India SMB B2B; Credflow's
   *  "No reminders if PDC Received" toggle. */
  stopOnPDCReceived: boolean;
  /** Honor WhatsApp STOP replies by auto-disabling. */
  stopOnOptOut: boolean;
  /** Detect "paying soon", "will clear", "promise" in replies and
   *  pause reminders for 7 days to avoid nagging. */
  stopOnPromiseToPay: boolean;
  /** Stop once the party has paid more than this fraction of the
   *  outstanding. 0.8 = stop after 80% paid. */
  stopOnPartialPayment: boolean;
  partialPaymentThreshold: number;

  // ── Message content controls (Biz Analyst + Credflow parity) ──
  /** When true, only outstanding bills past their due date are
   *  included in the reminder. When false (default), all open bills
   *  are listed including pre-due. Biz Analyst's "Send Due Bills only"
   *  toggle — useful when operators want a strict "you're late" tone. */
  sendOnlyDueBills: boolean;
  /** Whether to attach a ledger summary (running balance, recent
   *  vouchers) to the reminder. Credflow's "Show Ledger In Reminders"
   *  pattern — gives the recipient the full context, but inflates
   *  message length. Default ON. */
  showLedgerInReminders: boolean;
  /** Which invoice columns to include in the bill list inside the
   *  reminder body. Biz Analyst's "Columns to Share" pattern. */
  includeColumnsInReminder: ReminderColumnId[];
  /** Greeting line prepended to the message body. Supports
   *  `{partyName}` placeholder. Biz Analyst's "Greeting" customization
   *  row — small touch that makes the message feel less robotic. */
  customGreeting: string;
  /** When true, appends the company's bank account block to the
   *  reminder footer (account number, IFSC, branch). Biz Analyst's
   *  "Add Bank Account" toggle — gives the recipient one less step
   *  to settle. Default ON. */
  addBankAccount: boolean;

  // ── WABA approval status per tone ─────────────────────────────
  /** Per-tone approval state at Meta (via WAMe). Automated WA sends
   *  require "approved" templates; others fall back to email. */
  wabaApproved: boolean;
  wabaApprovalByTone: Record<ReminderTone, "approved" | "pending" | "rejected">;

  // ── Channel-specific health ───────────────────────────────────
  // WAMe — WhatsApp Business API provider, separate from MSG91 to
  // dodge high-volume ban risk on MSG91's WhatsApp BSP.
  /** WAMe credit balance. Drops as WhatsApp messages send. */
  wameCredits: number;
  /** Cost per WhatsApp message via WAMe (template rate). */
  wameCostPerMessage: number;
  /** WAMe daily cap to keep ban risk low — auto-throttle hits this. */
  wameDailyCap: number;
  /** Phone number ID registered with WAMe → Meta WABA. */
  wameSenderNumber: string;

  // MSG91 — handles email + SMS only (NOT WhatsApp).
  /** MSG91 credit balance — covers email + SMS pool. */
  msg91Credits: number;
  /** Cost per email/SMS via MSG91. */
  msg91CostPerMessage: number;
  /** SMS cost per message (DLT + carrier). */
  smsCostPerMessage: number;

  /** Display name attached to outbound emails. */
  emailFromAddress: string;
  emailReplyTo: string;
  emailSignature: string;
  /** DLT-registered header for SMS compliance. */
  smsDltHeader: string;
  smsSenderId: string;
}

export const REMINDER_AUTOMATION_DEFAULTS: ReminderAutomationRules = {
  // MVP triggers (May 7 meeting consensus)
  enabled: false,                  // OFF by default — must opt in
  triggerType: "n-days-after-due", // Safest default
  triggerOffsetDays: 1,            // 1 day after the due date
  triggerDayOfMonth: 1,            // Default 1st of month if user switches to monthly
  paymentTermsFallbackDays: 45,    // 45-day fallback per meeting
  defaultRecipient: "owner",       // (legacy — kept for back-compat)
  defaultRecipientStrategy: { kind: "primary-only" }, // ← new — simple default
  defaultFrequencyDays: 7,         // ← new — resend every 7d until paid or capped
  sendOnInvoiceCreate: true,       // ← new — Credflow-style instant invoice delivery (default ON)
  sendOnPaymentReceived: false,    // ← new — thank-you on payment (default OFF, opt-in)
  defaultTone: "auto",             // Tone ladder picks based on overdue days
  // Schedule
  cronTimeIst: "10:00",
  dailyBatchLimit: 5,
  maxRemindersPerParty: 5,
  maxOverdueThresholdDays: 180,
  quietHoursStart: "09:00",
  quietHoursEnd: "18:00",
  skipWeekends: true,
  skipHolidays: true,
  minOutstandingAmount: 500,
  onAccountDeduction: true,
  // Exclusions
  blacklistedParties: ["Scale Global Debtors"],
  keyAccountParties: ["Website Debtors"],
  // Escalation
  escalateAfterDays: 14,
  escalateTo: "accounts",
  finalTierAlert: true,
  slaAfterFinalDays: 30,
  // Auto-stop
  stopOnPaymentReceived: true,
  stopOnPaymentReceivedWindowDays: 7,  // Credflow default
  stopOnPDCReceived: true,             // Common practice in Indian SMB B2B
  stopOnOptOut: true,
  stopOnPromiseToPay: true,
  stopOnPartialPayment: true,
  partialPaymentThreshold: 0.8,
  // Message content (Biz Analyst + Credflow patterns)
  sendOnlyDueBills: false,             // Default: include pre-due bills too
  showLedgerInReminders: true,         // Default: attach ledger snapshot
  includeColumnsInReminder: ["date", "refNo", "amount", "dueOn"],
  customGreeting: "Dear {partyName} team,",
  addBankAccount: true,                // Useful 95% of the time, default ON
  // WABA
  wabaApproved: true,
  wabaApprovalByTone: {
    gentle: "approved",
    standard: "approved",
    firm: "approved",
    final: "pending",
  },
  // Channel health
  // WAMe — WhatsApp only, kept small + throttled to dodge bans
  wameCredits: 980,                  // 980 messages remaining
  wameCostPerMessage: 0.45,          // utility template rate via WAMe (slightly higher than MSG91)
  wameDailyCap: 250,                 // self-imposed cap; well below WAMe's per-tier limits
  wameSenderNumber: "+91 98765 43210",
  // MSG91 — email + SMS pool (NOT WhatsApp)
  msg91Credits: 1_420,
  msg91CostPerMessage: 0.2,
  smsCostPerMessage: 0.18,
  emailFromAddress: "yogesh@bandrasoap.in",
  emailReplyTo: "accounts@bandrasoap.in",
  emailSignature: "Yogesh Patel\nBandra Soap Pvt Ltd\n+91 98765 43210",
  smsDltHeader: "BNDSOP",
  smsSenderId: "BNDSOP",
};

/* ── Reminder analytics — demo data for the 30-day strip ── */

export interface ReminderDaySend {
  date: string; // ISO
  dayLabel: string; // "Mon 15"
  gentle: number;
  standard: number;
  firm: number;
  final: number;
}

/** Last 30 days of batch sends by tier — used by the analytics
 *  strip on Settings → Reminders. Pattern: Mon-Fri heavy, weekend
 *  light (honoring skipWeekends rule), gradual ramp as rules tuned. */
export const REMINDER_ANALYTICS_30D: {
  dailySends: ReminderDaySend[];
  replyRateByChannel: Record<ReminderChannel, number>;
  paymentCorrelation: Record<ReminderTone, { reminded: number; paidWithin7d: number; pct: number }>;
  totalSent: number;
  totalReplies: number;
  totalCollected: number;
  totalCost: number;
  creditsBurnRate: number; // credits per day
} = (() => {
  const days: ReminderDaySend[] = [];
  const end = new Date("2026-04-20");
  let totalSent = 0;
  for (let i = 29; i >= 0; i--) {
    const d = new Date(end);
    d.setDate(d.getDate() - i);
    const dow = d.getDay(); // 0=Sun, 6=Sat
    const weekend = dow === 0 || dow === 6;
    // Demo pattern: ramp up over 30d, weekend = 0
    const base = weekend ? 0 : 2 + Math.round((i < 10 ? 4 : i < 20 ? 3 : 2));
    // Tier mix: older dues = more firm/final
    const gentle = weekend ? 0 : Math.max(0, base - 1);
    const standard = weekend ? 0 : base;
    const firm = weekend ? 0 : Math.max(0, Math.round(base * 0.6));
    const final = weekend ? 0 : Math.max(0, Math.round(base * 0.3));
    const daySum = gentle + standard + firm + final;
    totalSent += daySum;
    days.push({
      date: d.toISOString().slice(0, 10),
      dayLabel: d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric" }),
      gentle,
      standard,
      firm,
      final,
    });
  }
  const totalReplies = Math.round(totalSent * 0.28);
  return {
    dailySends: days,
    replyRateByChannel: {
      whatsapp: 0.42,
      email: 0.18,
      sms: 0.09,
    },
    paymentCorrelation: {
      gentle:   { reminded: 38, paidWithin7d: 26, pct: 0.68 },
      standard: { reminded: 44, paidWithin7d: 23, pct: 0.52 },
      firm:     { reminded: 31, paidWithin7d: 12, pct: 0.39 },
      final:    { reminded: 14, paidWithin7d: 3,  pct: 0.21 },
    },
    totalSent,
    totalReplies,
    totalCollected: 8_40_000,
    totalCost: 280,
    creditsBurnRate: 15,
  };
})();

/** Live state for the Live State hero at the top of Settings →
 *  Reminders. Computed from REMINDER_SETTINGS + REMINDER_HISTORY. */
export function computeReminderLiveState() {
  const active = REMINDER_SETTINGS.filter((s) => s.enabled).length;
  const paused = REMINDER_SETTINGS.filter((s) => !!s.pauseUntil).length;
  const optedOut = PARTY_CONTACTS.filter((c) => c.optedOut).length;
  // Queued for next batch = parties whose nextReminderAt <= today+1
  const tomorrow = new Date("2026-04-21").getTime();
  const queued = REMINDER_SETTINGS.filter((s) => {
    if (!s.enabled) return false;
    if (!s.nextReminderAt) return false;
    return new Date(s.nextReminderAt).getTime() <= tomorrow;
  }).length;
  const sentThisMonth = REMINDER_HISTORY.filter((h) => {
    const d = new Date(h.sentAt);
    return d.getFullYear() === 2026 && d.getMonth() === 3; // April 2026
  }).length;
  return {
    active,
    paused,
    optedOut,
    queued,
    sentThisMonth,
    replyRate: 0.34,
    collectedThisMonth: 8_40_000,
  };
}

/* ──────────────────────────────────────────────────────────────────
   Reminder MVP helpers (May 7 2026 meeting deliverables)
   ────────────────────────────────────────────────────────────────── */

/** Setup gate state. Drives the 3-step setup card at the top of the
 *  Reminders tab. Each step is "done" or "needs action" and the user
 *  must complete them in order before reminders fire. */
export function computeReminderSetupGate(rules: ReminderAutomationRules) {
  const totalParties = RECEIVABLES.length;
  const partiesWithPhone = RECEIVABLES.filter((r) => {
    const c = getPartyContact(r.name);
    return !!c.phone;
  }).length;
  const missingContacts = totalParties - partiesWithPhone;

  // Gate logic per May 7 mtg: contacts must be IMPORTED (at least once) before
  // master toggle is unlocked, but partial coverage is OK — parties without a
  // contact are simply skipped by the cron at send time, they don't block
  // automation for the rest. The "N missing" warning still surfaces on the
  // Setup row so users know to backfill.
  const contactsImported = partiesWithPhone > 0;
  // Setup row is "fully done" only when 100% covered — drives the green ✓
  const contactsFullyImported = missingContacts === 0;

  return {
    /** Toggle is unlocked when at least one party can receive a reminder. */
    contactsImported,
    /** Setup row shows green ✓ only when all parties have contacts. */
    contactsFullyImported,
    contactsImportedCount: partiesWithPhone,
    contactsMissingCount: missingContacts,
    totalParties,
    enabled: rules.enabled,
    /** "Sensible defaults are set" — true when triggerType is non-default
     *  OR user explicitly saved (we treat REMINDER_AUTOMATION_DEFAULTS as
     *  the unsaved state). For demo: just check enabled flag. */
    defaultsConfigured: rules.enabled,
    /** Convenience: cron will fire if at least one party is reachable + on. */
    canFire: contactsImported && rules.enabled,
  };
}

/* ═══════════════════════════════════════════════════════════════
   Eligibility engine — the rule layer that decides which parties
   get auto-reminded, which need owner review, and which are locked
   out (manual-only).

   Built around Tally's reality:
   - Net outstanding is Tally's closing Dr balance — already
     subtracts on-account (per Snehal correction).
   - On-account is the unmatched receipts balance — a smell of
     incomplete reconciliation, NOT a credit to re-subtract.
   - When on-account ≥ outstanding, the customer paid more than
     they owe net. Reminding them is wrong — reconciliation in
     Tally fixes it. Riko surfaces the case, Tally fixes it.
   ═══════════════════════════════════════════════════════════════ */

/** Verdict bucket for the catch-up sweep. Drives the per-party
 *  reminder-enabled toggle's default state. */
export type ReminderEligibilityVerdict =
  | "enabled"      // Auto-enroll. Default ON. User can flip OFF on party-360.
  | "needs-review" // Default OFF, but the user can flip ON per party.
  | "locked";      // Default OFF, dimmed. Manual reminders only via WAMe.

/** Specific reason codes for why a party landed in its verdict bucket.
 *  Used to drive the explanation copy in the catch-up modal + the
 *  party-360 tooltip. */
export type ReminderLockReason =
  | "no-contact"            // Party has no phone or email
  | "small-amount"          // Net outstanding ≤ ₹500 threshold
  | "blacklisted"           // Party on blacklist
  | "aggregated-ledger"     // Generic ledger like "Website Debtors"
  | "on-account-exceeds"    // On-account ≥ outstanding (contra)
  | "dead-relationship"     // > 180 days inactive AND no payment history
  | "on-account-significant"// On-account / outstanding > 0.5 — needs review
  | "old-overdue-no-history"// Oldest unpaid > 180d AND no payment history
  | "old-overdue-known"     // Oldest unpaid > 180d but has payment history
  | "stale-activity"        // No activity 90-180d, has contact + history
  | "key-account"           // On the key-accounts list — owner approves each touch
  | "clean";                // No flags — auto-enrolled

/** Thresholds. Tally-aware defaults — informed by 12 May audit of
 *  Bandra Soap's 16 parties and Snehal's contra-settlement walkthrough. */
export const REMINDER_ELIGIBILITY_THRESHOLDS = {
  /** Below this net amount, not worth chasing. */
  minOutstanding: 500,
  /** On-account ratio (onAccount / outstanding) above which we LOCK
   *  the party — their unmatched receipts already cover or exceed
   *  what they owe net. */
  onAccountLockRatio: 1.0,
  /** On-account ratio above which we send to REVIEW (user opts in
   *  per party) — significant unmatched cash, reconciliation should
   *  happen before reminding. */
  onAccountReviewRatio: 0.5,
  /** Days inactive after which a party without payment history is
   *  considered a dead relationship — LOCK. */
  deadRelationshipDays: 180,
  /** Days inactive after which a party with payment history needs
   *  REVIEW (not auto). */
  staleActivityDays: 90,
  /** Oldest-unpaid-bill age above which we LOCK or require REVIEW
   *  depending on payment history. Aligned with the tone-ladder
   *  cutoff (120d = boundary between firm and final). Past this,
   *  the only applicable tone is final, which never auto-fires —
   *  so the party belongs in REVIEW (or LOCK if no payment history),
   *  not auto-enroll. */
  oldestUnpaidLockDays: 120,
} as const;

/** Human-readable label for a lock/review reason. Used in the
 *  catch-up modal and party-360 tooltips. */
export const REMINDER_LOCK_LABELS: Record<ReminderLockReason, string> = {
  "no-contact":             "No phone or email on file",
  "small-amount":           "Net outstanding ≤ ₹500",
  "blacklisted":            "Party is on your blacklist",
  "aggregated-ledger":      "Aggregated ledger — no single recipient",
  "on-account-exceeds":     "On-account credit ≥ outstanding (reconcile first)",
  "dead-relationship":      "No activity in 180+ days + no payment history",
  "on-account-significant": "On-account is >50% of outstanding (review)",
  "old-overdue-no-history": "Oldest bill > 180d + no payment history",
  "old-overdue-known":      "Oldest bill > 180d (review)",
  "stale-activity":         "No activity in 90+ days (review)",
  "key-account":            "Key account — confirm each send",
  "clean":                  "Active relationship, ready to auto-remind",
};

/** Result of evaluating a single party against the eligibility rules.
 *  Returned by computePartyEligibility. */
export interface PartyEligibility {
  partyName: string;
  verdict: ReminderEligibilityVerdict;
  reason: ReminderLockReason;
  label: string;            // Human-readable, from REMINDER_LOCK_LABELS
  onAccountRatio: number;   // For UI display
  netOutstanding: number;
  oldestUnpaidDays: number;
  hasContact: boolean;
  hasPaymentHistory: boolean;
  daysSinceLastActivity: number;
}

/** Pure function — evaluates one party against the rules.
 *  No side effects. Drive the catch-up modal off this. */
export function computePartyEligibility(
  party: Receivable,
  rules: ReminderAutomationRules = REMINDER_AUTOMATION_DEFAULTS,
): PartyEligibility {
  const t = REMINDER_ELIGIBILITY_THRESHOLDS;
  const contact = getPartyContact(party.name);
  const hasContact = !!contact.phone || !!contact.email;
  const hasPaymentHistory = party.avgPayDays != null;
  const onAccount = party.onAccount ?? 0;
  const onAccountRatio = party.amount > 0 ? onAccount / party.amount : 0;
  const daysSince = party.daysSinceLastActivity ?? party.days;
  const oldestUnpaidDays = party.days;

  const base = {
    partyName: party.name,
    onAccountRatio,
    netOutstanding: party.amount,
    oldestUnpaidDays,
    hasContact,
    hasPaymentHistory,
    daysSinceLastActivity: daysSince,
  };

  // ── HARD LOCKS (no override possible) ──────────────────────────

  if (party.isAggregatedLedger) {
    return { ...base, verdict: "locked", reason: "aggregated-ledger",
      label: REMINDER_LOCK_LABELS["aggregated-ledger"] };
  }
  if (!hasContact) {
    return { ...base, verdict: "locked", reason: "no-contact",
      label: REMINDER_LOCK_LABELS["no-contact"] };
  }
  if (party.amount <= t.minOutstanding) {
    return { ...base, verdict: "locked", reason: "small-amount",
      label: REMINDER_LOCK_LABELS["small-amount"] };
  }
  if (rules.blacklistedParties.includes(party.name)) {
    return { ...base, verdict: "locked", reason: "blacklisted",
      label: REMINDER_LOCK_LABELS.blacklisted };
  }

  // Contra-settlement: customer's unmatched cash already covers what they owe net.
  // This is the "Klub Works" case from the 12 May audit.
  if (onAccountRatio >= t.onAccountLockRatio) {
    return { ...base, verdict: "locked", reason: "on-account-exceeds",
      label: REMINDER_LOCK_LABELS["on-account-exceeds"] };
  }

  // Dead relationship: long inactivity + no payment history we can lean on.
  if (daysSince > t.deadRelationshipDays && !hasPaymentHistory) {
    return { ...base, verdict: "locked", reason: "dead-relationship",
      label: REMINDER_LOCK_LABELS["dead-relationship"] };
  }

  // ── REVIEW (default OFF, user can flip ON per party) ───────────

  if (rules.keyAccountParties.includes(party.name)) {
    return { ...base, verdict: "needs-review", reason: "key-account",
      label: REMINDER_LOCK_LABELS["key-account"] };
  }

  if (onAccountRatio > t.onAccountReviewRatio) {
    return { ...base, verdict: "needs-review", reason: "on-account-significant",
      label: REMINDER_LOCK_LABELS["on-account-significant"] };
  }

  if (oldestUnpaidDays > t.oldestUnpaidLockDays) {
    if (!hasPaymentHistory) {
      return { ...base, verdict: "needs-review", reason: "old-overdue-no-history",
        label: REMINDER_LOCK_LABELS["old-overdue-no-history"] };
    }
    return { ...base, verdict: "needs-review", reason: "old-overdue-known",
      label: REMINDER_LOCK_LABELS["old-overdue-known"] };
  }

  if (daysSince > t.staleActivityDays) {
    return { ...base, verdict: "needs-review", reason: "stale-activity",
      label: REMINDER_LOCK_LABELS["stale-activity"] };
  }

  // ── AUTO-ENROLL ────────────────────────────────────────────────
  return { ...base, verdict: "enabled", reason: "clean",
    label: REMINDER_LOCK_LABELS.clean };
}

/** Three-bucket aggregate for the catch-up sweep modal. */
export interface CatchUpBuckets {
  autoEnroll: PartyEligibility[];
  needsReview: PartyEligibility[];
  locked: PartyEligibility[];
  totals: {
    autoEnroll: number;
    needsReview: number;
    locked: number;
    collectibleAmount: number;     // Sum of net outstanding for auto + review
    lockedAmount: number;          // Sum locked out — visibility for reconciliation
    unallocatedOnAccount: number;  // Sum of on-account across locked parties
  };
}

/** Bucket every receivable into auto-enroll / review / locked.
 *  Sorted within each bucket by net outstanding descending. */
export function computeCatchUpBuckets(
  rules: ReminderAutomationRules = REMINDER_AUTOMATION_DEFAULTS,
  rows: Receivable[] = RECEIVABLES,
): CatchUpBuckets {
  const evals = rows.map((r) => computePartyEligibility(r, rules));

  const autoEnroll  = evals.filter((e) => e.verdict === "enabled")
    .sort((a, b) => b.netOutstanding - a.netOutstanding);
  const needsReview = evals.filter((e) => e.verdict === "needs-review")
    .sort((a, b) => b.netOutstanding - a.netOutstanding);
  const locked      = evals.filter((e) => e.verdict === "locked")
    .sort((a, b) => b.netOutstanding - a.netOutstanding);

  const sum = (arr: PartyEligibility[]) =>
    arr.reduce((s, e) => s + e.netOutstanding, 0);

  // Unallocated on-account sum from the locked bucket — the reconciliation
  // surface area. Surface this in the catch-up modal so the user sees the
  // unblocking work, not just the lock.
  const unallocatedOnAccount = locked.reduce(
    (s, e) => s + (e.onAccountRatio * e.netOutstanding),
    0,
  );

  return {
    autoEnroll,
    needsReview,
    locked,
    totals: {
      autoEnroll: autoEnroll.length,
      needsReview: needsReview.length,
      locked: locked.length,
      collectibleAmount: sum(autoEnroll) + sum(needsReview),
      lockedAmount: sum(locked),
      unallocatedOnAccount,
    },
  };
}

/** Pick the right tone for a party based on the oldest unpaid bill's age.
 *  Breakpoints tuned per 13 May competitive analysis — Indian B2B payment
 *  terms run 30-90 days, so the original 7d gentle was too aggressive.
 *
 *  Final tone (180+) is NEVER returned for auto-sending. Callers must
 *  treat "final" as a manual-confirmation-required state. */
export function pickToneByAge(oldestUnpaidDays: number): ReminderTone {
  if (oldestUnpaidDays <= 14)  return "gentle";
  if (oldestUnpaidDays <= 45)  return "standard";
  if (oldestUnpaidDays <= 120) return "firm";
  return "final"; // Manual confirm required, never auto
}

/** ROI attribution for the dashboard tile + monthly reports.
 *  Returns null when both totalsAreZero (per meeting: hide when zero). */
export function computeReminderAttribution(): {
  remindersSent: number;
  paymentsAttributed: number;
  amountAttributed: number;
  bestTone: ReminderTone | null;
  bestTonePct: number;
  monthLabel: string;
} | null {
  const monthHistory = REMINDER_HISTORY.filter((h) => {
    const d = new Date(h.sentAt);
    return d.getFullYear() === 2026 && d.getMonth() === 3; // April 2026
  });
  const remindersSent = monthHistory.length;
  const credited = monthHistory.filter((h) => !!h.attributedPaymentAmount);
  const paymentsAttributed = credited.length;
  const amountAttributed = credited.reduce(
    (s, h) => s + (h.attributedPaymentAmount ?? 0),
    0,
  );
  // Per the meeting decision: hide the metric when totals are zero.
  if (remindersSent === 0 && amountAttributed === 0) return null;

  // Best-performing tone: from the 30d analytics correlation map
  let bestTone: ReminderTone | null = null;
  let bestTonePct = 0;
  for (const [tone, v] of Object.entries(REMINDER_ANALYTICS_30D.paymentCorrelation)) {
    if (v.pct > bestTonePct) {
      bestTonePct = v.pct;
      bestTone = tone as ReminderTone;
    }
  }

  return {
    remindersSent,
    paymentsAttributed,
    amountAttributed,
    bestTone,
    bestTonePct,
    monthLabel: "April 2026",
  };
}

/** Average days between reminder send and the receipt voucher that
 *  Riko attributes to it. Powers the "Avg time to pay" tile in the
 *  default Numbers panel. Returns null when no attribution exists. */
export function computeAvgTimeToPayDays(): number | null {
  // Mock: derive from REMINDER_HISTORY items that have both sentAt
  // and clickedPayLinkAt (proxy for "paid soon after reminder").
  const paid = REMINDER_HISTORY.filter(
    (h) => h.attributedPaymentAmount && h.clickedPayLinkAt && h.sentAt,
  );
  if (paid.length === 0) return null;
  const totalDays = paid.reduce((sum, h) => {
    const sent = new Date(h.sentAt).getTime();
    const clicked = new Date(h.clickedPayLinkAt!).getTime();
    return sum + (clicked - sent) / (1000 * 60 * 60 * 24);
  }, 0);
  return totalDays / paid.length;
}

/** Top reply-rate channel for AUTOMATION — drives the "Reply rate"
 *  tile's subtitle. WhatsApp is excluded because automation doesn't
 *  route through it (manual sends only via WAMe in Outstanding).
 *  Quoting WhatsApp's reply rate here would mislead users into
 *  thinking they could lean on WA for chase-cadence wins. */
export function bestReplyChannel(): { channel: ReminderChannel; pct: number } {
  const map = REMINDER_ANALYTICS_30D.replyRateByChannel;
  const AUTO_CHANNELS: ReminderChannel[] = ["email", "sms"];
  let best: ReminderChannel = "email";
  let bestPct = 0;
  for (const ch of AUTO_CHANNELS) {
    const pct = map[ch];
    if (pct > bestPct) { best = ch; bestPct = pct; }
  }
  return { channel: best, pct: bestPct };
}

/** Build a preview of the repeat-cadence schedule for a hypothetical
 *  party. Drives the timeline strip in the Defaults > Follow-up
 *  cadence section so users see exactly when the next 5 reminders
 *  fire and what tone each one carries.
 *
 *  Returns N+1 entries: N reminders + a final "escalate" milestone. */
export interface ScheduledReminder {
  /** Days from due date (or invoice creation, depending on triggerType). */
  dayOffset: number;
  /** Index in the sequence (1-based) — first reminder is sequence 1. */
  sequence: number;
  /** Resolved tone based on `recommendTone` ladder + days overdue. */
  tone: ReminderTone;
  /** Human label for the tone bucket. */
  toneLabel: string;
  /** What happens at this point — "Send" or "Escalate to manual review". */
  action: "send" | "escalate";
}

export function computeReminderSchedule(rules: ReminderAutomationRules): ScheduledReminder[] {
  // First send is at triggerOffsetDays after due (or 0 for on-create / weekly).
  // Subsequent sends are every defaultFrequencyDays days, up to maxRemindersPerParty.
  const firstDay =
    rules.triggerType === "n-days-after-due" ? rules.triggerOffsetDays
    : rules.triggerType === "n-days-before-due" ? -rules.triggerOffsetDays
    : 0;

  const out: ScheduledReminder[] = [];
  for (let i = 0; i < rules.maxRemindersPerParty; i++) {
    const dayOffset = firstDay + i * rules.defaultFrequencyDays;
    // For the tone ladder we use days-overdue, so negative offsets clamp to 0
    const overdue = Math.max(0, dayOffset);
    const tone =
      rules.defaultTone === "auto" ? recommendTone(overdue) : rules.defaultTone;
    const toneLabel = tone.charAt(0).toUpperCase() + tone.slice(1);
    out.push({ dayOffset, sequence: i + 1, tone, toneLabel, action: "send" });
  }
  // Append the escalation milestone at +escalateAfterDays past the last send
  // (or use rules.maxOverdueThresholdDays — whichever is sooner).
  const last = out[out.length - 1]?.dayOffset ?? firstDay;
  const escalateAt = Math.min(
    last + rules.escalateAfterDays,
    rules.maxOverdueThresholdDays,
  );
  out.push({
    dayOffset: escalateAt,
    sequence: out.length + 1,
    tone: "final",
    toneLabel: "Escalate",
    action: "escalate",
  });
  return out;
}

/** 30-day daily-sends sparkline data — one bar per day, colored by
 *  dominant tone. Drives the mini chart below the Numbers tiles. */
export function computeDailySendsSparkline() {
  return REMINDER_ANALYTICS_30D.dailySends.map((d) => ({
    date: d.date,
    dayLabel: d.dayLabel,
    total: d.gentle + d.standard + d.firm + d.final,
    gentle: d.gentle,
    standard: d.standard,
    firm: d.firm,
    final: d.final,
  }));
}

/* ──────────────────────────────────────────────────────────────────
   Template approval — providers (Meta WABA / TRAI DLT / Email)
   require approval before automated sends fire. Templates are not
   freely user-editable; revisions go through a review queue.
   ────────────────────────────────────────────────────────────────── */

export type TemplateApprovalStatus =
  | "approved"   // Provider greenlit — can fire automated sends
  | "pending"    // Submitted, in review queue
  | "rejected"   // Provider declined — needs revision before resubmit
  | "draft";     // User edits saved locally, not yet submitted

export interface TemplateApprovalMeta {
  status: TemplateApprovalStatus;
  /** Provider that owns approval for this channel. */
  reviewer: string;
  /** Estimated review time the provider commits to. */
  slaLabel: string;
  /** ISO when last submitted (only if status !== "approved-from-day-1"). */
  submittedAt?: string;
  approvedAt?: string;
  /** Provider rejection reason (when status === "rejected"). */
  rejectionReason?: string;
  /** Number of times this template has been revised. */
  revisions: number;
  /** Pending revision body — locked under review. */
  pendingRevisionBody?: string;
}

/** Per-channel reviewer + provider + SLA. WhatsApp routes through WAMe
 *  (a WhatsApp Business API provider) — kept separate from MSG91 because
 *  high-volume reminder sends through MSG91's WhatsApp BSP carry a real
 *  ban risk. MSG91 handles email + SMS where deliverability is calmer. */
export const TEMPLATE_REVIEWERS: Record<ReminderChannel, { reviewer: string; provider: string; sla: string }> = {
  whatsapp: { reviewer: "Meta WABA",       provider: "WAMe",   sla: "24–48 hours" },
  email:    { reviewer: "Resend",          provider: "MSG91",  sla: "Instant (domain verified)" },
  sms:      { reviewer: "TRAI DLT",        provider: "MSG91",  sla: "3–5 business days" },
};

/** Map: `${tone}-${channel}` → approval meta. Seed mixes statuses so
 *  the demo shows the full state ladder (approved/pending/rejected/draft). */
export const TEMPLATE_APPROVAL: Record<string, TemplateApprovalMeta> = {
  // Gentle
  "gentle-whatsapp":  { status: "approved", reviewer: "Meta WABA",  slaLabel: "24–48h", approvedAt: "2026-02-12T10:00:00+05:30", revisions: 0 },
  "gentle-email":     { status: "approved", reviewer: "Resend",     slaLabel: "Instant", approvedAt: "2026-02-12T10:00:00+05:30", revisions: 0 },
  "gentle-sms":       { status: "approved", reviewer: "TRAI DLT",   slaLabel: "3–5d",    approvedAt: "2026-02-15T10:00:00+05:30", revisions: 0 },
  // Standard
  "standard-whatsapp": { status: "approved", reviewer: "Meta WABA", slaLabel: "24–48h",  approvedAt: "2026-02-12T10:00:00+05:30", revisions: 1 },
  "standard-email":    { status: "approved", reviewer: "Resend",    slaLabel: "Instant", approvedAt: "2026-02-12T10:00:00+05:30", revisions: 0 },
  "standard-sms":      { status: "approved", reviewer: "TRAI DLT",  slaLabel: "3–5d",    approvedAt: "2026-02-18T10:00:00+05:30", revisions: 0 },
  // Firm
  "firm-whatsapp": { status: "pending", reviewer: "Meta WABA",  slaLabel: "24–48h", submittedAt: "2026-04-19T15:30:00+05:30", revisions: 2, pendingRevisionBody: "Dear {party_name}, your invoice of {net_amount} is past due {days_overdue} days. Please clear at the earliest to avoid escalation. — {company_name}" },
  "firm-email":    { status: "approved", reviewer: "Resend",    slaLabel: "Instant", approvedAt: "2026-02-20T10:00:00+05:30", revisions: 0 },
  "firm-sms":      { status: "rejected", reviewer: "TRAI DLT",  slaLabel: "3–5d",    submittedAt: "2026-04-15T10:00:00+05:30", revisions: 1, rejectionReason: "Promotional language flagged — TRAI DLT only allows transactional headers (BNDSOP_T) for payment reminders." },
  // Final
  "final-whatsapp": { status: "pending",  reviewer: "Meta WABA", slaLabel: "24–48h", submittedAt: "2026-04-21T09:00:00+05:30", revisions: 0 },
  "final-email":    { status: "approved", reviewer: "Resend",    slaLabel: "Instant", approvedAt: "2026-03-01T10:00:00+05:30", revisions: 0 },
  "final-sms":      { status: "draft",    reviewer: "TRAI DLT",  slaLabel: "3–5d",    revisions: 0, pendingRevisionBody: "BNDSOP: Final notice — {net_amount} overdue since {due_date}. Clear within 7 days or escalation will follow." },
};

export function getTemplateApproval(tone: ReminderTone, channel: ReminderChannel): TemplateApprovalMeta {
  return TEMPLATE_APPROVAL[`${tone}-${channel}`] ?? { status: "draft", reviewer: "—", slaLabel: "—", revisions: 0 };
}

/** Build the Monitor view rows. Each row is one upcoming or past reminder
 *  for one party, sorted by nextReminderAt asc. */
export interface ReminderMonitorRow {
  partyName: string;
  amount: number;
  daysOverdue: number;
  contact: PartyContact;
  /** "Tomorrow 10:00" / "Today 10:00" / "Paused until May 1" / "—" */
  nextLabel: string;
  /** ISO of the next scheduled send. Undefined when paused/disabled. */
  nextAt?: string;
  /** Resolved trigger reason: "1d after due", "Weekly batch", etc. */
  triggerReason: string;
  status: "queued" | "paused" | "disabled" | "needs-contact" | "needs-manual";
  channels: ReminderChannel[];
  lastSentLabel: string;
  /** % opens out of last 5 sends (or null if no history). */
  openRate: number | null;
  /** True if this reminder produced a payment within 7d. */
  attributedPayment: boolean;
}

export function buildReminderMonitor(
  rules: ReminderAutomationRules,
): ReminderMonitorRow[] {
  const today = new Date("2026-04-21");
  const todayStr = today.toISOString().slice(0, 10);
  const tomorrowStr = new Date(today.getTime() + 86400_000).toISOString().slice(0, 10);

  return RECEIVABLES.map((r): ReminderMonitorRow => {
    const settings = getReminderSettings(r.name);
    const contact = getPartyContact(r.name);
    const history = getPartyReminderHistory(r.name, 5);

    // Resolve status
    let status: ReminderMonitorRow["status"] = "disabled";
    let nextLabel = "—";
    let nextAt: string | undefined;

    if (!contact.phone && !contact.email) {
      status = "needs-contact";
      nextLabel = "Contact missing";
    } else if (contact.optedOut) {
      status = "needs-manual";
      nextLabel = "Opted out";
    } else if (r.days > rules.maxOverdueThresholdDays) {
      status = "needs-manual";
      nextLabel = `${r.days}d overdue · manual handoff`;
    } else if (settings?.pauseUntil) {
      status = "paused";
      const d = new Date(settings.pauseUntil);
      nextLabel = `Paused until ${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`;
    } else if (settings?.enabled && rules.enabled && settings.nextReminderAt) {
      status = "queued";
      nextAt = settings.nextReminderAt;
      const next = new Date(settings.nextReminderAt).toISOString().slice(0, 10);
      if (next === todayStr) nextLabel = `Today ${rules.cronTimeIst}`;
      else if (next === tomorrowStr) nextLabel = `Tomorrow ${rules.cronTimeIst}`;
      else {
        const d = new Date(settings.nextReminderAt);
        nextLabel = d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) + ` ${rules.cronTimeIst}`;
      }
    } else {
      status = "disabled";
      nextLabel = settings ? "Disabled" : "Not configured";
    }

    // Trigger reason — derived from rules
    const ordinal = (n: number) => {
      const s = ["th", "st", "nd", "rd"];
      const v = n % 100;
      return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]);
    };
    let triggerReason: string;
    switch (rules.triggerType) {
      case "on-create": triggerReason = "On invoice create"; break;
      case "weekly": triggerReason = "Weekly batch"; break;
      case "monthly": triggerReason = `Monthly · ${ordinal(rules.triggerDayOfMonth)}`; break;
      case "n-days-before-due": triggerReason = `${rules.triggerOffsetDays}d before due`; break;
      case "n-days-after-due": triggerReason = `${rules.triggerOffsetDays}d after due`; break;
    }

    // Open rate
    const opens = history.filter((h) => !!h.openedAt).length;
    const openRate = history.length > 0 ? opens / history.length : null;

    return {
      partyName: r.name,
      amount: r.amount,
      daysOverdue: r.days,
      contact,
      nextLabel,
      nextAt,
      triggerReason,
      status,
      // Fallback to email — automation doesn't route through WhatsApp.
      // Parties without REMINDER_SETTINGS still appear in the Monitor
      // (e.g. Website Debtors with no contact), so a sensible auto
      // channel default keeps the dot column honest.
      channels: settings?.channels ?? ["email"],
      lastSentLabel: lastRemindedLabel(r.name),
      openRate,
      attributedPayment: history.some((h) => !!h.attributedPaymentAmount),
    };
  });
}

/** Filter chips for the Monitor table. Maps to ReminderMonitorRow.status
 *  plus a couple of convenience filters. */
export type ReminderMonitorFilter =
  | "all"
  | "scheduled-today"
  | "scheduled-tomorrow"
  | "needs-contact"
  | "paused"
  | "needs-manual";

export const REMINDER_MONITOR_FILTERS: Array<{
  id: ReminderMonitorFilter;
  label: string;
}> = [
  { id: "all",                label: "All" },
  { id: "scheduled-today",    label: "Today" },
  { id: "scheduled-tomorrow", label: "Tomorrow" },
  { id: "needs-contact",      label: "Missing contact" },
  { id: "paused",             label: "Paused" },
  { id: "needs-manual",       label: "Manual handoff" },
];

export function filterMonitorRows(
  rows: ReminderMonitorRow[],
  filter: ReminderMonitorFilter,
  rules: ReminderAutomationRules,
): ReminderMonitorRow[] {
  if (filter === "all") return rows;
  const today = new Date("2026-04-21").toISOString().slice(0, 10);
  const tomorrow = new Date("2026-04-22").toISOString().slice(0, 10);
  void rules;
  return rows.filter((row) => {
    if (filter === "scheduled-today")
      return row.status === "queued" && row.nextAt && row.nextAt.slice(0, 10) === today;
    if (filter === "scheduled-tomorrow")
      return row.status === "queued" && row.nextAt && row.nextAt.slice(0, 10) === tomorrow;
    if (filter === "needs-contact") return row.status === "needs-contact";
    if (filter === "paused") return row.status === "paused";
    if (filter === "needs-manual") return row.status === "needs-manual";
    return true;
  });
}

/** Tone preset chips for the Defaults card. Each is a 3-second elevator
 *  pitch shown above the picker — meeting wanted "3 presets + custom". */
export const REMINDER_TONE_PRESETS: Array<{
  id: ReminderTone;
  label: string;
  daysBucket: string;
  blurb: string;
}> = [
  { id: "gentle",   label: "Gentle",   daysBucket: "≤ 7d",   blurb: "Polite nudge for fresh dues. Best for first-time reminders." },
  { id: "standard", label: "Standard", daysBucket: "8–30d",  blurb: "Direct ask with invoice number + days overdue." },
  { id: "firm",     label: "Firm",     daysBucket: "31–180d", blurb: "Urgent escalation — flags weekly until paid." },
];

/** Trigger preset radio options for the cadence picker. Each is a
 *  row in the "When to send" picker — these are mutually exclusive
 *  (you can only pick one cadence). The "On invoice creation"
 *  pattern was moved to a separate Per-event communications toggle
 *  since it's a lifecycle event, not a cadence. */
export const REMINDER_TRIGGER_PRESETS: Array<{
  id: ReminderTriggerType;
  label: string;
  blurb: string;
  recommended?: boolean;
}> = [
  { id: "n-days-after-due",  label: "N days after due",   blurb: "Wait until a bill goes overdue, then nudge daily.", recommended: true },
  { id: "n-days-before-due", label: "N days before due",  blurb: "Pre-emptive — soft reminder before the deadline." },
  { id: "weekly",            label: "Weekly batch",       blurb: "Every Monday 10am, scoop everything overdue." },
  { id: "monthly",           label: "Monthly batch",      blurb: "Pick a date — 1st of every month, etc. (Biz Analyst-style)." },
];

/** 1st → "1st", 2nd → "2nd", … 11th → "11th". English ordinals for
 *  the Monthly cadence preview. */
export function ordinalDay(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]);
}

/** Compute the next batch firing date label for the cadence preview.
 *  Uses the demo's stable "today" (20 Apr 2026) so the prototype shows
 *  predictable output regardless of when it's opened.
 *
 *  Returns formatted strings like:
 *  - "tomorrow"                       → daily/after-due/before-due/weekly
 *  - "May 1" / "today" / "1st of next month" → monthly
 */
export function nextBatchDateLabel(rules: ReminderAutomationRules): string {
  // Stable demo today: keeps the prototype's preview text predictable.
  const today = new Date("2026-04-20T00:00:00+05:30");
  if (rules.triggerType !== "monthly") return "tomorrow";

  const day = Math.max(1, Math.min(31, rules.triggerDayOfMonth));
  // Find next occurrence of day-of-month.
  const tryThisMonth = new Date(today);
  tryThisMonth.setDate(day);
  // If day > last-day-of-month, JS rolls over; clamp to actual month-end.
  if (tryThisMonth.getMonth() !== today.getMonth()) {
    tryThisMonth.setDate(0); // Rolls back to last day of original month.
  }

  let target: Date;
  if (tryThisMonth.getTime() > today.getTime()) {
    target = tryThisMonth;
  } else {
    // Next month — handle Dec→Jan rollover, also clamp Feb 30 → Feb 28/29.
    const nextMonth = new Date(today);
    nextMonth.setMonth(today.getMonth() + 1);
    nextMonth.setDate(day);
    if (nextMonth.getMonth() !== (today.getMonth() + 1) % 12) {
      nextMonth.setDate(0);
    }
    target = nextMonth;
  }

  return target.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

