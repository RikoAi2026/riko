# Auth & access — sign-in, modes, RBAC

> Status: Living · Last verified: 2026-08-01 · Code: `src/components/auth/auth-screen.tsx`,
> `src/lib/auth-context.tsx`, `src/lib/server/platform-admin.ts`, `src/components/screens/access.tsx`,
> `src/lib/feature-flags.ts`

## Sign-in (Cognito)

Separate pools per environment (**accounts don't carry across** — see
[architecture/environments](../architecture/environments.md)): dev `ap-south-1_8d7QjPvpQ`,
prod `ap-south-1_zfmImLHFM`. Default landing is **sign-up**; **email-OTP forgot-password**
is live on the sign-in screen (shipped 2026-07-31). The app reads the id token client-side
and forwards it as `x-riko-token` to the proxy.

## Three distinct access layers (don't conflate them)

1. **Mode gating** (build-time): `IS_CLIENT_MODE` + `CLIENT_HIDDEN_TABS` decide which tabs
   exist for customers. Diagnostics (`/debug/*`, chat traces, `get_*` names) gate on
   `IS_CLIENT_MODE` separately and never show on the client box.
2. **Platform admin** (Riko staff): `resolvePlatformAdmin` matches the id-token **email**
   against `RIKO_PLATFORM_ADMINS` (comma list, server-side env). With NO allowlist set and
   not in client mode, every signed-in user qualifies (dev-box convenience, behind nginx
   basic-auth); **client mode never gets the open fallback**. Gates `/admin` and every
   `/api/admin/*` method.
3. **Per-org RBAC** (customer teams): the Access screen — roles × permissions registry,
   member invites, per-user overrides, customer assignment, audit log — calling guarded
   `rbac_*` RPCs (owner-immutable, no self-escalation, enforced server-side). The
   client-visible **Settings** screen carries the team/invite surface this feeds.

## Role play (dev)

`SHOW_ROLE_SWITCHER` (dev mode only) swaps personas — incl. the ICICI RM view
(`icici-rm.tsx`), which replaces the owner surface entirely for that role.

## Limitations

- **RBAC is in shadow**: the `rbac_*` backend RPCs are not live; the Access screen shows
  a "not yet live" state rather than fake members, and nothing is actually enforced
  per-role in production yet. Client-side `canApproveAmount`-style checks (Entries) are
  UX previews of the future enforcement, not security.
- Platform-admin matching is exact-email — an allowlist typo silently locks an admin out
  (it happened; the prod list is now verified).
- No SSO/2FA; password policy is Cognito default; prod admin account has
  `email_verified: false` (matters only to email-dependent flows).
