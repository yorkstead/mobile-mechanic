import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AppDatabase } from "../src/db";
import {
  UNTRUSTED_CLIENT_IDENTITY,
  consumeRateLimit,
  extractClientIp,
  hashRateLimitKey,
  pruneExpiredRateLimitBuckets,
  resolveRateLimitClientIdentity,
} from "../src/lib/security/rate-limit";

describe("Bounded PostgreSQL-backed rate limiting", () => {
  test("hashes identifiers with SHA-256 so raw IPs/emails are never stored", () => {
    const keyA = hashRateLimitKey("auth_login", "192.0.2.10");
    const keyB = hashRateLimitKey("auth_login", "192.0.2.10");
    const keyC = hashRateLimitKey("demo_reset", "192.0.2.10");
    assert.equal(keyA.length, 64);
    assert.equal(keyA, keyB);
    assert.notEqual(keyA, keyC);
    assert.ok(!keyA.includes("192.0.2.10"));
  });

  test("enforces limit, triggers bounded expiry cleanup, and fails closed on DB errors", async () => {
    let count = 0;
    let pruneCalls = 0;

    const fakeDb = {
      execute: async (query: { queryChunks?: unknown[] }) => {
        const text = JSON.stringify(query);
        if (text.includes("DELETE FROM")) {
          pruneCalls += 1;
          return { rows: [{ bucket_key: "expired-1" }] };
        }
        count += 1;
        return {
          rows: [
            {
              count,
              expires_at: new Date("2027-01-01T12:15:00Z").toISOString(),
            },
          ],
        };
      },
    } as unknown as AppDatabase;

    const now = new Date("2027-01-01T12:00:00Z");
    const r1 = await consumeRateLimit(fakeDb, {
      scope: "auth_login",
      identifier: "203.0.113.5",
      limit: 2,
      windowSeconds: 900,
      now,
    });
    assert.equal(r1.allowed, true);
    assert.equal(r1.remaining, 1);

    const r2 = await consumeRateLimit(fakeDb, {
      scope: "auth_login",
      identifier: "203.0.113.5",
      limit: 2,
      windowSeconds: 900,
      now,
    });
    assert.equal(r2.allowed, true);
    assert.equal(r2.remaining, 0);

    const r3 = await consumeRateLimit(fakeDb, {
      scope: "auth_login",
      identifier: "203.0.113.5",
      limit: 2,
      windowSeconds: 900,
      now,
    });
    assert.equal(r3.allowed, false);
    assert.ok(r3.retryAfterSeconds > 0);
    assert.equal(pruneCalls, 3);

    const pruned = await pruneExpiredRateLimitBuckets(fakeDb, { now, maxRows: 50 });
    assert.equal(pruned, 1);

    // Fail closed when DB throws
    const brokenDb = {
      execute: async () => {
        throw new Error("db down");
      },
    } as unknown as AppDatabase;

    const closed = await consumeRateLimit(brokenDb, {
      scope: "demo_reset",
      identifier: "203.0.113.5",
      limit: 5,
      windowSeconds: 900,
      now,
    });
    assert.equal(closed.allowed, false);
    assert.equal(closed.degraded, true);
    assert.equal(closed.retryAfterSeconds, 900);
  });

  test("enforces trusted-proxy policy and defeats spoofed X-Forwarded-For / X-Real-IP headers", () => {
    const spoofedHeaders = new Headers({
      "x-forwarded-for": "192.0.2.99, 198.51.100.1",
      "x-real-ip": "192.0.2.88",
      "x-vercel-forwarded-for": "192.0.2.77",
    });

    // Mode "none" (default): ignores all forwarding headers
    assert.equal(extractClientIp(spoofedHeaders), null);
    assert.deepEqual(resolveRateLimitClientIdentity(spoofedHeaders), {
      ip: null,
      key: UNTRUSTED_CLIENT_IDENTITY,
      trusted: false,
    });
    assert.equal(
      extractClientIp(spoofedHeaders, { mode: "none", hops: 0 }, { remoteAddress: "203.0.113.10" }),
      "203.0.113.10",
    );

    // Mode "vercel": trusts x-vercel-forwarded-for, defeats prepended spoofing, fails closed on malformed value
    assert.equal(
      extractClientIp(
        new Headers({
          "x-vercel-forwarded-for": "192.0.2.1, 203.0.113.42",
          "x-real-ip": "192.0.2.50",
          "x-forwarded-for": "192.0.2.60",
        }),
        { mode: "vercel", hops: 1 },
      ),
      "203.0.113.42",
    );
    assert.equal(
      extractClientIp(
        new Headers({
          "x-vercel-forwarded-for": "not-an-ip",
          "x-real-ip": "203.0.113.42",
          "x-forwarded-for": "203.0.113.43",
        }),
        { mode: "vercel", hops: 1 },
      ),
      null,
    );
    assert.equal(
      extractClientIp(
        new Headers({ "x-real-ip": "198.51.100.7" }),
        { mode: "vercel", hops: 1 },
      ),
      "198.51.100.7",
    );
    assert.equal(
      extractClientIp(
        new Headers({ "x-forwarded-for": "192.0.2.5, 198.51.100.8" }),
        { mode: "vercel", hops: 1 },
      ),
      "198.51.100.8",
    );

    // Mode "reverse-proxy": ignores x-vercel-forwarded-for, counts right-to-left hops
    assert.equal(
      extractClientIp(
        new Headers({
          "x-vercel-forwarded-for": "192.0.2.250",
          "x-forwarded-for": "192.0.2.99, 198.51.100.12",
          "x-real-ip": "192.0.2.240",
        }),
        { mode: "reverse-proxy", hops: 1 },
      ),
      "198.51.100.12",
    );
    assert.equal(
      extractClientIp(
        new Headers({
          "x-forwarded-for": "192.0.2.1, 198.51.100.20, 10.0.0.5",
        }),
        { mode: "reverse-proxy", hops: 2 },
      ),
      "198.51.100.20",
    );
    // Insufficient hops or malformed hop inside trusted boundary fails closed (no x-real-ip fallback)
    assert.equal(
      extractClientIp(
        new Headers({
          "x-forwarded-for": "198.51.100.20",
          "x-real-ip": "198.51.100.21",
        }),
        { mode: "reverse-proxy", hops: 2 },
      ),
      null,
    );
    assert.equal(
      extractClientIp(
        new Headers({
          "x-forwarded-for": "198.51.100.20, garbage",
          "x-real-ip": "198.51.100.21",
        }),
        { mode: "reverse-proxy", hops: 1 },
      ),
      null,
    );
    // x-real-ip fallback allowed only when x-forwarded-for absent and hops === 1
    assert.equal(
      extractClientIp(
        new Headers({ "x-real-ip": "198.51.100.30" }),
        { mode: "reverse-proxy", hops: 1 },
      ),
      "198.51.100.30",
    );
    assert.equal(
      extractClientIp(
        new Headers({ "x-real-ip": "198.51.100.30" }),
        { mode: "reverse-proxy", hops: 2 },
      ),
      null,
    );

    // Canonical normalization and injection rejection
    assert.equal(
      extractClientIp(
        new Headers({ "x-forwarded-for": "::ffff:198.51.100.1" }),
        { mode: "reverse-proxy", hops: 1 },
      ),
      "198.51.100.1",
    );
    assert.equal(
      extractClientIp(
        new Headers({ "x-forwarded-for": "[2001:DB8::1]:443" }),
        { mode: "reverse-proxy", hops: 1 },
      ),
      "2001:db8::1",
    );
    assert.equal(
      extractClientIp(
        new Headers({ "x-forwarded-for": "198.51.100.1:8080" }),
        { mode: "reverse-proxy", hops: 1 },
      ),
      "198.51.100.1",
    );
    assert.equal(
      extractClientIp(
        new Headers({ "x-forwarded-for": "198.51.100.1; DROP TABLE users" }),
        { mode: "reverse-proxy", hops: 1 },
      ),
      null,
    );
  });
});
