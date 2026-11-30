"use client";

import { KeepClient } from "@keephq/api-client";
import type { AuthenticatorItemDto } from "@keephq/api-contract";
import {
  Clock3,
  Copy,
  Lock,
  Pencil,
  Plus,
  QrCode,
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
  authenticatorDisplayName,
  decryptAuthenticatorEntry,
  emptyAuthenticatorEntry,
  encryptAuthenticatorEntry,
  generateTotpCode,
  parseOtpAuthUri,
  type AuthenticatorEntry,
  type TotpSnapshot,
} from "@/lib/authenticator-entry";
import { getUserFacingError } from "@/lib/user-errors";
import {
  getActiveVaultKey,
  getVaultKeyState,
  lockedVaultKeyState,
  subscribeToVaultKey,
} from "@/lib/vault-key-store";

const client = new KeepClient({ baseUrl: "" });

interface Row {
  dto: AuthenticatorItemDto;
  entry: AuthenticatorEntry;
}

function byDisplayName(a: Row, b: Row) {
  return (
    authenticatorDisplayName(a.entry).localeCompare(
      authenticatorDisplayName(b.entry),
    ) || a.entry.accountName.localeCompare(b.entry.accountName)
  );
}

export function AuthenticatorWorkspace() {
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
  const [form, setForm] = useState<AuthenticatorEntry>(
    emptyAuthenticatorEntry(),
  );
  const [importUri, setImportUri] = useState("");
  const [pending, setPending] = useState(false);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [codes, setCodes] = useState<Record<string, TotpSnapshot>>({});

  const load = useCallback(async () => {
    const vaultId = getVaultKeyState().vaultId;
    const vaultKey = vaultId ? getActiveVaultKey(vaultId) : null;
    if (!vaultId || !vaultKey) return;
    setLoading(true);
    try {
      const { items } = await client.authenticator.list();
      const decrypted = await Promise.all(
        items.map(async (dto) => ({
          dto,
          entry: await decryptAuthenticatorEntry(vaultKey, dto),
        })),
      );
      setRows(decrypted.sort(byDisplayName));
    } catch (caught) {
      toast.error(
        getUserFacingError(
          caught,
          "Authenticator accounts could not be loaded.",
        ),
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
      setCodes({});
    }
  }, [unlocked, load]);

  useEffect(() => {
    if (!unlocked) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [unlocked]);

  useEffect(() => {
    if (!unlocked || rows.length === 0) {
      setCodes({});
      return;
    }
    let cancelled = false;
    void Promise.all(
      rows.map(
        async (row) =>
          [row.dto.id, await generateTotpCode(row.entry, now)] as const,
      ),
    ).then((snapshots) => {
      if (cancelled) return;
      setCodes(Object.fromEntries(snapshots));
    });
    return () => {
      cancelled = true;
    };
  }, [rows, now, unlocked]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter(({ entry }) =>
      [entry.issuer, entry.accountName, entry.notes]
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }, [rows, search]);

  function openCreate() {
    setEditingId(null);
    setImportUri("");
    setForm(emptyAuthenticatorEntry());
    setFormOpen(true);
  }

  function openEdit(row: Row) {
    setEditingId(row.dto.id);
    setImportUri("");
    setForm({ ...row.entry });
    setFormOpen(true);
  }

  function applyImportUri() {
    try {
      const parsed = parseOtpAuthUri(importUri);
      setForm((current) => ({ ...current, ...parsed }));
      toast.success("Authenticator URI imported");
    } catch {
      toast.error("That authenticator URI could not be parsed.");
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

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const issuer = form.issuer.trim();
    const accountName = form.accountName.trim();
    const secret = form.secret.replace(/[\s-]/gu, "").toUpperCase();
    if (!secret) {
      toast.warning("A shared secret is required.");
      return;
    }
    if (!issuer && !accountName) {
      toast.warning("Add an issuer or account name.");
      return;
    }
    const vaultId = getVaultKeyState().vaultId;
    const vaultKey = vaultId ? getActiveVaultKey(vaultId) : null;
    if (!vaultId || !vaultKey) {
      toast.warning("Unlock the vault before saving authenticator accounts.");
      return;
    }
    setPending(true);
    try {
      const entry: AuthenticatorEntry = {
        ...form,
        issuer,
        accountName,
        secret,
      };
      if (editingId) {
        const current = rows.find((row) => row.dto.id === editingId);
        if (!current)
          throw new Error("Authenticator account no longer exists.");
        const { encryptedData, encryptionIv } = await encryptAuthenticatorEntry(
          vaultKey,
          vaultId,
          editingId,
          entry,
        );
        const result = await client.authenticator.update(editingId, {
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
            .sort(byDisplayName),
        );
        toast.success("Authenticator account updated");
      } else {
        const id = crypto.randomUUID();
        const { encryptedData, encryptionIv } = await encryptAuthenticatorEntry(
          vaultKey,
          vaultId,
          id,
          entry,
        );
        const result = await client.authenticator.create({
          id,
          encryptedData,
          encryptionIv,
          encryptionVersion: 1,
        });
        setRows((rowsNow) =>
          [{ dto: result.item, entry }, ...rowsNow].sort(byDisplayName),
        );
        toast.success("Authenticator account encrypted and saved");
      }
      setFormOpen(false);
    } catch (caught) {
      toast.error(
        getUserFacingError(
          caught,
          "The authenticator account could not be saved.",
        ),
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
      await client.authenticator.delete(deleting.dto.id, deleting.dto.version);
      setRows((rowsNow) =>
        rowsNow.filter((row) => row.dto.id !== deleting.dto.id),
      );
      toast.success("Authenticator account deleted");
      setDeleting(null);
    } catch (caught) {
      toast.error(
        getUserFacingError(
          caught,
          "The authenticator account could not be deleted.",
        ),
      );
    } finally {
      setDeletePending(false);
    }
  }

  if (!unlocked) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border bg-[var(--surface)] p-12 text-center">
        <span className="flex size-12 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600">
          <Lock className="size-6" />
        </span>
        <h2 className="text-lg font-semibold">Your vault is locked</h2>
        <p className="max-w-sm text-sm text-[var(--muted)]">
          Authenticator accounts are end-to-end encrypted. Unlock the vault from
          the header to generate codes and manage imports.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-3xl border bg-[var(--surface)] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-700">
              <ShieldCheck className="size-3.5" />
              Live codes on this device
            </div>
            <h2 className="mt-4 text-2xl font-semibold tracking-tight">
              Keep Authenticator
            </h2>
            <p className="mt-3 text-sm leading-6 text-[var(--muted)]">
              Store external TOTP accounts in your encrypted vault, import
              standard <code>otpauth://</code> links, and generate one-time
              codes locally after unlock.
            </p>
          </div>
          <button
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-500"
            onClick={openCreate}
            type="button"
          >
            <Plus className="size-4" />
            Add account
          </button>
        </div>
      </section>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]" />
          <input
            className="w-full rounded-xl border bg-[var(--surface)] py-2.5 pl-9 pr-3 text-sm outline-none focus:border-emerald-500"
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search issuer or account"
            value={search}
          />
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-[var(--muted)]">Decrypting your accounts…</p>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border bg-[var(--surface)] p-12 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600">
            <ShieldCheck className="size-6" />
          </span>
          <h2 className="text-lg font-semibold">
            {rows.length === 0 ? "No authenticator accounts yet" : "No matches"}
          </h2>
          <p className="max-w-sm text-sm text-[var(--muted)]">
            {rows.length === 0
              ? "Add an account manually or paste an otpauth URI to start replacing standalone authenticator apps."
              : "Try a different search."}
          </p>
          {rows.length === 0 ? (
            <button
              className="mt-1 inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-500"
              onClick={openCreate}
              type="button"
            >
              <Plus className="size-4" />
              Add account
            </button>
          ) : null}
        </div>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {filtered.map((row) => {
            const snapshot = codes[row.dto.id];
            const progress = snapshot
              ? Math.max(
                  0,
                  Math.min(
                    100,
                    (snapshot.remainingSeconds / row.entry.period) * 100,
                  ),
                )
              : 0;
            return (
              <li
                className="rounded-2xl border bg-[var(--surface)] p-5"
                key={row.dto.id}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">
                      {authenticatorDisplayName(row.entry)}
                    </p>
                    <p className="truncate text-sm text-[var(--muted)]">
                      {row.entry.accountName || "No account label"}
                      {row.entry.issuer && row.entry.accountName
                        ? ` · ${row.entry.issuer}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <IconButton
                      label="Copy code"
                      onClick={() =>
                        void copyValue(snapshot?.code ?? "", "code")
                      }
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
                </div>
                <div className="mt-5">
                  <div className="flex items-end justify-between gap-3">
                    <p className="font-mono text-3xl font-semibold tracking-[0.18em]">
                      {formatCode(snapshot?.code ?? "------")}
                    </p>
                    <div className="flex items-center gap-1 text-sm text-[var(--muted)]">
                      <Clock3 className="size-4" />
                      {snapshot?.remainingSeconds ?? row.entry.period}s
                    </div>
                  </div>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-emerald-500/10">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-[width] duration-700"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <div className="mt-3 flex items-center justify-between text-xs text-[var(--muted)]">
                    <span>
                      {row.entry.algorithm} · {row.entry.digits} digits
                    </span>
                    <span>{row.entry.period}s period</span>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ActionDialog
        description="Paste a standard otpauth URI or enter the account details manually. Codes are generated locally after the vault is unlocked."
        onOpenChange={setFormOpen}
        open={formOpen}
        size="xl"
        title={
          editingId ? "Edit authenticator account" : "Add authenticator account"
        }
      >
        <form className="space-y-5" onSubmit={(event) => void submit(event)}>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Import from otpauth URI</span>
            <div className="flex gap-2">
              <textarea
                className="min-h-20 w-full rounded-xl border bg-[var(--surface)] px-3 py-2.5 text-sm outline-none focus:border-emerald-500"
                onChange={(event) => setImportUri(event.target.value)}
                placeholder="otpauth://totp/Example:alice@example.com?secret=..."
                value={importUri}
              />
              <button
                className="inline-flex shrink-0 items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium hover:bg-[var(--surface-hover)]"
                onClick={applyImportUri}
                type="button"
              >
                <QrCode className="size-4" />
                Import
              </button>
            </div>
          </label>

          <div className="grid gap-4 md:grid-cols-2">
            <Field
              label="Issuer"
              onChange={(value) => setForm((f) => ({ ...f, issuer: value }))}
              placeholder="GitHub"
              value={form.issuer}
            />
            <Field
              label="Account name"
              onChange={(value) =>
                setForm((f) => ({ ...f, accountName: value }))
              }
              placeholder="octocat@example.com"
              value={form.accountName}
            />
            <Field
              label="Shared secret"
              onChange={(value) => setForm((f) => ({ ...f, secret: value }))}
              placeholder="JBSWY3DPEHPK3PXP"
              required
              value={form.secret}
            />
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Algorithm</span>
              <select
                className="w-full rounded-xl border bg-[var(--surface)] px-3 py-2.5 text-sm outline-none focus:border-emerald-500"
                onChange={(event) =>
                  setForm((f) => ({
                    ...f,
                    algorithm: event.target
                      .value as AuthenticatorEntry["algorithm"],
                  }))
                }
                value={form.algorithm}
              >
                <option value="SHA1">SHA1</option>
                <option value="SHA256">SHA256</option>
                <option value="SHA512">SHA512</option>
              </select>
            </label>
            <Field
              label="Digits"
              onChange={(value) =>
                setForm((f) => ({
                  ...f,
                  digits: clampNumber(value, 6, 8, 6),
                }))
              }
              placeholder="6"
              value={String(form.digits)}
            />
            <Field
              label="Period (seconds)"
              onChange={(value) =>
                setForm((f) => ({
                  ...f,
                  period: clampNumber(value, 15, 120, 30),
                }))
              }
              placeholder="30"
              value={String(form.period)}
            />
          </div>

          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Notes</span>
            <textarea
              className="min-h-20 w-full rounded-xl border bg-[var(--surface)] px-3 py-2.5 text-sm outline-none focus:border-emerald-500"
              onChange={(event) =>
                setForm((f) => ({ ...f, notes: event.target.value }))
              }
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
              className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
              disabled={pending}
              type="submit"
            >
              {pending
                ? "Saving…"
                : editingId
                  ? "Save changes"
                  : "Save account"}
            </button>
          </div>
        </form>
      </ActionDialog>

      <ConfirmDialog
        confirmLabel="Delete"
        description={`Delete "${deleting ? authenticatorDisplayName(deleting.entry) : "this account"}"? This cannot be undone.`}
        destructive
        onConfirm={() => void confirmDelete()}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        open={deleting !== null}
        pending={deletePending}
        title="Delete authenticator account"
      />
    </div>
  );
}

function formatCode(code: string) {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

function clampNumber(
  value: string,
  min: number,
  max: number,
  fallback: number,
) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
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
        className="w-full rounded-xl border bg-[var(--surface)] px-3 py-2.5 text-sm outline-none focus:border-emerald-500"
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        required={required}
        value={value}
      />
    </label>
  );
}
