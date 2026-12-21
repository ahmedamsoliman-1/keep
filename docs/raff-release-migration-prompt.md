# Reusable prompt: move a project's releases to Raff

> **How to use this file:** copy it into the target repository (or paste it into
> the agent) and fill in the Project Brief below. Then say: “Execute this
> prompt.” The agent must inspect the repository first, report what it found,
> and only then change files. Facts it cannot verify must be asked, not
> invented. The Raff API details and pitfalls below reflect the Keep migration
> as of 2026-12; verify the endpoint behavior against the current Raff code if
> something looks different.

## Project Brief (fill in before running)

```text
Project name:
Raff product slug:                     # e.g. keep, dalil, pass-finder
Repository URL:
Homepage / download page:
Icon URL (public HTTPS):
Short tagline:
Description:
Current distribution (tick all that apply):
  [ ] GitHub Releases
  [ ] binaries committed in the web app (public/)
  [ ] uploads to a GCS/S3 bucket
  [ ] VS Code Marketplace / Open VSX
  [ ] app stores
  [ ] other:
Deliverables and build commands:
  Android APK:
  Android AAB:
  iOS IPA:
  macOS dmg/pkg:
  Windows exe/msi:
  Linux AppImage/deb/rpm:
  VS Code VSIX:
  CLI tarball/zip:
  web bundle:
  other:
Version sources (package.json, tauri.conf.json, Cargo.toml, build.gradle, etc.):
Release triggers (push to main, tag pattern, manual dispatch):
Existing signing/secrets (names only, never values):
Human to create in Raff: product + publish token + GitHub environment secrets
```

---

## Mission

Move this project’s deliverables onto **Raff** (`https://raff.aamsdn.space`)
as the single shelf for releases, while keeping the existing release paths
working until Raff is verified. Use **GitHub Actions** to build; use Raff’s
publish API to store and serve the bytes.

The end state:

- Every deliverable has a correct Raff artifact: platform, kind, arch, version,
  channel, sha256, size.
- CI publishes new builds automatically where that is safe.
- A manual, no-build workflow can republish an existing GitHub release.
- Existing downloads (GitHub, committed files, ad-hoc bucket uploads,
  Marketplace) keep working until Raff is verified.
- The human has a short checklist of tokens and environment secrets to add.
- The publisher is idempotent, testable without credentials, and does not make
  Raff a hard dependency before verification.

## Hard rules

1. **Never commit secrets.** Raff tokens belong in GitHub **Environment
   secrets**, never in the repo, `NEXT_PUBLIC_*`, client bundles, or variables.
2. **Inspect before editing.** Find the real build commands, version sources,
   artifact names, release triggers and existing distribution paths. Do not
   assume a standard layout.
3. **Keep the old path until the new one is verified.** Do not delete a
   committed binary, GitHub release, bucket object, or Marketplace entry before
   a Raff artifact exists and downloads correctly.
4. **Do not mislabel versions.** An artifact must be published under the version
   it was actually built from. If surfaces have different versions (mobile
   0.3.x, desktop 0.2.x, extension 0.4.x), do not put them in one release under
   one version. Split products or exclude the mismatched artifact.
5. **Raff is best-effort during migration.** A Raff outage or missing token must
   not fail the existing GitHub/Marketplace release. Use
   `continue-on-error: true` on the Raff step and log a clear reason.
6. **Large files must not go through a serverless function body.** On Vercel the
   request limit is 4.5 MB (20 MiB beta). Use Raff’s signed direct-to-GCS upload
   for real installers; keep multipart only as a local fallback for small files.
7. **The publisher must be safe to re-run.** Reuse an existing release; skip an
   artifact whose filename and sha256 already exist; allow `--replace`.
8. **Ask one targeted question at a time** when a fact or credential is missing.
   Do not stall the whole task if code and tests can proceed without it.

## Phase 0 — Discovery (do this first)

Inspect the repository and report:

1. **Release surfaces** — every file users download and where it comes from:
   GitHub release assets, `public/` binaries, bucket URLs, Marketplace, app
   stores, package registries, Docker.
