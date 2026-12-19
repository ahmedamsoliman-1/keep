#!/usr/bin/env node
/**
 * Publish a Keep release (and its files) to Raff.
 *
 * Usage:
 *   node scripts/raff-publish.mjs \
 *     --version 0.3.42 \
 *     --channel beta \
 *     --notes "Automatic build from abc1234" \
 *     --artifact "artifacts/Keep-Android-universal.apk:android:apk:universal"
 *
 * Artifact specs are "path:platform:kind:arch". A bare "path" is accepted too;
 * kind, platform and arch are then inferred from the filename.
 *
 * Environment:
 *   RAFF_BASE_URL       default https://raff.aamsdn.space
 *   RAFF_PUBLISH_TOKEN  publish-scoped bearer token (required unless --dry-run)
 *   RAFF_PRODUCT_SLUG   default keep
 *
 * The script is safe to re-run: an existing release is reused, and an artifact
 * whose filename is already on the release is skipped (or replaced with
 * --replace). It uses only Node built-ins, so CI needs no extra install.
 */

import { createHash } from "node:crypto";
import { createReadStream, openAsBlob } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

const DEFAULT_BASE_URL = "https://raff.aamsdn.space";
const DEFAULT_PRODUCT_SLUG = "keep";
const DEFAULT_UPLOAD_TIMEOUT_MS = 10 * 60 * 1000;

const PLATFORMS = new Set([
  "android",
  "ios",
  "macos",
  "windows",
  "linux",
  "web",
  "vscode",
  "cli",
  "other",
]);

const KINDS = new Set([
  "apk",
  "aab",
  "ipa",
  "dmg",
  "pkg",
  "zip",
  "exe",
  "msi",
  "msix",
  "vsix",
  "tar.gz",
  "appimage",
  "deb",
  "rpm",
  "wasm",
  "other",
]);

const ARCHES = new Set(["universal", "arm64", "x64", "armv7", "wasm"]);
const CHANNELS = new Set(["stable", "beta", "alpha", "nightly"]);

const EXTENSION_KINDS = {
  apk: "apk",
  aab: "aab",
  ipa: "ipa",
  dmg: "dmg",
  pkg: "pkg",
  zip: "zip",
  exe: "exe",
  msi: "msi",
  msix: "msix",
  vsix: "vsix",
  appimage: "appimage",
  deb: "deb",
  rpm: "rpm",
  wasm: "wasm",
};

const KIND_PLATFORMS = {
  apk: "android",
  aab: "android",
  ipa: "ios",
  dmg: "macos",
  pkg: "macos",
  exe: "windows",
  msi: "windows",
  msix: "windows",
  vsix: "vscode",
  appimage: "linux",
  deb: "linux",
  rpm: "linux",
};

function usage() {
  console.log(`Publish a release to Raff.

Options:
  --version <semver>        Release version (required)
  --channel <name>          stable | beta | alpha | nightly (default stable)
  --artifact <spec>         path or path:platform:kind:arch (repeatable)
  --notes <text>            Changelog text
  --notes-file <path>       Read changelog from a file
  --checksums-file <path>   Append the file contents under "SHA-256"
  --released-at <iso>       Override the release timestamp
  --prerelease              Mark the release as a pre-release
  --replace                 Re-upload an artifact with the same filename
  --dry-run                 Validate inputs and print the plan, no network
  --product <slug>          Raff product (default $RAFF_PRODUCT_SLUG or keep)
  -h, --help                Show this help

Environment:
  RAFF_BASE_URL, RAFF_PUBLISH_TOKEN, RAFF_PRODUCT_SLUG`);
}

function fail(message) {
  console.error(`raff-publish: ${message}`);
  process.exit(1);
}

function log(message) {
  console.log(`raff-publish: ${message}`);
}

