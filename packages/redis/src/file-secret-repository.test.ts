import type { CreateFileSecretItemRequest } from "@keephq/api-contract";
import { describe, expect, it } from "vitest";

import type { KeepRedis } from "./index";
import {
  RedisFileSecretRepository,
  RedisVaultRepository,
} from "./repositories";

class MemoryRedis implements KeepRedis {
  private readonly values = new Map<string, unknown>();

  public get<T>(key: string) {
    const value = this.values.get(key);
    return Promise.resolve(
      value === undefined ? null : (structuredClone(value) as T),
    );
  }
  public set(key: string, value: unknown) {
    this.values.set(key, value);
    return Promise.resolve("OK");
  }
  public del(key: string) {
    return Promise.resolve(this.values.delete(key) ? 1 : 0);
  }
  public eval(_script: string, keys: string[], args: string[]) {
    if (keys.length === 3) {
      if (this.values.has(keys[0]!) || this.values.has(keys[1]!))
        return Promise.resolve(0);
      this.values.set(keys[0]!, args[0]!);
      this.values.set(keys[1]!, JSON.parse(args[1]!) as unknown);
      this.values.set(keys[2]!, JSON.parse(args[2]!) as unknown);
      return Promise.resolve(1);
    }
    const current = this.values.get(keys[0]!);
    if (JSON.stringify(current) !== args[0]) return Promise.resolve(0);
    this.values.set(keys[0]!, JSON.parse(args[1]!) as unknown);
    this.values.set(keys[1]!, JSON.parse(args[2]!) as unknown);
    return Promise.resolve(1);
  }
  public xadd() {
    return Promise.resolve("0-0");
  }
  public xrange() {
    return Promise.resolve([]);
  }
  public xrevrange() {
    return Promise.resolve([]);
  }
}

async function setup() {
  const redis = new MemoryRedis();
  const ownerId = "user";
  await new RedisVaultRepository(redis).create(ownerId, {
    vaultId: "40000000-0000-4000-8000-000000000000",
    protocolVersion: 1,
    passphraseDerivation: {
      version: 1,
      algorithm: "PBKDF2-SHA-256",
      salt: "long-enough-passphrase-salt",
      iterations: 600_000,
    },
    passphraseWrappedKey: {
      version: 1,
      algorithm: "AES-GCM",
      ciphertext: "long-enough-passphrase-wrapped-ciphertext",
      iv: "passphrase-initialization-vector",
      additionalDataVersion: 1,
    },
    recoveryDerivation: {
      version: 1,
      algorithm: "PBKDF2-SHA-256",
      salt: "long-enough-recovery-salt",
      iterations: 600_000,
    },
    recoveryWrappedKey: {
      version: 1,
      algorithm: "AES-GCM",
      ciphertext: "long-enough-recovery-wrapped-ciphertext",
      iv: "recovery-initialization-vector",
      additionalDataVersion: 1,
    },
    autoLockMinutes: 15,
  });
  return { ownerId, repository: new RedisFileSecretRepository(redis) };
}

const entry = (id: string): CreateFileSecretItemRequest => ({
  id,
  encryptedData: "ciphertext",
  encryptionIv: "initialization-vector",
  encryptionVersion: 1,
});

describe("RedisFileSecretRepository", () => {
  it("creates, lists, updates, and deletes entries with per-item versions", async () => {
    const { ownerId, repository } = await setup();
    const id = "50000000-0000-4000-8000-000000000000";

    const created = await repository.create(ownerId, entry(id));
    expect(created).toMatchObject({ item: { id, version: 0 } });
    expect(await repository.list(ownerId)).toHaveLength(1);

    const updated = await repository.update(ownerId, id, {
      encryptedData: "next-ciphertext",
      encryptionIv: "next-iv",
      encryptionVersion: 1,
      expectedVersion: 0,
    });
    expect(updated).toMatchObject({ version: 1 });

    expect(await repository.delete(ownerId, id, 1)).toEqual({ deleted: true });
    expect(await repository.list(ownerId)).toHaveLength(0);
  });

  it("rejects duplicate ids and stale versions", async () => {
    const { ownerId, repository } = await setup();
    const id = "60000000-0000-4000-8000-000000000000";
    await repository.create(ownerId, entry(id));

    expect(await repository.create(ownerId, entry(id))).toEqual({
      duplicate: true,
    });
    expect(
      await repository.update(ownerId, id, {
        encryptedData: "x",
        encryptionIv: "y",
        encryptionVersion: 1,
        expectedVersion: 5,
      }),
    ).toEqual({ conflictVersion: 0 });
    expect(await repository.delete(ownerId, id, 9)).toEqual({
      conflictVersion: 0,
    });
  });

  it("reads vaults created before the fileSecrets map existed as empty", async () => {
    const redis = new MemoryRedis();
    const ownerId = "user";
    const vaultId = "70000000-0000-4000-8000-000000000000";
    const id = "71000000-0000-4000-8000-000000000000";
    // Simulate an older vault state written before file secrets existed.
    redis["values"].set(`envault:v1:user:${ownerId}:vault`, vaultId);
    redis["values"].set(`envault:v1:vault:${vaultId}:state`, {
      vault: { vaultId, ownerId },
      projects: {},
      environments: {},
      variables: {},
      revisions: [],
      operations: {},
    });

    const repository = new RedisFileSecretRepository(redis);
    expect(await repository.list(ownerId)).toHaveLength(0);

    const created = await repository.create(ownerId, entry(id));
    expect(created).toMatchObject({ item: { version: 0 } });
    expect(await repository.list(ownerId)).toHaveLength(1);
  });
});
