import { closeDb, getDb } from "@/db";
import { parseRuntimeConfig } from "@/config/runtime";
import { bootstrapInitialOwner } from "@/lib/auth/bootstrap";

function parseArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token || !token.startsWith("--")) continue;
    const key = token.slice(2);
    if (key === "password") {
      throw new Error(
        "Refusing --password CLI flag (exposes secrets in shell history/process list). Pass BOOTSTRAP_OWNER_PASSWORD via environment or stdin.",
      );
    }
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      throw new Error(`Missing value for --${key}`);
    }
    args[key] = next;
    i += 1;
  }
  return args;
}

async function readPasswordFromStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8").trim();
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const runtimeConfig = parseRuntimeConfig(process.env, {
    requireDatabaseUrl: true,
  });

  const envPassword = process.env.BOOTSTRAP_OWNER_PASSWORD;
  const password =
    envPassword && envPassword.length > 0
      ? envPassword
      : process.stdin.isTTY
        ? ""
        : await readPasswordFromStdin();

  if (!password) {
    throw new Error(
      "Owner password required via BOOTSTRAP_OWNER_PASSWORD env var or piped stdin.",
    );
  }

  const result = await bootstrapInitialOwner({
    db: getDb(process.env),
    input: {
      email: args.email,
      name: args.name,
      password,
      businessName: args["business-name"] ?? runtimeConfig.branding.businessName,
      tenantSlug: args["tenant-slug"] ?? runtimeConfig.defaultTenantSlug,
    },
  });

  console.log(
    JSON.stringify({
      status: "ok",
      tenantId: result.tenantId,
      tenantSlug: result.tenantSlug,
      userId: result.userId,
      email: result.email,
      role: "owner",
    }),
  );
}

main()
  .catch((err: unknown) => {
    const message = err instanceof Error ? err.message : "Bootstrap failed.";
    console.error(message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