function warn(message) {
  console.warn(`raff-publish: ${message}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizeVersion(value) {
  return value.replace(/^v/i, "").trim();
}

function validateVersion(value) {
  const version = normalizeVersion(value ?? "");
  if (!version || version.length > 40) {
    fail("--version is required and must be at most 40 characters");
  }
  if (!/^[0-9A-Za-z][0-9A-Za-z.+-]*$/.test(version)) {
    fail(
      `--version "${value}" is not a valid Raff version (for example 1.4.0)`,
    );
  }
  return version;
}

function validateChannel(value) {
  if (!CHANNELS.has(value)) {
    fail(`--channel must be one of ${[...CHANNELS].join(", ")}`);
  }
  return value;
}

function validateSlug(value) {
  if (!/^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/.test(value)) {
    fail(`product slug "${value}" is not valid (a-z, 0-9 and dashes)`);
  }
  return value;
}

function inferKind(filename) {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) return "tar.gz";
  const extension = lower.split(".").pop() ?? "";
  return EXTENSION_KINDS[extension] ?? "other";
}

function inferArch(filename) {
  const lower = filename.toLowerCase();
  if (/arm64|aarch64|apple-silicon/.test(lower)) return "arm64";
  if (/x64|x86_64|amd64/.test(lower)) return "x64";
  if (/armv7/.test(lower)) return "armv7";
  return "universal";
}

function parseArtifactSpec(spec) {
  const parts = spec.split(":");
  if (parts.length !== 1 && parts.length !== 4) {
    fail(`--artifact "${spec}" must be "path" or "path:platform:kind:arch"`);
  }

  const file = path.resolve(parts[0]);
  const filename = path.basename(file);
  const kind = parts.length === 4 ? parts[2] : inferKind(filename);
  const platform =
    parts.length === 4 ? parts[1] : (KIND_PLATFORMS[kind] ?? "other");
  const arch = parts.length === 4 ? parts[3] : inferArch(filename);

  if (!PLATFORMS.has(platform)) {
    fail(`artifact "${spec}" has an unknown platform "${platform}"`);
  }
  if (!KINDS.has(kind)) {
    fail(`artifact "${spec}" has an unknown kind "${kind}"`);
  }
  if (!ARCHES.has(arch)) {
    fail(`artifact "${spec}" has an unknown arch "${arch}"`);
  }

  return { file, filename, platform, kind, arch };
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[index]}`;
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

function errorMessage(result) {
  const data = result?.data;
  if (data && typeof data === "object") {
    if (typeof data.error === "string") return data.error;
    if (typeof data.message === "string") return data.message;
    if (typeof data.raw === "string" && data.raw.trim()) {
      return data.raw.replace(/\s+/g, " ").trim().slice(0, 200);
    }
  }
  return `HTTP ${result?.status ?? "?"}`;
}

async function httpJson(
  method,
  pathname,
  { token, body, timeout = 30_000 } = {},
) {
  const url = `${baseUrl}${pathname}`;
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      });
      const text = await response.text();
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = { raw: text.slice(0, 1000) };
        }
      }
      if (response.status >= 500 && attempt < 3) {
        await sleep(500 * attempt);
        continue;
      }
      return { ok: response.ok, status: response.status, data };
    } catch (error) {
      lastError = error;
      if (attempt < 3) {
        await sleep(500 * attempt);
        continue;
      }
    }
  }

  throw new Error(
    `${method} ${pathname} failed: ${lastError?.message ?? "network error"}`,
  );
}

async function uploadMultipart(releaseId, artifact, token) {
  const blob = await openAsBlob(artifact.file);
  const form = new FormData();
  form.append("releaseId", releaseId);
  form.append("file", blob, artifact.filename);
  form.append("kind", artifact.kind);
  form.append("platform", artifact.platform);
  form.append("arch", artifact.arch);

  let response;
  try {
    response = await fetch(`${baseUrl}/api/admin/artifacts`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
      signal: AbortSignal.timeout(DEFAULT_UPLOAD_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(
      `upload of ${artifact.filename} failed: ${error?.message ?? "network error"}`,
    );
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text.slice(0, 1000) };
    }
  }

  if (!response.ok) {
    if (response.status === 401) {
      fail("Raff rejected the token (401). Check RAFF_PUBLISH_TOKEN.");
    }
    if (response.status === 403) {
      fail("Raff token lacks the publish scope (403).");
    }
    if (response.status === 413) {
      fail(
        "The host rejected the file as too large (413). Serverless hosts such as Vercel cap request bodies at 4.5 MB; the multipart path is only for small files. Direct-to-GCS upload is required for large artifacts.",
      );
    }
    throw new Error(
      `upload of ${artifact.filename} failed (HTTP ${response.status}): ${errorMessage({ data })}`,
    );
  }

  if (!data?.artifact) {
    throw new Error(
      `upload of ${artifact.filename} returned no artifact metadata`,
    );
  }
  return data.artifact;
}