2. **Build reality** — the exact commands that produce each file, the OS each
   must run on, signing steps, and whether CI already builds it.
3. **Version reality** — where each surface’s version lives, and whether the
   versions are aligned. List concrete current values.
4. **Release triggers** — push to main, tag pattern, manual dispatch, and any
   path filters.
5. **Existing publish scripts** — ad-hoc `gsutil`/`aws s3`/`curl` uploads,
   committed binaries, deploy hooks. These are candidates to replace.
6. **Secrets and environments** — which GitHub environments already exist and
   which jobs declare them.
7. **The download page** — how it discovers files (filename matching, static
   URLs, API), and what breaks if Raff is down.

Useful commands (adapt, do not run destructive ones):

```bash
find .github/workflows -type f -maxdepth 2 -print
git ls-files | grep -Ei '\.(apk|aab|ipa|dmg|pkg|exe|msi|vsix|zip|tar\.gz|AppImage|deb|rpm)$'
grep -RInE 'releases/download|api\.github\.com/.*/releases|gsutil|gcloud storage|aws s3|VSCE_PAT|tauri-action|upload-artifact' .github apps packages scripts 2>/dev/null
node -p "require('./package.json').version" 2>/dev/null
```

Produce a short discovery report with a proposed **artifact matrix** before
implementing. If something is unknown, mark it `TO CONFIRM`.

## Phase 1 — Model the deliverables in Raff

Raff’s model:

```text
Product (one shelf entry)
  slug, name, tagline, description, icon, homepage, repo, platforms[]
  └── Release (one version on one channel)
        version, channel (stable|beta|alpha|nightly), changelog, releasedAt,
        prerelease
        └── Artifact (one downloadable file)
              kind, platform, arch, filename, contentType, size, sha256,
              storageKey, minOsVersion, signature, downloads
```

Raff already validates these sets:

- **platforms:** `android`, `ios`, `macos`, `windows`, `linux`, `web`, `vscode`,
  `cli`, `other`
- **kinds:** `apk`, `aab`, `ipa`, `dmg`, `pkg`, `zip`, `exe`, `msi`, `msix`,
  `vsix`, `tar.gz`, `appimage`, `deb`, `rpm`, `wasm`, `other`
- **arches:** `universal`, `arm64`, `x64`, `armv7`, `wasm`

Build a matrix like:

| Deliverable  | Platform | Kind   | Arch      | Version source                | Build command                                 | Trigger   | Channel |
| ------------ | -------- | ------ | --------- | ----------------------------- | --------------------------------------------- | --------- | ------- |
| Android APK  | android  | apk    | universal | `apps/mobile/package.json`    | `pnpm tauri android build --apk`              | push main | beta    |
| macOS dmg    | macos    | dmg    | universal | `apps/desktop/package.json`   | `tauri build --target universal-apple-darwin` | tag `v*`  | stable  |
| Windows exe  | windows  | exe    | x64       | `apps/desktop/package.json`   | `tauri build`                                 | tag `v*`  | stable  |
| VS Code VSIX | vscode   | vsix   | universal | `apps/extension/package.json` | `vsce package`                                | manual    | stable  |
| CLI tarball  | cli      | tar.gz | universal | `package.json`                | `pnpm build && tar`                           | tag `v*`  | stable  |

Decide **one product or several**:

- **One product** when a single download page/feed should show everything and
  the versions can live together. Releases may contain only some platforms.
- **Several products** when versions/names are truly independent, or the
  “latest” of one surface would confuse another. Splitting later is a data
  move, not a code change.

Do not force alignment that does not exist. If mobile and desktop versions
differ, either:

- keep one product and publish only the matching surface in each release, or
- create `product-mobile` / `product-desktop` products.

**Never publish an APK built from mobile 0.3.x inside a desktop 0.2.0 stable
release.** A tagged release may still carry the APK on GitHub; exclude it from
Raff until the versions align.

## Phase 2 — One shared publisher

Write one small publisher used by every workflow. Node 24, no extra
dependencies. Suggested path: `scripts/raff-publish.mjs`.

