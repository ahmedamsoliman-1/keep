# Keep for Android v0.3.0 — overnight sweep

This document records the M1 + M2 + M3 sweep that turned the Android beta into
the full **Keep** mobile app. Branch: `feat/keep-mobile-0.3.0` (commits
`1ffeb47`, `f8f6f69`, `7d683c6`, `c2aa80f`).

## M1 — Product split and rename

- New app `apps/keep-mobile`: productName **Keep**, identifier
  `space.aamsdn.keep`, Android package/app id `space.aamsdn.keep`, version
  0.3.0, own Vite entry, Tauri shell (no tray/autostart), Keystore plugin,
  capabilities, icons, and the committed Android project (hand-maintained).
- `apps/keep-desktop` is now the macOS/Windows **Keep Clipboard** companion
  only: no Android branch in `src/main.ts`, no Android capability, no
  `secure_session` plugin, smaller bundle (19 kB vs 135 kB web build).
- CI: `android-test.yml` and the `release-native.yml` Android job build
  `apps/keep-mobile` and publish **`Keep-Android-universal.apk`** (renamed from
  `Keep-Clipboard-Android-universal.apk`). The download page accepts both
  names during the transition.

## M2 — Parity with the web

- **Overview home** (`src/views/home.ts`, `src/lib/overview.ts`): counts,
  API-key expiry buckets, recent clipboard, quick actions.
- **Settings parity** (`src/views/settings-extra.ts`): device sessions with
  revoke (incl. current-session sign-out), display-name editing, MFA
  enable/disable, passkey pointer (WebAuthn stays web-only), vault/recovery
  pointer (no endpoint exposes the key).
- **Secrets editing** (`src/views/projects.ts`): project/environment
  create+rename, variable add/edit/delete encrypted on-device with per-version
  optimistic concurrency; dotenv import/export retained; deletion of projects
  and environments stays on the web.

## M3 — Platform maturity

- **Biometrics** (`BiometricPlugin.kt`, `src/biometric.rs`,
  `src/lib/biometric.ts`): BiometricPrompt with device-credential fallback;
  optional "biometric unlock" and "confirm before copying" toggles; fails open
  when unavailable so no one is locked out.
- **Sharesheet** (`ShareBridge.kt`, `SharePlugin.kt`, `MainActivity.kt`,
  `src/share.rs`): `ACTION_SEND text/plain` opens an explicit send sheet;
  nothing auto-sends.
- **Quick Settings tile** (`KeepTileService.kt`): opens the Clipboard tab.
- **Notifications** (`tauri-plugin-notification`): content-free notices for new
  clipboard items while the app is open; runtime permission + toggle.
- **Pull-to-refresh** (`src/lib/pull-to-refresh.ts`), edge-to-edge system bars
  with safe-area padding, and DeX/tablet breakpoints (700px / 960px).

## Verification status

- Green locally: `pnpm typecheck`, `pnpm lint`, `pnpm test` (23 tasks, 46
  mobile tests), mobile/website/desktop builds, prettier.
- **Not verified locally** (toolchain blocked on this machine — see
  `memory/local-build-environment.md`): Kotlin/Rust compile, APK assembly,
  signing, and all on-device behavior. GitHub Actions compiles it.

## Re-signing and release

- The `native-release` environment still holds `ANDROID_KEYSTORE_BASE64`,
  `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
  The same keystore signs the new application id; Android only requires the
  same key for upgrades of the _same_ app id, so old installs keep working
  until users install Keep v0.3.0 (a new app) alongside.
- Run **Android signed test APK** from Actions to produce a signed artifact,
  then a protected `keep-v0.3.0` tag + `native-release` approval to publish.

## Device QA checklist (needs a device/emulator)

1. Install the signed APK; verify boot, pairing, vault unlock.
2. Biometric toggles: enroll/unenroll paths, fail-open behavior.
3. Share text from another app → send sheet → clipboard item.
4. Quick Settings tile → Clipboard tab.
5. Notification permission + content-free notice.
6. Edge-to-edge on Android 15/16 and DeX/tablet layout at 700/960px.
7. Upgrade path: old `space.aamsdn.keep_clipboard` install remains signed-in;
   new app pairs fresh.
