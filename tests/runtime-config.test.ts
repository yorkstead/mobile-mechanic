import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  RuntimeConfigError,
  getSafeRuntimeSummary,
  parseRuntimeConfig,
  requireAuthSecret,
} from "../src/config/runtime";

describe("Runtime configuration (four-mode isolation)", () => {
  test("requires explicit valid APP_MODE and rejects missing or invalid values", () => {
    for (const missingEnv of [
      {},
      { APP_MODE: "" },
      { APP_MODE: "   " },
      { NODE_ENV: "production" },
      { VERCEL: "1", DATABASE_URL: "postgresql://user:pass@host.example/db" },
    ]) {
      assert.throws(
        () => parseRuntimeConfig(missingEnv),
        (err: unknown) => {
          assert.ok(err instanceof RuntimeConfigError);
          assert.ok(err.message.includes("APP_MODE is required"));
          assert.ok(err.message.includes("public-demo"));
          assert.ok(!err.message.includes("when APP_MODE is"));
          return true;
        },
      );
    }

    for (const badMode of ["staging", "development", "demo", "PRODUCTION"]) {
      assert.throws(
        () =>
          parseRuntimeConfig({
            APP_MODE: badMode,
            DATABASE_URL: "postgresql://user:pass@localhost:5432/app",
          }),
        (err: unknown) => {
          assert.ok(err instanceof RuntimeConfigError);
          assert.ok(err.message.includes("APP_MODE is invalid"));
          assert.ok(!err.message.includes('when APP_MODE is "public-demo"'));
          return true;
        },
      );
    }
  });

  test("configures explicit public-demo with safe isolated providers", () => {
    const config = parseRuntimeConfig({ APP_MODE: "public-demo" });
    assert.equal(config.appMode, "public-demo");
    assert.equal(config.isDemoMode, true);
    assert.equal(config.isProductionMode, false);
    assert.equal(config.isSelfHostedMode, false);
    assert.equal(config.paymentProvider, "demo");
    assert.equal(config.emailProvider, "demo_outbox");
    assert.equal(config.storageProvider, "local");
    assert.equal(config.defaultTenantSlug, "ridgeline-mobile-auto");
    assert.equal(config.branding.businessName, "Ridgeline Mobile Auto");
    assert.equal(config.terminology.job, "Job");
  });

  test("supports client-demo with custom branding and terminology JSON", () => {
    const config = parseRuntimeConfig({
      APP_MODE: "client-demo",
      NEXT_PUBLIC_CLIENT_NAME: "Apex Mobile Wrench",
      NEXT_PUBLIC_DEFAULT_TENANT_SLUG: "apex-mobile-wrench",
      NEXT_PUBLIC_BRAND_PRIMARY: "#0D7389",
      NEXT_PUBLIC_TERMS: JSON.stringify({ job: "Work Order", vehicle: "Unit" }),
      DATABASE_URL: "postgresql://user:pass@localhost:5432/demo",
    });

    assert.equal(config.appMode, "client-demo");
    assert.equal(config.isDemoMode, true);
    assert.equal(config.dbDriver, "postgres");
    assert.equal(config.paymentProvider, "demo");
    assert.equal(config.emailProvider, "demo_outbox");
    assert.equal(config.branding.businessName, "Apex Mobile Wrench");
    assert.equal(config.branding.light.primary, "#0D7389");
    assert.equal(config.terminology.job, "Work Order");
    assert.equal(config.terminology.vehicle, "Unit");
    assert.equal(config.terminology.estimate, "Estimate");
  });

  test("configures production mode defaults and forbids demo providers", () => {
    const prod = parseRuntimeConfig({
      APP_MODE: "production",
      DATABASE_URL: "postgresql://app:pass@ep-example.us-east-1.aws.neon.tech/neondb",
    });
    assert.equal(prod.isProductionMode, true);
    assert.equal(prod.isDemoMode, false);
    assert.equal(prod.dbDriver, "neon");
    assert.equal(prod.paymentProvider, "stripe");
    assert.equal(prod.emailProvider, "resend");
    assert.equal(prod.storageProvider, "vercel_blob");

    assert.throws(
      () =>
        parseRuntimeConfig({
          APP_MODE: "production",
          PAYMENT_PROVIDER: "demo",
          EMAIL_PROVIDER: "demo_outbox",
          PHOTO_STORAGE_PROVIDER: "local",
        }),
      (err: unknown) => {
        assert.ok(err instanceof RuntimeConfigError);
        assert.equal(err.issues.length, 3);
        return true;
      },
    );
  });

  test("configures self-hosted mode defaults and forbids demo providers", () => {
    const selfHosted = parseRuntimeConfig({
      APP_MODE: "self-hosted",
      DATABASE_URL: "postgresql://yorkstead:local@db:5432/yorkstead_app",
    });
    assert.equal(selfHosted.isSelfHostedMode, true);
    assert.equal(selfHosted.isDemoMode, false);
    assert.equal(selfHosted.dbDriver, "postgres");
    assert.equal(selfHosted.paymentProvider, "stripe");
    assert.equal(selfHosted.emailProvider, "smtp");
    assert.equal(selfHosted.storageProvider, "local");
    assert.equal(selfHosted.photoStorageDir, "/data/photos");

    assert.throws(
      () =>
        parseRuntimeConfig({
          APP_MODE: "self-hosted",
          PAYMENT_PROVIDER: "demo",
        }),
      RuntimeConfigError,
    );
  });

  test("rejects live Stripe credentials in demo modes without echoing secret values", () => {
    const fakeSecret = "sk_live_SUPER_SECRET_NEVER_PRINT_123";
    const fakeRestricted = "rk_live_RESTRICTED_NEVER_PRINT_456";
    const fakePublishable = "pk_live_PUBLISHABLE_NEVER_PRINT_789";

    for (const mode of ["public-demo", "client-demo"] as const) {
      assert.throws(
        () =>
          parseRuntimeConfig({
            APP_MODE: mode,
            STRIPE_SECRET_KEY: fakeSecret,
            STRIPE_RESTRICTED_KEY: fakeRestricted,
            NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: fakePublishable,
            PAYMENT_PROVIDER: "stripe",
            EMAIL_PROVIDER: "resend",
          }),
        (err: unknown) => {
          assert.ok(err instanceof RuntimeConfigError);
          assert.ok(!err.message.includes(fakeSecret));
          assert.ok(!err.message.includes(fakeRestricted));
          assert.ok(!err.message.includes(fakePublishable));
          assert.ok(err.message.includes("STRIPE_SECRET_KEY"));
          assert.ok(err.message.includes("STRIPE_RESTRICTED_KEY"));
          assert.ok(err.message.includes("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY"));
          return true;
        },
      );
    }
  });

  test("requires DATABASE_URL when requested and rejects invalid URLs without leaking secrets", () => {
    assert.throws(
      () => parseRuntimeConfig({ APP_MODE: "public-demo" }, { requireDatabaseUrl: true }),
      RuntimeConfigError,
    );

    const leakedToken = "super_secret_pw_xyz";
    assert.throws(
      () =>
        parseRuntimeConfig({
          APP_MODE: "public-demo",
          DATABASE_URL: `http://user:${leakedToken}@example.com/db`,
        }),
      (err: unknown) => {
        assert.ok(err instanceof RuntimeConfigError);
        assert.ok(!err.message.includes(leakedToken));
        return true;
      },
    );
  });

  test("getSafeRuntimeSummary omits DATABASE_URL and sensitive fields", () => {
    const config = parseRuntimeConfig({
      APP_MODE: "production",
      DATABASE_URL: "postgresql://secret:pw@ep-test.neon.tech/app",
    });
    const summary = getSafeRuntimeSummary(config);
    assert.deepEqual(Object.keys(summary).sort(), [
      "appMode",
      "dbDriver",
      "defaultTenantSlug",
      "emailProvider",
      "isDemoMode",
      "paymentProvider",
      "storageProvider",
    ]);
    assert.ok(!JSON.stringify(summary).includes("secret"));
    assert.ok(!JSON.stringify(summary).includes("pw"));
  });

  test("requireAuthSecret fails closed when missing or short and demo modes reject live Resend keys", () => {
    const noSecret = parseRuntimeConfig({ APP_MODE: "production" });
    assert.throws(() => requireAuthSecret(noSecret), RuntimeConfigError);

    assert.throws(
      () =>
        parseRuntimeConfig({
          APP_MODE: "production",
          BETTER_AUTH_SECRET: "too-short",
        }),
      RuntimeConfigError,
    );

    const strongSecret = "a".repeat(32);
    const valid = parseRuntimeConfig({
      APP_MODE: "production",
      BETTER_AUTH_SECRET: strongSecret,
      RESEND_API_KEY: "re_prod_secret_key_never_emit",
      BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_secret",
    });
    assert.equal(requireAuthSecret(valid), strongSecret);
    const summary = JSON.stringify(getSafeRuntimeSummary(valid));
    assert.ok(!summary.includes(strongSecret));
    assert.ok(!summary.includes("re_prod_secret_key_never_emit"));
    assert.ok(!summary.includes("vercel_blob_rw_secret"));

    const liveResend = "re_LIVE_DEMO_FORBIDDEN_999";
    assert.throws(
      () =>
        parseRuntimeConfig({
          APP_MODE: "public-demo",
          RESEND_API_KEY: liveResend,
        }),
      (err: unknown) => {
        assert.ok(err instanceof RuntimeConfigError);
        assert.ok(err.message.includes("RESEND_API_KEY"));
        assert.ok(!err.message.includes(liveResend));
        return true;
      },
    );
  });

  test("validates trustedProxy defaults and rejects invalid TRUSTED_PROXY_MODE or TRUSTED_PROXY_HOPS", () => {
    const localDefault = parseRuntimeConfig({ APP_MODE: "self-hosted" });
    assert.deepEqual(localDefault.trustedProxy, { mode: "none", hops: 0 });

    const vercelDefault = parseRuntimeConfig({
      APP_MODE: "public-demo",
      VERCEL: "1",
    });
    assert.deepEqual(vercelDefault.trustedProxy, { mode: "vercel", hops: 1 });

    const reverseProxy = parseRuntimeConfig({
      APP_MODE: "self-hosted",
      TRUSTED_PROXY_MODE: "reverse-proxy",
      TRUSTED_PROXY_HOPS: "2",
    });
    assert.deepEqual(reverseProxy.trustedProxy, {
      mode: "reverse-proxy",
      hops: 2,
    });

    const explicitNoneOverVercel = parseRuntimeConfig({
      APP_MODE: "production",
      VERCEL: "1",
      TRUSTED_PROXY_MODE: "none",
    });
    assert.deepEqual(explicitNoneOverVercel.trustedProxy, {
      mode: "none",
      hops: 0,
    });

    for (const badEnv of [
      { APP_MODE: "self-hosted", TRUSTED_PROXY_MODE: "cloudflare" },
      { APP_MODE: "self-hosted", TRUSTED_PROXY_MODE: "none", TRUSTED_PROXY_HOPS: "1" },
      { APP_MODE: "self-hosted", TRUSTED_PROXY_MODE: "reverse-proxy", TRUSTED_PROXY_HOPS: "0" },
      { APP_MODE: "self-hosted", TRUSTED_PROXY_MODE: "reverse-proxy", TRUSTED_PROXY_HOPS: "11" },
      { APP_MODE: "self-hosted", TRUSTED_PROXY_MODE: "reverse-proxy", TRUSTED_PROXY_HOPS: "abc" },
    ]) {
      assert.throws(() => parseRuntimeConfig(badEnv), RuntimeConfigError);
    }
  });
});
