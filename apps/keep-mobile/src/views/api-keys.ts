import type { ApiKeyItemDto } from "@keephq/api-contract";

import type { AppContext, Screen } from "../context";
import { el, icon } from "../lib/dom";
import {
  decryptApiKeyEntry,
  emptyApiKeyEntry,
  encryptApiKeyEntry,
  expiryStatus,
  formatExpiry,
  maskApiKey,
  type ApiKeyEntry,
} from "../lib/entries";
import { describeError, isConflict } from "../lib/errors";
import { snippet, tagsFromInput, tagsToInput } from "../lib/format";
import {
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
  textArea,
  textInput,
  vaultGate,
} from "./shared";

interface Row {
  dto: ApiKeyItemDto;
  entry: ApiKeyEntry;
}

type Filter = "all" | "soon" | "expired";

function byExpiryThenName(a: Row, b: Row): number {
  const rank = (row: Row) => {
    const status = expiryStatus(row.entry.expiresAt);
    return status === "expired" ? 0 : status === "soon" ? 1 : 2;
  };
  return (
    rank(a) - rank(b) ||
    (a.entry.expiresAt ?? "9999-12-31").localeCompare(
      b.entry.expiresAt ?? "9999-12-31",
    ) ||
    a.entry.name.localeCompare(b.entry.name)
  );
}

function statusChip(row: Row): HTMLElement {
  const status = expiryStatus(row.entry.expiresAt);
  const tone =
    status === "expired" ? "danger" : status === "soon" ? "warn" : "";
  return chip(formatExpiry(row.entry.expiresAt), tone);
}

