import { parseRuntimeConfig, type AppMode } from "@/config/runtime";
import { checkDbHealth } from "@/db";

export interface HealthPayload {
  status: "ok" | "degraded";
  db: "ok" | "error";
  mode?: AppMode;
  timestamp: string;
}

export async function createHealthResponse(
  deps: {
    env?: Record<string, string | undefined>;
    checkDb?: () => Promise<{ ok: boolean }>;
  } = {},
): Promise<Response> {
  const timestamp = new Date().toISOString();
  const headers = {
    "Cache-Control": "no-store",
    "Content-Type": "application/json",
  };

  let mode: AppMode;
  let hasDatabaseUrl: boolean;

  try {
    const env = deps.env ?? process.env;
    const config = parseRuntimeConfig(env);
    mode = config.appMode;
    hasDatabaseUrl = Boolean(config.databaseUrl);
  } catch {
    const body: HealthPayload = {
      status: "degraded",
      db: "error",
      timestamp,
    };
    return Response.json(body, { status: 503, headers });
  }

  if (!hasDatabaseUrl) {
    const body: HealthPayload = {
      status: "degraded",
      db: "error",
      mode,
      timestamp,
    };
    return Response.json(body, { status: 503, headers });
  }

  let dbOk = false;
  try {
    const result = deps.checkDb
      ? await deps.checkDb()
      : await checkDbHealth({ env: deps.env });
    dbOk = result.ok === true;
  } catch {
    dbOk = false;
  }

  const body: HealthPayload = {
    status: dbOk ? "ok" : "degraded",
    db: dbOk ? "ok" : "error",
    mode,
    timestamp,
  };

  return Response.json(body, { status: dbOk ? 200 : 503, headers });
}
