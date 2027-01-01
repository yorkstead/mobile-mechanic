import { z } from "zod";

export const emailMessageSchema = z
  .object({
    tenantId: z.string().uuid(),
    templateKey: z.string().trim().min(1).max(80),
    to: z.string().trim().toLowerCase().email().max(254),
    subject: z.string().trim().min(1).max(200),
    text: z.string().min(1).max(20000),
    html: z.string().max(40000).optional(),
    idempotencyKey: z.string().trim().min(1).max(160),
    relatedEntityType: z.string().trim().min(1).max(80).optional(),
    relatedEntityId: z.string().trim().min(1).max(128).optional(),
    sensitiveValuesToRedact: z.array(z.string().min(8)).optional(),
  })
  .strict();

export type EmailMessage = z.infer<typeof emailMessageSchema>;

export interface EmailSendResult {
  outboxId: string;
  provider: "resend" | "smtp" | "demo_outbox";
  status: "sent" | "captured_demo" | "failed";
  duplicate: boolean;
  providerMessageId: string | null;
}

export interface EmailProvider {
  readonly id: "resend" | "smtp" | "demo_outbox";
  send(message: EmailMessage): Promise<EmailSendResult>;
}

const CUSTOMER_TOKEN_URL_PATTERN = /(\/c\/)[A-Za-z0-9_-]{16,}/g;

/**
 * Strip raw customer access token URLs and explicit sensitive values before
 * persisting notification previews in non-demo environments.
 */
export function redactSensitiveTokenUrls(
  text: string,
  extraValues: readonly string[] = [],
): string {
  let redacted = text.replace(CUSTOMER_TOKEN_URL_PATTERN, "$1[REDACTED]");
  for (const secret of extraValues) {
    if (secret.length >= 8) {
      redacted = redacted.split(secret).join("[REDACTED]");
    }
  }
  return redacted.slice(0, 4000);
}
