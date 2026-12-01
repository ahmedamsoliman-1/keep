import type { ClipboardItemDto } from "@keephq/api-contract";
import { detectSensitivity } from "@keephq/domain";

import type { AppContext, Screen } from "../context";
import { el, icon } from "../lib/dom";
import { describeError, isNotFound } from "../lib/errors";
import { plural, relativeTime } from "../lib/format";
import {
  chip,
  emptyState,
  loadingRows,
  screenHead,
  searchField,
} from "./shared";

type Mode = "temporary" | "once" | "pinned";

const ORIGIN_LABEL: Record<string, string> = {
  web: "Web",
  vscode: "VS Code",
  macos: "Mac",
  windows: "Windows",
  android: "Android",
  ios: "iPhone",
};

function contentIcon(item: ClipboardItemDto): Parameters<typeof icon>[0] {
  if (item.sensitivity !== "normal") return "shield";
  switch (item.contentType) {
    case "url":
      return "external";
    case "code":
    case "json":
    case "command":
      return "code";
    default:
      return "clipboard";
  }
}

export function createClipboardScreen(ctx: AppContext): Screen {
  let items: ClipboardItemDto[] = [];
  let loading = false;
  let error: string | null = null;
  let loadedAt = 0;
  let requestSeq = 0;
  let poll: ReturnType<typeof setInterval> | null = null;
  let visible = false;
  let mode: Mode = "temporary";
  let sending = false;
  let search = "";

  const subtitle = el("p", {
    class: "km-muted",
    text: "Text that moves between your devices",
  });
  const refresh = el(
    "button",
    {
      class: "km-iconbtn",
      type: "button",
      "aria-label": "Refresh clipboard history",
      onClick: () => void load(true),
    },
    icon("refresh"),
  );
  const head = screenHead("Clipboard", "", refresh);
  head.querySelector("p")?.replaceWith(subtitle);

  const composer = el("textarea", {
    class: "km-input km-textarea km-compose-input",
    rows: 3,
    placeholder: "Paste or type text to send to Keep",
    "aria-label": "Text to send to Keep",
    maxlength: 1_048_576,
  }) as HTMLTextAreaElement;
  const hint = el("p", { class: "km-compose-hint", hidden: true });
  const send = el("button", {
    class: "km-btn km-btn--primary",
    type: "button",
    text: "Send",
    "aria-label": "Send text to Keep",
  }) as HTMLButtonElement;
  const modeTemporary = el("button", {
    class: "km-seg-btn is-active",
    type: "button",
    text: "Temporary",
    role: "radio",
    "aria-checked": "true",
  }) as HTMLButtonElement;
  const modeOnce = el("button", {
    class: "km-seg-btn",
    type: "button",
    text: "One-time",
    role: "radio",
    "aria-checked": "false",
  }) as HTMLButtonElement;
  const modePinned = el("button", {
    class: "km-seg-btn",
    type: "button",
    text: "Pinned",
    role: "radio",
    "aria-checked": "false",
  }) as HTMLButtonElement;
  const modeButtons = [modeTemporary, modeOnce, modePinned];

  function setMode(next: Mode): void {
    mode = next;
    for (const button of modeButtons) {
      const selected =
        (button === modeTemporary && mode === "temporary") ||
        (button === modeOnce && mode === "once") ||
        (button === modePinned && mode === "pinned");
      button.classList.toggle("is-active", selected);
      button.setAttribute("aria-checked", String(selected));
    }
  }
  modeTemporary.addEventListener("click", () => setMode("temporary"));
  modeOnce.addEventListener("click", () => setMode("once"));
  modePinned.addEventListener("click", () => setMode("pinned"));

  const contentType = el("select", {
    class: "km-input km-select",
    "aria-label": "Clipboard content type",
  }) as HTMLSelectElement;
  const contentTypes: Array<[string, string]> = [
    ["", "Auto-detect"],
    ["text", "Text"],
    ["url", "URL"],
    ["code", "Code"],
    ["json", "JSON"],
    ["command", "Command"],
  ];
  for (const [value, label] of contentTypes) {
    contentType.append(el("option", { value, text: label }));
  }
  const language = el("input", {
    class: "km-input",
    type: "text",
    placeholder: "Language (optional)",
    "aria-label": "Clipboard language",
    maxlength: 50,
    autocomplete: "off",
    autocapitalize: "none",
    spellcheck: "false",
  }) as HTMLInputElement;
  const formatOptions = el(
    "details",
    { class: "km-compose-options" },
    el("summary", { text: "Format options (optional)" }),
    el("div", { class: "km-compose-options-grid" }, contentType, language),
  );

  const compose = el(
    "section",
    { class: "km-compose" },
    el(
      "div",
      { class: "km-compose-head" },
      el("h2", { text: "Share to Keep" }),
      el("span", {
        class: "km-compose-note",
        text: "Ends up on your other devices",
      }),
    ),
    composer,
    hint,
    formatOptions,
    el(
      "div",
      { class: "km-compose-row" },
      el(
        "div",
        {
          class: "km-seg",
          role: "radiogroup",
          "aria-label": "Retention mode",
        },
        modeTemporary,
        modeOnce,
        modePinned,
      ),
      send,
    ),
  );

  const list = el("div", { class: "km-list", role: "list" });
  const sectionTitle = el("h2", {
    class: "km-section-title",
    text: "History",
  });
  const searchEl = searchField("Search previews, types or sources", (value) => {
    search = value;
    renderList();
  });
  const root = el(
    "div",
    { class: "km-screen" },
    head,
    compose,
    searchEl,
    sectionTitle,
    list,
  );

  composer.addEventListener("input", () => {
    const value = composer.value;
    const sensitivity = value.trim() ? detectSensitivity(value) : "normal";
    hint.hidden = sensitivity === "normal" || !value.trim();
    hint.textContent =
      sensitivity === "secret"
        ? "This looks like a secret. Keep will shorten its retention and hide its preview."
        : "This looks sensitive. Keep will shorten its retention and hide its preview.";
    hint.className =
      sensitivity === "secret"
        ? "km-compose-hint km-compose-hint--secret"
        : "km-compose-hint";
    updateSendState();
  });

  function updateSendState(): void {
    send.disabled = sending || composer.value.trim().length === 0;
    send.textContent = sending ? "Sending…" : "Send";
  }

  send.addEventListener("click", () => void sendText());

  async function sendText(): Promise<void> {
    const content = composer.value;
    if (!content.trim() || sending) return;
    sending = true;
    updateSendState();
    try {
      const item = await ctx.client.clipboard.create({
        content,
        contentType: (contentType.value || undefined) as
          ClipboardItemDto["contentType"] | undefined,
        language: language.value.trim() || null,
        originClient: "android",
        persistenceMode: mode,
      });
      composer.value = "";
      language.value = "";
      contentType.value = "";
      setMode("temporary");
      hint.hidden = true;
      loadedAt = 0;
      await load(true);
      const label =
        item.persistenceMode === "once"
          ? "One-time item sent"
          : item.sensitivity === "normal"
            ? "Sent to Keep"
            : "Sensitive item sent";
      ctx.toast(label, "success");
    } catch (caught) {
      ctx.toast(describeError(caught, "The text could not be sent."), "danger");
      ctx.handleFailure(caught, "The text could not be sent.");
    } finally {
      sending = false;
      updateSendState();
    }
  }

  function renderMeta(item: ClipboardItemDto): HTMLElement {
    const parts = [
      ORIGIN_LABEL[item.originClient] ?? item.originClient,
      relativeTime(item.createdAt),
    ].filter(Boolean);
    return el(
      "span",
      { class: "km-clip-meta" },
      item.sensitivity !== "normal"
        ? chip(item.sensitivity === "secret" ? "Secret" : "Sensitive", "warn")
        : null,
      item.persistenceMode === "once"
        ? chip("One-time", "accent")
        : item.persistenceMode === "pinned"
          ? chip("Pinned")
          : null,
      el("span", { text: parts.join(" · ") }),
    );
  }

  function filtered(): ClipboardItemDto[] {
    const query = search.trim().toLocaleLowerCase();
    if (!query) return items;
    return items.filter((item) =>
      [
        item.safePreview ?? "",
        item.contentType,
        item.originClient,
        item.language ?? "",
        item.sensitivity,
        item.persistenceMode,
      ]
        .join(" ")
        .toLocaleLowerCase()
        .includes(query),
    );
  }

  function renderList(): void {
    const visibleItems = filtered();
    subtitle.textContent = loading
      ? "Loading history…"
      : items.length === 0
        ? "Server-held text · not vault encrypted"
        : `${plural(visibleItems.length, "item")} · tap to view`;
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
    if (visibleItems.length === 0) {
      list.replaceChildren(
        items.length === 0
          ? emptyState(
              "clipboard",
              "Nothing here yet",
              "Send text above, or copy something on another Keep device. History refreshes every 20 seconds while this tab is open.",
            )
          : emptyState(
              "search",
              "No matches",
              "Clipboard search covers safe previews and metadata, not hidden sensitive content.",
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
      ...visibleItems.map((item) => {
        const main = el(
          "button",
          {
            class: "km-row-main",
            type: "button",
            onClick: () => openDetail(item),
          },
          el(
            "span",
            {
              class:
                item.sensitivity === "normal"
                  ? "km-clip-icon"
                  : "km-clip-icon km-clip-icon--warn",
            },
            icon(contentIcon(item)),
          ),
          el(
            "span",
            { class: "km-row-text" },
            el("span", {
              class:
                item.safePreview === null
                  ? "km-row-title km-row-title--muted"
                  : "km-row-title",
              text:
                item.safePreview ??
                (item.sensitivity === "secret"
                  ? "Secret · tap to view"
                  : "Sensitive · tap to view"),
            }),
            renderMeta(item),
          ),
        );
        const copy = el(
          "button",
          {
            class: "km-iconbtn",
            type: "button",
            "aria-label":
              item.persistenceMode === "once"
                ? "Copy and consume one-time item"
                : "Copy clipboard item",
            onClick: () => void copyItem(item),
          },
          icon("copy"),
        );
        const more = el(
          "button",
          {
            class: "km-iconbtn km-iconbtn--quiet",
            type: "button",
            "aria-label": "Clipboard item actions",
            onClick: () => openActions(item),
          },
          icon("more"),
        );
        return el(
          "div",
          { class: "km-row", role: "listitem" },
          main,
          el("div", { class: "km-row-actions" }, copy, more),
        );
      }),
    );
  }

  function openDetail(item: ClipboardItemDto): void {
    let closed = false;
    let content = "";
    const contentBox = el("div", { class: "km-clipboard-content" });
    contentBox.append(loadingRows(1));
    const source = ORIGIN_LABEL[item.originClient] ?? item.originClient;
    const metadata = el(
      "dl",
      { class: "km-clipboard-metadata" },
      metadataRow("Source", source),
      metadataRow("Created", new Date(item.createdAt).toLocaleString()),
      metadataRow(
        "Expires",
        item.expiresAt
          ? new Date(item.expiresAt).toLocaleString()
          : item.persistenceMode === "pinned"
            ? "Never (pinned)"
            : "No expiry supplied",
      ),
      metadataRow("Size", `${item.byteLength.toLocaleString()} B`),
      metadataRow("Type", item.contentType),
      item.language ? metadataRow("Language", item.language) : null,
    );
    const copyButton = el("button", {
      class: "km-btn km-btn--primary",
      type: "button",
      text: item.persistenceMode === "once" ? "Copy & consume" : "Copy",
      onClick: () => {
        void copyItem(item).finally(() => {
          if (item.persistenceMode === "once") sheet.close();
        });
      },
    }) as HTMLButtonElement;
    const sheet = ctx.openSheet({
      title: `${item.contentType} clipboard item`,
      subtitle:
        item.sensitivity === "normal"
          ? "Copied text is cleared on lock when Keep can verify the OS clipboard."
          : `${item.sensitivity} content · hidden until revealed`,
      tall: true,
      body: el("div", { class: "km-detail" }, contentBox, metadata),
      footer: el(
        "div",
        { class: "km-sheet-actions" },
        el("button", {
          class: "km-btn km-btn--ghost",
          type: "button",
          text: item.persistenceMode === "pinned" ? "Unpin" : "Pin",
          onClick: () => {
            sheet.close();
            void togglePin(item);
          },
        }),
        copyButton,
      ),
      onClose: () => {
        closed = true;
        content = "";
        contentBox.replaceChildren();
      },
    });

    void (async () => {
      try {
        const detail = await ctx.client.clipboard.get(item.id);
        if (closed) return;
        content = detail.content;
        const pre = el("pre", { class: "km-clipboard-plaintext" });
        if (item.sensitivity === "normal") {
          pre.textContent = content;
          contentBox.replaceChildren(pre);
        } else {
          pre.textContent = "••••••••••••";
          const reveal = el("button", {
            class: "km-btn km-btn--ghost",
            type: "button",
            text: "Reveal sensitive content",
            onClick: () => {
              if (closed) return;
              pre.textContent = content;
              reveal.hidden = true;
            },
          });
          contentBox.replaceChildren(pre, reveal);
        }
      } catch (caught) {
        if (closed) return;
        contentBox.replaceChildren(
          el("p", {
            class: "km-form-error",
            text: describeError(caught, "The item could not be opened."),
          }),
        );
        ctx.handleFailure(caught, "The item could not be opened.");
      }
    })();
  }

  async function copyItem(item: ClipboardItemDto): Promise<boolean> {
    try {
      const detail =
        item.persistenceMode === "once"
          ? await ctx.client.clipboard.consume(item.id)
          : await ctx.client.clipboard.get(item.id);
      const copied = await ctx.copy(
        detail.content,
        item.sensitivity === "normal" ? "Clipboard item" : "Sensitive item",
        { clearSeconds: 45 },
      );
      if (item.persistenceMode === "once") await load(true);
      return copied;
    } catch (caught) {
      if (isNotFound(caught)) {
        ctx.toast("That item is no longer available.", "warning");
        await load(true);
        return false;
      }
      ctx.toast(
        describeError(caught, "The item could not be copied."),
        "danger",
      );
      ctx.handleFailure(caught, "The item could not be copied.");
      return false;
    }
  }

  function openActions(item: ClipboardItemDto): void {
    const sheet = ctx.openSheet({
      title: item.safePreview ?? "Clipboard item",
      subtitle: `${ORIGIN_LABEL[item.originClient] ?? item.originClient} · ${relativeTime(item.createdAt)}`,
      body: el(
        "div",
        { class: "km-action-list" },
        actionButton("eye", "View details", () => {
          sheet.close();
          openDetail(item);
        }),
        actionButton(
          "copy",
          item.persistenceMode === "once" ? "Copy & consume" : "Copy item",
          () => {
            sheet.close();
            void copyItem(item);
          },
        ),
        actionButton(
          item.persistenceMode === "pinned" ? "unlock" : "shield",
          item.persistenceMode === "pinned" ? "Unpin item" : "Pin item",
          () => {
            sheet.close();
            void togglePin(item);
          },
        ),
        actionButton(
          "trash",
          "Delete item",
          () => {
            sheet.close();
            void confirmDelete(item);
          },
          true,
        ),
      ),
    });
  }

  async function togglePin(item: ClipboardItemDto): Promise<void> {
    try {
      if (item.persistenceMode === "pinned") {
        await ctx.client.clipboard.unpin(item.id);
        ctx.toast("Item unpinned");
      } else {
        await ctx.client.clipboard.pin(item.id);
        ctx.toast("Item pinned");
      }
      await load(true);
    } catch (caught) {
      ctx.toast(
        describeError(caught, "The item could not be updated."),
        "danger",
      );
      ctx.handleFailure(caught, "The item could not be updated.");
    }
  }

  async function confirmDelete(item: ClipboardItemDto): Promise<void> {
    const confirmed = await ctx.confirm({
      title: "Delete this item?",
      body: "It will be removed from Keep Clipboard on every device. This cannot be undone.",
      confirmLabel: "Delete item",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await ctx.client.clipboard.delete(item.id);
      items = items.filter((current) => current.id !== item.id);
      renderList();
      ctx.toast("Item deleted");
    } catch (caught) {
      ctx.toast(
        describeError(caught, "The item could not be deleted."),
        "danger",
      );
      ctx.handleFailure(caught, "The item could not be deleted.");
    }
  }

  async function load(force = false): Promise<void> {
    if (!force && Date.now() - loadedAt < 8_000 && items.length > 0) return;
    const seq = ++requestSeq;
    loading = true;
    error = null;
    renderList();
    try {
      const result = await ctx.client.clipboard.list();
      if (seq !== requestSeq) return;
      items = result.items;
      loadedAt = Date.now();
    } catch (caught) {
      if (seq !== requestSeq) return;
      error = describeError(caught, "Clipboard history could not be loaded.");
      ctx.handleFailure(caught, error);
    } finally {
      if (seq === requestSeq) {
        loading = false;
        renderList();
      }
    }
  }

  function startPolling(): void {
    if (poll) return;
    poll = setInterval(() => {
      if (visible && !document.hidden && !loading) void load(true);
    }, 20_000);
  }

  function stopPolling(): void {
    if (!poll) return;
    clearInterval(poll);
    poll = null;
  }

  updateSendState();
  renderList();

  return {
    root,
    show: () => {
      visible = true;
      void load();
      startPolling();
    },
    hide: () => {
      visible = false;
      stopPolling();
    },
    onVaultChange: () => {
      // A reset represents sign-out/session replacement, not an ordinary lock.
      // Do not carry another account's clipboard metadata or draft into it.
      if (ctx.vault.phase === "unknown") {
        requestSeq += 1;
        items = [];
        loading = false;
        error = null;
        loadedAt = 0;
        composer.value = "";
        language.value = "";
        contentType.value = "";
        hint.hidden = true;
        updateSendState();
      }
      renderList();
    },
  };
}

function metadataRow(label: string, value: string): HTMLElement {
  return el(
    "div",
    { class: "km-detail-row" },
    el("dt", { class: "km-detail-label", text: label }),
    el("dd", { class: "km-detail-main", text: value }),
  );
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