### CLI contract

```text
--version <semver>              required
--channel <stable|beta|alpha|nightly>   default stable
--artifact <spec>               repeatable; spec is
                                path:platform:kind:arch
                                or just path (infer kind/platform/arch)
--notes <text> | --notes-file <path>
--checksums-file <path>         appended under a SHA-256 heading
--replace                       delete an existing artifact with the same filename
--dry-run                       validate files and print the plan; no network
--product <slug>                default $RAFF_PRODUCT_SLUG or the brief
```

Environment:

```text
RAFF_BASE_URL       default https://raff.aamsdn.space
RAFF_PUBLISH_TOKEN  publish-scoped token; not required for --dry-run
RAFF_PRODUCT_SLUG   default from the brief
```

### Behavior

1. Read the product: `GET /api/v1/products/:slug`. It returns the product plus
   every release with its artifacts. Use that one call to find an existing
   version and its files.
2. If the version exists:
   - same channel: reuse it;
   - different channel: fail with a clear message (Raff versions are unique per
     product across channels).
3. Otherwise create it:
   `POST /api/v1/products/:slug/releases` with
   `{ version, channel, changelog, prerelease, releasedAt? }`.
   Handle `409` by re-reading and reusing a release created by a parallel run.
4. For each artifact:
   - compute SHA-256 locally;
   - if a file with the same filename already exists:
     - same sha256: skip;
     - different sha256: skip with a warning, or delete + re-upload with
       `--replace`;
   - reserve a direct upload:
     `POST /api/admin/uploads` with
     `{ releaseId, filename, size, sha256, kind, platform, arch }`.
     The response is `{ direct, uploadUrl, uploadToken, contentType }`.
   - if `direct` is true: `PUT` the raw file to `uploadUrl` with the returned
     `Content-Type`, then
     `POST /api/admin/uploads/complete` with `{ uploadToken }`.
   - if `direct` is false (local storage driver): fall back to
     `POST /api/admin/artifacts` multipart with `releaseId`, `file`, `kind`,
     `platform`, `arch`. This path is only for small files/local dev.
5. Print a summary: product, release id, each artifact id/sha/size, and the
   product page URL.

### Notes

- Use `fs.openAsBlob` (or a buffer) so the PUT has a `Content-Length`.
- On a dropped upload, re-read the release and check whether the artifact
  landed before retrying.
- The completion route verifies the object’s size and hashes up to 128 MB. For
  larger files, send the client SHA-256 with the presign request.
- Do not send multipart files through Vercel; a 70 MB APK will get
  `FUNCTION_PAYLOAD_TOO_LARGE` before Raff runs.
- Add a mock-server test that covers: dry-run, fresh publish, idempotent
  re-run, replace, cross-channel conflict, missing product, missing token,
  missing direct route, and local multipart fallback.

## Phase 3 — CI workflows

Use the project’s existing conventions. Keep the publisher shared; do not
duplicate the upload logic in every workflow.

### A. Automatic beta (mobile / frequent builds)

- Trigger: push to the default branch (path-filtered) or manual dispatch.
- Build once, sign, then:
  1. publish the existing GitHub release (keep it);
  2. publish the same file to Raff on `beta`.
- Guard the Raff step; make it best-effort.
- Never rebuild inside the Raff step.

### B. Tagged stable (desktop / multi-surface)

- Trigger: a tag pattern such as `v*`, `<project>-v*`, or `keep-v*`.
- Build each OS on its native runner.
- Publish the GitHub release first, then Raff `stable`.
- Include only artifacts that actually exist and match the tag version.
- If one surface is gated (Windows signing) or unavailable (macOS runner),
  the publish job must not silently publish a mislabeled set. Skip that
  artifact, and say so in the release notes.
- Approval: if the GitHub environment has required reviewers, the run pauses
  with **Review deployments**. Approve it; do not reject one job. If the run
  says “Waiting for a runner”, the runner label is unavailable — fix the label
  or skip that job.

### C. Manual no-build republish

A `workflow_dispatch` workflow that:

