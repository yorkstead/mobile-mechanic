import { eq } from "drizzle-orm";
import { z } from "zod";
import type { RuntimeConfig } from "@/config/runtime";
import type { AppDatabase } from "./index";
import {
  auditEvents,
  customerAccessTokens,
  notificationOutbox,
  tenantMemberships,
  tenants,
  users,
  type NewTenant,
} from "./schema";

/**
 * PR 2b Demo Reset Core — paired with authenticated `POST /api/demo/reset`.
 * Preserves strictly tenant-scoped transactional reset (zero global TRUNCATE)
 * and keeps `ON DELETE RESTRICT` integrity for `tenant_memberships`.
 */

export const DEMO_TENANT_ID = "11111111-1111-4111-8111-111111111101";
export const DEMO_OWNER_USER_ID = "demo-owner-user-01";
export const DEMO_OWNER_EMAIL = "demo-owner@ridgeline-mobile.example";
export const DEMO_OWNER_NAME = "Demo Mechanic Owner";

/**
 * Child-to-parent order of tenant-scoped tables managed by `resetDemoDatabase`.
 * Update in lockstep with `src/db/schema.ts` in every PR that adds tables.
 */
export const DEMO_RESET_TABLES = [
  "notification_outbox",
  "customer_access_tokens",
  "audit_events",
  "tenants",
] as const;

export const demoResetAuthContextSchema = z
  .object({
    isDemoMode: z.literal(true),
    actorUserId: z.string().trim().min(1).max(128),
    tenantId: z.string().uuid(),
    role: z.literal("owner"),
    source: z.enum(["authenticated_session", "cli_local_guard"]),
    requestId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export type DemoResetAuthContext = z.infer<typeof demoResetAuthContextSchema>;

export class DemoResetAuthorizationError extends Error {
  constructor(
    readonly statusCode: 401 | 403,
    message: string,
  ) {
    super(message);
    this.name = "DemoResetAuthorizationError";
  }
}

export interface DemoResetResult {
  tenantId: string;
  slug: string;
  tablesReset: readonly string[];
  auditEventId: string;
}

const SAFE_LOCAL_CLI_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
  "db",
  "postgres",
]);

/**
 * Enforce strict server-side authorization before any destructive demo reset.
 * `APP_MODE` or any client-supplied/explicit demo flag alone NEVER grants permission.
 */
export function assertDemoResetAuthorized(
  runtimeConfig: RuntimeConfig,
  authContext: unknown,
  options: { expectedTenantId?: string } = {},
): DemoResetAuthContext {
  if (!runtimeConfig.isDemoMode) {
    throw new DemoResetAuthorizationError(
      403,
      "Demo reset is strictly disabled outside demo modes.",
    );
  }

  if (
    !authContext ||
    typeof authContext !== "object" ||
    Array.isArray(authContext)
  ) {
    throw new DemoResetAuthorizationError(
      401,
      "Authentication required for demo reset.",
    );
  }

  const candidate = authContext as Record<string, unknown>;
  if (
    typeof candidate.actorUserId !== "string" ||
    candidate.actorUserId.trim().length === 0
  ) {
    throw new DemoResetAuthorizationError(
      401,
      "Authenticated owner session required for demo reset.",
    );
  }

  const parsed = demoResetAuthContextSchema.safeParse(authContext);
  if (!parsed.success) {
    throw new DemoResetAuthorizationError(
      403,
      "Caller is not authorized to reset demo data.",
    );
  }

  const expectedTenantId = options.expectedTenantId ?? DEMO_TENANT_ID;
  if (parsed.data.tenantId !== expectedTenantId) {
    throw new DemoResetAuthorizationError(
      403,
      "Caller tenant is not authorized to reset target demo tenant.",
    );
  }

  return parsed.data;
}

/**
 * Guard direct CLI invocations against targeting hosted/production databases.
 */
export function assertSafeCliDemoDatabaseUrl(
  databaseUrl: string,
  options: { allowExplicitDemoRemote?: boolean } = {},
): void {
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new DemoResetAuthorizationError(
      403,
      "Invalid DATABASE_URL for CLI demo reset.",
    );
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new DemoResetAuthorizationError(
      403,
      "DATABASE_URL must use PostgreSQL protocol for CLI demo reset.",
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!SAFE_LOCAL_CLI_HOSTS.has(hostname) && !options.allowExplicitDemoRemote) {
    throw new DemoResetAuthorizationError(
      403,
      "Refusing CLI demo reset against a non-local database host.",
    );
  }
}

