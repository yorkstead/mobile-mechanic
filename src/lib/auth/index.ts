import { createHash } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { hashPassword } from "better-auth/crypto";
import { nextCookies } from "better-auth/next-js";
import {
  parseRuntimeConfig,
  requireAuthSecret,
  type RuntimeConfig,
} from "@/config/runtime";
import { getDb, type AppDatabase } from "@/db";
import { accounts, sessions, users, verifications } from "@/db/schema";

export const SESSION_EXPIRES_IN_SECONDS = 60 * 60 * 24 * 7; // 7 days
export const SESSION_UPDATE_AGE_SECONDS = 60 * 60 * 24; // 1 day
export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

export async function hashOwnerPassword(password: string): Promise<string> {
  return hashPassword(password);
}

export function createAuth(params: {
  db: AppDatabase;
  runtimeConfig: RuntimeConfig;
  enableNextCookies?: boolean;
}) {
  const secret = requireAuthSecret(params.runtimeConfig);
  const baseURL = params.runtimeConfig.betterAuthUrl;
  const useSecureCookies =
    params.runtimeConfig.isProductionMode ||
    Boolean(baseURL && baseURL.startsWith("https://"));

  return betterAuth({
    secret,
    baseURL,
    trustedOrigins: baseURL ? [new URL(baseURL).origin] : undefined,
    database: drizzleAdapter(params.db, {
      provider: "pg",
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
      },
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      autoSignIn: false,
    },
    session: {
      expiresIn: SESSION_EXPIRES_IN_SECONDS,
      updateAge: SESSION_UPDATE_AGE_SECONDS,
      // Live PostgreSQL session check on every request so logout and expiration
      // take effect immediately across instances.
      cookieCache: {
        enabled: false,
      },
    },
    advanced: {
      useSecureCookies,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      },
    },
    plugins: params.enableNextCookies === false ? [] : [nextCookies()],
  });
}

export type AppAuth = ReturnType<typeof createAuth>;

const globalForAuth = globalThis as typeof globalThis & {
  __mobileMechanicAuth?: AppAuth;
  __mobileMechanicAuthKey?: string;
};

export function getAuth(
  env: Record<string, string | undefined> = process.env,
): AppAuth {
  const runtimeConfig = parseRuntimeConfig(env, { requireDatabaseUrl: true });
  const secret = requireAuthSecret(runtimeConfig);
  const isDefaultEnv = env === process.env;
  const secretDigest = createHash("sha256")
    .update(secret, "utf8")
    .digest("hex")
    .slice(0, 16);
  const cacheKey = `${runtimeConfig.appMode}:${runtimeConfig.databaseUrl ?? ""}:${runtimeConfig.betterAuthUrl ?? ""}:${secretDigest}`;

  if (
    isDefaultEnv &&
    globalForAuth.__mobileMechanicAuth &&
    globalForAuth.__mobileMechanicAuthKey === cacheKey
  ) {
    return globalForAuth.__mobileMechanicAuth;
  }

  const instance = createAuth({
    db: getDb(env),
    runtimeConfig,
    enableNextCookies: true,
  });

  if (isDefaultEnv) {
    globalForAuth.__mobileMechanicAuth = instance;
    globalForAuth.__mobileMechanicAuthKey = cacheKey;
  }

  return instance;
}
