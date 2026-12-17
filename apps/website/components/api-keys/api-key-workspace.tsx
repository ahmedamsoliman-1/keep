"use client";

import { KeepClient } from "@keephq/api-client";
import type { ApiKeyItemDto } from "@keephq/api-contract";
import {
  AlertTriangle,
  CalendarClock,
  Copy,
  Eye,
  EyeOff,
  Key,
  Lock,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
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
  decryptApiKeyEntry,
  emptyApiKeyEntry,
  encryptApiKeyEntry,
  expiryStatus,
  formatExpiry,
  maskKey,
  normalizeExpiryDate,
  type ApiKeyEntry,
  type ApiKeyExpiryStatus,
} from "@/lib/api-key-entry";
import { getUserFacingError } from "@/lib/user-errors";
import {
  getActiveVaultKey,
  getVaultKeyState,
  lockedVaultKeyState,
  subscribeToVaultKey,
} from "@/lib/vault-key-store";

const client = new KeepClient({ baseUrl: "" });

interface Row {
  dto: ApiKeyItemDto;
  entry: ApiKeyEntry;
}

type Filter = "all" | ApiKeyExpiryStatus;

const filters: Array<{ value: Filter; label: string }> = [
  { value: "all", label: "All keys" },
  { value: "soon", label: "Expiring soon" },
  { value: "expired", label: "Expired" },
  { value: "active", label: "Active" },
  { value: "none", label: "No expiry" },
];

