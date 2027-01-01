import { and, eq } from "drizzle-orm";
import { makeSignature } from "better-auth/crypto";
import { randomUUID } from "node:crypto";
import { parseRuntimeConfig } from "@/config/runtime";
import { getDb } from "@/db";
import {
  DEMO_OWNER_USER_ID,
  DEMO_TENANT_ID,
} from "@/db/reset-demo";
import { tenantMemberships, users } from "@/db/schema";
import { recordAuditEvent } from "@/lib/audit";
import { getAuth } from "@/lib/auth";
import {
  OriginCheckError,
  assertSameOriginRequest,
} from "@/lib/security/origin";
import {
  consumeRateLimit,
  resolveRateLimitClientIdentity,
} from "@/lib/security/rate-limit";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Type": "application/json",
};

function serializeCookie(
  name: string,
  value: string,
  attributes: {
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: string | boolean;
    path?: string;
    maxAge?: number;
  },
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${attributes.path ?? "/"}`);
  if (typeof attributes.maxAge === "number") {
    parts.push(`Max-Age=${Math.floor(attributes.maxAge)}`);
  }
  if (attributes.httpOnly !== false) {
    parts.push("HttpOnly");
  }
  if (attributes.secure) {
    parts.push("Secure");
  }
  const sameSite =
    typeof attributes.sameSite === "string" ? attributes.sameSite : "Lax";
  const normalizedSameSite =
    sameSite.toLowerCase() === "strict"
      ? "Strict"
      : sameSite.toLowerCase() === "none"
        ? "None"
        : "Lax";
  parts.push(`SameSite=${normalizedSameSite}`);
  return parts.join("; ");
}

export async function handleDemoSignInRequest(request: Request): Promise<Response> {
  const requestId = request.headers.get("x-request-id")?.trim() || randomUUID();

  let runtimeConfig;
  try {
    runtimeConfig = parseRuntimeConfig(process.env, {
      requireDatabaseUrl: true,
    });
  } catch {
    return Response.json(
      { error: "Demo sign-in unavailable." },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  if (!runtimeConfig.isDemoMode) {
    return Response.json(
      { error: "Demo sign-in is disabled outside demo modes." },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  try {
    assertSameOriginRequest(
      request,
      runtimeConfig.betterAuthUrl ?? runtimeConfig.appUrl,
    );
  } catch (err) {
    return Response.json(
      {
        error:
          err instanceof OriginCheckError
            ? err.message
            : "Cross-origin request rejected.",
      },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  const db = getDb();
  const clientIdentity = resolveRateLimitClientIdentity(
    request.headers,
    runtimeConfig.trustedProxy,
  );
  const rate = await consumeRateLimit(db, {
    scope: "demo_signin",
    identifier: clientIdentity.key,
    limit: 20,
    windowSeconds: 900,
    failMode: "closed",
  });

  if (!rate.allowed) {
    return Response.json(
      { error: "Too many demo sign-in attempts." },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(rate.retryAfterSeconds),
        },
      },
    );
  }

  // Require the fictional demo owner user & membership to already exist (fail closed;
  // never trigger destructive resets from a sign-in endpoint).
  const [existingMembership] = await db
    .select({ userId: tenantMemberships.userId })
    .from(tenantMemberships)
    .innerJoin(users, eq(users.id, tenantMemberships.userId))
    .where(
      and(
        eq(tenantMemberships.tenantId, DEMO_TENANT_ID),
        eq(tenantMemberships.userId, DEMO_OWNER_USER_ID),
        eq(tenantMemberships.role, "owner"),
      ),
    )
    .limit(1);

  if (!existingMembership) {
    return Response.json(
      { error: "Demo workspace owner is not initialized." },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  const auth = getAuth();
  const authCtx = await auth.$context;
  const createdSession = await authCtx.internalAdapter.createSession(
    DEMO_OWNER_USER_ID,
    false,
  );
  if (!createdSession) {
    return Response.json(
      { error: "Failed to establish demo session." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  const signature = await makeSignature(createdSession.token, authCtx.secret);
  const signedToken = `${createdSession.token}.${signature}`;
  const cookieDef = authCtx.authCookies.sessionToken;
  const setCookie = serializeCookie(cookieDef.name, signedToken, {
    ...cookieDef.attributes,
    maxAge: authCtx.sessionConfig.expiresIn,
  });

  await recordAuditEvent(db, {
    tenantId: DEMO_TENANT_ID,
    actorType: "mechanic",
    actorId: DEMO_OWNER_USER_ID,
    action: "demo.session_created",
    entityType: "session",
    entityId: createdSession.id,
    metadata: { appMode: runtimeConfig.appMode },
    requestId,
  });

  return Response.json(
    {
      status: "ok",
      userId: DEMO_OWNER_USER_ID,
      tenantId: DEMO_TENANT_ID,
    },
    {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        "Set-Cookie": setCookie,
      },
    },
  );
}
