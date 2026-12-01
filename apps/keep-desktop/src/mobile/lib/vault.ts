import type { VaultDto } from "@keephq/api-contract";
import {
  unlockVaultWithDeviceSecret,
  unlockVaultWithPassphrase,
  unlockVaultWithRecoveryKey,
  wrapVaultKeyWithDeviceSecret,
} from "@keephq/crypto";
import { getBrowserCryptoProvider } from "@keephq/crypto/browser";

import { client } from "./api";
import { describeError } from "./errors";
import {
  base64ToBytes,
  bytesToBase64,
  randomBytes,
  secureDeleteDeviceSecret,
  secureGetDeviceSecret,
  secureSetDeviceSecret,
} from "./secure";

export type VaultPhase = "unknown" | "missing" | "locked" | "unlocked";

export type AutoLockChoice = number | "never";

export interface VaultSnapshot {
  phase: VaultPhase;
  vaultId: string | null;
  autoLockMinutes: number;
  quickUnlockReady: boolean;
}

interface VaultListeners {
  onChange: (snapshot: VaultSnapshot) => void;
  onLock: (reason: string) => void;
}

/**
 * Holds the unwrapped vault key in memory only. The key is zeroed on lock,
 * sign-out, auto-lock and app teardown; decrypted entries are never persisted.
 */
export class VaultController {
  #key: Uint8Array | null = null;
  #vault: VaultDto | null = null;
  #loaded = false;
  #quickUnlockReady = false;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #autoLock: AutoLockChoice = 15;
  #listeners: VaultListeners;

  public constructor(listeners: VaultListeners) {
    this.#listeners = listeners;
  }

