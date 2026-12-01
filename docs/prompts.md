# Keep Prompts

Keep Prompts is a personal library of reusable prompts inside Keep. It exists so
prompts you reuse across tools and sessions have one encrypted, searchable home:
save a prompt once, then edit and copy it whenever it is needed.

## Product boundary

- Keep Prompts stores reusable prompt text for third-party tools and workflows.
- It is not an AI integration: Keep does not execute prompts or call models.
- It reuses the Keep vault, device-authorization flow, API contracts, and
  repository patterns already established by Passwords and Authenticator.

## Security model

- Each prompt (title, body, tags) is encrypted client-side as one opaque blob
  with the existing vault key, using AES-GCM with AAD bound to the vault and
  item identity under a `keep:prompt:v1` label. The server stores ciphertext
  only.
- Search and sorting happen in the browser after the vault is unlocked; the
  server never sees prompt content.
- Per-item versions provide optimistic concurrency across devices
  (`PROMPT_VERSION_CONFLICT` on stale writes).

## Web surface

- Feature flag: `NEXT_PUBLIC_KEEP_PROMPTS_ENABLED` (default `false`). The flag
  drives navigation, the `/app/prompts` page, and `/api/v1/prompts`.
- The workspace supports add, edit, delete, tag, search, and one-click copy of
  the prompt body. It requires an unlocked vault, like Passwords.

## Android surface

Keep for Android (v0.2.0) mirrors the web workspace: search by title, body or
tag, open a prompt, copy its body, and add, edit or delete prompts. Decryption
and search happen on the phone after the shared vault is unlocked.

## API

- `GET /api/v1/prompts` — list encrypted prompt items.
- `POST /api/v1/prompts` — create an encrypted prompt item.
- `PATCH /api/v1/prompts/:promptId` — update with `expectedVersion`.
- `DELETE /api/v1/prompts/:promptId` — delete with `expectedVersion`.
- Device scopes: `prompts:read`, `prompts:write`.

## Storage

- Redis vault state keeps a `prompts` map beside `passwords` and
  `authenticators`; vaults created before prompts existed read it as an empty
  collection.
- The Firestore-backed route re-exports the same repository implementation,
  matching the password and authenticator repositories.

## Roadmap

- Import/export prompts as JSON for backup and sharing between vaults.
- Ordering, favorites, and folders above tags.
- Native-client reach on the shared vault + device-auth stack.
