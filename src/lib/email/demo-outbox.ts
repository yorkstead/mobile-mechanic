import { and, eq } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { notificationOutbox } from "@/db/schema";
import { parseTenantId } from "@/db/tenant";
import {
  emailMessageSchema,
  redactSensitiveTokenUrls,
  type EmailMessage,
  type EmailProvider,
  type EmailSendResult,
} from "./types";

/**
 * Zero-outbound-network email provider for `public-demo` and `client-demo`.
 * Captures messages idempotently in `notification_outbox` with plaintext
 * customer token URLs redacted before DB persistence in all modes.
 */
export class DemoOutboxEmailProvider implements EmailProvider {
  readonly id = "demo_outbox" as const;

  constructor(private readonly db: AppDatabase) {}

  async send(message: EmailMessage): Promise<EmailSendResult> {
    const parsed = emailMessageSchema.parse(message);
    const tenantId = parseTenantId(parsed.tenantId);
    const preview = redactSensitiveTokenUrls(
      parsed.text,
      parsed.sensitiveValuesToRedact,
    );

    const [inserted] = await this.db
      .insert(notificationOutbox)
      .values({
        tenantId,
        provider: "demo_outbox",
        templateKey: parsed.templateKey,
        recipientEmail: parsed.to,
        subject: parsed.subject,
        bodyPreviewText: preview,
        relatedEntityType: parsed.relatedEntityType ?? null,
        relatedEntityId: parsed.relatedEntityId ?? null,
        status: "captured_demo",
        idempotencyKey: parsed.idempotencyKey,
        sentAt: new Date(),
      })
      .onConflictDoNothing({
        target: [
          notificationOutbox.tenantId,
          notificationOutbox.idempotencyKey,
        ],
      })
      .returning({ id: notificationOutbox.id });

    if (inserted) {
      return {
        outboxId: inserted.id,
        provider: "demo_outbox",
        status: "captured_demo",
        duplicate: false,
        providerMessageId: null,
      };
    }

    const [existing] = await this.db
      .select({
        id: notificationOutbox.id,
        status: notificationOutbox.status,
      })
      .from(notificationOutbox)
      .where(
        and(
          eq(notificationOutbox.tenantId, tenantId),
          eq(notificationOutbox.idempotencyKey, parsed.idempotencyKey),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new Error("Idempotent demo outbox lookup failed.");
    }

    return {
      outboxId: existing.id,
      provider: "demo_outbox",
      status: "captured_demo",
      duplicate: true,
      providerMessageId: null,
    };
  }
}
