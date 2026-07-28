/* The cell pool: every ₹/%/ratio a tool surfaces is registered here with its
   provenance (tool + args + note). It is the substrate the figure guard and chart
   binder work against in P2; in P1 it backs final_answer's figure references and the
   run's derivation trace. Values only ever come from tool output — never the model. */

import type { Unit } from "./tools/types";

export interface Cell {
  id: string;
  value: number;
  unit: Unit;
  label: string;
  source: Record<string, unknown>;
}

export class CellPool {
  private cells: Cell[] = [];

  add(value: number, unit: Unit, label: string, source: Record<string, unknown>): Cell {
    const cell: Cell = { id: `c${this.cells.length + 1}`, value, unit, label, source };
    this.cells.push(cell);
    return cell;
  }

  get(id: string): Cell | undefined {
    return this.cells.find((c) => c.id === id);
  }

  all(): Cell[] {
    return [...this.cells];
  }
}
