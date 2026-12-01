import { load, type Store } from "@tauri-apps/plugin-store";

import { isTauri } from "./api";

/**
 * Device-local preferences.
 *
 * Only non-sensitive navigation and security preferences live here: the device
 * name, granted scopes, session id, theme and auto-lock choice. The session
 * token and the quick-unlock secret are kept in Android Keystore-backed storage
 * instead (see `secure.ts`). Decrypted vault content is never persisted.
 */
let storePromise: Promise<Store> | null = null;

async function store(): Promise<Store> {
  if (!isTauri()) throw new Error("The Tauri store is unavailable.");
  storePromise ??= load("keep-clipboard.json");
  return storePromise;
}

const LOCAL_PREFIX = "keep.mobile.";

export async function prefGet<T>(key: string, fallback: T): Promise<T> {
  if (!isTauri()) {
    const raw = localStorage.getItem(`${LOCAL_PREFIX}${key}`);
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  try {
    const current = await (await store()).get<T>(key);
    return current ?? fallback;
  } catch {
    return fallback;
  }
}

export async function prefSet(key: string, value: unknown): Promise<void> {
  if (!isTauri()) {
    localStorage.setItem(`${LOCAL_PREFIX}${key}`, JSON.stringify(value));
    return;
  }
  try {
    const current = await store();
    await current.set(key, value);
    await current.save();
  } catch {
    // Preferences are not worth failing a user action over; the next launch
    // simply falls back to defaults.
  }
}

export async function prefDelete(key: string): Promise<void> {
  if (!isTauri()) {
    localStorage.removeItem(`${LOCAL_PREFIX}${key}`);
    return;
  }
  try {
    const current = await store();
    await current.delete(key);
    await current.save();
  } catch {
    // See prefSet.
  }
}

export type ThemeChoice = "system" | "light" | "dark";

export async function getTheme(): Promise<ThemeChoice> {
  const value = await prefGet<string>("theme", "system");
  return value === "light" || value === "dark" ? value : "system";
}

export function applyTheme(theme: ThemeChoice): void {
  document.documentElement.dataset.kmTheme = theme;
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]',
  );
  if (meta) {
    meta.content = theme === "dark" ? "#0b0c0f" : "#f6f7f9";
  }
}
