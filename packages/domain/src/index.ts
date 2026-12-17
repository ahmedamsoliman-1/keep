export * from "./clipboard";

export type EntityId = string;

export interface AuditedEntity {
  id: EntityId;
  ownerId: EntityId;
  vaultId: EntityId;
  createdAt: Date;
  updatedAt: Date;
}

export type EnvironmentKind =
  "local" | "development" | "testing" | "staging" | "production" | "custom";

export interface Project extends AuditedEntity {
  name: string;
  description: string | null;
  archivedAt: Date | null;
}

export interface Environment extends AuditedEntity {
  projectId: EntityId;
  name: string;
  kind: EnvironmentKind;
  version: number;
  contentRevision: string;
  archivedAt: Date | null;
}

export type VariableVisibility = "secret" | "protected" | "plain";

export interface Variable extends AuditedEntity {
  projectId: EntityId;
  environmentId: EntityId;
  key: string;
  normalizedKey: string;
  encryptedValue: string;
  encryptionIv: string;
  encryptionVersion: number;
  visibility: VariableVisibility;
  tags: string[];
  description: string | null;
}

export interface ProjectRepository {
  findById(
    ownerId: EntityId,
    vaultId: EntityId,
    projectId: EntityId,
  ): Promise<Project | null>;
  list(ownerId: EntityId, vaultId: EntityId): Promise<Project[]>;
  save(project: Project): Promise<void>;
}

export interface EnvironmentRepository {
  findById(
    ownerId: EntityId,
    vaultId: EntityId,
    environmentId: EntityId,
  ): Promise<Environment | null>;
  listByProject(
    ownerId: EntityId,
    vaultId: EntityId,
    projectId: EntityId,
  ): Promise<Environment[]>;
  save(environment: Environment): Promise<void>;
}

/**
 * A password entry. The whole entry (title, url, username, password, notes,
 * folder, tags, favorite) is encrypted client-side into `encryptedData`; the
 * server never sees any of those fields. `version` provides per-item optimistic
 * concurrency across devices.
 */
export interface PasswordItem extends AuditedEntity {
  version: number;
  encryptedData: string;
  encryptionIv: string;
  encryptionVersion: number;
}

export interface PasswordRepository {
  list(ownerId: EntityId, vaultId: EntityId): Promise<PasswordItem[]>;
  save(item: PasswordItem): Promise<void>;
}

export interface AuthenticatorItem extends AuditedEntity {
  version: number;
  encryptedData: string;
  encryptionIv: string;
  encryptionVersion: number;
}

export interface AuthenticatorRepository {
  list(ownerId: EntityId, vaultId: EntityId): Promise<AuthenticatorItem[]>;
  save(item: AuthenticatorItem): Promise<void>;
}

/**
 * A prompt entry. The whole entry (title, body, tags) is encrypted client-side
 * into `encryptedData`; the server never sees any of those fields. `version`
 * provides per-item optimistic concurrency across devices.
 */
export interface PromptItem extends AuditedEntity {
  version: number;
  encryptedData: string;
  encryptionIv: string;
  encryptionVersion: number;
}

export interface PromptRepository {
  list(ownerId: EntityId, vaultId: EntityId): Promise<PromptItem[]>;
  save(item: PromptItem): Promise<void>;
}

/**
 * An API-key entry. The whole entry (name, key, expiry, notes, tags) is
 * encrypted client-side into `encryptedData`; the server never sees the key or
 * which service it belongs to. `version` provides per-item optimistic
 * concurrency across devices.
 */
export interface ApiKeyItem extends AuditedEntity {
  version: number;
  encryptedData: string;
  encryptionIv: string;
  encryptionVersion: number;
}

export interface ApiKeyRepository {
  list(ownerId: EntityId, vaultId: EntityId): Promise<ApiKeyItem[]>;
  save(item: ApiKeyItem): Promise<void>;
}

/**
 * A file-secret entry (service-account JSON, certificates, keystores, license
 * blobs…). The whole entry (name, original file name, arbitrary content,
 * encoding hint, notes, tags) is encrypted client-side into `encryptedData`;
 * the server never sees the file name or content. `version` provides per-item
 * optimistic concurrency across devices.
 */
export interface FileSecretItem extends AuditedEntity {
  version: number;
  encryptedData: string;
  encryptionIv: string;
  encryptionVersion: number;
}

export interface FileSecretRepository {
  list(ownerId: EntityId, vaultId: EntityId): Promise<FileSecretItem[]>;
  save(item: FileSecretItem): Promise<void>;
}
