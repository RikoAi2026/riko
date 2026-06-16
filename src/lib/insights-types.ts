/* ═══════════════════════════════════════════════════════════════
   insights-types — shared shapes for the live-insight blocks.

   The Outstanding (receivables + payables) and Sales screens all render
   the same three-part pattern — ranked insight cards, a 2×2 risk matrix,
   and advisory flags — from these shapes. The compute lives per-domain
   (outstanding-live.ts, sales-live.ts); the UI lives in
   components/ui/live-insights.tsx. Every figure is DERIVED from live rows
   and carries its own audit trail (detail + source).
   ═══════════════════════════════════════════════════════════════ */

export interface InsightAction {
  /** Button label, e.g. "Draft call script". */
  label: string;
  /** Question dispatched via riko:ask-riko — phrased to match the chat
   *  router so it launches the matching skill/answer. */
  ask: string;
}

/** A ranked next-action / observation with its audit trail. */
export interface LiveInsight {
  num: number;
  text: string;
  /** Derivation lines — rule, records, arithmetic ("How Riko got this"). */
  detail: string[];
  /** Source citation, e.g. "get_receivables_from_ledger … · RDS live". */
  source: string;
  action: InsightAction | null;
}

/** A data-quality / risk flag about the shape of the book itself
 *  (concentration, aged exposure, returns rate, …). */
export interface Advisory {
  id: string;
  severity: "warning" | "info";
  title: string;
  text: string;
  detail: string[];
  source: string;
}

export interface RiskQuadrant {
  label: string;
  color: string;
  parties: string[];
}

/** 2×2 amount × ageing/recency quadrants. */
export interface RiskMatrix {
  topRight: RiskQuadrant;
  topLeft: RiskQuadrant;
  bottomRight: RiskQuadrant;
  bottomLeft: RiskQuadrant;
}
