import type { TaskQueryResolution } from "@/lib/voice/task-query-contract"

/**
 * Browser-only client for POST /api/voice/resolve (read-only task search,
 * listing, and details). Never exposes secrets or accesses the database.
 */

export interface ResolveQueryError {
  code: string
  message: string
  status?: number
}

const REQUEST_TIMEOUT_MS = 60 * 1000

export async function resolveTaskQuery(
  transcript: string,
  timeZone: string,
  options: { signal?: AbortSignal } = {},
): Promise<TaskQueryResolution> {
  const externalSignal = options.signal
  const controller = new AbortController()

  const abortFromExternal = () => controller.abort()
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort()
    } else {
      externalSignal.addEventListener("abort", abortFromExternal, {
        once: true,
      })
    }
  }

  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  try {
    const res = await fetch("/api/voice/resolve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ transcript, timeZone }),
      signal: controller.signal,
    })

    if (!res.ok) {
      let code = "task_query_failed"
      let message = "Could not search your tasks."

      try {
        const body = (await res.json()) as {
          error?: { code?: unknown; message?: unknown }
        }
        if (typeof body.error?.code === "string" && body.error.code.length > 0) {
          code = body.error.code
        }
        if (
          typeof body.error?.message === "string" &&
          body.error.message.length > 0
        ) {
          message = body.error.message
        }
      } catch {
        // Ignore parse errors — use safe defaults.
      }

      throw { code, message, status: res.status } as ResolveQueryError
    }

    const body = (await res.json()) as { data?: TaskQueryResolution }
    if (!body?.data || typeof body.data !== "object") {
      throw {
        code: "task_query_failed",
        message: "Received an invalid response while searching tasks.",
        status: res.status,
      } as ResolveQueryError
    }

    return body.data
  } finally {
    externalSignal?.removeEventListener("abort", abortFromExternal)
    clearTimeout(timeout)
  }
}
