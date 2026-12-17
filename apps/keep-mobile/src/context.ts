import type { KeepClient } from "@keephq/api-client";

import type { VaultController } from "./lib/vault";

export type Tab =
  | "home"
  | "passwords"
  | "apiKeys"
  | "codes"
  | "prompts"
  | "projects"
  | "clipboard";

export type ToastTone = "default" | "success" | "warning" | "danger";

export interface SheetOptions {
  title: string;
  subtitle?: string;
  body: HTMLElement;
  footer?: HTMLElement;
  /** Full-height sheets are used for settings and long forms. */
  tall?: boolean;
  onClose?: () => void;
}

export interface Sheet {
  root: HTMLElement;
  body: HTMLElement;
  footer: HTMLElement | null;
  close: () => void;
  setError: (message: string | null) => void;
}

export interface ConfirmOptions {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
}

export interface AppContext {
  client: KeepClient;
  vault: VaultController;
  isActive: (tab: Tab) => boolean;
  navigate: (tab: Tab) => void;
  copy: (
    text: string,
    label: string,
    options?: { clearSeconds?: number },
  ) => Promise<boolean>;
  /** Asks for biometrics when the reveal/copy preference is enabled. */
  requireBiometric: (reason: string) => Promise<boolean>;
  toast: (message: string, tone?: ToastTone) => void;
  openSheet: (options: SheetOptions) => Sheet;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  promptUnlock: () => void;
  reconnect: () => void;
  openExternal: (url: string) => void;
  refreshChrome: () => void;
  /** Handles 401, revoked sessions and network failures consistently. */
  handleFailure: (caught: unknown, fallback: string) => void;
  /** True when the device token is valid but lacks the vault scopes. */
  needsReconnect: () => boolean;
}

export interface Screen {
  root: HTMLElement;
  show: () => void;
  hide: () => void;
  onVaultChange: () => void;
  add?: () => void;
}
