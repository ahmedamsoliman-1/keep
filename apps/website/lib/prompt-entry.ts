"use client";

import type { PromptItemDto } from "@keephq/api-contract";
import { decryptPromptItem, encryptPromptItem } from "@keephq/crypto";
import { getBrowserCryptoProvider } from "@keephq/crypto/browser";

/**
 * The decrypted shape of a prompt entry. The entire object is encrypted
 * client-side into one opaque blob; the server never sees any of these fields.
 */
export interface PromptEntry {
  title: string;
  body: string;
  tags: string[];
}

export function emptyPromptEntry(): PromptEntry {
  return {
    title: "",
    body: "",
    tags: [],
  };
}

function normalizeEntry(value: unknown): PromptEntry {
  const source = (value ?? {}) as Record<string, unknown>;
  const asString = (input: unknown) => (typeof input === "string" ? input : "");
  return {
    title: asString(source.title),
    body: asString(source.body),
    tags: Array.isArray(source.tags)
      ? source.tags.filter((tag): tag is string => typeof tag === "string")
      : [],
  };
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
  return normalizeEntry(JSON.parse(json));
}
