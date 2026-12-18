import { KeepClient } from "@keephq/api-client";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";

export const SERVER = "https://keep.aamsdn.space";
export const WEB_APP = `${SERVER}/app`;
export const RECOVERY_GUIDE = `${SERVER}/app/vault`;

/**
 * The Android app talks to the same production BFF as the website and the
 * existing desktop client. Requests go through the Tauri HTTP plugin so the
 * webview is not constrained by CORS, and the bearer token is the revocable
 * device token from the browser-approved pairing flow.
 */
export const isTauri = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const httpFetch = isTauri() ? tauriFetch : globalThis.fetch.bind(globalThis);

let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export const client = new KeepClient({
  baseUrl: SERVER,
  getAccessToken: () => Promise.resolve(accessToken),
  fetch: httpFetch,
});

export const DEVICE_SCOPES = [
  "projects:read",
  "environments:read",
  "variables:read",
  "variables:write",
  "clipboard:read",
  "clipboard:write",
  "passwords:read",
  "passwords:write",
  "authenticator:read",
  "authenticator:write",
  "prompts:read",
  "prompts:write",
  "apikeys:read",
  "apikeys:write",
] as const;

export type DeviceScopeName = (typeof DEVICE_SCOPES)[number];
