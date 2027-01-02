import { toNextJsHandler } from "better-auth/next-js";
import { parseRuntimeConfig } from "@/config/runtime";
import { getDb } from "@/db";
import { getAuth } from "@/lib/auth";
import {
  consumeRateLimit,
  resolveRateLimitClientIdentity,
} from "@/lib/security/rate-limit";

const LOGIN_RATE_LIMIT = 10;
const LOGIN_WINDOW_SECONDS = 900; // 15 minutes

function isSignUpPath(pathname: string): boolean {
  return pathname.toLowerCase().includes("/sign-up");
}

function isEmailSignInPath(pathname: string): boolean {
  return pathname.replace(/\/+$/, "").toLowerCase().endsWith("/sign-in/email");
}

async function extractNormalizedSignInEmail(
  request: Request,
): Promise<string | null> {
  const payload: unknown = await request
    .clone()
    .json()
    .catch(() => null);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }
  const rawEmail = (payload as Record<string, unknown>).email;
  if (typeof rawEmail !== "string") {
    return null;
  }
  const normalized = rawEmail.trim().toLowerCase();
  return normalized.length >= 1 && normalized.length <= 254 ? normalized : null;
}

export async function GET(request: Request): Promise<Response> {
  const { GET: authGet } = toNextJsHandler(getAuth());
  return authGet(request);
}

export async function POST(request: Request): Promise<Response> {
  const url = new URL(request.url);

  // Defense-in-depth: public registration is permanently disabled in v1.
  if (isSignUpPath(url.pathname)) {
    return Response.json(
      { error: "Public registration is disabled." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  // Bounded PostgreSQL-backed rate limit on credential sign-in.
  if (isEmailSignInPath(url.pathname)) {
    let runtimeConfig;
    try {
      runtimeConfig = parseRuntimeConfig(process.env, {
        requireDatabaseUrl: true,
      });
    } catch {
      return Response.json(
        { error: "Authentication service configuration is invalid." },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }

    const db = getDb();
    const clientIdentity = resolveRateLimitClientIdentity(
      request.headers,
      runtimeConfig.trustedProxy,
    );
    const clientRate = await consumeRateLimit(db, {
      scope: "auth_login",
      identifier: clientIdentity.key,
      limit: LOGIN_RATE_LIMIT,
      windowSeconds: LOGIN_WINDOW_SECONDS,
      failMode: "closed",
    });

    if (!clientRate.allowed) {
      return Response.json(
        {
          error: clientRate.degraded
            ? "Authentication rate limiter unavailable; please retry shortly."
            : "Too many sign-in attempts. Please wait before trying again.",
        },
        {
          status: 429,
          headers: {
            "Cache-Control": "no-store",
            "Retry-After": String(clientRate.retryAfterSeconds),
          },
        },
      );
    }

    const signInEmail = await extractNormalizedSignInEmail(request);
    if (signInEmail) {
      const accountRate = await consumeRateLimit(db, {
        scope: "auth_login_account",
        identifier: signInEmail,
        limit: LOGIN_RATE_LIMIT,
        windowSeconds: LOGIN_WINDOW_SECONDS,
        failMode: "closed",
      });

      if (!accountRate.allowed) {
        return Response.json(
          {
            error: accountRate.degraded
              ? "Authentication rate limiter unavailable; please retry shortly."
              : "Too many sign-in attempts. Please wait before trying again.",
          },
          {
            status: 429,
            headers: {
              "Cache-Control": "no-store",
              "Retry-After": String(accountRate.retryAfterSeconds),
            },
          },
        );
      }
    }
  }

  const { POST: authPost } = toNextJsHandler(getAuth());
  return authPost(request);
}
