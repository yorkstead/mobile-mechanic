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

describe("PR 2a foundation schema and tenant guards", () => {
  test("exports strictly tenants and audit_events tables only", () => {
    const exportedTables = Object.values(schema)
      .filter((value) => isTable(value))
      .map((tbl) => getTableName(tbl))
      .sort();

    assert.deepEqual(exportedTables, ["audit_events", "tenants"]);
    assert.deepEqual([...DEMO_RESET_TABLES].sort(), ["audit_events", "tenants"]);
  });

  test("generated SQL migration creates only foundation tables and omits btree_gist", () => {
    const drizzleDir = path.resolve(process.cwd(), "drizzle");
    const sqlFiles = readdirSync(drizzleDir)
      .filter((name) => name.endsWith(".sql"))
      .sort();
    assert.equal(sqlFiles.length, 1);

    const sqlText = readFileSync(path.join(drizzleDir, sqlFiles[0]), "utf8");
    const createdTables = [...sqlText.matchAll(/CREATE TABLE "([^"]+)"/g)]
      .map((m) => m[1])
      .sort();

    assert.deepEqual(createdTables, ["audit_events", "tenants"]);
    assert.ok(sqlText.includes("tenants_single_default_unique"));
    assert.ok(sqlText.includes("audit_events_tenant_id_tenants_id_fk"));
    assert.ok(!sqlText.includes("btree_gist"));
    assert.ok(!sqlText.includes("appointments"));
    assert.ok(!sqlText.includes("users"));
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
