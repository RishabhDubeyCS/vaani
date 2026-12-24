import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

import { isClerkConfigured } from "./lib/auth/clerk-config";

/**
 * Protected URL prefixes for the early signed-out UX optimization below.
 * Public by omission: `/`, `/sign-in(.*)`, `/sign-up(.*)` are never matched.
 *
 * NOTE (Clerk migration): `createRouteMatcher()` is deprecated in
 * @clerk/nextjs v7 in favor of resource-based auth checks — path matching
 * in middleware can diverge from how Next.js resolves routes. The real
 * enforcement therefore lives in each resource, NOT here:
 * - Dashboard page: `auth()` check + redirect (app/dashboard/page.tsx)
 * - Task APIs: `requireOrgContext()` — 401/403 JSON (lib/auth/org-context.ts)
 * - `/api/test`: authenticated-user check (app/api/test/route.ts)
 * - Future `/api/voice/*` routes MUST add the same server-side check
 *   when created (Stage 2); the prefix below only preserves UX.
 * This proxy block is a performance/UX shortcut (immediate 307 / JSON 401)
 * that is safe to delete without exposing anything.
 */
const PROTECTED_PREFIXES = [
  "/dashboard",
  "/api/tasks",
  "/api/test",
  "/api/voice",
] as const;

function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

const clerkProxy = clerkMiddleware(async (auth, request) => {
  const { pathname } = request.nextUrl;

  if (!isProtectedPath(pathname)) {
    return NextResponse.next();
  }

  const { userId } = await auth();

  if (userId) {
    return NextResponse.next();
  }

  // Return JSON 401 for API requests.
  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      {
        error: {
          code: "unauthorized",
          message: "Authentication required.",
        },
      },
      { status: 401 },
    );
  }

  // Redirect unauthenticated page requests to sign-in.
  const signInUrl = new URL("/sign-in", request.url);

  signInUrl.searchParams.set("redirect_url", pathname);

  return NextResponse.redirect(signInUrl);
});

// Fail safely when Clerk environment variables are not configured.
// Server-side route handlers must still enforce authentication.
export const proxy = isClerkConfigured()
  ? clerkProxy
  : () => NextResponse.next();

export const config = {
  matcher: [
    // Skip Next.js internals and static files.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",

    // Always run for Clerk and API routes.
    "/__clerk/:path*",
    "/(api|trpc)(.*)",
  ],
};
