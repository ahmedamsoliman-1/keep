import { KeepApiError } from "@keephq/api-client";
import type {
  ImportEnvironmentResponse,
  ImportVariableItem,
  VariableDto,
} from "@keephq/api-contract";
import {
  decryptVariableValue,
  encryptVariableValue,
  type CryptoProvider,
} from "@keephq/crypto";
import { parseDotenv, type DotenvDiagnostic } from "@keephq/dotenv";

export type ImportPolicy = "overwrite" | "skip-existing" | "new-only";

export interface ImportPreviewRow {
  key: string;
  kind: "new" | "updated" | "unchanged" | "skipped";
}

export interface DotenvImportPlan {
  variables: ImportVariableItem[];
  preview: ImportPreviewRow[];
  diagnostics: DotenvDiagnostic[];
}

export interface ImportCommitResult {
  variables: VariableDto[];
  version: number;
  completed: number;
}

const apiKeyPattern = /^[A-Za-z_][A-Za-z0-9_]*$/u;

export function encryptedVariable(
  variable: VariableDto,
): Parameters<typeof decryptVariableValue>[2] {
  return {
    version: 1,
    algorithm: "AES-GCM",
    ciphertext: variable.encryptedValue,
    iv: variable.encryptionIv,
    additionalDataVersion: 1,
  };
}

export async function decryptVariable(
  provider: CryptoProvider,
  vaultKey: Uint8Array,
  variable: VariableDto,
): Promise<string> {
  return decryptVariableValue(provider, vaultKey, encryptedVariable(variable), {
    vaultId: variable.vaultId,
    projectId: variable.projectId,
    environmentId: variable.environmentId,
    variableId: variable.id,
    encryptionVersion: variable.encryptionVersion,
  });
}

export async function decryptVariables(
  provider: CryptoProvider,
  vaultKey: Uint8Array,
  variables: readonly VariableDto[],
): Promise<Map<string, string>> {
  const plaintext = new Map<string, string>();
  for (const variable of variables) {
    plaintext.set(
      variable.id,
      await decryptVariable(provider, vaultKey, variable),
    );
  }
  return plaintext;
}

/**
 * Plans an import entirely on-device. Values are compared and encrypted locally;
 * previews contain keys and actions only, never plaintext variable values.
 * Duplicate dotenv keys use their last declaration, matching dotenv semantics.
 */
export async function planDotenvImport(
  provider: CryptoProvider,
  vaultKey: Uint8Array,
  source: string,
  vaultId: string,
  projectId: string,
  environmentId: string,
  existingVariables: readonly VariableDto[],
  policy: ImportPolicy,
  randomId: () => string = () => crypto.randomUUID(),
): Promise<DotenvImportPlan> {
  const parsed = parseDotenv(source);
  const diagnostics = [...parsed.diagnostics];
  const lastEntries = new Map<
    string,
    (typeof parsed.entries)[number] | undefined
  >();
  for (const entry of parsed.entries) {
    const normalized = entry.key.toUpperCase();
    if (!apiKeyPattern.test(entry.key) || entry.key.length > 256) {
      diagnostics.push({
        code: "invalid-key",
        severity: "error",
        message: `"${entry.key}" is not a valid API variable key. Use letters, numbers and underscores.`,
        key: entry.key,
        location: entry.location,
      });
    }
    lastEntries.set(normalized, entry);
  }

  const existingByKey = new Map(
    existingVariables.map((variable) => [variable.key.toUpperCase(), variable]),
  );
  const plaintext = new Map<string, string>();
  if (diagnostics.every(({ severity }) => severity !== "error")) {
    await Promise.all(
      existingVariables
        .filter((variable) => lastEntries.has(variable.key.toUpperCase()))
        .map(async (variable) => {
          plaintext.set(
            variable.id,
            await decryptVariable(provider, vaultKey, variable),
          );
        }),
    );
  }

  const preview: ImportPreviewRow[] = [];
  const variables: ImportVariableItem[] = [];
  const errors = diagnostics.some(({ severity }) => severity === "error");
  for (const [normalizedKey, entry] of lastEntries) {
    // parseDotenv entries are assigned to this map in the loop above.
    if (!entry) continue;
    const existing = existingByKey.get(normalizedKey);
    const unchanged =
      Boolean(existing) && plaintext.get(existing?.id ?? "") === entry.value;
    const skipped =
      unchanged ||
      (Boolean(existing) &&
        (policy === "skip-existing" || policy === "new-only"));
    preview.push({
      key: normalizedKey,
      kind: unchanged
        ? "unchanged"
        : skipped
          ? "skipped"
          : existing
            ? "updated"
            : "new",
    });
    if (errors || skipped) continue;

    const variableId = existing?.id ?? randomId();
    const encrypted = await encryptVariableValue(
      provider,
      vaultKey,
      entry.value,
      {
        vaultId: existing?.vaultId ?? vaultId,
        projectId,
        environmentId,
        variableId,
        encryptionVersion: existing?.encryptionVersion ?? 1,
      },
    );
    if (encrypted.ciphertext.length > 1_000_000 || encrypted.iv.length > 256) {
      diagnostics.push({
        code: "invalid-key",
        severity: "error",
        message: `"${entry.key}" is too large to import through the API.`,
        key: normalizedKey,
        location: entry.location,
      });
      continue;
    }
    variables.push({
      id: variableId,
      projectId,
      key: normalizedKey,
      encryptedValue: encrypted.ciphertext,
      encryptionIv: encrypted.iv,
      encryptionVersion: 1,
      visibility: existing?.visibility ?? "secret",
      tags: existing?.tags ?? [],
      description: existing?.description ?? null,
    });
  }
  return { variables, preview, diagnostics };
}

/**
 * Commits sequential optimistic-versioned chunks. A transport/server failure is
 * retried once with the same operation ID, so the server can replay a committed
 * response without applying the chunk twice. Conflicts are never auto-retried.
 * A later conflict leaves earlier committed chunks visible to the caller.
 */
export async function commitDotenvImport(
  environmentId: string,
  plan: readonly ImportVariableItem[],
  existingVariables: readonly VariableDto[],
  initialVersion: number,
  commit: (
    environmentId: string,
    input: {
      operationId: string;
      expectedVersion: number;
      variables: ImportVariableItem[];
    },
  ) => Promise<ImportEnvironmentResponse>,
  randomId: () => string = () => crypto.randomUUID(),
): Promise<ImportCommitResult> {
  let version = initialVersion;
  let variables = [...existingVariables];
  let completed = 0;
  for (let index = 0; index < plan.length; index += 50) {
    const chunk = plan.slice(index, index + 50);
    const operationId = randomId();
    let result: ImportEnvironmentResponse | undefined;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        result = await commit(environmentId, {
          operationId,
          expectedVersion: version,
          variables: chunk,
        });
        break;
      } catch (caught) {
        const retryable =
          !(caught instanceof KeepApiError) || caught.status >= 500;
        if (!retryable || attempt === 1) {
          const failure = new Error(
            "The import stopped before every variable was committed.",
          );
          Object.assign(failure, {
            cause: caught,
            partial: { variables, version, completed },
          });
          throw failure;
        }
      }
    }
    if (!result) throw new Error("The import did not return a result.");
    version = result.version;
    const importedById = new Map(
      result.variables.map((variable) => [variable.id, variable]),
    );
    variables = [
      ...variables.map((variable) => importedById.get(variable.id) ?? variable),
      ...result.variables.filter(
        (variable) => !variables.some((current) => current.id === variable.id),
      ),
    ];
    completed += chunk.length;
  }
  return { variables, version, completed };
}
