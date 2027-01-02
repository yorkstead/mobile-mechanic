import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AppDatabase } from "../src/db";
import {
  generateCustomerTokenPlaintext,
  hashCustomerToken,
  issueCustomerAccessToken,
  revokeCustomerAccessToken,
  verifyCustomerAccessToken,
} from "../src/lib/security/customer-tokens";

const TENANT_A = "11111111-1111-4111-8111-111111111101";
const TENANT_B = "22222222-2222-4222-8222-222222222202";
const RESOURCE_1 = "33333333-3333-4333-8333-333333333303";

describe("Customer access tokens (hashed, expiring, revocable, scoped)", () => {
  test("generates high-entropy tokens and stores only 64-char SHA-256 hash with zero plaintext in DB/audit", async () => {
    const tokenPlain = generateCustomerTokenPlaintext();
    const tokenHash = hashCustomerToken(tokenPlain);
    assert.ok(tokenPlain.length >= 43);
    assert.equal(tokenHash.length, 64);
    assert.notEqual(tokenHash, tokenPlain);

    const insertedTokenRows: Array<Record<string, unknown>> = [];
    const insertedAuditRows: Array<Record<string, unknown>> = [];

    const fakeDb = {
      insert: () => ({
        values: (row: Record<string, unknown>) => ({
          returning: async () => {
            if ("tokenHash" in row) {
              const saved: Record<string, unknown> = {
                ...row,
                id: "44444444-4444-4444-8444-444444444404",
                revokedAt: null,
                lastUsedAt: null,
                createdAt: new Date(),
              };
              insertedTokenRows.push(saved);
              return [{ id: saved.id, expiresAt: saved.expiresAt }];
            }
            insertedAuditRows.push(row);
            return [{ id: "audit-tok-1" }];
          },
        }),
      }),
    } as unknown as AppDatabase;

    const issued = await issueCustomerAccessToken(fakeDb, {
      tenantId: TENANT_A,
      purpose: "estimate_approval",
      resourceType: "estimate",
      resourceId: RESOURCE_1,
      actorUserId: "owner-1",
    });

    assert.equal(insertedTokenRows.length, 1);
    assert.equal(insertedTokenRows[0].tokenHash, hashCustomerToken(issued.plaintextToken));
    assert.ok(!JSON.stringify(insertedTokenRows).includes(issued.plaintextToken));
    assert.ok(!JSON.stringify(insertedAuditRows).includes(issued.plaintextToken));
    assert.ok(
      !JSON.stringify(insertedAuditRows).includes(String(insertedTokenRows[0].tokenHash)),
    );
  });

  test("rejects forged, expired, revoked, wrong-purpose, wrong-resource, and wrong-tenant tokens", async () => {
    const now = new Date("2027-01-01T12:00:00Z");
    const validPlain = generateCustomerTokenPlaintext();
    const validRow = {
      id: "44444444-4444-4444-8444-444444444404",
      tenantId: TENANT_A,
      tokenHash: hashCustomerToken(validPlain),
      purpose: "estimate_approval" as const,
      resourceType: "estimate" as const,
      resourceId: RESOURCE_1,
      expiresAt: new Date("2027-01-10T12:00:00Z"),
      revokedAt: null as Date | null,
      revokedReason: null as string | null,
      lastUsedAt: null as Date | null,
      useCount: 0,
      createdAt: now,
    };

    const makeDb = (row: typeof validRow | null) =>
      ({
        select: () => ({
          from: () => ({
            where: () => ({
              limit: async () => (row ? [row] : []),
            }),
          }),
        }),
        update: () => ({
          set: (patch: Record<string, unknown>) => ({
            where: () => ({
              returning: async () => {
                if (!row || row.revokedAt !== null) return [];
                const next = {
                  ...row,
                  lastUsedAt: (patch.lastUsedAt as Date) ?? row.lastUsedAt,
                  useCount: row.useCount + 1,
                  revokedAt: (patch.revokedAt as Date) ?? row.revokedAt,
                };
                return [next];
              },
            }),
          }),
        }),
        insert: () => ({
          values: () => ({
            returning: async () => [{ id: "audit-1" }],
          }),
        }),
      }) as unknown as AppDatabase;

    // Valid token succeeds and omits tokenHash from returned DTO
    const ok = await verifyCustomerAccessToken(makeDb(validRow), {
      plaintextToken: validPlain,
      expectedPurpose: "estimate_approval",
      expectedResourceType: "estimate",
      expectedResourceId: RESOURCE_1,
      expectedTenantId: TENANT_A,
      now,
    });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal("tokenHash" in ok.token, false);
      assert.equal(ok.token.useCount, 1);
    }

    // Forged / malformed
    const forged = await verifyCustomerAccessToken(makeDb(null), {
      plaintextToken: generateCustomerTokenPlaintext(),
      expectedPurpose: "estimate_approval",
      now,
    });
    assert.deepEqual(forged, { ok: false, reason: "invalid" });

    // Expired
    const expired = await verifyCustomerAccessToken(
      makeDb({ ...validRow, expiresAt: new Date("2026-12-31T00:00:00Z") }),
      { plaintextToken: validPlain, expectedPurpose: "estimate_approval", now },
    );
    assert.deepEqual(expired, { ok: false, reason: "expired" });

    // Revoked
    const revoked = await verifyCustomerAccessToken(
      makeDb({ ...validRow, revokedAt: new Date("2027-01-01T11:00:00Z") }),
      { plaintextToken: validPlain, expectedPurpose: "estimate_approval", now },
    );
    assert.deepEqual(revoked, { ok: false, reason: "revoked" });

    // Wrong purpose, resource, tenant
    assert.deepEqual(
      await verifyCustomerAccessToken(makeDb(validRow), {
        plaintextToken: validPlain,
        expectedPurpose: "invoice_payment",
        now,
      }),
      { ok: false, reason: "scope_mismatch" },
    );
    assert.deepEqual(
      await verifyCustomerAccessToken(makeDb(validRow), {
        plaintextToken: validPlain,
        expectedPurpose: "estimate_approval",
        expectedTenantId: TENANT_B,
        now,
      }),
      { ok: false, reason: "scope_mismatch" },
    );

    // Revoke returns true when matching tenant exists
    const revRes = await revokeCustomerAccessToken(makeDb(validRow), {
      tenantId: TENANT_A,
      tokenId: validRow.id,
      reason: "superseded",
      actorUserId: "owner-1",
      now,
    });
    assert.deepEqual(revRes, { revoked: true });

    // Malformed UUID scopes fail closed without hitting DB
    assert.deepEqual(
      await verifyCustomerAccessToken(makeDb(validRow), {
        plaintextToken: validPlain,
        expectedPurpose: "estimate_approval",
        expectedTenantId: "not-a-uuid",
        now,
      }),
      { ok: false, reason: "scope_mismatch" },
    );
    assert.deepEqual(
      await verifyCustomerAccessToken(makeDb(validRow), {
        plaintextToken: validPlain,
        expectedPurpose: "estimate_approval",
        expectedResourceId: "not-a-uuid",
        now,
      }),
      { ok: false, reason: "scope_mismatch" },
    );
  });

  test("rechecks all predicates in atomic UPDATE WHERE and fails closed on read-to-update races", async () => {
    const { PgDialect } = await import("drizzle-orm/pg-core");
    const dialect = new PgDialect();
    const tokenPlain = generateCustomerTokenPlaintext();
    const baseNow = new Date("2027-01-01T12:00:00Z");

    type TokenRow = {
      id: string;
      tenantId: string;
      tokenHash: string;
      purpose: "estimate_approval" | "invoice_payment" | "booking_status" | "receipt";
      resourceType: "service_request" | "estimate" | "invoice";
      resourceId: string;
      expiresAt: Date;
      revokedAt: Date | null;
      revokedReason: string | null;
      lastUsedAt: Date | null;
      useCount: number;
      createdAt: Date;
    };

    const makeBaseRow = (expiresAt: Date): TokenRow => ({
      id: "44444444-4444-4444-8444-444444444404",
      tenantId: TENANT_A,
      tokenHash: hashCustomerToken(tokenPlain),
      purpose: "estimate_approval",
      resourceType: "estimate",
      resourceId: RESOURCE_1,
      expiresAt,
      revokedAt: null,
      revokedReason: null,
      lastUsedAt: null,
      useCount: 0,
      createdAt: baseNow,
    });

    const createRacingDb = (
      row: TokenRow,
      onBeforeUpdate: (current: TokenRow) => Promise<void> | void,
    ) => {
      let selectCalls = 0;
      let capturedSql = "";
      let capturedParams: unknown[] = [];

      const db = {
        select: () => ({
          from: () => ({
            where: () => ({
              limit: async () => {
                selectCalls += 1;
                return [{ ...row }];
              },
            }),
          }),
        }),
        update: () => ({
          set: (patch: Record<string, unknown>) => ({
            where: (clause: Parameters<typeof dialect.sqlToQuery>[0]) => ({
              returning: async () => {
                await onBeforeUpdate(row);
                const compiled = dialect.sqlToQuery(clause);
                capturedSql = compiled.sql;
                capturedParams = compiled.params;

                const checkNow =
                  patch.lastUsedAt instanceof Date ? patch.lastUsedAt : new Date();
                const checksClockTimestamp =
                  compiled.sql.includes("clock_timestamp()");
                const matches =
                  row.revokedAt === null &&
                  row.expiresAt.getTime() > checkNow.getTime() &&
                  (!checksClockTimestamp || row.expiresAt.getTime() > Date.now()) &&
                  row.tenantId === TENANT_A &&
                  row.purpose === "estimate_approval" &&
                  row.resourceType === "estimate" &&
                  row.resourceId === RESOURCE_1;

                if (!matches) {
                  return [];
                }
                row.lastUsedAt = checkNow;
                row.useCount += 1;
                return [{ ...row }];
              },
            }),
          }),
        }),
      } as unknown as AppDatabase;

      return {
        db,
        getSelectCalls: () => selectCalls,
        getUpdateQuery: () => ({ sql: capturedSql, params: capturedParams }),
      };
    };

    // 1. Revocation race between SELECT and UPDATE
    const revokedRow = makeBaseRow(new Date("2027-01-10T12:00:00Z"));
    const revokedHarness = createRacingDb(revokedRow, (current) => {
      current.revokedAt = new Date("2027-01-01T12:00:01Z");
    });
    const revResult = await verifyCustomerAccessToken(revokedHarness.db, {
      plaintextToken: tokenPlain,
      expectedPurpose: "estimate_approval",
      expectedResourceType: "estimate",
      expectedResourceId: RESOURCE_1,
      expectedTenantId: TENANT_A,
      now: baseNow,
    });
    assert.deepEqual(revResult, { ok: false, reason: "revoked" });
    assert.equal(revokedRow.useCount, 0);
    assert.equal(revokedHarness.getSelectCalls(), 2);

    const updateQuery = revokedHarness.getUpdateQuery();
    for (const column of [
      '"customer_access_tokens"."id"',
      '"customer_access_tokens"."token_hash"',
      '"customer_access_tokens"."tenant_id"',
      '"customer_access_tokens"."purpose"',
      '"customer_access_tokens"."resource_type"',
      '"customer_access_tokens"."resource_id"',
      '"customer_access_tokens"."revoked_at" is null',
      '"customer_access_tokens"."expires_at" >',
    ]) {
      assert.ok(
        updateQuery.sql.includes(column),
        `Expected UPDATE WHERE to include ${column}; got: ${updateQuery.sql}`,
      );
    }

    // 2. Expiry race via concurrent DB mutation
    const expiredRow = makeBaseRow(new Date("2027-01-10T12:00:00Z"));
    const expiredHarness = createRacingDb(expiredRow, (current) => {
      current.expiresAt = new Date("2027-01-01T11:59:59Z");
    });
    const expResult = await verifyCustomerAccessToken(expiredHarness.db, {
      plaintextToken: tokenPlain,
      expectedPurpose: "estimate_approval",
      expectedResourceType: "estimate",
      expectedResourceId: RESOURCE_1,
      expectedTenantId: TENANT_A,
      now: baseNow,
    });
    assert.deepEqual(expResult, { ok: false, reason: "expired" });
    assert.equal(expiredRow.useCount, 0);

    // 3. Wall-clock expiry race when `now` is omitted (also confirms clock_timestamp() SQL predicate)
    const wallRow = makeBaseRow(new Date(Date.now() + 25));
    const wallHarness = createRacingDb(wallRow, async () => {
      await new Promise((resolve) => setTimeout(resolve, 45));
    });
    const wallResult = await verifyCustomerAccessToken(wallHarness.db, {
      plaintextToken: tokenPlain,
      expectedPurpose: "estimate_approval",
      expectedResourceType: "estimate",
      expectedResourceId: RESOURCE_1,
      expectedTenantId: TENANT_A,
    });
    assert.deepEqual(wallResult, { ok: false, reason: "expired" });
    assert.equal(wallRow.useCount, 0);
    assert.ok(
      wallHarness.getUpdateQuery().sql.includes("clock_timestamp()"),
      "Expected clock_timestamp() check when input.now is omitted",
    );

    // 4. Scope/tenant mutation race between SELECT and UPDATE
    const scopeRow = makeBaseRow(new Date("2027-01-10T12:00:00Z"));
    const scopeHarness = createRacingDb(scopeRow, (current) => {
      current.purpose = "receipt";
    });
    const scopeResult = await verifyCustomerAccessToken(scopeHarness.db, {
      plaintextToken: tokenPlain,
      expectedPurpose: "estimate_approval",
      expectedResourceType: "estimate",
      expectedResourceId: RESOURCE_1,
      expectedTenantId: TENANT_A,
      now: baseNow,
    });
    assert.deepEqual(scopeResult, { ok: false, reason: "scope_mismatch" });
    assert.equal(scopeRow.useCount, 0);
  });
});
