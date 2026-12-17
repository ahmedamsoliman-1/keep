# Keep File Secrets

Keep File Secrets is an eighth product area alongside Secrets, Passwords,
Authenticator, Prompts, API Keys and Clipboard. It stores **arbitrary files** —
Google Cloud/ServiceNow service-account JSON, TLS certificates and private keys,
Android keystores, license blobs, exported config dumps — in the same
zero-knowledge vault as passwords and prompts, instead of leaving them scattered
across laptops, chat threads and `~/Downloads`.

## Security model

File secrets reuse the existing zero-knowledge vault. There is **no server-side
key**: each entry is encrypted client-side with the per-user vault key, and the
server only ever stores and returns ciphertext.

- The **whole entry** — display name, original file name, file content,
  encoding hint, notes, tags — is encrypted as one opaque blob
  (`@keephq/crypto` `encryptFileSecretItem` / `decryptFileSecretItem`,
  AES-256-GCM). The server learns nothing, not even file names or formats.
- AAD binds each ciphertext to `vaultId + itemId` under a fresh
  `keep:filesecret` label (see `packages/crypto/src/protocol/payload.ts`), so
  file ciphertext cannot be replayed as a password, prompt, API-key or
  authenticator item.
- Search, filtering and size stats happen in the browser after the vault is
  unlocked. The page shows a locked state until the vault is unlocked from the
  header control.
- Personal only; no team sharing in this phase.

## Arbitrary content and formats

The decrypted entry shape (`FileSecretEntry`, `apps/website/lib/file-secret-entry.ts`):

```
name        string                  display name, e.g. "GCP billing service account"
fileName    string                  original file name, e.g. "billing-sa.json"
encoding    "utf8" | "base64"       how `content` is stored
content     string                  UTF-8 text, or base64 of the raw bytes
notes       string                  free-form rotation/usage notes
tags        string[]                optional labels
```

- Picked files are read as raw bytes. If the whole file decodes **strictly** as
  UTF-8 (BOM preserved), it is stored as readable text; otherwise it is stored
  base64-encoded. Either way, downloads reconstruct the **original bytes**
  exactly, so binary formats (`.p12`, keystore, archives) round-trip.
- The new/edit dialog accepts drag-and-drop or a file picker, and also lets you
  paste text content directly (with a manual file name) for JSON, PEM, `.env`
  and similar formats.
- Downloads use a best-effort MIME type from the extension
  (`mimeTypeForFileName`) and the original file name.
- **Size limit: 1 MB per file** (`MAX_FILE_SECRET_BYTES`). Files above the cap
  are rejected before upload; the API contract caps `encryptedData` at 2,000,000
  characters, which fits a 1 MB file after base64 expansion and JSON envelope
  overhead.

## Data model

The server stores one opaque record per entry (`FileSecretItemDto`):

```
id, vaultId, version, encryptedData, encryptionIv, encryptionVersion,
createdAt, updatedAt
```

`version` gives per-item optimistic concurrency across devices. Entries live in
the existing vault state under the retained `envault:v1` Redis namespace
(`RedisFileSecretRepository`, same atomic `mutate` helper as the other vault
item types). The vault state carries a `fileSecrets` map that older vaults read
as an empty collection.

## Architecture (mirrors the API Keys slice)

- `packages/api-contract` — `fileSecretItemDtoSchema`, create/update/list
  schemas, `filesecrets:read` / `filesecrets:write` device scopes (device-scope
  list 15 → 17, create-authorization cap 15 → 17),
  `FILE_SECRETS_DISABLED`, `FILE_SECRET_ITEM_NOT_FOUND`,
  `FILE_SECRET_VERSION_CONFLICT`, `DUPLICATE_FILE_SECRET`,
  `FILE_SECRET_TOO_LARGE` error codes.
- `packages/domain` — `FileSecretItem` entity + `FileSecretRepository`
  interface.
- `packages/redis` — `RedisFileSecretRepository`; the vault state carries a
  `fileSecrets` map that older vaults read as an empty collection.
- `packages/firebase` — `repositories/file-secret` re-export facade.
- `packages/api-client` — `client.fileSecrets.*`.
- `apps/website` — `/api/v1/file-secrets[/…]` route handlers, the `/app/files`
  workspace, sidebar/mobile/command-palette entries, and
  `lib/file-secret-entry.ts` for client-side encrypt/decrypt, encoding
  detection, size/mime helpers and download blobs.

## Feature flag

`NEXT_PUBLIC_KEEP_FILE_SECRETS_ENABLED=true` enables the navigation entry, the
`/app/files` route, and the `/api/v1/file-secrets/*` API. Disabled by default.

## Web surface

- Workspace with add / edit / delete, file drop or picker plus paste-text entry,
  download, copy (text only), reveal content (text only), client-side search,
  tag chips, and Text / Binary filter chips.
- Header stats: files stored, total size, binary files.
- Text files are masked by default; the row expands a scrollable preview.
  Binary files offer download only.
- Full CRUD with per-item optimistic concurrency (`FILE_SECRET_VERSION_CONFLICT`
  surfaces a "changed on another device" error).

## API

- `GET /api/v1/file-secrets` — list encrypted file-secret items.
- `POST /api/v1/file-secrets` — create an encrypted file-secret item.
- `PATCH /api/v1/file-secrets/:itemId` — update with `expectedVersion`.
- `DELETE /api/v1/file-secrets/:itemId` — delete with `expectedVersion`.
- Device scopes: `filesecrets:read`, `filesecrets:write`.

## Roadmap

- **FS0b — Android File Secrets tab.** Mirror the web workspace on the shared
  vault unlock; extend `DEVICE_SCOPES` and prompt already-paired devices to
  reconnect for the new scopes.
- Larger-file support (chunked or object-store-backed ciphertext) beyond the
  1 MB inline limit.
- Format-aware previews (JSON tree, certificate subject/expiry extraction) and
  certificate-expiry reminders alongside API-key rotation.
- VS Code and desktop reach through the shared device-auth stack.
