import { eq } from "drizzle-orm";
import { getDb, type AppDatabase } from "@/db";
import { tenantMemberships, tenants } from "@/db/schema";
import { parseTenantId, type TenantId } from "@/db/tenant";
import { getAuth, type AppAuth } from "./index";

export class MechanicAuthError extends Error {
  constructor(
    readonly statusCode: 401 | 403,
    message: string,
  ) {
    super(message);
    this.name = "MechanicAuthError";
  }
}

export interface MechanicSessionContext {
  sessionId: string;
  userId: string;
  userEmail: string;
  userName: string;
  tenantId: TenantId;
  tenantSlug: string;
  businessName: string;
  role: "owner";
  expiresAt: Date;
}

interface BetterAuthSessionLike {
  session: {
    id: string;
    userId: string;
    expiresAt: Date | string;
  };
  user: {
    id: string;
    email: string;
    name: string;
  };
}

/**
 * Fail-closed server-side mechanic session and tenant ownership verifier.
 * Resolves tenantId strictly from PostgreSQL `tenant_memberships` — never from
 * client-supplied headers, query params, or request bodies.
 */
export async function requireMechanicSession(params: {
  headers: Headers;
  db?: AppDatabase;
  auth?: Pick<AppAuth, "api"> | { api: { getSession: (args: { headers: Headers }) => Promise<BetterAuthSessionLike | null> } };
  now?: Date;
}): Promise<MechanicSessionContext> {
  const authInstance = params.auth ?? getAuth();
  const db = params.db ?? getDb();
  const now = params.now ?? new Date();

  let resolvedSession: BetterAuthSessionLike | null;
  try {
    resolvedSession = (await authInstance.api.getSession({
      headers: params.headers,
    })) as BetterAuthSessionLike | null;
  } catch {
    throw new MechanicAuthError(401, "Authentication required.");
  }

  if (!resolvedSession || !resolvedSession.session || !resolvedSession.user) {
    throw new MechanicAuthError(401, "Authentication required.");
  }

  const expiresAt =
    resolvedSession.session.expiresAt instanceof Date
      ? resolvedSession.session.expiresAt
      : new Date(resolvedSession.session.expiresAt);

  if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) {
    throw new MechanicAuthError(401, "Session has expired.");
  }

  const memberships = await db
    .select({
      tenantId: tenantMemberships.tenantId,
      role: tenantMemberships.role,
      tenantSlug: tenants.slug,
      businessName: tenants.businessName,
    })
    .from(tenantMemberships)
    .innerJoin(tenants, eq(tenants.id, tenantMemberships.tenantId))
    .where(eq(tenantMemberships.userId, resolvedSession.user.id));

  if (memberships.length === 0) {
    throw new MechanicAuthError(403, "No authorized tenant membership found.");
  }

  // Dedicated solo deployment model: reject ambiguous multi-tenant memberships
  // so no shared cross-customer super-admin access can exist in v1.
  if (memberships.length > 1) {
    throw new MechanicAuthError(
      403,
      "Ambiguous multi-tenant membership is not permitted in v1.",
    );
  }

  const membership = memberships[0];
  if (!membership || membership.role !== "owner") {
    throw new MechanicAuthError(403, "Owner role is required.");
  }

  return {
    sessionId: resolvedSession.session.id,
    userId: resolvedSession.user.id,
    userEmail: resolvedSession.user.email,
    userName: resolvedSession.user.name,
    tenantId: parseTenantId(membership.tenantId),
    tenantSlug: membership.tenantSlug,
    businessName: membership.businessName,
    role: "owner",
    expiresAt,
  };
}
