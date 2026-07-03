import { describe, expect, it } from "vitest";
import { CREDIT_PACKS } from "@/lib/credits";
import { getAppleProductId, getProductMapping, PRODUCT_MAP } from "../productMap";

describe("productMap", () => {
  it("every credit pack has a mapping with an Apple product id + Razorpay id", () => {
    for (const pack of CREDIT_PACKS) {
      const m = getProductMapping(pack.id);
      expect(m, `missing mapping for pack ${pack.id}`).toBeDefined();
      expect(m!.appleProductId, `pack ${pack.id} needs an Apple product id`).toBeTruthy();
      expect(m!.razorpayId).toBe(pack.id);
      expect(m!.billingType).toBe("consumable");
    }
  });

  it("paid plans map to subscriptions; the free trial has no Apple product", () => {
    expect(getProductMapping("monthly")?.billingType).toBe("subscription");
    expect(getProductMapping("yearly")?.billingType).toBe("subscription");
    expect(getAppleProductId("trial")).toBeNull();
  });

  it("annual billing cycle resolves the .annual subscription variant", () => {
    expect(getAppleProductId("monthly")).toBe("in.rikoai.monthly");
    expect(getAppleProductId("monthly", "annual")).toBe("in.rikoai.annual");
  });

  it("unknown ids resolve to no Apple product", () => {
    expect(getAppleProductId("does-not-exist")).toBeNull();
    expect(getProductMapping("does-not-exist")).toBeUndefined();
  });

  it("no duplicate Apple product ids across the map", () => {
    const ids = Object.values(PRODUCT_MAP)
      .map((m) => m.appleProductId)
      .filter((x): x is string => Boolean(x));
    expect(new Set(ids).size).toBe(ids.length);
  });
});
