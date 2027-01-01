import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { AppDatabase } from "@/db";

export interface RateLimitOptions {
  scope: string;
  identifier: string;
  limit: number;
  windowSeconds: number;
  now?: Date;
  failMode?: "closed" | "open";
  pruneBatchSize?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  limit: number;
  resetAt: Date;
  retryAfterSeconds: number;
  degraded: boolean;
}

const DEFAULT_PRUNE_BATCH_SIZE = 250;

export function hashRateLimitKey(scope: string, identifier: string): string {
  const normalized = `${scope.trim().toLowerCase()}:${identifier.trim().toLowerCase()}`;
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

export function extractClientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first && first.length <= 64) {
      return first;
    }
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp && realIp.length <= 64) {
    return realIp;
  }
  return "unknown";
}

export async function pruneExpiredRateLimitBuckets(
  db: AppDatabase,
  options: { now?: Date; maxRows?: number } = {},
): Promise<number> {
  const now = options.now ?? new Date();
  const maxRows = Math.max(1, Math.min(options.maxRows ?? DEFAULT_PRUNE_BATCH_SIZE, 1000));

  const result = await db.execute(sql`
    DELETE FROM "rate_limit_buckets"
    WHERE ctid IN (
      SELECT ctid
      FROM "rate_limit_buckets"
      WHERE "expires_at" < ${now.toISOString()}::timestamptz
      LIMIT ${maxRows}
    )
    RETURNING "bucket_key"
  `);

  return Array.isArray((result as { rows?: unknown[] }).rows)
    ? (result as { rows: unknown[] }).rows.length
    : 0;
}

export async function consumeRateLimit(
  db: AppDatabase,
  options: RateLimitOptions,
): Promise<RateLimitResult> {
  if (!Number.isInteger(options.limit) || options.limit < 1) {
    throw new Error("Rate limit 'limit' must be a positive integer.");
  }
  if (!Number.isInteger(options.windowSeconds) || options.windowSeconds < 1) {
    throw new Error("Rate limit 'windowSeconds' must be a positive integer.");
  }

  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const windowMs = options.windowSeconds * 1000;
  const windowStart = new Date(Math.floor(nowMs / windowMs) * windowMs);
  const expiresAt = new Date(windowStart.getTime() + windowMs);
  const bucketKey = hashRateLimitKey(options.scope, options.identifier);
  const failMode = options.failMode ?? "closed";

  try {
    const upsertResult = await db.execute(sql`
      INSERT INTO "rate_limit_buckets" ("bucket_key", "window_start", "count", "expires_at")
      VALUES (
        ${bucketKey},
        ${windowStart.toISOString()}::timestamptz,
        1,
        ${expiresAt.toISOString()}::timestamptz
      )
      ON CONFLICT ("bucket_key", "window_start")
      DO UPDATE SET "count" = "rate_limit_buckets"."count" + 1
      RETURNING "count", "expires_at"
    `);

    const rawRows = Array.isArray((upsertResult as { rows?: unknown[] }).rows)
      ? (upsertResult as { rows: Array<Record<string, unknown>> }).rows
      : [];
    const row = rawRows[0];
    if (!row || (typeof row.count !== "number" && typeof row.count !== "string")) {
      throw new Error("Missing rate limit upsert row.");
    }

    const count = Number(row.count);
    const rawExpiresAt = row.expires_at;
    const resetAt =
      rawExpiresAt instanceof Date
        ? rawExpiresAt
        : new Date(String(rawExpiresAt));
    const allowed = count <= options.limit;
    const remaining = Math.max(0, options.limit - count);
    const retryAfterSeconds = allowed
      ? 0
      : Math.max(1, Math.ceil((resetAt.getTime() - nowMs) / 1000));

    // Opportunistic bounded expiry cleanup; failure must not flip an otherwise allowed check.
    try {
      await pruneExpiredRateLimitBuckets(db, {
        now,
        maxRows: options.pruneBatchSize ?? DEFAULT_PRUNE_BATCH_SIZE,
      });
    } catch {
      // Cleanup is best-effort and bounded
    }

    return {
      allowed,
      remaining,
      limit: options.limit,
      resetAt,
      retryAfterSeconds,
      degraded: false,
    };
  } catch {
    if (failMode === "open") {
      return {
        allowed: true,
        remaining: 1,
        limit: options.limit,
        resetAt: expiresAt,
        retryAfterSeconds: 0,
        degraded: true,
      };
    }

    return {
      allowed: false,
      remaining: 0,
      limit: options.limit,
      resetAt: expiresAt,
      retryAfterSeconds: options.windowSeconds,
      degraded: true,
    };
  }
}
