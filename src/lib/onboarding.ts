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
import { checkLiveMode } from "./live-data";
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
      setState({ loading: false, showOnboarding: false });
      return;
    }
    let mounted = true;
    setState({ loading: true, showOnboarding: false });
    (async () => {
      try {
        const [live, token] = await Promise.all([checkLiveMode(), getValidIdToken()]);
        if (!mounted) return;
        if (!live || !token) {
          setState({ loading: false, showOnboarding: false });
          return;
        }
        const res = await fetch("/api/riko/rpc/get_user_companies", {
          method: "POST",
          headers: { "content-type": "application/json", "x-riko-token": token },
          body: "{}",
        });
        const j = (await res.json().catch(() => null)) as
          | { success?: boolean; data?: unknown }
          | null;
        if (!mounted) return;
        const list = j && j.success && Array.isArray(j.data) ? (j.data as unknown[]) : null;
        // Gate ONLY on a clean, empty result; any error/unknown → let them in.
        setState({ loading: false, showOnboarding: list !== null && list.length === 0 });
      } catch {
        if (mounted) setState({ loading: false, showOnboarding: false });
      }
    })();
    return () => {
      mounted = false;
    };
  }, [authed]);

  return state;
}
