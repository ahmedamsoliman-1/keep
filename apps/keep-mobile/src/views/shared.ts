import { RECOVERY_GUIDE } from "../lib/api";
import type { AppContext } from "../context";
import { el, icon } from "../lib/dom";
import { initials } from "../lib/format";

export function screenHead(
  title: string,
  subtitle: string,
  action?: HTMLElement,
): HTMLElement {
  return el(
    "div",
    { class: "km-screen-head" },
    el(
      "div",
      { class: "km-screen-title" },
      el("h1", { text: title }),
      el("p", { class: "km-muted", text: subtitle }),
    ),
    action ?? null,
  );
}

export function searchField(
  placeholder: string,
  onInput: (value: string) => void,
  initial = "",
): HTMLElement {
  const input = el("input", {
    class: "km-search-input",
    type: "search",
    placeholder,
    value: initial,
    autocomplete: "off",
    autocapitalize: "none",
    spellcheck: "false",
    "aria-label": placeholder,
  }) as HTMLInputElement;
  input.addEventListener("input", () => onInput(input.value));
  return el(
    "label",
    { class: "km-search" },
    icon("search", "km-search-icon"),
    input,
  );
}

export function loadingRows(count = 5): HTMLElement {
  return el(
    "div",
    { class: "km-skeletons", "aria-label": "Loading", role: "status" },
    ...Array.from({ length: count }, () =>
      el(
        "div",
        { class: "km-skel" },
        el("span", { class: "km-skel-avatar" }),
        el(
          "span",
          { class: "km-skel-lines" },
          el("span", { class: "km-skel-line" }),
          el("span", { class: "km-skel-line km-skel-line--short" }),
        ),
      ),
    ),
  );
}

export function emptyState(
  iconName: Parameters<typeof icon>[0],
  title: string,
  body: string,
  actionLabel?: string,
  onAction?: () => void,
): HTMLElement {
  return el(
    "div",
    { class: "km-empty" },
    el("span", { class: "km-empty-icon" }, icon(iconName, "km-icon-lg")),
    el("h2", { text: title }),
    el("p", { class: "km-muted", text: body }),
    actionLabel && onAction
      ? el("button", {
          class: "km-btn km-btn--primary km-empty-action",
          type: "button",
          text: actionLabel,
          onClick: onAction,
        })
      : null,
  );
}

export function vaultGate(ctx: AppContext, feature: string): HTMLElement {
  if (ctx.needsReconnect()) {
    return el(
      "div",
      { class: "km-gate" },
      el("span", { class: "km-gate-icon" }, icon("alert", "km-icon-lg")),
      el("h2", { text: "Update this device's access" }),
      el("p", {
        class: "km-muted",
        text: `This device was paired before ${feature}. Reconnect it to grant encrypted vault access. Clipboard history keeps working.`,
      }),
      el("button", {
        class: "km-btn km-btn--primary",
        type: "button",
        text: "Reconnect this device",
        onClick: () => ctx.reconnect(),
      }),
    );
  }

  if (ctx.vault.phase === "missing") {
    return el(
      "div",
      { class: "km-gate" },
      el("span", { class: "km-gate-icon" }, icon("key", "km-icon-lg")),
      el("h2", { text: "Create your vault first" }),
      el("p", {
        class: "km-muted",
        text: `Keep saves your recovery key when the vault is created. Create it on the Keep website, store the recovery key safely, then return here.`,
      }),
      el("button", {
        class: "km-btn km-btn--primary",
        type: "button",
        text: "Open Keep on the web",
        onClick: () => ctx.openExternal(RECOVERY_GUIDE),
      }),
    );
  }

  return el(
    "div",
    { class: "km-gate" },
    el("span", { class: "km-gate-icon" }, icon("lock", "km-icon-lg")),
    el("h2", { text: "Your vault is locked" }),
    el("p", {
      class: "km-muted",
      text: `${feature} are end-to-end encrypted. Unlock with your passphrase or recovery key. Keep never sees them.`,
    }),
    el("button", {
      class: "km-btn km-btn--primary",
      type: "button",
      text: "Unlock vault",
      onClick: () => ctx.promptUnlock(),
    }),
  );
}

