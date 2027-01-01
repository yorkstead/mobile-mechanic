import type { RuntimeConfig } from "@/config/runtime";
import type { AppDatabase } from "@/db";
import { DemoOutboxEmailProvider } from "./demo-outbox";
import { ResendEmailProvider, type ResendSendClient } from "./resend";
import { SmtpEmailProvider, type SmtpTransporterLike } from "./smtp";
import type { EmailProvider } from "./types";

export function createEmailProvider(params: {
  db: AppDatabase;
  runtimeConfig: RuntimeConfig;
  resendClient?: ResendSendClient;
  smtpTransporter?: SmtpTransporterLike;
}): EmailProvider {
  if (params.runtimeConfig.isDemoMode) {
    return new DemoOutboxEmailProvider(params.db);
  }
  if (params.runtimeConfig.emailProvider === "resend") {
    return new ResendEmailProvider({
      db: params.db,
      runtimeConfig: params.runtimeConfig,
      client: params.resendClient,
    });
  }
  return new SmtpEmailProvider({
    db: params.db,
    runtimeConfig: params.runtimeConfig,
    transporter: params.smtpTransporter,
  });
}

export * from "./types";
export { DemoOutboxEmailProvider } from "./demo-outbox";
export { ResendEmailProvider } from "./resend";
export { SmtpEmailProvider } from "./smtp";
