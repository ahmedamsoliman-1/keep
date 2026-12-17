import { describe, expect, it } from "vitest";

import {
  decodeFileContent,
  encodeFileContent,
  entryToBlob,
  fileExtension,
  fileSecretSizeBytes,
  formatBytes,
  MAX_FILE_SECRET_BYTES,
  mimeTypeForFileName,
  suggestEntryName,
  type FileSecretEntry,
} from "./file-secret-entry";

const entry = (overrides: Partial<FileSecretEntry>): FileSecretEntry => ({
  name: "entry",
  fileName: "secret.json",
  encoding: "utf8",
  content: "",
  notes: "",
  tags: [],
  ...overrides,
});

describe("encodeFileContent", () => {
  it("keeps UTF-8 text as-is", () => {
    const text = '{"type":"service_account","note":"日本語 — ok"}\n';
    const encoded = encodeFileContent(new TextEncoder().encode(text));
    expect(encoded).toEqual({ encoding: "utf8", content: text });
  });

  it("preserves a UTF-8 BOM so downloads are byte-identical", () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0x61]);
    const encoded = encodeFileContent(bytes);
    expect(encoded.encoding).toBe("utf8");
    expect(Array.from(decodeFileContent(entry(encoded)))).toEqual([
      0xef, 0xbb, 0xbf, 0x61,
    ]);
  });

  it("falls back to base64 for binary files", () => {
    const bytes = new Uint8Array([0x30, 0x82, 0xff, 0x00, 0xfe, 0x01]);
    const encoded = encodeFileContent(bytes);
    expect(encoded.encoding).toBe("base64");
    expect(Array.from(decodeFileContent(entry(encoded)))).toEqual(
      Array.from(bytes),
    );
  });
});

describe("fileSecretSizeBytes", () => {
  it("measures UTF-8 bytes, not characters", () => {
    expect(fileSecretSizeBytes(entry({ content: "abc" }))).toBe(3);
    expect(fileSecretSizeBytes(entry({ content: "日本語" }))).toBe(9);
    expect(fileSecretSizeBytes(entry({ content: "" }))).toBe(0);
  });

  it("accounts for base64 padding", () => {
    // 4 raw bytes -> base64 "AAECAw==" (8 chars, 2 padding chars).
    expect(
      fileSecretSizeBytes(entry({ encoding: "base64", content: "AAECAw==" })),
    ).toBe(4);
  });
});

describe("formatBytes", () => {
  it("renders compact human sizes", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(MAX_FILE_SECRET_BYTES)).toBe("977 KB");
  });
});

describe("file metadata helpers", () => {
  it("extracts lowercase extensions", () => {
    expect(fileExtension("billing-sa.JSON")).toBe("json");
    expect(fileExtension("/etc/ssl/private/server.pem".split("/").pop()!)).toBe(
      "pem",
    );
    expect(fileExtension("no-extension")).toBe("");
  });

  it("maps common secret file types to MIME types", () => {
    expect(mimeTypeForFileName("sa.json")).toBe("application/json");
    expect(mimeTypeForFileName("key.p12")).toBe("application/x-pkcs12");
    expect(mimeTypeForFileName("tls.pem")).toBe("text/plain");
    expect(mimeTypeForFileName("blob.bin")).toBe("application/octet-stream");
  });

  it("suggests a readable name from the file name", () => {
    expect(suggestEntryName("billing-sa.json")).toBe("billing sa");
    expect(suggestEntryName("my_cert.pem")).toBe("my cert");
    expect(suggestEntryName(".env")).toBe(".env");
    expect(suggestEntryName("")).toBe("");
  });
});

describe("entryToBlob", () => {
  it("reconstructs the original bytes for download", async () => {
    const bytes = new Uint8Array([0x00, 0xff, 0x10, 0x20]);
    const encoded = encodeFileContent(bytes);
    const blob = entryToBlob(entry({ ...encoded, fileName: "blob.bin" }));
    expect(blob.type).toBe("application/octet-stream");
    expect(Array.from(new Uint8Array(await blob.arrayBuffer()))).toEqual(
      Array.from(bytes),
    );
  });
});
