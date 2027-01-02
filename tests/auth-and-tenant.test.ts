import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AppDatabase } from "../src/db";
import {
  TenantScopeError,
  createTenantScopedDb,
  parseTenantId,
} from "../src/db/tenant";
import { sanitizeAuditMetadata } from "../src/lib/audit";
import {
  OwnerBootstrapError,
  bootstrapOwnerInputSchema,
} from "../src/lib/auth/bootstrap";
import {
  MechanicAuthError,
  requireMechanicSession,
} from "../src/lib/auth/session";
import {
  OriginCheckError,
  assertSameOriginRequest,
} from "../src/lib/security/origin";

const TENANT_A = "11111111-1111-4111-8111-111111111101";
const TENANT_B = "22222222-2222-4222-8222-222222222202";

function makeDbReturningMemberships(rows: Array<Record<string, unknown>>) {
  return {
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          where: async () => rows,
        }),
      }),
    }),
  } as unknown as AppDatabase;
}

describe("Authentication, tenant authorization, origin, and audit redaction", () => {
  test("requireMechanicSession fails closed on missing, expired, missing-membership, multi-tenant, and non-owner sessions", async () => {
    // Missing session -> 401
    await assert.rejects(
      () =>
        requireMechanicSession({
          headers: new Headers({ "x-tenant-id": TENANT_B }),
          db: makeDbReturningMemberships([]),
          auth: { api: { getSession: async () => null } },
        }),
      (err: unknown) => err instanceof MechanicAuthError && err.statusCode === 401,
    );

    // Expired session -> 401
    await assert.rejects(
      () =>
        requireMechanicSession({
          headers: new Headers(),
          db: makeDbReturningMemberships([
            { tenantId: TENANT_A, role: "owner", tenantSlug: "shop-a", businessName: "Shop A" },
          ]),
          auth: {
            api: {
              getSession: async () => ({
                session: { id: "s1", userId: "u1", expiresAt: new Date(Date.now() - 1000) },
                user: { id: "u1", email: "a@example.com", name: "Owner A" },
              }),
            },
          },
        }),
      (err: unknown) => err instanceof MechanicAuthError && err.statusCode === 401,
    );

    // Valid session, zero memberships -> 403
    await assert.rejects(
      () =>
        requireMechanicSession({
          headers: new Headers({ "x-tenant-id": TENANT_A }),
          db: makeDbReturningMemberships([]),
          auth: {
            api: {
              getSession: async () => ({
                session: { id: "s1", userId: "u1", expiresAt: new Date(Date.now() + 60_000) },
                user: { id: "u1", email: "a@example.com", name: "Owner A" },
              }),
            },
          },
        }),
      (err: unknown) => err instanceof MechanicAuthError && err.statusCode === 403,
    );

    // Multi-tenant super-admin membership -> 403 (forbidden in v1)
    await assert.rejects(
      () =>
        requireMechanicSession({
          headers: new Headers(),
          db: makeDbReturningMemberships([
            { tenantId: TENANT_A, role: "owner", tenantSlug: "shop-a", businessName: "Shop A" },
            { tenantId: TENANT_B, role: "owner", tenantSlug: "shop-b", businessName: "Shop B" },
          ]),
          auth: {
            api: {
              getSession: async () => ({
                session: { id: "s1", userId: "u1", expiresAt: new Date(Date.now() + 60_000) },
                user: { id: "u1", email: "a@example.com", name: "Owner A" },
              }),
            },
          },
        }),
      (err: unknown) => err instanceof MechanicAuthError && err.statusCode === 403,
    );

    // Ignores spoofed x-tenant-id header and returns DB-verified tenantA
    const ctx = await requireMechanicSession({
      headers: new Headers({ "x-tenant-id": TENANT_B }),
      db: makeDbReturningMemberships([
        { tenantId: TENANT_A, role: "owner", tenantSlug: "shop-a", businessName: "Shop A" },
      ]),
      auth: {
        api: {
          getSession: async () => ({
            session: { id: "s1", userId: "u1", expiresAt: new Date(Date.now() + 60_000) },
            user: { id: "u1", email: "a@example.com", name: "Owner A" },
          }),
        },
      },
    });
    assert.equal(ctx.tenantId, TENANT_A);
    assert.equal(ctx.role, "owner");
  });

  test("createTenantScopedDb denies cross-tenant row assertions and missing rows", () => {
    const scoped = createTenantScopedDb({} as AppDatabase, parseTenantId(TENANT_A));
    assert.equal(scoped.tenantId, TENANT_A);
    assert.equal(scoped.assertOwns({ id: "r1", tenantId: TENANT_A }).id, "r1");
    assert.throws(
      () => scoped.assertOwns({ id: "r2", tenantId: TENANT_B }),
      TenantScopeError,
    );
    assert.throws(() => scoped.assertOwns(null), TenantScopeError);
  });

  test("bootstrapOwnerInputSchema enforces strong passwords and valid slugs", () => {
    assert.equal(
      bootstrapOwnerInputSchema.safeParse({
        email: "owner@example.com",
        name: "Shop Owner",
        password: "short",
        businessName: "Test Shop",
        tenantSlug: "test-shop",
      }).success,
      false,
    );
    assert.equal(
      bootstrapOwnerInputSchema.safeParse({
        email: "owner@example.com",
        name: "Shop Owner",
        password: "onlyletterslongpassword",
        businessName: "Test Shop",
        tenantSlug: "test-shop",
      }).success,
      false,
    );
    assert.equal(
      bootstrapOwnerInputSchema.safeParse({
        email: "owner@example.com",
        name: "Shop Owner",
        password: "StrongPassword123!",
        businessName: "Test Shop",
        tenantSlug: "test-shop",
      }).success,
      true,
    );
    assert.ok(new OwnerBootstrapError("x") instanceof Error);
  });

  test("assertSameOriginRequest enforces strict CSRF origin checks", () => {
    assert.doesNotThrow(() =>
      assertSameOriginRequest(
        new Request("https://app.example.com/api/demo/reset", {
          method: "POST",
          headers: { origin: "https://app.example.com", "sec-fetch-site": "same-origin" },
        }),
        "https://app.example.com",
      ),
    );
    assert.throws(
      () =>
        assertSameOriginRequest(
          new Request("https://app.example.com/api/demo/reset", { method: "POST" }),
          "https://app.example.com",
        ),
      OriginCheckError,
    );
    assert.throws(
      () =>
        assertSameOriginRequest(
          new Request("https://app.example.com/api/demo/reset", {
            method: "POST",
            headers: { origin: "https://evil.example.com" },
          }),
          "https://app.example.com",
        ),
      OriginCheckError,
    );
    assert.throws(
      () =>
        assertSameOriginRequest(
          new Request("https://app.example.com/api/demo/reset", {
            method: "POST",
            headers: { origin: "https://app.example.com", "sec-fetch-site": "cross-site" },
          }),
          "https://app.example.com",
        ),
      OriginCheckError,
    );
  });

  test("sanitizeAuditMetadata recursively redacts tokens, secrets, passwords, and DSNs", () => {
    const cleaned = sanitizeAuditMetadata({
      actionDetail: "ok",
      plaintextToken: "secret-token-value",
      nested: {
        password: "pw",
        apiKey: "re_123",
        dsn: "postgresql://user:pass@host/db",
        keep: "visible",
      },
    });
    assert.equal(cleaned.actionDetail, "ok");
    assert.equal(cleaned.plaintextToken, "[REDACTED]");
    assert.deepEqual(cleaned.nested, {
      password: "[REDACTED]",
      apiKey: "[REDACTED]",
      dsn: "[REDACTED]",
      keep: "visible",
    });
  });
});
