"use client";

/* ═══════════════════════════════════════════════════════════════
   useOnboardingGate — CLIENT-MODE ONLY.

   A brand-new self-serve signup has no connected company yet (their
   Tally isn't linked). The live-data screens ride a shared dev
   identity that IS a member of the demo books (Bandra Soap), so
   without this gate a fresh user would land on the demo company
   instead of being asked to connect their own Tally.

   This hook asks the gateway "what companies does THIS user own?"
   scoped to their real Cognito JWT (x-riko-token, NOT the shared dev
   header). Zero companies → show the Connect-your-Tally onboarding
   instead of the app.

   Active only on the CLIENT build (app.rikoai.in). The dev box keeps
   its shared-dev demo behaviour untouched. Any error → do NOT gate
   (never lock a user out of the app over a flaky check).
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { getValidIdToken } from "./auth-context";
import { checkLiveMode, setClientConnected } from "./live-data";
import { IS_CLIENT_MODE } from "./feature-flags";

export interface OnboardingState {
  loading: boolean;
  showOnboarding: boolean;
}

export function useOnboardingGate(authed: boolean): OnboardingState {
  const [state, setState] = useState<OnboardingState>({
    loading: IS_CLIENT_MODE && authed,
    showOnboarding: false,
  });

  useEffect(() => {
    if (!IS_CLIENT_MODE || !authed) {
      // Dev box / not signed in → never gate, never suppress the data layer.
      setClientConnected(true);
      setState({ loading: false, showOnboarding: false });
      return;
    }
    let mounted = true;
    setState({ loading: true, showOnboarding: false });
    (async () => {
      // Client build (app.rikoai.in). CONNECTED only when the gateway returns a
      // clean, NON-EMPTY company list for THIS user (JWT-scoped via x-riko-token,
      // never the shared dev identity). Empty list, error response, missing token,
      // or any exception → treated as NOT connected: show Connect-your-Tally AND
      // suppress the data layer, so no shared-dev/demo books ever surface.
      // Conservative by design — the product requires "real data only after
      // connection". When self-serve per-user connections exist (Stage B), revisit
      // the error branch so a transient gateway blip can't bounce a genuinely
      // connected user to onboarding.
      let connected = false;
      try {
        const live = await checkLiveMode();
        if (!live) {
          // Proxy not configured (Vercel / mock) — not the client box. Don't gate,
          // don't suppress.
          if (mounted) {
            setClientConnected(true);
            setState({ loading: false, showOnboarding: false });
          }
          return;
        }
        const token = await getValidIdToken();
        if (token) {
          const res = await fetch("/api/riko/rpc/get_user_companies", {
            method: "POST",
            headers: { "content-type": "application/json", "x-riko-token": token },
            body: "{}",
          });
          const j = (await res.json().catch(() => null)) as
            | { success?: boolean; data?: unknown }
            | null;
          const list =
            j && j.success && Array.isArray(j.data) ? (j.data as unknown[]) : null;
          connected = list !== null && list.length > 0;
        }
      } catch {
        connected = false;
      }
      if (!mounted) return;
      setClientConnected(connected);
      setState({ loading: false, showOnboarding: !connected });
    })();
    return () => {
      mounted = false;
    };
  }, [authed]);

  return state;
}
