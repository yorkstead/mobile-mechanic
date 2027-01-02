import type { AppDatabase } from "@/db";
import { auditEvents, type AuditEvent } from "@/db/schema";
import { parseTenantId } from "@/db/tenant";

export type AuditActorType = "mechanic" | "customer_token" | "webhook" | "system";

const SENSITIVE_KEY_PATTERN =
  /token|secret|password|authorization|cookie|api.?key|dsn|connection.?string|signature|credential/i;
const MAX_STRING_LENGTH = 512;
const MAX_DEPTH = 4;

function sanitizeValue(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") {
    return value.length > MAX_STRING_LENGTH
      ? `${value.slice(0, MAX_STRING_LENGTH)}…[truncated]`
      : value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (depth >= MAX_DEPTH) {
    return "[max-depth]";
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = sanitizeValue(entry, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export function sanitizeAuditMetadata(
  metadata: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!metadata) return {};
  return sanitizeValue(metadata, 0) as Record<string, unknown>;
}

export interface RecordAuditEventInput {
  tenantId: string;
  actorType: AuditActorType;
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Record<string, unknown>;
  requestId?: string | null;
}

export async function recordAuditEvent(
  db: AppDatabase,
  input: RecordAuditEventInput,
): Promise<AuditEvent> {
  const verifiedTenantId = parseTenantId(input.tenantId);
  const sanitized = sanitizeAuditMetadata(input.metadata);

  const [created] = await db
    .insert(auditEvents)
    .values({
      tenantId: verifiedTenantId,
      actorType: input.actorType,
      actorId: input.actorId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      metadataJson: sanitized,
      requestId: input.requestId ?? null,
    })
    .returning();

  if (!created) {
    throw new Error("Failed to insert audit event.");
  }

  return created;
}
