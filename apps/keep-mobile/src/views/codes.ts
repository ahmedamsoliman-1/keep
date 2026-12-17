import type { AuthenticatorItemDto } from "@keephq/api-contract";

import type { AppContext, Screen } from "../context";
import { el, icon } from "../lib/dom";
import {
  authenticatorDisplayName,
  decryptAuthenticatorEntry,
  emptyAuthenticatorEntry,
  encryptAuthenticatorEntry,
  normalizeAuthenticatorEntry,
  type AuthenticatorEntry,
} from "../lib/entries";
import { describeError, isConflict } from "../lib/errors";
import { groupCode } from "../lib/format";
import {
  generateTotpCode,
  parseOtpAuthUri,
  validateTotpEntry,
  type TotpSnapshot,
} from "../lib/totp";
import {
  avatar,
  emptyState,
  field,
  formError,
  ghostButton,
  loadingRows,
  primaryButton,
  screenHead,
  searchField,
  setFormError,
  textInput,
  vaultGate,
} from "./shared";

interface Row {
  dto: AuthenticatorItemDto;
  entry: AuthenticatorEntry;
}

interface CodeNode {
  code: HTMLElement;
  seconds: HTMLElement;
  ring: HTMLElement;
  main: HTMLButtonElement;
}

function byName(a: Row, b: Row): number {
  return (
    authenticatorDisplayName(a.entry).localeCompare(
      authenticatorDisplayName(b.entry),
    ) || a.entry.accountName.localeCompare(b.entry.accountName)
  );
}