export function avatar(name: string, className = "km-avatar"): HTMLElement {
  return el("span", {
    class: className,
    text: initials(name),
    "aria-hidden": "true",
  });
}

export function field(
  label: string,
  input: HTMLElement,
  hint?: string,
): HTMLElement {
  return el(
    "label",
    { class: "km-field" },
    el("span", { class: "km-field-label", text: label }),
    input,
    hint ? el("span", { class: "km-field-hint", text: hint }) : null,
  );
}

export function textInput(options: {
  value?: string;
  placeholder?: string;
  type?: string;
  autocomplete?: string;
  inputmode?: string;
  required?: boolean;
  name?: string;
  autofocus?: boolean;
}): HTMLInputElement {
  return el("input", {
    class: "km-input",
    type: options.type ?? "text",
    value: options.value ?? "",
    placeholder: options.placeholder ?? "",
    autocomplete: options.autocomplete ?? "off",
    autocapitalize: "none",
    spellcheck: "false",
    inputmode: options.inputmode,
    required: options.required ?? false,
    name: options.name,
    autofocus: options.autofocus,
  }) as HTMLInputElement;
}

export function textArea(options: {
  value?: string;
  placeholder?: string;
  rows?: number;
  name?: string;
}): HTMLTextAreaElement {
  const area = el("textarea", {
    class: "km-input km-textarea",
    rows: options.rows ?? 4,
    placeholder: options.placeholder ?? "",
    spellcheck: "false",
    name: options.name,
  }) as HTMLTextAreaElement;
  area.value = options.value ?? "";
  return area;
}

export function formError(): HTMLElement {
  return el("p", {
    class: "km-form-error",
    role: "alert",
    hidden: true,
  });
}

export function setFormError(node: HTMLElement, message: string | null): void {
  node.textContent = message ?? "";
  node.hidden = !message;
}

export function sheetActions(
  primary: HTMLButtonElement,
  secondary?: HTMLElement,
): HTMLElement {
  return el("div", { class: "km-sheet-actions" }, secondary ?? null, primary);
}

export function primaryButton(label: string): HTMLButtonElement {
  return el("button", {
    class: "km-btn km-btn--primary km-btn--wide",
    type: "submit",
    text: label,
  }) as HTMLButtonElement;
}

export function ghostButton(
  label: string,
  onClick: () => void,
): HTMLButtonElement {
  return el("button", {
    class: "km-btn km-btn--ghost",
    type: "button",
    text: label,
    onClick,
  }) as HTMLButtonElement;
}

export function chip(label: string, tone = ""): HTMLElement {
  return el("span", {
    class: tone ? `km-chip km-chip--${tone}` : "km-chip",
    text: label,
  });
}

export function settingsSection(
  title: string,
  content: HTMLElement,
): HTMLElement {
  return el(
    "section",
    { class: "km-settings-section" },
    el("h3", { class: "km-settings-heading", text: title }),
    content,
  );
}

export function settingsCard(
  iconName: Parameters<typeof icon>[0],
  title: string,
  detail: string,
  control?: HTMLElement,
  variant: "stacked" | "row" = "stacked",
): HTMLElement {
  return el(
    "div",
    {
      class: `km-settings-card${
        variant === "row" ? " km-settings-card--row" : ""
      }`,
    },
    el(
      "div",
      { class: "km-settings-card-head" },
      el("span", { class: "km-settings-icon" }, icon(iconName)),
      el(
        "span",
        { class: "km-settings-text" },
        el("strong", { text: title }),
        el("span", { text: detail }),
      ),
    ),
    control ? el("div", { class: "km-settings-card-control" }, control) : null,
  );
}
