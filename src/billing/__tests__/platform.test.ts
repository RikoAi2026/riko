import { afterEach, describe, expect, it, vi } from "vitest";
import { detectPaymentRuntime } from "../platform";

/* Node env — window/navigator don't exist by default, which is exactly
   the SSR case. Each test stubs the globals it needs and restores after. */

const IOS_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15";
const ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36";
const DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

function setEnv(opts: { ua: string; platform?: string; maxTouchPoints?: number; iosBridge?: boolean; androidBridge?: boolean }) {
  const win: Record<string, unknown> = {};
  if (opts.iosBridge) win.webkit = { messageHandlers: { rikoBilling: {} } };
  if (opts.androidBridge) win.RikoAndroidBilling = {};
  vi.stubGlobal("window", win);
  vi.stubGlobal("navigator", {
    userAgent: opts.ua,
    platform: opts.platform ?? "iPhone",
    maxTouchPoints: opts.maxTouchPoints ?? 0,
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("detectPaymentRuntime", () => {
  it("SSR (no window/navigator) → UNKNOWN", () => {
    expect(detectPaymentRuntime()).toBe("UNKNOWN");
  });

  it("iOS UA with native bridge → IOS_APP", () => {
    setEnv({ ua: IOS_UA, iosBridge: true });
    expect(detectPaymentRuntime()).toBe("IOS_APP");
  });

  it("iOS Safari without bridge → IOS_BROWSER (stays on Razorpay)", () => {
    setEnv({ ua: IOS_UA, iosBridge: false });
    expect(detectPaymentRuntime()).toBe("IOS_BROWSER");
  });

  it("iPadOS (MacIntel + touch) with bridge → IOS_APP", () => {
    setEnv({ ua: DESKTOP_UA, platform: "MacIntel", maxTouchPoints: 5, iosBridge: true });
    expect(detectPaymentRuntime()).toBe("IOS_APP");
  });

  it("Android app with bridge → ANDROID_APP", () => {
    setEnv({ ua: ANDROID_UA, platform: "Linux armv8l", androidBridge: true });
    expect(detectPaymentRuntime()).toBe("ANDROID_APP");
  });

  it("Android browser → ANDROID_BROWSER", () => {
    setEnv({ ua: ANDROID_UA, platform: "Linux armv8l" });
    expect(detectPaymentRuntime()).toBe("ANDROID_BROWSER");
  });

  it("Desktop → WEB_BROWSER", () => {
    setEnv({ ua: DESKTOP_UA, platform: "Win32" });
    expect(detectPaymentRuntime()).toBe("WEB_BROWSER");
  });

  it("iOS bridge present but object is falsy → still IOS_BROWSER", () => {
    vi.stubGlobal("window", { webkit: { messageHandlers: {} } });
    vi.stubGlobal("navigator", { userAgent: IOS_UA, platform: "iPhone", maxTouchPoints: 0 });
    expect(detectPaymentRuntime()).toBe("IOS_BROWSER");
  });
});
