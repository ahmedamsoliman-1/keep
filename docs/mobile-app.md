# Mobile app plan — "Keep for Android" as a proper app

This document is the rethink of the mobile app: where it is, why it can feel
like a clipboard-only tool, and how we make it a fully usable mobile client for
everything the website can do — without forking the product into a mess.

## 1. Where the Android app actually is

The current APK (v0.3.0) is **not** clipboard-only, even though earlier
builds were branded that way. `apps/keep-mobile/src` ships a full companion:

| Area                | Web                             | Android today                                                                                                               |
| ------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Passwords           | ✔ add/edit/delete/copy/search   | ✔ same (vault-unlocked CRUD)                                                                                                |
| Authenticator codes | ✔ local TOTP generation         | ✔ same                                                                                                                      |
| Prompts             | ✔ CRUD/search/copy              | ✔ same                                                                                                                      |
| API Keys            | ✔ (new, feature-flagged)        | ✔ (new, same release)                                                                                                       |
| Secrets (projects)  | ✔ full CRUD + import/export     | ✔ browse/unlock, variables, dotenv import                                                                                   |
| Clipboard           | ✔ history, manual send          | ✔ manual send, history, tap-to-copy                                                                                         |
| Overview dashboard  | ✔                               | ✖ (no home screen with counts/shortcuts)                                                                                    |
| Profile & account   | ✔                               | ✖ (no profile edit, display name)                                                                                           |
| Settings            | ✔ MFA, passkeys, devices, vault | ◖ partial (theme, auto-lock, quick unlock, scopes) — no device list/revoke, no MFA/passkey management, no recovery-key view |
| Device sessions     | ✔ list + revoke                 | ✖ (only "this session" info)                                                                                                |
| Vault management    | ✔ settings, recovery key        | ✖ (unlock only)                                                                                                             |

The vault key is memory-only with optional Keystore-backed quick unlock; the
pairing uses the shared device-authorization flow with 14 vault scopes.

## 2. Why it can feel like a clipboard-only app

1. **The product is named "Keep Clipboard"** (`tauri.conf.json` productName,
   identifier `space.aamsdn.keep-clipboard`, connect-screen copy, store
   listing). The branding never caught up with v0.2.0's scope.
2. **One Tauri app carries three platforms.** `src/main.ts` branches on
   `platform === "android"` and mounts the real app into `#mobile-root`, while
   macOS/Windows keep the small clipboard popover. Releases, versioning,
   naming and release notes are shared, so the Android story is invisible.
3. **Old installs** that paired before v0.2.0 keep clipboard-only scopes until
   they reconnect; the app gates vault tabs behind that, which reads as
   "this app is for clipboard".

## 3. Decision — one mobile app, two distributions

**Do not build two mobile apps.** A "Keep" vault app plus a separate
"Keep Clipboard" app would mean two pairings, two sessions, two auto-lock
surfaces, and a confusing first-run choice. Clipboard is a capability of the
one account, not a second product on the phone.

Recommended shape:

- **Keep (Android app)** — the full mobile client: vault, Passwords, API Keys,
  Authenticator, Prompts, Secrets, Clipboard, Settings. One pairing, one
  session, one vault unlock.
- **Keep Clipboard (macOS/Windows menu-bar app)** — stays a deliberately small
  companion, exactly as scoped in Phase 15b.

"Two apps if needed" resolves to: **two native distributions, one mobile app.**

## 4. Phased plan

### M0 — Shipped in this change

- API Keys tab on Android (search, expiry filter, reveal/copy with
  auto-clear, CRUD) matching the new web workspace.
- Device scopes grow to 14 (`apikeys:read/write`); paired devices are prompted
  to reconnect for the new scopes.

### M1 — Product split and rename (shipped 2026-12-17)

1. Extracted the mobile client into `apps/keep-mobile`:
   - its own Vite entry, `tauri.conf.json` (productName **Keep**, identifier
     `space.aamsdn.keep`, version restarting at 0.3.0), capabilities, Android
     project, signed-release workflow wiring, and Keystore plugin;
   - moved `src/mobile/**` plus the secure-session Rust commands it needs;
   - `apps/keep-desktop` is now desktop-only (popover, tray, autostart) with no
     platform branch in `main.ts`.
2. Shared code is unchanged: `@keephq/api-client`, `@keephq/crypto`,
   `@keephq/domain`, `@keephq/dotenv` remain the only cross-app imports.
3. The website download page and pairing copy now present **Keep for Android**
   (the macOS/Windows app remains **Keep Clipboard**).

Why extract rather than rename in place: independent versioning and release
gates, a smaller desktop bundle, no `isMobile` branching, and honest store
metadata. The extraction is mechanical (no behavior change) and can be one
commit, mirroring the Envault → Keep step-0 discipline.

### M2 — Feature parity with the website (shipped 2026-12-17)

Delivered against the existing BFF routes only:

1. **Overview-lite home**: counts for passwords, API keys, codes, prompts and
   projects, API-key expiry buckets, recent clipboard and quick actions.
2. **Devices & sessions**: list sessions (name, last used, scopes) and revoke
   from the phone, with local sign-out when the current session is revoked.
3. **Account**: display-name editing, MFA status/enable/disable, and an honest
   passkey pointer (WebAuthn is web-only).
4. **Vault**: status, auto-lock/quick-unlock controls, and a recovery-key
   pointer to the web app (no server endpoint exposes the key).
5. **Secrets completion**: project and environment create/rename, and variable
   add/edit/delete with client-side encryption (values never leave the phone in
   plaintext). Dotenv import/export is retained; project/environment deletion
   stays on the web.

### M3 — Platform maturity (shipped 2026-12-17)

- Biometric gate (BiometricPrompt, with device-credential fallback) for unlock
  and, optionally, reveal/copy — off by default.
- Sharesheet target (`ACTION_SEND` text) that opens an explicit send sheet;
  never auto-sends.
- Content-free clipboard notifications while the app is open, plus a settings
  toggle and runtime permission.
- Pull-to-refresh helpers, edge-to-edge system bars with safe-area padding,
  DeX/tablet breakpoints, and a Quick Settings tile that opens the Clipboard
  tab.
- Device QA (biometrics, sharesheet, notifications, tile, DeX) still needs a
  physical device or emulator; the code is written but not device-verified.

### M4 — Later

- iOS/iPadOS companion (Phase 17 shape) reusing the same contracts.
- Wear OS glance surface (Phase 19 scope).

## 5. Alternatives considered

- **React rewrite of the mobile UI.** The hand-rolled DOM app is ~8.5k lines
  and works; a rewrite would buy component reuse from the website but cost
  weeks and risk regressions in a security-sensitive surface. Rejected for
  now; revisit only if M2 stalls.
- **Two mobile apps (vault + clipboard).** Rejected — two pairings and two
  lock surfaces for one account; clipboard-only users still need the vault for
  the secret-guard-adjacent flows.
- **PWA instead of the APK.** Keeps a single codebase but loses Keystore quick
  unlock, biometrics, sharesheet, and reliable background behavior. Keep the
  Tauri APK.

## 6. Verification gates (per repo policy)

- `pnpm check` green on every M-step.
- Browser QA at 390px/768px in light/dark for any shared-code change.
- Android verification on an arm64 emulator (boot, WebCrypto/Keystore, PBKDF2)
  before release; signed release via the existing `native-release` keystore
  workflow. Rust/Android toolchain caveats in `memory/local-build-environment.md`
  apply.
