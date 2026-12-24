import { OrganizationList } from "@clerk/nextjs"
import { auth } from "@clerk/nextjs/server"
import { redirect } from "next/navigation"
import { Suspense } from "react"

import { isClerkConfigured } from "@/lib/auth/clerk-config"
import { VoiceWorkspace } from "@/components/voice-workspace"

/**
 * Server-side content for /vaaniai — enforces Clerk authentication and
 * active organization, matching the dashboard page pattern
 * (app/dashboard/page.tsx).
 */
async function VoiceWorkspaceContent() {
  if (!isClerkConfigured()) {
    return (
      <main className="min-h-screen bg-[#f5f4ef] px-8 py-10 text-[#191919]">
        <p className="max-w-lg leading-8 text-black/60">
          Authentication is not configured yet. Add the Clerk environment
          variables from <code>.env.example</code> to <code>.env.local</code>,
          then restart the dev server.
        </p>
      </main>
    )
  }

  const { userId, orgId } = await auth()

  if (!userId) {
    redirect("/sign-in")
  }

  if (!orgId) {
    return (
      <main className="min-h-screen bg-[#f5f4ef] px-8 py-10 text-[#191919]">
        <section className="mt-16 flex flex-col items-center">
          <h1 className="text-3xl font-medium tracking-tight">
            Create or select your organization
          </h1>
          <p className="mt-4 max-w-md text-center leading-8 text-black/55">
            Vaani scopes every voice recording to an organization. Create one
            or pick an existing membership to continue.
          </p>
          <div className="mt-8">
            <OrganizationList afterSelectOrganizationUrl="/vaaniai" hidePersonal />
          </div>
        </section>
      </main>
    )
  }

  return (
    <main className="min-h-screen bg-[#f5f4ef] px-8 py-10 text-[#191919]">
      <VoiceWorkspace />
    </main>
  )
}

export default function VaaniaiPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-[#f5f4ef] px-8 py-10 text-black/50">
          Loading…
        </main>
      }
    >
      <VoiceWorkspaceContent />
    </Suspense>
  )
}
