import type { TaskIntent } from "@/lib/voice/intent-contract"

/**
 * Browser-only client for POST /api/voice/understand.
 * Sends the edited transcript and the browser's IANA timezone; the server
 * generates the authoritative current date/time and validates all output.
 */

export interface UnderstandError {
  code: string
  message: string
  status?: number
}

const REQUEST_TIMEOUT_MS = 60 * 1000

export async function understandTranscript(
  transcript: string,
  timeZone: string,
  options: { signal?: AbortSignal } = {},
): Promise<TaskIntent> {
  const externalSignal = options.signal
  const controller = new AbortController()

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort()
    } else {
      externalSignal.addEventListener("abort", () => controller.abort(), {
        once: true,
      })
    }
  }

  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  try {
    const res = await fetch("/api/voice/understand", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ transcript, timeZone }),
      signal: controller.signal,
    })

    if (!res.ok) {
      let code = "understanding_failed"
      let message = "Could not understand the request."

      try {
        const body = await res.json()
        code = body.error?.code ?? code
        message = body.error?.message ?? message
      } catch {
        // Ignore parse errors — use safe defaults.
      }

      throw { code, message, status: res.status } as UnderstandError
    }

    const body = await res.json()
    return body.data as TaskIntent
  } finally {
    clearTimeout(timeout)
  }
}