/**
 * Reserve a signed GCS upload, PUT the file straight to storage, then register
 * the artifact. This bypasses serverless request-body limits entirely.
 * Returns null when the server uses the local storage driver.
 */
async function uploadDirect(releaseId, artifact, token) {
  const presign = await httpJson("POST", "/api/admin/uploads", {
    token,
    body: {
      releaseId,
      filename: artifact.filename,
      size: artifact.size,
      sha256: artifact.sha256,
      kind: artifact.kind,
      platform: artifact.platform,
      arch: artifact.arch,
    },
  });

  if (!presign.ok) {
    if (presign.status === 404) {
      fail(
        "Raff returned 404 for /api/admin/uploads. The deployed build does not include the direct-upload route; redeploy Raff from the commit that adds src/app/api/admin/uploads, then retry.",
      );
    }
    if (presign.status === 401) {
      fail("Raff rejected the token (401). Check RAFF_PUBLISH_TOKEN.");
    }
    if (presign.status === 403) {
      fail("Raff token lacks the publish scope (403).");
    }
    throw new Error(
      `could not reserve an upload for ${artifact.filename} (HTTP ${presign.status}): ${errorMessage(presign)}`,
    );
  }

  const { direct, uploadUrl, uploadToken, contentType } = presign.data ?? {};
  if (!direct || !uploadUrl || !uploadToken) {
    warn(
      `direct upload is unavailable for ${artifact.filename}; falling back to multipart (small files only)`,
    );
    return null;
  }

  const blob = await openAsBlob(artifact.file);
  let put;
  try {
    put = await fetch(uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": contentType || "application/octet-stream" },
      body: blob,
      signal: AbortSignal.timeout(DEFAULT_UPLOAD_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(
      `direct upload of ${artifact.filename} failed: ${error?.message ?? "network error"}`,
    );
  }

  if (!put.ok) {
    const detail = await put.text().catch(() => "");
    throw new Error(
      `storage rejected ${artifact.filename} (HTTP ${put.status}): ${detail.slice(0, 300) || "no response body"}`,
    );
  }

  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const complete = await httpJson("POST", "/api/admin/uploads/complete", {
      token,
      body: { uploadToken },
    });
    if (complete.ok) {
      if (!complete.data?.artifact) {
        throw new Error(
          `finalizing ${artifact.filename} returned no artifact metadata`,
        );
      }
      return complete.data.artifact;
    }

    if (complete.status === 401) {
      fail("Raff rejected the token (401). Check RAFF_PUBLISH_TOKEN.");
    }
    if (complete.status === 403) {
      fail("Raff token lacks the publish scope (403).");
    }

    lastError = new Error(
      `could not finalize ${artifact.filename} (HTTP ${complete.status}): ${errorMessage(complete)}`,
    );
    if (complete.status < 500 || attempt === 3) throw lastError;
    await sleep(1000 * attempt);
  }
  throw lastError;
}

async function loadReleaseArtifacts(releaseId, token) {
  const result = await httpJson("GET", `/api/v1/releases/${releaseId}`);
  if (!result.ok) return [];
  return Array.isArray(result.data?.release?.artifacts)
    ? result.data.release.artifacts
    : [];
}

async function uploadWithRetry(releaseId, artifact, token) {
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const direct = await uploadDirect(releaseId, artifact, token);
      if (direct) return direct;
      return await uploadMultipart(releaseId, artifact, token);
    } catch (error) {
      lastError = error;
      await sleep(2000);
      // The server may have stored the blob before the connection dropped.
      const remote = await loadReleaseArtifacts(releaseId, token);
      const landed = remote.find((item) => item.filename === artifact.filename);
      if (landed) {
        log(`${artifact.filename} landed despite the dropped connection`);
        return landed;
      }
    }
  }
  throw lastError;
}

