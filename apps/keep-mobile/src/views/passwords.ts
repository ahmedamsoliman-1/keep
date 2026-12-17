import type { PasswordItemDto } from "@keephq/api-contract";

import type { AppContext, Screen } from "../context";
import { el, icon } from "../lib/dom";
import {
  decryptPasswordEntry,
  emptyPasswordEntry,
  encryptPasswordEntry,
  generatePassword,
  type PasswordEntry,
} from "../lib/entries";
import { describeError, isConflict } from "../lib/errors";
import {
  hostFromUrl,
  initials,
  passwordStrength,
  tagsFromInput,
  tagsToInput,
} from "../lib/format";
import {
  avatar,
  chip,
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
  dto: PasswordItemDto;
  entry: PasswordEntry;
}

function byTitle(a: Row, b: Row): number {
  if (a.entry.favorite !== b.entry.favorite) return a.entry.favorite ? -1 : 1;
  return (
    a.entry.title.localeCompare(b.entry.title) ||
    a.entry.username.localeCompare(b.entry.username)
  );
}

export function createPasswordsScreen(ctx: AppContext): Screen {
  let rows: Row[] = [];
  let loading = false;
  let error: string | null = null;
  let loadedAt = 0;
  let search = "";
  let requestSeq = 0;

  const subtitle = el("p", { class: "km-muted", text: "Unlock to view" });
  const head = screenHead("Passwords", "", undefined);
  head.querySelector("p")?.replaceWith(subtitle);

  const searchEl = searchField(
    "Search title, site, username or tag",
    (value) => {
      search = value;
      renderList();
    },
  );
  const list = el("div", { class: "km-list", role: "list" });
  const root = el("div", { class: "km-screen" }, head, searchEl, list);

  function filtered(): Row[] {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter(({ entry }) =>
      [
        entry.title,
        entry.url,
        entry.username,
        entry.folder ?? "",
        entry.tags.join(" "),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }

  function updateHeader(): void {
    subtitle.textContent = ctx.vault.unlocked
      ? rows.length === 0
        ? "One encrypted vault for every login"
        : `${rows.length} ${rows.length === 1 ? "login" : "logins"}`
      : "Unlock to view";
    searchEl.hidden = !ctx.vault.unlocked;
  }

  function renderList(): void {
    updateHeader();
    if (!ctx.vault.unlocked) {
      list.replaceChildren(vaultGate(ctx, "Passwords"));
      return;
    }
    if (loading) {
      list.replaceChildren(loadingRows(5));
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
    const visible = filtered();
    if (visible.length === 0) {
      list.replaceChildren(
        rows.length === 0
          ? emptyState(
              "key",
              "No passwords yet",
              "Add your first login. It is encrypted on this phone before it reaches Keep.",
              "Add password",
              () => openForm(null),
            )
          : emptyState(
              "search",
              "No matches",
              "Try a different title, site, username or tag.",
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
      ...visible.map((row) => {
        const main = el(
          "button",
          {
            class: "km-row-main",
            type: "button",
            onClick: () => openDetail(row),
          },
          avatar(row.entry.title || "Untitled"),
          el(
            "span",
            { class: "km-row-text" },
            el(
              "span",
              { class: "km-row-title" },
              row.entry.title || "Untitled",
              row.entry.favorite
                ? icon("starFilled", "km-star is-filled")
                : null,
            ),
            el(
              "span",
              { class: "km-row-sub" },
              row.entry.username || "No username",
              row.entry.url
                ? el("span", {
                    class: "km-row-dot",
                    text: " · ",
                  })
                : null,
              row.entry.url ? hostFromUrl(row.entry.url) : null,
            ),
          ),
        );
        const copy = el(
          "button",
          {
            class: "km-iconbtn",
            type: "button",
            "aria-label": `Copy password for ${row.entry.title || "entry"}`,
            onClick: async (event: Event) => {
              event.stopPropagation();
              await ctx.copy(
                row.entry.password,
                `Password for ${row.entry.title || "entry"}`,
              );
            },
          },
          icon("copy"),
        );
        return el(
          "div",
          { class: "km-row", role: "listitem" },
          main,
          el("div", { class: "km-row-actions" }, copy),
        );
      }),
    );
  }

  async function load(force = false): Promise<void> {
    if (!ctx.vault.unlocked) {
      loading = false;
      renderList();
      return;
    }
    if (!force && Date.now() - loadedAt < 20_000 && rows.length > 0) return;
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
      const { items } = await ctx.client.passwords.list();
      const decrypted: Row[] = [];
      for (const dto of items) {
        decrypted.push({ dto, entry: await decryptPasswordEntry(key, dto) });
      }
      if (seq !== requestSeq) return;
      rows = decrypted.sort(byTitle);
      loadedAt = Date.now();
    } catch (caught) {
      if (seq !== requestSeq) return;
      error = describeError(caught, "Passwords could not be loaded.");
      ctx.handleFailure(caught, error);
    } finally {
      key.fill(0);
      if (seq === requestSeq) {
        loading = false;
        renderList();
      }
    }
  }

  function detailRow(
    label: string,
    value: string,
    options: {
      mask?: boolean;
      copyLabel?: string;
      monospace?: boolean;
      href?: string;
    } = {},
  ): HTMLElement {
    const text = el("span", {
      class: `km-detail-value${options.monospace ? " km-mono" : ""}`,
      text: value || "—",
    });
    if (options.mask && value) text.textContent = "••••••••••••";
    const actions: HTMLElement[] = [];
    if (options.mask && value) {
      const toggle = el(
        "button",
        {
          class: "km-iconbtn",
          type: "button",
          "aria-label": `Show ${label}`,
          onClick: () => {
            void (async () => {
              const shown = text.dataset.shown === "true";
              if (!shown && !(await ctx.requireBiometric(`Reveal ${label}`))) {
                return;
              }
              text.dataset.shown = shown ? "false" : "true";
              text.textContent = shown ? "••••••••••••" : value;
              toggle.replaceChildren(icon(shown ? "eye" : "eyeOff"));
            })();
          },
        },
        icon("eye"),
      );
      actions.push(toggle);
    }
    if (options.copyLabel && value) {
      actions.push(
        el(
          "button",
          {
            class: "km-iconbtn",
            type: "button",
            "aria-label": `Copy ${label}`,
            onClick: () =>
              void ctx.copy(value, options.copyLabel ?? label, {
                clearSeconds: 45,
              }),
          },
          icon("copy"),
        ),
      );
    }
    if (options.href && value) {
      actions.push(
        el(
          "button",
          {
            class: "km-iconbtn",
            type: "button",
            "aria-label": "Open website",
            onClick: () => ctx.openExternal(options.href!),
          },
          icon("external"),
        ),
      );
    }
    return el(
      "div",
      { class: "km-detail-row" },
      el("span", { class: "km-detail-label", text: label }),
      el("div", { class: "km-detail-main" }, text),
      actions.length > 0
        ? el("div", { class: "km-detail-actions" }, ...actions)
        : null,
    );
  }

  function openDetail(row: Row): void {
    const sheet = ctx.openSheet({
      title: row.entry.title || "Untitled",
      subtitle: [row.entry.username, hostFromUrl(row.entry.url)]
        .filter(Boolean)
        .join(" · "),
      body: el(
        "div",
        { class: "km-detail" },
        el(
          "div",
          { class: "km-detail-avatar" },
          el("span", { text: initials(row.entry.title || "Untitled") }),
        ),
        detailRow("Username", row.entry.username, {
          copyLabel: "Username",
          monospace: true,
        }),
        detailRow("Password", row.entry.password, {
          mask: true,
          copyLabel: "Password",
          monospace: true,
        }),
        detailRow("Website", row.entry.url, {
          copyLabel: "Website",
          href: row.entry.url
            ? (safeUrl(row.entry.url) ?? undefined)
            : undefined,
        }),
        row.entry.folder ? detailRow("Folder", row.entry.folder) : null,
        row.entry.tags.length > 0
          ? el(
              "div",
              { class: "km-detail-row" },
              el("span", { class: "km-detail-label", text: "Tags" }),
              el(
                "div",
                { class: "km-detail-main km-tags" },
                ...row.entry.tags.map((tag) => chip(tag)),
              ),
            )
          : null,
        row.entry.notes
          ? el(
              "div",
              { class: "km-detail-notes" },
              el("span", { class: "km-detail-label", text: "Notes" }),
              el("p", { text: row.entry.notes }),
            )
          : null,
      ),
      footer: el(
        "div",
        { class: "km-sheet-actions km-sheet-actions--spread" },
        el(
          "button",
          {
            class: "km-btn km-btn--ghost km-btn--danger",
            type: "button",
            onClick: () => {
              const target = row;
              sheet.close();
              void confirmDelete(target);
            },
          },
          icon("trash"),
          el("span", { text: "Delete" }),
        ),
        el(
          "div",
          { class: "km-sheet-actions" },
          el(
            "button",
            {
              class: "km-btn km-btn--ghost",
              type: "button",
              "aria-label": row.entry.favorite ? "Remove favorite" : "Favorite",
              onClick: () => void toggleFavorite(row),
            },
            icon(row.entry.favorite ? "starFilled" : "star"),
          ),
          el(
            "button",
            {
              class: "km-btn km-btn--primary",
              type: "button",
              onClick: () => {
                sheet.close();
                openForm(row);
              },
            },
            icon("edit"),
            el("span", { text: "Edit" }),
          ),
        ),
      ),
    });
  }

  async function toggleFavorite(row: Row): Promise<void> {
    const key = ctx.vault.keyCopy();
    const vaultId = ctx.vault.vaultId;
    if (!key || !vaultId) return;
    const entry = { ...row.entry, favorite: !row.entry.favorite };
    try {
      const encrypted = await encryptPasswordEntry(
        key,
        vaultId,
        row.dto.id,
        entry,
      );
      const result = await ctx.client.passwords.update(row.dto.id, {
        ...encrypted,
        encryptionVersion: 1,
        expectedVersion: row.dto.version,
      });
      rows = rows
        .map((current) =>
          current.dto.id === row.dto.id ? { dto: result.item, entry } : current,
        )
        .sort(byTitle);
      renderList();
      ctx.toast(entry.favorite ? "Added to favorites" : "Removed favorite");
    } catch (caught) {
      ctx.toast(
        describeError(caught, "The favorite could not be saved."),
        "danger",
      );
      ctx.handleFailure(caught, "The favorite could not be saved.");
    } finally {
      key.fill(0);
    }
  }

  function openForm(row: Row | null): void {
    if (!ctx.vault.unlocked) {
      ctx.promptUnlock();
      return;
    }
    const target = row;
    const editing = target !== null;
    const formId = `pw-form-${crypto.randomUUID()}`;
    const value = target ? { ...target.entry } : emptyPasswordEntry();
    const title = textInput({
      value: value.title,
      placeholder: "GitHub",
      required: true,
      name: "title",
      autofocus: true,
    });
    const url = textInput({
      value: value.url,
      placeholder: "https://github.com",
      type: "url",
      inputmode: "url",
      name: "url",
    });
    const username = textInput({
      value: value.username,
      placeholder: "octocat@example.com",
      name: "username",
    });
    const password = textInput({
      value: value.password,
      placeholder: "Enter or generate a password",
      type: "password",
      name: "password",
      autocomplete: "new-password",
    });
    const notes = el("textarea", {
      class: "km-input km-textarea",
      rows: 3,
      placeholder: "Recovery codes, security questions, anything useful",
      name: "notes",
    }) as HTMLTextAreaElement;
    notes.value = value.notes;
    const folder = textInput({
      value: value.folder ?? "",
      placeholder: "Work, Personal, Banking",
      name: "folder",
    });
    const tags = textInput({
      value: tagsToInput(value.tags),
      placeholder: "work, admin",
      name: "tags",
    });
    const favorite = el("input", {
      type: "checkbox",
      name: "favorite",
      checked: value.favorite,
    }) as HTMLInputElement;

    const errorBox = formError();
    const strength = el("div", { class: "km-strength" });
    const updateStrength = () => {
      const state = passwordStrength(password.value);
      strength.className = `km-strength km-strength--${state.score}`;
      strength.title = state.label;
      strength.style.setProperty(
        "--km-strength",
        `${(state.score / 4) * 100}%`,
      );
    };
    password.addEventListener("input", updateStrength);
    updateStrength();

    const reveal = el(
      "button",
      {
        class: "km-input-icon",
        type: "button",
        "aria-label": "Show password",
        onClick: () => {
          const showing = password.type === "text";
          password.type = showing ? "password" : "text";
          reveal.replaceChildren(icon(showing ? "eye" : "eyeOff"));
        },
      },
      icon("eye"),
    );
    const generate = el("button", {
      class: "km-btn km-btn--ghost km-btn--small",
      type: "button",
      text: "Generate",
      onClick: () => {
        password.value = generatePassword(20);
        password.type = "text";
        reveal.replaceChildren(icon("eyeOff"));
        updateStrength();
      },
    });

    const form = el(
      "form",
      { class: "km-form", id: formId, novalidate: true },
      errorBox,
      field("Title", title),
      field("Website", url),
      field("Username or email", username),
      field(
        "Password",
        el(
          "span",
          { class: "km-input-stack" },
          el("span", { class: "km-input-with-icon" }, password, reveal),
          strength,
        ),
      ),
      el(
        "div",
        { class: "km-inline-actions" },
        generate,
        el("span", {
          class: "km-field-hint",
          text: "Generated locally with your device's secure random source.",
        }),
      ),
      field("Notes", notes),
      field("Folder", folder),
      field("Tags", tags, "Separate tags with commas."),
      el(
        "label",
        { class: "km-check" },
        favorite,
        el("span", { text: "Favorite this login" }),
      ),
    );

    const submit = primaryButton(editing ? "Save changes" : "Add password");
    submit.setAttribute("form", formId);
    const sheet = ctx.openSheet({
      title: editing ? "Edit password" : "Add password",
      subtitle: "Encrypted on this phone before it is saved.",
      body: form,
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
      const entry: PasswordEntry = {
        title: title.value.trim(),
        url: url.value.trim(),
        username: username.value.trim(),
        password: password.value,
        notes: notes.value,
        folder: folder.value.trim() || null,
        tags: tagsFromInput(tags.value),
        favorite: favorite.checked,
      };
      if (!entry.title) {
        setFormError(errorBox, "A title is required.");
        title.focus();
        return;
      }
      const key = ctx.vault.keyCopy();
      const vaultId = ctx.vault.vaultId;
      if (!key || !vaultId) {
        setFormError(errorBox, "Unlock the vault before saving.");
        return;
      }
      submit.disabled = true;
      submit.textContent = editing ? "Saving…" : "Adding…";
      try {
        if (target) {
          const encrypted = await encryptPasswordEntry(
            key,
            vaultId,
            target.dto.id,
            entry,
          );
          const result = await ctx.client.passwords.update(target.dto.id, {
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
            .sort(byTitle);
          ctx.toast("Password updated");
        } else {
          const id = crypto.randomUUID();
          const encrypted = await encryptPasswordEntry(key, vaultId, id, entry);
          const result = await ctx.client.passwords.create({
            id,
            ...encrypted,
            encryptionVersion: 1,
          });
          rows = [{ dto: result.item, entry }, ...rows].sort(byTitle);
          ctx.toast("Password encrypted and saved");
        }
        loadedAt = Date.now();
        sheet.close();
        renderList();
      } catch (caught) {
        setFormError(
          errorBox,
          isConflict(caught)
            ? "This password changed on another device. Close this form and reopen it to get the latest version."
            : describeError(caught, "The password could not be saved."),
        );
        ctx.handleFailure(caught, "The password could not be saved.");
      } finally {
        key.fill(0);
        submit.disabled = false;
        submit.textContent = editing ? "Save changes" : "Add password";
      }
    }
  }

  async function confirmDelete(row: Row): Promise<void> {
    const confirmed = await ctx.confirm({
      title: "Delete this password?",
      body: `“${row.entry.title || "Untitled"}” will be removed from every device. This cannot be undone.`,
      confirmLabel: "Delete password",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await ctx.client.passwords.delete(row.dto.id, row.dto.version);
      rows = rows.filter((current) => current.dto.id !== row.dto.id);
      renderList();
      ctx.toast("Password deleted");
    } catch (caught) {
      ctx.toast(
        describeError(caught, "The password could not be deleted."),
        "danger",
      );
      ctx.handleFailure(caught, "The password could not be deleted.");
    }
  }

  return {
    root,
    show: () => {
      if (!ctx.vault.unlocked) renderList();
      else void load();
    },
    hide: () => undefined,
    onVaultChange: () => {
      if (!ctx.vault.unlocked) {
        rows = [];
        loadedAt = 0;
        loading = false;
        error = null;
        requestSeq += 1;
        renderList();
        return;
      }
      renderList();
      if (ctx.isActive("passwords")) void load(true);
    },
    add: () => openForm(null),
  };
}

function safeUrl(value: string): string | null {
  try {
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}
