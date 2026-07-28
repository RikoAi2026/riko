/* The seed is what a fresh DB starts from, so it must cover everything the admin console is
   supposed to control — and must not silently drop a tool when someone adds one. */

import { describe, it, expect } from "vitest";
import { buildSeed, CONFIG_SEED } from "../registry-seed";
import { ALL_TOOL_SPECS } from "../tools/catalog";
import { PRICING } from "../pricing";

const seed = buildSeed("You are Riko. Today is {{today}}.");

describe("registry seed", () => {
  it("seeds exactly one row per tool the model can see", () => {
    const tools = seed.filter((s) => s.kind === "tool").map((s) => s.key).sort();
    expect(tools).toEqual(ALL_TOOL_SPECS.map((t) => t.name).sort());
  });

  it("carries each tool's real steering text, not a placeholder", () => {
    for (const spec of ALL_TOOL_SPECS) {
      const row = seed.find((s) => s.kind === "tool" && s.key === spec.name);
      expect(row, spec.name).toBeTruthy();
      expect(row!.value.description).toBe(spec.description);
      expect(String(row!.value.description).length).toBeGreaterThan(20);
    }
  });

  it("does NOT put input schemas in the registry (they mirror SQL signatures)", () => {
    for (const s of seed.filter((x) => x.kind === "tool")) {
      expect(Object.keys(s.value)).toEqual(["description"]);
    }
  });

  it("seeds every priced model", () => {
    const priced = seed.filter((s) => s.kind === "pricing").map((s) => s.key).sort();
    expect(priced).toEqual(Object.keys(PRICING).sort());
    for (const s of seed.filter((x) => x.kind === "pricing")) {
      expect(typeof s.value.input).toBe("number");
      expect(typeof s.value.output).toBe("number");
    }
  });

  it("seeds the system prompt with its placeholders intact", () => {
    const p = seed.find((s) => s.kind === "prompt" && s.key === "system");
    expect(p!.value.text).toContain("{{today}}");
  });

  it("every tunable has sane bounds containing its default", () => {
    for (const c of CONFIG_SEED) {
      expect(c.min, c.key).toBeLessThanOrEqual(c.value);
      expect(c.max, c.key).toBeGreaterThanOrEqual(c.value);
      expect(c.help.length, c.key).toBeGreaterThan(10);
    }
  });

  it("journal row cap cannot be set below the card's 200-row table slice", () => {
    // agent-chat-card toTable() slices to 200; a lower journal cap silently loses rows on replay.
    const j = CONFIG_SEED.find((c) => c.key === "journal_max_detail_rows")!;
    expect(j.min).toBeGreaterThanOrEqual(20);
    expect(j.value).toBe(200);
  });

  it("keys are unique across the whole seed", () => {
    const ids = seed.map((s) => `${s.kind}/${s.key}`);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
