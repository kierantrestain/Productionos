/**
 * Bang On OS — canonical relational schema (platform tables).
 *
 * Conventions
 *  - Every tenant row carries org_id; queries are always scoped to the caller's organisation.
 *  - Timestamps are UTC (timestamptz).
 *  - `version` supports optimistic concurrency; `archived_at` is a reversible soft delete.
 *  - Legacy embedded Production Suite tables were moved to the `legacy_production` Postgres schema by
 *    migration 0016 (data preserved, no longer used by the application).
 */
import { sql } from "drizzle-orm";
import { customType } from "drizzle-orm/pg-core";
import {
  pgTable, uuid, text, timestamp, integer, bigint, boolean, date, time, jsonb, doublePrecision,
  uniqueIndex, index, primaryKey,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const ts = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => bigint(name, { mode: "number" });

const common = () => ({
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  createdBy: uuid("created_by"),
  version: integer("version").notNull().default(1),
  archivedAt: ts("archived_at"),
});

// ───────────────────────────── Tenancy, identity, control ─────────────────────────────

export const organisations = pgTable("organisations", {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  timezone: text("timezone").notNull().default("Europe/London"),
  currency: text("currency").notNull().default("GBP"),
  isDemo: boolean("is_demo").notNull().default(false),
  settings: jsonb("settings").$type<OrgSettings>().notNull().default({}),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash"),
  /** Global account lock — only platform administrators may set this (never a tenant-local action). */
  disabledAt: ts("disabled_at"),
  lastLoginAt: ts("last_login_at"),
  emailVerifiedAt: ts("email_verified_at"),
  /** Operator of the hosted service (not a customer role). Granted only by the `admin:grant` CLI. */
  isPlatformAdmin: boolean("is_platform_admin").notNull().default(false),
  passwordChangedAt: ts("password_changed_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/**
 * Workspace membership. `platformRole` is the authority: owner | creator | editor | commenter | reader | portal.
 * `role` is a retired column kept for historical rows (always "member" for new rows).
 * `disabledAt` suspends the member in THIS organisation only.
 */
export const memberships = pgTable("memberships", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").notNull().default("member"),
  platformRole: text("platform_role").notNull().default("editor"),
  disabledAt: ts("disabled_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("memberships_org_user").on(t.orgId, t.userId)]);

export const sessions = pgTable("sessions", {
  id: id(),
  tokenHash: text("token_hash").notNull().unique(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  expiresAt: ts("expires_at").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  userAgent: text("user_agent"),
});

export const invites = pgTable("invites", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: text("role").notNull().default("member"),
  tokenHash: text("token_hash").notNull().unique(),
  /** Workspace role granted on acceptance. */
  platformRole: text("platform_role"),
  invitedBy: uuid("invited_by"),
  acceptedAt: ts("accepted_at"),
  acceptedBy: uuid("accepted_by"),
  revokedAt: ts("revoked_at"),
  expiresAt: ts("expires_at").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Single-use, hashed, expiring tokens for email verification and password reset. */
export const authTokens = pgTable("auth_tokens", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // verify_email | reset_password
  tokenHash: text("token_hash").notNull().unique(),
  email: text("email").notNull(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [index("auth_tokens_user").on(t.userId, t.kind)]);

/** Fixed-window counters shared by every app instance (login, signup, reset, public forms). */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").notNull(),
  windowStart: ts("window_start").notNull(),
  count: integer("count").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.key, t.windowStart] })]);

/** Outbound transactional mail log for auth/system messages (verification, reset, invitations). */
export const systemMail = pgTable("system_mail", {
  id: id(),
  orgId: uuid("org_id"),
  toAddress: text("to_address").notNull(),
  kind: text("kind").notNull(),
  subject: text("subject").notNull(),
  /** Body is stored only when no provider is configured (development) so it can be read from the dev mailbox. */
  body: text("body"),
  status: text("status").notNull(), // sent | not_configured | failed
  providerMessageId: text("provider_message_id"),
  error: text("error"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [index("system_mail_to").on(t.toAddress, t.createdAt)]);

/** Machine credentials for the REST API and MCP server. Hashes only; scoped and revocable. */
export const apiTokens = pgTable("api_tokens", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
  /** The token acts as this user; every request re-checks their CURRENT membership. */
  createdBy: uuid("created_by"),
  /** Ceiling on the effective role (never above the creator's live role). */
  maxRole: text("max_role").notNull().default("reader"),
  /** Optional restriction to specific bases (null = every base the creator can access). */
  baseIds: jsonb("base_ids").$type<string[] | null>(),
  /** "api" (REST) | "mcp" (external AI clients). */
  kind: text("kind").notNull().default("api"),
  /** OAuth: the registered client and the refresh-token family (rotation and revocation). */
  clientId: text("client_id"),
  familyId: uuid("family_id"),
  expiresAt: ts("expires_at"),
  lastUsedAt: ts("last_used_at"),
  revokedAt: ts("revoked_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Append-only. A DB trigger (migration 0001) rejects UPDATE/DELETE. */
export const auditEvents = pgTable("audit_events", {
  id: id(),
  orgId: uuid("org_id").notNull(),
  actorUserId: uuid("actor_user_id"),
  actorLabel: text("actor_label"),
  action: text("action").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: uuid("entity_id"),
  productionId: uuid("production_id"),
  before: jsonb("before"),
  after: jsonb("after"),
  meta: jsonb("meta"),
  at: ts("at").notNull().defaultNow(),
}, (t) => [index("audit_entity").on(t.orgId, t.entityType, t.entityId), index("audit_at").on(t.orgId, t.at)]);

// ───────────────────────────── Migration lineage ─────────────────────────────

export const importBatches = pgTable("import_batches", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  mode: text("mode").notNull(), // dry_run | staging | apply
  sourceLabel: text("source_label").notNull(),
  status: text("status").notNull().default("running"),
  stats: jsonb("stats").$type<Record<string, unknown>>().notNull().default({}),
  startedBy: uuid("started_by"),
  startedAt: ts("started_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
});

export const sourceRecords = pgTable("source_records", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  sourceSystem: text("source_system").notNull().default("airtable"),
  baseId: text("base_id").notNull(),
  tableId: text("table_id").notNull(),
  tableName: text("table_name"),
  recordId: text("record_id").notNull(),
  targetEntityType: text("target_entity_type"),
  targetId: uuid("target_id"),
  importBatchId: uuid("import_batch_id"),
  sourceModifiedAt: ts("source_modified_at"),
  sourceHash: text("source_hash").notNull(),
  migrationStatus: text("migration_status").notNull(), // imported | archived | exception | updated | unchanged
  resolutionNote: text("resolution_note"),
  /** Raw cells for forensic comparison. Restricted to org_admin; never shown on operational screens. */
  raw: jsonb("raw"),
  importedAt: ts("imported_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("source_records_key").on(t.orgId, t.baseId, t.tableId, t.recordId), index("source_records_target").on(t.targetEntityType, t.targetId)]);

export const importExceptions = pgTable("import_exceptions", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  importBatchId: uuid("import_batch_id").notNull(),
  baseId: text("base_id").notNull(),
  tableId: text("table_id").notNull(),
  recordId: text("record_id"),
  kind: text("kind").notNull(), // orphan_link | unmapped_field | validation | attachment_failed | reconciliation
  detail: text("detail").notNull(),
  resolvedAt: ts("resolved_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});










// ───────────────────────────── Workflows, outbox, files ─────────────────────────────

export const workflowDefinitions = pgTable("workflow_definitions", {
  ...common(),
  key: text("key").notNull(),
  name: text("name").notNull(),
  source: text("source").notNull(), // native | sappening_native | ovation_spec
  sourceRef: text("source_ref"),
  sourceDeployment: text("source_deployment"), // deployed | undeployed | spec_only
  triggerEvent: text("trigger_event"),
  conditions: jsonb("conditions").$type<Record<string, unknown>>().notNull().default({}),
  action: text("action"),
  requiresApproval: boolean("requires_approval").notNull().default(false),
  status: text("status").notNull().default("draft"), // draft | approved | active | paused | retired
  disposition: text("disposition").notNull().default("blocked"), // implemented | paused | replaced | retired | blocked
  dispositionEvidence: text("disposition_evidence"),
  ruleVersion: integer("rule_version").notNull().default(1),
  maxAttempts: integer("max_attempts").notNull().default(5),
  ownerUserId: uuid("owner_user_id"),
  notes: text("notes"),
}, (t) => [uniqueIndex("workflow_key").on(t.orgId, t.key)]);

/** Transactional outbox. Written in the same transaction as the business change. */
export const outboxEvents = pgTable("outbox_events", {
  id: id(),
  orgId: uuid("org_id").notNull(),
  type: text("type").notNull(),
  schemaVersion: integer("schema_version").notNull().default(1),
  entityType: text("entity_type"),
  entityId: uuid("entity_id"),
  productionId: uuid("production_id"),
  payload: jsonb("payload").notNull().default({}),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  origin: text("origin").notNull().default("user"), // user | import | system | api
  actorUserId: uuid("actor_user_id"),
  occurredAt: ts("occurred_at").notNull().defaultNow(),
  status: text("status").notNull().default("pending"), // pending | processing | done | failed | dead | suppressed
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: ts("next_attempt_at").notNull().defaultNow(),
  lockedUntil: ts("locked_until"),
  lastError: text("last_error"),
  processedAt: ts("processed_at"),
}, (t) => [index("outbox_pending").on(t.status, t.nextAttemptAt)]);

export const workflowRuns = pgTable("workflow_runs", {
  id: id(),
  orgId: uuid("org_id").notNull(),
  workflowKey: text("workflow_key").notNull(),
  ruleVersion: integer("rule_version").notNull(),
  eventId: uuid("event_id"),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  status: text("status").notNull().default("running"), // running | succeeded | skipped | failed | awaiting_approval | blocked
  attempts: integer("attempts").notNull().default(1),
  result: jsonb("result"),
  lastError: text("last_error"),
  startedAt: ts("started_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
}, (t) => [index("workflow_runs_key").on(t.orgId, t.workflowKey, t.startedAt)]);

/** Outbound communications. Never sent without explicit confirmation + configured provider. */
export const outboundMessages = pgTable("outbound_messages", {
  ...common(),
  productionId: uuid("production_id"),
  channel: text("channel").notNull().default("email"),
  template: text("template").notNull(),
  subjectType: text("subject_type"),
  subjectId: uuid("subject_id"),
  toPersonId: uuid("to_person_id"),
  toAddress: text("to_address"),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  status: text("status").notNull().default("draft"), // draft | awaiting_confirmation | queued | sent | failed | blocked_no_provider | cancelled
  idempotencyKey: text("idempotency_key").notNull(),
  confirmedBy: uuid("confirmed_by"),
  confirmedAt: ts("confirmed_at"),
  attempts: integer("attempts").notNull().default(0),
  providerMessageId: text("provider_message_id"),
  lastError: text("last_error"),
  sentAt: ts("sent_at"),
}, (t) => [uniqueIndex("outbound_idem").on(t.orgId, t.idempotencyKey)]);

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
/** File bytes for the `db` storage driver (small deployments without S3). Metadata stays in `attachments`. */
export const fileBlobs = pgTable("file_blobs", {
  storageKey: text("storage_key").primaryKey(),
  bytes: bytea("bytes").notNull(),
  contentType: text("content_type").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

// ───────────── Organisation settings ─────────────

export interface OrgSettings {
  timezone?: string;
  currency?: string;
  setupComplete?: boolean;
  /** Onboarding progress: create organisation → import/describe → review → configure → publish. */
  onboarding?: { step?: string; completedAt?: string };
  branding?: { logoUrl?: string; accent?: string };
}

// ═════════════════════════ Platform: no-code bases (Airtable-class) ═════════════════════════

/** Workspace-level role for the base platform. commenter/reader are free (non-editing) seats. */
export const PLATFORM_ROLES = ["owner", "creator", "editor", "commenter", "reader"] as const;

export const bases = pgTable("bases", {
  ...common(),
  name: text("name").notNull(),
  description: text("description"),
  icon: text("icon").notNull().default("grid"),
  color: text("color").notNull().default("blue"),
  templateKey: text("template_key"),
  sortOrder: integer("sort_order").notNull().default(0),
  /** "workspace": members get their workspace role unless denied; "private": owners + explicit base members only. */
  visibility: text("visibility").notNull().default("workspace"),
});

/** Per-base role overrides (Airtable "base collaborators"). */
export const baseMembers = pgTable("base_members", {
  orgId: uuid("org_id").notNull(),
  baseId: uuid("base_id").notNull().references(() => bases.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.baseId, t.userId] })]);

export interface TablePermissions {
  create?: string; edit?: string; delete?: string;
  /** Record-level access policy for people below `appliesBelow` (default creator). */
  records?: { mode: "all" | "own" | "own_or_assigned"; assigneeFieldId?: string; appliesBelow?: string };
  /** Shared dataset: other bases in the organisation may link to this table (one-way) and read these fields. */
  shared?: { enabled: boolean; fieldIds: string[] };
}
export const baseTables = pgTable("base_tables", {
  ...common(),
  baseId: uuid("base_id").notNull().references(() => bases.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  sortOrder: integer("sort_order").notNull().default(0),
  primaryFieldId: uuid("primary_field_id"),
  autonumberSeq: integer("autonumber_seq").notNull().default(0),
  /** Minimum role per action, e.g. { create: "editor", delete: "creator" }. */
  permissions: jsonb("permissions").$type<TablePermissions>().notNull().default({}),
}, (t) => [index("base_tables_base").on(t.baseId)]);

export interface FieldPermissions { edit?: string; hiddenBelow?: string }
export const baseFields = pgTable("base_fields", {
  ...common(),
  tableId: uuid("table_id").notNull().references(() => baseTables.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  type: text("type").notNull(),
  options: jsonb("options").$type<import("@/lib/platform/fields").FieldOptions>().notNull().default({}),
  description: text("description"),
  sortOrder: integer("sort_order").notNull().default(0),
  /** Minimum role to edit; minimum role to see (fields hidden below it). */
  permissions: jsonb("permissions").$type<FieldPermissions>().notNull().default({}),
}, (t) => [index("base_fields_table").on(t.tableId)]);

export const baseRecords = pgTable("base_records", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  tableId: uuid("table_id").notNull().references(() => baseTables.id, { onDelete: "cascade" }),
  /** Cell values keyed by field id. Computed fields are never stored. */
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  rowColor: text("row_color"),
  autonumber: integer("autonumber").notNull(),
  sortOrder: doublePrecision("sort_order").notNull().default(0),
  createdAt: ts("created_at").notNull().defaultNow(),
  createdBy: uuid("created_by"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  updatedBy: uuid("updated_by"),
  version: integer("version").notNull().default(1),
  deletedAt: ts("deleted_at"),
  sourceRef: text("source_ref"),
}, (t) => [index("base_records_table").on(t.tableId, t.deletedAt), uniqueIndex("base_records_source").on(t.tableId, t.sourceRef)]);

export type FilterEntry = { fieldId: string; op: string; value?: unknown } | { conjunction: "and" | "or"; conditions: FilterEntry[]; fieldId?: undefined };
export interface ViewConfig {
  /** Filters nest: each entry is a condition or a group { conjunction, conditions }. */
  filters?: { conjunction: "and" | "or"; conditions: FilterEntry[] };
  sorts?: { fieldId: string; dir: "asc" | "desc" }[];
  groups?: { fieldId: string; dir: "asc" | "desc" }[];
  hidden?: string[];
  order?: string[];
  widths?: Record<string, number>;
  frozen?: number;
  rowHeight?: "short" | "medium" | "tall" | "extra";
  color?: { mode: "none" | "select" | "conditions"; fieldId?: string; rules?: { color: string; fieldId: string; op: string; value?: unknown }[] };
  kanbanFieldId?: string; dateFieldId?: string; endDateFieldId?: string; coverFieldId?: string; titleFieldId?: string;
  form?: {
    title?: string; description?: string; submitLabel?: string; successMessage?: string; isPublic?: boolean;
    fields?: { fieldId: string; required?: boolean; help?: string; label?: string; placeholder?: string; pageBreak?: boolean; showIf?: { fieldId: string; op: "is" | "isNot" | "isNotEmpty" | "isEmpty" | "isChecked"; value?: string } }[];
    redirectUrl?: string; allowAnother?: boolean; closed?: boolean; closesAt?: string;
  };
  summaries?: Record<string, string>;
}
export const baseViews = pgTable("base_views", {
  ...common(),
  tableId: uuid("table_id").notNull().references(() => baseTables.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  type: text("type").notNull().default("grid"), // grid | kanban | calendar | gallery | form | timeline | list
  config: jsonb("config").$type<ViewConfig>().notNull().default({}),
  sortOrder: integer("sort_order").notNull().default(0),
  /** Null = collaborative view; a user id = that user's personal view. */
  ownerUserId: uuid("owner_user_id"),
  isLocked: boolean("is_locked").notNull().default(false),
  /** Minimum role that can see this view. */
  visibleTo: text("visible_to"),
  shareToken: text("share_token").unique(),
}, (t) => [index("base_views_table").on(t.tableId)]);

export const recordComments = pgTable("record_comments", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  recordId: uuid("record_id").notNull().references(() => baseRecords.id, { onDelete: "cascade" }),
  body: text("body").notNull(),
  mentions: jsonb("mentions").$type<string[]>().notNull().default([]),
  createdBy: uuid("created_by").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  editedAt: ts("edited_at"),
  deletedAt: ts("deleted_at"),
}, (t) => [index("record_comments_record").on(t.recordId)]);

/** Cell-level revision history per record. */
export const recordRevisions = pgTable("record_revisions", {
  id: id(),
  orgId: uuid("org_id").notNull(),
  recordId: uuid("record_id").notNull(),
  tableId: uuid("table_id").notNull(),
  action: text("action").notNull(), // create | update | delete | restore
  changes: jsonb("changes").$type<Record<string, { from: unknown; to: unknown }>>().notNull().default({}),
  actorUserId: uuid("actor_user_id"),
  actorLabel: text("actor_label"),
  at: ts("at").notNull().defaultNow(),
}, (t) => [index("record_revisions_record").on(t.recordId, t.at)]);

/** Interfaces: dashboards made of widgets (charts, numbers, record lists). */
export const baseInterfaces = pgTable("base_interfaces", {
  ...common(),
  baseId: uuid("base_id").notNull().references(() => bases.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  widgets: jsonb("widgets").$type<Record<string, unknown>[]>().notNull().default([]),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const baseAutomations = pgTable("base_automations", {
  ...common(),
  baseId: uuid("base_id").notNull().references(() => bases.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  isEnabled: boolean("is_enabled").notNull().default(false),
  trigger: jsonb("trigger").$type<Record<string, unknown>>().notNull(),
  actions: jsonb("actions").$type<Record<string, unknown>[]>().notNull().default([]),
  lastRunAt: ts("last_run_at"),
  /** Secret path token for inbound-webhook triggers (rotatable). */
  webhookToken: text("webhook_token").unique(),
  lastScheduledAt: ts("last_scheduled_at"),
  runCount: integer("run_count").notNull().default(0),
  failCount: integer("fail_count").notNull().default(0),
});

/** Immutable history of automation definitions; runs record the version they executed. */
export const automationVersions = pgTable("automation_versions", {
  id: id(),
  orgId: uuid("org_id").notNull(),
  automationId: uuid("automation_id").notNull().references(() => baseAutomations.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  name: text("name").notNull(),
  trigger: jsonb("trigger").$type<Record<string, unknown>>().notNull(),
  actions: jsonb("actions").$type<Record<string, unknown>[]>().notNull(),
  isEnabled: boolean("is_enabled").notNull(),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("automation_versions_one").on(t.automationId, t.version)]);

/** External data syncs into a table (Airtable, CSV URL, another base table). Secrets are encrypted at rest. */
export const syncSources = pgTable("sync_sources", {
  ...common(),
  baseId: uuid("base_id").notNull().references(() => bases.id, { onDelete: "cascade" }),
  tableId: uuid("table_id").references(() => baseTables.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
  secretCipher: text("secret_cipher"),
  intervalMinutes: integer("interval_minutes"),
  status: text("status").notNull().default("idle"),
  lastSyncedAt: ts("last_synced_at"),
  lastError: text("last_error"),
  lastStats: jsonb("last_stats").$type<Record<string, unknown>>(),
});

/** Per-organisation OpenID Connect single sign-on. The client secret is AES-GCM encrypted. */
export const ssoConfigs = pgTable("sso_configs", {
  orgId: uuid("org_id").primaryKey().references(() => organisations.id, { onDelete: "cascade" }),
  issuer: text("issuer").notNull(),
  clientId: text("client_id").notNull(),
  clientSecretCipher: text("client_secret_cipher"),
  allowedDomains: jsonb("allowed_domains").$type<string[]>().notNull().default([]),
  defaultRole: text("default_role").notNull().default("reader"),
  isEnabled: boolean("is_enabled").notNull().default(false),
  enforce: boolean("enforce").notNull().default(false),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  updatedBy: uuid("updated_by"),
});

/** In-app AI agents for a base: instructions + tools scoped to tables; acts with the chatting user's permissions. */
export const baseAgents = pgTable("base_agents", {
  ...common(),
  baseId: uuid("base_id").notNull().references(() => bases.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  emoji: text("emoji").notNull().default("🤖"),
  color: text("color").notNull().default("blue"),
  role: text("role"),
  instructions: text("instructions").notNull().default(""),
  tableIds: jsonb("table_ids").$type<string[]>().notNull().default([]),
  canPropose: boolean("can_propose").notNull().default(true),
  /** Preferred AI provider: "chatgpt" (person's plan), "private", "claude" (Claude API where enabled) — routed by the AI router. */
  provider: text("provider").notNull().default("claude"),
  // ── Workforce ──
  department: text("department"),
  objective: text("objective"),
  /** Delegated permission ceiling for background tasks (never above the delegating person's live role). */
  maxRole: text("max_role").notNull().default("editor"),
  /** Agents this agent may hand work to (one level deep; no cycles). */
  handoffTo: jsonb("handoff_to").$type<string[]>().notNull().default([]),
  /** Max model steps per day for background work (null = organisation budget only). */
  dailyStepBudget: integer("daily_step_budget"),
});

export const agentThreads = pgTable("agent_threads", {
  id: id(),
  orgId: uuid("org_id").notNull(),
  agentId: uuid("agent_id").notNull().references(() => baseAgents.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull(),
  title: text("title").notNull().default("New conversation"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("agent_threads_agent_user").on(t.agentId, t.userId)]);

/** Append-only transcript; `content` holds the model's content blocks unchanged so they can be replayed. */
export const agentMessages = pgTable("agent_messages", {
  id: id(),
  orgId: uuid("org_id").notNull(),
  threadId: uuid("thread_id").notNull().references(() => agentThreads.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  content: jsonb("content").$type<unknown>().notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [index("agent_messages_thread").on(t.threadId, t.createdAt)]);

/** Human approval queue for agent-proposed writes and automation outbound requests. */
export const baseApprovals = pgTable("base_approvals", {
  id: id(),
  orgId: uuid("org_id").notNull(),
  baseId: uuid("base_id").notNull().references(() => bases.id, { onDelete: "cascade" }),
  source: text("source").notNull(), // agent | automation
  sourceId: uuid("source_id"),
  threadId: uuid("thread_id"),
  requestedBy: uuid("requested_by"),
  kind: text("kind").notNull(), // create_record | update_record | add_comment | webhook
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  summary: text("summary").notNull(),
  status: text("status").notNull().default("pending"), // pending | approved | rejected | failed
  result: jsonb("result").$type<Record<string, unknown>>(),
  decidedBy: uuid("decided_by"),
  decidedAt: ts("decided_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [index("base_approvals_base_status").on(t.baseId, t.status)]);

/** Visual applications built on a base: draft config + immutable published versions. */
export const apps = pgTable("apps", {
  ...common(),
  baseId: uuid("base_id").notNull().references(() => bases.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  icon: text("icon").notNull().default("grid"),
  color: text("color").notNull().default("blue"),
  description: text("description"),
  audience: text("audience").notNull().default("workspace"), // workspace | portal
  draft: jsonb("draft").$type<Record<string, unknown>>().notNull(),
  draftRevision: integer("draft_revision").notNull().default(1),
  publishedVersionId: uuid("published_version_id"),
  /** Release candidate shown at /a/<slug>?env=staging to builders before production publish. */
  stagingVersionId: uuid("staging_version_id"),
  templateKey: text("template_key"),
}, (t) => [uniqueIndex("apps_org_slug").on(t.orgId, t.slug)]);

export const appVersions = pgTable("app_versions", {
  id: id(),
  orgId: uuid("org_id").notNull(),
  appId: uuid("app_id").notNull().references(() => apps.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  config: jsonb("config").$type<Record<string, unknown>>().notNull(),
  note: text("note"),
  publishedBy: uuid("published_by"),
  publishedAt: ts("published_at").notNull().defaultNow(),
  /** "staging" (release candidate) or "production". */
  channel: text("channel").notNull().default("production"),
}, (t) => [uniqueIndex("app_versions_app_version").on(t.appId, t.version)]);

/** Source → target identity map for resumable, idempotent migrations (e.g. Airtable export packs). */
export const migrationMap = pgTable("migration_map", {
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  sourceSystem: text("source_system").notNull(), // e.g. "airtable"
  sourceKind: text("source_kind").notNull(), // base | table | field | view | form | automation
  sourceId: text("source_id").notNull(),
  targetId: uuid("target_id").notNull(),
  meta: jsonb("meta").$type<Record<string, unknown>>(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.orgId, t.sourceSystem, t.sourceKind, t.sourceId] }), index("migration_map_target").on(t.targetId)]);

/** Files stored for attachment fields. Bytes live in the storage provider; record values hold {id, filename, size, type}. */
export const baseAttachments = pgTable("base_attachments", {
  id: id(),
  orgId: uuid("org_id").notNull(),
  baseId: uuid("base_id").notNull().references(() => bases.id, { onDelete: "cascade" }),
  tableId: uuid("table_id").notNull(),
  fieldId: uuid("field_id").notNull(),
  recordId: uuid("record_id"),
  filename: text("filename").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
  sha256: text("sha256").notNull(),
  storageKey: text("storage_key").notNull(),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  deletedAt: ts("deleted_at"),
  /** Public form uploads: hash of the form session that uploaded it; only that session can attach it. */
  claimHash: text("claim_hash"),
}, (t) => [index("base_attachments_record").on(t.recordId)]);

/** Automation runs paused by a "wait" step: the remaining steps resume for the record at run_at. */
export const automationWaits = pgTable("automation_waits", {
  id: id(),
  orgId: uuid("org_id").notNull(),
  automationId: uuid("automation_id").notNull().references(() => baseAutomations.id, { onDelete: "cascade" }),
  tableId: uuid("table_id").notNull(),
  recordId: uuid("record_id").notNull(),
  steps: jsonb("steps").$type<unknown[]>().notNull(),
  depth: integer("depth").notNull().default(0),
  runAt: ts("run_at").notNull(),
  status: text("status").notNull().default("waiting"), // waiting | running | done | failed | cancelled
  /** Lease start for the worker that claimed it; expired leases are recovered. */
  claimedAt: ts("claimed_at"),
  attempts: integer("attempts").notNull().default(0),
  createdAt: ts("created_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
  error: text("error"),
}, (t) => [index("automation_waits_due").on(t.status, t.runAt)]);

/** Personal connections to outside accounts (e.g. a person's ChatGPT plan). Tokens are encrypted at rest. */
export const userConnections = pgTable("user_connections", {
  id: id(),
  orgId: uuid("org_id").notNull(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  accountLabel: text("account_label"),
  accessTokenEnc: text("access_token_enc").notNull(),
  refreshTokenEnc: text("refresh_token_enc"),
  expiresAt: ts("expires_at"),
  scopes: text("scopes"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("user_connections_one").on(t.orgId, t.userId, t.provider)]);

/** Every AI call (success or failure): provider, purpose, tokens, latency. Never stores prompts or outputs. */
export const aiUsage = pgTable("ai_usage", {
  id: id(),
  orgId: uuid("org_id").notNull(),
  userId: uuid("user_id"),
  provider: text("provider").notNull(),
  model: text("model").notNull().default(""),
  purpose: text("purpose").notNull(),
  status: text("status").notNull(), // ok | error
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  durationMs: integer("duration_ms").notNull().default(0),
  error: text("error"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [index("ai_usage_org").on(t.orgId, t.createdAt)]);

/** OAuth clients registered by MCP clients (dynamic client registration; public clients with PKCE). */
export const oauthClients = pgTable("oauth_clients", {
  id: id(),
  clientId: text("client_id").notNull().unique(),
  name: text("name").notNull(),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Single-use authorisation codes (hashed), bound to client, redirect URI, PKCE challenge, user and organisation. */
export const oauthCodes = pgTable("oauth_codes", {
  id: id(),
  codeHash: text("code_hash").notNull().unique(),
  clientId: text("client_id").notNull(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  scopes: jsonb("scopes").$type<string[]>().notNull(),
  maxRole: text("max_role").notNull(),
  baseIds: jsonb("base_ids").$type<string[] | null>(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Explicit record sharing for tables with a record-level access policy. */
export const recordShares = pgTable("record_shares", {
  id: id(),
  orgId: uuid("org_id").notNull(),
  recordId: uuid("record_id").notNull().references(() => baseRecords.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").notNull().default("reader"), // reader | editor
  sharedBy: uuid("shared_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("record_shares_one").on(t.recordId, t.userId), index("record_shares_user").on(t.userId)]);

/**
 * AI System Architect runs: persistent checkpoints for system creation and incremental patches.
 * Every resource a run creates or changes is recorded, so a failed or crashed run is compensated
 * (no orphaned bases or half-configured apps) and a successful run can be rolled back.
 */
export const architectRuns = pgTable("architect_runs", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull(),
  kind: text("kind").notNull(), // create_system | patch
  status: text("status").notNull().default("running"), // running | succeeded | failed | rolled_back
  appId: uuid("app_id"),
  baseId: uuid("base_id"),
  request: text("request"),
  plan: jsonb("plan").$type<Record<string, unknown>>().notNull().default({}),
  /** Undo journal, appended as each step completes. */
  journal: jsonb("journal").$type<{ op: string; ref: Record<string, unknown> }[]>().notNull().default([]),
  acceptance: jsonb("acceptance").$type<{ name: string; ok: boolean; detail?: string }[] | null>(),
  error: text("error"),
  createdAt: ts("created_at").notNull().defaultNow(),
  heartbeatAt: ts("heartbeat_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
}, (t) => [index("architect_runs_org").on(t.orgId, t.createdAt), index("architect_runs_status").on(t.status, t.heartbeatAt)]);

/** Organisation-owned, versioned templates saved from customer-built systems (structure only, never records or credentials). */
export const orgTemplates = pgTable("org_templates", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  version: integer("version").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  package: jsonb("package").$type<Record<string, unknown>>().notNull(),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
}, (t) => [uniqueIndex("org_templates_key_version").on(t.orgId, t.key, t.version)]);

/** Persistent agent tasks: manual, scheduled or event-triggered; leased, checkpointed, cancellable. */
export const agentTasks = pgTable("agent_tasks", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  baseId: uuid("base_id").notNull(),
  agentId: uuid("agent_id").notNull().references(() => baseAgents.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  instructions: text("instructions").notNull().default(""),
  status: text("status").notNull().default("queued"), // queued | running | done | failed | cancelled | paused
  trigger: text("trigger").notNull().default("manual"), // manual | schedule | event | handoff
  priority: integer("priority").notNull().default(0),
  /** The person the task acts for: runs as their LIVE identity, capped by the agent's ceiling. */
  runAs: uuid("run_as").notNull(),
  parentTaskId: uuid("parent_task_id"),
  dependsOn: jsonb("depends_on").$type<string[]>().notNull().default([]),
  depth: integer("depth").notNull().default(0),
  dueAt: ts("due_at").notNull().defaultNow(),
  leaseUntil: ts("lease_until"),
  attempts: integer("attempts").notNull().default(0),
  threadId: uuid("thread_id"),
  stepsUsed: integer("steps_used").notNull().default(0),
  cancelRequested: boolean("cancel_requested").notNull().default(false),
  result: text("result"),
  evidence: jsonb("evidence").$type<{ approvals: string[]; handoffs: string[]; knowledgeVersion?: number }>().notNull().default({ approvals: [], handoffs: [] }),
  outcome: text("outcome"), // accepted | rejected (human review of the result)
  error: text("error"),
  dedupeKey: text("dedupe_key").unique(),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  startedAt: ts("started_at"),
  finishedAt: ts("finished_at"),
}, (t) => [index("agent_tasks_due").on(t.status, t.dueAt), index("agent_tasks_agent").on(t.agentId, t.createdAt)]);

/** Recurring work for an agent (local time, DST-aware, once per period). */
export const agentSchedules = pgTable("agent_schedules", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id").notNull().references(() => baseAgents.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  instructions: text("instructions").notNull().default(""),
  schedule: jsonb("schedule").$type<{ every: "hour" | "day" | "week"; hour?: number; weekday?: number; tz?: string }>().notNull(),
  runAs: uuid("run_as").notNull(),
  isEnabled: boolean("is_enabled").notNull().default(true),
  lastPeriod: text("last_period"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/**
 * Organisational knowledge and bounded learning. Facts and corrections come from people; strategies may be
 * proposed from successful tasks but only become active when a creator approves them. Versioned: edits create
 * a new row; regressions deactivate the newest entries automatically. Agents can never change their own
 * permissions through knowledge.
 */
export const agentKnowledge = pgTable("agent_knowledge", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id"), // null = shared with every agent in the organisation
  kind: text("kind").notNull(), // fact | correction | strategy | defect
  content: text("content").notNull(),
  status: text("status").notNull().default("active"), // proposed | active | retired
  version: integer("version").notNull().default(1),
  sourceTaskId: uuid("source_task_id"),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  retiredAt: ts("retired_at"),
}, (t) => [index("agent_knowledge_agent").on(t.orgId, t.agentId, t.status)]);

/** Workspace-level assistant conversations (across every base the person can access). */
export const workspaceAssistantMessages = pgTable("workspace_assistant_messages", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull(),
  threadId: uuid("thread_id").notNull(),
  role: text("role").notNull(),
  content: jsonb("content").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [index("workspace_assistant_thread").on(t.threadId, t.createdAt)]);

/** Last values written by a sync for each source record — used to detect local-vs-source conflicts. */
export const syncState = pgTable("sync_state", {
  syncId: uuid("sync_id").notNull().references(() => syncSources.id, { onDelete: "cascade" }),
  sourceRef: text("source_ref").notNull(),
  values: jsonb("values").$type<Record<string, unknown>>().notNull(),
}, (t) => [primaryKey({ columns: [t.syncId, t.sourceRef] })]);

/** Scheduled delivery of a dashboard (interface) to members. Each recipient's copy is computed with THEIR own permissions. */
export const reportSchedules = pgTable("report_schedules", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  baseId: uuid("base_id").notNull().references(() => bases.id, { onDelete: "cascade" }),
  interfaceId: uuid("interface_id").notNull().references(() => baseInterfaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  schedule: jsonb("schedule").$type<{ every: "day" | "week" | "month"; hour?: number; weekday?: number; tz?: string }>().notNull(),
  recipients: jsonb("recipients").$type<string[]>().notNull().default([]),
  createdBy: uuid("created_by").notNull(),
  isEnabled: boolean("is_enabled").notNull().default(true),
  lastPeriod: text("last_period"),
  lastRunAt: ts("last_run_at"),
  lastStatus: text("last_status"),
  lastError: text("last_error"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** In-app notifications (report delivered, agent task finished or failed, …). */
export const notifications = pgTable("notifications", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  href: text("href"),
  dedupeKey: text("dedupe_key"),
  readAt: ts("read_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Installation-wide secrets generated on first use (e.g. the key that signs form links). */
export const systemSecrets = pgTable("system_secrets", {
  name: text("name").primaryKey(),
  value: text("value").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Every form submission attempt: idempotency, response limits, history and failure reporting. */
export const formSubmissions = pgTable("form_submissions", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  viewId: uuid("view_id").notNull().references(() => baseViews.id, { onDelete: "cascade" }),
  tableId: uuid("table_id").notNull(),
  recordId: uuid("record_id"),
  mode: text("mode").notNull().default("create"), // create | update
  status: text("status").notNull(), // accepted | rejected
  error: text("error"),
  submissionKey: text("submission_key"),
  respondentUserId: uuid("respondent_user_id"),
  respondentKey: text("respondent_key"),
  linkNonce: text("link_nonce"),
  version: integer("version"),
  related: jsonb("related").$type<{ tableId: string; recordId: string; kind: string }[]>().notNull().default([]),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Published form versions (the live form is the newest; older ones can be restored). */
export const formVersions = pgTable("form_versions", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  viewId: uuid("view_id").notNull().references(() => baseViews.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  config: jsonb("config").$type<Record<string, unknown>>().notNull(),
  publishedBy: uuid("published_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
});
