/* The seed is what a fresh DB starts from, so it must cover everything the admin console is
   supposed to control — and must not silently drop a tool when someone adds one. */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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


  /* Every tunable the admin console renders must actually be READ by the service.

     Three of the seven were not: `digest_max_rows` (now wired to the digest row window),
     `kb_top_k` (now wired to the KB retrieve) and `journal_max_detail_rows` (removed — it was
     locked to a client constant). An admin widening `digest_max_rows` to 50 to fix the exact
     truncation bug we chased would have seen no effect at all, with no way to tell.

     `registry.num(key, ...)` is the ONLY way a config value reaches behaviour, so grepping for
     that call is an exact check rather than a heuristic. */
  it("every config knob is read by code - no decorative tunables", () => {
    const src = fs.readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((f) => typeof f === "string" && f.endsWith(".ts") && !f.includes("__tests__"))
      .map((f) => fs.readFileSync(path.join(SRC, f as string), "utf8"))
      .join("\n");
    const dead = CONFIG_SEED.filter((c) => !src.includes('registry.num("' + c.key + '"'));
    expect(dead.map((c) => c.key)).toEqual([]);
  });

  it("keys are unique across the whole seed", () => {
    const ids = seed.map((s) => `${s.kind}/${s.key}`);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
