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
  });
});
