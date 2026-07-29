/* Registry overrides must reach the model's tool list — and must never touch input schemas,
   which mirror deployed SQL signatures (a wrong param means failed runs, not a bad label). */
import { describe, it, expect } from "vitest";
import { buildToolConfig, ALL_TOOL_SPECS } from "../tools/catalog";

const spec = (cfg: ReturnType<typeof buildToolConfig>, name: string) =>
  cfg.tools.find((t) => t.toolSpec.name === name)!.toolSpec;

describe("buildToolConfig registry overrides", () => {
  it("uses the shipped description when no override is given", () => {
    const shipped = ALL_TOOL_SPECS.find((t) => t.name === "get_stock")!.description;
    expect(spec(buildToolConfig(), "get_stock").description).toBe(shipped);
  });

  it("applies an override to the named tool only", () => {
    const cfg = buildToolConfig({ get_stock: "REGISTRY TEXT" });
    expect(spec(cfg, "get_stock").description).toBe("REGISTRY TEXT");
    expect(spec(cfg, "get_nature").description)
      .toBe(ALL_TOOL_SPECS.find((t) => t.name === "get_nature")!.description);
  });

  it("NEVER lets the registry change an input schema", () => {
    const cfg = buildToolConfig({ get_stock: "REGISTRY TEXT" });
    const shipped = ALL_TOOL_SPECS.find((t) => t.name === "get_stock")!.inputSchema;
    expect(spec(cfg, "get_stock").inputSchema).toEqual(shipped);
  });

  it("falls through to shipped text for a blank override — a tool is never left unsteered", () => {
    const shipped = ALL_TOOL_SPECS.find((t) => t.name === "derive")!.description;
    expect(spec(buildToolConfig({ derive: "   " }), "derive").description).toBe(shipped);
    expect(spec(buildToolConfig({ derive: "" }), "derive").description).toBe(shipped);
  });

  it("ignores an unknown tool name in the override map", () => {
    const cfg = buildToolConfig({ no_such_tool: "x" });
    expect(cfg.tools).toHaveLength(ALL_TOOL_SPECS.length);
  });
});
