import { invoke } from "@tauri-apps/api/core";

import { isTauri } from "./api";

/**
 * Android Keystore-backed storage. The Kotlin plugin encrypts each value with
 * an AES-256-GCM key that never leaves the Android Keystore. The session token
 * uses the existing commands from the first beta so upgrades keep working; the
 * quick-unlock secret uses new named commands.
 */

function assertTauri(): void {
  if (!isTauri()) throw new Error("Secure storage is unavailable.");
}

export async function secureGetToken(): Promise<string | null> {
  assertTauri();
  return invoke<string | null>("secure_get_token");
}

export async function secureSetToken(token: string): Promise<void> {
  assertTauri();
  await invoke("secure_set_token", { token });
}

export async function secureDeleteToken(): Promise<void> {
  assertTauri();
  await invoke("secure_delete_token");
}

export async function secureGetDeviceSecret(): Promise<string | null> {
  assertTauri();
  return invoke<string | null>("secure_get_device_secret");
}

export async function secureSetDeviceSecret(secret: string): Promise<void> {
  assertTauri();
  await invoke("secure_set_device_secret", { secret });
}

export async function secureDeleteDeviceSecret(): Promise<void> {
  assertTauri();
  await invoke("secure_delete_device_secret");
}

export function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export function base64url(bytes: Uint8Array): string {
  return bytesToBase64(bytes)
    .replace(/\+/gu, "-")
    .replace(/\//gu, "_")
    .replace(/=+$/u, "");
}

export async function devicePkce(): Promise<{
  verifier: string;
  challenge: string;
}> {
  const verifier = base64url(randomBytes(48));
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}
