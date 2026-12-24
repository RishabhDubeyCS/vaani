// Prisma ORM 7 CLI configuration (see Prisma 7.10 docs).
// File name follows the Prisma 7.10 convention (`prisma7.config.ts`);
// the v7 CLI also discovers `prisma.config.ts`, but only one config is kept.
//
// Runtime queries use DATABASE_URL (Neon pooled). CLI/migration commands use
// DIRECT_URL (Neon direct, bypasses the pooler) and fall back to DATABASE_URL.
// process.env (not env()) is used so `prisma generate`/`prisma validate` work
// before credentials are configured; migrate/db commands that need a URL
// fail with Prisma's own missing-URL error in that case.
import { config } from "dotenv";
import { defineConfig } from "prisma/config";

// Next.js loads .env.local; Prisma CLI loads .env by default — load both for
// the CLI, with .env.local taking precedence (dotenv does not override).
config({ path: ".env.local" });
config();

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? "",
  },
});
