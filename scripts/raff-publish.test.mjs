/**
 * Mock-based tests for scripts/raff-publish.mjs.
 *
 * Run with:
 *   node --test scripts/raff-publish.test.mjs
 *
 * The mock implements just enough of Raff's v1 API to exercise release
 * creation, artifact upload, idempotency and replacement. No network and no
 * credentials are required.
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "raff-publish.mjs",
);
const TOKEN = "test-token";

const dir = mkdtempSync(path.join(tmpdir(), "raff-publish-"));
const apkPath = path.join(dir, "Keep-Android-universal.apk");
const dmgPath = path.join(dir, "Keep-Clipboard-macOS-arm64.dmg");
const checksumsPath = path.join(dir, "SHA256SUMS.txt");

const sha = (value) => createHash("sha256").update(value).digest("hex");
const knownSha = new Map();

const state = {
  requests: [],
  releases: [],
  creates: 0,
  uploads: 0,
  deletes: 0,
  pending: new Map(),
  directDisabled: false,
  uploadRouteMissing: false,
};

let base;

function resetFixtures() {
  writeFileSync(apkPath, "fake-apk-v1");
  writeFileSync(dmgPath, "fake-dmg-v1");
  writeFileSync(checksumsPath, "abc123  Keep-Android-universal.apk\n");
  knownSha.set("Keep-Android-universal.apk", sha(readFileSync(apkPath)));
  knownSha.set("Keep-Clipboard-macOS-arm64.dmg", sha(readFileSync(dmgPath)));
}

function resetState() {
  state.requests.length = 0;
  state.releases.length = 0;
  state.creates = 0;
  state.uploads = 0;
  state.deletes = 0;
  state.pending.clear();
  state.directDisabled = false;
  state.uploadRouteMissing = false;
}

function productPayload() {
  return {
    product: { id: "p1", slug: "keep", name: "Keep" },
    releases: state.releases,
    latest: {},
    downloads: 0,
  };
}

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function multipartField(raw, key) {
  const text = raw.toString("latin1");
  const match = new RegExp(`name="${key}"\\r\\n\\r\\n([^\\r\\n]*)`).exec(text);
  return match?.[1] ?? null;
}

function metaFor(filename) {
  if (filename.endsWith(".apk")) {
    return { kind: "apk", platform: "android", arch: "universal" };
  }
  if (filename.endsWith(".dmg")) {
    return { kind: "dmg", platform: "macos", arch: "arm64" };
  }
  return { kind: "other", platform: "other", arch: "universal" };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  state.requests.push(`${req.method} ${url.pathname}${url.search}`);

  if (req.method === "GET" && url.pathname === "/api/v1/products/keep") {
    return send(res, 200, productPayload());
  }
  if (req.method === "GET" && url.pathname.startsWith("/api/v1/products/")) {
    return send(res, 404, { error: "Product not found" });
  }

  const mockUpload = /^\/mock-upload\/([^/]+)$/.exec(url.pathname);
  if (req.method === "PUT" && mockUpload) {
    const pending = state.pending.get(mockUpload[1]);
    if (!pending) return send(res, 404, { error: "Unknown upload" });
    const raw = await readBody(req);
    pending.size = raw.length;
    pending.uploaded = true;
    return send(res, 200, { ok: true });
  }

  if (state.uploadRouteMissing && url.pathname === "/api/admin/uploads") {
    res.writeHead(404, { "content-type": "text/html" });
    return res.end("<html><title>404</title>Not found</html>");
  }

  if (req.headers.authorization !== `Bearer ${TOKEN}`) {
    return send(res, 401, { error: "Missing token" });
  }

  if (
    req.method === "POST" &&
    url.pathname === "/api/v1/products/keep/releases"
  ) {
    const body = JSON.parse((await readBody(req)).toString("utf8"));
    if (state.releases.some((release) => release.version === body.version)) {
      return send(res, 409, { error: "Version already exists" });
    }
    const release = {
      id: `r${state.releases.length + 1}`,
      version: body.version,
      channel: body.channel,
      changelog: body.changelog ?? "",
      releasedAt: body.releasedAt ?? new Date().toISOString(),
      prerelease: Boolean(body.prerelease),
      artifacts: [],
    };
    state.releases.push(release);
    state.creates += 1;
    return send(res, 201, { release });
  }

  if (req.method === "POST" && url.pathname === "/api/admin/uploads") {
    const body = JSON.parse((await readBody(req)).toString("utf8"));
    const release = state.releases.find((item) => item.id === body.releaseId);
    if (!release) return send(res, 404, { error: "Release not found" });

    if (state.directDisabled) {
      return send(res, 200, {
        direct: false,
        uploadUrl: null,
        uploadToken: null,
        contentType: "application/octet-stream",
        completeUrl: `${base}/api/admin/uploads/complete`,
      });
    }

    const token = `u${state.pending.size + 1}`;
    state.pending.set(token, {
      release,
      filename: body.filename,
      size: body.size,
      sha256: body.sha256,
      kind: body.kind,
      platform: body.platform,
      arch: body.arch,
      contentType: "application/octet-stream",
      uploaded: false,
    });

    return send(res, 200, {
      direct: true,
      uploadUrl: `${base}/mock-upload/${token}`,
      uploadToken: token,
      contentType: "application/octet-stream",
      expiresIn: 1800,
      completeUrl: `${base}/api/admin/uploads/complete`,
    });
  }

  if (req.method === "POST" && url.pathname === "/api/admin/uploads/complete") {
    const body = JSON.parse((await readBody(req)).toString("utf8"));
    const pending = state.pending.get(body.uploadToken);
    if (!pending) return send(res, 404, { error: "Unknown upload token" });
    if (!pending.uploaded) {
      return send(res, 400, { error: "Uploaded file not found" });
    }

    const artifact = {
      id: `a${state.uploads + 1}`,
      releaseId: pending.release.id,
      productId: "p1",
      kind: pending.kind,
      platform: pending.platform,
      arch: pending.arch,
      filename: pending.filename,
      contentType: pending.contentType,
      size: pending.size,
      sha256: pending.sha256,
      downloads: 0,
      createdAt: new Date().toISOString(),
    };
    pending.release.artifacts.push(artifact);
    state.pending.delete(body.uploadToken);
    state.uploads += 1;
    return send(res, 201, { artifact });
  }

  if (req.method === "POST" && url.pathname === "/api/admin/artifacts") {
    const raw = await readBody(req);
    const releaseId = multipartField(raw, "releaseId");
    const release = state.releases.find((item) => item.id === releaseId);
    if (!release) return send(res, 404, { error: "Release not found" });

    const filename = /filename="([^"]+)"/.exec(raw.toString("latin1"))?.[1];
    if (!filename) return send(res, 400, { error: "file is required" });

    const meta = metaFor(filename);
    const artifact = {
      id: `a${state.uploads + 1}`,
      releaseId: release.id,
      productId: "p1",
      kind: multipartField(raw, "kind") ?? meta.kind,
      platform: multipartField(raw, "platform") ?? meta.platform,
      arch: multipartField(raw, "arch") ?? meta.arch,
      filename,
      contentType: "application/octet-stream",
      size: raw.length,
      sha256: knownSha.get(filename) ?? `mock-${filename}`,
      downloads: 0,
      createdAt: new Date().toISOString(),
    };
    release.artifacts.push(artifact);
    state.uploads += 1;
    return send(res, 201, { artifact });
  }

  const deleteMatch = /^\/api\/admin\/artifacts\/([^/]+)$/.exec(url.pathname);
  if (req.method === "DELETE" && deleteMatch) {
    for (const release of state.releases) {
      const index = release.artifacts.findIndex(
        (item) => item.id === deleteMatch[1],
      );
      if (index >= 0) {
        release.artifacts.splice(index, 1);
        state.deletes += 1;
        return send(res, 200, { deleted: true });
      }
    }
    return send(res, 404, { error: "Artifact not found" });
  }

  const releaseMatch = /^\/api\/v1\/releases\/([^/]+)$/.exec(url.pathname);
  if (req.method === "GET" && releaseMatch) {
    const release = state.releases.find((item) => item.id === releaseMatch[1]);
    if (!release) return send(res, 404, { error: "Release not found" });
    return send(res, 200, { release });
  }

  return send(res, 404, { error: `Unhandled ${req.method} ${url.pathname}` });
});

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  rmSync(dir, { recursive: true, force: true });
  return new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  resetState();
  resetFixtures();
});

function run(args, { token = TOKEN } = {}) {
  const env = { ...process.env, RAFF_BASE_URL: base };
  if (token) env.RAFF_PUBLISH_TOKEN = token;
  else delete env.RAFF_PUBLISH_TOKEN;

  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], {
      cwd: dir,
      env,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

function publishArgs(version = "0.3.42", channel = "beta") {
  return [
    "--version",
    version,
    "--channel",
    channel,
    "--notes",
    "Automatic build",
    "--checksums-file",
    "SHA256SUMS.txt",
    "--artifact",
    "Keep-Android-universal.apk:android:apk:universal",
    "--artifact",
    "Keep-Clipboard-macOS-arm64.dmg",
  ];
}

test("dry run sends no requests", async () => {
  const result = await run([
    "--version",
    "0.3.42",
    "--channel",
    "beta",
    "--artifact",
    "Keep-Android-universal.apk:android:apk:universal",
    "--dry-run",
  ]);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(state.requests.length, 0);
});

test("fresh publish creates the release and uploads both artifacts", async () => {
  const result = await run(publishArgs());

  assert.equal(result.status, 0, result.stderr);
  assert.equal(state.creates, 1);
  assert.equal(state.uploads, 2);

  const release = state.releases[0];
  assert.equal(release.version, "0.3.42");
  assert.equal(release.channel, "beta");
  assert.equal(release.prerelease, true);
  assert.match(release.changelog, /### SHA-256/);
  assert.equal(release.artifacts.length, 2);

  const apk = release.artifacts.find((item) => item.filename.endsWith(".apk"));
  const dmg = release.artifacts.find((item) => item.filename.endsWith(".dmg"));
  assert.deepEqual(
    [apk.platform, apk.kind, apk.arch],
    ["android", "apk", "universal"],
  );
  assert.deepEqual(
    [dmg.platform, dmg.kind, dmg.arch],
    ["macos", "dmg", "arm64"],
  );
});

test("re-running the same publish is idempotent", async () => {
  const first = await run(publishArgs());
  assert.equal(first.status, 0, first.stderr);

  const uploadsBefore = state.uploads;
  const second = await run(publishArgs());

  assert.equal(second.status, 0, second.stderr);
  assert.equal(state.creates, 1);
  assert.equal(state.uploads, uploadsBefore);
  assert.match(second.stdout, /already exists/);
  assert.match(second.stdout, /already present/);
});

test("--replace swaps an artifact without duplicating it", async () => {
  const first = await run(publishArgs());
  assert.equal(first.status, 0, first.stderr);

  const replacement = Buffer.from("fake-apk-v2");
  writeFileSync(apkPath, replacement);
  knownSha.set("Keep-Android-universal.apk", sha(replacement));

  const uploadsBefore = state.uploads;
  const result = await run([
    "--version",
    "0.3.42",
    "--channel",
    "beta",
    "--artifact",
    "Keep-Android-universal.apk:android:apk:universal",
    "--replace",
  ]);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(state.deletes, 1);
  assert.equal(state.uploads, uploadsBefore + 1);

  const release = state.releases[0];
  assert.equal(release.artifacts.length, 2);
  const apk = release.artifacts.find((item) => item.filename.endsWith(".apk"));
  assert.equal(apk.sha256, sha(replacement));
});

test("cross-channel version reuse is refused", async () => {
  const first = await run(publishArgs());
  assert.equal(first.status, 0, first.stderr);

  const result = await run([
    "--version",
    "0.3.42",
    "--channel",
    "stable",
    "--artifact",
    "Keep-Android-universal.apk:android:apk:universal",
  ]);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /already exists on channel "beta"/);
});

test("missing product fails with the Phase 0 hint", async () => {
  const result = await run([
    "--version",
    "1.0.0",
    "--channel",
    "stable",
    "--product",
    "missing",
    "--artifact",
    "Keep-Android-universal.apk:android:apk:universal",
  ]);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Create it in the Raff admin first/);
});

test("missing token fails before any request", async () => {
  const result = await run(
    [
      "--version",
      "1.0.0",
      "--channel",
      "stable",
      "--artifact",
      "Keep-Android-universal.apk:android:apk:universal",
    ],
    { token: "" },
  );

  assert.equal(result.status, 1);
  assert.match(result.stderr, /RAFF_PUBLISH_TOKEN is not set/);
  assert.equal(state.requests.length, 0);
});

test("falls back to multipart when direct upload is unavailable", async () => {
  state.directDisabled = true;
  const result = await run([
    "--version",
    "0.3.43",
    "--channel",
    "stable",
    "--artifact",
    "Keep-Android-universal.apk:android:apk:universal",
  ]);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(state.uploads, 1);
  assert.equal(state.releases[0].artifacts.length, 1);
  assert.match(result.stderr, /falling back to multipart/);
});

test("explains a missing direct-upload route", async () => {
  state.uploadRouteMissing = true;
  const result = await run([
    "--version",
    "0.3.44",
    "--channel",
    "beta",
    "--artifact",
    "Keep-Android-universal.apk:android:apk:universal",
  ]);

  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /deployed build does not include the direct-upload route/,
  );
});