function parseTags(value: string) {
  return value
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function expiryRank(status: ApiKeyExpiryStatus) {
  if (status === "expired") return 0;
  if (status === "soon") return 1;
  if (status === "active") return 2;
  return 3;
}

function byExpiryThenName(a: Row, b: Row, now: Date) {
  const rank =
    expiryRank(expiryStatus(a.entry.expiresAt, now)) -
    expiryRank(expiryStatus(b.entry.expiresAt, now));
  if (rank !== 0) return rank;
  return (
    (a.entry.expiresAt ?? "9999-12-31").localeCompare(
      b.entry.expiresAt ?? "9999-12-31",
    ) || a.entry.name.localeCompare(b.entry.name)
  );
}

const badgeStyles: Record<ApiKeyExpiryStatus, string> = {
  expired: "border-red-500/20 bg-red-500/10 text-red-700 dark:text-red-300",
  soon: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  active:
    "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  none: "border-zinc-500/20 bg-zinc-500/10 text-[var(--muted)]",
};

export function ApiKeyWorkspace() {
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
  const [form, setForm] = useState<ApiKeyEntry>(emptyApiKeyEntry());
  const [tagsInput, setTagsInput] = useState("");
  const [pending, setPending] = useState(false);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [revealed, setRevealed] = useState<Set<string>>(() => new Set());

  const now = useMemo(() => new Date(), [rows, formOpen]);

  const load = useCallback(async () => {
    const vaultId = getVaultKeyState().vaultId;
    const vaultKey = vaultId ? getActiveVaultKey(vaultId) : null;
    if (!vaultId || !vaultKey) return;
    setLoading(true);
    try {
      const { items } = await client.apiKeys.list();
      const decrypted = await Promise.all(
        items.map(async (dto) => ({
          dto,
          entry: await decryptApiKeyEntry(vaultKey, dto),
        })),
      );
      setRows(decrypted);
    } catch (caught) {
      toast.error(getUserFacingError(caught, "API keys could not be loaded."));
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
    const result = { total: rows.length, soon: 0, expired: 0 };
    for (const row of rows) {
      const status = expiryStatus(row.entry.expiresAt, now);
      if (status === "soon") result.soon += 1;
      if (status === "expired") result.expired += 1;
    }
    return result;
  }, [rows, now]);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return rows
      .filter(({ entry }) => {
        const status = expiryStatus(entry.expiresAt, now);
        if (filter !== "all" && status !== filter) return false;
        if (!query) return true;
        return [entry.name, entry.notes, entry.tags.join(" ")]
          .join(" ")
          .toLowerCase()
          .includes(query);
      })
      .sort((a, b) => byExpiryThenName(a, b, now));
  }, [rows, search, filter, now]);

  function openCreate() {
    setEditingId(null);
    setForm(emptyApiKeyEntry());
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

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = form.name.trim();
    const key = form.key.trim();
    if (!name) {
      toast.warning("A name is required.");
      return;
    }
    if (!key) {
      toast.warning("The API key value is required.");
      return;
    }
    const vaultId = getVaultKeyState().vaultId;
    const vaultKey = vaultId ? getActiveVaultKey(vaultId) : null;
    if (!vaultId || !vaultKey) {
      toast.warning("Unlock the vault before saving API keys.");
      return;
    }
    setPending(true);
    try {
      const entry: ApiKeyEntry = {
        name,
        key,
        expiresAt: normalizeExpiryDate(form.expiresAt),
        notes: form.notes,
        tags: parseTags(tagsInput),
      };
      if (editingId) {
        const current = rows.find((row) => row.dto.id === editingId);
        if (!current) throw new Error("API key no longer exists.");
        const { encryptedData, encryptionIv } = await encryptApiKeyEntry(
          vaultKey,
          vaultId,
          editingId,
          entry,
        );
        const result = await client.apiKeys.update(editingId, {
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
        toast.success("API key updated");
      } else {
        const id = crypto.randomUUID();
        const { encryptedData, encryptionIv } = await encryptApiKeyEntry(
          vaultKey,
          vaultId,
          id,
          entry,
        );
        const result = await client.apiKeys.create({
          id,
          encryptedData,
          encryptionIv,
          encryptionVersion: 1,
        });
        setRows((rowsNow) => [{ dto: result.item, entry }, ...rowsNow]);
        toast.success("API key encrypted and saved");
      }
      setFormOpen(false);
    } catch (caught) {
      toast.error(
        getUserFacingError(caught, "The API key could not be saved."),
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
      await client.apiKeys.delete(deleting.dto.id, deleting.dto.version);
      setRows((rowsNow) =>
        rowsNow.filter((row) => row.dto.id !== deleting.dto.id),
      );
      toast.success("API key deleted");
      setDeleting(null);
    } catch (caught) {
      toast.error(
        getUserFacingError(caught, "The API key could not be deleted."),
      );
    } finally {
      setDeletePending(false);
    }
  }

  if (!unlocked) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border bg-[var(--surface)] p-12 text-center">
        <span className="flex size-12 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600">
          <Lock className="size-6" />
        </span>
        <h2 className="text-lg font-semibold">Your vault is locked</h2>
        <p className="max-w-sm text-sm text-[var(--muted)]">
          API keys are end-to-end encrypted. Unlock the vault from the header to
          view, copy and manage them. Keep never sees your keys.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-3xl border bg-[var(--surface)] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/20 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-700 dark:text-amber-300">
              <ShieldCheck className="size-3.5" />
              Encrypted on this device
            </div>
            <h2 className="mt-4 text-2xl font-semibold tracking-tight">
              Keep API Keys
            </h2>
            <p className="mt-3 text-sm leading-6 text-[var(--muted)]">
              A private register of the API keys your projects depend on. Track
              optional expiry dates and notes so you rotate tokens before they
              break something.
            </p>
          </div>
          <button
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-amber-500"
            onClick={openCreate}
            type="button"
          >
            <Plus className="size-4" />
            Add API key
          </button>
        </div>
        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          <Stat label="Keys stored" value={counts.total} tone="default" />
          <Stat label="Expiring soon" value={counts.soon} tone="warn" />
          <Stat label="Expired" value={counts.expired} tone="danger" />
        </div>
      </section>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-xs">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]" />
          <input
            className="w-full rounded-xl border bg-[var(--surface)] py-2.5 pl-9 pr-3 text-sm outline-none focus:border-amber-500"
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search name, notes or tag"
            value={search}
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {filters.map((item) => (
            <button
              className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                filter === item.value
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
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
        <p className="text-sm text-[var(--muted)]">Decrypting your keys…</p>
      ) : visible.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border bg-[var(--surface)] p-12 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600">
            <Key className="size-6" />
          </span>
          <h2 className="text-lg font-semibold">
            {rows.length === 0 ? "No API keys yet" : "No matching keys"}
          </h2>
          <p className="max-w-sm text-sm text-[var(--muted)]">
            {rows.length === 0
              ? "Store your first key with an optional expiry date so you always know when to rotate it."
              : "Try another search or filter."}
          </p>
          {rows.length === 0 ? (
            <button
              className="mt-1 inline-flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-amber-500"
              onClick={openCreate}
              type="button"
            >
              <Plus className="size-4" />
              Add API key
            </button>
          ) : null}
        </div>
      ) : (
        <ul className="grid gap-3 xl:grid-cols-2">
          {visible.map((row) => {
            const status = expiryStatus(row.entry.expiresAt, now);
            const isRevealed = revealed.has(row.dto.id);
            return (
              <li
                className="rounded-2xl border bg-[var(--surface)] p-5"
                key={row.dto.id}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600">
                      <Key className="size-4.5" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{row.entry.name}</p>
                      <span
                        className={`mt-1 inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badgeStyles[status]}`}
                      >
                        {status === "expired" || status === "soon" ? (
                          <AlertTriangle className="size-3" />
                        ) : (
                          <CalendarClock className="size-3" />
                        )}
                        {formatExpiry(row.entry.expiresAt, now)}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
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
                    {isRevealed ? row.entry.key : maskKey(row.entry.key)}
                  </code>
                  <IconButton
                    label={isRevealed ? "Hide key" : "Reveal key"}
                    onClick={() => toggleReveal(row.dto.id)}
                  >
                    {isRevealed ? (
                      <EyeOff className="size-4" />
                    ) : (
                      <Eye className="size-4" />
                    )}
                  </IconButton>
                  <IconButton
                    label="Copy key"
                    onClick={() => void copyValue(row.entry.key, "API key")}
                  >
                    <Copy className="size-4" />
                  </IconButton>
                </div>

                {row.entry.notes ? (
                  <p className="mt-3 line-clamp-2 whitespace-pre-wrap text-sm text-[var(--muted)]">
                    {row.entry.notes}
                  </p>
                ) : null}

                {row.entry.tags.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {row.entry.tags.map((tag) => (
                      <span
                        className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300"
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
        description="The key, its expiry and notes are encrypted in your browser before they reach Keep."
        onOpenChange={setFormOpen}
        open={formOpen}
        title={editingId ? "Edit API key" : "Add API key"}
      >
        <form className="space-y-4" onSubmit={(event) => void submit(event)}>
          <Field
            label="Name"
            onChange={(value) => setForm((f) => ({ ...f, name: value }))}
            placeholder="Stripe production"
            required
            value={form.name}
          />
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">API key</span>
            <textarea
              className="min-h-24 w-full rounded-xl border bg-[var(--surface)] px-3 py-2.5 font-mono text-sm outline-none focus:border-amber-500"
              onChange={(event) =>
                setForm((f) => ({ ...f, key: event.target.value }))
              }
              placeholder="sk_live_…"
              required
              spellCheck={false}
              value={form.key}
            />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">
                Expiry date{" "}
                <span className="font-normal text-[var(--muted)]">
                  (optional)
                </span>
              </span>
              <input
                className="w-full rounded-xl border bg-[var(--surface)] px-3 py-2.5 text-sm outline-none focus:border-amber-500"
                onChange={(event) =>
                  setForm((f) => ({
                    ...f,
                    expiresAt: event.target.value || null,
                  }))
                }
                type="date"
                value={form.expiresAt ?? ""}
              />
            </label>
            <Field
              label="Tags (comma separated)"
              onChange={setTagsInput}
              placeholder="stripe, payments"
              value={tagsInput}
            />
          </div>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Notes</span>
            <textarea
              className="min-h-24 w-full rounded-xl border bg-[var(--surface)] px-3 py-2.5 text-sm outline-none focus:border-amber-500"
              onChange={(event) =>
                setForm((f) => ({ ...f, notes: event.target.value }))
              }
              placeholder="Rotate every 90 days. Used by the billing service."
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
              className="rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-amber-500 disabled:opacity-50"
              disabled={pending}
              type="submit"
            >
              {pending
                ? "Saving…"
                : editingId
                  ? "Save changes"
                  : "Save API key"}
            </button>
          </div>
        </form>
      </ActionDialog>

      <ConfirmDialog
        confirmLabel="Delete"
        description={`Delete "${deleting?.entry.name || "this API key"}"? This cannot be undone.`}
        destructive
        onConfirm={() => void confirmDelete()}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        open={deleting !== null}
        pending={deletePending}
        title="Delete API key"
      />
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "default" | "warn" | "danger";
}) {
  const toneClass =
    tone === "danger"
      ? "text-red-600 dark:text-red-400"
      : tone === "warn"
        ? "text-amber-600 dark:text-amber-400"
        : "";
  return (
    <div className="bg-[var(--app-background)]/40 rounded-2xl border px-4 py-3">
      <p className="text-xs font-medium uppercase tracking-wide text-[var(--muted)]">
        {label}
      </p>
      <p className={`mt-1 font-mono text-2xl font-semibold ${toneClass}`}>
        {value}
      </p>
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
        className="w-full rounded-xl border bg-[var(--surface)] px-3 py-2.5 text-sm outline-none focus:border-amber-500"
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        required={required}
        value={value}
      />
    </label>
  );
}
