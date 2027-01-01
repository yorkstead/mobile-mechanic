import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { getTableName } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { parseRuntimeConfig } from "../src/config/runtime";
import type { AppDatabase } from "../src/db";
import type {
  auditEvents,
  customerAccessTokens,
  notificationOutbox,
  tenants,
} from "../src/db/schema";
import {
  DEMO_OWNER_USER_ID,
  DEMO_RESET_TABLES,
  DEMO_TENANT_ID,
  DemoResetAuthorizationError,
  assertDemoResetAuthorized,
  assertSafeCliDemoDatabaseUrl,
  resetDemoDatabase,
} from "../src/db/reset-demo";
import type { TenantId } from "../src/db/tenant";
import { MechanicAuthError } from "../src/lib/auth/session";
import { handleDemoResetRequest } from "../src/lib/demo-reset-route";

const validOwnerContext = {
  isDemoMode: true as const,
  actorUserId: DEMO_OWNER_USER_ID,
  tenantId: DEMO_TENANT_ID,
  role: "owner" as const,
  source: "authenticated_session" as const,
  requestId: "req-123",
};

const validSession = {
  sessionId: "sess-01",
  userId: DEMO_OWNER_USER_ID,
  userEmail: "demo-owner@ridgeline-mobile.example",
  userName: "Demo Owner",
  tenantId: DEMO_TENANT_ID as TenantId,
  tenantSlug: "ridgeline-mobile-auto",
  businessName: "Ridgeline Mobile Auto",
  role: "owner" as const,
  expiresAt: new Date(Date.now() + 60_000),
};

