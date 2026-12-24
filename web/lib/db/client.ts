import "server-only";

import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "@/generated/prisma/client";
import { requireDatabaseUrl } from "@/lib/env";

/**
 * Reusable server-side Prisma client (Neon PostgreSQL via the `pg` driver
 * adapter, Prisma ORM 7). Lazily constructed on first use so importing this
 * module never requires DATABASE_URL (keeps `next build`, generate, and
 * unit tests working before credentials are configured), and cached on
 * `globalThis` so dev hot-reloads reuse one pool instead of leaking pools.
 * Never import from client components (`server-only` guard above).
 */
const globalCache = globalThis as unknown as {
  __vaaniPrismaClient?: PrismaClient;
};

export type DbClient = PrismaClient;

export function getDb(): PrismaClient {
  if (globalCache.__vaaniPrismaClient) {
    return globalCache.__vaaniPrismaClient;
  }

  const connectionString = requireDatabaseUrl();
  const adapter = new PrismaPg({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  const client = new PrismaClient({ adapter });
  globalCache.__vaaniPrismaClient = client;
  return client;
}
