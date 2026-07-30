/* ═══════════════════════════════════════════════════════════════
   billing/providers/razorpayProvider — the ONLY module allowed to
   touch Razorpay. Moved verbatim out of components/screens/credits.tsx
   so no UI component imports Razorpay directly (acceptance #1).

   Flow (unchanged from before, just relocated):
     1. backend creates a Razorpay order (createPackOrder) — returns the
        public key + a signed grant token bound to the pack;
     2. Razorpay hosted Checkout collects the payment;
     3. the signature is verified server-side (verifyPackPayment), which
        grants the credits and updates the wallet.
   ═══════════════════════════════════════════════════════════════ */

import type { BillingProvider, PaymentInput, PaymentResult } from "../types";
import { createPackOrder, verifyPackPayment, createPlanOrder, verifyPlanPayment } from "@/lib/credits";
import { getProductMapping } from "../productMap";

/* Razorpay Checkout — loaded on demand (Stage C live payments). */
interface RazorpayResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}
interface RazorpayOptions {
  key: string;
  order_id: string;
  amount: number;
  currency: string;
  name: string;
  description?: string;
  prefill?: { email?: string; name?: string };
  theme?: { color?: string };
  handler: (r: RazorpayResponse) => void;
  modal?: { ondismiss?: () => void };
}
interface RazorpayInstance {
  open: () => void;
}
declare global {
  interface Window {
    Razorpay?: new (o: RazorpayOptions) => RazorpayInstance;
  }
}

function loadRazorpay(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === "undefined") return resolve(false);
    if (window.Razorpay) return resolve(true);
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.body.appendChild(s);
  });
}

export const razorpayProvider: BillingProvider = {
  async purchase(input: PaymentInput): Promise<PaymentResult> {
    // Subscription plans (e.g. "yearly") and credit packs share the SAME
    // Razorpay checkout mechanics but hit different backend routes
    // (/payments/plan/* vs /payments/pack/*) and grant different things. The
    // productMap decides which; everything below is order-shape-identical.
    let isPlan = getProductMapping(input.planId)?.billingType === "subscription";

    // Step 1 — backend creates a Razorpay order for the pack or plan.
    let ord = isPlan ? await createPlanOrder(input.planId) : await createPackOrder(input.planId);
    // LOCAL dev fallback: the deployed dev backend only exposes /payments/pack/*
    // (the "yearly" plan is injected into the PACK catalog as a hotfix) — the
    // /payments/plan/* routes 404, so a plan switch fails before Checkout opens.
    // If the plan order fails, retry through the pack route (same id) so the paid
    // switch still works on dev. Harmless once /payments/plan/* is deployed: this
    // only runs when the plan route errors. Grants credits via pack-verify; the
    // plan itself is reflected client-side (credits.ts setPlan).
    if (isPlan && !ord.ok) {
      const packFallback = await createPackOrder(input.planId);
      if (packFallback.ok) {
        isPlan = false;
        ord = packFallback;
      }
    }
    if (!ord.ok) return { status: "failed", error: ord.error };

    const ready = await loadRazorpay();
    if (!ready || typeof window === "undefined" || !window.Razorpay) {
      return { status: "failed", error: "Couldn't open the payment window. Please try again." };
    }

    // Normalize the item across the two order shapes (order.pack / order.plan).
    const o = ord.order;
    const item = "plan" in o ? o.plan : o.pack;
    // Checkout key. Defaults to the key_id the backend returned with the order
    // (so it always matches the account that created order_id — the safe path).
    // NEXT_PUBLIC_RAZORPAY_KEY_ID is an OPT-IN override for production LIVE mode:
    // set it ONLY when the backend also creates + verifies orders under the SAME
    // live Razorpay account, otherwise Checkout rejects the mismatch. Left unset
    // on dev/local, so test-mode checkout is unaffected. The value lives in the
    // deploy env (never committed) — key_id is publishable; the secret stays
    // server-side on the backend that verifies the signature.
    const checkoutKey = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || o.key_id;
    // Step 2 — Razorpay hosted Checkout. Resolve the Promise from the
    // handler (success/verify) or the modal dismiss (cancel).
    return new Promise<PaymentResult>((resolve) => {
      const rzp = new window.Razorpay!({
        key: checkoutKey,
        order_id: o.order_id,
        amount: o.amount,
        currency: o.currency,
        name: "Riko",
        description: `${item.name} · ${item.credits} credits`,
        prefill: { email: input.email },
        theme: { color: "#16A34A" },
        // Step 3 — verify the signature server-side, then the grant is applied.
        handler: async (resp) => {
          const common = {
            razorpay_payment_id: resp.razorpay_payment_id,
            razorpay_order_id: resp.razorpay_order_id,
            razorpay_signature: resp.razorpay_signature,
            grant_token: o.grant_token,
          };
          const v = isPlan
            ? await verifyPlanPayment({ ...common, plan_id: input.planId })
            : await verifyPackPayment({ ...common, pack_id: input.planId });
          if (v.ok) {
            resolve({ status: "success", creditsAdded: v.creditsAdded, newTotal: v.newTotal });
          } else {
            resolve({ status: "failed", error: v.error ?? "Payment couldn't be confirmed." });
          }
        },
        modal: { ondismiss: () => resolve({ status: "cancelled" }) },
      });
      rzp.open();
    });
  },
};
