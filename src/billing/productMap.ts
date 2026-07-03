/* ═══════════════════════════════════════════════════════════════
   billing/productMap — the single place internal ids, Razorpay ids
   and Apple product ids are tied together. Keeping them in one map
   prevents the three id spaces from drifting apart (the failure mode
   the source plan §3 warns about).

   Apple product ids are PLACEHOLDERS until the matching products are
   created in App Store Connect — they MUST be kept byte-identical to
   the ASC product identifiers. Razorpay ids equal the internal pack /
   plan id the existing `payments/pack/order` Lambda already accepts.
   ═══════════════════════════════════════════════════════════════ */

import type { BillingCycle } from "./types";

export type BillingType = "consumable" | "subscription";

export interface ProductMapping {
  internalId: string;
  /** App Store Connect product id. null → not purchasable via Apple IAP
      (e.g. the free trial plan). */
  appleProductId: string | null;
  /** Id passed to the Razorpay order Lambda (today: the pack/plan id). */
  razorpayId: string;
  billingType: BillingType;
}

/* Credit packs — consumables. Ids match CREDIT_PACKS in lib/credits.ts. */
const PACK_PRODUCTS: ProductMapping[] = [
  { internalId: "day-pass", appleProductId: "in.rikoai.credits.200", razorpayId: "day-pass", billingType: "consumable" },
  { internalId: "starter", appleProductId: "in.rikoai.credits.100", razorpayId: "starter", billingType: "consumable" },
  { internalId: "growth", appleProductId: "in.rikoai.credits.500", razorpayId: "growth", billingType: "consumable" },
  { internalId: "pro", appleProductId: "in.rikoai.credits.1500", razorpayId: "pro", billingType: "consumable" },
];

/* Subscription plans — auto-renewable. "trial" is free (no IAP product). */
const PLAN_PRODUCTS: ProductMapping[] = [
  { internalId: "trial", appleProductId: null, razorpayId: "trial", billingType: "subscription" },
  { internalId: "monthly", appleProductId: "in.rikoai.monthly", razorpayId: "monthly", billingType: "subscription" },
  { internalId: "yearly", appleProductId: "in.rikoai.yearly", razorpayId: "yearly", billingType: "subscription" },
];

export const PRODUCT_MAP: Record<string, ProductMapping> = Object.fromEntries(
  [...PACK_PRODUCTS, ...PLAN_PRODUCTS].map((p) => [p.internalId, p]),
);

export function getProductMapping(internalId: string): ProductMapping | undefined {
  return PRODUCT_MAP[internalId];
}

/** Resolve the Apple product id for a purchase. For subscriptions an
    annual cycle maps to the `.annual` variant when one exists. Returns
    null when the item can't be bought via Apple IAP. */
export function getAppleProductId(internalId: string, billingCycle?: BillingCycle): string | null {
  const base = PRODUCT_MAP[internalId];
  if (!base || !base.appleProductId) return null;
  if (base.billingType === "subscription" && billingCycle === "annual") {
    return base.appleProductId.replace(/\.monthly$/, ".annual");
  }
  return base.appleProductId;
}