function parseCli() {
  const { values } = parseArgs({
    options: {
      version: { type: "string" },
      channel: { type: "string", default: "stable" },
      product: {
        type: "string",
        default: process.env.RAFF_PRODUCT_SLUG || DEFAULT_PRODUCT_SLUG,
      },
      notes: { type: "string" },
      "notes-file": { type: "string" },
      "checksums-file": { type: "string" },
      "released-at": { type: "string" },
      prerelease: { type: "boolean" },
      artifact: { type: "string", multiple: true },
      replace: { type: "boolean" },
      "dry-run": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: false,
  });

  if (values.help) {
    usage();
    process.exit(0);
  }
  if (!values.version) fail("--version is required (see --help)");
  if (!values.artifact?.length) {
    fail("at least one --artifact is required (see --help)");
  }
  if (values.notes && values["notes-file"]) {
    fail("use either --notes or --notes-file, not both");
  }

  return values;
}

let baseUrl;
let token;

async function main() {
  const values = parseCli();

  const version = validateVersion(values.version);
  const channel = validateChannel(values.channel);
  const productSlug = validateSlug(values.product);
  baseUrl = (process.env.RAFF_BASE_URL || DEFAULT_BASE_URL)
    .trim()
    .replace(/\/+$/, "");
  if (!/^https?:\/\//.test(baseUrl)) {
    fail(
      `RAFF_BASE_URL must start with http:// or https:// (got "${baseUrl}")`,
    );
  }
  token = (process.env.RAFF_PUBLISH_TOKEN || "").trim();

  const artifacts = [];
  for (const spec of values.artifact) {
    const artifact = parseArtifactSpec(spec);
    const info = await stat(artifact.file).catch(() => null);
    if (!info?.isFile()) fail(`artifact not found: ${artifact.file}`);
    if (info.size === 0) fail(`artifact is empty: ${artifact.file}`);
    artifact.size = info.size;
    artifact.sha256 = await sha256File(artifact.file);
    artifacts.push(artifact);
  }

  let changelog = values.notes ?? "";
  if (values["notes-file"]) {
    changelog = await readFile(path.resolve(values["notes-file"]), "utf8");
  }
  if (values["checksums-file"]) {
    const checksums = await readFile(
      path.resolve(values["checksums-file"]),
      "utf8",
    );
    changelog = `${changelog.trimEnd()}\n\n### SHA-256\n\n\`\`\`\n${checksums.trimEnd()}\n\`\`\`\n`;
  }
  if (changelog.length > 60_000) {
    fail("changelog is longer than Raff's 60,000 character limit");
  }

  let releasedAt;
  if (values["released-at"]) {
    const parsed = new Date(values["released-at"]);
    if (Number.isNaN(parsed.getTime())) {
      fail(`--released-at "${values["released-at"]}" is not a valid date`);
    }
    releasedAt = parsed.toISOString();
  }

  const prerelease =
    Boolean(values.prerelease) ||
    channel !== "stable" ||
    /-(alpha|beta|rc|nightly)(\.|$)/i.test(version);

  if (values["dry-run"]) {
    log("dry run; no requests will be sent");
    console.log(
      JSON.stringify(
        {
          baseUrl,
          product: productSlug,
          version,
          channel,
          prerelease,
          releasedAt: releasedAt ?? null,
          changelogLength: changelog.length,
          artifacts: artifacts.map(
            ({ file, filename, platform, kind, arch, size }) => ({
              file,
              filename,
              platform,
              kind,
              arch,
              size,
            }),
          ),
        },
        null,
        2,
      ),
    );
    return;
  }

  if (!token) {
    fail(
      "RAFF_PUBLISH_TOKEN is not set. Create a publish-scoped token in Raff and add it to the environment.",
    );
  }

  log(`publishing ${productSlug} ${version} (${channel}) to ${baseUrl}`);

  const productResult = await httpJson(
    "GET",
    `/api/v1/products/${encodeURIComponent(productSlug)}`,
  );
  if (productResult.status === 404) {
    fail(
      `product "${productSlug}" was not found in Raff. Create it in the Raff admin first.`,
    );
  }
  if (!productResult.ok) {
    fail(
      `could not read product "${productSlug}": ${errorMessage(productResult)}`,
    );
  }

  const product = productResult.data?.product;
  const releases = Array.isArray(productResult.data?.releases)
    ? productResult.data.releases
    : [];
  let release = releases.find(
    (item) => normalizeVersion(item.version) === version,
  );
  let existingArtifacts = Array.isArray(release?.artifacts)
    ? [...release.artifacts]
    : [];

  if (release) {
    if (release.channel !== channel) {
      fail(
        `version ${version} already exists on channel "${release.channel}"; refusing to reuse it for "${channel}". Pick a different version.`,
      );
    }
    log(`release ${version} already exists (${release.id}); reusing it`);
  } else {
    const body = { version, channel, changelog, prerelease };
    if (releasedAt) body.releasedAt = releasedAt;

    const created = await httpJson(
      "POST",
      `/api/v1/products/${encodeURIComponent(productSlug)}/releases`,
      { token, body },
    );

    if (created.status === 409) {
      const refreshed = await httpJson(
        "GET",
        `/api/v1/products/${encodeURIComponent(productSlug)}`,
      );
      const raced = Array.isArray(refreshed.data?.releases)
        ? refreshed.data.releases.find(
            (item) => normalizeVersion(item.version) === version,
          )
        : null;
      if (!raced) {
        fail(
          `Raff reported a version conflict for ${version}, but the release could not be found`,
        );
      }
      if (raced.channel !== channel) {
        fail(
          `version ${version} was created on channel "${raced.channel}" by another run; cannot publish it to "${channel}"`,
        );
      }
      release = raced;
      existingArtifacts = Array.isArray(raced.artifacts)
        ? [...raced.artifacts]
        : [];
      log(`release ${version} was created by another run (${release.id})`);
    } else if (created.ok) {
      release = created.data.release;
      existingArtifacts = [];
      log(`created release ${version} (${release.id})`);
    } else {
      fail(`could not create release ${version}: ${errorMessage(created)}`);
    }
  }

  if (!release?.id) fail("Raff did not return a release id");

  for (const artifact of artifacts) {
    const existing = existingArtifacts.find(
      (item) => item.filename === artifact.filename,
    );

    if (existing && !values.replace) {
      if (existing.sha256 === artifact.sha256) {
        log(`skip ${artifact.filename}: already present (same sha256)`);
      } else {
        warn(
          `skip ${artifact.filename}: already present with a different sha256; use --replace to upload this build`,
        );
      }
      continue;
    }

    if (existing && values.replace) {
      const deleted = await httpJson(
        "DELETE",
        `/api/admin/artifacts/${encodeURIComponent(existing.id)}`,
        { token },
      );
      if (!deleted.ok) {
        fail(
          `could not replace ${artifact.filename}: ${errorMessage(deleted)}`,
        );
      }
      existingArtifacts = existingArtifacts.filter(
        (item) => item.id !== existing.id,
      );
      log(`removed the previous ${artifact.filename} (${existing.id})`);
    }

    const uploaded = await uploadWithRetry(release.id, artifact, token);
    existingArtifacts.push(uploaded);
    log(
      `uploaded ${artifact.filename}: ${artifact.platform}/${artifact.kind}/${artifact.arch}, ${formatBytes(artifact.size)} (${uploaded.id})`,
    );
  }

  log(`done: ${baseUrl}/p/${product?.slug ?? productSlug}`);
}

main().catch((error) => {
  console.error(`raff-publish: ${error?.message ?? error}`);
  process.exit(1);
});
