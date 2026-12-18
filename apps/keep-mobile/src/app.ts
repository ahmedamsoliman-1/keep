import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { openUrl } from "@tauri-apps/plugin-opener";

import type {
  AppContext,
  ConfirmOptions,
  Screen,
  Sheet,
  SheetOptions,
  Tab,
  ToastTone,
} from "./context";
import {
  client,
  DEVICE_SCOPES,
  isTauri,
  SERVER,
  setAccessToken,
  WEB_APP,
} from "./lib/api";
import { clearMatchingClipboard } from "./lib/clipboard-cleanup";
import { authenticateBiometric, biometricAvailable } from "./lib/biometric";
import { clear, el, focusFirst, icon, mark, trapFocus } from "./lib/dom";
import { describeError, isNetworkError, isUnauthorized } from "./lib/errors";
import { scopeLabel } from "./lib/format";
import {
  applyTheme,
  getTheme,
  prefDelete,
  prefGet,
  prefSet,
  type ThemeChoice,
} from "./lib/storage";
import {
  devicePkce,
  secureDeleteDeviceSecret,
  secureDeleteToken,
  secureGetToken,
  secureSetToken,
} from "./lib/secure";
import { consumeRequestedTab, consumeSharedText } from "./lib/share";
import { attachPullToRefresh } from "./lib/pull-to-refresh";
import { VaultController, type VaultPhase } from "./lib/vault";
import { createApiKeysScreen } from "./views/api-keys";
import { createClipboardScreen } from "./views/clipboard";
import { createCodesScreen } from "./views/codes";
import { createHomeScreen } from "./views/home";
import { createPasswordsScreen } from "./views/passwords";
import { createPromptsScreen } from "./views/prompts";
import { createProjectsScreen } from "./views/projects";
import {
  accountSection,
  devicesSection,
  vaultCard,
} from "./views/settings-extra";
import {
  chip,
  ghostButton,
  settingsCard,
  settingsSection,
  textInput,
} from "./views/shared";

const APP_VERSION = __APP_VERSION__;
const POLL_FLOOR_MS = 2_000;

interface SessionInfo {
  deviceName: string;
  sessionId: string | null;
  scopes: string[];
}

interface SheetImpl extends Sheet {
  scrim: HTMLElement;
  cleanup: () => void;
  onClose?: () => void;
}

