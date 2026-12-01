import { KeepApiError } from "@keephq/api-client";
import type { ImportVariableItem, VariableDto } from "@keephq/api-contract";
import { encryptVariableValue, type CryptoProvider } from "@keephq/crypto";
import { parseDotenv, serializeEnvironment } from "@keephq/dotenv";
import { describe, expect, it, vi } from "vitest";

import {
  commitDotenvImport,
  decryptVariable,
  planDotenvImport,
  type ImportCommitResult,
} from "./variables";

const provider = globalThis.crypto as CryptoProvider;
type CommitFunction = Parameters<typeof commitDotenvImport>[4];
const vaultKey = new Uint8Array(32).fill(11);
const vaultId = "00000000-0000-4000-8000-000000000001";
const projectId = "project-1";
const environmentId = "environment-1";
let nextId = 0;

function id(): string {
  nextId += 1;
  return `00000000-0000-4000-8000-${String(nextId).padStart(12, "0")}`;
}

function variable(input: ImportVariableItem): VariableDto {
  return {
    ...input,
    vaultId,
    environmentId,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function importItem({
  id: itemId,
  projectId: itemProjectId,
  key,
  encryptedValue,
  encryptionIv,
  visibility,
  tags,
  description,
}: VariableDto): ImportVariableItem {
  return {
    id: itemId,
    projectId: itemProjectId,
    key,
    encryptedValue,
    encryptionIv,
    encryptionVersion: 1,
    visibility,
    tags,
    description,
  };
}

async function encryptedVariable(
  key: string,
  value: string,
  overrides: Partial<VariableDto> = {},
): Promise<VariableDto> {
  const variableId = overrides.id ?? id();
  const payload = await encryptVariableValue(provider, vaultKey, value, {
    vaultId,
    projectId,
    environmentId,
    variableId,
    encryptionVersion: 1,
  });
  return {
    id: variableId,
    vaultId,
    projectId,
    environmentId,
    key,
    encryptedValue: payload.ciphertext,
    encryptionIv: payload.iv,
    encryptionVersion: 1,
    visibility: "secret",
    tags: ["backend"],
    description: "Existing metadata",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

async function exportVariable(
  value: string,
  overrides: Partial<ImportVariableItem> = {},
): Promise<ImportVariableItem> {
  const variableId = overrides.id ?? id();
  const encrypted = await encryptVariableValue(provider, vaultKey, value, {
    vaultId,
    projectId,
    environmentId,
    variableId,
    encryptionVersion: 1,
  });
  return {
    id: variableId,
    projectId,
    key: "API_KEY",
    encryptedValue: encrypted.ciphertext,
    encryptionIv: encrypted.iv,
    encryptionVersion: 1,
    visibility: "secret",
    tags: [],
    description: null,
    ...overrides,
  };
}

describe("native encrypted variable dotenv planning", () => {
  it("encrypts locally and preserves exact dotenv values through a round trip", async () => {
    const source = serializeEnvironment(
      [
        { key: "EMPTY", value: "" },
        { key: "SPACES", value: "  keep spaces  " },
        { key: "MULTILINE", value: "first\nsecond\rthird" },
        { key: "UNICODE", value: "pässwörd — 日本語" },
      ],
      "dotenv",
    );
    const plaintext = "pässwörd — 日本語";
    const plan = await planDotenvImport(
      provider,
      vaultKey,
      source,
      vaultId,
      projectId,
      environmentId,
      [],
      "overwrite",
      id,
    );

    expect(plan.variables).toHaveLength(4);
    expect(JSON.stringify(plan.preview)).not.toContain(plaintext);
    for (const imported of plan.variables) {
      expect(imported.encryptedValue).not.toContain(plaintext);
      expect(imported.key).toMatch(/^[A-Z_]+$/u);
    }
    const exported = serializeEnvironment(
      await Promise.all(
        plan.variables.map(async (item) => ({
          key: item.key,
          value: await decryptVariable(provider, vaultKey, variable(item)),
        })),
      ),
      "dotenv",
    );
    expect(
      parseDotenv(exported).entries.map(({ key, value }) => [key, value]),
    ).toEqual([
      ["EMPTY", ""],
      ["SPACES", "  keep spaces  "],
      ["MULTILINE", "first\nsecond\rthird"],
      ["UNICODE", plaintext],
    ]);
    expect(JSON.stringify(plan.diagnostics)).not.toContain(plaintext);
  });

  it("uses the last duplicate key case-insensitively and rejects invalid API keys", async () => {
    const plan = await planDotenvImport(
      provider,
      vaultKey,
      "api_key=first\nAPI_KEY=last",
      vaultId,
      projectId,
      environmentId,
      [],
      "overwrite",
      id,
    );
    expect(plan.variables).toHaveLength(1);
    expect(plan.variables[0]?.key).toBe("API_KEY");
    await expect(
      decryptVariable(provider, vaultKey, variable(plan.variables[0])),
    ).resolves.toBe("last");

    const invalid = await planDotenvImport(
      provider,
      vaultKey,
      "VALID=value\nNOT-DOTENV=value",
      vaultId,
      projectId,
      environmentId,
      [],
      "overwrite",
      id,
    );
    expect(invalid.variables).toHaveLength(0);
    expect(
      invalid.diagnostics.some(
        ({ severity, key }) => severity === "error" && key === "NOT-DOTENV",
      ),
    ).toBe(true);
  });

  it("rejects API size limits during review, before any chunk can commit", async () => {
    const oversizedKey = await planDotenvImport(
      provider,
      vaultKey,
      `${"A".repeat(257)}=key-too-long`,
      vaultId,
      projectId,
      environmentId,
      [],
      "overwrite",
      id,
    );
    expect(oversizedKey.variables).toHaveLength(0);
    expect(oversizedKey.diagnostics[0]?.message).toContain("not a valid");

    const oversizedValue = await planDotenvImport(
      provider,
      vaultKey,
      `PAYLOAD=${"x".repeat(800_000)}`,
      vaultId,
      projectId,
      environmentId,
      [],
      "overwrite",
      id,
    );
    expect(oversizedValue.variables).toHaveLength(0);
    expect(oversizedValue.diagnostics[0]?.message).toContain("too large");
  });

  it("skips unchanged values and preserves metadata on changed variables", async () => {
    const unchanged = await encryptedVariable("SAME", "unchanged");
    const changed = await encryptedVariable("CHANGED", "old", {
      visibility: "protected",
      tags: ["keep", "metadata"],
      description: "Do not erase me",
    });
    const plan = await planDotenvImport(
      provider,
      vaultKey,
      `SAME=unchanged\nCHANGED=new\nNEW=added`,
      vaultId,
      projectId,
      environmentId,
      [unchanged, changed],
      "overwrite",
      id,
    );
    expect(plan.variables.map(({ key }) => key)).toEqual(["CHANGED", "NEW"]);
    const updated = plan.variables[0];
    expect(updated.id).toBe(changed.id);
    expect(updated.visibility).toBe("protected");
    expect(updated.tags).toEqual(["keep", "metadata"]);
    expect(updated.description).toBe("Do not erase me");
    await expect(
      decryptVariable(provider, vaultKey, variable(updated)),
    ).resolves.toBe("new");
    expect(plan.preview.map(({ kind }) => kind)).toEqual([
      "unchanged",
      "updated",
      "new",
    ]);

    const preserve = await planDotenvImport(
      provider,
      vaultKey,
      "CHANGED=another\nNEWER=value",
      vaultId,
      projectId,
      environmentId,
      [changed],
      "skip-existing",
      id,
    );
    expect(preserve.variables.map(({ key }) => key)).toEqual(["NEWER"]);
    expect(preserve.preview[0]?.kind).toBe("skipped");
  });

  it("fails decryption if a variable is rebound to a different binding", async () => {
    const original = await encryptedVariable("API_TOKEN", "bound-value");
    await expect(
      decryptVariable(provider, vaultKey, {
        ...original,
        environmentId: "another-environment",
      }),
    ).rejects.toThrow();
  });

  it("supports every web export format without a server-side decrypt", async () => {
    const source = await exportVariable("line one\nline two 'quoted'");
    const value = await decryptVariable(provider, vaultKey, variable(source));
    expect(value).toBe("line one\nline two 'quoted'");
    for (const format of [
      "dotenv",
      "json",
      "shell",
      "docker-compose",
      "kubernetes-secret",
    ] as const) {
      const exported = serializeEnvironment(
        [{ key: source.key, value }],
        format,
        { kubernetesSecretName: "Example Project" },
      );
      expect(exported.length).toBeGreaterThan(0);
      if (format === "json") {
        expect(JSON.parse(exported)).toEqual({ API_KEY: value });
      }
      if (format === "kubernetes-secret") {
        expect(exported).toContain("name: example-project");
        expect(exported).toContain("kind: Secret");
      }
      if (format === "dotenv") {
        expect(parseDotenv(exported).entries[0]?.value).toBe(value);
      }
    }
  });
});

describe("versioned encrypted dotenv commits", () => {
  function input(): ImportVariableItem {
    return {
      id: id(),
      projectId,
      key: `KEY_${nextId}`,
      encryptedValue: "ciphertext",
      encryptionIv: "iv",
      encryptionVersion: 1,
      visibility: "secret",
      tags: [],
      description: null,
    };
  }

  it("retries a transport failure with the same operation ID, then uses the new version", async () => {
    const plan = Array.from({ length: 101 }, input);
    const operationIds = ["operation-one", "operation-two", "operation-three"];
    let operationIndex = 0;
    const commit = vi.fn<CommitFunction>((...[, request]) => {
      if (
        request.expectedVersion === 4 &&
        request.operationId === operationIds[0] &&
        commit.mock.calls.length === 1
      ) {
        throw new TypeError("connection lost");
      }
      return Promise.resolve({
        variables: request.variables.map(variable),
        version: request.expectedVersion + 1,
        replayed: false,
      });
    });
    const result = await commitDotenvImport(
      environmentId,
      plan,
      [],
      4,
      commit,
      () => operationIds[operationIndex++],
    );
    expect(result.completed).toBe(101);
    expect(result.version).toBe(7);
    expect(result.variables.map(({ id: value }) => value)).toEqual(
      plan.map(({ id: value }) => value),
    );
    expect(commit.mock.calls[2]?.[1]).toMatchObject({
      operationId: "operation-two",
      expectedVersion: 5,
    });
    expect(commit.mock.calls[3]?.[1]).toMatchObject({
      operationId: "operation-three",
      expectedVersion: 6,
    });
    expect(commit).toHaveBeenCalledTimes(4);
  });

  it("merges imported values without rotating untouched variables", async () => {
    const original = variable(input());
    const untouched = variable(input());
    const updated: ImportVariableItem = {
      ...importItem(original),
      key: "UPDATED",
    };
    const [firstAdded, secondAdded] = [input(), input()];
    const added = [firstAdded, secondAdded];
    const commit = vi.fn<CommitFunction>(() =>
      Promise.resolve({
        variables: [
          variable(secondAdded),
          variable(updated),
          variable(firstAdded),
        ],
        version: 6,
        replayed: false,
      }),
    );
    const result = await commitDotenvImport(
      environmentId,
      [updated, ...added],
      [original, untouched],
      5,
      commit,
    );
    expect(result.variables.slice(0, 2).map(({ id: value }) => value)).toEqual([
      original.id,
      untouched.id,
    ]);
    expect(result.variables).toHaveLength(4);
    expect(result.variables.map(({ id: value }) => value).sort()).toEqual(
      [
        original.id,
        untouched.id,
        ...added.map(({ id: value }) => value),
      ].sort(),
    );
    expect(result.variables[0]?.key).toBe("UPDATED");
  });

  it("stops after one server retry and retains the pre-import partial state", async () => {
    const original = variable(input());
    const unavailable = new KeepApiError(
      503,
      { code: "FIRESTORE_UNAVAILABLE", message: "temporarily unavailable" },
      "request",
    );
    const commit = vi.fn<CommitFunction>(() => {
      throw unavailable;
    });
    const failure = await commitDotenvImport(
      environmentId,
      [input()],
      [original],
      9,
      commit,
      () => "fixed-operation",
    ).catch((caught: unknown) => caught);
    expect(commit).toHaveBeenCalledTimes(2);
    expect(commit.mock.calls[0]?.[1].operationId).toBe("fixed-operation");
    expect(commit.mock.calls[1]?.[1].operationId).toBe("fixed-operation");
    expect(failure).toMatchObject({
      cause: unavailable,
      partial: { variables: [original], version: 9, completed: 0 },
    });
  });

  it("does not retry conflicts and reports earlier committed chunks", async () => {
    const plan = Array.from({ length: 51 }, input);
    const conflict = new KeepApiError(
      409,
      { code: "ENVIRONMENT_VERSION_CONFLICT", message: "conflict" },
      "request",
    );
    const commit = vi
      .fn<CommitFunction>()
      .mockResolvedValueOnce({
        variables: plan.slice(0, 50).map(variable),
        version: 8,
        replayed: false,
      })
      .mockRejectedValueOnce(conflict);
    const failure = await commitDotenvImport(
      environmentId,
      plan,
      [],
      7,
      commit,
      () => id(),
    ).catch((caught: unknown) => caught);
    expect(commit).toHaveBeenCalledTimes(2);
    expect(failure).toMatchObject({
      cause: conflict,
      partial: { completed: 50, version: 8 },
    });
    expect(
      (failure as { partial: ImportCommitResult }).partial.variables,
    ).toHaveLength(50);
  });

  it("is a no-op without sending a request when the plan is empty", async () => {
    const existing = [variable(input())];
    const commit = vi.fn<CommitFunction>();
    await expect(
      commitDotenvImport(environmentId, [], existing, 12, commit),
    ).resolves.toEqual({ variables: existing, version: 12, completed: 0 });
    expect(commit).not.toHaveBeenCalled();
  });
});
