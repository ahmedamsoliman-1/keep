"use client";

import { KeepClient } from "@keephq/api-client";
import type { PromptItemDto } from "@keephq/api-contract";
import {
  Copy,
  Lock,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { toast } from "sonner";

import { ActionDialog, ConfirmDialog } from "@/components/ui/action-dialog";
import {
  decryptPromptEntry,
  emptyPromptEntry,
  encryptPromptEntry,
  type PromptEntry,
} from "@/lib/prompt-entry";
import { getUserFacingError } from "@/lib/user-errors";
import {
  getActiveVaultKey,
  getVaultKeyState,
  lockedVaultKeyState,
  subscribeToVaultKey,
} from "@/lib/vault-key-store";

const client = new KeepClient({ baseUrl: "" });

interface Row {
  dto: PromptItemDto;
  entry: PromptEntry;
}

function byUpdatedDesc(a: Row, b: Row) {
  return b.dto.updatedAt.localeCompare(a.dto.updatedAt);
}

function parseTags(value: string) {
  return value
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

export function PromptWorkspace() {
  const vaultState = useSyncExternalStore(
    subscribeToVaultKey,
    getVaultKeyState,
    () => lockedVaultKeyState,
  );
  const unlocked = vaultState.unlocked && Boolean(vaultState.vaultId);

  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<PromptEntry>(emptyPromptEntry());
  const [tagsInput, setTagsInput] = useState("");
  const [pending, setPending] = useState(false);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [deletePending, setDeletePending] = useState(false);

  const load = useCallback(async () => {
    const vaultId = getVaultKeyState().vaultId;
    const vaultKey = vaultId ? getActiveVaultKey(vaultId) : null;
    if (!vaultId || !vaultKey) return;
    setLoading(true);
    try {
      const { items } = await client.prompts.list();
      const decrypted = await Promise.all(
        items.map(async (dto) => ({
          dto,
          entry: await decryptPromptEntry(vaultKey, dto),
        })),
      );
      setRows(decrypted.sort(byUpdatedDesc));
    } catch (caught) {
      toast.error(getUserFacingError(caught, "Prompts could not be loaded."));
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
    }
  }, [unlocked, load]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter(({ entry }) =>
      [entry.title, entry.body, entry.tags.join(" ")]
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }, [rows, search]);

  function openCreate() {
    setEditingId(null);
    setForm(emptyPromptEntry());
    setTagsInput("");
    setFormOpen(true);
  }

  function openEdit(row: Row) {
    setEditingId(row.dto.id);
    setForm({ ...row.entry });
    setTagsInput(row.entry.tags.join(", "));
    setFormOpen(true);
  }

  async function copyBody(row: Row) {
    if (!row.entry.body) {
      toast.warning("Nothing to copy.");
      return;
    }
    try {
      await navigator.clipboard.writeText(row.entry.body);
      toast.success("Prompt copied");
    } catch {
      toast.error("The prompt could not be copied.");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = form.title.trim();
    const body = form.body;
    if (!title) {
      toast.warning("A title is required.");
      return;
    }
    if (!body.trim()) {
      toast.warning("The prompt body is required.");
      return;
    }
    const vaultId = getVaultKeyState().vaultId;
    const vaultKey = vaultId ? getActiveVaultKey(vaultId) : null;
    if (!vaultId || !vaultKey) {
      toast.warning("Unlock the vault before saving prompts.");
      return;
    }
    setPending(true);
    try {
      const entry: PromptEntry = { title, body, tags: parseTags(tagsInput) };
      if (editingId) {
        const current = rows.find((row) => row.dto.id === editingId);
        if (!current) throw new Error("Prompt no longer exists.");
        const { encryptedData, encryptionIv } = await encryptPromptEntry(
          vaultKey,
          vaultId,
          editingId,
          entry,
        );
        const result = await client.prompts.update(editingId, {
          encryptedData,
          encryptionIv,
          encryptionVersion: 1,
          expectedVersion: current.dto.version,
        });
        setRows((rowsNow) =>
          rowsNow
            .map((row) =>
              row.dto.id === editingId ? { dto: result.item, entry } : row,
            )
            .sort(byUpdatedDesc),
        );
        toast.success("Prompt updated");
      } else {
        const id = crypto.randomUUID();
        const { encryptedData, encryptionIv } = await encryptPromptEntry(
          vaultKey,
          vaultId,
          id,
          entry,
        );
        const result = await client.prompts.create({
          id,
          encryptedData,
          encryptionIv,
          encryptionVersion: 1,
        });
        setRows((rowsNow) =>
          [{ dto: result.item, entry }, ...rowsNow].sort(byUpdatedDesc),
        );
        toast.success("Prompt encrypted and saved");
      }
      setFormOpen(false);
    } catch (caught) {
      toast.error(getUserFacingError(caught, "The prompt could not be saved."));
    } finally {
      vaultKey.fill(0);
      setPending(false);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setDeletePending(true);
    try {
      await client.prompts.delete(deleting.dto.id, deleting.dto.version);
      setRows((rowsNow) =>
        rowsNow.filter((row) => row.dto.id !== deleting.dto.id),
      );
      toast.success("Prompt deleted");
      setDeleting(null);
    } catch (caught) {
      toast.error(
        getUserFacingError(caught, "The prompt could not be deleted."),
      );
    } finally {
      setDeletePending(false);
    }
  }

  if (!unlocked) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border bg-[var(--surface)] p-12 text-center">
        <span className="flex size-12 items-center justify-center rounded-2xl bg-indigo-500/10 text-indigo-600">
          <Lock className="size-6" />
        </span>
        <h2 className="text-lg font-semibold">Your vault is locked</h2>
        <p className="max-w-sm text-sm text-[var(--muted)]">
          Prompts are end-to-end encrypted. Unlock the vault from the header to
          view, add, and copy them. Keep never sees your prompts.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]" />
          <input
            className="w-full rounded-xl border bg-[var(--surface)] py-2.5 pl-9 pr-3 text-sm outline-none focus:border-indigo-500"
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search title, body, or tag"
            value={search}
          />
        </div>
        <button
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-500"
          onClick={openCreate}
          type="button"
        >
          <Plus className="size-4" />
          Add prompt
        </button>
      </div>

      {loading ? (
        <p className="text-sm text-[var(--muted)]">Decrypting your vault…</p>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border bg-[var(--surface)] p-12 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-indigo-500/10 text-indigo-600">
            <Sparkles className="size-6" />
          </span>
          <h2 className="text-lg font-semibold">
            {rows.length === 0 ? "No prompts yet" : "No matches"}
          </h2>
          <p className="max-w-sm text-sm text-[var(--muted)]">
            {rows.length === 0
              ? "Save your first reusable prompt to keep it one copy away."
              : "Try a different search."}
          </p>
          {rows.length === 0 ? (
            <button
              className="mt-1 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-500"
              onClick={openCreate}
              type="button"
            >
              <Plus className="size-4" />
              Add prompt
            </button>
          ) : null}
        </div>
      ) : (
        <ul className="space-y-2">
          {filtered.map((row) => (
            <li
              className="flex flex-col gap-3 rounded-xl border bg-[var(--surface)] p-4 sm:flex-row sm:items-center sm:justify-between"
              key={row.dto.id}
            >
              <div className="min-w-0">
                <p className="truncate font-medium">
                  {row.entry.title || "Untitled"}
                </p>
                <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-sm text-[var(--muted)]">
                  {row.entry.body || "—"}
                </p>
                {row.entry.tags.length > 0 ? (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {row.entry.tags.map((tag) => (
                      <span
                        className="rounded-full bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-600"
                        key={tag}
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <IconButton
                  label="Copy prompt"
                  onClick={() => void copyBody(row)}
                >
                  <Copy className="size-4" />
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
            </li>
          ))}
        </ul>
      )}

      <ActionDialog
        onOpenChange={setFormOpen}
        open={formOpen}
        title={editingId ? "Edit prompt" : "Add prompt"}
      >
        <form className="space-y-4" onSubmit={(event) => void submit(event)}>
          <Field
            label="Title"
            onChange={(value) => setForm((f) => ({ ...f, title: value }))}
            placeholder="Code review checklist"
            required
            value={form.title}
          />
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Prompt</span>
            <textarea
              className="min-h-40 w-full rounded-xl border bg-[var(--surface)] px-3 py-2.5 font-mono text-sm outline-none focus:border-indigo-500"
              onChange={(event) =>
                setForm((f) => ({ ...f, body: event.target.value }))
              }
              placeholder="Review the following diff and…"
              value={form.body}
            />
          </label>
          <Field
            label="Tags (comma separated)"
            onChange={setTagsInput}
            placeholder="review, ai, writing"
            value={tagsInput}
          />
          <div className="flex justify-end gap-3 pt-1">
            <button
              className="rounded-xl border px-4 py-2.5 text-sm font-medium hover:bg-[var(--surface-hover)]"
              onClick={() => setFormOpen(false)}
              type="button"
            >
              Cancel
            </button>
            <button
              className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              disabled={pending}
              type="submit"
            >
              {pending ? "Saving…" : editingId ? "Save changes" : "Save prompt"}
            </button>
          </div>
        </form>
      </ActionDialog>

      <ConfirmDialog
        confirmLabel="Delete"
        description={`Delete "${deleting?.entry.title || "this prompt"}"? This cannot be undone.`}
        destructive
        onConfirm={() => void confirmDelete()}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        open={deleting !== null}
        pending={deletePending}
        title="Delete prompt"
      />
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
      className={`flex size-9 items-center justify-center rounded-lg text-[var(--muted)] transition hover:bg-[var(--surface-hover)] ${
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
        className="w-full rounded-xl border bg-[var(--surface)] px-3 py-2.5 text-sm outline-none focus:border-indigo-500"
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        required={required}
        value={value}
      />
    </label>
  );
}
