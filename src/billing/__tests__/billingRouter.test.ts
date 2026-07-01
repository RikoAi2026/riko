import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaymentInput, PaymentResult } from "../types";

/* Mock both providers + platform detection so we assert routing only.
   vi.hoisted lets the mock factories share these spies. */
const h = vi.hoisted(() => ({
  applePurchase: vi.fn(async (): Promise<PaymentResult> => ({ status: "success" })),
  appleRestore: vi.fn(async (): Promise<PaymentResult> => ({ status: "success" })),
  razorpayPurchase: vi.fn(async (): Promise<PaymentResult> => ({ status: "success" })),
  state: { runtime: "WEB_BROWSER" as string },
}));

vi.mock("../providers/appleIapProvider", () => ({
  appleIapProvider: { purchase: h.applePurchase, restore: h.appleRestore },
}));
vi.mock("../providers/razorpayProvider", () => ({
  razorpayProvider: { purchase: h.razorpayPurchase },
}));
vi.mock("../platform", () => ({ detectPaymentRuntime: () => h.state.runtime }));

import { providerForRuntime, restorePurchases, startPayment } from "../billingRouter";
import { appleIapProvider } from "../providers/appleIapProvider";
import { razorpayProvider } from "../providers/razorpayProvider";

const input: PaymentInput = { planId: "growth", userId: "u1", email: "a@b.com" };

beforeEach(() => {
  vi.clearAllMocks();
  h.state.runtime = "WEB_BROWSER";
});

describe("providerForRuntime", () => {
  it("IOS_APP → Apple provider", () => {
    expect(providerForRuntime("IOS_APP")).toBe(appleIapProvider);
  });

  it.each(["IOS_BROWSER", "ANDROID_APP", "ANDROID_BROWSER", "WEB_BROWSER", "UNKNOWN"] as const)(
    "%s → Razorpay provider",
    (runtime) => {
      expect(providerForRuntime(runtime)).toBe(razorpayProvider);
    },
  );
});

describe("startPayment", () => {
  it("routes to Apple IAP inside the iOS app", async () => {
    h.state.runtime = "IOS_APP";
    await startPayment(input);
    expect(h.applePurchase).toHaveBeenCalledWith(input);
    expect(h.razorpayPurchase).not.toHaveBeenCalled();
  });

  it("routes to Razorpay in iOS Safari (no bridge)", async () => {
    h.state.runtime = "IOS_BROWSER";
    await startPayment(input);
    expect(h.razorpayPurchase).toHaveBeenCalledWith(input);
    expect(h.applePurchase).not.toHaveBeenCalled();
  });

  it("routes to Razorpay on web/Android/desktop", async () => {
    for (const runtime of ["ANDROID_APP", "ANDROID_BROWSER", "WEB_BROWSER"] as const) {
      h.state.runtime = runtime;
      await startPayment(input);
    }
    expect(h.razorpayPurchase).toHaveBeenCalledTimes(3);
    expect(h.applePurchase).not.toHaveBeenCalled();
  });
});

describe("restorePurchases", () => {
  it("calls Apple restore inside the iOS app", async () => {
    h.state.runtime = "IOS_APP";
    await restorePurchases("u1");
    expect(h.appleRestore).toHaveBeenCalledWith("u1");
  });

  it("returns a friendly failure where restore is unsupported (Razorpay)", async () => {
    h.state.runtime = "WEB_BROWSER";
    const res = await restorePurchases("u1");
    expect(res.status).toBe("failed");
    expect(h.appleRestore).not.toHaveBeenCalled();
  });
});
