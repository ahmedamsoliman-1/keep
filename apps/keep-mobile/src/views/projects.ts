import type {
  EnvironmentDto,
  ProjectDto,
  VariableDto,
} from "@keephq/api-contract";
import { getBrowserCryptoProvider } from "@keephq/crypto/browser";
import { encryptVariableValue } from "@keephq/crypto";
import {
  serializeEnvironment,
  type EnvironmentExportFormat,
} from "@keephq/dotenv";

import type { AppContext, Screen } from "../context";
import { WEB_APP } from "../lib/api";
import { el, icon } from "../lib/dom";
import { describeError, isConflict } from "../lib/errors";
import { tagsFromInput } from "../lib/format";
import {
  commitDotenvImport,
  decryptVariable,
  decryptVariables,
  planDotenvImport,
  type DotenvImportPlan,
  type ImportCommitResult,
  type ImportPolicy,
} from "../lib/variables";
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
  textArea,
  textInput,
  vaultGate,
} from "./shared";

type Level = "projects" | "environments" | "variables";

const EXPORT_FORMATS: Array<[EnvironmentExportFormat, string]> = [
  ["dotenv", "dotenv (.env)"],
  ["json", "JSON"],
  ["shell", "POSIX shell"],
  ["docker-compose", "Docker Compose"],
  ["kubernetes-secret", "Kubernetes Secret"],
];

