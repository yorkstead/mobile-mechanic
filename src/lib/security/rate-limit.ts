import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { sql } from "drizzle-orm";
import type { TrustedProxyConfig } from "@/config/runtime";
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

export interface RateLimitClientIdentity {
  ip: string | null;
  key: string;
  trusted: boolean;
}

export const UNTRUSTED_CLIENT_IDENTITY = "untrusted_client";
export const DEFAULT_TRUSTED_PROXY_POLICY: TrustedProxyConfig = {
  mode: "none",
  hops: 0,
};

const DEFAULT_PRUNE_BATCH_SIZE = 250;
const MAX_IP_HEADER_VALUE_LENGTH = 64;
const CONTROL_OR_WHITESPACE_PATTERN = /[\s\u0000-\u001f\u007f]/;

export function hashRateLimitKey(scope: string, identifier: string): string {
  const normalized = `${scope.trim().toLowerCase()}:${identifier.trim().toLowerCase()}`;
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

function normalizeIpAddress(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_IP_HEADER_VALUE_LENGTH ||
    CONTROL_OR_WHITESPACE_PATTERN.test(trimmed)
  ) {
    return null;
  }

  let candidate = trimmed;

  // Unwrap bracketed IPv6 literals such as "[2001:db8::1]" or "[2001:db8::1]:443"
  if (candidate.startsWith("[")) {
    const closeIdx = candidate.indexOf("]");
    if (closeIdx <= 1) return null;
    const afterBracket = candidate.slice(closeIdx + 1);
    if (afterBracket.length > 0 && !/^:\d{1,5}$/.test(afterBracket)) {
      return null;
    }
    candidate = candidate.slice(1, closeIdx);
  } else {
    // Strip optional port from IPv4 literals like "198.51.100.1:12345"
    const colonCount = (candidate.match(/:/g) ?? []).length;
    if (colonCount === 1) {
      const [hostPart, portPart] = candidate.split(":");
      if (hostPart && portPart && /^\d{1,5}$/.test(portPart) && isIP(hostPart) === 4) {
        candidate = hostPart;
      }
    }
  }

  candidate = candidate.toLowerCase();

  // Canonicalize IPv4-mapped IPv6 literals (::ffff:198.51.100.1 -> 198.51.100.1)
  if (candidate.startsWith("::ffff:")) {
    const mappedV4 = candidate.slice(7);
    if (isIP(mappedV4) === 4) {
      return mappedV4;
    }
  }

  return isIP(candidate) !== 0 ? candidate : null;
}

function extractRightmostTrustedHop(
  headerValue: string,
  trustedHops: number,
): string | null {
  if (!Number.isInteger(trustedHops) || trustedHops < 1) {
    return null;
  }
  const segments = headerValue
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (segments.length < trustedHops) {
    return null;
  }

  const targetIndex = segments.length - trustedHops;
  let selected: string | null = null;
  // Validate every proxy-appended hop within the trusted boundary; fail closed on any malformed entry.
  for (let i = segments.length - 1; i >= targetIndex; i -= 1) {
    const normalized = normalizeIpAddress(segments[i]);
    if (!normalized) {
      return null;
    }
    selected = normalized;
  }
  return selected;
}

/**
 * Extract the verified client IP according to an explicit trusted-proxy policy:
 * - `none` (default for self-hosted/local/direct): ignores X-Forwarded-For, X-Real-IP,
 *   and X-Vercel-Forwarded-For entirely; only accepts an explicit socket `remoteAddress`.
 * - `vercel` (default when `VERCEL=1`): trusts `x-vercel-forwarded-for` first (right-to-left
 *   hop counting, failing closed if malformed), then `x-real-ip`, then rightmost trusted
 *   hop of `x-forwarded-for`.
 * - `reverse-proxy` (explicit opt-in for Caddy/Nginx/Cloudflare): ignores
 *   `x-vercel-forwarded-for`; uses right-to-left hop counting on `x-forwarded-for`
 *   (failing closed if malformed or fewer entries than `policy.hops`), falling back to
 *   `x-real-ip` only when `x-forwarded-for` is absent and `policy.hops === 1`.
 */
export function extractClientIp(
  headers: Headers,
  policy: TrustedProxyConfig = DEFAULT_TRUSTED_PROXY_POLICY,
  options: { remoteAddress?: string | null } = {},
): string | null {
  const remoteFallback = normalizeIpAddress(options.remoteAddress);

  if (policy.mode === "none") {
    return remoteFallback;
  }

  if (policy.mode === "vercel") {
    const hops = Math.max(1, policy.hops);
    const vercelForwarded = headers.get("x-vercel-forwarded-for");
    if (vercelForwarded !== null) {
      return extractRightmostTrustedHop(vercelForwarded, hops);
    }
    const realIp = headers.get("x-real-ip");
    if (realIp !== null) {
      return normalizeIpAddress(realIp);
    }
    const forwardedFor = headers.get("x-forwarded-for");
    if (forwardedFor !== null) {
      return extractRightmostTrustedHop(forwardedFor, hops);
    }
    return remoteFallback;
  }

  // mode === "reverse-proxy" — ignore Vercel-specific headers completely.
  const forwardedFor = headers.get("x-forwarded-for");
  if (forwardedFor !== null) {
    return extractRightmostTrustedHop(forwardedFor, Math.max(1, policy.hops));
  }
  if (policy.hops === 1) {
    const realIp = headers.get("x-real-ip");
    if (realIp !== null) {
      return normalizeIpAddress(realIp);
    }
  }
  return remoteFallback;
}

/**
 * Resolve a stable, spoof-resistant rate-limit identity from request headers.
 * When no trusted proxy IP is available, collapses all requests to a shared
 * `UNTRUSTED_CLIENT_IDENTITY` bucket so attackers cannot rotate headers to evade limits.
 */
export function resolveRateLimitClientIdentity(
  headers: Headers,
  policy: TrustedProxyConfig = DEFAULT_TRUSTED_PROXY_POLICY,
  options: { remoteAddress?: string | null } = {},
): RateLimitClientIdentity {
  const ip = extractClientIp(headers, policy, options);
  if (ip !== null) {
    return { ip, key: `ip:${ip}`, trusted: true };
  }
  return { ip: null, key: UNTRUSTED_CLIENT_IDENTITY, trusted: false };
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
