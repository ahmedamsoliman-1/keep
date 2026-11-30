import { describe, expect, it } from "vitest";

import type { CryptoProvider } from "./crypto-provider";
import {
  decryptAuthenticatorItem,
  decryptPasswordItem,
  decryptPromptItem,
  encryptAuthenticatorItem,
  encryptPasswordItem,
  encryptPromptItem,
  type AuthenticatorAdditionalData,
  type PasswordAdditionalData,
  type PromptAdditionalData,
} from "./payload";

const provider = globalThis.crypto as CryptoProvider;
const vaultKey = new Uint8Array(32).fill(7);
const aad: PasswordAdditionalData = {
  vaultId: "6f00f883-e40e-4415-b9fd-97ead17905f3",
  itemId: "11111111-2222-4333-8444-555555555555",
  encryptionVersion: 1,
};

const authenticatorAad: AuthenticatorAdditionalData = {
  vaultId: "6f00f883-e40e-4415-b9fd-97ead17905f3",
  itemId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  encryptionVersion: 1,
};

const promptAad: PromptAdditionalData = {
  vaultId: "6f00f883-e40e-4415-b9fd-97ead17905f3",
  itemId: "cccccccc-dddd-4eee-8fff-000000000000",
  encryptionVersion: 1,
};

describe("password item encryption", () => {
  it("round-trips a whole-item plaintext blob", async () => {
    const plaintext = JSON.stringify({
      title: "GitHub",
      url: "https://github.com",
      username: "octocat",
      password: "p@ssw0rd — 日本語",
      notes: "recovery codes inside",
    });
    const payload = await encryptPasswordItem(
      provider,
      vaultKey,
      plaintext,
      aad,
    );
    expect(payload.ciphertext).not.toContain("octocat");
    expect(payload.version).toBe(1);

    await expect(
      decryptPasswordItem(provider, vaultKey, payload, aad),
    ).resolves.toBe(plaintext);
  });

  it("fails to decrypt when the bound item identity changes (AAD)", async () => {
    const payload = await encryptPasswordItem(
      provider,
      vaultKey,
      "secret",
      aad,
    );
    await expect(
      decryptPasswordItem(provider, vaultKey, payload, {
        ...aad,
        itemId: "99999999-2222-4333-8444-555555555555",
      }),
    ).rejects.toThrow();
  });

  it("produces a distinct IV per encryption", async () => {
    const a = await encryptPasswordItem(provider, vaultKey, "same", aad);
    const b = await encryptPasswordItem(provider, vaultKey, "same", aad);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });
});

describe("authenticator item encryption", () => {
  it("round-trips an encrypted authenticator account blob", async () => {
    const plaintext = JSON.stringify({
      issuer: "GitHub",
      accountName: "octocat@example.com",
      secret: "JBSWY3DPEHPK3PXP",
      digits: 6,
      period: 30,
      algorithm: "SHA1",
    });
    const payload = await encryptAuthenticatorItem(
      provider,
      vaultKey,
      plaintext,
      authenticatorAad,
    );
    expect(payload.ciphertext).not.toContain("GitHub");

    await expect(
      decryptAuthenticatorItem(provider, vaultKey, payload, authenticatorAad),
    ).resolves.toBe(plaintext);
  });

  it("fails when the bound authenticator item identity changes", async () => {
    const payload = await encryptAuthenticatorItem(
      provider,
      vaultKey,
      "secret",
      authenticatorAad,
    );
    await expect(
      decryptAuthenticatorItem(provider, vaultKey, payload, {
        ...authenticatorAad,
        itemId: "ffffffff-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      }),
    ).rejects.toThrow();
  });
});

describe("prompt item encryption", () => {
  it("round-trips an encrypted prompt blob", async () => {
    const plaintext = JSON.stringify({
      title: "Code review",
      body: "Review the following diff for correctness…",
      tags: ["review", "ai"],
    });
    const payload = await encryptPromptItem(
      provider,
      vaultKey,
      plaintext,
      promptAad,
    );
    expect(payload.ciphertext).not.toContain("Review");
    expect(payload.version).toBe(1);

    await expect(
      decryptPromptItem(provider, vaultKey, payload, promptAad),
    ).resolves.toBe(plaintext);
  });

  it("fails when the bound prompt item identity changes", async () => {
    const payload = await encryptPromptItem(
      provider,
      vaultKey,
      "secret",
      promptAad,
    );
    await expect(
      decryptPromptItem(provider, vaultKey, payload, {
        ...promptAad,
        itemId: "dddddddd-eeee-4fff-8aaa-111111111111",
      }),
    ).rejects.toThrow();
  });

  it("does not decrypt a prompt payload with another item kind's AAD", async () => {
    const payload = await encryptPromptItem(
      provider,
      vaultKey,
      "secret",
      promptAad,
    );
    await expect(
      decryptPasswordItem(provider, vaultKey, payload, aad),
    ).rejects.toThrow();
  });
});
