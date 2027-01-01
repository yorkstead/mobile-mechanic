import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@/db";
import {
  customerAccessTokens,
  type CustomerAccessToken,
  type CustomerTokenPurpose,
  type CustomerTokenResourceType,
} from "@/db/schema";
import { parseTenantId } from "@/db/tenant";
import { recordAuditEvent } from "@/lib/audit";

export const CUSTOMER_TOKEN_DEFAULT_TTL_DAYS: Record<CustomerTokenPurpose, number> = {
  booking_status: 30,
  estimate_approval: 14,
  invoice_payment: 30,
  receipt: 90,
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const TOKEN_PLAINTEXT_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

const uuidSchema = z.string().uuid();

export function generateCustomerTokenPlaintext(): string {
  return randomBytes(32).toString("base64url");
}

export function hashCustomerToken(plaintextToken: string): string {
  return createHash("sha256").update(plaintextToken, "utf8").digest("hex");
}

function digestsEqualConstantTime(leftHex: string, rightHex: string): boolean {
  if (leftHex.length !== 64 || rightHex.length !== 64) {
    return false;
  }
  const left = Buffer.from(leftHex, "hex");
  const right = Buffer.from(rightHex, "hex");
  if (left.length !== 32 || right.length !== 32) {
    return false;
  }
  return timingSafeEqual(left, right);
}

export interface IssueCustomerTokenInput {
  tenantId: string;
  purpose: CustomerTokenPurpose;
  resourceType: CustomerTokenResourceType;
  resourceId: string;
  expiresAt?: Date;
  actorUserId?: string | null;
  requestId?: string | null;
  now?: Date;
}

export interface IssuedCustomerToken {
  id: string;
  plaintextToken: string;
  expiresAt: Date;
}

export async function issueCustomerAccessToken(
  db: AppDatabase,
  input: IssueCustomerTokenInput,
): Promise<IssuedCustomerToken> {
  const tenantId = parseTenantId(input.tenantId);
  const resourceIdParsed = uuidSchema.safeParse(input.resourceId);
  if (!resourceIdParsed.success) {
    throw new Error("Invalid customer token resourceId.");
  }

  const now = input.now ?? new Date();
  const expiresAt =
    input.expiresAt ??
    new Date(
      now.getTime() + CUSTOMER_TOKEN_DEFAULT_TTL_DAYS[input.purpose] * MS_PER_DAY,
    );
  if (expiresAt.getTime() <= now.getTime()) {
    throw new Error("Customer token expiresAt must be in the future.");
  }

  const plaintextToken = generateCustomerTokenPlaintext();
  const tokenHash = hashCustomerToken(plaintextToken);

  const [created] = await db
    .insert(customerAccessTokens)
    .values({
      tenantId,
      tokenHash,
      purpose: input.purpose,
      resourceType: input.resourceType,
      resourceId: resourceIdParsed.data,
      expiresAt,
      useCount: 0,
    })
    .returning({ id: customerAccessTokens.id, expiresAt: customerAccessTokens.expiresAt });

  if (!created) {
    throw new Error("Failed to issue customer access token.");
  }

  // Never log plaintext token or tokenHash in audit metadata
  await recordAuditEvent(db, {
    tenantId,
    actorType: input.actorUserId ? "mechanic" : "system",
    actorId: input.actorUserId ?? null,
    action: "customer_token.issued",
    entityType: "customer_access_token",
    entityId: created.id,
    metadata: {
      purpose: input.purpose,
      resourceType: input.resourceType,
      resourceId: resourceIdParsed.data,
      expiresAt: created.expiresAt.toISOString(),
    },
    requestId: input.requestId ?? null,
  });

  return {
    id: created.id,
    plaintextToken,
    expiresAt: created.expiresAt,
  };
}

export type VerifyCustomerTokenResult =
  | {
      ok: true;
      token: Omit<CustomerAccessToken, "tokenHash">;
    }
  | {
      ok: false;
      reason: "invalid" | "expired" | "revoked" | "scope_mismatch";
    };

export interface VerifyCustomerTokenInput {
  plaintextToken: string;
  expectedPurpose: CustomerTokenPurpose;
  expectedResourceType?: CustomerTokenResourceType;
  expectedResourceId?: string;
  expectedTenantId?: string;
  now?: Date;
  recordUse?: boolean;
}

export async function verifyCustomerAccessToken(
  db: AppDatabase,
  input: VerifyCustomerTokenInput,
): Promise<VerifyCustomerTokenResult> {
  if (
    typeof input.plaintextToken !== "string" ||
    !TOKEN_PLAINTEXT_PATTERN.test(input.plaintextToken)
  ) {
    return { ok: false, reason: "invalid" };
  }

  // Validate expected UUID scopes before hitting PostgreSQL to avoid 22P02 errors.
  if (
    input.expectedTenantId !== undefined &&
    !uuidSchema.safeParse(input.expectedTenantId).success
  ) {
    return { ok: false, reason: "scope_mismatch" };
  }
  if (
    input.expectedResourceId !== undefined &&
    !uuidSchema.safeParse(input.expectedResourceId).success
  ) {
    return { ok: false, reason: "scope_mismatch" };
  }

  const candidateHash = hashCustomerToken(input.plaintextToken);
  const [record] = await db
    .select()
    .from(customerAccessTokens)
    .where(eq(customerAccessTokens.tokenHash, candidateHash))
    .limit(1);

  if (!record || !digestsEqualConstantTime(record.tokenHash, candidateHash)) {
    return { ok: false, reason: "invalid" };
  }

  const matchesScope = (row: CustomerAccessToken): boolean => {
    if (row.purpose !== input.expectedPurpose) return false;
    if (
      input.expectedResourceType &&
      row.resourceType !== input.expectedResourceType
    ) {
      return false;
    }
    if (
      input.expectedResourceId &&
      row.resourceId !== input.expectedResourceId
    ) {
      return false;
    }
    if (input.expectedTenantId && row.tenantId !== input.expectedTenantId) {
      return false;
    }
    return true;
  };

  if (record.revokedAt !== null) {
    return { ok: false, reason: "revoked" };
  }

  const readNow = input.now ?? new Date();
  if (record.expiresAt.getTime() <= readNow.getTime()) {
    return { ok: false, reason: "expired" };
  }

  if (!matchesScope(record)) {
    return { ok: false, reason: "scope_mismatch" };
  }

  let effectiveRecord: CustomerAccessToken = record;
  if (input.recordUse !== false) {
    const updateNow = input.now ?? new Date();
    const expectedTenantId = input.expectedTenantId ?? record.tenantId;
    const expectedResourceType =
      input.expectedResourceType ?? record.resourceType;
    const expectedResourceId = input.expectedResourceId ?? record.resourceId;

    const updateConditions = [
      eq(customerAccessTokens.id, record.id),
      eq(customerAccessTokens.tokenHash, candidateHash),
      eq(customerAccessTokens.tenantId, expectedTenantId),
      eq(customerAccessTokens.purpose, input.expectedPurpose),
      eq(customerAccessTokens.resourceType, expectedResourceType),
      eq(customerAccessTokens.resourceId, expectedResourceId),
      isNull(customerAccessTokens.revokedAt),
      gt(customerAccessTokens.expiresAt, updateNow),
    ];
    if (input.now === undefined) {
      updateConditions.push(
        sql`${customerAccessTokens.expiresAt} > clock_timestamp()`,
      );
    }

    const [updated] = await db
      .update(customerAccessTokens)
      .set({
        lastUsedAt: updateNow,
        useCount: sql`${customerAccessTokens.useCount} + 1`,
      })
      .where(and(...updateConditions))
      .returning();

    if (!updated) {
      // Re-read after failed atomic update to classify revocation, expiry, or scope races fail-closed.
      const [latest] = await db
        .select()
        .from(customerAccessTokens)
        .where(
          and(
            eq(customerAccessTokens.id, record.id),
            eq(customerAccessTokens.tokenHash, candidateHash),
          ),
        )
        .limit(1);

      if (!latest || !digestsEqualConstantTime(latest.tokenHash, candidateHash)) {
        return { ok: false, reason: "invalid" };
      }
      if (latest.revokedAt !== null) {
        return { ok: false, reason: "revoked" };
      }
      if (!matchesScope(latest)) {
        return { ok: false, reason: "scope_mismatch" };
      }
      const classifyNow = input.now ?? new Date();
      if (
        latest.expiresAt.getTime() <= classifyNow.getTime() ||
        input.now === undefined
      ) {
        return { ok: false, reason: "expired" };
      }
      return { ok: false, reason: "invalid" };
    }
    effectiveRecord = updated;
  }

  const safeToken: Omit<CustomerAccessToken, "tokenHash"> = {
    id: effectiveRecord.id,
    tenantId: effectiveRecord.tenantId,
    purpose: effectiveRecord.purpose,
    resourceType: effectiveRecord.resourceType,
    resourceId: effectiveRecord.resourceId,
    expiresAt: effectiveRecord.expiresAt,
    revokedAt: effectiveRecord.revokedAt,
    revokedReason: effectiveRecord.revokedReason,
    lastUsedAt: effectiveRecord.lastUsedAt,
    useCount: effectiveRecord.useCount,
    createdAt: effectiveRecord.createdAt,
  };

  return { ok: true, token: safeToken };
}

export async function revokeCustomerAccessToken(
  db: AppDatabase,
  input: {
    tenantId: string;
    tokenId: string;
    reason: string;
    actorUserId?: string | null;
    requestId?: string | null;
    now?: Date;
  },
): Promise<{ revoked: boolean }> {
  const tenantId = parseTenantId(input.tenantId);
  if (!uuidSchema.safeParse(input.tokenId).success) {
    return { revoked: false };
  }
  const now = input.now ?? new Date();

  const [updated] = await db
    .update(customerAccessTokens)
    .set({
      revokedAt: now,
      revokedReason: input.reason.trim().slice(0, 200),
    })
    .where(
      and(
        eq(customerAccessTokens.id, input.tokenId),
        eq(customerAccessTokens.tenantId, tenantId),
        isNull(customerAccessTokens.revokedAt),
      ),
    )
    .returning({ id: customerAccessTokens.id });

  if (!updated) {
    return { revoked: false };
  }

  await recordAuditEvent(db, {
    tenantId,
    actorType: input.actorUserId ? "mechanic" : "system",
    actorId: input.actorUserId ?? null,
    action: "customer_token.revoked",
    entityType: "customer_access_token",
    entityId: updated.id,
    metadata: { reason: input.reason.trim().slice(0, 200) },
    requestId: input.requestId ?? null,
  });

  return { revoked: true };
}

export async function revokeResourceCustomerTokens(
  db: AppDatabase,
  input: {
    tenantId: string;
    resourceType: CustomerTokenResourceType;
    resourceId: string;
    purpose?: CustomerTokenPurpose;
    reason: string;
    actorUserId?: string | null;
    requestId?: string | null;
    now?: Date;
  },
): Promise<{ revokedCount: number }> {
  const tenantId = parseTenantId(input.tenantId);
  if (!uuidSchema.safeParse(input.resourceId).success) {
    return { revokedCount: 0 };
  }
  const now = input.now ?? new Date();
  const conditions = [
    eq(customerAccessTokens.tenantId, tenantId),
    eq(customerAccessTokens.resourceType, input.resourceType),
    eq(customerAccessTokens.resourceId, input.resourceId),
    isNull(customerAccessTokens.revokedAt),
  ];
  if (input.purpose) {
    conditions.push(eq(customerAccessTokens.purpose, input.purpose));
  }

  const revokedRows = await db
    .update(customerAccessTokens)
    .set({
      revokedAt: now,
      revokedReason: input.reason.trim().slice(0, 200),
    })
    .where(and(...conditions))
    .returning({ id: customerAccessTokens.id });

  if (revokedRows.length > 0) {
    await recordAuditEvent(db, {
      tenantId,
      actorType: input.actorUserId ? "mechanic" : "system",
      actorId: input.actorUserId ?? null,
      action: "customer_token.bulk_revoked",
      entityType: input.resourceType,
      entityId: input.resourceId,
      metadata: {
        purpose: input.purpose ?? "all",
        revokedCount: revokedRows.length,
        reason: input.reason.trim().slice(0, 200),
      },
      requestId: input.requestId ?? null,
    });
  }

  return { revokedCount: revokedRows.length };
}
