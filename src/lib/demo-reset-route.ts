import { randomUUID } from "node:crypto";
import { parseRuntimeConfig, type RuntimeConfig } from "@/config/runtime";
import { getDb, type AppDatabase } from "@/db";
import {
  DEMO_TENANT_ID,
  DemoResetAuthorizationError,
  resetDemoDatabase,
  type DemoResetResult,
} from "@/db/reset-demo";
import {
  MechanicAuthError,
  requireMechanicSession,
  type MechanicSessionContext,
} from "@/lib/auth/session";
import {
  OriginCheckError,
  assertSameOriginRequest,
} from "@/lib/security/origin";
import {
  consumeRateLimit,
  resolveRateLimitClientIdentity,
  type RateLimitResult,
} from "@/lib/security/rate-limit";

export const DEMO_RESET_RATE_LIMIT = 5;
export const DEMO_RESET_TENANT_RATE_LIMIT = 20;
export const DEMO_RESET_WINDOW_SECONDS = 900; // 15 minutes

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Type": "application/json",
};

export interface DemoResetHandlerDeps {
  env?: Record<string, string | undefined>;
  getRuntimeConfigFn?: () => RuntimeConfig;
  getDbFn?: () => AppDatabase;
  requireSessionFn?: (headers: Headers) => Promise<MechanicSessionContext>;
  checkRateLimitFn?: (params: {
    db: AppDatabase;
    identifier: string;
  }) => Promise<RateLimitResult>;
  resetFn?: (params: {
    db: AppDatabase;
    runtimeConfig: RuntimeConfig;
    authContext: unknown;
  }) => Promise<DemoResetResult>;
}

/**
 * Authenticated, authorized, CSRF-checked, rate-limited demo reset handler.
 * `APP_MODE` or any client-supplied demo flag/header/body NEVER grants permission.
 */
export async function handleDemoResetRequest(
  request: Request,
  deps: DemoResetHandlerDeps = {},
): Promise<Response> {
  const requestId = request.headers.get("x-request-id")?.trim() || randomUUID();

  // Gate 1: Strict server-side demo mode check (fails closed to 403)
  let runtimeConfig: RuntimeConfig;
  try {
    runtimeConfig = deps.getRuntimeConfigFn
      ? deps.getRuntimeConfigFn()
      : parseRuntimeConfig(deps.env ?? process.env, {
          requireDatabaseUrl: true,
        });
  } catch {
    return Response.json(
      { error: "Demo reset is disabled or runtime configuration is invalid." },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  if (!runtimeConfig.isDemoMode) {
    return Response.json(
      { error: "Demo reset is forbidden outside demo modes." },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  // Gate 2: CSRF / same-origin enforcement (fails closed to 403)
  try {
    assertSameOriginRequest(
      request,
      runtimeConfig.betterAuthUrl ?? runtimeConfig.appUrl,
    );
  } catch (err) {
    const message =
      err instanceof OriginCheckError
        ? err.message
        : "Cross-origin request rejected.";
    return Response.json(
      { error: message },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  // Gate 3: Verified Better Auth session + owner membership + target demo tenant
  let session: MechanicSessionContext;
  try {
    session = deps.requireSessionFn
      ? await deps.requireSessionFn(request.headers)
      : await requireMechanicSession({ headers: request.headers });
  } catch (err) {
    if (err instanceof MechanicAuthError) {
      return Response.json(
        { error: err.message },
        { status: err.statusCode, headers: NO_STORE_HEADERS },
      );
    }
    return Response.json(
      { error: "Authentication required." },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  if (session.role !== "owner" || session.tenantId !== DEMO_TENANT_ID) {
    return Response.json(
      { error: "Caller is not authorized to reset this demo tenant." },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  // Gate 4: Bounded PostgreSQL-backed rate limiting (fails closed)
  const db = deps.getDbFn ? deps.getDbFn() : getDb(deps.env ?? process.env);
  const clientIdentity = resolveRateLimitClientIdentity(
    request.headers,
    runtimeConfig.trustedProxy,
  );
  const rateLimitIdentifier = `${session.tenantId}:${session.userId}:${clientIdentity.key}`;
  let rateLimit = deps.checkRateLimitFn
    ? await deps.checkRateLimitFn({
        db,
        identifier: rateLimitIdentifier,
      })
    : await consumeRateLimit(db, {
        scope: "demo_reset",
        identifier: rateLimitIdentifier,
        limit: DEMO_RESET_RATE_LIMIT,
        windowSeconds: DEMO_RESET_WINDOW_SECONDS,
        failMode: "closed",
      });

  if (rateLimit.allowed && !deps.checkRateLimitFn) {
    const tenantRateLimit = await consumeRateLimit(db, {
      scope: "demo_reset_tenant",
      identifier: session.tenantId,
      limit: DEMO_RESET_TENANT_RATE_LIMIT,
      windowSeconds: DEMO_RESET_WINDOW_SECONDS,
      failMode: "closed",
    });
    if (!tenantRateLimit.allowed) {
      rateLimit = tenantRateLimit;
    }
  }

  if (!rateLimit.allowed) {
    return Response.json(
      {
        error: rateLimit.degraded
          ? "Rate limiter unavailable; demo reset temporarily blocked."
          : "Too many demo reset requests. Please try again later.",
      },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(rateLimit.retryAfterSeconds),
        },
      },
    );
  }

  // Gate 5: Tenant-scoped transactional reset + audit log
  try {
    const resetResult = deps.resetFn
      ? await deps.resetFn({
          db,
          runtimeConfig,
          authContext: {
            isDemoMode: true,
            actorUserId: session.userId,
            tenantId: session.tenantId,
            role: "owner",
            source: "authenticated_session",
            requestId,
          },
        })
      : await resetDemoDatabase({
          db,
          runtimeConfig,
          authContext: {
            isDemoMode: true,
            actorUserId: session.userId,
            tenantId: session.tenantId,
            role: "owner",
            source: "authenticated_session",
            requestId,
          },
        });

    return Response.json(
      {
        status: "ok",
        tenantId: resetResult.tenantId,
        slug: resetResult.slug,
        tablesReset: resetResult.tablesReset,
        auditEventId: resetResult.auditEventId,
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    if (err instanceof DemoResetAuthorizationError) {
      return Response.json(
        { error: err.message },
        { status: err.statusCode, headers: NO_STORE_HEADERS },
      );
    }
    return Response.json(
      { error: "Demo reset failed." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
