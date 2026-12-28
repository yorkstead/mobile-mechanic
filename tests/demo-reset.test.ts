import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { parseRuntimeConfig } from "../src/config/runtime";
import type { AppDatabase } from "../src/db";
import {
  DEMO_RESET_TABLES,
  DEMO_TENANT_ID,
  DemoResetAuthorizationError,
  assertDemoResetAuthorized,
  assertSafeCliDemoDatabaseUrl,
  resetDemoDatabase,
} from "../src/db/reset-demo";

const validOwnerContext = {
  isDemoMode: true as const,
  actorUserId: "user-demo-owner-01",
  tenantId: DEMO_TENANT_ID,
  role: "owner" as const,
  source: "authenticated_session" as const,
  requestId: "req-123",
};

describe("Demo reset core authorization and guards", () => {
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
      for (const badContext of [undefined, null, { isDemoMode: true }, { isDemoMode: true, actorUserId: "   " }]) {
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

  test("resetDemoDatabase executes transactionally with valid owner context", async () => {
    const calls: string[] = [];
    const fakeTx = {
      execute: async () => {
        calls.push("truncate");
        return {};
      },
      insert: () => ({
        values: () => ({
          returning: async () => {
            calls.push("insert");
            return calls.filter((c) => c === "insert").length === 1
              ? [{ id: DEMO_TENANT_ID, slug: "ridgeline-mobile-auto" }]
              : [{ id: "audit-001" }];
          },
        }),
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
    assert.equal(result.slug, "ridgeline-mobile-auto");
    assert.equal(result.auditEventId, "audit-001");
    assert.deepEqual(result.tablesReset, DEMO_RESET_TABLES);
    assert.deepEqual(calls, ["truncate", "insert", "insert"]);
  });

  test("no HTTP /api/demo/reset route exists in PR 2a", () => {
    const resetRoutePath = path.resolve(
      process.cwd(),
      "src/app/api/demo/reset/route.ts",
    );
    assert.equal(existsSync(resetRoutePath), false);
  });
});
