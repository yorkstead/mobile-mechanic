import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * PR 2a Foundation Schema — ONLY `tenants` and `audit_events`.
 * All remaining 27 tables (and `btree_gist`) are deferred to their consuming
 * PR boundaries per `spec.md` §4.2.1.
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

export type Tenant = typeof tenants.$inferSelect;
export type NewTenant = typeof tenants.$inferInsert;
export type AuditEvent = typeof auditEvents.$inferSelect;
export type NewAuditEvent = typeof auditEvents.$inferInsert;
