import { z } from "zod";
import {
  loadCustomerThemeFromEnv,
  type ResolvedCustomerTheme,
} from "@/theme/customer-theme";

export const APP_MODES = [
  "public-demo",
  "client-demo",
  "production",
  "self-hosted",
] as const;
export type AppMode = (typeof APP_MODES)[number];

export const DB_DRIVERS = ["neon", "postgres"] as const;
export type DbDriver = (typeof DB_DRIVERS)[number];

export const STORAGE_PROVIDERS = ["vercel_blob", "local"] as const;
export type StorageProvider = (typeof STORAGE_PROVIDERS)[number];

export const EMAIL_PROVIDERS = ["demo_outbox", "resend", "smtp"] as const;
export type EmailProvider = (typeof EMAIL_PROVIDERS)[number];

export const PAYMENT_PROVIDERS = ["demo", "stripe"] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

export const TRUSTED_PROXY_MODES = [
  "none",
  "vercel",
  "reverse-proxy",
] as const;
export type TrustedProxyMode = (typeof TRUSTED_PROXY_MODES)[number];

export interface TrustedProxyConfig {
  mode: TrustedProxyMode;
  hops: number;
}

export interface TerminologyConfig {
  job: string;
  vehicle: string;
  customer: string;
  estimate: string;
  invoice: string;
}

export interface RuntimeConfig {
  appMode: AppMode;
  isDemoMode: boolean;
  isProductionMode: boolean;
  isSelfHostedMode: boolean;
  dbDriver: DbDriver;
  databaseUrl?: string;
  appUrl?: string;
  defaultTenantSlug: string;
  storageProvider: StorageProvider;
  photoStorageDir: string;
  emailProvider: EmailProvider;
  paymentProvider: PaymentProvider;
  trustedProxy: TrustedProxyConfig;
  branding: ResolvedCustomerTheme;
  terminology: TerminologyConfig;
  betterAuthSecret?: string;
  betterAuthUrl?: string;
  emailFrom?: string;
  resendApiKey?: string;
  smtpUrl?: string;
  blobReadWriteToken?: string;
}

export interface SafeRuntimeSummary {
  appMode: AppMode;
  isDemoMode: boolean;
  dbDriver: DbDriver;
  storageProvider: StorageProvider;
  emailProvider: EmailProvider;
  paymentProvider: PaymentProvider;
  defaultTenantSlug: string;
}

