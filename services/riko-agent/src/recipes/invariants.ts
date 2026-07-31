/* ═══════════════════════════════════════════════════════════════
   Recipe INVARIANTS — properties that must hold for every company, in every environment.

   WHY THIS EXISTS, and why it is the strongest of the three checks we have:

     A pinned-value snapshot (see __tests__/golden-synthetic.test.ts) only catches CHANGE. It
     cannot tell a right number from a wrong one — it was right when someone recorded it, and
     that is the whole of its authority.

     Tying correctness to one real company does not work either. Company ids differ per
     environment (Bandra Soap is 77 on dev, 3 on prod), a test company's books are incomplete and
     drift, and one company's shape is not every customer's shape.

     Invariants sidestep both problems. They are RELATIONSHIPS between metrics that arithmetic and
     accounting force to be true regardless of whose books they are — so they can run in CI against
     synthetic data AND live against any real company, in any environment, on demand.

   WHAT THEY CATCH that nothing else does:
     • inverted operands  — swapping current_ratio's terms gives 1.64 instead of 0.61; both look
       plausible, but quick_ratio ≤ current_ratio then fails
     • sign flips         — a credit-balance group read without negation turns profit into loss
     • wrong window       — a period figure read as point-in-time breaks the composite identities
     • a composite drifting away from the parts it is supposed to be made of

   DESIGN RULE: a violation must mean a real defect. An invariant that fires on legitimate books
   is worse than no invariant, because it trains people to ignore the output. So every rule here
   is checked against real company data as well as synthetic before it ships, `skipped` is a
   first-class outcome (a metric that is absent or not-computable is NOT a violation), and
   tolerances are relative rather than exact.
   ═══════════════════════════════════════════════════════════════ */

export interface ComputedMetric {
  value?: number;
  notComputable?: string;
  unit: string;
}

/** recipe name → what it computed for one company/period. */
export type Computed = Record<string, ComputedMetric>;

export interface Invariant {
  name: string;
  /** Recipes this rule reads. If any is missing or not-computable, the rule is SKIPPED. */
  needs: string[];
  /** The bug class this catches — shown to the admin, so it must say something useful. */
  why: string;
  /** Return true when the invariant HOLDS. `v` is guaranteed present for every name in `needs`. */
  holds(v: (name: string) => number): boolean;
  /** Human-readable actual values, for the violation message. */
  detail?(v: (name: string) => number): string;
}

export interface Violation {
  invariant: string;
  why: string;
  detail: string;
}

export interface InvariantReport {
  checked: number;
  skipped: string[];
  violations: Violation[];
}

/* Relative comparison. Absolute equality is wrong here: these values come from summing many
   rows, and ₹1 of floating-point drift on a ₹2.8-crore balance sheet is not a defect. */