describe("Demo reset core authorization and PR 2b POST /api/demo/reset", () => {
  test("forbids reset in production and self-hosted even with an owner auth context", () => {
    for (const mode of ["production", "self-hosted"] as const) {
      const config = parseRuntimeConfig({ APP_MODE: mode });
      assert.throws(
        () => assertDemoResetAuthorized(config, validOwnerContext),
        (err: unknown) => {
          assert.ok(err instanceof DemoResetAuthorizationError);
          assert.equal(err.statusCode, 403);
          return true;
        },
      );
    }
  });

  test("requires authenticated actor context in demo modes (401 when missing or unauthenticated)", () => {
    for (const mode of ["public-demo", "client-demo"] as const) {
      const config = parseRuntimeConfig({ APP_MODE: mode });
      for (const badContext of [
        undefined,
        null,
        { isDemoMode: true },
        { isDemoMode: true, actorUserId: "   " },
      ]) {
        assert.throws(
          () => assertDemoResetAuthorized(config, badContext),
          (err: unknown) => {
            assert.ok(err instanceof DemoResetAuthorizationError);
            assert.equal(err.statusCode, 401);
            return true;
          },
        );
      }
    }
  });

  test("rejects non-owner role, wrong source, wrong target tenant, or malformed tenantId with 403", () => {
    const config = parseRuntimeConfig({ APP_MODE: "public-demo" });
    for (const badContext of [
      { ...validOwnerContext, role: "staff" },
      { ...validOwnerContext, isDemoMode: false },
      { ...validOwnerContext, tenantId: "not-a-uuid" },
      {
        ...validOwnerContext,
        tenantId: "22222222-2222-4222-8222-222222222202",
      },
      { ...validOwnerContext, source: "client_header" },
    ]) {
      assert.throws(
        () => assertDemoResetAuthorized(config, badContext),
        (err: unknown) => {
          assert.ok(err instanceof DemoResetAuthorizationError);
          assert.equal(err.statusCode, 403);
          return true;
        },
      );
    }
  });

  test("assertSafeCliDemoDatabaseUrl allows local hosts and blocks remote hosted DBs", () => {
    assert.doesNotThrow(() =>
      assertSafeCliDemoDatabaseUrl("postgresql://u:p@localhost:5432/app"),
    );
    assert.doesNotThrow(() =>
      assertSafeCliDemoDatabaseUrl("postgresql://u:p@127.0.0.1:54399/app"),
    );
    assert.doesNotThrow(() =>
      assertSafeCliDemoDatabaseUrl("postgresql://u:p@db:5432/app"),
    );
    assert.throws(
      () =>
        assertSafeCliDemoDatabaseUrl(
          "postgresql://u:p@ep-cool-pool.us-east-1.aws.neon.tech/neondb",
        ),
      DemoResetAuthorizationError,
    );
  });

  test("resetDemoDatabase deletes/upserts only target tenant across PR 2b tables and preserves unrelated tenants", async () => {
    const otherTenantId = "22222222-2222-4222-8222-222222222202";
    const dialect = new PgDialect();

    const stores: Record<string, Array<Record<string, unknown>>> = {
      notification_outbox: [
        { id: "n1", tenantId: DEMO_TENANT_ID },
        { id: "n2", tenantId: otherTenantId },
      ],
      customer_access_tokens: [
        { id: "t1", tenantId: DEMO_TENANT_ID },
        { id: "t2", tenantId: otherTenantId },
      ],
      audit_events: [
        { id: "a1", tenantId: DEMO_TENANT_ID, action: "demo.old" },
        { id: "a2", tenantId: otherTenantId, action: "unrelated.event" },
      ],
      tenants: [
        { id: DEMO_TENANT_ID, businessName: "Stale Demo Shop" },
        { id: otherTenantId, businessName: "Unrelated Mechanic LLC" },
      ],
    };
    const ops: string[] = [];

    const fakeTx = {
      execute: async () => {
        throw new Error("tx.execute (global TRUNCATE) must never be called");
      },
      delete: (
        table:
          | typeof notificationOutbox
          | typeof customerAccessTokens
          | typeof auditEvents,
      ) => ({
        where: async (clause: Parameters<typeof dialect.sqlToQuery>[0]) => {
          const tableName = getTableName(table);
          const query = dialect.sqlToQuery(clause);
          assert.equal(query.params.length, 1);
          const targetId = String(query.params[0]);
          assert.ok(query.sql.includes(`"${tableName}"."tenant_id" = $1`));
          ops.push(`delete:${tableName}:${targetId}`);
          stores[tableName] = stores[tableName].filter(
            (row) => row.tenantId !== targetId,
          );
        },
      }),
      insert: (table: typeof tenants | typeof auditEvents | Record<string, unknown>) => ({
        values: (row: Record<string, unknown>) => {
          const tableName = getTableName(table as typeof tenants);
          return {
            onConflictDoUpdate: () => ({
              returning: async () => {
                ops.push(`upsert:${tableName}:${String(row.id)}`);
                stores.tenants = stores.tenants.map((t) =>
                  t.id === row.id ? { ...t, ...row } : t,
                );
                return [{ id: String(row.id), slug: String(row.slug) }];
              },
            }),
            onConflictDoNothing: async () => {
              ops.push(`ensure:${tableName}`);
            },
            returning: async () => {
              ops.push(`insert:${tableName}:${String(row.tenantId)}`);
              const inserted = { ...row, id: "audit-reset-001" };
              stores.audit_events.push(inserted);
              return [{ id: "audit-reset-001" }];
            },
          };
        },
      }),
    };
    const fakeDb = {
      transaction: async <T>(fn: (tx: typeof fakeTx) => Promise<T>) => fn(fakeTx),
    } as unknown as AppDatabase;

    const config = parseRuntimeConfig({ APP_MODE: "public-demo" });
    const result = await resetDemoDatabase({
      db: fakeDb,
      runtimeConfig: config,
      authContext: validOwnerContext,
    });

    assert.equal(result.tenantId, DEMO_TENANT_ID);
    assert.deepEqual(result.tablesReset, DEMO_RESET_TABLES);
    assert.deepEqual(ops.slice(0, 4), [
      `delete:notification_outbox:${DEMO_TENANT_ID}`,
      `delete:customer_access_tokens:${DEMO_TENANT_ID}`,
      `delete:audit_events:${DEMO_TENANT_ID}`,
      `upsert:tenants:${DEMO_TENANT_ID}`,
    ]);
    assert.equal(
      stores.notification_outbox.filter((r) => r.tenantId === otherTenantId).length,
      1,
    );
    assert.equal(
      stores.customer_access_tokens.filter((r) => r.tenantId === otherTenantId)
        .length,
      1,
    );
    assert.deepEqual(
      stores.audit_events
        .filter((r) => r.tenantId === otherTenantId)
        .map((r) => r.action),
      ["unrelated.event"],
    );
    assert.deepEqual(
      stores.audit_events
        .filter((r) => r.tenantId === DEMO_TENANT_ID)
        .map((r) => r.action),
      ["demo.reset"],
    );
    assert.equal(
      stores.tenants.find((t) => t.id === otherTenantId)?.businessName,
      "Unrelated Mechanic LLC",
    );
    assert.equal(
      stores.tenants.find((t) => t.id === DEMO_TENANT_ID)?.businessName,
      "Ridgeline Mobile Auto",
    );

    const resetSource = readFileSync(
      path.resolve(process.cwd(), "src/db/reset-demo.ts"),
      "utf8",
    );
    assert.ok(!/TRUNCATE\s+TABLE/i.test(resetSource));
  });

  test("POST /api/demo/reset enforces mode, CSRF/origin, auth, owner/tenant, and rate limit gates", async () => {
    const demoConfig = parseRuntimeConfig({
      APP_MODE: "public-demo",
      DATABASE_URL: "postgresql://u:p@localhost:5432/demo",
      BETTER_AUTH_URL: "https://demo.example.com",
    });
    const prodConfig = parseRuntimeConfig({
      APP_MODE: "production",
      DATABASE_URL: "postgresql://u:p@ep-test.neon.tech/prod",
      BETTER_AUTH_URL: "https://prod.example.com",
    });
    const fakeDb = {} as AppDatabase;

    const makeReq = (origin?: string, extraHeaders: Record<string, string> = {}) =>
      new Request("https://demo.example.com/api/demo/reset", {
        method: "POST",
        headers: {
          ...(origin ? { origin } : {}),
          "x-demo-reset": "true",
          ...extraHeaders,
        },
        body: JSON.stringify({ isDemoMode: true, confirm: true }),
      });

    // 1. Blocked in production even with client demo flags/body and valid session
    const prodRes = await handleDemoResetRequest(makeReq("https://prod.example.com"), {
      getRuntimeConfigFn: () => prodConfig,
      requireSessionFn: async () => validSession,
      getDbFn: () => fakeDb,
    });
    assert.equal(prodRes.status, 403);

    // 2. Blocked when Origin header is missing (CSRF fail closed)
    const noOriginRes = await handleDemoResetRequest(makeReq(undefined), {
      getRuntimeConfigFn: () => demoConfig,
      requireSessionFn: async () => validSession,
      getDbFn: () => fakeDb,
    });
    assert.equal(noOriginRes.status, 403);

    // 3. Blocked on cross-origin request
    const crossOriginRes = await handleDemoResetRequest(
      makeReq("https://evil.example.net"),
      {
        getRuntimeConfigFn: () => demoConfig,
        requireSessionFn: async () => validSession,
        getDbFn: () => fakeDb,
      },
    );
    assert.equal(crossOriginRes.status, 403);

    // 4. Unauthenticated returns 401 even in public-demo with client demo flags
    const unauthRes = await handleDemoResetRequest(makeReq("https://demo.example.com"), {
      getRuntimeConfigFn: () => demoConfig,
      requireSessionFn: async () => {
        throw new MechanicAuthError(401, "Authentication required.");
      },
      getDbFn: () => fakeDb,
    });
    assert.equal(unauthRes.status, 401);

    // 5. Wrong tenant owner returns 403
    const wrongTenantRes = await handleDemoResetRequest(
      makeReq("https://demo.example.com"),
      {
        getRuntimeConfigFn: () => demoConfig,
        requireSessionFn: async () => ({
          ...validSession,
          tenantId: "22222222-2222-4222-8222-222222222202" as TenantId,
        }),
        getDbFn: () => fakeDb,
      },
    );
    assert.equal(wrongTenantRes.status, 403);

    // 6. Rate-limited returns 429 with Retry-After
    const limitedRes = await handleDemoResetRequest(
      makeReq("https://demo.example.com"),
      {
        getRuntimeConfigFn: () => demoConfig,
        requireSessionFn: async () => validSession,
        getDbFn: () => fakeDb,
        checkRateLimitFn: async () => ({
          allowed: false,
          remaining: 0,
          limit: 5,
          resetAt: new Date(Date.now() + 60_000),
          retryAfterSeconds: 60,
          degraded: false,
        }),
      },
    );
    assert.equal(limitedRes.status, 429);
    assert.equal(limitedRes.headers.get("Retry-After"), "60");

    // 7. Authorized demo owner succeeds with 200 and no-store
    const okRes = await handleDemoResetRequest(makeReq("https://demo.example.com"), {
      getRuntimeConfigFn: () => demoConfig,
      requireSessionFn: async () => validSession,
      getDbFn: () => fakeDb,
      checkRateLimitFn: async () => ({
        allowed: true,
        remaining: 4,
        limit: 5,
        resetAt: new Date(Date.now() + 60_000),
        retryAfterSeconds: 0,
        degraded: false,
      }),
      resetFn: async () => ({
        tenantId: DEMO_TENANT_ID,
        slug: "ridgeline-mobile-auto",
        tablesReset: DEMO_RESET_TABLES,
        auditEventId: "audit-ok-1",
      }),
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get("Cache-Control"), "no-store");
    const json = (await okRes.json()) as Record<string, unknown>;
    assert.equal(json.status, "ok");
    assert.equal(json.tenantId, DEMO_TENANT_ID);

    // 8. Rotating spoofed forwarding headers collapses to identical rate-limit identifiers
    const seenNoneIdentifiers: string[] = [];
    for (const fakeIp of ["192.0.2.1", "192.0.2.2"]) {
      await handleDemoResetRequest(
        makeReq("https://demo.example.com", {
          "x-forwarded-for": fakeIp,
          "x-real-ip": fakeIp,
        }),
        {
          getRuntimeConfigFn: () => demoConfig, // default mode: none
          requireSessionFn: async () => validSession,
          getDbFn: () => fakeDb,
          checkRateLimitFn: async ({ identifier }) => {
            seenNoneIdentifiers.push(identifier);
            return {
              allowed: false,
              remaining: 0,
              limit: 5,
              resetAt: new Date(Date.now() + 60_000),
              retryAfterSeconds: 60,
              degraded: false,
            };
          },
        },
      );
    }
    assert.deepEqual(seenNoneIdentifiers, [
      `${DEMO_TENANT_ID}:${validSession.userId}:untrusted_client`,
      `${DEMO_TENANT_ID}:${validSession.userId}:untrusted_client`,
    ]);

    const reverseProxyDemoConfig = parseRuntimeConfig({
      APP_MODE: "public-demo",
      DATABASE_URL: "postgresql://u:p@localhost:5432/demo",
      BETTER_AUTH_URL: "https://demo.example.com",
      TRUSTED_PROXY_MODE: "reverse-proxy",
      TRUSTED_PROXY_HOPS: "1",
    });
    const seenProxyIdentifiers: string[] = [];
    for (const spoofPrefix of ["192.0.2.10", "192.0.2.99"]) {
      await handleDemoResetRequest(
        makeReq("https://demo.example.com", {
          "x-forwarded-for": `${spoofPrefix}, 198.51.100.42`,
        }),
        {
          getRuntimeConfigFn: () => reverseProxyDemoConfig,
          requireSessionFn: async () => validSession,
          getDbFn: () => fakeDb,
          checkRateLimitFn: async ({ identifier }) => {
            seenProxyIdentifiers.push(identifier);
            return {
              allowed: false,
              remaining: 0,
              limit: 5,
              resetAt: new Date(Date.now() + 60_000),
              retryAfterSeconds: 60,
              degraded: false,
            };
          },
        },
      );
    }
    assert.deepEqual(seenProxyIdentifiers, [
      `${DEMO_TENANT_ID}:${validSession.userId}:ip:198.51.100.42`,
      `${DEMO_TENANT_ID}:${validSession.userId}:ip:198.51.100.42`,
    ]);
  });
});