export class RuntimeConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid runtime configuration:\n- ${issues.join("\n- ")}`);
    this.name = "RuntimeConfigError";
  }
}

const DEFAULT_TERMINOLOGY: TerminologyConfig = {
  job: "Job",
  vehicle: "Vehicle",
  customer: "Customer",
  estimate: "Estimate",
  invoice: "Invoice",
};

const SLUG_PATTERN = /^[a-z0-9-]{2,64}$/;
const LIVE_STRIPE_KEY_PREFIXES = ["sk_live_", "rk_live_", "pk_live_"] as const;
const STRIPE_KEY_ENV_NAMES = [
  "STRIPE_SECRET_KEY",
  "STRIPE_RESTRICTED_KEY",
  "STRIPE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
] as const;

const appModeSchema = z.enum(APP_MODES);
const dbDriverSchema = z.enum(DB_DRIVERS);
const storageProviderSchema = z.enum(STORAGE_PROVIDERS);
const emailProviderSchema = z.enum(EMAIL_PROVIDERS);
const paymentProviderSchema = z.enum(PAYMENT_PROVIDERS);
const terminologyOverrideSchema = z
  .object({
    job: z.string().trim().min(1).max(40).optional(),
    vehicle: z.string().trim().min(1).max(40).optional(),
    customer: z.string().trim().min(1).max(40).optional(),
    estimate: z.string().trim().min(1).max(40).optional(),
    invoice: z.string().trim().min(1).max(40).optional(),
  })
  .strict();

function normalizeOptional(raw: string | undefined): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isLocalPostgresUrl(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    const hostname = parsed.hostname.toLowerCase();
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "[::1]" ||
      hostname === "db" ||
      hostname === "postgres"
    );
  } catch {
    return false;
  }
}

function isLiveStripeKey(value: string): boolean {
  return LIVE_STRIPE_KEY_PREFIXES.some((prefix) => value.startsWith(prefix));
}

function parseTerminology(
  rawJson: string | undefined,
  issues: string[],
): TerminologyConfig {
  if (!rawJson) return { ...DEFAULT_TERMINOLOGY };
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch {
    issues.push("NEXT_PUBLIC_TERMS must be valid JSON.");
    return { ...DEFAULT_TERMINOLOGY };
  }

  const parsed = terminologyOverrideSchema.safeParse(parsedJson);
  if (!parsed.success) {
    issues.push(
      `NEXT_PUBLIC_TERMS failed validation (${parsed.error.issues.map((i) => i.path.join(".") || "root").join(", ")}).`,
    );
    return { ...DEFAULT_TERMINOLOGY };
  }

  return {
    job: parsed.data.job ?? DEFAULT_TERMINOLOGY.job,
    vehicle: parsed.data.vehicle ?? DEFAULT_TERMINOLOGY.vehicle,
    customer: parsed.data.customer ?? DEFAULT_TERMINOLOGY.customer,
    estimate: parsed.data.estimate ?? DEFAULT_TERMINOLOGY.estimate,
    invoice: parsed.data.invoice ?? DEFAULT_TERMINOLOGY.invoice,
  };
}

export function parseRuntimeConfig(
  env: Record<string, string | undefined> = process.env,
  options: { requireDatabaseUrl?: boolean } = {},
): RuntimeConfig {
  const issues: string[] = [];

  const rawAppMode = normalizeOptional(env.APP_MODE);
  let parsedAppModeValue: AppMode | undefined;
  if (!rawAppMode) {
    issues.push(`APP_MODE is required and must be one of ${APP_MODES.join(", ")}.`);
  } else {
    const parsedAppMode = appModeSchema.safeParse(rawAppMode);
    if (!parsedAppMode.success) {
      issues.push(
        `APP_MODE is invalid; must be one of ${APP_MODES.join(", ")}.`,
      );
    } else {
      parsedAppModeValue = parsedAppMode.data;
    }
  }

  const appMode: AppMode | undefined = parsedAppModeValue;
  const isDemoMode = appMode === "public-demo" || appMode === "client-demo";
  const isProductionMode = appMode === "production";
  const isSelfHostedMode = appMode === "self-hosted";

  // Validate DATABASE_URL without ever echoing its value or credentials
  const databaseUrl = normalizeOptional(env.DATABASE_URL);
  if (databaseUrl) {
    try {
      const parsedDbUrl = new URL(databaseUrl);
      if (
        parsedDbUrl.protocol !== "postgres:" &&
        parsedDbUrl.protocol !== "postgresql:"
      ) {
        issues.push(
          "DATABASE_URL must use the postgres:// or postgresql:// protocol.",
        );
      }
    } catch {
      issues.push("DATABASE_URL must be a valid PostgreSQL connection URL.");
    }
  } else if (options.requireDatabaseUrl) {
    issues.push("DATABASE_URL is required.");
  }

  // Validate DB_DRIVER with mode-aware inference
  const rawDbDriver = normalizeOptional(env.DB_DRIVER);
  let dbDriver: DbDriver;
  if (rawDbDriver) {
    const parsedDriver = dbDriverSchema.safeParse(rawDbDriver);
    if (!parsedDriver.success) {
      issues.push(`DB_DRIVER must be one of ${DB_DRIVERS.join(", ")}.`);
      dbDriver = isSelfHostedMode ? "postgres" : "neon";
    } else {
      dbDriver = parsedDriver.data;
    }
  } else if (isSelfHostedMode) {
    dbDriver = "postgres";
  } else if (isProductionMode) {
    dbDriver = "neon";
  } else if (databaseUrl && isLocalPostgresUrl(databaseUrl)) {
    dbDriver = "postgres";
  } else {
    dbDriver = "neon";
  }

  // Validate NEXT_PUBLIC_APP_URL if provided
  const appUrl = normalizeOptional(env.NEXT_PUBLIC_APP_URL);
  if (appUrl) {
    try {
      const parsedAppUrl = new URL(appUrl);
      if (
        parsedAppUrl.protocol !== "http:" &&
        parsedAppUrl.protocol !== "https:"
      ) {
        issues.push("NEXT_PUBLIC_APP_URL must use http:// or https://.");
      }
    } catch {
      issues.push("NEXT_PUBLIC_APP_URL must be a valid URL.");
    }
  }

  // Validate tenant slug
  const defaultSlugFallback =
    appMode === "public-demo" ? "ridgeline-mobile-auto" : "mobile-mechanic";
  const defaultTenantSlug =
    normalizeOptional(env.NEXT_PUBLIC_DEFAULT_TENANT_SLUG) ??
    defaultSlugFallback;
  if (!SLUG_PATTERN.test(defaultTenantSlug)) {
    issues.push(
      "NEXT_PUBLIC_DEFAULT_TENANT_SLUG must match ^[a-z0-9-]{2,64}$.",
    );
  }

  // Resolve and enforce provider boundaries per APP_MODE
  const defaultStorage: StorageProvider = isProductionMode
    ? "vercel_blob"
    : "local";
  const rawStorage = normalizeOptional(env.PHOTO_STORAGE_PROVIDER);
  let storageProvider: StorageProvider = defaultStorage;
  if (rawStorage) {
    const parsedStorage = storageProviderSchema.safeParse(rawStorage);
    if (!parsedStorage.success) {
      issues.push(
        `PHOTO_STORAGE_PROVIDER must be one of ${STORAGE_PROVIDERS.join(", ")}.`,
      );
    } else {
      storageProvider = parsedStorage.data;
    }
  }
  const photoStorageDir =
    normalizeOptional(env.PHOTO_STORAGE_DIR) ?? "/data/photos";

  const defaultEmail: EmailProvider = isDemoMode
    ? "demo_outbox"
    : isProductionMode
      ? "resend"
      : "smtp";
  const rawEmail = normalizeOptional(env.EMAIL_PROVIDER);
  let emailProvider: EmailProvider = defaultEmail;
  if (rawEmail) {
    const parsedEmail = emailProviderSchema.safeParse(rawEmail);
    if (!parsedEmail.success) {
      issues.push(
        `EMAIL_PROVIDER must be one of ${EMAIL_PROVIDERS.join(", ")}.`,
      );
    } else {
      emailProvider = parsedEmail.data;
    }
  }

  const defaultPayment: PaymentProvider = isDemoMode ? "demo" : "stripe";
  const rawPayment = normalizeOptional(env.PAYMENT_PROVIDER);
  let paymentProvider: PaymentProvider = defaultPayment;
  if (rawPayment) {
    const parsedPayment = paymentProviderSchema.safeParse(rawPayment);
    if (!parsedPayment.success) {
      issues.push(
        `PAYMENT_PROVIDER must be one of ${PAYMENT_PROVIDERS.join(", ")}.`,
      );
    } else {
      paymentProvider = parsedPayment.data;
    }
  }

  // Enforce strict mode isolation rules only once APP_MODE is valid
  if (appMode !== undefined) {
    if (isDemoMode) {
      if (paymentProvider === "stripe") {
        issues.push(
          `PAYMENT_PROVIDER cannot be "stripe" when APP_MODE is "${appMode}". Demo modes must use "demo".`,
        );
      }
      if (emailProvider === "resend" || emailProvider === "smtp") {
        issues.push(
          `EMAIL_PROVIDER cannot be "${emailProvider}" when APP_MODE is "${appMode}". Demo modes must use "demo_outbox".`,
        );
      }
      for (const envName of STRIPE_KEY_ENV_NAMES) {
        const value = normalizeOptional(env[envName]);
        if (value && isLiveStripeKey(value)) {
          issues.push(
            `Live Stripe credential detected in ${envName} while APP_MODE is "${appMode}". Production payment credentials are forbidden in demo modes.`,
          );
        }
      }
    } else if (isProductionMode) {
      if (paymentProvider === "demo") {
        issues.push(
          'PAYMENT_PROVIDER cannot be "demo" when APP_MODE is "production".',
        );
      }
      if (emailProvider === "demo_outbox") {
        issues.push(
          'EMAIL_PROVIDER cannot be "demo_outbox" when APP_MODE is "production".',
        );
      }
      if (storageProvider === "local") {
        issues.push(
          'PHOTO_STORAGE_PROVIDER cannot be "local" when APP_MODE is "production".',
        );
      }
    } else if (isSelfHostedMode) {
      if (paymentProvider === "demo") {
        issues.push(
          'PAYMENT_PROVIDER cannot be "demo" when APP_MODE is "self-hosted".',
        );
      }
      if (emailProvider === "demo_outbox") {
        issues.push(
          'EMAIL_PROVIDER cannot be "demo_outbox" when APP_MODE is "self-hosted".',
        );
      }
    }
  }

  const betterAuthSecret = normalizeOptional(env.BETTER_AUTH_SECRET);
  if (betterAuthSecret && betterAuthSecret.length < 32) {
    issues.push("BETTER_AUTH_SECRET must be at least 32 characters long.");
  }

  const rawBetterAuthUrl = normalizeOptional(env.BETTER_AUTH_URL);
  let betterAuthUrl: string | undefined = appUrl;
  if (rawBetterAuthUrl) {
    try {
      const parsedAuthUrl = new URL(rawBetterAuthUrl);
      if (
        parsedAuthUrl.protocol !== "http:" &&
        parsedAuthUrl.protocol !== "https:"
      ) {
        issues.push("BETTER_AUTH_URL must use http:// or https://.");
      } else {
        betterAuthUrl = rawBetterAuthUrl;
      }
    } catch {
      issues.push("BETTER_AUTH_URL must be a valid URL.");
    }
  }

  const emailFrom = normalizeOptional(env.EMAIL_FROM);
  if (emailFrom && !z.string().email().safeParse(emailFrom).success) {
    issues.push("EMAIL_FROM must be a valid email address.");
  }

  const resendApiKey = normalizeOptional(env.RESEND_API_KEY);
  if (isDemoMode && resendApiKey && resendApiKey.startsWith("re_")) {
    issues.push(
      `Live Resend credential detected in RESEND_API_KEY while APP_MODE is "${appMode}". Outbound email credentials are forbidden in demo modes.`,
    );
  }

  const smtpUrl = normalizeOptional(env.SMTP_URL);
  if (smtpUrl) {
    try {
      const parsedSmtpUrl = new URL(smtpUrl);
      if (
        parsedSmtpUrl.protocol !== "smtp:" &&
        parsedSmtpUrl.protocol !== "smtps:"
      ) {
        issues.push("SMTP_URL must use the smtp:// or smtps:// protocol.");
      }
    } catch {
      issues.push("SMTP_URL must be a valid SMTP connection URL.");
    }
  }

  const blobReadWriteToken = normalizeOptional(env.BLOB_READ_WRITE_TOKEN);

  // Validate explicit trusted-proxy policy for client IP extraction.
  const rawTrustedProxyMode = normalizeOptional(env.TRUSTED_PROXY_MODE);
  let trustedProxyMode: TrustedProxyMode =
    normalizeOptional(env.VERCEL) === "1" ? "vercel" : "none";
  if (rawTrustedProxyMode) {
    const parsedProxyMode = z.enum(TRUSTED_PROXY_MODES).safeParse(rawTrustedProxyMode);
    if (!parsedProxyMode.success) {
      issues.push(
        `TRUSTED_PROXY_MODE must be one of ${TRUSTED_PROXY_MODES.join(", ")}.`,
      );
    } else {
      trustedProxyMode = parsedProxyMode.data;
    }
  }

  const rawTrustedProxyHops = normalizeOptional(env.TRUSTED_PROXY_HOPS);
  let trustedProxyHops = trustedProxyMode === "none" ? 0 : 1;
  if (trustedProxyMode === "none") {
    if (rawTrustedProxyHops !== undefined && rawTrustedProxyHops !== "0") {
      issues.push(
        "TRUSTED_PROXY_HOPS requires TRUSTED_PROXY_MODE=reverse-proxy or vercel.",
      );
    }
    trustedProxyHops = 0;
  } else if (rawTrustedProxyHops !== undefined) {
    if (!/^\d+$/.test(rawTrustedProxyHops)) {
      issues.push("TRUSTED_PROXY_HOPS must be an integer between 1 and 10.");
    } else {
      const parsedHops = Number.parseInt(rawTrustedProxyHops, 10);
      if (parsedHops < 1 || parsedHops > 10) {
        issues.push("TRUSTED_PROXY_HOPS must be an integer between 1 and 10.");
      } else {
        trustedProxyHops = parsedHops;
      }
    }
  }

  const trustedProxy: TrustedProxyConfig = {
    mode: trustedProxyMode,
    hops: trustedProxyHops,
  };

  const terminology = parseTerminology(
    normalizeOptional(env.NEXT_PUBLIC_TERMS),
    issues,
  );

  if (issues.length > 0 || !appMode) {
    throw new RuntimeConfigError(issues);
  }

  const brandingEnv: Record<string, string | undefined> = {
    ...env,
    NEXT_PUBLIC_APP_NAME:
      normalizeOptional(env.NEXT_PUBLIC_APP_NAME) ?? "Mobile Mechanic OS",
    NEXT_PUBLIC_TRADE_TYPE:
      normalizeOptional(env.NEXT_PUBLIC_TRADE_TYPE) ?? "MOBILE MECHANIC",
    NEXT_PUBLIC_CLIENT_NAME:
      normalizeOptional(env.NEXT_PUBLIC_CLIENT_NAME) ??
      (appMode === "public-demo" ? "Ridgeline Mobile Auto" : "Mobile Mechanic"),
  };
  const branding = loadCustomerThemeFromEnv(brandingEnv);

  return {
    appMode,
    isDemoMode,
    isProductionMode,
    isSelfHostedMode,
    dbDriver,
    databaseUrl,
    appUrl,
    defaultTenantSlug,
    storageProvider,
    photoStorageDir,
    emailProvider,
    paymentProvider,
    trustedProxy,
    branding,
    terminology,
    betterAuthSecret,
    betterAuthUrl,
    emailFrom,
    resendApiKey,
    smtpUrl,
    blobReadWriteToken,
  };
}

export function requireAuthSecret(config: RuntimeConfig): string {
  if (!config.betterAuthSecret || config.betterAuthSecret.length < 32) {
    throw new RuntimeConfigError([
      "BETTER_AUTH_SECRET is required and must be at least 32 characters long.",
    ]);
  }
  return config.betterAuthSecret;
}

let cachedRuntimeConfig: RuntimeConfig | undefined;

export function getRuntimeConfig(options: { requireDatabaseUrl?: boolean } = {}): RuntimeConfig {
  if (!cachedRuntimeConfig) {
    cachedRuntimeConfig = parseRuntimeConfig(process.env, options);
  } else if (options.requireDatabaseUrl && !cachedRuntimeConfig.databaseUrl) {
    return parseRuntimeConfig(process.env, options);
  }
  return cachedRuntimeConfig;
}

export function getSafeRuntimeSummary(config: RuntimeConfig): SafeRuntimeSummary {
  return {
    appMode: config.appMode,
    isDemoMode: config.isDemoMode,
    dbDriver: config.dbDriver,
    storageProvider: config.storageProvider,
    emailProvider: config.emailProvider,
    paymentProvider: config.paymentProvider,
    defaultTenantSlug: config.defaultTenantSlug,
  };
}
