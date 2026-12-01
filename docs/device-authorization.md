# Device authorization

Keep external clients use a browser-approved authorization flow rather than
collecting Firebase passwords, MFA codes, vault passphrases, or browser
cookies.

## Flow

1. The client generates a high-entropy PKCE verifier and SHA-256 challenge.
2. It creates a short-lived device authorization.
3. Keep returns a verification URL and human-readable code.
4. The browser signs the user in and displays the requested scopes.
5. The user explicitly approves the device.
6. The client exchanges the verifier once for a random device access token.
7. Only a SHA-256 token hash is indexed in Redis.
8. The raw token is stored in VS Code SecretStorage.

Authorizations expire after `DEVICE_AUTHORIZATION_TTL_SECONDS`. Device sessions
expire after `DEVICE_SESSION_MAX_AGE_SECONDS` and can be revoked immediately
from Settings.

## Redis keys

- `keep:v1:device-authorization:{authorizationId}`
- `keep:v1:device-user-code:{userCode}`
- `keep:v1:device-session:{sessionId}`
- `keep:v1:device-token:{tokenHash}`
- `keep:v1:user:{userId}:device-sessions`

## Scopes

The contract currently allows these device scopes (at most 12 per request):

- `projects:read`, `environments:read`, `variables:read`, `variables:write`
- `clipboard:read`, `clipboard:write`, `clipboard:receive`
- `passwords:read`, `passwords:write`
- `authenticator:read`, `authenticator:write`
- `prompts:read`, `prompts:write`

The VS Code extension requests the project/environment/variable scopes it needs.
Keep for Android requests `environments:read` (for vault status), the clipboard
scopes, and all read/write scopes for passwords, authenticator codes and prompts.
`GET /api/v1/device/vault-key` is bound to the device session and needs no
additional scope; revoking the session removes the wrapped-key record.
