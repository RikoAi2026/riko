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

export interface OnboardingState {
  loading: boolean;
  showOnboarding: boolean;
}

export function useOnboardingGate(authed: boolean): OnboardingState {
  const [state, setState] = useState<OnboardingState>({
    loading: authed,
    showOnboarding: false,
  });

  useEffect(() => {
    if (!authed) {
      // Not signed in → never gate, never suppress the data layer.
      setClientConnected(true);
      setState({ loading: false, showOnboarding: false });
      return;
    }
    // Gate runs for any signed-in user now (dev + client) — both have their own
    // per-user Cognito pool, so we always resolve THIS user's real companies.
    let mounted = true;
    setState({ loading: true, showOnboarding: false });
    (async () => {
      // Client build (app.rikoai.in). We gate to Connect-your-Tally ONLY on a
      // DEFINITIVE answer from the gateway: a clean, successful response whose
      // company list we can read AND which is empty for THIS user (JWT-scoped via
      // x-riko-token, never the shared dev identity). A non-OK response, malformed
      // body, missing token, or thrown error is INDETERMINATE and must NOT bounce a
      // genuinely-connected user to onboarding — that false-negative is exactly the
      // "I logged in but can't see my companies" bug. The shared-dev static
      // fallback has been removed server-side (ALLOW_DEV_AUTH=false), so treating an
      // indeterminate check as "show the app" can no longer surface anyone else's
      // books. Default therefore is connected=true; only a confirmed empty list flips
      // it to onboarding.
      let connected = true;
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
          if (res.ok && j && j.success === true && Array.isArray(j.data)) {
            // Definitive: gate only when the user truly owns zero companies.
            connected = (j.data as unknown[]).length > 0;
          }
          // else: non-OK / malformed / !success → indeterminate, leave connected=true.
        }
        // Missing token → indeterminate; the auth gate handles genuine sign-out.
      } catch {
        connected = true;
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
