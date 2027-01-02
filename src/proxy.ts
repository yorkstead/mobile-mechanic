import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Next.js 16 optimistic session-cookie guard (zero DB calls in proxy).
 * Real PostgreSQL session and tenant ownership checks run inside every
 * Server Component, Server Action, and API Route Handler via
 * `requireMechanicSession()`.
 */
export function proxy(request: NextRequest) {
  if (!getSessionCookie(request)) {
    const loginUrl = new URL("/login", request.url);
    return NextResponse.redirect(loginUrl);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/app/:path*"],
};
