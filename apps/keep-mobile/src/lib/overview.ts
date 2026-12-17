import type { KeepClient } from "@keephq/api-client";
import type { ClipboardItemDto } from "@keephq/api-contract";

import { decryptApiKeyEntry, expiryStatus } from "./entries";

export interface KeyHealth {
  active: number;
  soon: number;
  expired: number;
}

/** Buckets API-key expiry dates into the three states the app surfaces. */
export function keyHealthFromExpiries(
  expiries: Array<string | null>,
  now = new Date(),
): KeyHealth {
  const health: KeyHealth = { active: 0, soon: 0, expired: 0 };
  for (const expiresAt of expiries) {
    const status = expiryStatus(expiresAt, now);
    if (status === "active") health.active += 1;
    else if (status === "soon") health.soon += 1;
    else if (status === "expired") health.expired += 1;
  }
  return health;
}

export interface Overview {
  passwords: number;
  apiKeys: number;
  codes: number;
  prompts: number;
  projects: number;
  keyHealth: KeyHealth;
  clipboard: ClipboardItemDto[];
  /** Counts that could not be loaded, e.g. after a partial network failure. */
  unavailable: string[];
}

type Settled<T> = PromiseSettledResult<T>;

function value<T>(result: Settled<T>): T | null {
  return result.status === "fulfilled" ? result.value : null;
}

/**
 * Loads the overview from existing list endpoints only. A single failing
 * request must not blank the home screen, so each list is settled separately.
 * API-key expiry lives inside the encrypted item, so it is only decrypted when
 * the caller can supply the in-memory vault key.
 */
export async function loadOverview(
  client: KeepClient,
  vaultKey: Uint8Array | null,
): Promise<Overview> {
  const [passwords, keys, codes, prompts, projects, clipboard] =
    await Promise.allSettled([
      client.passwords.list(),
      client.apiKeys.list(),
      client.authenticator.list(),
      client.prompts.list(),
      client.projects.list(),
      client.clipboard.list(),
    ]);

  const passwordList = value(passwords);
  const keyList = value(keys);
  const codeList = value(codes);
  const promptList = value(prompts);
  const projectList = value(projects);
  const clipboardList = value(clipboard);

  const unavailable: string[] = [];
  if (!passwordList) unavailable.push("passwords");
  if (!keyList) unavailable.push("API keys");
  if (!codeList) unavailable.push("codes");
  if (!promptList) unavailable.push("prompts");
  if (!projectList) unavailable.push("projects");
  if (!clipboardList) unavailable.push("clipboard");

  let keyHealth: KeyHealth = { active: 0, soon: 0, expired: 0 };
  if (vaultKey && keyList) {
    const health: KeyHealth = { active: 0, soon: 0, expired: 0 };
    for (const dto of keyList.items) {
      try {
        const entry = await decryptApiKeyEntry(vaultKey, dto);
        const status = expiryStatus(entry.expiresAt);
        if (status === "active") health.active += 1;
        else if (status === "soon") health.soon += 1;
        else if (status === "expired") health.expired += 1;
      } catch {
        // A single undecryptable item must not break the whole overview.
      }
    }
    keyHealth = health;
  }

  return {
    passwords: passwordList?.items.length ?? 0,
    apiKeys: keyList?.items.length ?? 0,
    codes: codeList?.items.length ?? 0,
    prompts: promptList?.items.length ?? 0,
    projects: projectList?.projects.length ?? 0,
    keyHealth,
    clipboard: (clipboardList?.items ?? []).slice(0, 3),
    unavailable,
  };
}
