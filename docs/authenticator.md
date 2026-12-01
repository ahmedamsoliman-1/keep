# Keep Authenticator

Keep Authenticator is the planned fourth product area alongside Keep Secrets,
Keep Passwords, and Keep Clipboard.

Its job is different from account security settings: instead of configuring MFA
for signing in to Keep itself, this product area stores external TOTP accounts
and generates one-time codes inside the Keep vault so users can gradually
replace standalone authenticator apps such as Microsoft Authenticator, Google
Authenticator, Authy, and similar tools.

## Product boundary

- **Keep account MFA** stays in Settings and protects access to the Keep account.
- **Keep Authenticator** is a user workspace for third-party TOTP accounts.
- Both may reuse RFC 6238 TOTP, but they are different data domains, lifecycles,
  and UX surfaces.

## Security model

- Third-party TOTP secrets must be encrypted client-side with the existing vault
  key. The server stores ciphertext only.
- Code generation should happen on trusted clients after the vault is unlocked.
- Imported or scanned setup secrets must never be logged or persisted in
  plaintext outside the trusted client.
- The feature should reuse the same route/auth/device foundations already used
  by Passwords and Clipboard.

## Why this belongs in Keep

Users already unlock the Keep vault for secrets and passwords. Authenticator is
the natural fourth section because it:

- reuses the same encrypted vault session,
- benefits from the same device authorization stack for native clients,
- gives users one platform instead of separate password and OTP tools,
- creates a clean path to mobile and desktop code generation later.

## Android surface

Keep for Android (v0.2.0) added the first native Authenticator surface. After
the vault is unlocked, accounts are decrypted locally, codes are generated on
the device with WebCrypto HMAC per RFC 6238, and the code list refreshes once a
second. Accounts can be added from an `otpauth://totp` link or manually, edited
and deleted; secrets never leave the device unencrypted.

## Delivery phases

### A0 — Web foundation

- Add Authenticator as a feature-flagged fourth section in navigation.
- Define the encrypted `AuthenticatorAccount` contracts, crypto helpers, domain
  entity, repository, API client, and API routes.
- Ship the first web workspace for add/list/reveal/copy/delete of TOTP accounts.

### A1 — Capture and migration

- QR-code scanning.
- Manual key entry.
- Issuer/account normalization.
- Migration-friendly import paths where practical.

### A2 — Daily use hardening

- Search, sort, favorites, folder/tag maturity.
- Better clock-drift handling and refresh UX.
- Optional recent-auth or reveal gates for especially sensitive actions.

### A3 — Reach across clients

- Desktop support.
- Mobile support.
- Shared vault unlock behavior across surfaces.
- Future VS Code support only if the UX is genuinely useful and secure.

## Current status

- A feature-flagged `/app/authenticator` workspace now exists as the planning
  home for the fourth section.
- The full encrypted authenticator-account vault is not implemented yet.
- Existing MFA/TOTP code in Settings remains account-security infrastructure,
  not the new product area.
