---
title: Keep mobile sweep (v0.3.0)
tags: [keep, android, mobile, releases]
updated: 2026-12-17
---

# Keep mobile sweep (v0.3.0)

- 2026-12-17: Overnight sweep shipped M1+M2+M3 on branch `feat/keep-mobile-0.3.0`
  (commits 1ffeb47, f8f6f69, 7d683c6, c2aa80f). The Android client now lives in
  `apps/keep-mobile` — productName **Keep**, identifier `space.aamsdn.keep`,
  version 0.3.0. `apps/keep-desktop` is the macOS/Windows **Keep Clipboard**
  companion only. Summary + QA checklist: `docs/mobile-0.3.0-sweep.md`.
- 2026-12-17: Release asset renamed to `Keep-Android-universal.apk`;
  `android-test.yml` and `release-native.yml` build `apps/keep-mobile`; the
  download page accepts old and new asset names. Same `native-release`
  keystore signs the new app id.
- 2026-12-17: `gh` is NOT authenticated on this Mac — pushing the branch and
  running the signed-APK workflow needs `gh auth login` (or a git push via
  credentials). Native compile/device QA (biometrics, sharesheet, tile,
  notifications, DeX) still pending; CI compiles the Kotlin/Rust.
