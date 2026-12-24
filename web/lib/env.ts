import { ApiError } from "@/lib/utils/api-error";

/**
 * Server-side environment validation. Values are read at call time (never
 * cached at module scope) and are never logged or returned to clients.
 *
 * Validation is deliberately per-service and lazy: each helper is called only
 * by the code that needs that service, so routes that never touch the
 * database or Sarvam never require those credentials (e.g. the landing page
 * and signed-out redirects work with no service keys at all). There is no
 * global startup validation that would couple unrelated services together.
 * Clerk keys are the one exception kept in `lib/auth/clerk-config.ts`,
 * because `proxy.ts` (edge runtime) imports that boolean check and must not
 * pull server-only helpers into its bundle.
 */

/** Neon pooled connection string used by the running application. */
export function requireDatabaseUrl(): string {
  const url = process.env.DATABASE_URL?.trim();

  if (!url) {
    throw new ApiError(503, "db_not_configured", "Database is not configured.");
  }

  return url;
}

/**
 * Sarvam API subscription key, or `null` when unset/blank. Optional by
 * design: callers that need Sarvam translate `null` into their own typed
 * configuration error (see `lib/sarvam/client.ts`); nothing else is forced
 * to require a Sarvam key.
 */
export function getSarvamApiKey(): string | null {
  const apiKey = process.env.SARVAM_API_KEY?.trim();
  return apiKey ? apiKey : null;
}
