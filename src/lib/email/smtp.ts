import { and, eq } from "drizzle-orm";
import nodemailer from "nodemailer";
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

export interface SmtpTransporterLike {
  sendMail(payload: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html?: string;
  }): Promise<{ messageId?: string }>;
}

export class SmtpEmailProvider implements EmailProvider {
  readonly id = "smtp" as const;
  private readonly transporter?: SmtpTransporterLike;

  constructor(
    private readonly params: {
      db: AppDatabase;
      runtimeConfig: RuntimeConfig;
      transporter?: SmtpTransporterLike;
    },
  ) {
    if (params.runtimeConfig.isDemoMode) {
      throw new Error("SmtpEmailProvider is strictly forbidden in demo modes.");
    }
    this.transporter =
      params.transporter ??
      (params.runtimeConfig.smtpUrl
        ? (nodemailer.createTransport(
            params.runtimeConfig.smtpUrl,
          ) as unknown as SmtpTransporterLike)
        : undefined);
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    if (this.params.runtimeConfig.isDemoMode) {
      throw new Error("SmtpEmailProvider is strictly forbidden in demo modes.");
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
        provider: "smtp",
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
        provider: "smtp",
        status: existing.status === "failed" ? "failed" : "sent",
        duplicate: true,
        providerMessageId: existing.providerMessageId,
      };
    }

    const from = this.params.runtimeConfig.emailFrom;
    if (!this.transporter || !from) {
      await this.params.db
        .update(notificationOutbox)
        .set({
          status: "failed",
          errorMessage: "SMTP provider is not configured (missing SMTP_URL or EMAIL_FROM).",
        })
        .where(
          and(
            eq(notificationOutbox.id, queued.id),
            eq(notificationOutbox.tenantId, tenantId),
          ),
        );
      return {
        outboxId: queued.id,
        provider: "smtp",
        status: "failed",
        duplicate: false,
        providerMessageId: null,
      };
    }

    try {
      const response = await this.transporter.sendMail({
        from,
        to: parsed.to,
        subject: parsed.subject,
        text: parsed.text,
        html: parsed.html,
      });
      const messageId = response.messageId ?? null;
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
        provider: "smtp",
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
            err instanceof Error ? err.message.slice(0, 300) : "SMTP send failed.",
        })
        .where(
          and(
            eq(notificationOutbox.id, queued.id),
            eq(notificationOutbox.tenantId, tenantId),
          ),
        );
      return {
        outboxId: queued.id,
        provider: "smtp",
        status: "failed",
        duplicate: false,
        providerMessageId: null,
      };
    }
  }
}