- takes a GitHub release tag (the exact tag, e.g. `keep-android-v0.3.5`),
- downloads its assets with `gh release download <tag> --repo <owner/repo>`,
- runs the same publisher.

Use it to backfill a release that predates the Raff step, or to retry a failed
upload without rebuilding. Validate the tag, trim whitespace, pass `--repo`,
and print available releases if the lookup fails.

### D. Package-only (no marketplace)

For a VSIX or a CLI tarball, add a workflow that builds/packages and uploads to
Raff only. No Marketplace PAT, no store publish. Save the package as a workflow
artifact too.

### Workflow guardrails

- Put `environment: <release-environment>` on **every** job that needs an
  environment secret — including the `publish` job. A job without the
  environment cannot read environment secrets.
- Scope the token to the Raff step:
  ```yaml
  env:
    RAFF_PUBLISH_TOKEN: ${{ secrets.RAFF_PUBLISH_TOKEN }}
  ```
- Prefer `continue-on-error: true` on the Raff step. The GitHub or Marketplace
  release must remain successful if Raff is down.
- Do not use `secrets.*` directly in a step `if:`; compute a boolean in a
  job-level env if you need a guard, or simply run the step and let the
  publisher print `RAFF_PUBLISH_TOKEN is not set`.
- For a tag workflow, the tag must exist before dispatch; a missing tag makes
  `actions/checkout` fail with `git fetch ... exit code 1`.
- For environment protection, allow the branches and tags the workflow uses
  (for example `main` and `*-v*`).

## Phase 4 — Retire the old paths (after verification)

Do these only after a real Raff artifact downloads and its sha256 matches.

### Binaries committed in the web app

- Build in CI, publish to Raff, and change the page to use the Raff artifact
  URL (or a same-origin proxy if required).
- Keep a fallback (GitHub asset or the committed file) until the Raff URL is
  verified.
- Delete the committed binary from the repo only after the page works with
  Raff and the fallback is no longer needed.
- Add a check that fails if a new large binary is committed to `public/`.

### Ad-hoc GCS/S3 uploads

- Inventory the bucket/prefix, filenames and metadata.
- Map each object to platform/kind/arch/version.
- Backfill with the same publisher (presign + complete) or a one-off import
  script; verify sha256 and size.
- Stop the ad-hoc uploads. One publisher, one metadata source.
- If Raff uses the same GCS bucket, keep Raff’s prefix (`GCS_PREFIX`) separate
  from old objects; do not overwrite them.

### Marketplace / app stores

- Keep the store as the install path if that is the product’s normal channel.
- Use Raff for the archived package, checksums and release notes, or for
  channels the store cannot serve.
- Do not remove a store listing as part of this migration.

## Phase 5 — Verification (must be real, not assumed)

1. **Product API**
   ```bash
   curl -s https://raff.aamsdn.space/api/v1/products/<slug>
   ```
   Check releases, artifacts, `platform`, `kind`, `arch`, `size`, `sha256`.
2. **Download**
   ```bash
   curl -L -o /tmp/artifact \
     https://raff.aamsdn.space/api/v1/artifacts/<id>/download
   shasum -a 256 /tmp/artifact
   ```
   The hash must match the artifact JSON. On GCS the endpoint 302s to a signed
   URL; there is **no `x-raff-sha256` header** on that path.
3. **Product page** — `/p/<slug>` shows the release, version, channel and
   artifacts; the product platforms are not “Other”.
4. **Feed** — `/p/<slug>/feed.xml` and `/p/<slug>/feed.json` render.
5. **Update check**
   ```bash
   curl -s "https://raff.aamsdn.space/api/v1/products/<slug>/check?platform=android&current=<versionName>&channel=beta"
   ```
   Pass the version name (`0.3.42`), never the Android version code (`30042`).
6. **Counter** — the artifact’s `downloads` increments after a real download.
7. **Fallback** — with the Raff token removed or Raff unreachable, the existing
   GitHub/Marketplace path still succeeds.
8. **Idempotency** — re-run the same publish; it should reuse the release and
   skip the same files.
