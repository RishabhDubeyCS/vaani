/**
 * True only when both Clerk keys are present in the server environment.
 * Lets the app render a safe "not configured" state (and keeps
 * `next build` green) before real keys are added to `.env.local`.
 * `CLERK_SECRET_KEY` is read server-side only — never expose it to clients.
 */
export function isClerkConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim() &&
      process.env.CLERK_SECRET_KEY?.trim(),
  );
}
