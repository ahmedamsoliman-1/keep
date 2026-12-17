"use client";

import type { ApiKeyItemDto } from "@keephq/api-contract";
import { decryptApiKeyItem, encryptApiKeyItem } from "@keephq/crypto";
import { getBrowserCryptoProvider } from "@keephq/crypto/browser";

/**
 * The decrypted shape of an API-key entry. The entire object is encrypted
 * client-side into one opaque blob; the server never sees the key, the service
 * name, the expiry or the notes.
 */
export interface ApiKeyEntry {
  name: string;
  key: string;
  /** Optional expiry date as `YYYY-MM-DD`; null means no expiry. */
  expiresAt: string | null;
  notes: string;
  tags: string[];
}

export function emptyApiKeyEntry(): ApiKeyEntry {
  return {
    name: "",
    key: "",
    expiresAt: null,
    notes: "",
    tags: [],
  };
}

const dateOnlyPattern = /^\d{4}-\d{2}-\d{2}$/u;

export function normalizeExpiryDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!dateOnlyPattern.test(trimmed)) return null;
  const parsed = new Date(`${trimmed}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? null : trimmed;
}

function normalizeEntry(value: unknown): ApiKeyEntry {
  const source = (value ?? {}) as Record<string, unknown>;
  const asString = (input: unknown) => (typeof input === "string" ? input : "");
  return {
    name: asString(source.name),
    key: asString(source.key),
    expiresAt: normalizeExpiryDate(source.expiresAt),
    notes: asString(source.notes),
    tags: Array.isArray(source.tags)
      ? source.tags.filter((tag): tag is string => typeof tag === "string")
      : [],
  };
}

export async function encryptApiKeyEntry(
  vaultKey: Uint8Array,
  vaultId: string,
  itemId: string,
  entry: ApiKeyEntry,
): Promise<{ encryptedData: string; encryptionIv: string }> {
  const payload = await encryptApiKeyItem(
    getBrowserCryptoProvider(),
    vaultKey,
    JSON.stringify(normalizeEntry(entry)),
    { vaultId, itemId, encryptionVersion: 1 },
  );
  return { encryptedData: payload.ciphertext, encryptionIv: payload.iv };
}

export async function decryptApiKeyEntry(
  vaultKey: Uint8Array,
  dto: ApiKeyItemDto,
): Promise<ApiKeyEntry> {
  const json = await decryptApiKeyItem(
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

export type ApiKeyExpiryStatus = "none" | "active" | "soon" | "expired";

/** Days from today (local) until a `YYYY-MM-DD` expiry; null when unset. */
export function daysUntilExpiry(
  expiresAt: string | null,
  now = new Date(),
): number | null {
  const expiry = normalizeExpiryDate(expiresAt);
  if (!expiry) return null;
  const expiryDay = Math.floor(
    new Date(`${expiry}T00:00:00Z`).getTime() / 86_400_000,
  );
  const todayDay = Math.floor(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000,
  );
  return expiryDay - todayDay;
}

export function expiryStatus(
  expiresAt: string | null,
  now = new Date(),
): ApiKeyExpiryStatus {
  const days = daysUntilExpiry(expiresAt, now);
  if (days === null) return "none";
  if (days < 0) return "expired";
  if (days <= 30) return "soon";
  return "active";
}

export function formatExpiry(expiresAt: string | null, now = new Date()) {
  const expiry = normalizeExpiryDate(expiresAt);
  if (!expiry) return "No expiry";
  const days = daysUntilExpiry(expiry, now);
  const date = new Date(`${expiry}T00:00:00Z`).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  if (days === null) return date;
  if (days < 0) return `Expired ${date}`;
  if (days === 0) return `Expires today`;
  if (days === 1) return `Expires tomorrow`;
  if (days <= 30) return `Expires in ${days} days`;
  return `Expires ${date}`;
}

/** Masks a key, keeping just enough to recognise it without exposing it. */
export function maskKey(key: string) {
  if (!key) return "—";
  if (key.length <= 8) return "•".repeat(key.length);
  return `${key.slice(0, 4)}${"•".repeat(Math.min(24, key.length - 8))}${key.slice(-4)}`;
}