export function createApiKeysScreen(ctx: AppContext): Screen {
  let rows: Row[] = [];
  let loading = false;
  let error: string | null = null;
  let loadedAt = 0;
  let search = "";
  let filter: Filter = "all";
  let requestSeq = 0;
  const revealed = new Set<string>();

  const subtitle = el("p", { class: "km-muted", text: "Unlock to view" });
  const head = screenHead("API Keys", "", undefined);
  head.querySelector("p")?.replaceWith(subtitle);
  const searchEl = searchField("Search name, notes or tag", (value) => {
    search = value;
    renderList();
  });
  const filterBar = el("div", {
    class: "km-seg km-seg--wide",
    role: "radiogroup",
    "aria-label": "Expiry filter",
  });
  for (const [value, label] of [
    ["all", "All"],
    ["soon", "Expiring"],
    ["expired", "Expired"],
  ] as Array<[Filter, string]>) {
    filterBar.append(
      el("button", {
        class: `km-seg-btn${value === filter ? " is-active" : ""}`,
        type: "button",
        role: "radio",
        "aria-checked": String(value === filter),
        text: label,
        dataset: { filter: value },
        onClick: () => {
          filter = value;
          for (const button of filterBar.querySelectorAll("button")) {
            const active = (button as HTMLElement).dataset.filter === value;
            button.classList.toggle("is-active", active);
            button.setAttribute("aria-checked", String(active));
          }
          renderList();
        },
      }),
    );
  }
  const list = el("div", { class: "km-list", role: "list" });
  const root = el(
    "div",
    { class: "km-screen" },
    head,
    searchEl,
    filterBar,
    list,
  );

  function filtered(): Row[] {
    const query = search.trim().toLowerCase();
    return rows
      .filter((row) => {
        const status = expiryStatus(row.entry.expiresAt);
        if (filter === "soon" && status !== "soon") return false;
        if (filter === "expired" && status !== "expired") return false;
        if (!query) return true;
        return [row.entry.name, row.entry.notes, row.entry.tags.join(" ")]
          .join(" ")
          .toLowerCase()
          .includes(query);
      })
      .sort(byExpiryThenName);
  }

  function updateHeader(): void {
    const expiring = rows.filter(
      (row) => expiryStatus(row.entry.expiresAt) === "soon",
    ).length;
    subtitle.textContent = ctx.vault.unlocked
      ? rows.length === 0
        ? "Keys with optional expiry dates"
        : expiring > 0
          ? `${rows.length} keys · ${expiring} expiring soon`
          : `${rows.length} ${rows.length === 1 ? "key" : "keys"}`
      : "Unlock to view";
    searchEl.hidden = !ctx.vault.unlocked;
    filterBar.hidden = !ctx.vault.unlocked || rows.length === 0;
  }

  function resetSearch(): void {
    search = "";
    const input = searchEl.querySelector("input");
    if (input) input.value = "";
    renderList();
  }

  function renderList(): void {
    updateHeader();
    if (!ctx.vault.unlocked) {
      list.replaceChildren(vaultGate(ctx, "API keys"));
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
              "apiKey",
              "No API keys yet",
              "Store a key with an optional expiry date and Keep will remind you before it lapses.",
              "Add API key",
              () => openForm(null),
            )
          : emptyState(
              "search",
              "No matches",
              "Try a different name, note, tag or filter.",
              "Clear filters",
              () => {
                filter = "all";
                for (const button of filterBar.querySelectorAll("button")) {
                  const active =
                    (button as HTMLElement).dataset.filter === "all";
                  button.classList.toggle("is-active", active);
                  button.setAttribute("aria-checked", String(active));
                }
                resetSearch();
              },
            ),
      );
      return;
    }

    list.replaceChildren(
      ...visible.map((row) => {
        const isRevealed = revealed.has(row.dto.id);
        const status = expiryStatus(row.entry.expiresAt);
        const main = el(
          "button",
          {
            class: "km-row-main km-row-main--stacked",
            type: "button",
            onClick: () => openDetail(row),
          },
          el("span", { class: "km-prompt-icon" }, icon("apiKey")),
          el(
            "span",
            { class: "km-row-text" },
            el(
              "span",
              { class: "km-row-title" },
              el("span", {
                class: "km-row-title--muted",
                text: row.entry.name || "Untitled key",
              }),
              status === "expired" || status === "soon"
                ? chip(
                    status === "expired" ? "Expired" : "Soon",
                    status === "expired" ? "danger" : "warn",
                  )
                : null,
            ),
            el("span", {
              class: "km-row-sub km-mono",
              text: isRevealed ? row.entry.key : maskApiKey(row.entry.key),
            }),
            row.entry.notes
              ? el("span", {
                  class: "km-row-sub km-row-sub--clamp",
                  text: snippet(row.entry.notes, 100),
                })
              : null,
            row.entry.tags.length > 0
              ? el(
                  "span",
                  { class: "km-tags km-tags--row" },
                  ...row.entry.tags.slice(0, 3).map((tag) => chip(tag)),
                )
              : null,
          ),
        );
        const copy = el(
          "button",
          {
            class: "km-iconbtn",
            type: "button",
            "aria-label": `Copy ${row.entry.name || "API key"}`,
            onClick: (event: Event) => {
              event.stopPropagation();
              void ctx.copy(
                row.entry.key,
                `API key “${row.entry.name || "Untitled"}”`,
                { clearSeconds: 60 },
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
      const { items } = await ctx.client.apiKeys.list();
      const decrypted: Row[] = [];
      for (const dto of items) {
        decrypted.push({ dto, entry: await decryptApiKeyEntry(key, dto) });
      }
      if (seq !== requestSeq) return;
      rows = decrypted.sort(byExpiryThenName);
      loadedAt = Date.now();
    } catch (caught) {
      if (seq !== requestSeq) return;
      error = describeError(caught, "API keys could not be loaded.");
      ctx.handleFailure(caught, error);
    } finally {
      key.fill(0);
      if (seq === requestSeq) {
        loading = false;
        renderList();
      }
    }
  }

  function openDetail(row: Row): void {
    let isRevealed = revealed.has(row.dto.id);
    const keyValue = el("span", {
      class: "km-mono",
      text: isRevealed ? row.entry.key : maskApiKey(row.entry.key),
    });
    const reveal = el(
      "button",
      {
        class: "km-iconbtn",
        type: "button",
        "aria-label": isRevealed ? "Hide key" : "Reveal key",
        onClick: () => {
          void (async () => {
            if (
              !isRevealed &&
              !(await ctx.requireBiometric("Reveal this API key"))
            ) {
              return;
            }
            isRevealed = !isRevealed;
            if (isRevealed) revealed.add(row.dto.id);
            else revealed.delete(row.dto.id);
            keyValue.textContent = isRevealed
              ? row.entry.key
              : maskApiKey(row.entry.key);
            reveal.replaceChildren(icon(isRevealed ? "eyeOff" : "eye"));
            reveal.setAttribute(
              "aria-label",
              isRevealed ? "Hide key" : "Reveal key",
            );
          })();
        },
      },
      icon(isRevealed ? "eyeOff" : "eye"),
    );
    const copy = el(
      "button",
      {
        class: "km-iconbtn",
        type: "button",
        "aria-label": "Copy key",
        onClick: () =>
          void ctx.copy(
            row.entry.key,
            `API key “${row.entry.name || "Untitled"}”`,
            {
              clearSeconds: 60,
            },
          ),
      },
      icon("copy"),
    );

    const body = el(
      "div",
      { class: "km-detail" },
      el(
        "div",
        { class: "km-detail-row" },
        el("span", { class: "km-detail-label", text: "Key" }),
        el("span", { class: "km-detail-main" }, keyValue),
        el("span", { class: "km-detail-actions" }, reveal, copy),
      ),
      el(
        "div",
        { class: "km-detail-row" },
        el("span", { class: "km-detail-label", text: "Expiry" }),
        el("span", { class: "km-detail-main" }, statusChip(row)),
      ),
      row.entry.tags.length > 0
        ? el(
            "div",
            { class: "km-detail-row" },
            el("span", { class: "km-detail-label", text: "Tags" }),
            el(
              "span",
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
    );

    const sheet = ctx.openSheet({
      title: row.entry.name || "Untitled key",
      subtitle: "Encrypted API key",
      body,
      footer: el(
        "div",
        { class: "km-sheet-actions km-sheet-actions--spread" },
        el(
          "button",
          {
            class: "km-btn km-btn--ghost km-btn--danger",
            type: "button",
            onClick: () => {
              sheet.close();
              void confirmDelete(row);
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
              class: "km-btn km-btn--primary",
              type: "button",
              onClick: () =>
                void ctx.copy(
                  row.entry.key,
                  `API key “${row.entry.name || "Untitled"}”`,
                  { clearSeconds: 60 },
                ),
            },
            icon("copy"),
            el("span", { text: "Copy key" }),
          ),
          el(
            "button",
            {
              class: "km-btn km-btn--ghost",
              type: "button",
              "aria-label": "Edit API key",
              onClick: () => {
                sheet.close();
                openForm(row);
              },
            },
            icon("edit"),
          ),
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
    const value = target ? { ...target.entry } : emptyApiKeyEntry();
    const formId = `api-key-form-${crypto.randomUUID()}`;
    const errorBox = formError();
    const name = textInput({
      value: value.name,
      placeholder: "Stripe production",
      required: true,
      name: "name",
      autofocus: true,
    });
    const key = textArea({
      value: value.key,
      placeholder: "sk_live_…",
      rows: 3,
      name: "key",
    });
    const expires = textInput({
      value: value.expiresAt ?? "",
      type: "date",
      name: "expiresAt",
    });
    const tags = textInput({
      value: tagsToInput(value.tags),
      placeholder: "stripe, payments",
      name: "tags",
    });
    const notes = textArea({
      value: value.notes,
      placeholder: "Rotate every 90 days. Used by the billing service.",
      rows: 3,
      name: "notes",
    });

    const form = el(
      "form",
      { class: "km-form", id: formId, novalidate: true },
      errorBox,
      field("Name", name),
      field("API key", key),
      field("Expiry date", expires, "Optional."),
      field("Tags", tags, "Separate tags with commas."),
      field("Notes", notes),
    );

    const submit = primaryButton(editing ? "Save changes" : "Add API key");
    submit.setAttribute("form", formId);
    const sheet = ctx.openSheet({
      title: editing ? "Edit API key" : "Add API key",
      subtitle: "Encrypted on this phone before it is saved.",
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
      const entry: ApiKeyEntry = {
        name: name.value.trim(),
        key: key.value.trim(),
        expiresAt: expires.value || null,
        notes: notes.value,
        tags: tagsFromInput(tags.value),
      };
      if (!entry.name) {
        setFormError(errorBox, "A name is required.");
        name.focus();
        return;
      }
      if (!entry.key) {
        setFormError(errorBox, "The API key value is required.");
        key.focus();
        return;
      }
      const vaultKey = ctx.vault.keyCopy();
      const vaultId = ctx.vault.vaultId;
      if (!vaultKey || !vaultId) {
        setFormError(errorBox, "Unlock the vault before saving.");
        return;
      }
      submit.disabled = true;
      submit.textContent = editing ? "Saving…" : "Adding…";
      try {
        if (target) {
          const encrypted = await encryptApiKeyEntry(
            vaultKey,
            vaultId,
            target.dto.id,
            entry,
          );
          const result = await ctx.client.apiKeys.update(target.dto.id, {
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
            .sort(byExpiryThenName);
          ctx.toast("API key updated");
        } else {
          const id = crypto.randomUUID();
          const encrypted = await encryptApiKeyEntry(
            vaultKey,
            vaultId,
            id,
            entry,
          );
          const result = await ctx.client.apiKeys.create({
            id,
            ...encrypted,
            encryptionVersion: 1,
          });
          rows = [{ dto: result.item, entry }, ...rows].sort(byExpiryThenName);
          ctx.toast("API key encrypted and saved");
        }
        loadedAt = Date.now();
        sheet.close();
        renderList();
      } catch (caught) {
        setFormError(
          errorBox,
          isConflict(caught)
            ? "This key changed on another device. Close this form and reopen it."
            : describeError(caught, "The API key could not be saved."),
        );
        ctx.handleFailure(caught, "The API key could not be saved.");
      } finally {
        vaultKey.fill(0);
        submit.disabled = false;
        submit.textContent = editing ? "Save changes" : "Add API key";
      }
    }
  }

  async function confirmDelete(row: Row): Promise<void> {
    const confirmed = await ctx.confirm({
      title: "Delete this API key?",
      body: `“${row.entry.name || "Untitled"}” will be removed from every device. This cannot be undone.`,
      confirmLabel: "Delete key",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await ctx.client.apiKeys.delete(row.dto.id, row.dto.version);
      rows = rows.filter((current) => current.dto.id !== row.dto.id);
      revealed.delete(row.dto.id);
      renderList();
      ctx.toast("API key deleted");
    } catch (caught) {
      ctx.toast(
        describeError(caught, "The API key could not be deleted."),
        "danger",
      );
      ctx.handleFailure(caught, "The API key could not be deleted.");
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
        revealed.clear();
        renderList();
        return;
      }
      renderList();
      if (ctx.isActive("apiKeys")) void load(true);
    },
    add: () => openForm(null),
  };
}
