import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "./index";
import {
  auditEvents,
  notificationOutbox,
  tenants,
  type AuditEvent,
  type NotificationOutboxEntry,
  type Tenant,
} from "./schema";
import { recordAuditEvent, type RecordAuditEventInput } from "@/lib/audit";

export const tenantIdSchema = z.string().uuid();

export type TenantId = string & { readonly __brand: "TenantId" };

export class TenantScopeError extends Error {
  readonly statusCode = 403;

  constructor(message: string) {
    super(message);
    this.name = "TenantScopeError";
  }
}

export function parseTenantId(raw: unknown): TenantId {
  const parsed = tenantIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw new TenantScopeError("Invalid tenant identifier.");
  }
  return parsed.data as TenantId;
}

export function assertTenantMatch(
  expectedTenantId: string,
  recordTenantId: string,
): void {
  const expected = parseTenantId(expectedTenantId);
  const actual = parseTenantId(recordTenantId);
  if (expected !== actual) {
    throw new TenantScopeError("Cross-tenant access denied.");
  }
}

function normalizeLimit(limit: number | undefined, fallback = 50): number {
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1) {
    return fallback;
  }
  return Math.min(limit, 200);
}

/**
 * Deny-by-default tenant-scoped repository helper.
 * Always bound to a server-verified TenantId from session/token resolution —
 * never from client-supplied headers, query params, or request bodies.
 */
export function createTenantScopedDb(
  db: AppDatabase,
  verifiedTenantId: TenantId,
) {
  const tenantId = parseTenantId(verifiedTenantId);

  return {
    tenantId,

    assertOwns<T extends { tenantId: string }>(row: T | null | undefined): T {
      if (!row) {
        throw new TenantScopeError("Resource not found in tenant scope.");
      }
      assertTenantMatch(tenantId, row.tenantId);
      return row;
    },

    async getTenant(): Promise<Tenant | null> {
      const [row] = await db
        .select()
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .limit(1);
      return row ?? null;
    },

    async listAuditEvents(limit?: number): Promise<AuditEvent[]> {
      return db
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.tenantId, tenantId))
        .orderBy(desc(auditEvents.occurredAt))
        .limit(normalizeLimit(limit));
    },

    async recordAuditEvent(
      input: Omit<RecordAuditEventInput, "tenantId">,
    ): Promise<AuditEvent> {
      return recordAuditEvent(db, {
        ...input,
        tenantId,
      });
    },

    async listNotificationOutbox(
      limit?: number,
    ): Promise<NotificationOutboxEntry[]> {
      return db
        .select()
        .from(notificationOutbox)
        .where(eq(notificationOutbox.tenantId, tenantId))
        .orderBy(desc(notificationOutbox.createdAt))
        .limit(normalizeLimit(limit));
    },
  };
}

export type TenantScopedDb = ReturnType<typeof createTenantScopedDb>;
