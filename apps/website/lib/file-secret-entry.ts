"use client";

import type { FileSecretItemDto } from "@keephq/api-contract";
import { decryptFileSecretItem, encryptFileSecretItem } from "@keephq/crypto";
import { getBrowserCryptoProvider } from "@keephq/crypto/browser";

/**
 * The decrypted shape of a file-secret entry. The entire object is encrypted
 * client-side into one opaque blob: the server never sees the display name,
 * the original file name, the file content, the notes or the tags.
 *
 * Arbitrary file formats are supported. UTF-8 text (JSON, PEM, .env, YAML…)
 * is stored as-is with `encoding: "utf8"`; binary files (keystores, .p12,
 * archives) are stored base64-encoded with `encoding: "base64"`. Either way the
 * original bytes are reconstructed exactly on download.
 */
export interface FileSecretEntry {
  /** Display name, e.g. "GCP billing service account". */
  name: string;
  /** Original file name, e.g. "billing-sa.json". */
  fileName: string;
  /** How `content` is encoded: UTF-8 text, or base64 of the raw bytes. */
  encoding: FileSecretEncoding;
  /** File content: UTF-8 text, or base64 when the file is binary. */
  content: string;
  notes: string;
  tags: string[];
}

export type FileSecretEncoding = "utf8" | "base64";

/** Largest raw file we accept, in bytes (~1 MB, comfortably inside API caps). */
export const MAX_FILE_SECRET_BYTES = 1_000_000;

export class FileSecretTooLargeError extends Error {
  public constructor() {
    super(
      `The file is larger than ${formatBytes(MAX_FILE_SECRET_BYTES)}. Store it elsewhere and keep only what you need.`,
    );
    this.name = "FileSecretTooLargeError";
  }
}

export function emptyFileSecretEntry(): FileSecretEntry {
  return {
    name: "",
    fileName: "",
    encoding: "utf8",
    content: "",
    notes: "",
    tags: [],
  };
}

function asString(input: unknown) {
  return typeof input === "string" ? input : "";
}

function normalizeEncoding(value: unknown): FileSecretEncoding {
  return value === "base64" ? "base64" : "utf8";
}

function normalizeEntry(value: unknown): FileSecretEntry {
  const source = (value ?? {}) as Record<string, unknown>;
  return {
    name: asString(source.name),
    fileName: asString(source.fileName),
    encoding: normalizeEncoding(source.encoding),
    content: asString(source.content),
    notes: asString(source.notes),
    tags: Array.isArray(source.tags)
      ? source.tags.filter((tag): tag is string => typeof tag === "string")
      : [],
  };
}

export async function encryptFileSecretEntry(
  vaultKey: Uint8Array,
  vaultId: string,
  itemId: string,
  entry: FileSecretEntry,
): Promise<{ encryptedData: string; encryptionIv: string }> {
  const payload = await encryptFileSecretItem(
    getBrowserCryptoProvider(),
    vaultKey,
    JSON.stringify(normalizeEntry(entry)),
    { vaultId, itemId, encryptionVersion: 1 },
  );
  return { encryptedData: payload.ciphertext, encryptionIv: payload.iv };
}

export async function decryptFileSecretEntry(
  vaultKey: Uint8Array,
  dto: FileSecretItemDto,
): Promise<FileSecretEntry> {
  const json = await decryptFileSecretItem(
    getBrowserCryptoProvider(),
    vaultKey,
    {
      version: 1,
      algorithm: "AES-GCM",
      ciphertext: dto.encryptedData,
      iv: dto.encryptionIv,
      additionalDataVersion: 1,
    },
    {
      vaultId: dto.vaultId,
      itemId: dto.id,
      encryptionVersion: dto.encryptionVersion,
    },
  );
  return normalizeEntry(JSON.parse(json));
}

function bytesToBinaryString(bytes: Uint8Array) {
  const chunk = 0x8000;
  let binary = "";
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return binary;
}

