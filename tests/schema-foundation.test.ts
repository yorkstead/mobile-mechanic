import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { getTableName, isTable } from "drizzle-orm";
import { DEMO_RESET_TABLES } from "../src/db/reset-demo";
import * as schema from "../src/db/schema";
import {
  TenantScopeError,
  assertTenantMatch,
  parseTenantId,
} from "../src/db/tenant";

describe("PR 2a + PR 2b schema migrations and tenant guards", () => {
  test("exports strictly the 10 PR 2a + PR 2b tables only", () => {
    const exportedTables = Object.values(schema)
      .filter((value) => isTable(value))
      .map((tbl) => getTableName(tbl))
      .sort();

    assert.deepEqual(exportedTables, [
      "accounts",
      "audit_events",
      "customer_access_tokens",
      "notification_outbox",
      "rate_limit_buckets",
      "sessions",
      "tenant_memberships",
      "tenants",
      "users",
      "verifications",
    ]);

    assert.deepEqual([...DEMO_RESET_TABLES].sort(), [
      "audit_events",
      "customer_access_tokens",
      "notification_outbox",
      "tenants",
    ]);
  });

  test("forward-only SQL migrations keep 0000 intact and add strictly 8 tables in 0001 with zero btree_gist or PR 3-5 tables", () => {
    const drizzleDir = path.resolve(process.cwd(), "drizzle");
    const sqlFiles = readdirSync(drizzleDir)
      .filter((name) => name.endsWith(".sql"))
      .sort();
    assert.equal(sqlFiles.length, 2);
    assert.ok(sqlFiles[0].startsWith("0000_"));
    assert.ok(sqlFiles[1].startsWith("0001_"));

    const m0 = readFileSync(path.join(drizzleDir, sqlFiles[0]), "utf8");
    const m0Tables = [...m0.matchAll(/CREATE TABLE "([^"]+)"/g)]
      .map((m) => m[1])
      .sort();
    assert.deepEqual(m0Tables, ["audit_events", "tenants"]);

    const m1 = readFileSync(path.join(drizzleDir, sqlFiles[1]), "utf8");
    const m1Tables = [...m1.matchAll(/CREATE TABLE "([^"]+)"/g)]
      .map((m) => m[1])
      .sort();
    assert.deepEqual(m1Tables, [
      "accounts",
      "customer_access_tokens",
      "notification_outbox",
      "rate_limit_buckets",
      "sessions",
      "tenant_memberships",
      "users",
      "verifications",
    ]);
    assert.ok(m1.includes("customer_access_tokens_hash_sha256_len"));
    assert.ok(m1.includes("notification_outbox_tenant_idempotency_unique"));
    assert.ok(m1.includes("tenant_memberships_tenant_user_unique"));
    assert.ok(!m1.includes("btree_gist"));
    assert.ok(!m1.includes("appointments"));
    assert.ok(!m1.includes("invoices"));
    assert.ok(!/DROP TABLE/i.test(m1));
  });

  test("tenant ID helpers validate UUID format and deny cross-tenant mismatches", () => {
    const tenantA = "11111111-1111-4111-8111-111111111101";
    const tenantB = "22222222-2222-4222-8222-222222222202";

    assert.equal(parseTenantId(tenantA), tenantA);
    assert.doesNotThrow(() => assertTenantMatch(tenantA, tenantA));

    assert.throws(() => parseTenantId("invalid-tenant-id"), TenantScopeError);
    assert.throws(() => assertTenantMatch(tenantA, tenantB), TenantScopeError);
  });
});
