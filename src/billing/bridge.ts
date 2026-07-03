/* ═══════════════════════════════════════════════════════════════
   billing/bridge — the web half of the JS↔native StoreKit bridge.

   The web posts a PURCHASE / RESTORE_PURCHASES message to the native
   layer (see appleIapProvider) tagged with a requestId, then awaits a
   Promise. The native layer, once StoreKit + the backend verify have
   settled, calls back into the page:

     window.__rikoBillingResult(requestId, status, payload?)

   which resolves the matching Promise. A timeout guards against a
   native layer that never answers.
   ═══════════════════════════════════════════════════════════════ */

import type { PaymentResult } from "./types";

const CALLBACK_NAME = "__rikoBillingResult";
const DEFAULT_TIMEOUT_MS = 180_000; // 3 min — long enough for the StoreKit sheet

type Resolver = (r: PaymentResult) => void;
interface Pending {
  resolve: Resolver;
  timer: ReturnType<typeof setTimeout>;
}

const PENDING = new Map<string, Pending>();
let installed = false;

interface NativePayload {
  error?: string;
  creditsAdded?: number;
  newTotal?: number | null;
  entitlement?: { key: string; status: string; validUntil?: string | null };
}

function normalize(status: unknown, payload?: NativePayload): PaymentResult {
  switch (status) {
    case "success":
      return {
        status: "success",
        creditsAdded: payload?.creditsAdded,
        newTotal: payload?.newTotal ?? null,
        entitlement: payload?.entitlement,
      };
    case "cancelled":
      return { status: "cancelled" };
    case "pending":
      return { status: "pending" };
    default:
      return { status: "failed", error: payload?.error ?? "The purchase could not be completed." };
  }
}

/** Install the global callback the native layer invokes. Idempotent. */
export function ensureBridgeInstalled(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  (window as unknown as Record<string, unknown>)[CALLBACK_NAME] = (
    requestId: string,
    status: string,
    payload?: NativePayload,
  ) => {
    const pending = PENDING.get(requestId);
    if (!pending) return; // unknown/duplicate — ignore
    clearTimeout(pending.timer);
    PENDING.delete(requestId);
    pending.resolve(normalize(status, payload));
  };
}

/** Register a pending purchase and return the Promise that the native
    callback (or the timeout) will resolve. */
export function registerPending(requestId: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<PaymentResult> {
  return new Promise<PaymentResult>((resolve) => {
    const timer = setTimeout(() => {
      PENDING.delete(requestId);
      resolve({ status: "failed", error: "The purchase timed out. Please try again." });
    }, timeoutMs);
    PENDING.set(requestId, { resolve, timer });
  });
}

export function newRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}
