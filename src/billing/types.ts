/* ═══════════════════════════════════════════════════════════════
   billing/types — the provider-neutral payment contract.

   Every payment button calls billingRouter.startPayment(input) and
   gets back a PaymentResult, regardless of whether the money moved
   through Razorpay (web/Android/desktop/iOS-browser) or Apple IAP
   (inside the iOS App Store app). The UI branches on `status`, never
   on the provider.
   ═══════════════════════════════════════════════════════════════ */

/** Where the current session is running — decides the payment provider. */
export type PaymentRuntime =
  | "IOS_APP" // iOS UA *and* the native StoreKit bridge is present
  | "IOS_BROWSER" // iOS Safari/Chrome — no StoreKit, so Razorpay
  | "ANDROID_APP"
  | "ANDROID_BROWSER"
  | "WEB_BROWSER"
  | "UNKNOWN"; // SSR / non-browser

export type BillingCycle = "monthly" | "annual";

export interface PaymentInput {
  /** Internal id — a credit-pack id ("growth") or a plan id ("monthly"). */
  planId: string;
  /** The signed-in user's credit identity (Cognito sub). */
  userId: string;
  /** Optional prefill for Razorpay checkout. */
  email?: string;
  orgId?: string;
  billingCycle?: BillingCycle;
}

export interface EntitlementSnapshot {
  key: string;
  status: string;
  validUntil?: string | null;
}

/** The single shape every provider resolves to. Never throws for a
    normal user outcome — cancel/pending/failed are values, not errors. */
export type PaymentResult =
  | { status: "success"; creditsAdded?: number; newTotal?: number | null; entitlement?: EntitlementSnapshot }
  | { status: "cancelled" }
  | { status: "pending" }
  | { status: "failed"; error: string };

export interface BillingProvider {
  purchase(input: PaymentInput): Promise<PaymentResult>;
  /** Apple only — StoreKit restore. Razorpay has no equivalent. */
  restore?(userId: string): Promise<PaymentResult>;
}
