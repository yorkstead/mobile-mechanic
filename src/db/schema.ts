import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * PR 2a + PR 2b Schema — 10 tables total (`tenants`, `audit_events` + 8 PR 2b
 * auth/security/infrastructure tables). Remaining 19 tables (and `btree_gist`)
 * are deferred to PRs 3–5 per `spec.md` §4.2.1.
 */

export const themeModeEnum = pgEnum("theme_mode", ["layered", "full"]);

export const auditActorTypeEnum = pgEnum("audit_actor_type", [
  "mechanic",
  "customer_token",
  "webhook",
  "system",
]);

export const tenants = pgTable(
  "tenants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull(),
    businessName: text("business_name").notNull(),
    appName: text("app_name").notNull().default("Mobile Mechanic OS"),
    badgeLabel: text("badge_label").notNull().default("MOBILE MECHANIC"),
    phone: text("phone"),
    email: text("email"),
    serviceAreaText: text("service_area_text"),
    timezone: text("timezone").notNull().default("America/Denver"),
    themeMode: themeModeEnum("theme_mode").notNull().default("layered"),
    brandPrimary: text("brand_primary"),
    brandAccent: text("brand_accent"),
    logoUrl: text("logo_url"),
    defaultLaborRateCents: integer("default_labor_rate_cents")
      .notNull()
      .default(12500),
    defaultLaborCostRateCents: integer("default_labor_cost_rate_cents")
      .notNull()
      .default(4500),
    defaultDiagnosticFeeCents: integer("default_diagnostic_fee_cents")
      .notNull()
      .default(9500),
    creditDiagnosticTowardRepair: boolean("credit_diagnostic_toward_repair")
      .notNull()
      .default(true),
    defaultTravelFeeCents: integer("default_travel_fee_cents")
      .notNull()
      .default(0),
    travelCostPerJobCents: integer("travel_cost_per_job_cents")
      .notNull()
      .default(0),
    defaultTaxRateBps: integer("default_tax_rate_bps").notNull().default(0),
    taxPartsEnabled: boolean("tax_parts_enabled").notNull().default(true),
    taxLaborEnabled: boolean("tax_labor_enabled").notNull().default(false),
    slotIntervalMinutes: integer("slot_interval_minutes").notNull().default(30),
    bufferMinutes: integer("buffer_minutes").notNull().default(30),
    bookingHorizonDays: integer("booking_horizon_days").notNull().default(30),
    minNoticeHours: integer("min_notice_hours").notNull().default(12),
    isDefaultTenant: boolean("is_default_tenant").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("tenants_slug_unique").on(table.slug),
    uniqueIndex("tenants_single_default_unique")
      .on(table.isDefaultTenant)
      .where(sql`${table.isDefaultTenant} = true`),
    check(
      "tenants_labor_rate_non_negative",
      sql`${table.defaultLaborRateCents} >= 0`,
    ),
    check(
      "tenants_labor_cost_rate_non_negative",
      sql`${table.defaultLaborCostRateCents} >= 0`,
    ),
    check(
      "tenants_diagnostic_fee_non_negative",
      sql`${table.defaultDiagnosticFeeCents} >= 0`,
    ),
    check(
      "tenants_travel_fee_non_negative",
      sql`${table.defaultTravelFeeCents} >= 0`,
    ),
    check(
      "tenants_travel_cost_non_negative",
      sql`${table.travelCostPerJobCents} >= 0`,
    ),
    check(
      "tenants_tax_rate_bps_bounds",
      sql`${table.defaultTaxRateBps} >= 0 AND ${table.defaultTaxRateBps} <= 10000`,
    ),
    check(
      "tenants_slot_interval_positive",
      sql`${table.slotIntervalMinutes} > 0`,
    ),
    check("tenants_buffer_minutes_non_negative", sql`${table.bufferMinutes} >= 0`),
    check(
      "tenants_booking_horizon_positive",
      sql`${table.bookingHorizonDays} > 0`,
    ),
    check("tenants_min_notice_non_negative", sql`${table.minNoticeHours} >= 0`),
  ],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "restrict" }),
    actorType: auditActorTypeEnum("actor_type").notNull(),
    actorId: text("actor_id"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    metadataJson: jsonb("metadata_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    requestId: text("request_id"),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("audit_events_tenant_entity_idx").on(
      table.tenantId,
      table.entityType,
      table.entityId,
      table.occurredAt,
    ),
    index("audit_events_tenant_occurred_idx").on(
      table.tenantId,
      table.occurredAt,
    ),
  ],
);

/**
 * PR 2b Authentication & Security Foundation Schema — STRICTLY 8 new tables:
 * `users`, `sessions`, `accounts`, `verifications`, `tenant_memberships`,
 * `customer_access_tokens`, `rate_limit_buckets`, `notification_outbox`.
 * Remaining 19 domain tables (and `btree_gist`) remain deferred to PRs 3–5.
 */

