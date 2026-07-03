/* Billing layer — provider-neutral payment routing. UI imports from
   here only (never from a provider or from Razorpay directly). */

export { startPayment, restorePurchases, providerForRuntime } from "./billingRouter";
export { detectPaymentRuntime, isIOSApp, hasIOSBridge } from "./platform";
export { getAppleProductId, getProductMapping, PRODUCT_MAP } from "./productMap";
export type {
  PaymentRuntime,
  PaymentInput,
  PaymentResult,
  BillingCycle,
  BillingProvider,
  EntitlementSnapshot,
} from "./types";
