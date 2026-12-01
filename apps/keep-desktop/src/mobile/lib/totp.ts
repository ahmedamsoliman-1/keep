import type { AuthenticatorAlgorithm } from "@keephq/api-contract";

import {
  normalizeAuthenticatorEntry,
  sanitizeTotpSecret,
  type AuthenticatorEntry,
} from "./entries";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export interface TotpSnapshot {
  code: string;
  remainingSeconds: number;
}

export function decodeBase32(value: string): Uint8Array {
  let bits = 0;
  let accumulator = 0;
  const output: number[] = [];
  for (const character of sanitizeTotpSecret(value).replace(/=+$/u, "")) {
    const index = BASE32_ALPHABET.indexOf(character);
    if (index < 0) throw new Error("INVALID_BASE32");
    accumulator = (accumulator << 5) | index;
    bits += 5;
    if (bits >= 8) {
      output.push((accumulator >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  if (output.length === 0) throw new Error("INVALID_BASE32");
  return new Uint8Array(output);
}

async function hmacDigest(
  algorithm: AuthenticatorAlgorithm,
  keyBytes: Uint8Array,
  message: Uint8Array,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new Uint8Array(keyBytes),
    { name: "HMAC", hash: `SHA-${algorithm.slice(3)}` },
    false,
    ["sign"],
  );
  return new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new Uint8Array(message)),
  );
}

export async function generateTotpCode(
  entry: AuthenticatorEntry,
  now = Date.now(),
): Promise<TotpSnapshot> {
  const periodMs = Math.max(1, entry.period) * 1_000;
  const counter = Math.floor(now / periodMs);
  const message = new ArrayBuffer(8);
  new DataView(message).setBigUint64(0, BigInt(counter));
  const digest = await hmacDigest(
    entry.algorithm,
    decodeBase32(entry.secret),
    new Uint8Array(message),
  );
  const offset = digest[digest.length - 1] & 15;
  const binary =
    ((digest[offset] & 127) << 24) |
    ((digest[offset + 1] & 255) << 16) |
    ((digest[offset + 2] & 255) << 8) |
    (digest[offset + 3] & 255);
  return {
    code: String(binary % 10 ** entry.digits).padStart(entry.digits, "0"),
    remainingSeconds: entry.period - Math.floor((now % periodMs) / 1_000),
  };
}

export async function validateTotpEntry(
  entry: AuthenticatorEntry,
): Promise<boolean> {
  try {
    const snapshot = await generateTotpCode(entry);
    return /^\d+$/u.test(snapshot.code);
  } catch {
    return false;
  }
}

function parsePositiveInt(value: string | null, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function parseOtpAuthUri(input: string): AuthenticatorEntry {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error("Paste a complete otpauth:// URI.");
  }
  if (url.protocol !== "otpauth:" || url.hostname !== "totp") {
    throw new Error("Only otpauth://totp links are supported.");
  }

  const secret = sanitizeTotpSecret(url.searchParams.get("secret") ?? "");
  if (!secret) throw new Error("The otpauth link is missing its secret.");

  const label = decodeURIComponent(url.pathname.replace(/^\//u, ""));
  const labelParts = label.split(":");
  const labelIssuer = labelParts.length > 1 ? (labelParts[0] ?? "") : "";
  const labelAccount =
    labelParts.length > 1
      ? labelParts.slice(1).join(":")
      : (labelParts[0] ?? "");
  const algorithmParam = (
    url.searchParams.get("algorithm") ?? "SHA1"
  ).toUpperCase();
  const algorithm: AuthenticatorAlgorithm =
    algorithmParam === "SHA256" || algorithmParam === "SHA512"
      ? algorithmParam
      : "SHA1";

  return normalizeAuthenticatorEntry({
    issuer: (url.searchParams.get("issuer") ?? labelIssuer).trim(),
    accountName: labelAccount.trim(),
    secret,
    algorithm,
    digits: parsePositiveInt(url.searchParams.get("digits"), 6),
    period: parsePositiveInt(url.searchParams.get("period"), 30),
    notes: "",
  });
}
