---
title: Local build environment
tags: [environment, android, toolchain]
updated: 2026-12-07
---

# Local build environment

- 2026-11-30: On this Mac, ThreatLocker (application allowlisting, active system extension) SIGKILLs rustup-managed `rustc`/`cargo` binaries from `~/.rustup/toolchains/**` (exit 137, no output), including freshly downloaded toolchains (1.100.0/1.100.1). Homebrew rustc 1.97.1 in `/opt/homebrew` runs fine. Fix is an IT allowlist entry for the rustup toolchain bins; do not keep reinstalling toolchains. Android release builds should run through GitHub Actions (`.github/workflows/android-test.yml`) on Ubuntu instead.
- 2026-11-30: Local Android release builds also need `~/.gradle/init.d/keep-local-offline.gradle` because this network cannot reach `dl.google.com` (it disables `generateReleaseLintModel`/`lintVital*`). Script is machine-local, not in the repo.
- 2026-12-01: Homebrew Rust 1.97.1 runs but cannot find Android `core` in its default sysroot. Copying matching rustup Android-target libraries into it produces compiler metadata errors such as `requires 'meta_sized' lang_item`; do not retry this sysroot workaround. Use the Ubuntu Android CI, a working container engine, or an IT allowlist for the rustup toolchain binaries. The local Docker client has no daemon socket and Podman has no VM.
- 2026-12-01: `~/.omni/tmp/keep-mobile-mock.mjs` runs the mobile UI in system Chrome with Vite, Playwright, real encrypted vault fixtures, and intercepted production API routes. The mock run passed Projects navigation, vault unlock/relock, encrypted import/export, clipboard sensitive reveal/search exclusion, repeated one-time view followed by copy/consume, and whitespace-preserving send. It uses fake browser-only preferences and clipboard/Keystore substitutions: it is not live pairing, native Keystore, native clipboard, or Android WebView verification.
- 2026-12-07: Default `node`/`pnpm` on PATH here resolve to an x86_64 binary (`/usr/local/bin/node`, "Bad CPU type in executable"). Use `export PATH="$HOME/.nvm/versions/node/v24.14.0/bin:$PATH"` for repo work. Also: vitest runs execute in Asia/Dubai local time — date math tests must anchor calendar days in UTC (see `apps/website/lib/api-key-entry.ts` for the pattern).
