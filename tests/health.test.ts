import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createHealthResponse } from "../src/lib/health";

describe("/api/health handler", () => {
  test("returns 200 ok with no-store header when DB ping succeeds", async () => {
    const res = await createHealthResponse({
      env: {
        APP_MODE: "public-demo",
        DATABASE_URL: "postgresql://user:pass@localhost:5432/app",
      },
      checkDb: async () => ({ ok: true }),
    });

    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const json = (await res.json()) as Record<string, unknown>;
    assert.equal(json.status, "ok");
    assert.equal(json.db, "ok");
    assert.equal(json.mode, "public-demo");
    assert.equal(typeof json.timestamp, "string");
    assert.deepEqual(Object.keys(json).sort(), [
      "db",
      "mode",
      "status",
      "timestamp",
    ]);
  });

  test("returns 503 degraded without leaking DSN, credentials, or error messages when DB fails", async () => {
    const sensitiveDsn = "postgresql://secretuser:supersecret@db.internal:5432/prod";
    const res = await createHealthResponse({
      env: {
        APP_MODE: "production",
        DATABASE_URL: sensitiveDsn,
      },
      checkDb: async () => {
        throw new Error(`connect failed for ${sensitiveDsn}`);
      },
    });

    assert.equal(res.status, 503);
    const text = await res.text();
    assert.ok(!text.includes("secretuser"));
    assert.ok(!text.includes("supersecret"));
    assert.ok(!text.includes("db.internal"));
    assert.ok(!text.includes("connect failed"));
    const json = JSON.parse(text) as Record<string, unknown>;
    assert.equal(json.status, "degraded");
    assert.equal(json.db, "error");
    assert.equal(json.mode, "production");
  });

  test("returns 503 degraded when DATABASE_URL is missing or config is invalid", async () => {
    const missingDb = await createHealthResponse({
      env: { APP_MODE: "public-demo" },
      checkDb: async () => ({ ok: true }),
    });
    assert.equal(missingDb.status, 503);
    const missingJson = (await missingDb.json()) as Record<string, unknown>;
    assert.equal(missingJson.status, "degraded");
    assert.equal(missingJson.db, "error");

    const badConfig = await createHealthResponse({
      env: {
        APP_MODE: "public-demo",
        STRIPE_SECRET_KEY: "sk_live_MUST_NOT_LEAK",
        DATABASE_URL: "postgresql://u:p@localhost:5432/app",
      },
      checkDb: async () => ({ ok: true }),
    });
    assert.equal(badConfig.status, 503);
    const badText = await badConfig.text();
    assert.ok(!badText.includes("sk_live_MUST_NOT_LEAK"));
  });

  test("returns 503 degraded without mode when APP_MODE is missing or invalid", async () => {
    for (const env of [
      { DATABASE_URL: "postgresql://u:p@localhost:5432/app" },
      {
        APP_MODE: "staging",
        DATABASE_URL: "postgresql://u:p@localhost:5432/app",
      },
    ]) {
      const res = await createHealthResponse({
        env,
        checkDb: async () => ({ ok: true }),
      });
      assert.equal(res.status, 503);
      assert.equal(res.headers.get("Cache-Control"), "no-store");
      const json = (await res.json()) as Record<string, unknown>;
      assert.equal(json.status, "degraded");
      assert.equal(json.db, "error");
      assert.equal("mode" in json, false);
    }
  });
});
