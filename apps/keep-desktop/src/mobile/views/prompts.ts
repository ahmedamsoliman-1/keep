import type { PromptItemDto } from "@keephq/api-contract";

import type { AppContext, Screen } from "../context";
import { el, icon } from "../lib/dom";
import {
  decryptPromptEntry,
  emptyPromptEntry,
  encryptPromptEntry,
  type PromptEntry,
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
  dto: PromptItemDto;
  entry: PromptEntry;
}

function byTitle(a: Row, b: Row): number {
  return (
    a.entry.title.localeCompare(b.entry.title) ||
    a.dto.updatedAt.localeCompare(b.dto.updatedAt)
  );
}

export function createPromptsScreen(ctx: AppContext): Screen {
  let rows: Row[] = [];
  let loading = false;
  let error: string | null = null;
  let loadedAt = 0;
  let search = "";
  let requestSeq = 0;

  const subtitle = el("p", { class: "km-muted", text: "Unlock to view" });
  const head = screenHead("Prompts", "", undefined);
  head.querySelector("p")?.replaceWith(subtitle);
  const searchEl = searchField("Search prompts, bodies or tags", (value) => {
    search = value;
    renderList();
  });
  const list = el("div", { class: "km-list", role: "list" });
  const root = el("div", { class: "km-screen" }, head, searchEl, list);

  function filtered(): Row[] {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter(({ entry }) =>
      [entry.title, entry.body, entry.tags.join(" ")]
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }

  function updateHeader(): void {
    subtitle.textContent = ctx.vault.unlocked
      ? rows.length === 0
        ? "Reusable prompts, one copy away"
        : `${rows.length} ${rows.length === 1 ? "prompt" : "prompts"}`
      : "Unlock to view";
    searchEl.hidden = !ctx.vault.unlocked;
  }

  function renderList(): void {
    updateHeader();
    if (!ctx.vault.unlocked) {
      list.replaceChildren(vaultGate(ctx, "Prompts"));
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
              "prompt",
              "No prompts yet",
              "Save a reusable prompt and copy it from any Keep device.",
              "Add prompt",
              () => openForm(null),
            )
          : emptyState(
              "search",
              "No matches",
              "Try a different title, body or tag.",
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
            class: "km-row-main km-row-main--stacked",
            type: "button",
            onClick: () => openDetail(row),
          },
          el("span", { class: "km-prompt-icon" }, icon("prompt")),
          el(
            "span",
            { class: "km-row-text" },
            el("span", {
              class: "km-row-title",
              text: row.entry.title || "Untitled prompt",
            }),
            el("span", {
              class: "km-row-sub km-row-sub--clamp",
              text: snippet(row.entry.body || "No content yet", 150),
            }),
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
            "aria-label": `Copy ${row.entry.title || "prompt"}`,
            onClick: (event: Event) => {
              event.stopPropagation();
              void ctx.copy(
                row.entry.body,
                `Prompt “${row.entry.title || "Untitled"}”`,
                { clearSeconds: 90 },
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
      const { items } = await ctx.client.prompts.list();
      const decrypted: Row[] = [];
      for (const dto of items) {
        decrypted.push({ dto, entry: await decryptPromptEntry(key, dto) });
      }
      if (seq !== requestSeq) return;
      rows = decrypted.sort(byTitle);
      loadedAt = Date.now();
    } catch (caught) {
      if (seq !== requestSeq) return;
      error = describeError(caught, "Prompts could not be loaded.");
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
    const sheet = ctx.openSheet({
      title: row.entry.title || "Untitled prompt",
      subtitle: row.entry.tags.length
        ? row.entry.tags.join(" · ")
        : "Encrypted prompt",
      body: el(
        "div",
        { class: "km-prompt-detail" },
        el("pre", {
          class: "km-prompt-body",
          text: row.entry.body || "No content yet.",
        }),
        row.entry.tags.length > 0
          ? el(
              "div",
              { class: "km-tags" },
              ...row.entry.tags.map((tag) => chip(tag)),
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
              onClick: () => {
                void ctx.copy(
                  row.entry.body,
                  `Prompt “${row.entry.title || "Untitled"}”`,
                  { clearSeconds: 90 },
                );
              },
            },
            icon("copy"),
            el("span", { text: "Copy" }),
          ),
          el(
            "button",
            {
              class: "km-btn km-btn--ghost",
              type: "button",
              "aria-label": "Edit prompt",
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
    const value = target ? { ...target.entry } : emptyPromptEntry();
    const formId = `prompt-form-${crypto.randomUUID()}`;
    const errorBox = formError();
    const title = textInput({
      value: value.title,
      placeholder: "Code review",
      required: true,
      name: "title",
      autofocus: true,
    });
    const body = textArea({
      value: value.body,
      placeholder: "Write the reusable prompt…",
      rows: 8,
      name: "body",
    });
    const tags = textInput({
      value: tagsToInput(value.tags),
      placeholder: "review, backend",
      name: "tags",
    });

    const form = el(
      "form",
      { class: "km-form", id: formId, novalidate: true },
      errorBox,
      field("Title", title),
      field("Prompt", body),
      field("Tags", tags, "Separate tags with commas."),
    );

    const submit = primaryButton(editing ? "Save changes" : "Add prompt");
    submit.setAttribute("form", formId);
    const sheet = ctx.openSheet({
      title: editing ? "Edit prompt" : "Add prompt",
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
      const entry: PromptEntry = {
        title: title.value.trim(),
        body: body.value,
        tags: tagsFromInput(tags.value),
      };
      if (!entry.title) {
        setFormError(errorBox, "A title is required.");
        title.focus();
        return;
      }
      if (!entry.body.trim()) {
        setFormError(errorBox, "Write the prompt before saving.");
        body.focus();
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
          const encrypted = await encryptPromptEntry(
            key,
            vaultId,
            target.dto.id,
            entry,
          );
          const result = await ctx.client.prompts.update(target.dto.id, {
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
          ctx.toast("Prompt updated");
        } else {
          const id = crypto.randomUUID();
          const encrypted = await encryptPromptEntry(key, vaultId, id, entry);
          const result = await ctx.client.prompts.create({
            id,
            ...encrypted,
            encryptionVersion: 1,
          });
          rows = [{ dto: result.item, entry }, ...rows].sort(byTitle);
          ctx.toast("Prompt encrypted and saved");
        }
        loadedAt = Date.now();
        sheet.close();
        renderList();
      } catch (caught) {
        setFormError(
          errorBox,
          isConflict(caught)
            ? "This prompt changed on another device. Close this form and reopen it."
            : describeError(caught, "The prompt could not be saved."),
        );
        ctx.handleFailure(caught, "The prompt could not be saved.");
      } finally {
        key.fill(0);
        submit.disabled = false;
        submit.textContent = editing ? "Save changes" : "Add prompt";
      }
    }
  }

  async function confirmDelete(row: Row): Promise<void> {
    const confirmed = await ctx.confirm({
      title: "Delete this prompt?",
      body: `“${row.entry.title || "Untitled"}” will be removed from every device. This cannot be undone.`,
      confirmLabel: "Delete prompt",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await ctx.client.prompts.delete(row.dto.id, row.dto.version);
      rows = rows.filter((current) => current.dto.id !== row.dto.id);
      renderList();
      ctx.toast("Prompt deleted");
    } catch (caught) {
      ctx.toast(
        describeError(caught, "The prompt could not be deleted."),
        "danger",
      );
      ctx.handleFailure(caught, "The prompt could not be deleted.");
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
      if (ctx.isActive("prompts")) void load(true);
    },
    add: () => openForm(null),
  };
}