9. **No secrets** — `git status` and the diff contain no token, PFX, keystore or
   private key.

## Phase 6 — Docs and handoff

Update the project docs with:

- The artifact matrix and product slug.
- Which workflow publishes which surface and channel.
- The exact manual republish command/workflow.
- The required GitHub environments, variables and secrets (names only).
- The known limitations (unsigned Windows, missing macOS runner, version
  divergence, store-only surfaces).
- A short “how to add a new deliverable” section.

Add a memory/decision note if the repo keeps one. Do not duplicate the plan in
three places; link to the canonical doc.

## Human setup (give this list to the human, do not invent values)

### Raff

1. Create the product in the Raff admin:
   slug, name, tagline, description, icon URL, homepage, repo URL, and the full
   platform list. Without platforms the shelf card shows “Other”.
2. Create a **publish-scoped** token named `<project>-ci`.
   Token creation requires the Raff admin browser session; a token cannot create
   another token.
3. Treat the token as an admin credential: Raff accepts a publish token on its
   admin write routes (including deletes). Rotate it if leaked.

### GitHub

Add `RAFF_PUBLISH_TOKEN` as an **Environment secret** to every environment used
by a job that runs the publisher. This includes the `publish` job, not only the
build jobs. Add the same token to each environment that needs it (for example
`<project>-release` and `vscode-release`).

Optional repository variable:

```text
RAFF_BASE_URL = https://raff.aamsdn.space
```

Build/signing secrets are separate and unchanged: Android keystore, Apple
certificates, Windows PFX, Marketplace PAT, etc.

Environment settings to check:

- Required reviewers, if you want a manual gate.
- Deployment branches and tags: allow the default branch and the release tag
  pattern (for example `v*` or `*-v*`).
- Do not put a token in an environment **variable**; variables are not masked
  and are read through `vars.*`, not `secrets.*`.

## Raff API cheat sheet

Base: `https://raff.aamsdn.space`

### Read (public)

```text
GET /api/v1/products
GET /api/v1/products/:slug                 # product + releases + artifacts
GET /api/v1/products/:slug/releases
GET /api/v1/releases/:id
GET /api/v1/artifacts/:id/download         # 302 to signed GCS or streams locally
GET /api/v1/products/:slug/check           # ?platform=&arch=&channel=&current=
GET /p/:slug/feed.xml
GET /p/:slug/feed.json
```

### Write (Bearer publish token, or an admin session)

```text
POST /api/v1/products/:slug/releases
  { version, channel, changelog, prerelease, releasedAt? }
  -> 201 { release }; 409 if the version exists (unique per product, all channels)

POST /api/admin/uploads
  { releaseId, filename, size, sha256?, kind, platform, arch,
    minOsVersion?, signature? }
  -> { direct, uploadUrl, uploadToken, contentType, completeUrl }
     direct=false means local storage; use multipart instead

PUT <uploadUrl>                              # raw bytes, Content-Type from response
POST /api/admin/uploads/complete
  { uploadToken }
  -> 201 { artifact }; verifies size; hashes up to 128 MB server-side

POST /api/admin/artifacts                    # multipart fallback
  releaseId, file, kind, platform, arch
  -> 201 { artifact }

DELETE /api/admin/artifacts/:id              # used by --replace

POST /api/admin/products                     # create product (admin token/session)
PATCH /api/admin/products/:id                # update product
```

### Auth and errors

- `Authorization: Bearer <publish token>` for CI.
- A missing token on `/api/admin/*` is answered by Raff’s middleware with
  `401 {"error":"Sign in first"}`; that 401 does **not** prove the route exists.
  Test with `Authorization: Bearer x`: a present route returns
  `401 {"error":"Invalid API token"}`; a missing route returns a **404 HTML**
  page.
- A 413 from a hosted deployment is usually the platform request-body limit
  (Vercel: 4.5 MB, 20 MiB beta), not `MAX_UPLOAD_MB`.
- A 302 download has no hash header; read `sha256` from the artifact JSON.

## Known pitfalls (from the Keep migration)

