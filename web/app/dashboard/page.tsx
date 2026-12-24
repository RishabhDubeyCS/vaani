import { OrganizationList } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { isClerkConfigured } from "@/lib/auth/clerk-config";
import { DashboardHeader } from "@/components/dashboard-header";
import { TaskManager } from "@/components/task-manager";

/**
 * Protected dashboard. Reads the user + active organization from the
 * verified Clerk session server-side (`auth()`), inside a Suspense
 * boundary (required with `cacheComponents` for request-data reads).
 * Users without an active organization are routed to Clerk's
 * organization picker/creator instead of touching org-owned data.
 */
async function DashboardContent() {
  if (!isClerkConfigured()) {
    return (
      <main className="min-h-screen bg-[#f5f4ef] px-8 py-10 text-[#191919]">
        <p className="max-w-lg leading-8 text-black/60">
          Authentication is not configured yet. Add the Clerk environment
          variables from <code>.env.example</code> to <code>.env.local</code>,
          then restart the dev server.
        </p>
      </main>
    );
  }

  const { userId, orgId, orgRole, orgSlug } = await auth();

  if (!userId) {
    redirect("/sign-in");
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-4xl bg-[#f5f4ef] px-8 py-10 text-[#191919]">
      <DashboardHeader />

      {!orgId ? (
        <section className="mt-16 flex flex-col items-center">
          <h1 className="text-3xl font-medium tracking-tight">
            Create or select your organization
          </h1>
          <p className="mt-4 max-w-md text-center leading-8 text-black/55">
            Vaani scopes every task to an organization. Create one or pick an
            existing membership to continue.
          </p>
          <div className="mt-8">
            <OrganizationList afterSelectOrganizationUrl="/dashboard" hidePersonal />
          </div>
        </section>
      ) : (
        <>
          <p className="mt-10 text-sm text-black/50">
            Organization: <span className="font-medium text-[#191919]">{orgSlug ?? orgId}</span>
            {orgRole ? (
              <>
                {" "}· Role: <span className="font-medium text-[#191919]">{orgRole}</span>
              </>
            ) : null}
          </p>
          {/* Keyed by org so switching organizations remounts and refetches
              instead of showing the previous organization's stale tasks. */}
          <TaskManager key={orgId} organizationId={orgId} />
        </>
      )}
    </main>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-[#f5f4ef] px-8 py-10 text-black/50">
          Loading…
        </main>
      }
    >
      <DashboardContent />
    </Suspense>
  );
}