export function createCodesScreen(ctx: AppContext): Screen {
  let rows: Row[] = [];
  let loading = false;
  let error: string | null = null;
  let loadedAt = 0;
  let search = "";
  let requestSeq = 0;
  let ticker: ReturnType<typeof setInterval> | null = null;
  let ticking = false;
  let visible = false;
  const snapshots = new Map<string, TotpSnapshot>();
  const invalid = new Set<string>();
  const nodes = new Map<string, CodeNode>();

  const subtitle = el("p", { class: "km-muted", text: "Unlock to view" });
  const head = screenHead("Authenticator", "", undefined);
  head.querySelector("p")?.replaceWith(subtitle);
  const searchEl = searchField("Search issuer or account", (value) => {
    search = value;
    renderList();
  });
  const list = el("div", { class: "km-list", role: "list" });
  const root = el("div", { class: "km-screen" }, head, searchEl, list);

  function filtered(): Row[] {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter(({ entry }) =>
      [entry.issuer, entry.accountName, entry.notes]
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }

  function updateHeader(): void {
    subtitle.textContent = ctx.vault.unlocked
      ? rows.length === 0
        ? "One-time codes, generated on this phone"
        : `${rows.length} ${rows.length === 1 ? "account" : "accounts"} · codes refresh automatically`
      : "Unlock to view";
    searchEl.hidden = !ctx.vault.unlocked;
  }

  function paint(row: Row): void {
    const node = nodes.get(row.dto.id);
    if (!node) return;
    if (invalid.has(row.dto.id)) {
      node.code.textContent = "Check secret";
      node.code.classList.add("is-invalid");
      node.seconds.textContent = "";
      node.ring.style.setProperty("--km-deg", "0deg");
      return;
    }
    const snapshot = snapshots.get(row.dto.id);
    if (!snapshot) {
      node.code.textContent = "••• •••";
      return;
    }
    node.code.classList.remove("is-invalid");
    node.code.textContent = groupCode(snapshot.code);
    node.seconds.textContent = `${snapshot.remainingSeconds}s`;
    const progress = Math.max(
      0,
      Math.min(1, snapshot.remainingSeconds / row.entry.period),
    );
    node.ring.style.setProperty("--km-deg", `${progress * 360}deg`);
    node.main.setAttribute(
      "aria-label",
      `Copy ${authenticatorDisplayName(row.entry)} code`,
    );
  }

  function renderList(): void {
    updateHeader();
    nodes.clear();
    if (!ctx.vault.unlocked) {
      list.replaceChildren(vaultGate(ctx, "Authenticator codes"));
      return;
    }
    if (loading) {
      list.replaceChildren(loadingRows(4));
      return;
    }
    if (error) {
      list.replaceChildren(
        el(
          "div",
          { class: "km-inline-error", role: "alert" },
          icon("alert", "km-icon"),
          el("p", { text: error }),
          el("button", {
            class: "km-btn km-btn--ghost",
            type: "button",
            text: "Retry",
            onClick: () => void load(true),
          }),
        ),
      );
      return;
    }
    const visibleRows = filtered();
    if (visibleRows.length === 0) {
      list.replaceChildren(
        rows.length === 0
          ? emptyState(
              "code",
              "No codes yet",
              "Add an account from an otpauth:// link or enter its secret manually.",
              "Add account",
              () => openForm(null),
            )
          : emptyState(
              "search",
              "No matches",
              "Try a different issuer or account.",
              "Clear search",
              () => {
                search = "";
                const input = searchEl.querySelector("input");
                if (input) input.value = "";
                renderList();
              },
            ),
      );
      return;
    }

    list.replaceChildren(
      ...visibleRows.map((row) => {
        const code = el("span", {
          class: "km-code",
          text: "••• •••",
        });
        const seconds = el("span", { class: "km-code-seconds" });
        const ring = el("span", { class: "km-code-ring" });
        const main = el(
          "button",
          {
            class: "km-code-main",
            type: "button",
            onClick: () => {
              const snapshot = snapshots.get(row.dto.id);
              if (snapshot) {
                void ctx.copy(
                  snapshot.code,
                  `${authenticatorDisplayName(row.entry)} code`,
                  { clearSeconds: 45 },
                );
              }
            },
          },
          avatar(authenticatorDisplayName(row.entry)),
          el(
            "span",
            { class: "km-row-text" },
            el("span", {
              class: "km-row-title",
              text: authenticatorDisplayName(row.entry),
            }),
            el("span", {
              class: "km-row-sub",
              text: row.entry.accountName || "No account name",
            }),
          ),
          el(
            "span",
            { class: "km-code-block" },
            el("span", { class: "km-code-line" }, code),
            el("span", { class: "km-code-timer" }, ring, seconds),
          ),
        ) as HTMLButtonElement;
        const more = el(
          "button",
          {
            class: "km-iconbtn km-iconbtn--quiet",
            type: "button",
            "aria-label": `Actions for ${authenticatorDisplayName(row.entry)}`,
            onClick: () => openActions(row),
          },
          icon("more"),
        );
        nodes.set(row.dto.id, { code, seconds, ring, main });
        paint(row);
        return el(
          "div",
          { class: "km-row km-row--code", role: "listitem" },
          main,
          el("div", { class: "km-row-actions" }, more),
        );
      }),
    );
  }

  async function refreshCodes(): Promise<void> {
    if (ticking || !ctx.vault.unlocked) return;
    ticking = true;
    try {
      const now = Date.now();
      for (const row of rows) {
        try {
          const snapshot = await generateTotpCode(row.entry, now);
          snapshots.set(row.dto.id, snapshot);
          invalid.delete(row.dto.id);
        } catch {
          invalid.add(row.dto.id);
        }
        paint(row);
      }
    } finally {
      ticking = false;
    }
  }

  function startTicker(): void {
    if (ticker) return;
    void refreshCodes();
    ticker = setInterval(() => void refreshCodes(), 1_000);
  }

  function stopTicker(): void {
    if (!ticker) return;
    clearInterval(ticker);
    ticker = null;
  }

  async function load(force = false): Promise<void> {
    if (!ctx.vault.unlocked) {
      loading = false;
      renderList();
      return;
    }
    if (!force && Date.now() - loadedAt < 20_000 && rows.length > 0) {
      startTicker();
      return;
    }
    const seq = ++requestSeq;
    const key = ctx.vault.keyCopy();
    if (!key) {
      renderList();
      return;
    }
    loading = true;
    error = null;
    renderList();
    try {
      const { items } = await ctx.client.authenticator.list();
      const decrypted: Row[] = [];
      for (const dto of items) {
        decrypted.push({
          dto,
          entry: await decryptAuthenticatorEntry(key, dto),
        });
      }
      if (seq !== requestSeq) return;
      rows = decrypted.sort(byName);
      snapshots.clear();
      invalid.clear();
      loadedAt = Date.now();
      renderList();
      startTicker();
    } catch (caught) {
      if (seq !== requestSeq) return;
      error = describeError(
        caught,
        "Authenticator accounts could not be loaded.",
      );
      ctx.handleFailure(caught, error);
    } finally {
      key.fill(0);
      if (seq === requestSeq) {
        loading = false;
        renderList();
      }
    }
  }

  function openActions(row: Row): void {
    const sheet = ctx.openSheet({
      title: authenticatorDisplayName(row.entry),
      subtitle: row.entry.accountName || "Authenticator account",
      body: el(
        "div",
        { class: "km-action-list" },
        actionButton("copy", "Copy current code", () => {
          const snapshot = snapshots.get(row.dto.id);
          if (snapshot) {
            void ctx.copy(snapshot.code, "One-time code", { clearSeconds: 45 });
          }
          sheet.close();
        }),
        actionButton("edit", "Edit account", () => {
          sheet.close();
          openForm(row);
        }),
        actionButton(
          "trash",
          "Delete account",
          () => {
            sheet.close();
            void confirmDelete(row);
          },
          true,
        ),
      ),
    });
  }

  function openForm(row: Row | null): void {
    if (!ctx.vault.unlocked) {
      ctx.promptUnlock();
      return;
    }
    const target = row;
    const editing = target !== null;
    const value = target ? { ...target.entry } : emptyAuthenticatorEntry();
    const formId = `code-form-${crypto.randomUUID()}`;
    const errorBox = formError();
    const uri = textInput({
      placeholder: "otpauth://totp/Example:you@example.com?secret=...",
      autocomplete: "off",
    });
    const issuer = textInput({
      value: value.issuer,
      placeholder: "GitHub",
      name: "issuer",
      autofocus: true,
    });
    const account = textInput({
      value: value.accountName,
      placeholder: "you@example.com",
      name: "account",
    });
    const secret = textInput({
      value: value.secret,
      placeholder: "Base32 secret",
      type: "password",
      name: "secret",
      autocomplete: "off",
    });
    const algorithm = el("select", {
      class: "km-input",
      name: "algorithm",
    }) as HTMLSelectElement;
    for (const option of ["SHA1", "SHA256", "SHA512"]) {
      const item = el("option", {
        value: option,
        text: option,
      }) as HTMLOptionElement;
      item.selected = option === value.algorithm;
      algorithm.append(item);
    }
    const digits = el("select", {
      class: "km-input",
      name: "digits",
    }) as HTMLSelectElement;
    for (const option of [6, 7, 8]) {
      const item = el("option", {
        value: String(option),
        text: `${option} digits`,
      }) as HTMLOptionElement;
      item.selected = option === value.digits;
      digits.append(item);
    }
    const period = textInput({
      value: String(value.period),
      placeholder: "30",
      type: "number",
      inputmode: "numeric",
      name: "period",
    });
    const notes = el("textarea", {
      class: "km-input km-textarea",
      rows: 2,
      placeholder: "Optional notes",
      name: "notes",
    }) as HTMLTextAreaElement;
    notes.value = value.notes;

    const importButton = el("button", {
      class: "km-btn km-btn--ghost km-btn--small",
      type: "button",
      text: "Use link",
      onClick: () => {
        try {
          const parsed = parseOtpAuthUri(uri.value);
          issuer.value = parsed.issuer;
          account.value = parsed.accountName;
          secret.value = parsed.secret;
          algorithm.value = parsed.algorithm;
          digits.value = String(parsed.digits);
          period.value = String(parsed.period);
          setFormError(errorBox, null);
          ctx.toast("otpauth link imported");
        } catch (caught) {
          setFormError(
            errorBox,
            describeError(caught, "That link is not valid."),
          );
        }
      },
    });

    const form = el(
      "form",
      { class: "km-form", id: formId, novalidate: true },
      errorBox,
      el(
        "div",
        { class: "km-import" },
        field("Import from otpauth:// link", uri),
        importButton,
      ),
      el(
        "div",
        { class: "km-form-grid" },
        field("Issuer", issuer),
        field("Account name", account),
      ),
      field("Secret", secret, "Base32. Spaces and dashes are ignored."),
      el(
        "div",
        { class: "km-form-grid" },
        field("Algorithm", algorithm),
        field("Digits", digits),
      ),
      field("Period (seconds)", period),
      field("Notes", notes),
    );

    const submit = primaryButton(editing ? "Save changes" : "Add account");
    submit.setAttribute("form", formId);
    const sheet = ctx.openSheet({
      title: editing ? "Edit account" : "Add authenticator account",
      subtitle:
        "The secret is encrypted on this phone; codes are generated locally.",
      body: form,
      tall: true,
      footer: el(
        "div",
        { class: "km-sheet-actions" },
        ghostButton("Cancel", () => sheet.close()),
        submit,
      ),
    });

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void submitForm();
    });

    async function submitForm(): Promise<void> {
      setFormError(errorBox, null);
      const entry: AuthenticatorEntry = normalizeAuthenticatorEntry({
        issuer: issuer.value,
        accountName: account.value,
        secret: secret.value,
        algorithm: algorithm.value,
        digits: Number.parseInt(digits.value, 10),
        period: Number.parseInt(period.value, 10),
        notes: notes.value,
      });
      if (!entry.issuer && !entry.accountName) {
        setFormError(errorBox, "Add an issuer or account name.");
        issuer.focus();
        return;
      }
      if (!entry.secret) {
        setFormError(errorBox, "The account needs a Base32 secret.");
        secret.focus();
        return;
      }
      submit.disabled = true;
      submit.textContent = "Checking…";
      const valid = await validateTotpEntry(entry);
      if (!valid) {
        submit.disabled = false;
        submit.textContent = editing ? "Save changes" : "Add account";
        setFormError(
          errorBox,
          "That secret could not generate a code. Check the Base32 value.",
        );
        secret.focus();
        return;
      }
      const key = ctx.vault.keyCopy();
      const vaultId = ctx.vault.vaultId;
      if (!key || !vaultId) {
        submit.disabled = false;
        submit.textContent = editing ? "Save changes" : "Add account";
        setFormError(errorBox, "Unlock the vault before saving.");
        return;
      }
      submit.textContent = editing ? "Saving…" : "Adding…";
      try {
        if (target) {
          const encrypted = await encryptAuthenticatorEntry(
            key,
            vaultId,
            target.dto.id,
            entry,
          );
          const result = await ctx.client.authenticator.update(target.dto.id, {
            ...encrypted,
            encryptionVersion: 1,
            expectedVersion: target.dto.version,
          });
          rows = rows
            .map((current) =>
              current.dto.id === target.dto.id
                ? { dto: result.item, entry }
                : current,
            )
            .sort(byName);
          snapshots.delete(target.dto.id);
          invalid.delete(target.dto.id);
          ctx.toast("Authenticator account updated");
        } else {
          const id = crypto.randomUUID();
          const encrypted = await encryptAuthenticatorEntry(
            key,
            vaultId,
            id,
            entry,
          );
          const result = await ctx.client.authenticator.create({
            id,
            ...encrypted,
            encryptionVersion: 1,
          });
          rows = [{ dto: result.item, entry }, ...rows].sort(byName);
          ctx.toast("Authenticator account encrypted and saved");
        }
        loadedAt = Date.now();
        sheet.close();
        renderList();
        await refreshCodes();
      } catch (caught) {
        setFormError(
          errorBox,
          isConflict(caught)
            ? "This account changed on another device. Close this form and reopen it."
            : describeError(caught, "The account could not be saved."),
        );
        ctx.handleFailure(caught, "The account could not be saved.");
      } finally {
        key.fill(0);
        submit.disabled = false;
        submit.textContent = editing ? "Save changes" : "Add account";
      }
    }
  }

  async function confirmDelete(row: Row): Promise<void> {
    const confirmed = await ctx.confirm({
      title: "Delete this authenticator account?",
      body: `${authenticatorDisplayName(row.entry)} will stop generating codes on every device. This cannot be undone.`,
      confirmLabel: "Delete account",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await ctx.client.authenticator.delete(row.dto.id, row.dto.version);
      rows = rows.filter((current) => current.dto.id !== row.dto.id);
      snapshots.delete(row.dto.id);
      invalid.delete(row.dto.id);
      renderList();
      ctx.toast("Authenticator account deleted");
    } catch (caught) {
      ctx.toast(
        describeError(caught, "The account could not be deleted."),
        "danger",
      );
      ctx.handleFailure(caught, "The account could not be deleted.");
    }
  }

  return {
    root,
    show: () => {
      visible = true;
      if (!ctx.vault.unlocked) renderList();
      else void load();
    },
    hide: () => {
      visible = false;
      stopTicker();
    },
    onVaultChange: () => {
      if (!ctx.vault.unlocked) {
        rows = [];
        loadedAt = 0;
        loading = false;
        error = null;
        requestSeq += 1;
        snapshots.clear();
        invalid.clear();
        stopTicker();
      }
      renderList();
      if (ctx.vault.unlocked && ctx.isActive("codes")) {
        void load(true);
        if (visible) startTicker();
      }
    },
    add: () => openForm(null),
  };
}

function actionButton(
  iconName: Parameters<typeof icon>[0],
  label: string,
  onClick: () => void,
  danger = false,
): HTMLButtonElement {
  return el(
    "button",
    {
      class: `km-action${danger ? " km-action--danger" : ""}`,
      type: "button",
      onClick,
    },
    icon(iconName),
    el("span", { text: label }),
  ) as HTMLButtonElement;
}
