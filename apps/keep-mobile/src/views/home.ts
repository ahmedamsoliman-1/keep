import type { AppContext, Screen, Tab } from "../context";
import { el, icon } from "../lib/dom";
import { describeError } from "../lib/errors";
import { relativeTime, snippet } from "../lib/format";
import { loadOverview, type Overview } from "../lib/overview";
import { loadingRows, screenHead, vaultGate } from "./shared";

/**
 * Overview-lite: counts, key health and recent clipboard. Everything comes from
 * existing list endpoints; no dashboard-specific API exists for devices.
 */
export function createHomeScreen(ctx: AppContext): Screen {
  const root = el("div", { class: "km-screen km-home" });
  const content = el("div", { class: "km-home-content" });
  root.append(
    screenHead("Home", "Everything in your vault, at a glance."),
    content,
  );

  let data: Overview | null = null;
  let loading = false;
  let error: string | null = null;
  let requestSeq = 0;

  function stat(
    iconName: Parameters<typeof icon>[0],
    value: number,
    label: string,
    tab: Tab,
  ): HTMLElement {
    return el(
      "button",
      {
        class: "km-home-stat",
        type: "button",
        onClick: () => ctx.navigate(tab),
      },
      el("span", { class: "km-home-stat-icon" }, icon(iconName)),
      el("strong", { text: String(value) }),
      el("span", { class: "km-home-stat-label", text: label }),
    );
  }

  function attention(): HTMLElement | null {
    if (!data) return null;
    const notes: HTMLElement[] = [];
    if (ctx.needsReconnect()) {
      notes.push(
        el("p", {
          class: "km-home-note km-home-note--warn",
          text: "This device needs to reconnect for full vault access.",
        }),
      );
    }
    if (data.keyHealth.expired > 0) {
      notes.push(
        el("p", {
          class: "km-home-note km-home-note--danger",
          text:
            data.keyHealth.expired === 1
              ? "1 API key has expired."
              : `${data.keyHealth.expired} API keys have expired.`,
        }),
      );
    }
    if (data.keyHealth.soon > 0) {
      notes.push(
        el("p", {
          class: "km-home-note km-home-note--warn",
          text:
            data.keyHealth.soon === 1
              ? "1 API key expires within 30 days."
              : `${data.keyHealth.soon} API keys expire within 30 days.`,
        }),
      );
    }
    if (data.unavailable.length > 0) {
      notes.push(
        el("p", {
          class: "km-home-note km-home-note--warn",
          text: `Could not load ${data.unavailable.join(", ")}.`,
        }),
      );
    }
    if (notes.length === 0) {
      notes.push(
        el("p", {
          class: "km-home-note",
          text: "Nothing needs attention right now.",
        }),
      );
    }
    return el(
      "section",
      { class: "km-home-card" },
      el(
        "header",
        { class: "km-home-card-head" },
        icon("shieldCheck", "km-home-card-icon"),
        el("h2", { text: "Needs attention" }),
      ),
      ...notes,
    );
  }

  function recent(): HTMLElement | null {
    if (!data) return null;
    const items = data.clipboard;
    return el(
      "section",
      { class: "km-home-card" },
      el(
        "header",
        { class: "km-home-card-head" },
        icon("clipboard", "km-home-card-icon"),
        el("h2", { text: "Recent clipboard" }),
        el("button", {
          class: "km-home-link",
          type: "button",
          text: "Open",
          onClick: () => ctx.navigate("clipboard"),
        }),
      ),
      items.length === 0
        ? el("p", {
            class: "km-home-note",
            text: "Nothing shared yet. Send text from this phone or another Keep device.",
          })
        : el(
            "ul",
            { class: "km-home-recent" },
            ...items.map((item) =>
              el(
                "li",
                {},
                el(
                  "button",
                  {
                    class: "km-home-recent-item",
                    type: "button",
                    onClick: () => ctx.navigate("clipboard"),
                  },
                  el("span", {
                    class: "km-home-recent-text",
                    text: snippet(
                      item.safePreview ?? `${item.sensitivity} item`,
                      70,
                    ),
                  }),
                  el("span", {
                    class: "km-home-recent-meta",
                    text: `${item.originClient} · ${relativeTime(item.createdAt)}`,
                  }),
                ),
              ),
            ),
          ),
    );
  }

  function render(): void {
    if (!ctx.vault.unlocked) {
      content.replaceChildren(vaultGate(ctx, "Your vault items"));
      return;
    }
    if (loading && !data) {
      content.replaceChildren(loadingRows(4));
      return;
    }
    if (error && !data) {
      content.replaceChildren(
        el(
          "div",
          { class: "km-gate" },
          el("span", { class: "km-gate-icon" }, icon("alert", "km-icon-lg")),
          el("h2", { text: "Could not load your overview" }),
          el("p", { class: "km-muted", text: error }),
          el("button", {
            class: "km-btn km-btn--primary",
            type: "button",
            text: "Try again",
            onClick: () => void load(true),
          }),
        ),
      );
      return;
    }
    if (!data) return;

    const quickActions = el(
      "div",
      { class: "km-home-actions" },
      el(
        "button",
        {
          class: "km-home-action",
          type: "button",
          onClick: () => ctx.navigate("passwords"),
        },
        icon("key"),
        el("span", { text: "Passwords" }),
      ),
      el(
        "button",
        {
          class: "km-home-action",
          type: "button",
          onClick: () => ctx.navigate("apiKeys"),
        },
        icon("apiKey"),
        el("span", { text: "API keys" }),
      ),
      el(
        "button",
        {
          class: "km-home-action",
          type: "button",
          onClick: () => ctx.navigate("clipboard"),
        },
        icon("clipboard"),
        el("span", { text: "Send text" }),
      ),
    );

    content.replaceChildren(
      ...[
        el(
          "div",
          { class: "km-home-grid" },
          stat("key", data.passwords, "Passwords", "passwords"),
          stat("apiKey", data.apiKeys, "API keys", "apiKeys"),
          stat("code", data.codes, "Codes", "codes"),
          stat("prompt", data.prompts, "Prompts", "prompts"),
          stat("grid", data.projects, "Projects", "projects"),
          stat("clipboard", data.clipboard.length, "Recent", "clipboard"),
        ),
        loading
          ? el("p", { class: "km-home-note", text: "Refreshing…" })
          : null,
        attention(),
        quickActions,
        recent(),
      ].filter((node): node is HTMLElement => Boolean(node)),
    );
  }

  async function load(refresh = false): Promise<void> {
    const key = ctx.vault.keyCopy();
    if (!key) {
      data = null;
      render();
      return;
    }
    const seq = ++requestSeq;
    loading = true;
    error = null;
    if (!data || refresh) render();
    try {
      const next = await loadOverview(ctx.client, key);
      if (seq !== requestSeq) return;
      data = next;
    } catch (caught) {
      if (seq !== requestSeq) return;
      error = describeError(caught, "Keep can't be reached right now.");
      ctx.handleFailure(caught, error);
    } finally {
      key.fill(0);
      if (seq === requestSeq) {
        loading = false;
        render();
      }
    }
  }

  render();

  return {
    root,
    show: () => {
      if (!ctx.vault.unlocked) {
        render();
        return;
      }
      void load();
    },
    hide: () => undefined,
    onVaultChange: () => {
      if (!ctx.vault.unlocked) {
        data = null;
        loading = false;
        error = null;
        requestSeq += 1;
        render();
        return;
      }
      render();
      if (ctx.isActive("home")) void load(true);
    },
  };
}