const REL = 1e-6;
const near = (a: number, b: number, rel = REL): boolean => {
  const scale = Math.max(Math.abs(a), Math.abs(b), 1);
  return Math.abs(a - b) / scale <= rel;
};
// Paisa preserved — a near-miss invariant is exactly where a sub-rupee discrepancy matters, and
// rounding the detail string hid the difference it was printed to explain.
const inr = (n: number): string => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const INVARIANTS: Invariant[] = [
  // ── the ratio ordering that catches an operand swap ──
  {
    name: "quick_ratio ≤ current_ratio",
    needs: ["quick_ratio", "current_ratio"],
    why: "Quick assets are current assets MINUS stock, so the quick ratio can never exceed the current ratio. A failure here almost always means the operands of one of the two got swapped, or stock came back negative.",
    holds: (v) => v("quick_ratio") <= v("current_ratio") * (1 + REL),
    detail: (v) => `quick ${v("quick_ratio").toFixed(4)} vs current ${v("current_ratio").toFixed(4)}`,
  },
  {
    name: "current_ratio = current_assets ÷ current_liabilities",
    needs: ["current_ratio", "current_assets", "current_liabilities"],
    why: "The composite must equal the two parts it is built from. Catches a ratio recipe drifting away from the totals the same books report.",
    holds: (v) => near(v("current_ratio"), v("current_assets") / v("current_liabilities")),
    detail: (v) => `${v("current_ratio").toFixed(4)} vs ${(v("current_assets") / v("current_liabilities")).toFixed(4)}`,
  },
  {
    name: "working_capital = current_assets − current_liabilities",
    needs: ["working_capital", "current_assets", "current_liabilities"],
    why: "Definitional. Catches a sign error or a wrong window on either side.",
    holds: (v) => near(v("working_capital"), v("current_assets") - v("current_liabilities")),
    detail: (v) => `${inr(v("working_capital"))} vs ${inr(v("current_assets") - v("current_liabilities"))}`,
  },

  // ── P&L identities ──
  {
    name: "net_profit = total_income − total_expenses",
    needs: ["net_profit", "total_income", "total_expenses"],
    why: "Definitional. This is the single most valuable rule here: income closes CREDIT (negative) and is negated to read positive, so a missed negation flips a profit into a loss while still looking like a real number.",
    holds: (v) => near(v("net_profit"), v("total_income") - v("total_expenses")),
    detail: (v) => `${inr(v("net_profit"))} vs ${inr(v("total_income") - v("total_expenses"))}`,
  },
  {
    name: "pat = net_profit",
    needs: ["pat", "net_profit"],
    why: "PAT is defined as an alias of net profit. If they diverge, one of the two changed and the other did not.",
    holds: (v) => near(v("pat"), v("net_profit")),
    detail: (v) => `${inr(v("pat"))} vs ${inr(v("net_profit"))}`,
  },
  {
    name: "pbt = pat + tax_expense",
    needs: ["pbt", "pat", "tax_expense"],
    why: "Definitional — PBT adds the tax charge back. Catches the tax group being read with the wrong sign, which is how a balance-sheet tax provision gets mistaken for a P&L tax expense.",
    holds: (v) => near(v("pbt"), v("pat") + v("tax_expense")),
    detail: (v) => `${inr(v("pbt"))} vs ${inr(v("pat") + v("tax_expense"))}`,
  },
  {
    name: "pbt ≥ pat when tax_expense > 0",
    needs: ["pbt", "pat", "tax_expense"],
    why: "Profit BEFORE a positive tax charge cannot be less than profit after it. Guarded on a positive charge because a genuine tax CREDIT (a refund) legitimately inverts this — so a negative tax_expense is deliberately not treated as a violation here, and this rule cannot catch a tax group read with the wrong sign. The identity rule above is what covers that.",
    holds: (v) => (v("tax_expense") <= 0 ? true : v("pbt") >= v("pat") - Math.abs(v("pat")) * REL),
    detail: (v) => `pbt ${inr(v("pbt"))}, pat ${inr(v("pat"))}, tax ${inr(v("tax_expense"))}`,
  },
  {
    name: "gross_profit = net_sales − cogs",
    needs: ["gross_profit", "net_sales", "cogs"],
    why: "Definitional. Catches an opening/closing stock mix-up inside COGS, which shifts gross profit without erroring.",
    holds: (v) => near(v("gross_profit"), v("net_sales") - v("cogs")),
    detail: (v) => `${inr(v("gross_profit"))} vs ${inr(v("net_sales") - v("cogs"))}`,
  },

  // ── margins tie to their own numerator and denominator ──
  {
    name: "gross_margin_pct = gross_profit ÷ net_sales × 100",
    needs: ["gross_margin_pct", "gross_profit", "net_sales"],
    why: "A margin that does not equal its own parts means the percent recipe and the rupee recipe disagree about the same period.",
    holds: (v) => v("net_sales") === 0 || near(v("gross_margin_pct"), (v("gross_profit") / v("net_sales")) * 100, 1e-4),
    detail: (v) => `${v("gross_margin_pct").toFixed(4)}% vs ${((v("gross_profit") / v("net_sales")) * 100).toFixed(4)}%`,
  },
  {
    name: "net_margin_pct = net_profit ÷ net_sales × 100",
    needs: ["net_margin_pct", "net_profit", "net_sales"],
    why: "A margin that does not equal its own numerator over its own denominator means the percent recipe and the rupee recipes disagree about the same period — usually a different window on one of them.",
    holds: (v) => v("net_sales") === 0 || near(v("net_margin_pct"), (v("net_profit") / v("net_sales")) * 100, 1e-4),
    detail: (v) => `${v("net_margin_pct").toFixed(4)}% vs ${((v("net_profit") / v("net_sales")) * 100).toFixed(4)}%`,
  },
  {
    name: "gross_margin_pct ≤ 100",
    needs: ["gross_margin_pct"],
    why: "Gross profit cannot exceed sales. A margin above 100% means COGS came back negative — usually a sign convention read the wrong way. (Losses are unbounded below, so there is no lower bound.)",
    holds: (v) => v("gross_margin_pct") <= 100 + 1e-6,
    detail: (v) => `${v("gross_margin_pct").toFixed(2)}%`,
  },

  // ── capital structure ──
  {
    name: "debt_to_equity = total_debt ÷ shareholders_funds",
    needs: ["debt_to_equity", "total_debt", "shareholders_funds"],
    why: "Definitional. Equity is read across BOTH balance-sheet sides and negated once, so this is where a sign error in net worth shows up.",
    holds: (v) => v("shareholders_funds") === 0 || near(v("debt_to_equity"), v("total_debt") / v("shareholders_funds")),
    detail: (v) => `${v("debt_to_equity").toFixed(4)} vs ${(v("total_debt") / v("shareholders_funds")).toFixed(4)}`,
  },

  // ── a part can never exceed its whole ──
  {
    name: "current_assets ≤ balance_sheet_size",
    needs: ["current_assets", "balance_sheet_size"],
    why: "Current assets are a subset of total assets. Catches a wrong window or a group name that matched more than intended.",
    holds: (v) => v("current_assets") <= v("balance_sheet_size") * (1 + REL),
    detail: (v) => `${inr(v("current_assets"))} of ${inr(v("balance_sheet_size"))}`,
  },
  {
    name: "closing_stock ≤ current_assets",
    needs: ["closing_stock", "current_assets"],
    why: "Stock is one line inside current assets. A failure means the two are being read from inconsistent sources or dates.",
    holds: (v) => v("closing_stock") <= v("current_assets") * (1 + REL),
    detail: (v) => `${inr(v("closing_stock"))} of ${inr(v("current_assets"))}`,
  },
  {
    name: "operating_expenses ≤ total_expenses",
    needs: ["operating_expenses", "total_expenses"],
    why: "Indirect expenses are a subset of all expenses.",
    holds: (v) => v("operating_expenses") <= v("total_expenses") * (1 + REL),
    detail: (v) => `${inr(v("operating_expenses"))} of ${inr(v("total_expenses"))}`,
  },
  {
    name: "net_sales ≤ total_income",
    needs: ["net_sales", "total_income"],
    why: "Sales are a subset of total income (which also carries other/indirect income).",
    holds: (v) => v("net_sales") <= v("total_income") * (1 + REL),
    detail: (v) => `${inr(v("net_sales"))} of ${inr(v("total_income"))}`,
  },

  // ── sign sanity on quantities that cannot go negative ──
  {
    name: "closing_stock ≥ 0",
    needs: ["closing_stock"],
    why: "Physical stock cannot be negative. A negative value means a credit-balance stock ledger was summed without negation.",
    holds: (v) => v("closing_stock") >= 0,
    detail: (v) => inr(v("closing_stock")),
  },
  {
    name: "receivables_total ≥ 0",
    needs: ["receivables_total"],
    why: "Sundry Debtors is a debit-balance group; a negative total means the sign convention was applied twice. (Individual advances can be credit, but the group total should not be.)",
    holds: (v) => v("receivables_total") >= 0,
    detail: (v) => inr(v("receivables_total")),
  },
  {
    name: "payables_total ≥ 0",
    needs: ["payables_total"],
    why: "Sundry Creditors closes CREDIT and is negated to read as a positive amount owed. A negative total means that negation is missing or doubled.",
    holds: (v) => v("payables_total") >= 0,
    detail: (v) => inr(v("payables_total")),
  },
];