export const tenantMemberRoleEnum = pgEnum("tenant_member_role", ["owner"]);

export const customerTokenPurposeEnum = pgEnum("customer_token_purpose", [
  "booking_status",
  "estimate_approval",
  "invoice_payment",
  "receipt",
]);

export const customerTokenResourceTypeEnum = pgEnum(
  "customer_token_resource_type",
  ["service_request", "estimate", "invoice"],
);

export const notificationProviderEnum = pgEnum("notification_provider", [
  "resend",
  "smtp",
  "demo_outbox",
]);

export const notificationStatusEnum = pgEnum("notification_status", [
  "queued",
  "sent",
  "captured_demo",
  "failed",
]);

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex("users_email_unique").on(table.email)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (table) => [
    uniqueIndex("sessions_token_unique").on(table.token),
    index("sessions_user_id_idx").on(table.userId),
    index("sessions_expires_at_idx").on(table.expiresAt),
  ],
);

export const accounts = pgTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("accounts_user_id_idx").on(table.userId),
    uniqueIndex("accounts_provider_account_unique").on(
      table.providerId,
      table.accountId,
    ),
  ],
);

export const verifications = pgTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("verifications_identifier_idx").on(table.identifier)],
);

export const tenantMemberships = pgTable(
  "tenant_memberships",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "restrict" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: tenantMemberRoleEnum("role").notNull().default("owner"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("tenant_memberships_tenant_user_unique").on(
      table.tenantId,
      table.userId,
    ),
    index("tenant_memberships_user_idx").on(table.userId),
  ],
);

export const customerAccessTokens = pgTable(
  "customer_access_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "restrict" }),
    tokenHash: text("token_hash").notNull(),
    purpose: customerTokenPurposeEnum("purpose").notNull(),
    resourceType: customerTokenResourceTypeEnum("resource_type").notNull(),
    resourceId: uuid("resource_id").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedReason: text("revoked_reason"),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    useCount: integer("use_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("customer_access_tokens_hash_unique").on(table.tokenHash),
    index("customer_access_tokens_lookup_idx").on(
      table.tenantId,
      table.resourceType,
      table.resourceId,
      table.purpose,
    ),
    index("customer_access_tokens_expires_idx").on(table.expiresAt),
    check(
      "customer_access_tokens_hash_sha256_len",
      sql`char_length(${table.tokenHash}) = 64`,
    ),
    check(
      "customer_access_tokens_use_count_non_negative",
      sql`${table.useCount} >= 0`,
    ),
  ],
);

export const rateLimitBuckets = pgTable(
  "rate_limit_buckets",
  {
    bucketKey: text("bucket_key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(1),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      name: "rate_limit_buckets_pk",
      columns: [table.bucketKey, table.windowStart],
    }),
    index("rate_limit_buckets_expires_idx").on(table.expiresAt),
    check("rate_limit_buckets_count_non_negative", sql`${table.count} >= 0`),
    check(
      "rate_limit_buckets_window_bounds",
      sql`${table.expiresAt} > ${table.windowStart}`,
    ),
  ],
);

export const notificationOutbox = pgTable(
  "notification_outbox",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "restrict" }),
    provider: notificationProviderEnum("provider").notNull(),
    templateKey: text("template_key").notNull(),
    recipientEmail: text("recipient_email").notNull(),
    subject: text("subject").notNull(),
    bodyPreviewText: text("body_preview_text").notNull(),
    relatedEntityType: text("related_entity_type"),
    relatedEntityId: text("related_entity_id"),
    status: notificationStatusEnum("status").notNull().default("queued"),
    providerMessageId: text("provider_message_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("notification_outbox_tenant_idempotency_unique").on(
      table.tenantId,
      table.idempotencyKey,
    ),
    index("notification_outbox_tenant_status_created_idx").on(
      table.tenantId,
      table.status,
      table.createdAt,
    ),
  ],
);

export type Tenant = typeof tenants.$inferSelect;
export type NewTenant = typeof tenants.$inferInsert;
export type AuditEvent = typeof auditEvents.$inferSelect;
export type NewAuditEvent = typeof auditEvents.$inferInsert;
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Session = typeof sessions.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type Verification = typeof verifications.$inferSelect;
export type TenantMembership = typeof tenantMemberships.$inferSelect;
export type CustomerAccessToken = typeof customerAccessTokens.$inferSelect;
export type CustomerTokenPurpose =
  (typeof customerTokenPurposeEnum.enumValues)[number];
export type CustomerTokenResourceType =
  (typeof customerTokenResourceTypeEnum.enumValues)[number];
export type RateLimitBucket = typeof rateLimitBuckets.$inferSelect;
export type NotificationOutboxEntry = typeof notificationOutbox.$inferSelect;
