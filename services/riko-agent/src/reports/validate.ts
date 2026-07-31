/* ═══════════════════════════════════════════════════════════════
   Report spec validation — run before every save AND on every load.

   Same argument as recipes/validate.ts, with a different failure mode. A bad RECIPE injects a wrong
   figure into prose. A bad REPORT SPEC is milder but not harmless: it can show an empty column (a
   field the RPC does not return), total a column that must not be totalled (a summed running balance
   or day-count is a real-looking number that means nothing), or claim a summary figure that does not
   resolve. None of those throw at runtime — they render, and look like a statement.

   So the rules below are mostly about the boundary with the column catalogue. That is the one thing
   a spec author cannot see from the edit box.

   Pure and unit-tested — no DB, no network.
   ═══════════════════════════════════════════════════════════════ */

import type { ReportSpec } from "./types";
import { KNOWN_PARAMS } from "./types";
import { columnDef, isSummable, offerableFields } from "./columns";
import { CORE_TOOL_NAMES } from "../tools/primitives";

const FORMATS = new Set(["text", "date", "inr", "drcr", "int"]);

export function validateReportSpec(spec: unknown): string[] {
  const errs: string[] = [];
  if (!spec || typeof spec !== "object") return ["report spec must be an object"];
  const r = spec as Partial<ReportSpec> & Record<string, unknown>;

  if (typeof r.name !== "string" || !/^[a-z][a-z0-9_]*$/.test(r.name)) {
    errs.push("name: must be lower_snake_case (it is the key the model selects by)");
  }
  if (typeof r.label !== "string" || !r.label.trim()) errs.push("label: required (shown to the user)");
  if (typeof r.description !== "string" || r.description.trim().length < 20) {
    errs.push("description: required, and long enough to tell the model when to build this report");
  }
  if (typeof r.sectionName !== "string" || !r.sectionName.trim()) errs.push("sectionName: required (the table's heading)");

  // ── source ──
  const src = r.source as ReportSpec["source"] | undefined;
  const tool = String(src?.tool ?? "");
  if (!CORE_TOOL_NAMES.includes(tool as never)) {
    errs.push(`source.tool: '${tool}' is not one of the primitives (${CORE_TOOL_NAMES.join(", ")})`);
    // Everything below is relative to the tool's catalogue; without a valid tool they would all
    // fail confusingly, so stop here and let the author fix the tool first.
    return errs;
  }
  const catalogued = offerableFields(tool);
  if (catalogued.length === 0) {
    errs.push(`source.tool: '${tool}' has no columns declared in reports/columns.ts — add them there first`);
    return errs;
  }
  // p_company_id is injected per run and must never be authored (same rule as recipes).
  if (Object.keys((src?.fixedArgs ?? {}) as object).some((a) => /company/i.test(a))) {
    errs.push("source.fixedArgs: must not set a company id — it is injected per run and can never be authored");
  }

  // ── params ──
  if (!Array.isArray(r.params)) errs.push("params: must be an array");
  else {
    for (const p of r.params) {
      if (!KNOWN_PARAMS.includes(p as never)) {
        errs.push(`params: '${String(p)}' is not a known param (${KNOWN_PARAMS.join(", ")})`);
      }
    }
  }

  if (r.defaultPeriod !== undefined && r.defaultPeriod !== "all" && r.defaultPeriod !== "fy") {
    errs.push('defaultPeriod: must be "all" or "fy" when set');
  }

  if (r.requiredParams !== undefined) {
    if (!Array.isArray(r.requiredParams)) errs.push("requiredParams: must be an array");
    else for (const p of r.requiredParams) {
      if (!Array.isArray(r.params) || !r.params.includes(p as string)) {
        errs.push(`requiredParams: '${String(p)}' must also appear in params`);
      }
    }
  }

  // ── columns: the catalogue boundary ──
  const cols = r.columns as ReportSpec["columns"] | undefined;
  const offerable = Array.isArray(cols?.offerable) ? cols!.offerable : null;
  const dflt = Array.isArray(cols?.default) ? cols!.default : null;
  if (!offerable || !offerable.length) errs.push("columns.offerable: at least one field is required");
  if (!dflt || !dflt.length) errs.push("columns.default: at least one field is required");

  if (offerable) {
    for (const f of offerable) {
      const d = columnDef(tool, f);
      if (!d) errs.push(`columns.offerable: '${f}' is not declared for ${tool} in reports/columns.ts`);
      // An internal field renders as plumbing (or as a nested blob) — never offer it to the model.
      else if (d.internal) errs.push(`columns.offerable: '${f}' is an internal field and cannot be shown`);
    }
    const dupes = offerable.filter((f, i) => offerable.indexOf(f) !== i);
    if (dupes.length) errs.push(`columns.offerable: duplicate field(s) ${[...new Set(dupes)].join(", ")}`);
  }
  if (dflt && offerable) {
    for (const f of dflt) {
      if (!offerable.includes(f)) errs.push(`columns.default: '${f}' must also be in columns.offerable`);
    }
  }

  // ── the pseudo-rows ──
  const open = r.openingRow as ReportSpec["openingRow"];
  if (open !== undefined) {
    if (!open || typeof open !== "object") errs.push("openingRow: must be an object");
    else {
      if (typeof open.whenRowKind !== "string" || !open.whenRowKind) errs.push("openingRow.whenRowKind: required (which row_kind marks the opening row)");
      if (typeof open.label !== "string" || !open.label) errs.push("openingRow.label: required");
      if (!columnDef(tool, String(open.valueFrom))) errs.push(`openingRow.valueFrom: '${String(open.valueFrom)}' is not a field of ${tool}`);
      if (!FORMATS.has(String(open.format))) errs.push(`openingRow.format: must be one of ${[...FORMATS].join(", ")}`);
    }
  }

  const totals = r.totalsRow as ReportSpec["totalsRow"];
  if (totals !== undefined) {
    if (!totals || typeof totals !== "object") errs.push("totalsRow: must be an object");
    else {
      if (typeof totals.label !== "string" || !totals.label) errs.push("totalsRow.label: required");
      if (!Array.isArray(totals.sum) || !totals.sum.length) errs.push("totalsRow.sum: at least one field is required");
      else for (const f of totals.sum) {
        if (!columnDef(tool, f)) errs.push(`totalsRow.sum: '${f}' is not a field of ${tool}`);
        else if (!isSummable(tool, f)) {
          errs.push(
            `totalsRow.sum: '${f}' is not summable — only currency columns are. Summing a balance, ` +
            "date or day-count produces a number that looks real and means nothing.",
          );
        }
      }
    }
  }

  const close = r.closingRow as ReportSpec["closingRow"];
  if (close !== undefined) {
    if (!close || typeof close !== "object") errs.push("closingRow: must be an object");
    else {
      if (typeof close.label !== "string" || !close.label) errs.push("closingRow.label: required");
      const vf = String(close.valueFrom ?? "");
      const m = /^last:(.+)$/.exec(vf);
      if (!m) errs.push('closingRow.valueFrom: must be "last:<field>" (the field\'s value on the final movement row)');
      else if (!columnDef(tool, m[1])) errs.push(`closingRow.valueFrom: '${m[1]}' is not a field of ${tool}`);
      if (!FORMATS.has(String(close.format))) errs.push(`closingRow.format: must be one of ${[...FORMATS].join(", ")}`);
    }
  }

  // ── summary band ──
  if (!Array.isArray(r.summary)) errs.push("summary: must be an array (it may be empty)");
  else {
    r.summary.forEach((s, i) => {
      const p = `summary[${i}]`;
      if (!s || typeof s !== "object") { errs.push(`${p}: must be an object`); return; }
      const kv = s as ReportSpec["summary"][number];
      if (typeof kv.label !== "string" || !kv.label) errs.push(`${p}.label: required`);
      if (!FORMATS.has(String(kv.format))) errs.push(`${p}.format: must be one of ${[...FORMATS].join(", ")}`);
      const from = String(kv.from ?? "");
      if (from === "opening") {
        // "opening" is only meaningful if the report actually locates an opening row.
        if (!open) errs.push(`${p}.from: "opening" needs an openingRow to read it from`);
      } else if (from === "closing") {
        if (!close) errs.push(`${p}.from: "closing" needs a closingRow to read it from`);
      } else if (from === "count:rows") {
        /* always resolvable */
      } else if (from.startsWith("sum:")) {
        const f = from.slice(4);
        if (!columnDef(tool, f)) errs.push(`${p}.from: '${f}' is not a field of ${tool}`);
        else if (!isSummable(tool, f)) errs.push(`${p}.from: '${f}' is not summable (currency columns only)`);
      } else {
        errs.push(`${p}.from: must be "opening", "closing", "count:rows" or "sum:<field>"`);
      }
    });
  }

  return errs;
}
