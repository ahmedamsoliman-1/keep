# Keep for Android

The full Keep mobile client: vault (Passwords, API Keys, Authenticator codes,
Prompts, Secrets) plus Clipboard, Settings and device management in one app.

This app is Android-only. The macOS/Windows menu-bar companion lives in
`apps/keep-desktop` and shares the same `@keephq/*` packages.

## Develop

```bash
pnpm --filter keep-mobile dev
pnpm --filter keep-mobile typecheck
pnpm --filter keep-mobile test
pnpm tauri android dev        # from this directory
pnpm tauri android build --apk --ci
```

Signed APKs are produced by the **Android signed test APK** GitHub Actions
workflow (`.github/workflows/android-test.yml`), which uses the
`native-release` environment keystore. Local native builds on some machines are
blocked; see `memory/local-build-environment.md` in the repo root.

Never commit keystores, passwords, `.env` files, or device tokens.
