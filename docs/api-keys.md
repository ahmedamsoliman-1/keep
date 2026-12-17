# Keep API Keys

Keep API Keys is a personal register of the API keys a developer collects across
services (payment providers, model vendors, cloud consoles, CI tokens). It is a
seventh product area alongside Secrets, Passwords, Authenticator, Prompts and
Clipboard, and exists so keys have one encrypted, searchable home with an
optional expiry date instead of scattered `.env` files and browser notes.

## Security model

API keys reuse the existing zero-knowledge vault. There is **no server-side
key**: each entry is encrypted client-side with the per-user vault key, and the
server only ever stores and returns ciphertext.

- The **whole entry** — name, key, expiry date, notes, tags — is encrypted as
  one opaque blob (`@keephq/crypto` `encryptApiKeyItem` / `decryptApiKeyItem`,
  AES-256-GCM). The server learns nothing, not even which services the user
  holds keys for.
- AAD binds each ciphertext to `vaultId + itemId` under a fresh `keep:apikey`
  label (see `packages/crypto/src/protocol/payload.ts`), so API-key ciphertext
  cannot be replayed as a password, prompt or authenticator item.
- Search, filtering and expiry math happen in the browser after the vault is
  unlocked. The page shows a locked state until the vault is unlocked from the
  header control.
- Personal only; no team sharing in this phase.

## Data model

The server stores one opaque record per entry (`ApiKeyItemDto`):

```
id, vaultId, version, encryptedData, encryptionIv, encryptionVersion,
createdAt, updatedAt
```

`version` gives per-item optimistic concurrency across devices. Entries live in
the existing vault state under the retained `envault:v1` Redis namespace
(`RedisApiKeyRepository`, same atomic `mutate` helper as the other vault item
types).

The decrypted entry shape (`ApiKeyEntry`):

```
name        string            e.g. "Stripe production"
key         string            the secret value, required
expiresAt   string | null     optional expiry, stored as YYYY-MM-DD
notes       string            free-form rotation/usage notes
tags        string[]          optional labels
```

## Expiry handling

- `expiresAt` is a plain calendar date (`YYYY-MM-DD`); `null` means "no
  expiry".
- The client derives a status: `active`, `soon` (within 30 days), `expired`
  (before today) or `none`. A key expiring today still counts as `soon`
  ("Expires today"), never `expired`.
- Day math compares UTC calendar days (see `daysUntilExpiry`) so the status does
  not drift with time zones during the day.
- The list sorts expired first, then soonest expiry, then name.

## Architecture (mirrors the Prompts slice)

- `packages/api-contract` — `apiKeyItemDtoSchema`, create/update schemas,
  `apikeys:read` / `apikeys:write` device scopes, `API_KEYS_DISABLED`,
  `API_KEY_ITEM_NOT_FOUND`, `API_KEY_VERSION_CONFLICT`,
  `DUPLICATE_API_KEY` error codes.
- `packages/domain` — `ApiKeyItem` entity + `ApiKeyRepository` interface.
- `packages/redis` — `RedisApiKeyRepository`; the vault state carries an
  `apiKeys` map that older vaults read as an empty collection.
- `packages/firebase` — `repositories/api-key` re-export facade.
- `packages/api-client` — `client.apiKeys.*`.
- `apps/website` — `/api/v1/api-keys[/…]` route handlers, the `/app/api-keys`
  workspace, sidebar entry, and `lib/api-key-entry.ts` for client-side
  encrypt/decrypt plus expiry helpers.
- `apps/keep-desktop/src/mobile` — the Android API Keys screen, reusing the
  same crypto helpers from `@keephq/crypto` and its own thin entry adapter.

## Feature flag

`NEXT_PUBLIC_KEEP_API_KEYS_ENABLED=true` enables the navigation entry, the
`/app/api-keys` route, and the `/api/v1/api-keys/*` API. Disabled by default.

## Web surface

- Workspace with add / edit / delete, reveal, copy, client-side search, tag
  chips, and expiry filter chips (All / Expiring soon / Expired / Active /
  No expiry).
- Header stats: keys stored, expiring soon, expired.
- Masked keys by default (`sk_l••••…5678`); reveal is per-row and session-only.

## Android surface

Keep for Android adds an **API Keys** tab: search by name, note or tag, filter
by expiry, reveal/copy with the standard clipboard auto-clear, and full add /
edit / delete through the shared vault unlock. The device requests the
`apikeys:read` / `apikeys:write` scopes at pairing time; already-paired devices
re-pair (or reconnect) to grant the new scopes.

## API

- `GET /api/v1/api-keys` — list encrypted API-key items.
- `POST /api/v1/api-keys` — create an encrypted API-key item.
- `PATCH /api/v1/api-keys/:itemId` — update with `expectedVersion`.
- `DELETE /api/v1/api-keys/:itemId` — delete with `expectedVersion`.
- Device scopes: `apikeys:read`, `apikeys:write`.

## Roadmap

- Rotation reminders surfaced on the dashboard and via device notifications.
- Key format detection (prefix, length, checksum) with health hints.
- Expiry history so rotation gaps are visible.
- VS Code and desktop reach through the shared device-auth stack.