/**
 * Check every invariant whose inputs are available.
 *
 * A metric that is absent or `notComputable` SKIPS the rules that need it — that is a legitimate
 * state (no current liabilities, no burn rate), not a defect, and reporting it as one would bury
 * the real violations.
 */
export function checkInvariants(computed: Computed): InvariantReport {
  const usable = (name: string): boolean => {
    const m = computed[name];
    return Boolean(m) && m.notComputable === undefined && typeof m.value === "number" && Number.isFinite(m.value);
  };
  const v = (name: string): number => computed[name].value as number;

  const violations: Violation[] = [];
  const skipped: string[] = [];
  let checked = 0;

  for (const inv of INVARIANTS) {
    const missing = inv.needs.filter((n) => !usable(n));
    if (missing.length) { skipped.push(`${inv.name} (needs ${missing.join(", ")})`); continue; }
    checked++;
    let ok: boolean;
    try {
      ok = inv.holds(v);
    } catch (e) {
      // A rule that throws is itself a defect, but it must not take the whole report down.
      violations.push({ invariant: inv.name, why: inv.why, detail: `rule threw: ${(e as Error).message}` });
      continue;
    }
    if (!ok) {
      violations.push({
        invariant: inv.name,
        why: inv.why,
        detail: inv.detail ? inv.detail(v) : "",
      });
    }
  }
  return { checked, skipped, violations };
}
