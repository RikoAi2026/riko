import { describe, it, expect } from "vitest";
import { isResidencySafe, assertResidencySafe, loadRegistry, chainFor } from "../registry";
import { mapCall } from "../db";
import { mintRunToken, verifyRunToken } from "../token";

describe("residency lint (A2)", () => {
  it("accepts bare ap-south-1 ON_DEMAND ids", () => {
    for (const id of ["zai.glm-5", "moonshotai.kimi-k2.5", "zai.glm-4.7-flash", "deepseek.v3.2"])
      expect(isResidencySafe(id)).toBe(true);
  });
  it("rejects cross-region inference profiles", () => {
    for (const id of ["apac.anthropic.claude-sonnet-4-6", "global.amazon.nova-2-lite-v1:0", "us.foo", "eu.bar"])
      expect(isResidencySafe(id)).toBe(false);
  });
  it("loadRegistry throws if any role is a banned profile", () => {
    expect(() => loadRegistry({ MODEL_ORCHESTRATOR: "apac.anthropic.claude-sonnet-4-6" } as never)).toThrow(/residency/i);
  });
  it("default registry is all in-region and chains orchestrator→fallback", () => {
    const cfg = loadRegistry({} as never);
    expect(chainFor("orchestrator", cfg)).toEqual([cfg.orchestrator, cfg.fallback]);
    expect(() => assertResidencySafe(cfg.orchestrator)).not.toThrow();
  });
});

describe("arg-mapper (db.mapCall) — forces company_id, allowlists args", () => {
  it("injects company_id as $1 and maps agent args to RPC params (named notation)", () => {
    const { sql, values } = mapCall("get_nature", { nature: "Assets", grain: "bs_side", from_date: "1900-01-01", to_date: "2026-03-31" }, 77);
    expect(values[0]).toBe(77);
    expect(sql).toContain("p_company_id => $1");
    expect(sql).toContain("p_nature => $");
    expect(sql).toContain("p_grain => $");
    expect(values).toContain("Assets");
    expect(values).toContain("bs_side");
  });
  it("drops unknown/model-injected args (e.g. p_company_id can't be overridden)", () => {
    const { sql, values } = mapCall("get_stock", { mode: "value", company_id: 999, p_company_id: 999, evil: "x" }, 77);
    expect(values).not.toContain(999);
    expect(values[0]).toBe(77);
    expect(sql).not.toContain("evil");
  });
  it("skips null/undefined args so RPC defaults apply", () => {
    const { values } = mapCall("get_group", { group_name: "Sundry Debtors", party_name: undefined, min_amount: null }, 77);
    expect(values).toEqual([77, "Sundry Debtors"]);
  });
});

describe("run token (A9)", () => {
  const secret = "test-secret";
  it("round-trips a valid unexpired token", () => {
    const now = 1_000_000;
    const tok = mintRunToken("run-123", now + 600, secret);
    expect(verifyRunToken(tok, secret, now)).toBe("run-123");
  });
  it("rejects an expired token", () => {
    const tok = mintRunToken("run-123", 1000, secret);
    expect(verifyRunToken(tok, secret, 2000)).toBeNull();
  });
  it("rejects a tampered token or wrong secret", () => {
    const tok = mintRunToken("run-123", 9_999_999_999, secret);
    expect(verifyRunToken(tok + "x", secret)).toBeNull();
    expect(verifyRunToken(tok, "wrong-secret")).toBeNull();
  });
});
