"use client";

import type {
  AuthenticatorAlgorithm,
  AuthenticatorItemDto,
} from "@keephq/api-contract";
import {
  decryptAuthenticatorItem,
  encryptAuthenticatorItem,
} from "@keephq/crypto";
import { getBrowserCryptoProvider } from "@keephq/crypto/browser";

const base32Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export interface AuthenticatorEntry {
  issuer: string;
  accountName: string;
  secret: string;
  algorithm: AuthenticatorAlgorithm;
  digits: number;
  period: number;
  notes: string;
}

export interface TotpSnapshot {
  code: string;
  remainingSeconds: number;
}

export function emptyAuthenticatorEntry(): AuthenticatorEntry {
  return {
    issuer: "",
    accountName: "",
    secret: "",
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    notes: "",
  };
}

function sanitizeSecret(secret: string) {
  return secret.replace(/[\s-]/gu, "").toUpperCase();
}

function normalizeEntry(value: unknown): AuthenticatorEntry {
  const source = (value ?? {}) as Record<string, unknown>;
  const asString = (input: unknown) => (typeof input === "string" ? input : "");
  const digits =
    typeof source.digits === "number" && Number.isFinite(source.digits)
      ? source.digits
      : 6;
  const period =
    typeof source.period === "number" && Number.isFinite(source.period)
      ? source.period
      : 30;
  const algorithm =
    source.algorithm === "SHA256" || source.algorithm === "SHA512"
      ? source.algorithm
      : "SHA1";
  return {
    issuer: asString(source.issuer),
    accountName: asString(source.accountName),
    secret: sanitizeSecret(asString(source.secret)),
    algorithm,
    digits: Math.min(8, Math.max(6, Math.trunc(digits))),
    period: Math.min(120, Math.max(15, Math.trunc(period))),
    notes: asString(source.notes),
  };
}

export function authenticatorDisplayName(entry: AuthenticatorEntry) {
  return entry.issuer || entry.accountName || "Authenticator account";
}

export async function encryptAuthenticatorEntry(
  vaultKey: Uint8Array,
  vaultId: string,
  itemId: string,
  entry: AuthenticatorEntry,
): Promise<{ encryptedData: string; encryptionIv: string }> {
  const payload = await encryptAuthenticatorItem(
    getBrowserCryptoProvider(),
    vaultKey,
    JSON.stringify(normalizeEntry(entry)),
    { vaultId, itemId, encryptionVersion: 1 },
  );
  return { encryptedData: payload.ciphertext, encryptionIv: payload.iv };
}

export async function decryptAuthenticatorEntry(
  vaultKey: Uint8Array,
  dto: AuthenticatorItemDto,
): Promise<AuthenticatorEntry> {
  const json = await decryptAuthenticatorItem(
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

function decodeBase32(value: string) {
  let bits = 0;
  let accumulator = 0;
  const output: number[] = [];
  for (const character of sanitizeSecret(value).replaceAll("=", "")) {
    const index = base32Alphabet.indexOf(character);
    if (index < 0) throw new Error("INVALID_BASE32");
    accumulator = (accumulator << 5) | index;
    bits += 5;
    if (bits >= 8) {
      output.push((accumulator >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(output);
}

function parsePositiveInt(value: string | null, fallback: number) {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function parseOtpAuthUri(input: string): AuthenticatorEntry {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error("INVALID_OTPAUTH_URI");
  }
  if (url.protocol !== "otpauth:" || url.hostname !== "totp") {
    throw new Error("INVALID_OTPAUTH_URI");
  }

  const secret = sanitizeSecret(url.searchParams.get("secret") ?? "");
  if (!secret) throw new Error("INVALID_OTPAUTH_URI");

  const label = decodeURIComponent(url.pathname.replace(/^\//u, ""));
  const labelParts = label.split(":");
  const labelIssuer = labelParts.length > 1 ? (labelParts[0] ?? "") : "";
  const labelAccount =
    labelParts.length > 1
      ? labelParts.slice(1).join(":")
      : (labelParts[0] ?? "");
  const issuer = (url.searchParams.get("issuer") ?? labelIssuer).trim();
  const accountName = labelAccount.trim();
  const algorithmParam = (
    url.searchParams.get("algorithm") ?? "SHA1"
  ).toUpperCase();
  const algorithm: AuthenticatorAlgorithm =
    algorithmParam === "SHA256" || algorithmParam === "SHA512"
      ? algorithmParam
      : "SHA1";

  return normalizeEntry({
    issuer,
    accountName,
    secret,
    algorithm,
    digits: parsePositiveInt(url.searchParams.get("digits"), 6),
    period: parsePositiveInt(url.searchParams.get("period"), 30),
  });
}

async function hmacDigest(
  algorithm: AuthenticatorAlgorithm,
  keyBytes: Uint8Array,
  message: Uint8Array,
) {
  const keyBuffer = new Uint8Array(keyBytes);
  const messageBuffer = new Uint8Array(message);
  const key = await crypto.subtle.importKey(
    "raw",
    keyBuffer,
    { name: "HMAC", hash: `SHA-${algorithm.slice(3)}` },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, messageBuffer));
}

export async function generateTotpCode(
  entry: AuthenticatorEntry,
  now = Date.now(),
): Promise<TotpSnapshot> {
  const periodMs = entry.period * 1_000;
  const counter = Math.floor(now / periodMs);
  const message = new ArrayBuffer(8);
  const view = new DataView(message);
  view.setBigUint64(0, BigInt(counter));
  const digest = await hmacDigest(
    entry.algorithm,
    decodeBase32(entry.secret),
    new Uint8Array(message),
  );
  const offset = digest[digest.length - 1]! & 15;
  const binary =
    ((digest[offset]! & 127) << 24) |
    ((digest[offset + 1]! & 255) << 16) |
    ((digest[offset + 2]! & 255) << 8) |
    (digest[offset + 3]! & 255);
  const code = String(binary % 10 ** entry.digits).padStart(entry.digits, "0");
  return {
    code,
    remainingSeconds: entry.period - Math.floor((now % periodMs) / 1_000),
  };
}