export function buildDemoSeedTenant(
  runtimeConfig: RuntimeConfig,
  tenantId: string = DEMO_TENANT_ID,
): NewTenant {
  const isClientDemo = runtimeConfig.appMode === "client-demo";
  return {
    id: tenantId,
    slug: runtimeConfig.defaultTenantSlug,
    businessName: isClientDemo
      ? runtimeConfig.branding.businessName
      : "Ridgeline Mobile Auto",
    appName: runtimeConfig.branding.appName,
    badgeLabel: runtimeConfig.branding.badgeLabel,
    phone: "555-0148",
    email: "demo@ridgeline-mobile.example",
    serviceAreaText: "Fictional Metro Service Area (Demo Only)",
    timezone: "America/Denver",
    themeMode: runtimeConfig.branding.mode,
    brandPrimary:
      runtimeConfig.branding.light.primary === "#0A84FF"
        ? null
        : runtimeConfig.branding.light.primary,
    brandAccent: null,
    logoUrl: runtimeConfig.branding.logoUrl ?? null,
    defaultLaborRateCents: 13500,
    defaultLaborCostRateCents: 4800,
    defaultDiagnosticFeeCents: 9500,
    creditDiagnosticTowardRepair: true,
    defaultTravelFeeCents: 3500,
    travelCostPerJobCents: 1400,
    defaultTaxRateBps: 750,
    taxPartsEnabled: true,
    taxLaborEnabled: false,
    slotIntervalMinutes: 30,
    bufferMinutes: 30,
    bookingHorizonDays: 30,
    minNoticeHours: 12,
    isDefaultTenant: true,
  };
}

export async function resetDemoDatabase(params: {
  db: AppDatabase;
  runtimeConfig: RuntimeConfig;
  authContext: unknown;
  expectedTenantId?: string;
}): Promise<DemoResetResult> {
  const verifiedAuth = assertDemoResetAuthorized(
    params.runtimeConfig,
    params.authContext,
    { expectedTenantId: params.expectedTenantId },
  );
  const targetTenantId = verifiedAuth.tenantId;
  const seedTenant = buildDemoSeedTenant(params.runtimeConfig, targetTenantId);

  return params.db.transaction(async (tx) => {
    // Delete strictly scoped to targetTenantId in child-to-parent order.
    // Every future PR adding tenant-scoped tables MUST add a scoped
    // `tx.delete(table).where(eq(table.tenantId, targetTenantId))` here
    // and NEVER use global TRUNCATE.
    await tx
      .delete(notificationOutbox)
      .where(eq(notificationOutbox.tenantId, targetTenantId));
    await tx
      .delete(customerAccessTokens)
      .where(eq(customerAccessTokens.tenantId, targetTenantId));
    await tx
      .delete(auditEvents)
      .where(eq(auditEvents.tenantId, targetTenantId));

    // Upsert-reset only targetTenantId so active tenant_memberships FKs
    // (ON DELETE RESTRICT) and any unrelated tenants remain intact.
    const { id: _seedId, ...tenantResetValues } = seedTenant;
    void _seedId;
    const [upsertedTenant] = await tx
      .insert(tenants)
      .values(seedTenant)
      .onConflictDoUpdate({
        target: tenants.id,
        set: {
          ...tenantResetValues,
          updatedAt: new Date(),
        },
      })
      .returning({ id: tenants.id, slug: tenants.slug });

    if (!upsertedTenant) {
      throw new Error("Failed to seed demo tenant.");
    }

    // Ensure the fictional demo owner user & membership exist (no hardcoded password).
    await tx
      .insert(users)
      .values({
        id: DEMO_OWNER_USER_ID,
        name: DEMO_OWNER_NAME,
        email: DEMO_OWNER_EMAIL,
        emailVerified: true,
      })
      .onConflictDoNothing({ target: users.id });

    await tx
      .insert(tenantMemberships)
      .values({
        tenantId: upsertedTenant.id,
        userId: DEMO_OWNER_USER_ID,
        role: "owner",
      })
      .onConflictDoNothing({
        target: [tenantMemberships.tenantId, tenantMemberships.userId],
      });

    const [insertedAudit] = await tx
      .insert(auditEvents)
      .values({
        tenantId: upsertedTenant.id,
        actorType: "mechanic",
        actorId: verifiedAuth.actorUserId,
        action: "demo.reset",
        entityType: "tenant",
        entityId: upsertedTenant.id,
        metadataJson: {
          appMode: params.runtimeConfig.appMode,
          source: verifiedAuth.source,
          tablesReset: [...DEMO_RESET_TABLES],
        },
        requestId: verifiedAuth.requestId ?? null,
      })
      .returning({ id: auditEvents.id });

    if (!insertedAudit) {
      throw new Error("Failed to record demo reset audit event.");
    }

    return {
      tenantId: upsertedTenant.id,
      slug: upsertedTenant.slug,
      tablesReset: DEMO_RESET_TABLES,
      auditEventId: insertedAudit.id,
    };
  });
}