function bytesToBase64(bytes: Uint8Array) {
  return btoa(bytesToBinaryString(bytes));
}

function base64ToBytes(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/**
 * Picks the cheapest faithful encoding for raw file bytes: UTF-8 text when the
 * whole file decodes strictly (BOM preserved), base64 otherwise. Pure so it can
 * be unit-tested on both text and binary fixtures.
 */
export function encodeFileContent(bytes: Uint8Array): {
  encoding: FileSecretEncoding;
  content: string;
} {
  try {
    const text = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes);
    return { encoding: "utf8", content: text };
  } catch {
    return { encoding: "base64", content: bytesToBase64(bytes) };
  }
}

/** Reconstructs the original file bytes from a stored entry. */
export function decodeFileContent(
  entry: FileSecretEntry,
): Uint8Array<ArrayBuffer> {
  return entry.encoding === "base64"
    ? base64ToBytes(entry.content)
    : new TextEncoder().encode(entry.content);
}

/** Raw byte size of the stored file, used for stats and size guards. */
export function fileSecretSizeBytes(entry: FileSecretEntry): number {
  if (entry.encoding === "utf8") {
    return new TextEncoder().encode(entry.content).length;
  }
  const padding = entry.content.endsWith("==")
    ? 2
    : entry.content.endsWith("=")
      ? 1
      : 0;
  return Math.max(0, Math.floor((entry.content.length * 3) / 4) - padding);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB"] as const;
  const exponent = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  const value = bytes / 1024 ** exponent;
  const rounded =
    exponent === 0 || value >= 10
      ? Math.round(value)
      : Number(value.toFixed(1));
  return `${rounded} ${units[exponent]}`;
}

export function fileExtension(fileName: string): string {
  const match = /\.([a-z0-9]+)$/iu.exec(fileName.trim());
  return match ? match[1]!.toLowerCase() : "";
}

/** Best-effort MIME type so downloads open with the right application. */
export function mimeTypeForFileName(fileName: string): string {
  switch (fileExtension(fileName)) {
    case "json":
      return "application/json";
    case "xml":
      return "application/xml";
    case "pdf":
      return "application/pdf";
    case "zip":
      return "application/zip";
    case "gz":
    case "tgz":
      return "application/gzip";
    case "p12":
    case "pfx":
      return "application/x-pkcs12";
    case "txt":
    case "env":
    case "pem":
    case "key":
    case "crt":
    case "cer":
    case "pub":
    case "conf":
    case "ini":
    case "yml":
    case "yaml":
    case "toml":
    case "csv":
    case "log":
    case "md":
    case "sh":
      return "text/plain";
    default:
      return "application/octet-stream";
  }
}

/**
 * Reads a picked file into entry content, rejecting files over the size cap.
 * Throws FileSecretTooLargeError when the file must be rejected.
 */
export async function readFileToEntry(
  file: File,
): Promise<Pick<FileSecretEntry, "fileName" | "encoding" | "content">> {
  if (file.size > MAX_FILE_SECRET_BYTES) throw new FileSecretTooLargeError();
  const bytes = new Uint8Array(await file.arrayBuffer());
  return {
    fileName: file.name || "secret.file",
    ...encodeFileContent(bytes),
  };
}

/** Suggests an entry name from a file name: "billing-sa.json" -> "billing sa". */
export function suggestEntryName(fileName: string): string {
  const base = fileName.replace(/\.[^./\\]+$/u, "").replace(/[_-]+/gu, " ");
  return base.trim() || fileName.trim();
}

/** Blob with the original bytes and a best-effort MIME type. */
export function entryToBlob(entry: FileSecretEntry): Blob {
  const parts = [decodeFileContent(entry)];
  return new Blob(parts, { type: mimeTypeForFileName(entry.fileName) });
}

/** Masks text content down to a short, non-revealing hint. */
export function maskFileContent(entry: FileSecretEntry): string {
  return entry.content ? "••••••••" : "—";
}
