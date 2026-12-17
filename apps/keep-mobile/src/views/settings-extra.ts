import type { DeviceSession, SessionUser } from "@keephq/api-contract";

import type { AppContext } from "../context";
import { RECOVERY_GUIDE, WEB_APP } from "../lib/api";
import { el } from "../lib/dom";
import { describeError } from "../lib/errors";
import { relativeTime } from "../lib/format";
import {
  chip,
  field,
  formError,
  ghostButton,
  primaryButton,
  setFormError,
  settingsCard,
  textInput,
} from "./shared";

/**
 * Settings sections that reuse the existing BFF endpoints: device sessions,
 * profile/MFA (account security) and vault/recovery pointers.
 */

function deviceRow(
  ctx: AppContext,
  session: DeviceSession,
  currentId: string | null,
  onCurrentRevoked: () => void,
  reload: () => void,
): HTMLElement {
  const current = session.id === currentId;
  const detail = `${relativeTime(session.lastUsedAt ?? session.createdAt)} · ${session.scopes.length} scopes`;
  const control = current
    ? chip("This phone")
    : el("button", {
        class: "km-btn km-btn--ghost km-btn--small",
        type: "button",
        text: "Revoke",
        onClick: () => void revoke(),
      });

  async function revoke(): Promise<void> {
    const confirmed = await ctx.confirm({
      title: `Revoke ${session.deviceName}?`,
      body: current
        ? "This is the session this phone is using. Revoking it signs this phone out."
        : "That device will lose access immediately. You can pair it again later.",
      confirmLabel: "Revoke device",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await ctx.client.devices.revokeSession(session.id);
      ctx.toast("Device session revoked");
      if (current) onCurrentRevoked();
      else reload();
    } catch (caught) {
      ctx.toast(
        describeError(caught, "The device session could not be revoked."),
        "danger",
      );
      ctx.handleFailure(caught, "The device session could not be revoked.");
    }
  }

  return settingsCard("user", session.deviceName, detail, control);
}

export function devicesSection(
  ctx: AppContext,
  currentId: string | null,
  onCurrentRevoked: () => void,
): HTMLElement {
  const list = el("div", { class: "km-settings-cards" });
  const box = el("div", { class: "km-device-sessions" }, list);

  async function load(): Promise<void> {
    list.replaceChildren(
      el("p", { class: "km-home-note", text: "Loading devices…" }),
    );
    try {
      const sessions = await ctx.client.devices.listSessions();
      const sorted = [...sessions].sort((a, b) => {
        if (a.id === currentId) return -1;
        if (b.id === currentId) return 1;
        const aTime = Date.parse(a.lastUsedAt ?? a.createdAt);
        const bTime = Date.parse(b.lastUsedAt ?? b.createdAt);
        return bTime - aTime;
      });
      list.replaceChildren(
        ...sorted.map((session) =>
          deviceRow(
            ctx,
            session,
            currentId,
            onCurrentRevoked,
            () => void load(),
          ),
        ),
      );
    } catch (caught) {
      list.replaceChildren(
        el("p", {
          class: "km-home-note",
          text: describeError(caught, "Could not load device sessions."),
        }),
      );
    }
  }

  void load();
  return box;
}

function openNameSheet(
  ctx: AppContext,
  user: SessionUser,
  onSaved: () => void,
): void {
  const input = textInput({
    value: user.displayName ?? "",
    placeholder: "Your name",
    required: true,
    autofocus: true,
  });
  const errorBox = formError();
  const save = primaryButton("Save name");
  const formId = `km-name-${crypto.randomUUID()}`;
  save.setAttribute("form", formId);

  const form = el(
    "form",
    {
      class: "km-form",
      id: formId,
      novalidate: true,
      onSubmit: (event: Event) => {
        event.preventDefault();
        void (async () => {
          const displayName = input.value.trim();
          if (!displayName) {
            setFormError(errorBox, "Enter a display name.");
            return;
          }
          save.disabled = true;
          setFormError(errorBox, null);
          try {
            await ctx.client.profile.update({ displayName });
            ctx.toast("Display name updated", "success");
            sheet.close();
            onSaved();
          } catch (caught) {
            setFormError(
              errorBox,
              describeError(caught, "The display name could not be saved."),
            );
            ctx.handleFailure(caught, "The display name could not be saved.");
          } finally {
            save.disabled = false;
          }
        })();
      },
    },
    field("Display name", input, "Shown in Keep on every device."),
    errorBox,
  );

  const sheet = ctx.openSheet({
    title: "Display name",
    subtitle: user.email ?? undefined,
    body: form,
    footer: el(
      "div",
      { class: "km-sheet-actions" },
      ghostButton("Cancel", () => sheet.close()),
      save,
    ),
  });
}

function openMfaSheet(
  ctx: AppContext,
  enabled: boolean,
  onChanged: () => void,
): void {
  if (enabled) {
    const code = textInput({
      placeholder: "6-digit code",
      inputmode: "numeric",
      autocomplete: "one-time-code",
      required: true,
      autofocus: true,
    });
    const errorBox = formError();
    const confirm = primaryButton("Turn off MFA");
    const formId = `km-mfa-off-${crypto.randomUUID()}`;
    confirm.setAttribute("form", formId);
    const form = el(
      "form",
      {
        class: "km-form",
        id: formId,
        novalidate: true,
        onSubmit: (event: Event) => {
          event.preventDefault();
          void (async () => {
            confirm.disabled = true;
            setFormError(errorBox, null);
            try {
              await ctx.client.mfa.remove(code.value.trim());
              ctx.toast("Two-factor authentication turned off", "success");
              sheet.close();
              onChanged();
            } catch (caught) {
              setFormError(
                errorBox,
                describeError(caught, "MFA could not be turned off."),
              );
              ctx.handleFailure(caught, "MFA could not be turned off.");
            } finally {
              confirm.disabled = false;
            }
          })();
        },
      },
      field(
        "Authenticator code",
        code,
        "Enter a current code to confirm this change.",
      ),
      errorBox,
    );
    const sheet = ctx.openSheet({
      title: "Turn off MFA",
      body: form,
      footer: el(
        "div",
        { class: "km-sheet-actions" },
        ghostButton("Cancel", () => sheet.close()),
        confirm,
      ),
    });
    return;
  }

  const body = el(
    "div",
    { class: "km-mfa-setup" },
    el("p", { class: "km-home-note", text: "Starting MFA setup…" }),
  );

  void (async () => {
    try {
      const { secret, uri } = await ctx.client.mfa.begin();
      const secretField = textInput({ value: secret });
      secretField.readOnly = true;
      const code = textInput({
        placeholder: "6-digit code",
        inputmode: "numeric",
        autocomplete: "one-time-code",
        required: true,
      });
      const errorBox = formError();
      const confirm = primaryButton("Confirm MFA");
      const formId = `km-mfa-on-${crypto.randomUUID()}`;
      confirm.setAttribute("form", formId);
      const form = el(
        "form",
        {
          class: "km-form",
          id: formId,
          novalidate: true,
          onSubmit: (event: Event) => {
            event.preventDefault();
            void (async () => {
              confirm.disabled = true;
              setFormError(errorBox, null);
              try {
                await ctx.client.mfa.confirm(code.value.trim());
                ctx.toast("Two-factor authentication enabled", "success");
                sheet.close();
                onChanged();
              } catch (caught) {
                setFormError(
                  errorBox,
                  describeError(caught, "That code could not be confirmed."),
                );
                ctx.handleFailure(caught, "MFA could not be confirmed.");
              } finally {
                confirm.disabled = false;
              }
            })();
          },
        },
        field(
          "Setup key",
          secretField,
          "Add this secret to your authenticator app, or open the URI below.",
        ),
        el("p", { class: "km-mfa-uri", text: uri }),
        el("button", {
          class: "km-btn km-btn--ghost km-btn--small",
          type: "button",
          text: "Copy secret",
          onClick: () => void ctx.copy(secret, "Authenticator secret"),
        }),
        field("Code from your authenticator", code),
        errorBox,
      );
      body.replaceChildren(form);
    } catch (caught) {
      body.replaceChildren(
        el("p", {
          class: "km-form-error",
          role: "alert",
          text: describeError(caught, "MFA setup could not be started."),
        }),
      );
    }
  })();

  const sheet = ctx.openSheet({
    title: "Turn on MFA",
    body,
    footer: el(
      "div",
      { class: "km-sheet-actions" },
      ghostButton("Close", () => sheet.close()),
    ),
  });
}

export function accountSection(ctx: AppContext): HTMLElement {
  const box = el("div", { class: "km-settings-cards" });
  box.replaceChildren(
    el("p", { class: "km-home-note", text: "Loading account…" }),
  );

  async function load(): Promise<void> {
    try {
      const user = await ctx.client.profile.get();
      const profileCard = settingsCard(
        "user",
        user.displayName ?? "Keep account",
        `${user.email ?? "No email on file"} · ${user.emailVerified ? "email verified" : "email not verified"}`,
        el("button", {
          class: "km-btn km-btn--ghost km-btn--small",
          type: "button",
          text: "Edit name",
          onClick: () => openNameSheet(ctx, user, () => void load()),
        }),
      );
      const mfaCard = settingsCard(
        "shieldCheck",
        "Two-factor authentication",
        user.mfaEnabled
          ? "On. Keep asks for a code when a new browser session signs in."
          : "Off. Add an authenticator app for a second sign-in factor.",
        el("button", {
          class: "km-btn km-btn--ghost km-btn--small",
          type: "button",
          text: user.mfaEnabled ? "Manage" : "Turn on",
          onClick: () => openMfaSheet(ctx, user.mfaEnabled, () => void load()),
        }),
      );
      const passkeysCard = settingsCard(
        "shield",
        "Passkeys",
        "Passkeys use WebAuthn and are managed in the browser, not on the phone.",
        el("button", {
          class: "km-btn km-btn--ghost km-btn--small",
          type: "button",
          text: "Open web settings",
          onClick: () => ctx.openExternal(`${WEB_APP}/settings`),
        }),
      );
      box.replaceChildren(profileCard, mfaCard, passkeysCard);
    } catch (caught) {
      box.replaceChildren(
        el("p", {
          class: "km-home-note",
          text: describeError(caught, "Could not load account details."),
        }),
      );
    }
  }

  void load();
  return box;
}

export function vaultCard(
  ctx: AppContext,
  vaultId: string | null,
): HTMLElement {
  return settingsCard(
    "key",
    "Vault & recovery",
    vaultId
      ? `Vault ${vaultId.slice(0, 8)} · the recovery key stays on the web app`
      : "No vault yet. Create it on the Keep website first.",
    el("button", {
      class: "km-btn km-btn--ghost km-btn--small",
      type: "button",
      text: "Open vault settings",
      onClick: () => ctx.openExternal(RECOVERY_GUIDE),
    }),
  );
}
