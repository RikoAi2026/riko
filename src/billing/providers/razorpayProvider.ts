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
import { createPackOrder, verifyPackPayment } from "@/lib/credits";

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
    // Step 1 — backend creates a Razorpay order for the pack.
    const ord = await createPackOrder(input.planId);
    if (!ord.ok) return { status: "failed", error: ord.error };

    const ready = await loadRazorpay();
    if (!ready || typeof window === "undefined" || !window.Razorpay) {
      return { status: "failed", error: "Couldn't open the payment window. Please try again." };
    }

    const o = ord.order;
    // Step 2 — Razorpay hosted Checkout. Resolve the Promise from the
    // handler (success/verify) or the modal dismiss (cancel).
    return new Promise<PaymentResult>((resolve) => {
      const rzp = new window.Razorpay!({
        key: o.key_id,
        order_id: o.order_id,
        amount: o.amount,
        currency: o.currency,
        name: "Riko",
        description: `${o.pack.name} · ${o.pack.credits} credits`,
        prefill: { email: input.email },
        theme: { color: "#16A34A" },
        // Step 3 — verify the signature server-side, then credits are granted.
        handler: async (resp) => {
          const v = await verifyPackPayment({
            razorpay_payment_id: resp.razorpay_payment_id,
            razorpay_order_id: resp.razorpay_order_id,
            razorpay_signature: resp.razorpay_signature,
            pack_id: input.planId,
            grant_token: o.grant_token,
          });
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
