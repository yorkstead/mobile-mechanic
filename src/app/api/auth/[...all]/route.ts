import { toNextJsHandler } from "better-auth/next-js";
import { getDb } from "@/db";
import { getAuth } from "@/lib/auth";
import { consumeRateLimit, extractClientIp } from "@/lib/security/rate-limit";

const LOGIN_RATE_LIMIT = 10;
const LOGIN_WINDOW_SECONDS = 900; // 15 minutes

function isSignUpPath(pathname: string): boolean {
  return pathname.toLowerCase().includes("/sign-up");
}

function isEmailSignInPath(pathname: string): boolean {
  return pathname.replace(/\/+$/, "").toLowerCase().endsWith("/sign-in/email");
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
    const clientIp = extractClientIp(request.headers);
    const rate = await consumeRateLimit(getDb(), {
      scope: "auth_login",
      identifier: clientIp,
      limit: LOGIN_RATE_LIMIT,
      windowSeconds: LOGIN_WINDOW_SECONDS,
      failMode: "closed",
    });

    if (!rate.allowed) {
      return Response.json(
        {
          error: rate.degraded
            ? "Authentication rate limiter unavailable; please retry shortly."
            : "Too many sign-in attempts. Please wait before trying again.",
        },
        {
          status: 429,
          headers: {
            "Cache-Control": "no-store",
            "Retry-After": String(rate.retryAfterSeconds),
          },
        },
      );
    }
  }

  const { POST: authPost } = toNextJsHandler(getAuth());
  return authPost(request);
}
