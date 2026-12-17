"use client";

import { KeepClient } from "@keephq/api-client";
import type { FileSecretItemDto } from "@keephq/api-contract";
import {
  Copy,
  Download,
  Eye,
  EyeOff,
  FileLock,
  Lock,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { toast } from "sonner";

import { ActionDialog, ConfirmDialog } from "@/components/ui/action-dialog";
import {
  decryptFileSecretEntry,
  emptyFileSecretEntry,
  encryptFileSecretEntry,
  entryToBlob,
  FileSecretTooLargeError,
  fileSecretSizeBytes,
  formatBytes,
  MAX_FILE_SECRET_BYTES,
  readFileToEntry,
  suggestEntryName,
  type FileSecretEntry,
  type FileSecretEncoding,
} from "@/lib/file-secret-entry";
import { getUserFacingError } from "@/lib/user-errors";
import {
  getActiveVaultKey,
  getVaultKeyState,
  lockedVaultKeyState,
  subscribeToVaultKey,
} from "@/lib/vault-key-store";

const client = new KeepClient({ baseUrl: "" });

interface Row {
  dto: FileSecretItemDto;
  entry: FileSecretEntry;
}

type Filter = "all" | "text" | "binary";

const filters: Array<{ value: Filter; label: string }> = [
  { value: "all", label: "All files" },
  { value: "text", label: "Text" },
  { value: "binary", label: "Binary" },
];

function parseTags(value: string) {
  return value
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function encodingLabel(encoding: FileSecretEncoding) {
  return encoding === "base64" ? "Binary (base64)" : "Text (UTF-8)";
}

const encodingBadgeStyles: Record<FileSecretEncoding, string> = {
  utf8: "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  base64: "border-sky-500/20 bg-sky-500/10 text-sky-700 dark:text-sky-300",
};

export function FileSecretWorkspace() {
  const vaultState = useSyncExternalStore(
    subscribeToVaultKey,
    getVaultKeyState,
    () => lockedVaultKeyState,
  );
  const unlocked = vaultState.unlocked && Boolean(vaultState.vaultId);

  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FileSecretEntry>(emptyFileSecretEntry());
  const [tagsInput, setTagsInput] = useState("");
  const [pending, setPending] = useState(false);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [revealed, setRevealed] = useState<Set<string>>(() => new Set());
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    const vaultId = getVaultKeyState().vaultId;
    const vaultKey = vaultId ? getActiveVaultKey(vaultId) : null;
    if (!vaultId || !vaultKey) return;
    setLoading(true);
    try {
      const { items } = await client.fileSecrets.list();
      const decrypted = await Promise.all(
        items.map(async (dto) => ({
          dto,
          entry: await decryptFileSecretEntry(vaultKey, dto),
        })),
      );
      setRows(decrypted);
    } catch (caught) {
      toast.error(
        getUserFacingError(caught, "File secrets could not be loaded."),
      );
    } finally {
      vaultKey.fill(0);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (unlocked) {
      void load();
    } else {
      setRows([]);
      setRevealed(new Set());
    }
  }, [unlocked, load]);

  const counts = useMemo(() => {
    const result = { total: rows.length, binary: 0, bytes: 0 };
    for (const row of rows) {
      if (row.entry.encoding === "base64") result.binary += 1;
      result.bytes += fileSecretSizeBytes(row.entry);
    }
    return result;
  }, [rows]);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return rows
      .filter(({ entry }) => {
        if (filter === "text" && entry.encoding !== "utf8") return false;
        if (filter === "binary" && entry.encoding !== "base64") return false;
        if (!query) return true;
        return [entry.name, entry.fileName, entry.notes, entry.tags.join(" ")]
          .join(" ")
          .toLowerCase()
          .includes(query);
      })
      .sort((a, b) => a.entry.name.localeCompare(b.entry.name));
  }, [rows, search, filter]);

  function openCreate() {
    setEditingId(null);
    setForm(emptyFileSecretEntry());
    setTagsInput("");
    setFormOpen(true);
  }

  function openEdit(row: Row) {
    setEditingId(row.dto.id);
    setForm({ ...row.entry });
    setTagsInput(row.entry.tags.join(", "));
    setFormOpen(true);
  }

  function toggleReveal(id: string) {
    setRevealed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function acceptFile(file: File | null | undefined) {
    if (!file) return;
    try {
      const picked = await readFileToEntry(file);
      setForm((current) => ({
        ...current,
        ...picked,
        name:
          current.name.trim() || editingId
            ? current.name
            : suggestEntryName(picked.fileName),
      }));
    } catch (caught) {
      toast.error(
        caught instanceof FileSecretTooLargeError
          ? caught.message
          : "The file could not be read.",
      );
    }
  }

  async function copyValue(value: string, label: string) {
    if (!value) {
      toast.warning(`No ${label} to copy.`);
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied`);
    } catch {
      toast.error(`The ${label} could not be copied.`);
    }
  }

  function downloadEntry(entry: FileSecretEntry) {
    try {
      const blob = entryToBlob(entry);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = entry.fileName || "secret.file";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast.success(`${entry.fileName || "File"} downloaded`);
    } catch {
      toast.error("The file could not be downloaded.");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = form.name.trim();
    const fileName = form.fileName.trim();
    if (!name) {
      toast.warning("A name is required.");
      return;
    }
    if (!fileName) {
      toast.warning("The original file name is required.");
      return;
    }
    if (fileSecretSizeBytes(form) > MAX_FILE_SECRET_BYTES) {
      toast.error(
        `The file is larger than ${formatBytes(MAX_FILE_SECRET_BYTES)}.`,
      );
      return;
    }
    const vaultId = getVaultKeyState().vaultId;
    const vaultKey = vaultId ? getActiveVaultKey(vaultId) : null;
    if (!vaultId || !vaultKey) {
      toast.warning("Unlock the vault before saving file secrets.");
      return;
    }
    setPending(true);
    try {
      const entry: FileSecretEntry = {
        name,
        fileName,
        encoding: form.encoding,
        content: form.content,
        notes: form.notes,
        tags: parseTags(tagsInput),
      };
      if (editingId) {
        const current = rows.find((row) => row.dto.id === editingId);
        if (!current) throw new Error("File secret no longer exists.");
        const { encryptedData, encryptionIv } = await encryptFileSecretEntry(
          vaultKey,
          vaultId,
          editingId,
          entry,
        );
        const result = await client.fileSecrets.update(editingId, {
          encryptedData,
          encryptionIv,
          encryptionVersion: 1,
          expectedVersion: current.dto.version,
        });
        setRows((rowsNow) =>
          rowsNow.map((row) =>
            row.dto.id === editingId ? { dto: result.item, entry } : row,
          ),
        );
        toast.success("File secret updated");
      } else {
        const id = crypto.randomUUID();
        const { encryptedData, encryptionIv } = await encryptFileSecretEntry(
          vaultKey,
          vaultId,
          id,
          entry,
        );
        const result = await client.fileSecrets.create({
          id,
          encryptedData,
          encryptionIv,
          encryptionVersion: 1,
        });
        setRows((rowsNow) => [{ dto: result.item, entry }, ...rowsNow]);
        toast.success("File encrypted and saved");
      }
      setFormOpen(false);
    } catch (caught) {
      toast.error(
        getUserFacingError(caught, "The file secret could not be saved."),
      );
    } finally {
      vaultKey.fill(0);
      setPending(false);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setDeletePending(true);
    try {
      await client.fileSecrets.delete(deleting.dto.id, deleting.dto.version);
      setRows((rowsNow) =>
        rowsNow.filter((row) => row.dto.id !== deleting.dto.id),
      );
      toast.success("File secret deleted");
      setDeleting(null);
    } catch (caught) {
      toast.error(
        getUserFacingError(caught, "The file secret could not be deleted."),
      );
    } finally {
      setDeletePending(false);
    }
  }

  if (!unlocked) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border bg-[var(--surface)] p-12 text-center">
        <span className="flex size-12 items-center justify-center rounded-2xl bg-violet-500/10 text-violet-600">
          <Lock className="size-6" />
        </span>
        <h2 className="text-lg font-semibold">Your vault is locked</h2>
        <p className="max-w-sm text-sm text-[var(--muted)]">
          File secrets are end-to-end encrypted. Unlock the vault from the
          header to view, download and manage them. Keep never sees your files.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-3xl border bg-[var(--surface)] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-violet-500/20 bg-violet-500/10 px-3 py-1 text-xs font-medium text-violet-700 dark:text-violet-300">
              <ShieldCheck className="size-3.5" />
              Encrypted on this device
            </div>
            <h2 className="mt-4 text-2xl font-semibold tracking-tight">
              Keep File Secrets
            </h2>
            <p className="mt-3 text-sm leading-6 text-[var(--muted)]">
              Service-account JSON, certificates, keystores, license blobs — any
              file in any format — encrypted whole before it reaches Keep. Text
              files stay readable; binary files download byte-for-byte.
            </p>
          </div>
          <button
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-violet-500"
            onClick={openCreate}
            type="button"
          >
            <Plus className="size-4" />
            Add file secret
          </button>
        </div>
        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          <Stat label="Files stored" value={String(counts.total)} />
          <Stat label="Total size" value={formatBytes(counts.bytes)} />
          <Stat label="Binary files" value={String(counts.binary)} />
        </div>
      </section>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-xs">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]" />
          <input
            className="w-full rounded-xl border bg-[var(--surface)] py-2.5 pl-9 pr-3 text-sm outline-none focus:border-violet-500"
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search name, file, notes or tag"
            value={search}
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {filters.map((item) => (
            <button
              className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                filter === item.value
                  ? "border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                  : "text-[var(--muted)] hover:bg-[var(--surface-hover)]"
              }`}
              key={item.value}
              onClick={() => setFilter(item.value)}
              type="button"
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-[var(--muted)]">Decrypting your files…</p>
      ) : visible.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border bg-[var(--surface)] p-12 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-violet-500/10 text-violet-600">
            <FileLock className="size-6" />
          </span>
          <h2 className="text-lg font-semibold">
            {rows.length === 0 ? "No file secrets yet" : "No matching files"}
          </h2>
          <p className="max-w-sm text-sm text-[var(--muted)]">
            {rows.length === 0
              ? "Store your first service-account file, certificate or keystore so it is encrypted at rest and available when you need it."
              : "Try another search or filter."}
          </p>
          {rows.length === 0 ? (
            <button
              className="mt-1 inline-flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-violet-500"
              onClick={openCreate}
              type="button"
            >
              <Plus className="size-4" />
              Add file secret
            </button>
          ) : null}
        </div>
      ) : (
        <ul className="grid gap-3 xl:grid-cols-2">
          {visible.map((row) => {
            const isRevealed = revealed.has(row.dto.id);
            const size = fileSecretSizeBytes(row.entry);
            return (
              <li
                className="rounded-2xl border bg-[var(--surface)] p-5"
                key={row.dto.id}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl bg-violet-500/10 text-violet-600">
                      <FileLock className="size-4.5" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{row.entry.name}</p>
                      <p className="mt-0.5 truncate font-mono text-xs text-[var(--muted)]">
                        {row.entry.fileName} · {formatBytes(size)}
                      </p>
                      <span
                        className={`mt-1.5 inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${encodingBadgeStyles[row.entry.encoding]}`}
                      >
                        {encodingLabel(row.entry.encoding)}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <IconButton
                      label="Download file"
                      onClick={() => downloadEntry(row.entry)}
                    >
                      <Download className="size-4" />
                    </IconButton>
                    <IconButton label="Edit" onClick={() => openEdit(row)}>
                      <Pencil className="size-4" />
                    </IconButton>
                    <IconButton
                      danger
                      label="Delete"
                      onClick={() => setDeleting(row)}
                    >
                      <Trash2 className="size-4" />
                    </IconButton>
                  </div>
                </div>

                <div className="bg-[var(--app-background)]/50 mt-4 flex items-center gap-2 rounded-xl border px-3 py-2">
                  <code className="min-w-0 flex-1 truncate font-mono text-sm">
                    {row.entry.encoding === "base64"
                      ? `${row.entry.fileName} · binary — download to use`
                      : isRevealed
                        ? row.entry.fileName
                        : "••••••• encrypted file •••••••"}
                  </code>
                  {row.entry.encoding === "utf8" ? (
                    <>
                      <IconButton
                        label={isRevealed ? "Hide content" : "Reveal content"}
                        onClick={() => toggleReveal(row.dto.id)}
                      >
                        {isRevealed ? (
                          <EyeOff className="size-4" />
                        ) : (
                          <Eye className="size-4" />
                        )}
                      </IconButton>
                      <IconButton
                        label="Copy content"
                        onClick={() =>
                          void copyValue(row.entry.content, "File content")
                        }
                      >
                        <Copy className="size-4" />
                      </IconButton>
                    </>
                  ) : (
                    <IconButton
                      label="Download file"
                      onClick={() => downloadEntry(row.entry)}
                    >
                      <Download className="size-4" />
                    </IconButton>
                  )}
                </div>

                {row.entry.encoding === "utf8" && isRevealed ? (
                  <pre className="bg-[var(--app-background)]/60 mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-xl border p-3 font-mono text-xs">
                    {row.entry.content || "(empty file)"}
                  </pre>
                ) : null}

                {row.entry.notes ? (
                  <p className="mt-3 line-clamp-2 whitespace-pre-wrap text-sm text-[var(--muted)]">
                    {row.entry.notes}
                  </p>
                ) : null}

                {row.entry.tags.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {row.entry.tags.map((tag) => (
                      <span
                        className="rounded-full bg-violet-500/10 px-2 py-0.5 text-[11px] font-medium text-violet-700 dark:text-violet-300"
                        key={tag}
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <ActionDialog
        description="The file, its name, notes and tags are encrypted in your browser before they reach Keep."
        onOpenChange={setFormOpen}
        open={formOpen}
        size="xl"
        title={editingId ? "Edit file secret" : "Add file secret"}
      >
        <form className="space-y-4" onSubmit={(event) => void submit(event)}>
          <div
            className={`rounded-2xl border-2 border-dashed p-4 text-center transition ${
              dragActive
                ? "border-violet-500 bg-violet-500/5"
                : "border-[var(--border)]"
            }`}
            onDragEnter={(event) => {
              event.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              setDragActive(false);
              void acceptFile(event.dataTransfer.files?.[0]);
            }}
          >
            <input
              className="hidden"
              onChange={(event) => {
                void acceptFile(event.target.files?.[0]);
                event.target.value = "";
              }}
              ref={fileInputRef}
              type="file"
            />
            <div className="flex flex-col items-center gap-2">
              <span className="flex size-10 items-center justify-center rounded-xl bg-violet-500/10 text-violet-600">
                <Upload className="size-4.5" />
              </span>
              {form.fileName ? (
                <p className="text-sm">
                  <span className="font-mono">{form.fileName}</span>
                  <span className="text-[var(--muted)]">
                    {" "}
                    · {formatBytes(fileSecretSizeBytes(form))} ·{" "}
                    {encodingLabel(form.encoding)}
                  </span>
                </p>
              ) : (
                <p className="text-sm text-[var(--muted)]">
                  Drop a file here, or choose one (any format, up to{" "}
                  {formatBytes(MAX_FILE_SECRET_BYTES)}).
                </p>
              )}
              <button
                className="rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-[var(--surface-hover)]"
                onClick={() => fileInputRef.current?.click()}
                type="button"
              >
                Choose file
              </button>
            </div>
          </div>

          {form.encoding === "utf8" ? (
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">
                File content{" "}
                <span className="font-normal text-[var(--muted)]">
                  (paste or edit text; leave the upload above for binary files)
                </span>
              </span>
              <textarea
                className="min-h-40 w-full rounded-xl border bg-[var(--surface)] px-3 py-2.5 font-mono text-sm outline-none focus:border-violet-500"
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    encoding: "utf8",
                    content: event.target.value,
                  }))
                }
                placeholder={'{\n  "type": "service_account",\n  …\n}'}
                spellCheck={false}
                value={form.content}
              />
            </label>
          ) : (
            <div className="flex items-center justify-between gap-3 rounded-xl border bg-[var(--surface)] px-3 py-2.5">
              <p className="text-xs text-[var(--muted)]">
                Binary file stored as base64. Choose a new file above to replace
                it.
              </p>
              <button
                className="shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-[var(--surface-hover)]"
                onClick={() =>
                  setForm((current) => ({
                    ...current,
                    encoding: "utf8",
                    content: "",
                  }))
                }
                type="button"
              >
                Enter text instead
              </button>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Name"
              onChange={(value) => setForm((f) => ({ ...f, name: value }))}
              placeholder="GCP billing service account"
              required
              value={form.name}
            />
            <Field
              label="File name"
              onChange={(value) => setForm((f) => ({ ...f, fileName: value }))}
              placeholder="billing-sa.json"
              required
              value={form.fileName}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Tags (comma separated)"
              onChange={setTagsInput}
              placeholder="gcp, billing"
              value={tagsInput}
            />
            <div className="flex items-end">
              <p className="text-xs text-[var(--muted)]">
                Everything here — the file and its metadata — is encrypted with
                your vault key before upload.
              </p>
            </div>
          </div>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Notes</span>
            <textarea
              className="min-h-24 w-full rounded-xl border bg-[var(--surface)] px-3 py-2.5 text-sm outline-none focus:border-violet-500"
              onChange={(event) =>
                setForm((f) => ({ ...f, notes: event.target.value }))
              }
              placeholder="Used by the nightly billing export. Rotate with the service account."
              value={form.notes}
            />
          </label>
          <div className="flex justify-end gap-3 pt-1">
            <button
              className="rounded-xl border px-4 py-2.5 text-sm font-medium hover:bg-[var(--surface-hover)]"
              onClick={() => setFormOpen(false)}
              type="button"
            >
              Cancel
            </button>
            <button
              className="rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-violet-500 disabled:opacity-50"
              disabled={pending}
              type="submit"
            >
              {pending
                ? "Saving…"
                : editingId
                  ? "Save changes"
                  : "Save file secret"}
            </button>
          </div>
        </form>
      </ActionDialog>

      <ConfirmDialog
        confirmLabel="Delete"
        description={`Delete "${deleting?.entry.name || "this file secret"}"? This cannot be undone.`}
        destructive
        onConfirm={() => void confirmDelete()}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        open={deleting !== null}
        pending={deletePending}
        title="Delete file secret"
      />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-[var(--app-background)]/40 rounded-2xl border px-4 py-3">
      <p className="text-xs font-medium uppercase tracking-wide text-[var(--muted)]">
        {label}
      </p>
      <p className="mt-1 font-mono text-2xl font-semibold">{value}</p>
    </div>
  );
}

function IconButton({
  children,
  label,
  onClick,
  danger = false,
}: {
  children: React.ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      aria-label={label}
      className={`flex size-9 shrink-0 items-center justify-center rounded-lg text-[var(--muted)] transition hover:bg-[var(--surface-hover)] ${
        danger ? "hover:text-red-600" : "hover:text-[var(--foreground)]"
      }`}
      onClick={onClick}
      title={label}
      type="button"
    >
      {children}
    </button>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      <input
        className="w-full rounded-xl border bg-[var(--surface)] px-3 py-2.5 text-sm outline-none focus:border-violet-500"
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        required={required}
        value={value}
      />
    </label>
  );
}
