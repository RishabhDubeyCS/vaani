import { SignUp } from "@clerk/nextjs";
import { connection } from "next/server";
import { Suspense } from "react";

import { isClerkConfigured } from "@/lib/auth/clerk-config";

/**
 * Optional catch-all (`[[...sign-up]]`) so Clerk's path-based routing can
 * render nested steps (email verification, etc.) under `/sign-up/*`
 * instead of 404ing. Mirrors the sign-in catch-all route.
 */
async function SignUpContent() {
  // Opt into per-request rendering so the configured/not-configured branch
  // is evaluated at runtime, not baked in at build time (cacheComponents).
  await connection();

  if (!isClerkConfigured()) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f5f4ef] px-8 py-10 text-[#191919]">
        <p className="max-w-md text-center leading-8 text-black/60">
          Authentication is not configured yet. Add the Clerk environment
          variables from <code>.env.example</code> to <code>.env.local</code>,
          then restart the dev server.
        </p>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f5f4ef] px-8 py-10">
      <SignUp
        routing="path"
        path="/sign-up"
        signInUrl="/sign-in"
        fallbackRedirectUrl="/dashboard"
      />
    </main>
  );
}

export default function SignUpPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-[#f5f4ef] px-8 py-10 text-black/50">
          Loading…
        </main>
      }
    >
      <SignUpContent />
    </Suspense>
  );
}
