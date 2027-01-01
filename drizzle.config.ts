import { defineConfig } from "drizzle-kit";

const fallbackLocalDatabaseUrl =
  "postgresql://yorkstead:yorkstead_local@localhost:5432/yorkstead_app";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  strict: true,
  verbose: true,
  dbCredentials: {
    url: process.env.DATABASE_URL?.trim() || fallbackLocalDatabaseUrl,
  },
});
