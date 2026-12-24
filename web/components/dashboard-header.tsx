"use client";

import { OrganizationSwitcher, UserButton } from "@clerk/nextjs";

/**
 * Dashboard header: Clerk-managed organization switching/selection and the
 * signed-in user menu. Active-organization state lives in Clerk's session;
 * the server re-derives it via `auth()` on every request.
 */
export function DashboardHeader() {
  return (
    <header className="flex items-center justify-between gap-4">
      <span className="text-xl font-semibold tracking-tight text-[#191919]">
        vaaniAI
      </span>
      <div className="flex items-center gap-3">
        <OrganizationSwitcher
          hidePersonal
          afterSelectOrganizationUrl="/dashboard"
          afterCreateOrganizationUrl="/dashboard"
        />
        <UserButton />
      </div>
    </header>
  );
}
