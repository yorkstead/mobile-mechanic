import { Pool as NeonPool } from "@neondatabase/serverless";
import { sql } from "drizzle-orm";
import {
  drizzle as drizzleNeon,
  type NeonDatabase,
} from "drizzle-orm/neon-serverless";
import {
  drizzle as drizzleNodePg,
  type NodePgDatabase,
} from "drizzle-orm/node-postgres";
import { Pool as PgPool } from "pg";
import { parseRuntimeConfig, type DbDriver } from "@/config/runtime";
import * as schema from "./schema";

export type AppDatabase =
  | NodePgDatabase<typeof schema>
  | NeonDatabase<typeof schema>;

export interface DbClientHandle {
  db: AppDatabase;
  dbDriver: DbDriver;
  ping: () => Promise<void>;
  close: () => Promise<void>;
}

const DEFAULT_HEALTH_TIMEOUT_MS = 3000;

export function createDbClient(config: {
  dbDriver: DbDriver;
  databaseUrl: string;
}): DbClientHandle {
  if (config.dbDriver === "neon") {
    const pool = new NeonPool({ connectionString: config.databaseUrl });
    const db = drizzleNeon(pool, { schema });
    return {
      db,
      dbDriver: "neon",
      ping: async () => {
        await db.execute(sql`SELECT 1`);
      },
      close: async () => {
        await pool.end();
      },
    };
  }

  const pool = new PgPool({ connectionString: config.databaseUrl });
  const db = drizzleNodePg(pool, { schema });
  return {
    db,
    dbDriver: "postgres",
    ping: async () => {
      await db.execute(sql`SELECT 1`);
    },
    close: async () => {
      await pool.end();
    },
  };
}

const globalForDb = globalThis as typeof globalThis & {
  __mobileMechanicDbHandle?: DbClientHandle;
  __mobileMechanicDbKey?: string;
};

function getOrCreateDbHandle(
  env: Record<string, string | undefined> = process.env,
): DbClientHandle {
  const config = parseRuntimeConfig(env, { requireDatabaseUrl: true });
  if (!config.databaseUrl) {
    throw new Error("DATABASE_URL is required to initialize database client.");
  }

  const isDefaultEnv = env === process.env;
  const cacheKey = `${config.dbDriver}:${config.databaseUrl}`;
  if (
    isDefaultEnv &&
    globalForDb.__mobileMechanicDbHandle &&
    globalForDb.__mobileMechanicDbKey === cacheKey
  ) {
    return globalForDb.__mobileMechanicDbHandle;
  }

  const handle = createDbClient({
    dbDriver: config.dbDriver,
    databaseUrl: config.databaseUrl,
  });

  if (isDefaultEnv) {
    globalForDb.__mobileMechanicDbHandle = handle;
    globalForDb.__mobileMechanicDbKey = cacheKey;
  }

  return handle;
}

export function getDb(
  env: Record<string, string | undefined> = process.env,
): AppDatabase {
  return getOrCreateDbHandle(env).db;
}

export async function closeDb(): Promise<void> {
  const handle = globalForDb.__mobileMechanicDbHandle;
  globalForDb.__mobileMechanicDbHandle = undefined;
  globalForDb.__mobileMechanicDbKey = undefined;
  if (handle) {
    await handle.close();
  }
}

export async function checkDbHealth(
  options: {
    env?: Record<string, string | undefined>;
    timeoutMs?: number;
  } = {},
): Promise<{ ok: boolean }> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
  const isDefaultEnv = !options.env || options.env === process.env;
  let transientHandle: DbClientHandle | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const handle = isDefaultEnv
      ? getOrCreateDbHandle(process.env)
      : (() => {
          const config = parseRuntimeConfig(options.env, {
            requireDatabaseUrl: true,
          });
          if (!config.databaseUrl) {
            return undefined;
          }
          transientHandle = createDbClient({
            dbDriver: config.dbDriver,
            databaseUrl: config.databaseUrl,
          });
          return transientHandle;
        })();

    if (!handle) {
      return { ok: false };
    }

    await Promise.race([
      handle.ping(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
      }),
    ]);

    return { ok: true };
  } catch {
    return { ok: false };
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
    if (transientHandle) {
      try {
        await transientHandle.close();
      } catch {
        // Never surface connection errors from health checks
      }
    }
  }
}
