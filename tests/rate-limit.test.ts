import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AppDatabase } from "../src/db";
import {
  consumeRateLimit,
  extractClientIp,
  hashRateLimitKey,
  pruneExpiredRateLimitBuckets,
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

    assert.equal(
      extractClientIp(new Headers({ "x-forwarded-for": "198.51.100.1, 10.0.0.1" })),
      "198.51.100.1",
    );
  });
});
