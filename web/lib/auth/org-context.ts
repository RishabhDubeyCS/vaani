import "server-only";

import { auth } from "@clerk/nextjs/server";

import { ApiError } from "@/lib/utils/api-error";

import { isClerkConfigured } from "./clerk-config";

export interface OrgContext {
  userId: string;
  organizationId: string;
  orgRole: string | null;
  orgSlug: string | null;
}

/**
 * Tenant context derived exclusively from the verified Clerk session.
 *
 * Security rules enforced here:
 * - `organizationId`/`orgRole` come from Clerk-signed session claims via
 *   `auth()` — never from request bodies, query params, or headers.
 * - Clerk only sets an active organization for actual members, so a
 *   non-null `orgId` in the session implies verified membership.
 * - Returns `null` when signed out, when no organization is active, or
 *   when Clerk itself is not configured.
 */
export async function getOrgContext(): Promise<OrgContext | null> {
  if (!isClerkConfigured()) {
    return null;
  }

  let session: Awaited<ReturnType<typeof auth>>;

  try {
    session = await auth();
  } catch {
    return null;
  }

  if (!session.userId || !session.orgId) {
    return null;
  }

  return {
    userId: session.userId,
    organizationId: session.orgId,
    orgRole: session.orgRole ?? null,
    orgSlug: session.orgSlug ?? null,
  };
}

/**
 * Like {@link getOrgContext} but throws safe `ApiError`s:
 * - 503 `auth_not_configured` — Clerk keys missing (server misconfiguration)
 * - 401 `unauthorized` — no signed-in user
 * - 403 `organization_required` — signed in but no active organization
 */
export async function requireOrgContext(): Promise<OrgContext> {
  if (!isClerkConfigured()) {
    throw new ApiError(
      503,
      "auth_not_configured",
      "Authentication is not configured.",
    );
  }

  const session = await auth();

  if (!session.userId) {
    throw new ApiError(401, "unauthorized", "Authentication required.");
  }

  if (!session.orgId) {
    throw new ApiError(
      403,
      "organization_required",
      "An active organization is required.",
    );
  }

  return {
    userId: session.userId,
    organizationId: session.orgId,
    orgRole: session.orgRole ?? null,
    orgSlug: session.orgSlug ?? null,
  };
}

/** Signed-in user ID (no organization required), or `null`. */
export async function getUserId(): Promise<string | null> {
  if (!isClerkConfigured()) {
    return null;
  }

  try {
    const session = await auth();
    return session.userId;
  } catch {
    return null;
  }
}
