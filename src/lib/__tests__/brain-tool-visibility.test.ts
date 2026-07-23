import { describe, it, expect, afterAll } from "vitest";
import { BRAIN_TOOLS, rebuildCatalog } from "../riko-brain";
import { MANUAL_CHAT_TOOLS } from "../chat-tools.generated";

/* The admin Tools tab writes is_active to ai_tool_definitions, but ~27 chat tools
   are hardcoded in riko-brain (they carry the digest/arg-planning logic the catalog
   can't express). rebuildCatalog re-seeded ALL of them on every refresh and only
   ADDED catalog tools — a union, not an intersection — so muting a curated tool was
   silently a no-op. Verified on dev: get_top_expense_heads is is_active=false and
   still answers.

   The subtlety these lock in: hide on the EXPLICIT disabled set, never on absence
   from the catalog. 13 curated fns (get_cash_flow_summary, get_profit_and_loss_statement,
   get_receivables_from_ledger, …) are not registered in ai_tool_definitions at all,
   so "not in the catalog" would delete working tools. */

const has = (fn: string) => BRAIN_TOOLS.some((t) => t.fn === fn);

// Restore the module-load state so tool-order/dedupe tests elsewhere stay honest.
afterAll(() => rebuildCatalog(MANUAL_CHAT_TOOLS, []));

describe("rebuildCatalog — the admin toggle must reach curated tools", () => {
  it("hides a curated tool the admin muted", () => {
    // get_top_expense_heads is curated AND currently is_active=false on dev.
    expect(has("get_top_expense_heads")).toBe(true);
    rebuildCatalog(MANUAL_CHAT_TOOLS, ["get_top_expense_heads"]);
    expect(has("get_top_expense_heads")).toBe(false);
  });

  it("keeps a curated tool absent from the catalog — absence is NOT a mute", () => {
    // A curated tool is hardcoded in riko-brain (CURATED_BASE); it must survive a
    // rebuild even when the catalog snapshot does NOT list it. Absence from the
    // catalog is not a mute: a curated fn with no ai_tool_definitions row (or a
    // stale/partial snapshot) must never silently delete a working tool — only the
    // explicit disabled set hides one. Simulate the absence by rebuilding from a
    // catalog with the fn removed, so the invariant holds regardless of what the
    // live catalog currently registers.
    const CURATED = "get_cash_flow_summary"; // hardcoded curated fn
    const catalogWithout = MANUAL_CHAT_TOOLS.filter((t) => t.fn !== CURATED);
    // absent from the catalog, NOT muted → curated base re-seeds it → present
    rebuildCatalog(catalogWithout, []);
    expect(has(CURATED), "absent from catalog + not muted → must survive").toBe(true);
    // absent from the catalog AND explicitly muted → gone
    rebuildCatalog(catalogWithout, [CURATED]);
    expect(has(CURATED), "explicit mute → hidden").toBe(false);
  });

  it("restores a curated tool when it is un-muted", () => {
    rebuildCatalog(MANUAL_CHAT_TOOLS, ["get_top_expense_heads"]);
    expect(has("get_top_expense_heads")).toBe(false);
    rebuildCatalog(MANUAL_CHAT_TOOLS, []);
    expect(has("get_top_expense_heads")).toBe(true);
  });

  it("mutes a generic (catalog-only) tool too", () => {
    rebuildCatalog(MANUAL_CHAT_TOOLS, []);
    expect(has("get_day_book")).toBe(true);
    rebuildCatalog(MANUAL_CHAT_TOOLS.filter((t) => t.fn !== "get_day_book"), ["get_day_book"]);
    expect(has("get_day_book")).toBe(false);
  });

  it("does not resurrect a muted curated tool as a generic one", () => {
    // get_top_expense_heads is BOTH curated and present in the committed baseline.
    // Filtering it out of the curated push alone left the generic loop free to
    // re-add it from `tools` — muting would have silently put it back.
    expect(MANUAL_CHAT_TOOLS.some((t) => t.fn === "get_top_expense_heads")).toBe(true);
    rebuildCatalog(MANUAL_CHAT_TOOLS, ["get_top_expense_heads"]);
    expect(BRAIN_TOOLS.filter((t) => t.fn === "get_top_expense_heads")).toEqual([]);
  });

  it("mutes every alias of a muted fn", () => {
    // get_top_customers_by_sales has TWO ToolDefs on purpose — `top_customers` and
    // `customer_ltv` are distinct planner intents over one RPC. Muting the fn must
    // take both; leaving one would half-hide the tool.
    rebuildCatalog(MANUAL_CHAT_TOOLS, []);
    expect(BRAIN_TOOLS.filter((t) => t.fn === "get_top_customers_by_sales").length).toBe(2);
    rebuildCatalog(MANUAL_CHAT_TOOLS, ["get_top_customers_by_sales"]);
    expect(BRAIN_TOOLS.filter((t) => t.fn === "get_top_customers_by_sales")).toEqual([]);
  });
});