1. **Vercel body limit.** A 70 MB APK gets `FUNCTION_PAYLOAD_TOO_LARGE` before
   Raff’s code runs. `MAX_UPLOAD_MB` cannot raise the platform limit. Use the
   signed GCS upload.
2. **Environment secrets are scoped to jobs that declare the environment.** A
   `publish` job without `environment: <name>` cannot read the token, even if
   the build jobs can.
3. **A 401 can hide a missing route.** See the auth note above.
4. **Release uniqueness is per version across channels.** `0.3.42` beta blocks
   `0.3.42` stable. Use a new version or the intended channel.
5. **Tag version vs artifact version.** A tagged desktop release also building
   a mobile APK will mislabel it if the mobile version differs. Exclude it from
   the Raff release until versions align.
6. **`/check` compares version names, not version codes.** Pass `0.3.42`, not
   `30042`.
7. **Product platforms default to “Other”.** Set them in Raff admin.
8. **A failed upload leaves an empty release.** That is fine; the retry reuses
   it. Do not create duplicates.
9. **Checksums can mention excluded files.** Filter the checksum file to the
   artifacts actually published.
10. **`--replace` is for the same filename with a different hash.** A new build
    usually means a new version; do not silently overwrite.
11. **Tokens are powerful.** A publish token is accepted by admin write routes,
    including deletes. Scope it to environment secrets and rotate it.
12. **Do not delete the old download early.** Keep the committed binary/GitHub
    asset/store listing until a Raff artifact downloads and the hash matches.
13. **A tag workflow checks out the tag.** A missing tag makes `checkout` fail;
    `keep-v0.2.2` is not `keep-v0.2.0`.
14. **Runners can be unavailable.** `macos-14` may be unsupported on a repo;
    `macos-13` may wait for a runner. If you want to skip a surface, do not run
    the multi-surface workflow; use the surface’s own workflow.
15. **Windows signing needs a real certificate.** A PFX is a code-signing
    certificate plus private key. New publicly trusted certificates often use a
    hardware token or cloud HSM; a PFX workflow may not fit. If you do not have
    one, leave the Windows gate closed; do not publish an unsigned installer
    silently.
16. **A missing `.vsix` PAT should not block the Raff copy.** Add a
    package-only workflow that builds the VSIX and uploads it to Raff, with no
    Marketplace PAT.
17. **Best-effort is intentional.** A Raff failure must not turn a successful
    GitHub/Marketplace release red. Log the reason and keep the old path.

## Definition of done

- [ ] Discovery report and artifact matrix exist.
- [ ] Product exists in Raff with correct slug, platforms, icon, homepage, repo.
- [ ] A shared publisher script exists, with no dependencies beyond Node.
- [ ] Publisher tests pass without credentials (mock server).
- [ ] At least one real artifact per surface is in Raff with the right
      platform/kind/arch/version/channel/sha256.
- [ ] The product page and feeds show the release correctly.
- [ ] A download URL returns the file and its sha256 matches.
- [ ] A manual no-build republish works for an existing GitHub release.
- [ ] Existing GitHub/Marketplace/committed-file paths still work; Raff is
      best-effort.
- [ ] Required GitHub environments, variables and secrets are documented by
      name, and no secret is in the repo.
- [ ] Old paths (committed binary, ad-hoc bucket upload) are retired only after
      verification.
- [ ] Docs explain how to add the next deliverable.

## Appendix A — Example matrix (adapt)

| Deliverable              | Platform | Kind   | Arch      | Version           | Trigger    | Channel                         |
| ------------------------ | -------- | ------ | --------- | ----------------- | ---------- | ------------------------------- |
| Android APK (fast build) | android  | apk    | universal | `0.3.<run>`       | push main  | beta                            |
| Android APK (tagged)     | android  | apk    | universal | tag               | tag        | stable (only if versions align) |
| macOS dmg                | macos    | dmg    | universal | desktop version   | tag        | stable                          |
| Windows exe              | windows  | exe    | x64       | desktop version   | tag        | stable                          |
| Windows msi              | windows  | msi    | x64       | desktop version   | tag        | stable                          |
| VS Code VSIX             | vscode   | vsix   | universal | extension version | manual/tag | stable                          |
| CLI tarball              | cli      | tar.gz | universal | package version   | tag        | stable                          |
| Web bundle               | web      | zip    | universal | package version   | tag        | stable                          |

