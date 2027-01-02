import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@/db";
import {
  accounts,
  auditEvents,
  tenantMemberships,
  tenants,
  users,
} from "@/db/schema";
import { hashOwnerPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./index";

export class OwnerBootstrapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OwnerBootstrapError";
  }
}

export const bootstrapOwnerInputSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email()
      .max(254),
    name: z.string().trim().min(1).max(120),
    password: z
      .string()
      .min(MIN_PASSWORD_LENGTH)
      .max(MAX_PASSWORD_LENGTH)
      .refine((value) => /[A-Za-z]/.test(value) && /\d/.test(value), {
        message: "Password must include at least one letter and one digit.",
      }),
    businessName: z.string().trim().min(2).max(120),
    tenantSlug: z
      .string()
      .trim()
      .regex(/^[a-z0-9-]{2,64}$/, "Slug must match ^[a-z0-9-]{2,64}$."),
  })
  .strict();

export type BootstrapOwnerInput = z.infer<typeof bootstrapOwnerInputSchema>;

export interface BootstrapOwnerResult {
  tenantId: string;
  tenantSlug: string;
  userId: string;
  email: string;
  membershipId: string;
}

/**
 * Transactional initial owner bootstrap for dedicated solo mechanic deployments.
 * Fails closed if a default tenant owner or user email already exists — never
 * overwrites credentials or supports public signup / default passwords.
 */
export async function bootstrapInitialOwner(params: {
  db: AppDatabase;
  input: unknown;
  hashPassword?: (password: string) => Promise<string>;
}): Promise<BootstrapOwnerResult> {
  const parsed = bootstrapOwnerInputSchema.safeParse(params.input);
  if (!parsed.success) {
    const issueSummary = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
      .join("; ");
    throw new OwnerBootstrapError(`Invalid owner bootstrap input: ${issueSummary}`);
  }

  const data = parsed.data;
  const hasher = params.hashPassword ?? hashOwnerPassword;
  const hashedPassword = await hasher(data.password);

  return params.db.transaction(async (tx) => {
    const [existingUser] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, data.email))
      .limit(1);

    if (existingUser) {
      throw new OwnerBootstrapError(
        "Owner bootstrap aborted: a user with that email already exists.",
      );
    }

    let [tenant] = await tx
      .select({ id: tenants.id, slug: tenants.slug })
      .from(tenants)
      .where(eq(tenants.isDefaultTenant, true))
      .limit(1);

    if (!tenant) {
      const [createdTenant] = await tx
        .insert(tenants)
        .values({
          slug: data.tenantSlug,
          businessName: data.businessName,
          isDefaultTenant: true,
        })
        .returning({ id: tenants.id, slug: tenants.slug });
      if (!createdTenant) {
        throw new OwnerBootstrapError("Failed to create initial tenant.");
      }
      tenant = createdTenant;
    }

    const [existingOwnerMembership] = await tx
      .select({ id: tenantMemberships.id })
      .from(tenantMemberships)
      .where(eq(tenantMemberships.tenantId, tenant.id))
      .limit(1);

    if (existingOwnerMembership) {
      throw new OwnerBootstrapError(
        "Owner bootstrap aborted: initial tenant already has an owner membership.",
      );
    }

    const userId = randomUUID();
    const accountId = randomUUID();
    const now = new Date();

    const [createdUser] = await tx
      .insert(users)
      .values({
        id: userId,
        email: data.email,
        name: data.name,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: users.id, email: users.email });

    if (!createdUser) {
      throw new OwnerBootstrapError("Failed to create initial owner user.");
    }

    await tx.insert(accounts).values({
      id: accountId,
      accountId: userId,
      providerId: "credential",
      userId,
      password: hashedPassword,
      createdAt: now,
      updatedAt: now,
    });

    const [createdMembership] = await tx
      .insert(tenantMemberships)
      .values({
        tenantId: tenant.id,
        userId,
        role: "owner",
      })
      .returning({ id: tenantMemberships.id });

    if (!createdMembership) {
      throw new OwnerBootstrapError("Failed to create initial owner membership.");
    }

    await tx.insert(auditEvents).values({
      tenantId: tenant.id,
      actorType: "system",
      actorId: "cli:bootstrap-owner",
      action: "owner.bootstrapped",
      entityType: "user",
      entityId: userId,
      metadataJson: {
        email: data.email,
        role: "owner",
        tenantSlug: tenant.slug,
      },
    });

    return {
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      userId: createdUser.id,
      email: createdUser.email,
      membershipId: createdMembership.id,
    };
  });
}
