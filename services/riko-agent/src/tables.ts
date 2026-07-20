/* Table registry — each primitive tool result's rows are registered as a table with a
   stable id (t1, t2, …) surfaced to the model in the digest. final_answer.charts
   reference a table by id; the chart binder aggregates values straight from these rows
   (never model-supplied). Parallel to the cell pool but for tabular chart data. */

import type { PrimitiveRow } from "./tools/types";

export interface RegisteredTable {
  id: string;
  tool: string;
  columns: string[];
  rows: PrimitiveRow[];
}

export class TableRegistry {
  private tables: RegisteredTable[] = [];

  add(tool: string, rows: PrimitiveRow[]): RegisteredTable {
    const columns = rows.length ? Object.keys(rows[0]) : [];
    const t: RegisteredTable = { id: `t${this.tables.length + 1}`, tool, columns, rows };
    this.tables.push(t);
    return t;
  }

  get(id: string): RegisteredTable | undefined {
    return this.tables.find((t) => t.id === id);
  }

  all(): RegisteredTable[] {
    return [...this.tables];
  }
}