## Appendix B — Publisher outline (pseudo-code)

```js
const base = process.env.RAFF_BASE_URL ?? "https://raff.aamsdn.space";
const token = process.env.RAFF_PUBLISH_TOKEN;
const slug = process.env.RAFF_PRODUCT_SLUG;

// 1. product + releases + artifacts
const detail = await get(`/api/v1/products/${slug}`);

// 2. find or create the release
let release = detail.releases.find((r) => r.version === version);
if (!release) {
  const created = await post(`/api/v1/products/${slug}/releases`, {
    version,
    channel,
    changelog,
    prerelease,
  });
  release = created.release; // handle 409 by re-reading
}

// 3. for each artifact
for (const a of artifacts) {
  const sha = await sha256File(a.file);
  const existing = release.artifacts.find((x) => x.filename === a.filename);
  if (existing && existing.sha256 === sha) continue;
  if (existing && !replace) {
    warn("different hash; use --replace");
    continue;
  }
  if (existing && replace) await del(`/api/admin/artifacts/${existing.id}`);

  const presign = await post(`/api/admin/uploads`, {
    releaseId: release.id,
    filename: a.filename,
    size: a.size,
    sha256: sha,
    kind: a.kind,
    platform: a.platform,
    arch: a.arch,
  });

  if (presign.direct) {
    await fetch(presign.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": presign.contentType },
      body: await openAsBlob(a.file),
    });
    await post(`/api/admin/uploads/complete`, {
      uploadToken: presign.uploadToken,
    });
  } else {
    // local storage: multipart fallback
    await postMultipart(`/api/admin/artifacts`, {
      releaseId: release.id,
      file: a.file,
      kind: a.kind,
      platform: a.platform,
      arch: a.arch,
    });
  }
}
```

## Appendix C — Workflow skeleton (tagged stable)

```yaml
name: Release <project>

on:
  push:
    tags: ["<project>-v*"]
  workflow_dispatch:
    inputs:
      tag:
        required: true
        type: string

permissions:
  contents: write
  id-token: write
  attestations: write

jobs:
  build-macos:
    runs-on: macos-13
    environment: <project>-release
    steps:
      - uses: actions/checkout@v5
        with: { ref: "${{ inputs.tag || github.ref_name }}" }
      # build, sign, upload artifact

  build-windows:
    runs-on: windows-latest
    environment: <project>-release
    steps:
      # build, sign, upload artifact (gated by a variable)

  publish:
    needs: [build-macos, build-windows]
    runs-on: ubuntu-latest
    environment: <project>-release # required to read the Raff token
    env:
      RAFF_BASE_URL: ${{ vars.RAFF_BASE_URL || 'https://raff.aamsdn.space' }}
      RAFF_PRODUCT_SLUG: <slug>
    steps:
      - uses: actions/checkout@v5
        with: { ref: "${{ inputs.tag || github.ref_name }}" }
      - uses: actions/download-artifact@v5
        with: { pattern: "<project>-*", path: artifacts, merge-multiple: false }
      - name: Publish GitHub release
        env: { GH_TOKEN: "${{ github.token }}" }
        run: gh release create "${{ inputs.tag || github.ref_name }}" ...
      - name: Publish to Raff (best effort)
        continue-on-error: true
        env:
          RAFF_PUBLISH_TOKEN: ${{ secrets.RAFF_PUBLISH_TOKEN }}
        run: |
          node scripts/raff-publish.mjs \
            --version "${TAG#<project>-v}" \
            --channel stable \
            --artifact "artifacts/...:<platform>:<kind>:<arch>"
```

---

**Final instruction to the agent:** start with the discovery report and the
artifact matrix. Do not publish a real artifact until the human confirms the
Raff product and token. If a credential is missing, implement and test the code
path with `--dry-run`/mock tests, then ask for exactly that credential.
