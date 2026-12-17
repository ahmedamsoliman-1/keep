export function isEmailVerificationRequired() {
  return process.env.NEXT_PUBLIC_REQUIRE_EMAIL_VERIFICATION === "true";
}

export function isClipboardEnabled() {
  return process.env.NEXT_PUBLIC_KEEP_CLIPBOARD_ENABLED === "true";
}

export function isPasswordsEnabled() {
  return process.env.NEXT_PUBLIC_KEEP_PASSWORDS_ENABLED === "true";
}

export function isAuthenticatorEnabled() {
  return process.env.NEXT_PUBLIC_KEEP_AUTHENTICATOR_ENABLED === "true";
}

export function isPromptsEnabled() {
  return process.env.NEXT_PUBLIC_KEEP_PROMPTS_ENABLED === "true";
}

export function isApiKeysEnabled() {
  return process.env.NEXT_PUBLIC_KEEP_API_KEYS_ENABLED === "true";
}

export function isFileSecretsEnabled() {
  return process.env.NEXT_PUBLIC_KEEP_FILE_SECRETS_ENABLED === "true";
}
