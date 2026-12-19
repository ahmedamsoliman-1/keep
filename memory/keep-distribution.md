---
title: Keep distribution state
tags: [keep, releases, raff, distribution]
updated: 2026-12-19
---

# Keep distribution state

- 2026-12-19: GitHub `ahmedamsoliman-1/keep` has one release, `keep-v0.1.1`,
  with **zero assets**; only tags `keep-v0.1.0` and `keep-v0.1.1` exist. The
  live `https://keep.aamsdn.space/download` shows "release in progress" for
  Windows and Android; the macOS button serves the committed
  `apps/website/public/downloads/Keep-Clipboard-0.1.0-arm64.dmg` (5.6 MB). Do
  not delete that DMG until a real desktop build is published elsewhere.
- 2026-12-19: The only Android auto-release run (id 50269842805, 2026-12-18,
  branch `development`) failed with zero jobs. `gh` is not authenticated on
  this Mac, so run logs cannot be read here. The workflow is configured for
  pushes to `main`.
- 2026-12-19: Current versions: desktop 0.2.0, mobile 0.3.0, VS Code 0.4.1.
  No local dmg/exe/msi build artifacts.
- 2026-12-19: Raff is live at `https://raff.aamsdn.space` (health 200) with
  only product `wadah-ledger`; `keep` does not exist yet. Raff uses Upstash
  Redis + GCS, not Prisma/Postgres. Admin write routes accept a
  publish-scoped Bearer token; artifact upload requires `releaseId`.
- 2026-12-19: Reviewed `raff/docs/keep-migration-plan.md` (same text as the
  proposed Keep migration). Main corrections: there is no release history to
  import (one empty release); fix publishing before migrating; `/check` takes
  versionName, not versionCode; `x-raff-sha256` is absent on the GCS 302 path;
  Keep's website has no existing admin allowlist (Phase 3 premise is false);
  `release-native.yml` does not build a VSIX.
- 2026-12-19: Implemented the Raff publish path: `scripts/raff-publish.mjs`
  (create-or-get release, upload, `--replace`, `--dry-run`) and
  `scripts/raff-publish.test.mjs` (7 mock checks, `pnpm test:raff-publish`).
  Wired `android-auto-release.yml` (beta), `release-native.yml` (stable) and
  `release-vscode.yml` (stable/beta), guarded by `RAFF_ENABLED` and best effort.
  Plan rewritten at `raff/docs/keep-migration-plan.md`. Phase 0 (Raff `keep`
  product + token in `native-release`/`vscode-release`, fix the Android release)
  and Phase 2 (website) remain. No real publish attempted.
- 2026-12-19: Raff is deployed on Vercel. Vercel Functions cap request bodies at
  4.5 MB (20 MiB beta), so the 70.5 MB Android APK gets a 413 before Raff's
  `MAX_UPLOAD_MB` check. Raising `MAX_UPLOAD_MB` cannot fix it. A real publish
  needs presigned direct-to-GCS uploads, a Raff-side GitHub asset import, or a
  container deployment. The empty Raff release `0.3.5` already exists and can
  be reused.
- 2026-12-19: Keep's `scripts/raff-publish.mjs` now uses Raff's signed direct
  upload (`POST /api/admin/uploads` -> PUT to GCS -> `POST
/api/admin/uploads/complete`) instead of multipart, which Vercel rejects
  above 4.5 MB. The multipart path remains only as the local-storage fallback.
  Eight mock tests pass (`pnpm test:raff-publish`). Retry `0.3.5` with the
  manual **Publish release to Raff** workflow after pushing; `MAX_UPLOAD_MB`
  can stay at 512.
- 2026-12-19: The 404 from `POST /api/admin/uploads` means the deployed Vercel
  build predates the direct-upload routes, not that the release is missing.
  Without a Bearer token Raff's middleware returns 401 and hides this; with
  `Authorization: Bearer x` a missing route returns Next.js 404 HTML. Redeploy
  Raff from `main` (commit `2a83879` or later) and verify the route answers 401
  `Invalid API token`. The Keep publisher now explains this case; 9 mock tests.
- 2026-12-19: The macOS job was cancelled before any step because GitHub
  reported `macos-14-arm64-us-default` is not supported for this repo. Switched
  the macOS job to `macos-13` and a universal build
  (`universal-apple-darwin`), producing
  `Keep-Clipboard-macOS-universal.dmg` with arch `universal`. The native
  `publish` job now declares `environment: native-release` so it can read
  `RAFF_PUBLISH_TOKEN`. Windows needs the environment variable
  `KEEP_WINDOWS_RELEASE_APPROVED=true` plus the environment secrets
  `WINDOWS_CERTIFICATE_BASE64` and `WINDOWS_CERTIFICATE_PASSWORD`; VS Code needs
  `RAFF_PUBLISH_TOKEN` in `vscode-release`.
- 2026-12-19: Added `.github/workflows/raff-vscode.yml`: packages the VS Code
  extension and uploads the VSIX to Raff only, with no Marketplace publish and
  no `VSCE_PAT`. It uses the existing `RAFF_PUBLISH_TOKEN` in `native-release`.
  Channel `auto` maps an even minor to `stable` and an odd minor to `beta`
  (0.4.1 -> stable). The VSIX is also saved as a workflow artifact.
