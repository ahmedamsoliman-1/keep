import { beforeEach, describe, expect, it, vi } from "vitest";

import { client } from "./api";
import { VaultController } from "./vault";

vi.mock("./api", () => ({
  client: {
    vault: { get: vi.fn() },
    devices: {
      getVaultKey: vi.fn(),
      putVaultKey: vi.fn(),
      deleteVaultKey: vi.fn(),
    },
  },
}));

const vault = {
  vaultId: "00000000-0000-4000-8000-000000000001",
  ownerId: "owner",
  protocolVersion: 1 as const,
  passphraseDerivation: {
    version: 1 as const,
    algorithm: "PBKDF2-SHA-256" as const,
    salt: "AAAAAAAAAAAAAAAAAAAAAA",
    iterations: 600_000,
  },
  passphraseWrappedKey: {
    version: 1 as const,
    algorithm: "AES-GCM" as const,
    ciphertext: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    iv: "AAAAAAAAAAAAAAAA",
    additionalDataVersion: 1 as const,
  },
  recoveryDerivation: {
    version: 1 as const,
    algorithm: "PBKDF2-SHA-256" as const,
    salt: "AAAAAAAAAAAAAAAAAAAAAA",
    iterations: 600_000,
  },
  recoveryWrappedKey: {
    version: 1 as const,
    algorithm: "AES-GCM" as const,
    ciphertext: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    iv: "AAAAAAAAAAAAAAAA",
    additionalDataVersion: 1 as const,
  },
  autoLockMinutes: 15,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function controller() {
  const onChange = vi.fn();
  const onLock = vi.fn();
  return {
    value: new VaultController({ onChange, onLock }),
    onChange,
    onLock,
  };
}

describe("VaultController loading state", () => {
  beforeEach(() => {
    vi.mocked(client.vault.get).mockReset();
    vi.mocked(client.devices.getVaultKey).mockReset();
    vi.mocked(client.devices.getVaultKey).mockResolvedValue({ wrapped: null });
  });

  it("keeps a confirmed missing vault distinguishable from an unknown vault", async () => {
    const state = controller();
    expect(state.value.phase).toBe("unknown");
    vi.mocked(client.vault.get).mockResolvedValue({
      exists: false,
      vault: null,
    });

    await expect(state.value.load()).resolves.toBe("missing");

    expect(state.value.phase).toBe("missing");
    expect(state.value.snapshot().phase).toBe("missing");
    expect(state.onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: "missing", vaultId: null }),
    );
  });

  it("returns to a locked or unlocked state only after vault material exists", async () => {
    const state = controller();
    vi.mocked(client.vault.get).mockResolvedValue({ exists: true, vault });

    await expect(state.value.load()).resolves.toBe("locked");

    expect(state.value.phase).toBe("locked");
    expect(state.value.vaultId).toBe(vault.vaultId);
    expect(state.value.material).toEqual(vault);
    expect(state.value.unlocked).toBe(false);
  });

  it("returns to unknown after local sign-out state is reset", async () => {
    const state = controller();
    vi.mocked(client.vault.get).mockResolvedValue({
      exists: false,
      vault: null,
    });
    await state.value.load();

    state.value.reset();

    expect(state.value.phase).toBe("unknown");
    expect(state.value.snapshot()).toMatchObject({
      phase: "unknown",
      vaultId: null,
      quickUnlockReady: false,
    });
  });
});