function formatLabel(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function errorWithPartial(caught: unknown): {
  cause: unknown;
  partial: ImportCommitResult;
} | null {
  if (typeof caught !== "object" || caught === null || !("partial" in caught)) {
    return null;
  }
  const partial = (caught as { partial?: unknown }).partial;
  if (
    typeof partial !== "object" ||
    partial === null ||
    !("variables" in partial) ||
    !Array.isArray(partial.variables) ||
    !("version" in partial) ||
    typeof partial.version !== "number" ||
    !("completed" in partial) ||
    typeof partial.completed !== "number"
  ) {
    return null;
  }
  return {
    cause: "cause" in caught ? caught.cause : caught,
    partial: partial as ImportCommitResult,
  };
}

export function createProjectsScreen(ctx: AppContext): Screen {
  let level: Level = "projects";
  let projects: ProjectDto[] = [];
  let environments: EnvironmentDto[] = [];
  let variables: VariableDto[] = [];
  let project: ProjectDto | null = null;
  let environment: EnvironmentDto | null = null;
  let version = 0;
  let loading = false;
  let error: string | null = null;
  let search = "";
  let requestSeq = 0;
  let secretEpoch = 0;
  const revealed = new Map<string, string>();
  const revealTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const subtitle = el("p", { class: "km-muted", text: "Unlock to view" });
  const backButton = el(
    "button",
    {
      class: "km-iconbtn km-iconbtn--quiet",
      type: "button",
      "aria-label": "Back",
      hidden: true,
      onClick: () => goBack(),
    },
    icon("arrowLeft"),
  );
  const reloadButton = el(
    "button",
    {
      class: "km-iconbtn km-iconbtn--quiet",
      type: "button",
      "aria-label": "Refresh projects",
      onClick: () => void loadCurrent(true),
    },
    icon("refresh"),
  );
  const head = screenHead("Projects", "", reloadButton);
  head.prepend(backButton);
  head.querySelector("p")?.replaceWith(subtitle);
  const actions = el("div", { class: "km-project-actions" });
  const searchEl = searchField("Search projects", (value) => {
    search = value;
    renderList();
  });
  const list = el("div", { class: "km-list", role: "list" });
  const root = el("div", { class: "km-screen" }, head, actions, searchEl, list);

  function clearSecrets(): void {
    secretEpoch += 1;
    for (const timer of revealTimers.values()) clearTimeout(timer);
    revealTimers.clear();
    revealed.clear();
  }

  function goBack(): void {
    requestSeq += 1;
    clearSecrets();
    search = "";
    const input = searchEl.querySelector("input");
    if (input) input.value = "";
    error = null;
    if (level === "variables") {
      level = "environments";
      variables = [];
      environment = null;
      render();
      return;
    }
    if (level === "environments") {
      level = "projects";
      environments = [];
      project = null;
    }
    render();
  }

  function openProject(next: ProjectDto): void {
    project = next;
    level = "environments";
    environments = [];
    clearSearch();
    void loadCurrent(true);
  }

  function openEnvironment(next: EnvironmentDto): void {
    environment = next;
    level = "variables";
    variables = [];
    clearSearch();
    void loadCurrent(true);
  }

  function clearSearch(): void {
    search = "";
    const input = searchEl.querySelector("input");
    if (input) input.value = "";
  }

  function openWeb(): void {
    ctx.openExternal(WEB_APP);
  }

  function openProjectForm(existing: ProjectDto | null): void {
    const name = textInput({
      value: existing?.name ?? "",
      placeholder: "Project name",
      required: true,
      autofocus: true,
    });
    const description = textArea({
      value: existing?.description ?? "",
      placeholder: "What is this project for? (optional)",
      rows: 3,
    });
    const errorBox = formError();
    const formId = `km-project-${crypto.randomUUID()}`;
    const submit = primaryButton(existing ? "Save project" : "Create project");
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
            const projectName = name.value.trim();
            if (!projectName) {
              setFormError(errorBox, "Enter a project name.");
              return;
            }
            submit.disabled = true;
            setFormError(errorBox, null);
            try {
              const input = {
                name: projectName,
                description: description.value.trim() || null,
              };
              if (existing) {
                const updated = await ctx.client.projects.update(
                  existing.id,
                  input,
                );
                projects = projects.map((item) =>
                  item.id === updated.id ? updated : item,
                );
                if (project?.id === updated.id) project = updated;
                ctx.toast("Project updated", "success");
              } else {
                const created = await ctx.client.projects.create(input);
                projects = [...projects, created];
                ctx.toast("Project created", "success");
              }
              sheet.close();
              render();
            } catch (caught) {
              setFormError(
                errorBox,
                describeError(caught, "The project could not be saved."),
              );
              ctx.handleFailure(caught, "The project could not be saved.");
            } finally {
              submit.disabled = false;
            }
          })();
        },
      },
      field("Name", name),
      field("Description", description, "Optional."),
      errorBox,
    );
    const sheet = ctx.openSheet({
      title: existing ? "Rename project" : "New project",
      body: form,
      tall: true,
      footer: el(
        "div",
        { class: "km-sheet-actions" },
        ghostButton("Cancel", () => sheet.close()),
        submit,
      ),
    });
  }

  function openEnvironmentForm(existing: EnvironmentDto | null): void {
    if (!project) return;
    const activeProject = project;
    const name = textInput({
      value: existing?.name ?? "",
      placeholder: "Environment name",
      required: true,
      autofocus: true,
    });
    const kind = el("select", {
      class: "km-input km-select",
      "aria-label": "Environment kind",
    }) as HTMLSelectElement;
    const kinds = [
      "local",
      "development",
      "testing",
      "staging",
      "production",
      "custom",
    ] as const;
    for (const value of kinds) {
      const option = el("option", {
        value,
        text: formatLabel(value),
      });
      kind.append(option);
    }
    kind.value = existing?.kind ?? "development";
    const errorBox = formError();
    const formId = `km-env-${crypto.randomUUID()}`;
    const submit = primaryButton(
      existing ? "Save environment" : "Create environment",
    );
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
            const envName = name.value.trim();
            if (!envName) {
              setFormError(errorBox, "Enter an environment name.");
              return;
            }
            submit.disabled = true;
            setFormError(errorBox, null);
            try {
              if (existing) {
                const updated = await ctx.client.environments.update(
                  existing.id,
                  {
                    name: envName,
                    kind: kind.value as (typeof kinds)[number],
                    expectedVersion: existing.version,
                  },
                );
                environments = environments.map((item) =>
                  item.id === updated.id ? updated : item,
                );
                if (environment?.id === updated.id) environment = updated;
                ctx.toast("Environment updated", "success");
              } else {
                const created = await ctx.client.environments.create(
                  activeProject.id,
                  {
                    name: envName,
                    kind: kind.value as (typeof kinds)[number],
                  },
                );
                environments = [...environments, created];
                ctx.toast("Environment created", "success");
              }
              sheet.close();
              render();
            } catch (caught) {
              setFormError(
                errorBox,
                isConflict(caught)
                  ? "This environment changed on another device. Reopen it and try again."
                  : describeError(
                      caught,
                      "The environment could not be saved.",
                    ),
              );
              ctx.handleFailure(caught, "The environment could not be saved.");
            } finally {
              submit.disabled = false;
            }
          })();
        },
      },
      field("Name", name),
      field("Kind", kind),
      errorBox,
    );
    const sheet = ctx.openSheet({
      title: existing ? "Rename environment" : "New environment",
      subtitle: project.name,
      body: form,
      tall: true,
      footer: el(
        "div",
        { class: "km-sheet-actions" },
        ghostButton("Cancel", () => sheet.close()),
        submit,
      ),
    });
  }

  async function openVariableForm(existing: VariableDto | null): Promise<void> {
    if (!project || !environment) return;
    const activeProject = project;
    const activeEnvironment = environment;
    let initialValue = "";
    if (existing) {
      try {
        initialValue = await plaintextFor(existing);
      } catch (caught) {
        ctx.toast(
          describeError(caught, "The value could not be decrypted."),
          "danger",
        );
        return;
      }
    }

    const keyInput = textInput({
      value: existing?.key ?? "",
      placeholder: "API_KEY",
      required: true,
      autofocus: !existing,
    });
    const valueInput = textArea({
      value: initialValue,
      placeholder: "Encrypted on this phone before it is saved",
      rows: 4,
    });
    const visibility = el("select", {
      class: "km-input km-select",
      "aria-label": "Value visibility",
    }) as HTMLSelectElement;
    for (const [value, label] of [
      ["secret", "Secret"],
      ["protected", "Protected"],
      ["plain", "Plain"],
    ] as const) {
      visibility.append(el("option", { value, text: label }));
    }
    visibility.value = existing?.visibility ?? "secret";
    const tags = textInput({
      value: existing?.tags.join(", ") ?? "",
      placeholder: "auth, backend",
    });
    const description = textInput({
      value: existing?.description ?? "",
      placeholder: "Optional note",
    });
    const errorBox = formError();
    const formId = `km-variable-${crypto.randomUUID()}`;
    const submit = primaryButton(existing ? "Save variable" : "Add variable");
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
            const variableKey = keyInput.value.trim();
            if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(variableKey)) {
              setFormError(
                errorBox,
                "Keys must start with a letter or underscore and contain only letters, digits or underscores.",
              );
              return;
            }
            submit.disabled = true;
            setFormError(errorBox, null);
            const vaultKey = ctx.vault.keyCopy();
            if (!vaultKey) {
              setFormError(
                errorBox,
                "Unlock the vault before editing variables.",
              );
              submit.disabled = false;
              return;
            }
            try {
              const variableId = existing?.id ?? crypto.randomUUID();
              const encrypted = await encryptVariableValue(
                getBrowserCryptoProvider(),
                vaultKey,
                valueInput.value,
                {
                  vaultId: existing?.vaultId ?? activeProject.vaultId,
                  projectId: activeProject.id,
                  environmentId: activeEnvironment.id,
                  variableId,
                  encryptionVersion: 1,
                },
              );
              const parsedTags = tagsFromInput(tags.value);
              if (existing) {
                const result = await ctx.client.variables.update(existing.id, {
                  key: variableKey,
                  encryptedValue: encrypted.ciphertext,
                  encryptionIv: encrypted.iv,
                  encryptionVersion: 1,
                  visibility: visibility.value as VariableDto["visibility"],
                  tags: parsedTags,
                  description: description.value.trim() || null,
                  expectedVersion: version,
                });
                variables = variables.map((item) =>
                  item.id === result.variable.id ? result.variable : item,
                );
                version = result.version;
                ctx.toast("Variable updated", "success");
              } else {
                const result = await ctx.client.variables.create(
                  activeEnvironment.id,
                  {
                    id: variableId,
                    projectId: activeProject.id,
                    key: variableKey,
                    encryptedValue: encrypted.ciphertext,
                    encryptionIv: encrypted.iv,
                    encryptionVersion: 1,
                    visibility: visibility.value as VariableDto["visibility"],
                    tags: parsedTags,
                    description: description.value.trim() || null,
                    expectedVersion: version,
                  },
                );
                variables = [...variables, result.variable];
                version = result.version;
                ctx.toast("Variable added", "success");
              }
              environment = { ...activeEnvironment, version };
              clearSecrets();
              sheet.close();
              render();
            } catch (caught) {
              setFormError(
                errorBox,
                isConflict(caught)
                  ? "This environment changed on another device. Reopen it and try again."
                  : describeError(caught, "The variable could not be saved."),
              );
              ctx.handleFailure(caught, "The variable could not be saved.");
            } finally {
              vaultKey.fill(0);
              submit.disabled = false;
            }
          })();
        },
      },
      field("Key", keyInput),
      field("Value", valueInput, "Encrypted with the vault key on this phone."),
      field("Visibility", visibility),
      field("Tags", tags, "Separate tags with commas."),
      field("Note", description, "Optional."),
      errorBox,
    );
    const sheet = ctx.openSheet({
      title: existing ? "Edit variable" : "Add variable",
      subtitle: `${activeProject.name} · ${activeEnvironment.name}`,
      body: form,
      tall: true,
      footer: el(
        "div",
        { class: "km-sheet-actions" },
        ghostButton("Cancel", () => sheet.close()),
        submit,
      ),
    });
  }

  async function deleteVariable(item: VariableDto): Promise<void> {
    const confirmed = await ctx.confirm({
      title: `Delete ${item.key}?`,
      body: "The variable is removed from every device. This cannot be undone.",
      confirmLabel: "Delete variable",
      danger: true,
    });
    if (!confirmed) return;
    try {
      const result = await ctx.client.variables.delete(item.id, version);
      variables = variables.filter((current) => current.id !== item.id);
      version = result.version;
      if (environment) environment = { ...environment, version };
      clearSecrets();
      render();
      ctx.toast("Variable deleted");
    } catch (caught) {
      ctx.toast(
        isConflict(caught)
          ? "This environment changed on another device. Reload and try again."
          : describeError(caught, "The variable could not be deleted."),
        "danger",
      );
      ctx.handleFailure(caught, "The variable could not be deleted.");
    }
  }

  function renderHeading(): void {
    const heading = head.querySelector("h1");
    if (heading) {
      heading.textContent =
        level === "projects"
          ? "Projects"
          : level === "environments"
            ? (project?.name ?? "Environments")
            : (environment?.name ?? "Variables");
    }
    backButton.hidden = level === "projects";
    reloadButton.setAttribute(
      "aria-label",
      `Refresh ${level === "projects" ? "projects" : level}`,
    );
    subtitle.textContent = !ctx.vault.unlocked
      ? "Unlock to view encrypted variables"
      : loading
        ? `Loading ${level}…`
        : level === "projects"
          ? "Browse projects and encrypted environment variables"
          : level === "environments"
            ? `${project?.name ?? "Project"} · choose an environment`
            : `${project?.name ?? "Project"} · ${variables.length} ${variables.length === 1 ? "variable" : "variables"}`;
    searchEl.hidden = !ctx.vault.unlocked || loading || Boolean(error);
    const input = searchEl.querySelector("input");
    if (input) {
      input.placeholder =
        level === "projects"
          ? "Search projects"
          : level === "environments"
            ? "Search environments"
            : "Search key, description or tag";
      input.setAttribute("aria-label", input.placeholder);
    }
    actions.replaceChildren();
    if (!ctx.vault.unlocked || loading || error) return;
    if (level === "projects") {
      actions.append(
        el("button", {
          class: "km-btn km-btn--primary km-btn--small",
          type: "button",
          text: "New project",
          onClick: () => openProjectForm(null),
        }),
        ghostButton("Open web", openWeb),
      );
    } else if (level === "environments") {
      actions.append(
        el("button", {
          class: "km-btn km-btn--primary km-btn--small",
          type: "button",
          text: "New environment",
          onClick: () => openEnvironmentForm(null),
        }),
        ghostButton("Open web", openWeb),
      );
    } else {
      actions.append(
        el("button", {
          class: "km-btn km-btn--primary km-btn--small",
          type: "button",
          text: "Add variable",
          onClick: () => void openVariableForm(null),
        }),
        ghostButton("Export", () => openExport()),
        el("button", {
          class: "km-btn km-btn--ghost km-btn--small",
          type: "button",
          text: "Import dotenv",
          onClick: () => openImport(),
        }),
      );
      actions.append(
        el("p", {
          class: "km-field-hint",
          text: "Values are encrypted on this phone before saving. Exports contain plaintext until concealed; project and environment deletion stays on the web.",
        }),
      );
    }
  }

  function renderList(): void {
    if (!ctx.vault.unlocked) {
      list.replaceChildren(vaultGate(ctx, "Projects and variables"));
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
            onClick: () => void loadCurrent(true),
          }),
        ),
      );
      return;
    }
    const query = search.trim().toLocaleLowerCase();
    if (level === "projects") {
      const visible = projects.filter(({ name, description }) =>
        `${name} ${description ?? ""}`.toLocaleLowerCase().includes(query),
      );
      if (visible.length === 0) {
        list.replaceChildren(
          projects.length === 0
            ? emptyState(
                "grid",
                "No projects yet",
                "Create a project here, then add environments and encrypted variables.",
                "Create project",
                () => openProjectForm(null),
              )
            : emptyState(
                "search",
                "No matching projects",
                "Try a different project name.",
                "Clear search",
                clearAndRender,
              ),
        );
        return;
      }
      list.replaceChildren(
        ...visible.map((item) =>
          navigationRow(
            item.name,
            item.description || "View environments",
            () => openProject(item),
            item.archivedAt ? "Archived" : null,
            () => openProjectForm(item),
          ),
        ),
      );
      return;
    }
    if (level === "environments") {
      const visible = environments.filter(({ name, kind }) =>
        `${name} ${kind}`.toLocaleLowerCase().includes(query),
      );
      if (visible.length === 0) {
        list.replaceChildren(
          environments.length === 0
            ? emptyState(
                "grid",
                "No environments yet",
                "Create an environment here, then import or add its encrypted variables.",
                "Create environment",
                () => openEnvironmentForm(null),
              )
            : emptyState(
                "search",
                "No matching environments",
                "Try a different name or environment type.",
                "Clear search",
                clearAndRender,
              ),
        );
        return;
      }
      list.replaceChildren(
        ...visible.map((item) =>
          navigationRow(
            item.name,
            `${formatLabel(item.kind)} · version ${item.version}`,
            () => openEnvironment(item),
            item.archivedAt ? "Archived" : null,
            () => openEnvironmentForm(item),
          ),
        ),
      );
      return;
    }

    const visible = variables.filter((item) => {
      const target = [
        item.key,
        item.description ?? "",
        item.visibility,
        ...item.tags,
      ]
        .join(" ")
        .toLocaleLowerCase();
      return target.includes(query);
    });
    if (visible.length === 0) {
      list.replaceChildren(
        variables.length === 0
          ? emptyState(
              "key",
              "No variables yet",
              "Add a single variable, or paste a dotenv document into Import. Values are encrypted before upload.",
              "Add variable",
              () => void openVariableForm(null),
            )
          : emptyState(
              "search",
              "No matching variables",
              "Search covers keys, descriptions and tags, not decrypted values.",
              "Clear search",
              clearAndRender,
            ),
      );
      return;
    }
    list.replaceChildren(...visible.map(variableRow));
  }

  function clearAndRender(): void {
    clearSearch();
    renderList();
  }

  function navigationRow(
    title: string,
    detail: string,
    onOpen: () => void,
    badge: string | null,
    onEdit?: () => void,
  ): HTMLElement {
    return el(
      "div",
      { class: "km-row", role: "listitem" },
      el(
        "button",
        { class: "km-row-main", type: "button", onClick: onOpen },
        avatar(title),
        el(
          "span",
          { class: "km-row-text" },
          el(
            "span",
            { class: "km-row-title" },
            title,
            badge ? chip(badge, "warn") : null,
          ),
          el("span", { class: "km-row-sub", text: detail }),
        ),
        icon("chevronRight", "km-row-chevron"),
      ),
      onEdit
        ? el(
            "div",
            { class: "km-row-actions" },
            el(
              "button",
              {
                class: "km-iconbtn",
                type: "button",
                "aria-label": `Edit ${title}`,
                onClick: (event: Event) => {
                  event.stopPropagation();
                  onEdit();
                },
              },
              icon("edit"),
            ),
          )
        : null,
    );
  }

  function variableRow(item: VariableDto): HTMLElement {
    const plaintext = revealed.get(item.id);
    return el(
      "div",
      { class: "km-row km-variable-row", role: "listitem" },
      el(
        "div",
        { class: "km-row-main km-row-main--stacked" },
        el(
          "span",
          { class: "km-row-title" },
          item.key,
          chip(item.visibility, item.visibility === "secret" ? "warn" : ""),
        ),
        el("span", {
          class: plaintext === undefined ? "km-row-sub" : "km-variable-value",
          text:
            plaintext ??
            (item.description ||
              `${item.tags.join(" · ") || "Encrypted value"} · hidden`),
        }),
      ),
      el(
        "div",
        { class: "km-row-actions" },
        el(
          "button",
          {
            class: "km-iconbtn",
            type: "button",
            "aria-label": `Edit ${item.key}`,
            onClick: () => void openVariableForm(item),
          },
          icon("edit"),
        ),
        el(
          "button",
          {
            class: "km-iconbtn",
            type: "button",
            "aria-label": `Delete ${item.key}`,
            onClick: () => void deleteVariable(item),
          },
          icon("trash"),
        ),
        el(
          "button",
          {
            class: "km-iconbtn",
            type: "button",
            "aria-label":
              plaintext === undefined
                ? `Reveal ${item.key}`
                : `Hide ${item.key}`,
            onClick: () => void toggleReveal(item),
          },
          icon(plaintext === undefined ? "eye" : "eyeOff"),
        ),
        el(
          "button",
          {
            class: "km-iconbtn",
            type: "button",
            "aria-label": `Copy ${item.key}`,
            onClick: () => void copyVariable(item),
          },
          icon("copy"),
        ),
      ),
    );
  }

  async function plaintextFor(item: VariableDto): Promise<string> {
    const existing = revealed.get(item.id);
    if (existing !== undefined) return existing;
    const key = ctx.vault.keyCopy();
    if (!key) {
      ctx.promptUnlock();
      throw new Error("Unlock the vault before decrypting variables.");
    }
    try {
      return await decryptVariable(getBrowserCryptoProvider(), key, item);
    } finally {
      key.fill(0);
    }
  }

  function variableOperationIsCurrent(
    item: VariableDto,
    epoch: number,
    sequence: number,
  ): boolean {
    return (
      epoch === secretEpoch &&
      sequence === requestSeq &&
      ctx.vault.unlocked &&
      ctx.isActive("projects") &&
      level === "variables" &&
      environment?.id === item.environmentId &&
      variables.some((current) => current === item)
    );
  }

  async function toggleReveal(item: VariableDto): Promise<void> {
    if (revealed.has(item.id)) {
      const timer = revealTimers.get(item.id);
      if (timer) clearTimeout(timer);
      revealTimers.delete(item.id);
      revealed.delete(item.id);
      renderList();
      return;
    }
    const epoch = secretEpoch;
    const sequence = requestSeq;
    try {
      const plaintext = await plaintextFor(item);
      if (!variableOperationIsCurrent(item, epoch, sequence)) return;
      revealed.set(item.id, plaintext);
      const timer = setTimeout(() => {
        revealed.delete(item.id);
        revealTimers.delete(item.id);
        if (level === "variables") renderList();
      }, 30_000);
      revealTimers.set(item.id, timer);
      renderList();
    } catch (caught) {
      ctx.toast(
        describeError(caught, "This value could not be decrypted."),
        "danger",
      );
    }
  }

  async function copyVariable(item: VariableDto): Promise<void> {
    const epoch = secretEpoch;
    const sequence = requestSeq;
    try {
      const plaintext = await plaintextFor(item);
      if (!variableOperationIsCurrent(item, epoch, sequence)) return;
      await ctx.copy(plaintext, `Variable ${item.key}`, { clearSeconds: 30 });
    } catch (caught) {
      if (!ctx.vault.unlocked) return;
      ctx.toast(
        describeError(caught, "The value could not be copied."),
        "danger",
      );
    }
  }

  function exportOptions(onChange: () => void): {
    format: HTMLSelectElement;
    secretName: HTMLInputElement;
    body: HTMLElement;
  } {
    const format = el("select", {
      class: "km-input km-select",
      "aria-label": "Export format",
    }) as HTMLSelectElement;
    for (const [value, label] of EXPORT_FORMATS) {
      format.append(el("option", { value, text: label }));
    }
    const secretName = textInput({
      placeholder: "Defaults to the environment name",
      autocomplete: "off",
    });
    format.addEventListener("change", onChange);
    return {
      format,
      secretName,
      body: el(
        "div",
        { class: "km-form" },
        field("Format", format),
        field(
          "Kubernetes Secret name",
          secretName,
          "Used only for the Kubernetes Secret format.",
        ),
      ),
    };
  }

  function openExport(): void {
    if (!environment || variables.length === 0) {
      ctx.toast("There are no variables to export.", "warning");
      return;
    }
    const exportEnvironmentId = environment.id;
    const epoch = secretEpoch;
    const sequence = requestSeq;
    let generation = 0;
    let closed = false;
    let preparing = false;
    const output = textArea({ rows: 12 });
    output.readOnly = true;
    const pending = el("p", {
      class: "km-field-hint",
      text: "Decrypted exports exist only in this sheet until you close it.",
    });
    const current = () =>
      !closed &&
      epoch === secretEpoch &&
      sequence === requestSeq &&
      ctx.vault.unlocked &&
      level === "variables" &&
      environment?.id === exportEnvironmentId;
    const options = exportOptions(() => {
      generation += 1;
      output.value = "";
      copy.disabled = true;
      prepare.hidden = false;
      pending.textContent =
        "Prepare the selected format again to decrypt a fresh export.";
    });
    const cleanup = () => {
      closed = true;
      generation += 1;
      output.value = "";
      options.secretName.value = "";
      copy.disabled = true;
    };
    const prepare = el("button", {
      class: "km-btn km-btn--primary",
      type: "button",
      text: "Prepare plaintext export",
      onClick: () => void prepareExport(),
    }) as HTMLButtonElement;
    const copy = ghostButton("Copy export", () => void copyExport());
    copy.disabled = true;
    const sheet = ctx.openSheet({
      title: `Export ${environment.name}`,
      subtitle: "Plaintext is decrypted on this phone, not by Keep",
      tall: true,
      body: el(
        "div",
        { class: "km-form" },
        options.body,
        el(
          "div",
          { class: "km-compose-hint km-compose-hint--secret" },
          "Exports are plaintext secrets. Keep this sheet closed when not in use; Android may retain copied text in other apps.",
        ),
        pending,
        field("Export preview", output),
        formError(),
      ),
      footer: el(
        "div",
        { class: "km-sheet-actions" },
        ghostButton("Close & conceal", () => sheet.close()),
        prepare,
        copy,
      ),
      onClose: cleanup,
    });

    async function copyExport(): Promise<void> {
      if (!current() || copy.disabled || !output.value) return;
      const copyGeneration = generation;
      const value = output.value;
      copy.disabled = true;
      try {
        const copied = await ctx.copy(
          value,
          `${formatLabel(options.format.value)} export`,
          { clearSeconds: 30 },
        );
        if (copied && current() && copyGeneration === generation) {
          output.value = "";
          prepare.hidden = false;
          pending.textContent =
            "Export copied and concealed. Prepare it again to preview another copy.";
        }
      } finally {
        if (!closed) copy.disabled = output.value.length === 0;
      }
    }

    async function prepareExport(): Promise<void> {
      if (preparing) return;
      preparing = true;
      const prepareGeneration = ++generation;
      output.value = "";
      prepare.disabled = true;
      copy.disabled = true;
      const key = ctx.vault.keyCopy();
      if (!key) {
        preparing = false;
        prepare.disabled = false;
        ctx.promptUnlock();
        return;
      }
      if (!current()) {
        preparing = false;
        prepare.disabled = false;
        return;
      }
      let decrypted: Map<string, string> | null = null;
      let entries: Array<{ key: string; value: string }> | null = null;
      try {
        const exportVariables = filteredForExport();
        decrypted = await decryptVariables(
          getBrowserCryptoProvider(),
          key,
          exportVariables,
        );
        entries = exportVariables.map((item) => ({
          key: item.key,
          value: decrypted?.get(item.id) ?? "",
        }));
        if (!current() || prepareGeneration !== generation) return;
        const serialized = serializeEnvironment(
          entries,
          options.format.value as EnvironmentExportFormat,
          {
            kubernetesSecretName:
              options.secretName.value.trim() ||
              `${project?.name ?? "keep"}-${environment?.name ?? "environment"}`,
          },
        );
        if (!current() || prepareGeneration !== generation) return;
        output.value = serialized;
        prepare.hidden = true;
        copy.disabled = false;
        pending.textContent = `${exportVariables.length} matching variables decrypted locally. Close the sheet to clear this plaintext preview.`;
      } catch (caught) {
        if (current() && prepareGeneration === generation) {
          sheet.setError(
            describeError(caught, "The export could not be decrypted."),
          );
        }
      } finally {
        decrypted?.clear();
        entries?.splice(0, entries.length);
        key.fill(0);
        preparing = false;
        prepare.disabled = false;
        if (!closed) copy.disabled = output.value.length === 0;
      }
    }
  }

  function filteredForExport(): VariableDto[] {
    const query = search.trim().toLocaleLowerCase();
    if (!query) return variables;
    return variables.filter((item) =>
      [item.key, item.description ?? "", item.visibility, ...item.tags]
        .join(" ")
        .toLocaleLowerCase()
        .includes(query),
    );
  }

  function openImport(): void {
    const currentEnvironment = environment;
    const currentProject = project;
    if (!currentEnvironment || !currentProject) return;
    const importEnvironmentId = currentEnvironment.id;
    const importProjectId = currentProject.id;
    const importVaultId = currentProject.vaultId;
    const source = textArea({
      rows: 10,
      placeholder: "API_URL=https://example.com\nAPI_TOKEN=paste-a-value",
    });
    const policy = el("select", {
      class: "km-input km-select",
      "aria-label": "Existing variable policy",
    }) as HTMLSelectElement;
    for (const [value, label] of [
      ["overwrite", "Review and update existing variables"],
      ["skip-existing", "Preserve existing values; add only new keys"],
      ["new-only", "Import new variables only"],
    ] as Array<[ImportPolicy, string]>) {
      policy.append(el("option", { value, text: label }));
    }
    const formErrorBox = formError();
    const preview = el("div", { class: "km-import-preview" });
    let plan: DotenvImportPlan | null = null;
    let planBaseVariables: VariableDto[] = [];
    let planBaseVersion = 0;
    let planEpoch = -1;
    let reviewSeq = 0;
    let closed = false;
    let reviewing = false;
    let importing = false;
    const reviewButton = primaryButton("Review encrypted import");
    reviewButton.type = "submit";
    const importButton = ghostButton("Import", () => void executeImport());
    importButton.classList.add("km-btn--primary");
    importButton.disabled = true;
    const form = el(
      "form",
      { class: "km-form" },
      el("p", {
        class: "km-field-hint",
        text: "Paste dotenv content. Values are parsed and encrypted locally; the review shows keys and actions, never secret values.",
      }),
      field("Dotenv document", source),
      field("Existing variables", policy),
      reviewButton,
      preview,
      formErrorBox,
    );
    const resetPlan = () => {
      reviewSeq += 1;
      plan = null;
      preview.replaceChildren();
      importButton.disabled = true;
      importButton.textContent = "Import";
    };
    const environmentIsCurrent = () =>
      ctx.vault.unlocked &&
      level === "variables" &&
      environment?.id === importEnvironmentId;
    const setImportBusy = (busy: boolean) => {
      reviewButton.disabled = busy;
      importButton.disabled = busy || !plan;
      source.readOnly = busy;
      policy.disabled = busy;
    };
    source.addEventListener("input", resetPlan);
    policy.addEventListener("change", resetPlan);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void reviewImport();
    });
    const sheet = ctx.openSheet({
      title: `Import into ${currentEnvironment.name}`,
      subtitle:
        "Encrypted locally · versioned chunks · duplicate keys use the last value",
      tall: true,
      body: form,
      footer: el(
        "div",
        { class: "km-sheet-actions" },
        ghostButton("Cancel", () => sheet.close()),
        importButton,
      ),
      onClose: () => {
        closed = true;
        source.value = "";
        resetPlan();
      },
    });

    async function reviewImport(): Promise<void> {
      if (reviewing || importing || closed) return;
      resetPlan();
      const sourceSnapshot = source.value;
      const policySnapshot = policy.value as ImportPolicy;
      const baseVariables = [...variables];
      const baseVersion = version;
      const reviewSequence = reviewSeq;
      const reviewEpoch = secretEpoch;
      if (!sourceSnapshot.trim()) {
        setFormError(formErrorBox, "Paste dotenv content first.");
        return;
      }
      const key = ctx.vault.keyCopy();
      if (!key) {
        ctx.promptUnlock();
        return;
      }
      reviewing = true;
      reviewButton.disabled = true;
      setFormError(formErrorBox, null);
      try {
        const nextPlan = await planDotenvImport(
          getBrowserCryptoProvider(),
          key,
          sourceSnapshot,
          importVaultId,
          importProjectId,
          importEnvironmentId,
          baseVariables,
          policySnapshot,
        );
        if (
          reviewSequence !== reviewSeq ||
          reviewEpoch !== secretEpoch ||
          !environmentIsCurrent() ||
          closed
        )
          return;
        plan = nextPlan;
        planBaseVariables = baseVariables;
        planBaseVersion = baseVersion;
        planEpoch = reviewEpoch;
        const errors = plan.diagnostics.filter(
          ({ severity }) => severity === "error",
        );
        const warnings = plan.diagnostics.filter(
          ({ severity }) => severity === "warning",
        );
        const counts = plan.preview.reduce<Record<string, number>>(
          (result, item) => {
            result[item.kind] = (result[item.kind] ?? 0) + 1;
            return result;
          },
          {},
        );
        preview.append(
          el(
            "section",
            { class: "km-import-summary", "aria-label": "Import review" },
            el("h3", { text: "Review before import" }),
            el(
              "div",
              { class: "km-tags" },
              ...Object.entries(counts).map(([name, count]) =>
                chip(`${count} ${name}`, name === "updated" ? "warn" : ""),
              ),
            ),
            ...plan.preview.map((item) =>
              el(
                "div",
                { class: "km-import-row" },
                el("code", { text: item.key }),
                el("span", { class: "km-muted", text: item.kind }),
              ),
            ),
            ...warnings.map((diagnostic) =>
              el("p", { class: "km-compose-hint", text: diagnostic.message }),
            ),
            ...errors.map((diagnostic) =>
              el("p", { class: "km-form-error", text: diagnostic.message }),
            ),
          ),
        );
        if (errors.length > 0) {
          setFormError(
            formErrorBox,
            "Fix the invalid dotenv entries before importing.",
          );
        } else if (plan.variables.length === 0) {
          setFormError(
            formErrorBox,
            "There are no new or changed values to import for this policy.",
          );
        } else {
          importButton.disabled = false;
          importButton.textContent = `Encrypt & import ${plan.variables.length}`;
        }
      } catch (caught) {
        if (reviewSequence === reviewSeq && !closed) {
          setFormError(
            formErrorBox,
            describeError(
              caught,
              "Existing values could not be decrypted for a safe import review.",
            ),
          );
        }
      } finally {
        key.fill(0);
        reviewing = false;
        reviewButton.disabled = importing;
      }
    }

    async function executeImport(): Promise<void> {
      if (!plan || plan.variables.length === 0 || importing || closed) return;
      const acceptedPlan = plan;
      importing = true;
      setImportBusy(true);
      try {
        const confirmed = await ctx.confirm({
          title: "Import encrypted variables?",
          body: `${acceptedPlan.variables.length} new or changed variables will be uploaded in versioned chunks. Values are already encrypted on this phone. Existing variable tags, descriptions and visibility are preserved.`,
          confirmLabel: "Import variables",
        });
        if (
          !confirmed ||
          closed ||
          plan !== acceptedPlan ||
          planEpoch !== secretEpoch ||
          !environmentIsCurrent()
        )
          return;
        const result = await commitDotenvImport(
          importEnvironmentId,
          acceptedPlan.variables,
          planBaseVariables,
          planBaseVersion,
          (environmentId, input) =>
            ctx.client.imports.commit(environmentId, input),
        );
        // Imported rows always carry their own environment binding. Never put a
        // late result for one environment into another environment's view.
        if (
          environmentIsCurrent() &&
          result.variables.every(
            (item) => item.environmentId === importEnvironmentId,
          )
        ) {
          applyImportResult(result);
          const notifySuccess = !closed && ctx.isActive("projects");
          sheet.close();
          if (notifySuccess) {
            ctx.toast(
              `${result.completed} variables encrypted and imported`,
              "success",
            );
          }
          await loadCurrent(true);
        }
      } catch (caught) {
        const failure = errorWithPartial(caught);
        const cause = failure?.cause ?? caught;
        const canApply = environmentIsCurrent();
        if (failure && canApply) applyImportResult(failure.partial);
        if (!closed && ctx.isActive("projects")) {
          sheet.close();
          const message = isConflict(cause)
            ? "The environment changed during import. Refresh and review the import again."
            : describeError(
                cause,
                "The import stopped before every variable was committed.",
              );
          if (canApply) error = message;
          ctx.toast(
            failure?.partial.completed
              ? `${failure.partial.completed} variables were committed before the import stopped. Review the refreshed environment.`
              : message,
            "warning",
          );
        }
        if (ctx.vault.unlocked) ctx.handleFailure(cause, "Import failed.");
        if (canApply) await loadCurrent(true);
      } finally {
        importing = false;
        if (!closed) setImportBusy(false);
      }
    }
  }

  function applyImportResult(result: ImportCommitResult): void {
    requestSeq += 1; // Invalidate reads that began before this local commit.
    loading = false;
    error = null;
    variables = result.variables;
    version = result.version;
    if (environment) {
      environment = { ...environment, version };
      environments = environments.map((item) =>
        item.id === environment?.id ? environment : item,
      );
    }
    clearSecrets();
    render();
  }

  async function loadCurrent(force = false): Promise<void> {
    if (!ctx.vault.unlocked) {
      render();
      return;
    }
    if (!force && !loading) {
      render();
      return;
    }
    const seq = ++requestSeq;
    const requestedLevel = level;
    const requestedProject = project;
    const requestedEnvironment = environment;
    clearSecrets();
    loading = true;
    error = null;
    render();
    try {
      if (requestedLevel === "projects") {
        const result = await ctx.client.projects.list();
        if (seq !== requestSeq || level !== requestedLevel) return;
        projects = result.projects;
      } else if (requestedLevel === "environments" && requestedProject) {
        const result = await ctx.client.environments.list(requestedProject.id);
        if (
          seq !== requestSeq ||
          project?.id !== requestedProject.id ||
          level !== requestedLevel
        )
          return;
        environments = result.environments;
      } else if (requestedLevel === "variables" && requestedEnvironment) {
        const result = await ctx.client.variables.list(requestedEnvironment.id);
        if (
          seq !== requestSeq ||
          environment?.id !== requestedEnvironment.id ||
          level !== requestedLevel
        )
          return;
        variables = result.variables;
        version = result.version;
        if (environment?.id === requestedEnvironment.id) {
          environment = { ...requestedEnvironment, version };
        }
      }
    } catch (caught) {
      if (seq !== requestSeq) return;
      error = describeError(
        caught,
        `${formatLabel(level)} could not be loaded.`,
      );
      ctx.handleFailure(caught, error);
    } finally {
      if (seq === requestSeq) {
        loading = false;
        render();
      }
    }
  }

  function render(): void {
    renderHeading();
    renderList();
  }

  render();
  return {
    root,
    show: () => void loadCurrent(true),
    hide: () => {
      requestSeq += 1;
      clearSecrets();
    },
    onVaultChange: () => {
      requestSeq += 1;
      clearSecrets();
      if (!ctx.vault.unlocked) {
        projects = [];
        environments = [];
        variables = [];
        project = null;
        environment = null;
        level = "projects";
        clearSearch();
        render();
      } else if (ctx.isActive("projects")) {
        void loadCurrent(true);
      }
    },
  };
}
