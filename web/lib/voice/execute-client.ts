import type { TaskPriority, TaskDTO } from "@/types/task"

/**
 * Browser-only client for POST /api/voice/execute.
 * Sends only confirmed, validated preview fields plus the original transcript
 * and browser IANA timezone. Identity and provenance are server-assigned.
 *
 * Limitation: no server-side idempotency key is stored yet because the
 * database schema is unchanged in Phase 3C.1. Uncertain network outcomes
 * (disconnects, timeouts, 502/504, malformed 2xx) are surfaced as
 * `uncertain_outcome` so callers do not blindly repeat a request that may
 * already have created a task.
 */

export interface CreateVoiceTaskRequest {
  operation: "CREATE_TASK"
  confirmed: true
  transcript: string
  timeZone: string
  title: string
  description: string | null
  dueDate: string | null
  dueTime: string | null
  priority: TaskPriority
}

export interface ExecuteError {
  code: string
  message: string
  status?: number
  uncertain?: boolean
}

const REQUEST_TIMEOUT_MS = 60 * 1000
const UNCERTAIN_MESSAGE =
  "Could not confirm whether the task was created. Please check your tasks before trying again."

function makeUncertainError(status?: number): ExecuteError {
  return {
    code: "uncertain_outcome",
    message: UNCERTAIN_MESSAGE,
    ...(status !== undefined ? { status } : {}),
    uncertain: true,
  }
}

function isTaskDTO(value: unknown): value is TaskDTO {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { id?: unknown }).id === "string" &&
    typeof (value as { title?: unknown }).title === "string"
  )
}

export async function executeVoiceCreateTask(
  request: CreateVoiceTaskRequest,
  options: { signal?: AbortSignal } = {},
): Promise<TaskDTO> {
  const externalSignal = options.signal
  const controller = new AbortController()
  let timedOut = false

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

  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, REQUEST_TIMEOUT_MS)

  try {
    let res: Response
    try {
      res = await fetch("/api/voice/execute", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(request),
        signal: controller.signal,
      })
    } catch (err) {
      if (externalSignal?.aborted && !timedOut) {
        throw err
      }
      throw makeUncertainError()
    }

    if (!res.ok) {
      if (res.status === 502 || res.status === 504) {
        throw makeUncertainError(res.status)
      }

      let code = "execution_failed"
      let message = "Could not complete that action."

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

      throw { code, message, status: res.status } as ExecuteError
    }

    let body: unknown
    try {
      body = (await res.json()) as unknown
    } catch {
      throw makeUncertainError(res.status)
    }

    if (
      typeof body !== "object" ||
      body === null ||
      !isTaskDTO((body as { data?: unknown }).data)
    ) {
      throw makeUncertainError(res.status)
    }

    return (body as { data: TaskDTO }).data
  } finally {
    externalSignal?.removeEventListener("abort", abortFromExternal)
    clearTimeout(timeout)
  }
}
