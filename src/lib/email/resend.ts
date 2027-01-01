import { and, eq } from "drizzle-orm";
import { Resend } from "resend";
import type { RuntimeConfig } from "@/config/runtime";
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

export interface ResendSendClient {
  emails: {
    send(payload: {
      from: string;
      to: string;
      subject: string;
      text: string;
      html?: string;
    }): Promise<{ data?: { id?: string } | null; error?: { message?: string } | null }>;
  };
}

export class ResendEmailProvider implements EmailProvider {
  readonly id = "resend" as const;
  private readonly client?: ResendSendClient;

  constructor(
    private readonly params: {
      db: AppDatabase;
      runtimeConfig: RuntimeConfig;
      client?: ResendSendClient;
    },
  ) {
    if (params.runtimeConfig.isDemoMode) {
      throw new Error(
        "ResendEmailProvider is strictly forbidden in demo modes.",
      );
    }
    this.client =
      params.client ??
      (params.runtimeConfig.resendApiKey
        ? (new Resend(params.runtimeConfig.resendApiKey) as unknown as ResendSendClient)
        : undefined);
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    if (this.params.runtimeConfig.isDemoMode) {
      throw new Error("ResendEmailProvider is strictly forbidden in demo modes.");
    }

    const parsed = emailMessageSchema.parse(message);
    const tenantId = parseTenantId(parsed.tenantId);
    const preview = redactSensitiveTokenUrls(
      parsed.text,
      parsed.sensitiveValuesToRedact,
    );

    const [queued] = await this.params.db
      .insert(notificationOutbox)
      .values({
        tenantId,
        provider: "resend",
        templateKey: parsed.templateKey,
        recipientEmail: parsed.to,
        subject: parsed.subject,
        bodyPreviewText: preview,
        relatedEntityType: parsed.relatedEntityType ?? null,
        relatedEntityId: parsed.relatedEntityId ?? null,
        status: "queued",
        idempotencyKey: parsed.idempotencyKey,
      })
      .onConflictDoNothing({
        target: [
          notificationOutbox.tenantId,
          notificationOutbox.idempotencyKey,
        ],
      })
      .returning({ id: notificationOutbox.id });

    if (!queued) {
      const [existing] = await this.params.db
        .select({
          id: notificationOutbox.id,
          providerMessageId: notificationOutbox.providerMessageId,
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
        throw new Error("Idempotent outbox lookup failed.");
      }
      return {
        outboxId: existing.id,
        provider: "resend",
        status: existing.status === "failed" ? "failed" : "sent",
        duplicate: true,
        providerMessageId: existing.providerMessageId,
      };
    }

    const from = this.params.runtimeConfig.emailFrom;
    if (!this.client || !from) {
      await this.params.db
        .update(notificationOutbox)
        .set({
          status: "failed",
          errorMessage: "Resend provider is not configured (missing API key or EMAIL_FROM).",
        })
        .where(
          and(
            eq(notificationOutbox.id, queued.id),
            eq(notificationOutbox.tenantId, tenantId),
          ),
        );
      return {
        outboxId: queued.id,
        provider: "resend",
        status: "failed",
        duplicate: false,
        providerMessageId: null,
      };
    }

    try {
      const response = await this.client.emails.send({
        from,
        to: parsed.to,
        subject: parsed.subject,
        text: parsed.text,
        html: parsed.html,
      });
      if (response.error) {
        throw new Error(response.error.message || "Resend delivery error.");
      }
      const messageId = response.data?.id ?? null;
      await this.params.db
        .update(notificationOutbox)
        .set({
          status: "sent",
          providerMessageId: messageId,
          sentAt: new Date(),
        })
        .where(
          and(
            eq(notificationOutbox.id, queued.id),
            eq(notificationOutbox.tenantId, tenantId),
          ),
        );
      return {
        outboxId: queued.id,
        provider: "resend",
        status: "sent",
        duplicate: false,
        providerMessageId: messageId,
      };
    } catch (err) {
      await this.params.db
        .update(notificationOutbox)
        .set({
          status: "failed",
          errorMessage:
            err instanceof Error ? err.message.slice(0, 300) : "Email send failed.",
        })
        .where(
          and(
            eq(notificationOutbox.id, queued.id),
            eq(notificationOutbox.tenantId, tenantId),
          ),
        );
      return {
        outboxId: queued.id,
        provider: "resend",
        status: "failed",
        duplicate: false,
        providerMessageId: null,
      };
    }
  }
}
