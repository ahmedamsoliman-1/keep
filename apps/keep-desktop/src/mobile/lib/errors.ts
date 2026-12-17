import { KeepApiError } from "@keephq/api-client";

export function isUnauthorized(caught: unknown): boolean {
  return caught instanceof KeepApiError
    ? caught.status === 401
    : typeof caught === "object" &&
        caught !== null &&
        (caught as { status?: number }).status === 401;
}

export function isNotFound(caught: unknown): boolean {
  return caught instanceof KeepApiError
    ? caught.status === 404
    : typeof caught === "object" &&
        caught !== null &&
        (caught as { status?: number }).status === 404;
}

export function isConflict(caught: unknown): boolean {
  return caught instanceof KeepApiError && caught.status === 409;
}

export function isNetworkError(caught: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false)
    return true;
  if (caught instanceof KeepApiError) return false;
  if (caught instanceof TypeError) return true;
  const message = caught instanceof Error ? caught.message : String(caught);
  return /failed to fetch|network|timed out|timeout|dns|connection|offline/iu.test(
    message,
  );
}

const CODE_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: "This device session is no longer authorized.",
  FORBIDDEN: "Keep did not allow this request.",
  PASSWORDS_DISABLED: "Keep Passwords is not enabled on this server.",
  PROMPTS_DISABLED: "Keep Prompts is not enabled on this server.",
  AUTHENTICATOR_DISABLED: "Keep Authenticator is not enabled on this server.",
  API_KEYS_DISABLED: "Keep API Keys is not enabled on this server.",
  CLIPBOARD_DISABLED: "Keep Clipboard is not enabled on this server.",
  PASSWORD_VERSION_CONFLICT:
    "This password changed on another device. Refresh and try again.",
  PROMPT_VERSION_CONFLICT:
    "This prompt changed on another device. Refresh and try again.",
  AUTHENTICATOR_VERSION_CONFLICT:
    "This account changed on another device. Refresh and try again.",
  API_KEY_VERSION_CONFLICT:
    "This API key changed on another device. Refresh and try again.",
  PASSWORD_ITEM_NOT_FOUND: "That password no longer exists.",
  PROMPT_ITEM_NOT_FOUND: "That prompt no longer exists.",
  AUTHENTICATOR_ITEM_NOT_FOUND: "That authenticator account no longer exists.",
  API_KEY_ITEM_NOT_FOUND: "That API key no longer exists.",
  CLIPBOARD_ITEM_NOT_FOUND: "That clipboard item is no longer available.",
  CLIPBOARD_PAYLOAD_TOO_LARGE:
    "That text is larger than Keep Clipboard accepts.",
  CLIPBOARD_PINNED_LIMIT: "The pinned-item limit has been reached.",
  FIRESTORE_UNAVAILABLE: "Keep storage is temporarily unavailable.",
  VAULT_LOCKED: "Unlock the vault first.",
  EMAIL_NOT_VERIFIED: "Verify your email on the Keep website first.",
  DEVICE_AUTHORIZATION_EXPIRED:
    "The pairing request expired. Start pairing again.",
  DEVICE_SESSION_REVOKED:
    "This device was revoked. Pair it again from the website.",
  INVALID_REQUEST: "Keep rejected the request.",
  INTERNAL_ERROR: "Keep hit an unexpected error.",
};

export function describeError(caught: unknown, fallback: string): string {
  if (caught instanceof KeepApiError) {
    return CODE_MESSAGES[caught.error.code] ?? caught.error.message ?? fallback;
  }
  if (isNetworkError(caught)) {
    return "You're offline, or Keep can't be reached right now.";
  }
  if (caught instanceof Error && caught.message) {
    if (/incorrect|passphrase/iu.test(caught.message)) {
      return "That passphrase didn't unlock the vault.";
    }
    if (/recovery/iu.test(caught.message)) {
      return "That recovery key didn't unlock the vault.";
    }
    return caught.message;
  }
  return fallback;
}

export function errorCode(caught: unknown): string | null {
  return caught instanceof KeepApiError ? caught.error.code : null;
}
