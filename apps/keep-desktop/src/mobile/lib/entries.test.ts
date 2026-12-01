import { describe, expect, it } from "vitest";

import {
  decryptAuthenticatorEntry,
  decryptPasswordEntry,
  decryptPromptEntry,
  encryptAuthenticatorEntry,
  encryptPasswordEntry,
  encryptPromptEntry,
  emptyAuthenticatorEntry,
  emptyPasswordEntry,
  emptyPromptEntry,
  generatePassword,
  normalizePasswordEntry,
} from "./entries";

const VAULT_ID = "11111111-1111-4111-8111-111111111111";
const ITEM_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ID = "33333333-3333-4333-8333-333333333333";

function vaultKey(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(32));
}

describe("client-side item encryption", () => {
  it("round-trips a full password entry", async () => {
    const key = vaultKey();
    const entry = {
      ...emptyPasswordEntry(),
      title: "GitHub",
      url: "https://github.com",
      username: "octocat",
      password: "s3cret-value",
      notes: "Recovery codes live in the safe",
      folder: "Work",
      tags: ["dev", "admin"],
      favorite: true,
    };
    const encrypted = await encryptPasswordEntry(key, VAULT_ID, ITEM_ID, entry);
    const decrypted = await decryptPasswordEntry(key, {
      id: ITEM_ID,
      vaultId: VAULT_ID,
      version: 0,
      encryptedData: encrypted.encryptedData,
      encryptionIv: encrypted.encryptionIv,
      encryptionVersion: 1,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    });
    expect(decrypted).toEqual(entry);
    key.fill(0);
  });

  it("binds password ciphertext to its item identity", async () => {
    const key = vaultKey();
    const encrypted = await encryptPasswordEntry(key, VAULT_ID, ITEM_ID, {
      ...emptyPasswordEntry(),
      title: "Bank",
      password: "hunter2",
    });
    await expect(
      decryptPasswordEntry(key, {
        id: OTHER_ID,
        vaultId: VAULT_ID,
        version: 0,
        encryptedData: encrypted.encryptedData,
        encryptionIv: encrypted.encryptionIv,
        encryptionVersion: 1,
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
      }),
    ).rejects.toThrow();
    key.fill(0);
  });

  it("round-trips prompts and authenticator accounts", async () => {
    const key = vaultKey();
    const prompt = {
      ...emptyPromptEntry(),
      title: "Review",
      body: "Review this diff for security issues.",
      tags: ["review"],
    };
    const promptCipher = await encryptPromptEntry(
      key,
      VAULT_ID,
      ITEM_ID,
      prompt,
    );
    const promptOut = await decryptPromptEntry(key, {
      id: ITEM_ID,
      vaultId: VAULT_ID,
      version: 2,
      encryptedData: promptCipher.encryptedData,
      encryptionIv: promptCipher.encryptionIv,
      encryptionVersion: 1,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    });
    expect(promptOut).toEqual(prompt);

    const account = {
      ...emptyAuthenticatorEntry(),
      issuer: "GitHub",
      accountName: "octocat",
      secret: "JBSWY3DPEHPK3PXP",
      digits: 8,
      period: 60,
      algorithm: "SHA512" as const,
    };
    const accountCipher = await encryptAuthenticatorEntry(
      key,
      VAULT_ID,
      OTHER_ID,
      account,
    );
    const accountOut = await decryptAuthenticatorEntry(key, {
      id: OTHER_ID,
      vaultId: VAULT_ID,
      version: 1,
      encryptedData: accountCipher.encryptedData,
      encryptionIv: accountCipher.encryptionIv,
      encryptionVersion: 1,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    });
    expect(accountOut).toEqual(account);
    key.fill(0);
  });

  it("normalizes legacy and unknown fields safely", () => {
    expect(
      normalizePasswordEntry({
        title: 42,
        password: "kept",
        folder: null,
        tags: ["one", 2, "two"],
        extra: "ignored",
      }),
    ).toEqual({
      title: "",
      url: "",
      username: "",
      password: "kept",
      notes: "",
      folder: null,
      tags: ["one", "two"],
      favorite: false,
    });
  });

  it("generates long random passwords with every character class", () => {
    const password = generatePassword(24);
    expect(password).toHaveLength(24);
    expect(password).toMatch(/[a-z]/u);
    expect(password).toMatch(/[A-Z]/u);
    expect(password).toMatch(/\d/u);
    expect(password).toMatch(/[^\w\s]/u);
    expect(generatePassword(24)).not.toBe(password);
  });
});
