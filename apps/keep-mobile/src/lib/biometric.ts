import { invoke } from "@tauri-apps/api/core";

export interface BiometricAvailability {
  available: boolean;
  reason: string | null;
}

export async function biometricAvailable(): Promise<BiometricAvailability> {
  try {
    const [available, reason] = await invoke<[boolean, string | null]>(
      "biometric_available",
    );
    return { available, reason: reason ?? null };
  } catch (caught) {
    return {
      available: false,
      reason: caught instanceof Error ? caught.message : String(caught),
    };
  }
}

/** Resolves true only after a successful prompt. Cancellation resolves false. */
export async function authenticateBiometric(): Promise<boolean> {
  try {
    return await invoke<boolean>("biometric_authenticate");
  } catch {
    return false;
  }
}
