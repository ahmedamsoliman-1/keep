import type {
  ApiKeyItemDto,
  AuthenticatorAlgorithm,
  AuthenticatorItemDto,
  PasswordItemDto,
  PromptItemDto,
} from "@keephq/api-contract";
import {
  decryptApiKeyItem,
  decryptAuthenticatorItem,
  decryptPasswordItem,
  decryptPromptItem,
  encryptApiKeyItem,
  encryptAuthenticatorItem,
  encryptPasswordItem,
  encryptPromptItem,
} from "@keephq/crypto";
import { getBrowserCryptoProvider } from "@keephq/crypto/browser";

/**
 * Mobile adapters for the three zero-knowledge item types. They mirror the
 * website's `lib/*-entry.ts` modules: the whole item is encrypted as one opaque
 * blob with the in-memory vault key, and the server only ever sees ciphertext.
 */

export interface PasswordEntry {
  title: string;
  url: string;
  username: string;
  password: string;
  notes: string;
  folder: string | null;
  tags: string[];
  favorite: boolean;
}

export interface PromptEntry {
  title: string;
  body: string;
  tags: string[];
}

export interface ApiKeyEntry {
  name: string;
  key: string;
  /** Optional expiry date as `YYYY-MM-DD`; null means no expiry. */
  expiresAt: string | null;
  notes: string;
  tags: string[];
}

export interface AuthenticatorEntry {
  issuer: string;
  accountName: string;
  secret: string;
  algorithm: AuthenticatorAlgorithm;
  digits: number;
  period: number;
  notes: string;
}

export function emptyPasswordEntry(): PasswordEntry {
  return {
    title: "",
    url: "",
    username: "",
    password: "",
    notes: "",
    folder: null,
    tags: [],
    favorite: false,
  };
}

export function emptyPromptEntry(): PromptEntry {
  return { title: "", body: "", tags: [] };
}

export function emptyApiKeyEntry(): ApiKeyEntry {
  return { name: "", key: "", expiresAt: null, notes: "", tags: [] };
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

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asTags(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((tag): tag is string => typeof tag === "string")
    : [];
}

export function normalizePasswordEntry(value: unknown): PasswordEntry {
  const source = (value ?? {}) as Record<string, unknown>;
  return {
    title: asString(source.title),
    url: asString(source.url),
    username: asString(source.username),
    password: asString(source.password),
    notes: asString(source.notes),
    folder: typeof source.folder === "string" ? source.folder : null,
    tags: asTags(source.tags),
    favorite: source.favorite === true,
  };
}

export function normalizePromptEntry(value: unknown): PromptEntry {
  const source = (value ?? {}) as Record<string, unknown>;
  return {
    title: asString(source.title),
    body: asString(source.body),
    tags: asTags(source.tags),
  };
}

export function normalizeExpiryDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) return null;
  const parsed = new Date(`${trimmed}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? null : trimmed;
}

export function normalizeApiKeyEntry(value: unknown): ApiKeyEntry {
  const source = (value ?? {}) as Record<string, unknown>;
  return {
    name: asString(source.name),
    key: asString(source.key),
    expiresAt: normalizeExpiryDate(source.expiresAt),
    notes: asString(source.notes),
    tags: asTags(source.tags),
  };
}

export type ApiKeyExpiryStatus = "none" | "active" | "soon" | "expired";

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

export function formatExpiry(
  expiresAt: string | null,
  now = new Date(),
): string {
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
  if (days === 0) return "Expires today";
  if (days === 1) return "Expires tomorrow";
  if (days <= 30) return `Expires in ${days} days`;
  return `Expires ${date}`;
}

export function maskApiKey(key: string): string {
  if (!key) return "—";
  if (key.length <= 8) return "•".repeat(key.length);
  return `${key.slice(0, 4)}${"•".repeat(Math.min(16, key.length - 8))}${key.slice(-4)}`;
}

export function sanitizeTotpSecret(secret: string): string {
  return secret.replace(/[\s-]/gu, "").toUpperCase();
}

export function normalizeAuthenticatorEntry(
  value: unknown,
): AuthenticatorEntry {
  const source = (value ?? {}) as Record<string, unknown>;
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
    secret: sanitizeTotpSecret(asString(source.secret)),
    algorithm,
    digits: Math.min(8, Math.max(6, Math.trunc(digits))),
    period: Math.min(120, Math.max(15, Math.trunc(period))),
    notes: asString(source.notes),
  };
}

export function authenticatorDisplayName(entry: AuthenticatorEntry): string {
  return entry.issuer || entry.accountName || "Authenticator account";
}

export async function encryptPasswordEntry(
  vaultKey: Uint8Array,
  vaultId: string,
  itemId: string,
  entry: PasswordEntry,
): Promise<{ encryptedData: string; encryptionIv: string }> {
  const payload = await encryptPasswordItem(
    getBrowserCryptoProvider(),
    vaultKey,
    JSON.stringify(entry),
    { vaultId, itemId, encryptionVersion: 1 },
  );
  return { encryptedData: payload.ciphertext, encryptionIv: payload.iv };
}

export async function decryptPasswordEntry(
  vaultKey: Uint8Array,
  dto: PasswordItemDto,
): Promise<PasswordEntry> {
  const json = await decryptPasswordItem(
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
  return normalizePasswordEntry(JSON.parse(json));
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
    JSON.stringify(normalizeApiKeyEntry(entry)),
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
  return normalizeApiKeyEntry(JSON.parse(json));
}

export async function encryptPromptEntry(
  vaultKey: Uint8Array,
  vaultId: string,
  itemId: string,
  entry: PromptEntry,
): Promise<{ encryptedData: string; encryptionIv: string }> {
  const payload = await encryptPromptItem(
    getBrowserCryptoProvider(),
    vaultKey,
    JSON.stringify(entry),
    { vaultId, itemId, encryptionVersion: 1 },
  );
  return { encryptedData: payload.ciphertext, encryptionIv: payload.iv };
}

export async function decryptPromptEntry(
  vaultKey: Uint8Array,
  dto: PromptItemDto,
): Promise<PromptEntry> {
  const json = await decryptPromptItem(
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
  return normalizePromptEntry(JSON.parse(json));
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
    JSON.stringify(normalizeAuthenticatorEntry(entry)),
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
  return normalizeAuthenticatorEntry(JSON.parse(json));
}

const PASSWORD_SETS = {
  lower: "abcdefghijkmnopqrstuvwxyz",
  upper: "ABCDEFGHJKLMNPQRSTUVWXYZ",
  digits: "23456789",
  symbols: "!@#$%^&*-_=+?",
};

/** Generates a password locally; it never leaves the device except encrypted. */
export function generatePassword(length = 20): string {
  const all = Object.values(PASSWORD_SETS).join("");
  const characters: string[] = [];
  for (const set of Object.values(PASSWORD_SETS)) {
    const bytes = crypto.getRandomValues(new Uint32Array(1));
    characters.push(set[(bytes[0] ?? 0) % set.length]);
  }
  while (characters.length < Math.max(12, length)) {
    const bytes = crypto.getRandomValues(new Uint32Array(1));
    characters.push(all[(bytes[0] ?? 0) % all.length]);
  }
  for (let index = characters.length - 1; index > 0; index -= 1) {
    const bytes = crypto.getRandomValues(new Uint32Array(1));
    const swap = (bytes[0] ?? 0) % (index + 1);
    [characters[index], characters[swap]] = [
      characters[swap],
      characters[index],
    ];
  }
  return characters.join("");
}