const TAB_CONFIG: Array<{
  tab: Tab;
  label: string;
  icon: Parameters<typeof icon>[0];
  addLabel: string;
}> = [
  {
    tab: "home",
    label: "Home",
    icon: "sparkles",
    addLabel: "",
  },
  {
    tab: "passwords",
    label: "Passwords",
    icon: "key",
    addLabel: "Add password",
  },
  {
    tab: "apiKeys",
    label: "Keys",
    icon: "apiKey",
    addLabel: "Add API key",
  },
  {
    tab: "codes",
    label: "Codes",
    icon: "code",
    addLabel: "Add authenticator account",
  },
  { tab: "prompts", label: "Prompts", icon: "prompt", addLabel: "Add prompt" },
  { tab: "projects", label: "Projects", icon: "grid", addLabel: "" },
  { tab: "clipboard", label: "Clipboard", icon: "clipboard", addLabel: "" },
];

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export function mountMobileApp(host: HTMLElement): void {
  clear(host);

  let bootState: "booting" | "connect" | "ready" = "booting";
  let session: SessionInfo | null = null;
  let needsReconnect = false;
  let offline = navigator.onLine === false;
  let activeTab: Tab = "home";
  let lastPhase: VaultPhase = "unknown";
  let recovering = false;
  let pairingController: AbortController | null = null;
  let clipboardClearTimer: number | null = null;
  let clipboardText: string | null = null;
  let clipboardClearRequested = false;

  const plaintextClipboard = {
    read: async () => (await readText()) ?? "",
    write: writeText,
  };

  const sheetStack: SheetImpl[] = [];
  let sheetHistory = false;
  let suppressPop = false;
  let lastFocus: HTMLElement | null = null;

  // --- shell -------------------------------------------------------------

  const brand = el(
    "div",
    { class: "km-brand" },
    mark("km-brand-mark"),
    el("span", { class: "km-brand-name", text: "Keep" }),
  );

  const vaultChip = el("button", {
    class: "km-vault-chip",
    type: "button",
    "aria-label": "Vault status",
  });

  const settingsButton = el(
    "button",
    {
      class: "km-iconbtn km-iconbtn--top",
      type: "button",
      "aria-label": "Settings",
      onClick: () => openSettings(),
    },
    icon("settings"),
  );

  const topbar = el(
    "header",
    { class: "km-topbar" },
    brand,
    el("div", { class: "km-topbar-actions" }, vaultChip, settingsButton),
  );

  const bannerSlot = el("div", { class: "km-banner-slot" });
  const screenSlot = el("div", { class: "km-screen-slot" });
  const main = el("main", { class: "km-main", id: "km-main" }, screenSlot);
  const tabbar = el("nav", {
    class: "km-tabbar",
    role: "tablist",
    "aria-label": "Keep sections",
  });
  const fab = el("button", {
    class: "km-fab",
    type: "button",
    hidden: true,
    "aria-label": "Add item",
  });
  const toastSlot = el("div", {
    class: "km-toasts",
    role: "status",
    "aria-live": "polite",
    "aria-atomic": "false",
  });
  const app = el(
    "div",
    { class: "km-app", "data-state": "booting" },
    topbar,
    bannerSlot,
    main,
    tabbar,
    fab,
    toastSlot,
  );
  host.append(app);

  const tabButtons = new Map<Tab, HTMLButtonElement>();
  for (const config of TAB_CONFIG) {
    const button = el(
      "button",
      {
        class: "km-tab",
        type: "button",
        role: "tab",
        "aria-selected": "false",
        "aria-label": config.label,
        onClick: () => activateTab(config.tab),
      },
      icon(config.icon, "km-tab-icon"),
      el("span", { class: "km-tab-label", text: config.label }),
    ) as HTMLButtonElement;
    tabButtons.set(config.tab, button);
    tabbar.append(button);
  }

  const vault = new VaultController({
    onChange: (snapshot) => {
      updateChrome();
      if (snapshot.phase !== lastPhase) {
        lastPhase = snapshot.phase;
        for (const screen of screens) screen.onVaultChange();
      }
    },
    onLock: (reason) => {
      void clearCopiedClipboard();
      closeAllSheets();
      toast(reason, "warning");
    },
  });

  // --- shared actions ----------------------------------------------------

  function toast(message: string, tone: ToastTone = "default"): void {
    const node = el(
      "div",
      { class: `km-toast km-toast--${tone}`, role: "status" },
      icon(
        tone === "success"
          ? "check"
          : tone === "danger"
            ? "alert"
            : tone === "warning"
              ? "alert"
              : "shieldCheck",
        "km-toast-icon",
      ),
      el("span", { text: message }),
    );
    toastSlot.append(node);
    while (toastSlot.children.length > 3) toastSlot.firstElementChild?.remove();
    window.setTimeout(() => {
      node.classList.add("is-leaving");
      window.setTimeout(() => node.remove(), 220);
    }, 3200);
  }

  let clipboardWriteVersion = 0;

  function cancelClipboardTimer(): void {
    if (clipboardClearTimer !== null) {
      window.clearTimeout(clipboardClearTimer);
      clipboardClearTimer = null;
    }
  }

  async function clearCopiedClipboard(): Promise<void> {
    cancelClipboardTimer();
    const expected = clipboardText;
    clipboardText = null;
    const version = ++clipboardWriteVersion;
    clipboardClearRequested = true;
    if (!expected || !isTauri()) return;
    await clearMatchingClipboard(
      plaintextClipboard,
      expected,
      () => version === clipboardWriteVersion,
    );
  }

  async function copy(
    text: string,
    label: string,
    options: { clearSeconds?: number } = {},
  ): Promise<boolean> {
    if (!text) {
      toast(`No ${label.toLowerCase()} to copy.`, "warning");
      return false;
    }
    cancelClipboardTimer();
    const previousText = clipboardText;
    clipboardClearRequested = false;
    const version = ++clipboardWriteVersion;
    try {
      if (isTauri()) {
        await writeText(text);
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error("Clipboard unavailable");
      }
    } catch {
      // A failed replacement must retain the old sensitive value's ownership;
      // otherwise its original expiry timer would be lost before a vault lock.
      if (isTauri() && previousText && version === clipboardWriteVersion) {
        void clearMatchingClipboard(
          plaintextClipboard,
          previousText,
          () => version === clipboardWriteVersion,
        ).finally(() => {
          if (version !== clipboardWriteVersion) return;
          clipboardText = previousText;
          clipboardClearTimer = window.setTimeout(
            () => void clearCopiedClipboard(),
            0,
          );
        });
      }
      toast("Couldn't copy on this device.", "danger");
      return false;
    }
    if (version !== clipboardWriteVersion) {
      // A lock/sign-out happened while the platform write was in flight. Do not
      // leave the late-arriving value behind or schedule another plaintext timer.
      if (isTauri() && clipboardClearRequested) {
        await clearMatchingClipboard(
          plaintextClipboard,
          text,
          () => clipboardClearRequested,
        );
      }
      return false;
    }
    const seconds = options.clearSeconds ?? 45;
    toast(
      seconds > 0
        ? `${label} copied · clears in ${seconds}s`
        : `${label} copied`,
      "success",
    );
    if (isTauri()) {
      clipboardText = text;
      if (seconds > 0) {
        clipboardClearTimer = window.setTimeout(() => {
          void clearCopiedClipboard();
        }, seconds * 1_000);
      }
    }
    return true;
  }

  function openExternal(url: string): void {
    if (isTauri()) {
      void openUrl(url).catch(() =>
        toast("The link could not be opened.", "danger"),
      );
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  }

  function setOffline(value: boolean): void {
    if (offline === value) return;
    offline = value;
    renderBanner();
  }

  function renderBanner(): void {
    clear(bannerSlot);
    if (bootState !== "ready") return;
    if (offline) {
      bannerSlot.append(
        el(
          "div",
          { class: "km-banner km-banner--warn", role: "status" },
          icon("wifiOff", "km-banner-icon"),
          el("span", {
            text: "You're offline. Keep will use the network again when it returns.",
          }),
        ),
      );
      return;
    }
    if (needsReconnect) {
      bannerSlot.append(
        el(
          "div",
          { class: "km-banner", role: "status" },
          icon("alert", "km-banner-icon"),
          el("span", {
            text: "Reconnect to unlock Passwords, Codes and Prompts.",
          }),
          el("button", {
            class: "km-banner-action",
            type: "button",
            text: "Reconnect",
            onClick: () => reconnect(),
          }),
        ),
      );
    }
  }

  function updateChrome(): void {
    app.dataset.state = bootState === "ready" ? "ready" : bootState;
    topbar.hidden = bootState !== "ready";
    tabbar.hidden = bootState !== "ready";
    for (const [tab, button] of tabButtons) {
      button.setAttribute("aria-selected", String(tab === activeTab));
      button.classList.toggle("is-active", tab === activeTab);
    }
    if (bootState !== "ready") {
      fab.hidden = true;
      return;
    }

    const phase = vault.phase;
    clear(vaultChip);
    const state =
      phase === "unlocked"
        ? { icon: "unlock" as const, label: "Unlocked", className: "is-open" }
        : phase === "missing"
          ? { icon: "key" as const, label: "No vault", className: "" }
          : { icon: "lock" as const, label: "Locked", className: "" };
    vaultChip.className = `km-vault-chip ${state.className}`;
    vaultChip.append(
      icon(state.icon, "km-vault-icon"),
      el("span", { text: state.label }),
    );
    vaultChip.setAttribute(
      "aria-label",
      phase === "unlocked"
        ? "Vault unlocked. Lock it."
        : phase === "missing"
          ? "No vault yet. Open the Keep website."
          : "Vault locked. Unlock it.",
    );

    const config = TAB_CONFIG.find((item) => item.tab === activeTab);
    const showFab =
      vault.unlocked &&
      activeTab !== "clipboard" &&
      Boolean(screensByTab[activeTab]?.add);
    fab.hidden = !showFab;
    app.classList.toggle("has-fab", showFab);
    if (showFab && config) {
      fab.setAttribute("aria-label", config.addLabel);
      fab.replaceChildren(icon("plus", "km-fab-icon"));
    }
    renderBanner();
  }

  vaultChip.addEventListener("click", () => {
    if (vault.unlocked) {
      vault.lock("Vault locked.");
    } else if (vault.phase === "missing") {
      openExternal(`${WEB_APP}/vault`);
    } else {
      void openUnlockSheet();
    }
  });

  fab.addEventListener("click", () => {
    screensByTab[activeTab]?.add?.();
  });

  // --- sheets ------------------------------------------------------------

  function openSheet(options: SheetOptions): Sheet {
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    if (!lastFocus) lastFocus = previousFocus;

    const errorBox = el("p", {
      class: "km-form-error",
      role: "alert",
      hidden: true,
    });
    const body = el("div", { class: "km-sheet-body" }, errorBox, options.body);
    const footer = options.footer
      ? el("div", { class: "km-sheet-footer" }, options.footer)
      : null;
    const closeButton = el(
      "button",
      {
        class: "km-iconbtn km-iconbtn--quiet",
        type: "button",
        "aria-label": "Close",
      },
      icon("x"),
    );
    const sheetEl = el(
      "section",
      {
        class: `km-sheet${options.tall ? " km-sheet--tall" : ""}${footer ? " km-sheet--with-footer" : ""}`,
        role: "dialog",
        "aria-modal": "true",
        "aria-label": options.title,
      },
      el("span", { class: "km-sheet-handle", "aria-hidden": "true" }),
      el(
        "header",
        { class: "km-sheet-head" },
        el(
          "div",
          { class: "km-sheet-title" },
          el("h2", { text: options.title }),
          options.subtitle
            ? el("p", { class: "km-muted", text: options.subtitle })
            : null,
        ),
        closeButton,
      ),
      body,
      footer,
    );
    const scrim = el("div", { class: "km-scrim" }, sheetEl);

    const impl: SheetImpl = {
      root: sheetEl,
      body,
      footer,
      scrim,
      close: () => closeSheet(impl),
      setError: (message) => {
        errorBox.textContent = message ?? "";
        errorBox.hidden = !message;
      },
      cleanup: () => undefined,
      onClose: options.onClose,
    };

    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        event.preventDefault();
        impl.close();
        return;
      }
      trapFocus(sheetEl, event);
    }

    closeButton.addEventListener("click", () => impl.close());
    scrim.addEventListener("click", (event) => {
      if (event.target === scrim) impl.close();
    });
    document.addEventListener("keydown", onKeyDown);
    impl.cleanup = () => document.removeEventListener("keydown", onKeyDown);

    document.body.append(scrim);
    sheetStack.push(impl);
    if (!sheetHistory && isTauri()) {
      try {
        history.pushState({ kmSheet: true }, "");
        sheetHistory = true;
      } catch {
        // History is a convenience for the Android back button; a sheet must
        // still open if the webview refuses the entry.
      }
    }
    requestAnimationFrame(() => focusFirst(sheetEl));
    return impl;
  }

  function closeSheet(impl: SheetImpl): void {
    const index = sheetStack.indexOf(impl);
    if (index < 0) return;
    sheetStack.splice(index, 1);
    impl.scrim.remove();
    impl.cleanup();
    impl.onClose?.();
    if (sheetStack.length === 0) {
      if (sheetHistory) {
        sheetHistory = false;
        if (isTauri()) {
          suppressPop = true;
          try {
            history.back();
          } catch {
            suppressPop = false;
          }
        }
      }
      lastFocus?.focus();
      lastFocus = null;
    }
  }

  function closeAllSheets(): void {
    if (sheetStack.length === 0) return;
    while (sheetStack.length > 0) {
      const impl = sheetStack.pop();
      impl?.scrim.remove();
      impl?.cleanup();
      impl?.onClose?.();
    }
    if (sheetHistory) {
      sheetHistory = false;
      if (isTauri()) {
        suppressPop = true;
        try {
          history.back();
        } catch {
          suppressPop = false;
        }
      }
    }
    lastFocus?.focus();
    lastFocus = null;
  }

  window.addEventListener("popstate", () => {
    if (suppressPop) {
      suppressPop = false;
      return;
    }
    if (sheetStack.length > 0) closeAllSheets();
  });

  function confirm(options: ConfirmOptions): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value: boolean) => {
        if (settled) return;
        settled = true;
        sheet.close();
        resolve(value);
      };
      const sheet = openSheet({
        title: options.title,
        body: el("p", { class: "km-confirm-copy", text: options.body }),
        footer: el(
          "div",
          { class: "km-sheet-actions" },
          ghostButton("Cancel", () => finish(false)),
          el("button", {
            class: `km-btn km-btn--wide ${options.danger ? "km-btn--danger-solid" : "km-btn--primary"}`,
            type: "button",
            text: options.confirmLabel,
            onClick: () => finish(true),
          }),
        ),
        onClose: () => {
          if (!settled) {
            settled = true;
            resolve(false);
          }
        },
      });
    });
  }

  // --- unlock ------------------------------------------------------------

  async function ensureVaultLoaded(): Promise<boolean> {
    if (vault.phase !== "unknown") return true;
    try {
      await vault.load();
      return true;
    } catch (caught) {
      if (isUnauthorized(caught)) {
        void recoverAuth();
      } else if (isNetworkError(caught)) {
        setOffline(true);
        toast(describeError(caught, "Keep can't be reached."), "warning");
      } else {
        toast(
          describeError(caught, "The vault could not be loaded."),
          "danger",
        );
      }
      return false;
    }
  }

  async function openUnlockSheet(
    initialMode: "passphrase" | "recovery" = "passphrase",
  ): Promise<void> {
    const ready = await ensureVaultLoaded();
    if (!ready) return;
    if (vault.phase === "missing") {
      openExternal(`${WEB_APP}/vault`);
      return;
    }
    if (vault.unlocked) return;

    let mode = initialMode;
    const errorBox = el("p", {
      class: "km-form-error",
      role: "alert",
      hidden: true,
    });
    const error = (message: string | null) => {
      errorBox.textContent = message ?? "";
      errorBox.hidden = !message;
    };

    const passphrase = textInput({
      placeholder: "Vault passphrase",
      type: "password",
      autocomplete: "current-password",
      autofocus: true,
      name: "passphrase",
    });
    const recoveryKey = textInput({
      placeholder: "Recovery key",
      type: "password",
      autocomplete: "off",
      name: "recovery",
    });
    const revealFor = (
      input: HTMLInputElement,
      label: string,
    ): HTMLButtonElement => {
      const button = el(
        "button",
        {
          class: "km-input-icon",
          type: "button",
          "aria-label": `Show ${label}`,
          onClick: () => {
            const showing = input.type === "text";
            input.type = showing ? "password" : "text";
            button.replaceChildren(icon(showing ? "eye" : "eyeOff"));
          },
        },
        icon("eye"),
      ) as HTMLButtonElement;
      return button;
    };
    const reveal = revealFor(passphrase, "passphrase");
    const revealRecovery = revealFor(recoveryKey, "recovery key");
    const remember = el("input", {
      type: "checkbox",
      checked: true,
    }) as HTMLInputElement;
    const passphraseGroup = el(
      "div",
      { class: "km-unlock-group" },
      el(
        "label",
        { class: "km-field" },
        el("span", { class: "km-field-label", text: "Passphrase" }),
        el("span", { class: "km-input-with-icon" }, passphrase, reveal),
      ),
    );
    const recoveryGroup = el(
      "div",
      { class: "km-unlock-group", hidden: true },
      el(
        "label",
        { class: "km-field" },
        el("span", { class: "km-field-label", text: "Recovery key" }),
        el(
          "span",
          { class: "km-input-with-icon" },
          recoveryKey,
          revealRecovery,
        ),
      ),
      el("p", {
        class: "km-field-hint",
        text: "Use the recovery key Keep showed you when the vault was created.",
      }),
    );
    const formId = `unlock-${crypto.randomUUID()}`;
    const form = el(
      "form",
      { class: "km-form", id: formId, novalidate: true },
      errorBox,
      passphraseGroup,
      recoveryGroup,
      el(
        "label",
        { class: "km-check" },
        remember,
        el("span", {
          text: "Quick unlock on this phone (protected by Android Keystore)",
        }),
      ),
    );
    const submit = el("button", {
      class: "km-btn km-btn--primary km-btn--wide",
      type: "submit",
      text: "Unlock vault",
      form: formId,
    }) as HTMLButtonElement;
    const switchMode = el("button", {
      class: "km-btn km-btn--ghost",
      type: "button",
      text: "Use recovery key",
    }) as HTMLButtonElement;

    const sheet = openSheet({
      title: "Unlock your vault",
      subtitle: "Your passphrase and recovery key never reach Keep's servers.",
      body: form,
      footer: el("div", { class: "km-sheet-actions" }, switchMode, submit),
    });

    switchMode.addEventListener("click", () => {
      mode = mode === "passphrase" ? "recovery" : "passphrase";
      passphraseGroup.hidden = mode !== "passphrase";
      recoveryGroup.hidden = mode !== "recovery";
      switchMode.textContent =
        mode === "passphrase" ? "Use recovery key" : "Use passphrase";
      submit.textContent =
        mode === "passphrase" ? "Unlock vault" : "Unlock with recovery key";
      error(null);
      requestAnimationFrame(() =>
        (mode === "passphrase" ? passphrase : recoveryKey).focus(),
      );
    });

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void submitForm();
    });

    async function submitForm(): Promise<void> {
      error(null);
      const rememberValue = remember.checked;
      submit.disabled = true;
      submit.textContent = "Unlocking…";
      const failure =
        mode === "passphrase"
          ? await vault.unlockWithPassphrase(passphrase.value, rememberValue)
          : await vault.unlockWithRecoveryKey(recoveryKey.value, rememberValue);
      submit.disabled = false;
      submit.textContent =
        mode === "passphrase" ? "Unlock vault" : "Unlock with recovery key";
      if (failure) {
        error(failure);
        (mode === "passphrase" ? passphrase : recoveryKey).focus();
        return;
      }
      sheet.close();
      toast("Vault unlocked", "success");
      if (rememberValue && !vault.snapshot().quickUnlockReady) {
        toast(
          "Unlocked, but quick unlock couldn't be saved on this phone.",
          "warning",
        );
      }
    }
  }

  async function promptUnlock(): Promise<void> {
    if (await tryBiometricUnlock()) return;
    await openUnlockSheet("passphrase");
  }

  /**
   * Unlocks the vault with biometrics: the BiometricPrompt guards the
   * Keystore-wrapped quick-unlock secret, so a successful fingerprint scan
   * unwraps the vault key without typing the passphrase.
   */
  async function tryBiometricUnlock(): Promise<boolean> {
    if (!(await prefGet<boolean>("biometricUnlock", false))) return false;
    if (!vault.snapshot().quickUnlockReady) return false;
    const status = await biometricAvailable();
    if (!status.available) return false;
    const ok = await authenticateBiometric();
    if (!ok) return false;
    const unlocked = await vault.trySilentUnlock();
    if (!unlocked) {
      toast("Quick unlock expired. Use your passphrase.", "warning");
    }
    return unlocked;
  }

  async function requireBiometric(reason: string): Promise<boolean> {
    if (!(await prefGet<boolean>("biometricReveal", false))) return true;
    const status = await biometricAvailable();
    if (!status.available) return true;
    const ok = await authenticateBiometric();
    if (!ok) toast(`${reason} cancelled`, "warning");
    return ok;
  }

  let clipboardWatch: ReturnType<typeof setInterval> | null = null;
  let lastNotifiedClipboardId: string | null = null;

  function stopClipboardWatch(): void {
    if (clipboardWatch) {
      clearInterval(clipboardWatch);
      clipboardWatch = null;
    }
  }

  async function syncClipboardWatch(): Promise<void> {
    if (!(await prefGet<boolean>("clipboardNotify", false))) {
      stopClipboardWatch();
      return;
    }
    if (clipboardWatch) return;
    try {
      const { items } = await client.clipboard.list();
      lastNotifiedClipboardId = items[0]?.id ?? null;
    } catch {
      lastNotifiedClipboardId = null;
    }
    clipboardWatch = setInterval(() => void checkClipboardNotify(), 45_000);
  }

  async function checkClipboardNotify(): Promise<void> {
    if (document.hidden || bootState !== "ready") return;
    try {
      const { items } = await client.clipboard.list();
      const newest = items[0];
      if (!newest) return;
      const changed =
        lastNotifiedClipboardId !== null &&
        newest.id !== lastNotifiedClipboardId;
      if (
        changed &&
        newest.originClient !== "android" &&
        (await isPermissionGranted())
      ) {
        sendNotification({
          title: "New item in Keep",
          body: "Open Keep to view it.",
        });
      }
      lastNotifiedClipboardId = newest.id;
    } catch {
      // Notifications are best-effort and content-free.
    }
  }

  async function enableNotifications(): Promise<boolean> {
    if (await isPermissionGranted()) return true;
    return (await requestPermission()) === "granted";
  }

  function prefToggle(
    key: string,
    onChange?: (on: boolean) => Promise<boolean> | boolean,
  ): HTMLInputElement {
    const input = el("input", {
      type: "checkbox",
      "aria-label": key,
    }) as HTMLInputElement;
    void prefGet<boolean>(key, false).then((value) => {
      input.checked = value;
    });
    input.addEventListener("change", () => {
      void (async () => {
        const on = input.checked;
        await prefSet(key, on);
        if (!onChange) return;
        const allowed = await onChange(on);
        if (!allowed) {
          input.checked = !on;
          await prefSet(key, !on);
        }
      })();
    });
    return input;
  }

  // --- auth --------------------------------------------------------------

  async function loadSessionInfo(): Promise<SessionInfo> {
    const deviceName = await prefGet<string>(
      "deviceName",
      "This Android device",
    );
    const sessionId = await prefGet<string | null>("sessionId", null);
    const scopes = await prefGet<string[]>("scopes", []);
    return {
      deviceName,
      sessionId,
      scopes: Array.isArray(scopes) ? scopes : [],
    };
  }

  async function persistSession(
    token: string,
    info: SessionInfo,
  ): Promise<void> {
    setAccessToken(token);
    session = info;
    needsReconnect = false;
    try {
      await secureSetToken(token);
      await prefDelete("token");
    } catch {
      // Match the first beta: if Android Keystore is unavailable on this
      // device, keep the session in app-private storage so upgrades still work.
      await prefSet("token", token);
    }
    await prefSet("deviceName", info.deviceName);
    await prefSet("sessionId", info.sessionId);
    await prefSet("scopes", info.scopes);
  }

  async function clearSessionState(): Promise<void> {
    await clearCopiedClipboard();
    vault.reset();
    setAccessToken(null);
    session = null;
    needsReconnect = false;
    await secureDeleteToken().catch(() => undefined);
    await secureDeleteDeviceSecret().catch(() => undefined);
    await prefDelete("token");
    await prefDelete("deviceName");
    await prefDelete("sessionId");
    await prefDelete("scopes");
  }

  async function expireSession(message: string): Promise<void> {
    await clearSessionState();
    showConnect(message);
  }

  async function recoverAuth(): Promise<void> {
    if (recovering || !session || needsReconnect) return;
    recovering = true;
    try {
      await client.devices.getVaultKey();
      needsReconnect = true;
      updateChrome();
      screensByTab[activeTab]?.onVaultChange();
      toast("Reconnect this device to grant vault access.", "warning");
    } catch (caught) {
      if (isUnauthorized(caught)) {
        await expireSession(
          "This device session expired. Pair this phone with Keep again.",
        );
      } else {
        setOffline(true);
      }
    } finally {
      recovering = false;
    }
  }

  async function afterConnect(): Promise<void> {
    if (!session) return;
    try {
      await client.devices.getVaultKey();
    } catch (caught) {
      if (isUnauthorized(caught)) {
        await expireSession("This device session is not valid any more.");
        return;
      }
      if (isNetworkError(caught)) {
        setOffline(true);
      } else {
        toast(describeError(caught, "Keep can't be reached."), "warning");
      }
    }

    if (!offline) {
      const loaded = await ensureVaultLoaded();
      if (loaded) {
        const stored = await prefGet<number | "never" | null>(
          "autoLockMinutes",
          null,
        );
        if (stored === "never" || typeof stored === "number") {
          vault.setAutoLock(stored);
        } else {
          vault.setAutoLock(vault.snapshot().autoLockMinutes);
        }
        if (vault.phase === "locked") {
          const biometricUnlock = await prefGet<boolean>(
            "biometricUnlock",
            false,
          );
          if (!biometricUnlock) {
            await vault.trySilentUnlock();
          } else if (
            vault.snapshot().quickUnlockReady &&
            document.visibilityState === "visible"
          ) {
            void tryBiometricUnlock();
          }
        }
      }
    }
    showApp();
    void consumeNativeIntent();
    void syncClipboardWatch();
  }

  function openSharedSheet(text: string): void {
    const area = el("textarea", {
      class: "km-input km-textarea",
      rows: 4,
      "aria-label": "Shared text",
    }) as HTMLTextAreaElement;
    area.value = text;
    const errorBox = el("p", {
      class: "km-form-error",
      role: "alert",
      hidden: true,
    });
    const formId = `km-share-${crypto.randomUUID()}`;
    const submit = el("button", {
      class: "km-btn km-btn--primary km-btn--wide",
      type: "submit",
      text: "Send to Keep",
    }) as HTMLButtonElement;
    submit.setAttribute("form", formId);
    const form = el(
      "form",
      {
        class: "km-form",
        id: formId,
        novalidate: true,
        onSubmit: (event: Event) => {
          event.preventDefault();
          void (async () => {
            const content = area.value.trim();
            if (!content) return;
            submit.disabled = true;
            errorBox.hidden = true;
            try {
              await client.clipboard.create({
                content,
                originClient: "android",
                persistenceMode: "temporary",
              });
              toast("Sent to Keep", "success");
              sheet.close();
            } catch (caught) {
              errorBox.textContent = describeError(
                caught,
                "The shared text could not be sent.",
              );
              errorBox.hidden = false;
              if (isUnauthorized(caught)) void recoverAuth();
              else if (isNetworkError(caught)) setOffline(true);
            } finally {
              submit.disabled = false;
            }
          })();
        },
      },
      el("p", {
        class: "km-home-note",
        text: "Shared from another app. Nothing is sent until you tap Send to Keep.",
      }),
      area,
      errorBox,
    );
    const sheet = openSheet({
      title: "Shared to Keep",
      body: form,
      footer: el(
        "div",
        { class: "km-sheet-actions" },
        ghostButton("Cancel", () => sheet.close()),
        submit,
      ),
    });
  }

  async function consumeNativeIntent(): Promise<void> {
    if (bootState !== "ready") return;
    try {
      const requestedTab = await consumeRequestedTab();
      if (requestedTab === "clipboard") activateTab("clipboard");
      const shared = await consumeSharedText();
      if (shared) {
        activateTab("clipboard");
        openSharedSheet(shared);
      }
    } catch {
      // Sharing is best-effort; a missing native channel must not break boot.
    }
  }

  function showSplash(message: string): void {
    bootState = "booting";
    updateChrome();
    main.replaceChildren(
      el(
        "div",
        { class: "km-splash" },
        mark("km-splash-mark"),
        el("div", { class: "km-spinner", "aria-hidden": "true" }),
        el("p", { class: "km-muted", text: message }),
      ),
    );
  }

  function showApp(): void {
    bootState = "ready";
    main.replaceChildren(screenSlot);
    updateChrome();
    activateTab(activeTab, false);
  }

  function showConnect(message = "", reconnect = false): void {
    bootState = "connect";
    pairingController?.abort();
    pairingController = null;
    closeAllSheets();
    updateChrome();
    main.replaceChildren(createConnectView(message, reconnect));
  }

  function createConnectView(message: string, reconnect: boolean): HTMLElement {
    let pairing: AbortController | null = null;
    const status = el("p", {
      class: "km-connect-hint",
      role: "status",
      text: message,
    });
    const connectButton = el("button", {
      class: "km-btn km-btn--primary km-btn--wide",
      type: "button",
      text: reconnect ? "Reconnect this device" : "Connect this phone",
    }) as HTMLButtonElement;

    const codeBox = el("div", { class: "km-pair", hidden: true });
    const codeValue = el("strong", { class: "km-pair-code", text: "········" });
    const countdown = el("p", { class: "km-pair-countdown", text: "" });
    const pairHint = el("p", { class: "km-pair-hint", text: "" });
    const openButton = el("button", {
      class: "km-btn km-btn--ghost km-btn--small",
      type: "button",
      text: "Open approval page",
      hidden: true,
    }) as HTMLButtonElement;
    const copyCode = el("button", {
      class: "km-btn km-btn--ghost km-btn--small",
      type: "button",
      text: "Copy code",
      hidden: true,
    }) as HTMLButtonElement;
    const cancelButton = el("button", {
      class: "km-btn km-btn--ghost km-btn--small",
      type: "button",
      text: reconnect ? "Keep current session" : "Cancel",
    }) as HTMLButtonElement;

    codeBox.append(
      el("p", { class: "km-pair-label", text: "Approve this code in Keep" }),
      codeValue,
      countdown,
      pairHint,
      el("div", { class: "km-pair-actions" }, openButton, copyCode),
      cancelButton,
    );

    let cancelled = false;
    cancelButton.addEventListener("click", () => {
      cancelled = true;
      pairing?.abort();
      pairing = null;
      pairingController = null;
      codeBox.hidden = true;
      connectButton.disabled = false;
      status.textContent = reconnect
        ? "Kept the existing device session."
        : "Pairing cancelled.";
      if (reconnect) showApp();
    });
    openButton.addEventListener("click", () => {
      const url = openButton.dataset.url;
      if (url) openExternal(url);
    });
    copyCode.addEventListener("click", () => {
      const code = copyCode.dataset.code;
      if (code) void copy(code, "Pairing code");
    });
    connectButton.addEventListener("click", () => void startPairing());
    connectButton.disabled = false;

    async function startPairing(): Promise<void> {
      if (pairing) return;
      cancelled = false;
      const controller = new AbortController();
      pairing = controller;
      pairingController = controller;
      connectButton.disabled = true;
      connectButton.textContent = reconnect ? "Reconnecting…" : "Starting…";
      status.textContent = "";
      try {
        await beginPairing(controller);
      } catch (caught) {
        if (!controller.signal.aborted) {
          console.error("Keep pairing failed", caught);
          const detail =
            caught instanceof Error
              ? caught.message
              : typeof caught === "string"
                ? caught
                : "";
          status.textContent =
            describeError(caught, "") ||
            `Pairing could not be started${detail ? `: ${detail}` : "."}`;
        }
      } finally {
        pairing = null;
        pairingController = null;
        connectButton.disabled = false;
        connectButton.textContent = reconnect
          ? "Reconnect this device"
          : "Connect this phone";
      }
    }

    async function beginPairing(controller: AbortController): Promise<void> {
      const { verifier, challenge } = await devicePkce();
      const auth = await client.devices.createAuthorization({
        deviceName: "Keep for Android",
        clientName: "Keep for Android",
        codeChallenge: challenge,
        scopes: [...DEVICE_SCOPES],
      });

      let approveUrl: string;
      try {
        const parsed = new URL(auth.verificationUri);
        approveUrl = `${SERVER}${parsed.pathname}${parsed.search}`;
      } catch {
        approveUrl = `${SERVER}/device?authorizationId=${auth.authorizationId}&code=${auth.userCode}`;
      }

      codeBox.hidden = false;
      codeValue.textContent = auth.userCode;
      copyCode.hidden = false;
      copyCode.dataset.code = auth.userCode;
      openButton.hidden = false;
      openButton.dataset.url = approveUrl;
      pairHint.textContent =
        "Keep opened in your browser. Sign in if needed, then approve this device.";
      status.textContent = "";
      try {
        await openUrl(approveUrl);
      } catch {
        pairHint.textContent =
          "Open the approval page, sign in, and approve the code shown above.";
      }

      const expires = Date.parse(auth.expiresAt);
      const ticker = window.setInterval(() => {
        const left = Math.max(0, Math.ceil((expires - Date.now()) / 1_000));
        countdown.textContent = `Expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
        if (left === 0) window.clearInterval(ticker);
      }, 1_000);
      countdown.textContent = "Waiting for approval…";

      try {
        while (!controller.signal.aborted && Date.now() < expires) {
          await sleep(Math.max(POLL_FLOOR_MS, auth.intervalSeconds * 1_000));
          if (controller.signal.aborted || cancelled) return;
          let result: Awaited<ReturnType<typeof client.devices.exchange>>;
          try {
            result = await client.devices.exchange(
              auth.authorizationId,
              verifier,
            );
          } catch (caught) {
            if (controller.signal.aborted) return;
            if (isNetworkError(caught)) {
              status.textContent =
                "Reconnecting to Keep after returning from the browser…";
              continue;
            }
            throw caught;
          }
          if (controller.signal.aborted || cancelled) return;
          if (result.status === "authorized") {
            window.clearInterval(ticker);
            const oldSessionId = session?.sessionId ?? null;
            await persistSession(result.accessToken, {
              deviceName: result.session.deviceName,
              sessionId: result.session.id,
              scopes: result.session.scopes ?? [...DEVICE_SCOPES],
            });
            setAccessToken(result.accessToken);
            codeBox.hidden = true;
            status.textContent = "Connected. Loading your encrypted vault…";
            await afterConnect();
            toast(
              oldSessionId && oldSessionId !== result.session.id
                ? "Connected. Remove older device sessions in Keep web Settings."
                : "This phone is connected to Keep",
              oldSessionId && oldSessionId !== result.session.id
                ? "warning"
                : "success",
            );
            return;
          }
        }
        if (!controller.signal.aborted) {
          status.textContent =
            "The pairing code expired. Start again to create a new code.";
        }
      } finally {
        window.clearInterval(ticker);
      }
    }

    const features = [
      {
        icon: "key" as const,
        title: "Passwords",
        body: "Unlock, copy and add logins.",
      },
      {
        icon: "code" as const,
        title: "Authenticator",
        body: "One-time codes, generated locally.",
      },
      {
        icon: "prompt" as const,
        title: "Prompts",
        body: "Reusable prompts you can copy anywhere.",
      },
      {
        icon: "clipboard" as const,
        title: "Clipboard",
        body: "Text that follows you between devices.",
      },
    ];

    return el(
      "div",
      { class: "km-connect" },
      el(
        "div",
        { class: "km-connect-hero" },
        mark("km-connect-mark"),
        el("p", { class: "km-connect-eyebrow", text: "KEEP FOR ANDROID" }),
        el("h1", { text: "Your vault, on your phone." }),
        el("p", {
          class: "km-connect-lead",
          text: "Passwords, authenticator codes and prompts use your encrypted Keep vault. Clipboard shares server-held text between your devices.",
        }),
      ),
      el(
        "div",
        { class: "km-feature-grid" },
        ...features.map((feature) =>
          el(
            "div",
            { class: "km-feature" },
            el("span", { class: "km-feature-icon" }, icon(feature.icon)),
            el(
              "span",
              { class: "km-feature-text" },
              el("strong", { text: feature.title }),
              el("span", { text: feature.body }),
            ),
          ),
        ),
      ),
      el(
        "section",
        { class: "km-connect-card" },
        connectButton,
        codeBox,
        status,
        el("p", {
          class: "km-connect-note",
          text: reconnect
            ? "Reconnecting creates a new device session. Your vault stays locked until you unlock it. Remove older sessions in web Settings."
            : "You approve this phone in your browser. Keep never asks for your Keep password inside the app.",
        }),
      ),
      el("p", {
        class: "km-connect-foot",
        text: `Direct APK beta · v${APP_VERSION} · keep.aamsdn.space`,
      }),
    );
  }

  function reconnect(): void {
    if (bootState !== "ready") return;
    showConnect("", true);
  }

  async function signOut(): Promise<void> {
    const confirmed = await confirm({
      title: "Sign out of this phone?",
      body: "This removes the token, quick-unlock secret and vault key from this phone. The device authorization stays valid until it expires or you revoke it in Keep web Settings. Your encrypted data stays in Keep.",
      confirmLabel: "Sign out on this phone",
      danger: true,
    });
    if (!confirmed) return;
    let quickUnlockRecordRemoved = false;
    try {
      await client.devices.deleteVaultKey();
      quickUnlockRecordRemoved = true;
    } catch {
      // The local secret is always removed. Offline cleanup cannot guarantee
      // deletion of the wrapped server record or revocation of the session.
    }
    await clearSessionState();
    closeAllSheets();
    showConnect(
      quickUnlockRecordRemoved
        ? "Signed out on this phone. Revoke the still-authorized device session in Keep web → Settings → Devices if needed."
        : "Signed out on this phone, but the server-wrapped quick-unlock key could not be removed. Revoke this device in Keep web → Settings → Devices.",
    );
  }

  // --- settings ----------------------------------------------------------

  function openSettings(): void {
    if (bootState !== "ready") return;
    const snapshot = vault.snapshot();
    const themeValue = document.documentElement.dataset.kmTheme ?? "system";

    const accountRows = el(
      "div",
      { class: "km-settings-cards" },
      settingsCard(
        "user",
        "This device",
        session?.deviceName ?? "This Android device",
        el("p", {
          class: "km-settings-meta",
          text: `${SERVER.replace(/^https?:\/\//u, "")}${
            session?.sessionId
              ? ` · session ${session.sessionId.slice(0, 8)}`
              : ""
          }`,
        }),
      ),
      settingsCard(
        "shieldCheck",
        "Access",
        `${session?.scopes.length ?? 0} scopes granted to this phone`,
        el(
          "div",
          { class: "km-tags" },
          ...(session?.scopes ?? []).map((scope) => chip(scopeLabel(scope))),
        ),
      ),
    );

    const autoLock = el("select", {
      class: "km-input km-select",
      "aria-label": "Auto-lock timeout",
    }) as HTMLSelectElement;
    const choices: Array<[string, string]> = [
      ["1", "After 1 minute"],
      ["5", "After 5 minutes"],
      ["15", "After 15 minutes"],
      ["30", "After 30 minutes"],
      ["never", "Never (not recommended)"],
    ];
    const current = String(vault.autoLock);
    for (const [value, label] of choices) {
      const option = el("option", { value, text: label }) as HTMLOptionElement;
      option.selected = value === current;
      autoLock.append(option);
    }
    autoLock.addEventListener("change", () => {
      const choice =
        autoLock.value === "never" ? "never" : Number(autoLock.value);
      vault.setAutoLock(choice);
      void prefSet("autoLockMinutes", choice);
      toast("Auto-lock updated");
    });

    const quickButton = el("button", {
      class: "km-btn km-btn--ghost km-btn--small",
      type: "button",
      text: snapshot.quickUnlockReady ? "Turn off" : "Turn on",
      onClick: () => void toggleQuickUnlock(),
    }) as HTMLButtonElement;

    const themeSeg = el(
      "div",
      {
        class: "km-seg km-seg--wide",
        role: "radiogroup",
        "aria-label": "Appearance",
      },
      ...(["system", "light", "dark"] as ThemeChoice[]).map((theme) => {
        const button = el("button", {
          class: `km-seg-btn${themeValue === theme ? " is-active" : ""}`,
          type: "button",
          role: "radio",
          "aria-checked": String(themeValue === theme),
          text:
            theme === "system"
              ? "System"
              : theme === "light"
                ? "Light"
                : "Dark",
          onClick: () => void setTheme(theme, themeSeg),
        }) as HTMLButtonElement;
        button.dataset.theme = theme;
        return button;
      }),
    );

    const sheet = openSheet({
      title: "Settings",
      subtitle: `Keep for Android · v${APP_VERSION}`,
      tall: true,
      body: el(
        "div",
        { class: "km-settings" },
        settingsSection(
          "Account",
          el(
            "div",
            { class: "km-settings-stack" },
            accountRows,
            accountSection(ctx),
          ),
        ),
        settingsSection(
          "Security",
          el(
            "div",
            { class: "km-settings-cards" },
            settingsCard(
              "clock",
              "Auto-lock",
              "Clear the vault key from memory after this much inactivity.",
              autoLock,
            ),
            settingsCard(
              "unlock",
              "Quick unlock",
              snapshot.quickUnlockReady
                ? "On for this phone. Unlock without typing your passphrase."
                : "Off. Unlock with your passphrase or recovery key.",
              quickButton,
            ),
            settingsCard(
              "lock",
              "Unlock with fingerprint",
              "Unlock the vault with biometrics instead of typing the passphrase. Uses quick unlock under the hood.",
              prefToggle("biometricUnlock", async (on) => {
                if (!on) return true;
                const status = await biometricAvailable();
                if (!status.available) {
                  toast(
                    status.reason ??
                      "Biometrics are unavailable on this phone.",
                    "warning",
                  );
                  return false;
                }
                if (!vault.snapshot().quickUnlockReady) {
                  if (vault.unlocked) {
                    const saved = await vault.saveQuickUnlock();
                    if (!saved) {
                      toast(
                        "Quick unlock couldn't be saved on this phone.",
                        "warning",
                      );
                      return false;
                    }
                    toast(
                      "Quick unlock enabled — fingerprint will unlock the vault",
                      "success",
                    );
                  } else {
                    toast(
                      "Unlock the vault once to turn on fingerprint unlock.",
                      "warning",
                    );
                    return false;
                  }
                }
                return true;
              }),
              "row",
            ),
            settingsCard(
              "eye",
              "Confirm before copying",
              "Ask for biometrics before revealing or copying passwords and API keys.",
              prefToggle("biometricReveal", async (on) => {
                if (!on) return true;
                const status = await biometricAvailable();
                if (!status.available) {
                  toast(
                    status.reason ??
                      "Biometrics are unavailable on this phone.",
                    "warning",
                  );
                  return false;
                }
                return true;
              }),
              "row",
            ),
            settingsCard(
              "clipboard",
              "Clipboard notifications",
              "Show a content-free notice when a new item arrives while Keep is open.",
              prefToggle("clipboardNotify", async (on) => {
                if (!on) {
                  stopClipboardWatch();
                  return true;
                }
                if (!(await enableNotifications())) {
                  toast(
                    "Notifications are blocked in Android settings.",
                    "warning",
                  );
                  return false;
                }
                await syncClipboardWatch();
                return true;
              }),
              "row",
            ),
            vaultCard(ctx, vault.vaultId),
            el("button", {
              class: "km-btn km-btn--ghost",
              type: "button",
              text: "Lock vault now",
              onClick: () => {
                vault.lock("Vault locked.");
                sheet.close();
              },
            }),
          ),
        ),
        settingsSection(
          "Appearance",
          el(
            "div",
            { class: "km-settings-cards" },
            settingsCard(
              "sparkles",
              "Theme",
              "Follow Android, or keep Keep light or dark.",
              el("div", { class: "km-settings-card-control" }, themeSeg),
            ),
          ),
        ),
        settingsSection(
          "Device",
          el(
            "div",
            { class: "km-settings-actions km-settings-actions--column" },
            devicesSection(ctx, session?.sessionId ?? null, () => {
              void expireSession(
                "This device was revoked. Pair it again to keep using Keep.",
              );
            }),
            el(
              "button",
              {
                class: "km-settings-button",
                type: "button",
                onClick: () => {
                  sheet.close();
                  void reconnect();
                },
              },
              icon("refresh"),
              el(
                "span",
                {},
                el("strong", { text: "Reconnect this device" }),
                el("span", {
                  text: "Grant the latest scopes without losing your local session if you cancel.",
                }),
              ),
              icon("chevronRight", "km-chevron"),
            ),
            el(
              "button",
              {
                class: "km-settings-button",
                type: "button",
                onClick: () => openExternal(WEB_APP),
              },
              icon("external"),
              el(
                "span",
                {},
                el("strong", { text: "Open Keep on the web" }),
                el("span", {
                  text: "Manage the vault, recovery key and account.",
                }),
              ),
              icon("chevronRight", "km-chevron"),
            ),
            el(
              "button",
              {
                class: "km-settings-button km-settings-button--danger",
                type: "button",
                onClick: () => {
                  sheet.close();
                  void signOut();
                },
              },
              icon("trash"),
              el(
                "span",
                {},
                el("strong", { text: "Sign out on this phone" }),
                el("span", {
                  text: "Removes local credentials. Revoke the device session separately in web Settings.",
                }),
              ),
              icon("chevronRight", "km-chevron"),
            ),
          ),
        ),
        el(
          "p",
          { class: "km-settings-foot" },
          "Passwords, authenticator codes and prompts are end-to-end encrypted: your passphrase, vault key and decrypted entries stay on this phone. Clipboard items are server-held plaintext, not vault encrypted.",
        ),
      ),
      footer: el(
        "div",
        { class: "km-sheet-actions" },
        ghostButton("Close", () => sheet.close()),
      ),
    });

    async function toggleQuickUnlock(): Promise<void> {
      quickButton.disabled = true;
      if (vault.snapshot().quickUnlockReady) {
        await vault.forgetQuickUnlock();
        quickButton.textContent = "Turn on";
        toast("Quick unlock removed from this phone");
      } else if (!vault.unlocked) {
        toast("Unlock the vault first.", "warning");
        quickButton.textContent = "Turn on";
      } else {
        const saved = await vault.saveQuickUnlock();
        quickButton.textContent = saved ? "Turn off" : "Turn on";
        toast(
          saved
            ? "Quick unlock enabled for this phone"
            : "Quick unlock couldn't be saved on this phone.",
          saved ? "success" : "warning",
        );
      }
      quickButton.disabled = false;
    }
  }

  async function setTheme(
    theme: ThemeChoice,
    group: HTMLElement,
  ): Promise<void> {
    applyTheme(theme);
    await prefSet("theme", theme);
    for (const button of group.querySelectorAll<HTMLButtonElement>(
      ".km-seg-btn",
    )) {
      const selected = button.dataset.theme === theme;
      button.classList.toggle("is-active", selected);
      button.setAttribute("aria-checked", String(selected));
    }
  }

  // --- screens -----------------------------------------------------------

  const ctx: AppContext = {
    client,
    vault,
    isActive: (tab) => bootState === "ready" && activeTab === tab,
    navigate: (tab) => activateTab(tab),
    copy: (text, label, options) => {
      const sensitiveTab = activeTab === "passwords" || activeTab === "apiKeys";
      if (!sensitiveTab) return copy(text, label, options);
      return requireBiometric(`Copy ${label}`).then((ok) =>
        ok ? copy(text, label, options) : false,
      );
    },
    requireBiometric,
    toast,
    openSheet,
    confirm,
    promptUnlock: () => void promptUnlock(),
    reconnect: () => void reconnect(),
    openExternal,
    refreshChrome: updateChrome,
    handleFailure: (caught) => {
      if (isUnauthorized(caught)) void recoverAuth();
      else if (isNetworkError(caught)) setOffline(true);
    },
    needsReconnect: () => needsReconnect,
  };

  const screensByTab: Partial<Record<Tab, Screen>> = {
    home: createHomeScreen(ctx),
    passwords: createPasswordsScreen(ctx),
    apiKeys: createApiKeysScreen(ctx),
    codes: createCodesScreen(ctx),
    prompts: createPromptsScreen(ctx),
    projects: createProjectsScreen(ctx),
    clipboard: createClipboardScreen(ctx),
  };
  const screens = Object.values(screensByTab).filter(
    (screen): screen is Screen => Boolean(screen),
  );
  for (const screen of screens) {
    screen.root.hidden = true;
    screenSlot.append(screen.root);
  }

  attachPullToRefresh(screenSlot, () => {
    if (bootState !== "ready") return;
    const screen = screensByTab[activeTab];
    if (!screen) return;
    screen.show();
    toast("Refreshing…");
  });

  function activateTab(tab: Tab, focus = true): void {
    activeTab = tab;
    for (const [name, screen] of Object.entries(screensByTab)) {
      if (!screen) continue;
      const active = name === tab;
      screen.root.hidden = !active;
      if (active) screen.show();
      else screen.hide();
    }
    updateChrome();
    if (focus) {
      tabButtons.get(tab)?.focus({ preventScroll: true });
    }
  }

  // --- boot --------------------------------------------------------------

  async function boot(): Promise<void> {
    showSplash("Opening your encrypted vault…");
    void getTheme().then(applyTheme);
    let token: string | null = null;
    try {
      token = await secureGetToken();
    } catch {
      token = null;
    }
    if (!token) {
      const legacy = await prefGet<string | null>("token", null);
      if (legacy) {
        token = legacy;
        try {
          await secureSetToken(legacy);
          await prefDelete("token");
        } catch {
          // Keep using app-private storage.
        }
      }
    }

    if (!token) {
      showConnect();
      return;
    }

    setAccessToken(token);
    session = await loadSessionInfo();
    try {
      await client.devices.getVaultKey();
    } catch (caught) {
      if (isUnauthorized(caught)) {
        await expireSession(
          "This device session expired. Pair this phone with Keep again.",
        );
        return;
      }
      if (isNetworkError(caught)) {
        setOffline(true);
      } else {
        toast(describeError(caught, "Keep can't be reached."), "warning");
      }
    }

    await afterConnect();
  }

  window.addEventListener("online", () => {
    setOffline(false);
    toast("Back online", "success");
    const active = screensByTab[activeTab];
    if (bootState === "ready") active?.show();
  });
  window.addEventListener("offline", () => {
    setOffline(true);
  });

  let lastTouch = 0;
  const touch = () => {
    const now = Date.now();
    if (now - lastTouch < 2_000) return;
    lastTouch = now;
    vault.touch();
  };
  window.addEventListener("pointerdown", touch, { passive: true });
  window.addEventListener("keydown", touch);

  let hiddenAt: number | null = null;
  window.addEventListener("pagehide", () => {
    cancelClipboardTimer();
    stopClipboardWatch();
    // WebView teardown cannot wait for a native clipboard read, so drop the
    // plaintext reference immediately and make one best-effort cleanup call.
    void clearCopiedClipboard();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      return;
    }
    if (hiddenAt && Date.now() - hiddenAt > 120_000 && vault.unlocked) {
      vault.lock("Vault locked while you were away.");
    }
    hiddenAt = null;
    touch();
    void consumeNativeIntent();
  });

  void boot();
}
