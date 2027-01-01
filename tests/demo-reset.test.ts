import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { getTableName } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { parseRuntimeConfig } from "../src/config/runtime";
import type { AppDatabase } from "../src/db";
import type { auditEvents, tenants } from "../src/db/schema";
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

  test("resetDemoDatabase deletes and reseeds only the target tenant, preserving unrelated tenants", async () => {
    const otherTenantId = "22222222-2222-4222-8222-222222222202";
    const dialect = new PgDialect();

    const tenantRows: Array<Record<string, unknown>> = [
      {
        id: DEMO_TENANT_ID,
        slug: "ridgeline-mobile-auto",
        businessName: "Stale Modified Demo Name",
        isDefaultTenant: true,
      },
      {
        id: otherTenantId,
        slug: "unrelated-shop",
        businessName: "Unrelated Mechanic LLC",
        isDefaultTenant: false,
      },
    ];
    const auditRows: Array<Record<string, unknown>> = [
      { id: "audit-stale-demo", tenantId: DEMO_TENANT_ID, action: "demo.old" },
      { id: "audit-unrelated", tenantId: otherTenantId, action: "unrelated.event" },
    ];
    const ops: string[] = [];

    const fakeTx = {
      execute: async () => {
        throw new Error("tx.execute (e.g. global TRUNCATE) must never be called");
      },
      delete: (table: typeof tenants | typeof auditEvents) => ({
        where: async (clause: Parameters<typeof dialect.sqlToQuery>[0]) => {
          const tableName = getTableName(table);
          const query = dialect.sqlToQuery(clause);
          assert.equal(query.params.length, 1);
          const targetId = String(query.params[0]);
          ops.push(`delete:${tableName}:${targetId}`);

          if (tableName === "audit_events") {
            assert.ok(query.sql.includes('"audit_events"."tenant_id" = $1'));
            for (let i = auditRows.length - 1; i >= 0; i -= 1) {
              if (auditRows[i].tenantId === targetId) {
                auditRows.splice(i, 1);
              }
            }
          } else if (tableName === "tenants") {
            assert.ok(query.sql.includes('"tenants"."id" = $1'));
            for (let i = tenantRows.length - 1; i >= 0; i -= 1) {
              if (tenantRows[i].id === targetId) {
                tenantRows.splice(i, 1);
              }
            }
          } else {
            throw new Error(`Unexpected delete table: ${tableName}`);
          }
        },
      }),
      insert: (table: typeof tenants | typeof auditEvents) => ({
        values: (row: Record<string, unknown>) => ({
          returning: async () => {
            const tableName = getTableName(table);
            ops.push(`insert:${tableName}:${String(row.id ?? row.tenantId)}`);
            if (tableName === "tenants") {
              tenantRows.push(row);
              return [{ id: String(row.id), slug: String(row.slug) }];
            }
            const inserted = { ...row, id: "audit-reset-001" };
            auditRows.push(inserted);
            return [{ id: "audit-reset-001" }];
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
    assert.equal(result.auditEventId, "audit-reset-001");
    assert.deepEqual(result.tablesReset, DEMO_RESET_TABLES);
    assert.deepEqual(ops, [
      `delete:audit_events:${DEMO_TENANT_ID}`,
      `delete:tenants:${DEMO_TENANT_ID}`,
      `insert:tenants:${DEMO_TENANT_ID}`,
      `insert:audit_events:${DEMO_TENANT_ID}`,
    ]);

    const demoTenant = tenantRows.find((r) => r.id === DEMO_TENANT_ID);
    const otherTenant = tenantRows.find((r) => r.id === otherTenantId);
    assert.equal(tenantRows.length, 2);
    assert.equal(demoTenant?.businessName, "Ridgeline Mobile Auto");
    assert.equal(otherTenant?.businessName, "Unrelated Mechanic LLC");

    assert.equal(auditRows.length, 2);
    assert.deepEqual(
      auditRows.filter((r) => r.tenantId === DEMO_TENANT_ID).map((r) => r.action),
      ["demo.reset"],
    );
    assert.deepEqual(
      auditRows.filter((r) => r.tenantId === otherTenantId).map((r) => r.action),
      ["unrelated.event"],
    );

    const resetSource = readFileSync(
      path.resolve(process.cwd(), "src/db/reset-demo.ts"),
      "utf8",
    );
    assert.ok(!/TRUNCATE\s+TABLE/i.test(resetSource));
  });

  test("no HTTP /api/demo/reset route exists in PR 2a", () => {
    const resetRoutePath = path.resolve(
      process.cwd(),
      "src/app/api/demo/reset/route.ts",
    );
    assert.equal(existsSync(resetRoutePath), false);
  });
});