  public get phase(): VaultPhase {
    if (!this.#loaded) return "unknown";
    if (!this.#vault) return "missing";
    return this.#key ? "unlocked" : "locked";
  }

  public get unlocked(): boolean {
    return this.#key !== null;
  }

  public get vaultId(): string | null {
    return this.#vault?.vaultId ?? null;
  }

  public get material(): VaultDto | null {
    return this.#vault;
  }

  public get autoLock(): AutoLockChoice {
    return this.#autoLock;
  }

  public snapshot(): VaultSnapshot {
    return {
      phase: this.phase,
      vaultId: this.vaultId,
      autoLockMinutes: this.#vault?.autoLockMinutes ?? 15,
      quickUnlockReady: this.#quickUnlockReady,
    };
  }

  public keyCopy(): Uint8Array | null {
    return this.#key ? this.#key.slice() : null;
  }

  /** Loads the wrapped key material and records whether quick unlock exists. */
  public async load(): Promise<VaultPhase> {
    const status = await client.vault.get();
    if (!status.exists || !status.vault) {
      this.#vault = null;
      this.#loaded = true;
      this.#key?.fill(0);
      this.#key = null;
      if (this.#timer) {
        clearTimeout(this.#timer);
        this.#timer = null;
      }
      this.#quickUnlockReady = false;
      this.#emit();
      return "missing";
    }

    this.#vault = status.vault;
    this.#loaded = true;
    this.#quickUnlockReady = false;
    try {
      const { wrapped } = await client.devices.getVaultKey();
      if (wrapped && wrapped.vaultId === status.vault.vaultId) {
        this.#quickUnlockReady = true;
      }
    } catch {
      // Quick unlock is optional; a failed lookup must not block passphrase
      // unlock. A revoked or scope-limited session still reaches this path.
    }
    this.#emit();
    return this.phase;
  }

  public async trySilentUnlock(): Promise<boolean> {
    const vault = this.#vault;
    if (!vault) return false;

    let encodedSecret: string | null;
    try {
      encodedSecret = await secureGetDeviceSecret();
    } catch {
      return false;
    }
    if (!encodedSecret) return false;

    try {
      const { wrapped } = await client.devices.getVaultKey();
      if (!wrapped || wrapped.vaultId !== vault.vaultId) {
        await secureDeleteDeviceSecret().catch(() => undefined);
        this.#quickUnlockReady = false;
        this.#emit();
        return false;
      }
      const deviceSecret = base64ToBytes(encodedSecret);
      try {
        const key = await unlockVaultWithDeviceSecret(
          getBrowserCryptoProvider(),
          vault.vaultId,
          wrapped.wrappedKey,
          deviceSecret,
        );
        this.#key = key;
        this.#quickUnlockReady = true;
        this.#startTimer();
        this.#emit();
        return true;
      } finally {
        deviceSecret.fill(0);
      }
    } catch {
      // A rotated or revoked quick-unlock record falls back to the passphrase.
      await secureDeleteDeviceSecret().catch(() => undefined);
      this.#quickUnlockReady = false;
      this.#emit();
      return false;
    }
  }

  public async unlockWithPassphrase(
    passphrase: string,
    remember: boolean,
  ): Promise<string | null> {
    const vault = this.#vault;
    if (!vault) return "The vault is not available yet.";
    if (!passphrase) return "Enter your vault passphrase.";
    try {
      const key = await unlockVaultWithPassphrase(
        getBrowserCryptoProvider(),
        vault.vaultId,
        passphrase,
        vault,
      );
      await this.#acceptUnlock(key, remember);
      return null;
    } catch (caught) {
      return describeError(caught, "That passphrase didn't unlock the vault.");
    }
  }

  public async unlockWithRecoveryKey(
    recoveryKey: string,
    remember: boolean,
  ): Promise<string | null> {
    const vault = this.#vault;
    if (!vault) return "The vault is not available yet.";
    if (!recoveryKey) return "Enter your recovery key.";
    try {
      const key = await unlockVaultWithRecoveryKey(
        getBrowserCryptoProvider(),
        vault.vaultId,
        recoveryKey,
        vault,
      );
      await this.#acceptUnlock(key, remember);
      return null;
    } catch (caught) {
      return describeError(
        caught,
        "That recovery key didn't unlock the vault.",
      );
    }
  }

  async #acceptUnlock(key: Uint8Array, remember: boolean): Promise<void> {
    this.#key?.fill(0);
    this.#key = key;
    this.#startTimer();
    this.#emit();
    if (remember) {
      await this.saveQuickUnlock();
    }
  }

  /**
   * Stores a random 32-byte secret in Android Keystore storage and uploads only
   * the wrapped vault key. The server can never unwrap it without the device.
   */
  public async saveQuickUnlock(): Promise<boolean> {
    const vault = this.#vault;
    const key = this.#key;
    if (!vault || !key) return false;
    try {
      const deviceSecret = randomBytes(32);
      try {
        const wrapped = await wrapVaultKeyWithDeviceSecret(
          getBrowserCryptoProvider(),
          vault.vaultId,
          key,
          deviceSecret,
        );
        await client.devices.putVaultKey({
          vaultId: vault.vaultId,
          wrappedKey: wrapped,
        });
        await secureSetDeviceSecret(bytesToBase64(deviceSecret));
        this.#quickUnlockReady = true;
        this.#emit();
        return true;
      } finally {
        deviceSecret.fill(0);
      }
    } catch {
      return false;
    }
  }

  public async forgetQuickUnlock(): Promise<void> {
    this.#quickUnlockReady = false;
    await secureDeleteDeviceSecret().catch(() => undefined);
    try {
      await client.devices.deleteVaultKey();
    } catch {
      // The local secret is gone regardless; a revoked session removes the
      // server record too.
    }
    this.#emit();
  }

  public setAutoLock(choice: AutoLockChoice): void {
    this.#autoLock = choice;
    this.#startTimer();
    this.#emit();
  }

  public touch(): void {
    if (this.#key) this.#startTimer();
  }

  public lock(reason = "Vault locked."): void {
    const wasUnlocked = this.#key !== null;
    this.#key?.fill(0);
    this.#key = null;
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
    if (wasUnlocked) {
      this.#listeners.onLock(reason);
      this.#emit();
    }
  }

  public reset(): void {
    this.#key?.fill(0);
    this.#key = null;
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
    this.#vault = null;
    this.#loaded = false;
    this.#quickUnlockReady = false;
    this.#emit();
  }

  #startTimer(): void {
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
    if (!this.#key || this.#autoLock === "never") return;
    this.#timer = setTimeout(
      () => this.lock("Vault locked after inactivity."),
      this.#autoLock * 60_000,
    );
  }

  #emit(): void {
    this.#listeners.onChange(this.snapshot());
  }
}
