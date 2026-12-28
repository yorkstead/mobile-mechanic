import { z } from "zod";

export const tenantIdSchema = z.string().uuid();

export type TenantId = string & { readonly __brand: "TenantId" };

export class TenantScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TenantScopeError";
  }
}

export function parseTenantId(raw: unknown): TenantId {
  const parsed = tenantIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw new TenantScopeError("Invalid tenant identifier.");
  }
  return parsed.data as TenantId;
}

export function assertTenantMatch(
  expectedTenantId: string,
  recordTenantId: string,
): void {
  const expected = parseTenantId(expectedTenantId);
  const actual = parseTenantId(recordTenantId);
  if (expected !== actual) {
    throw new TenantScopeError("Cross-tenant access denied.");
  }
}
