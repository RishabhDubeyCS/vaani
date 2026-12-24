"use client"

import { useCallback, useEffect, useRef, useState } from "react"

import type { TaskDTO } from "@/types/task"
import {
  executeVoiceCreateTask,
  type CreateVoiceTaskRequest,
} from "@/lib/voice/execute-client"

export type VoiceExecutionStatus = "idle" | "executing" | "success" | "error"

export type VoiceCreateTaskPayload = Omit<
  CreateVoiceTaskRequest,
  "operation" | "confirmed"
>

/**
 * Single-flight execution hook for confirmed voice task creation.
 *
 * Guarantees:
 * - Synchronous single-flight guard (`statusRef`) prevents duplicate calls.
 * - AbortController + monotonic session ID discard stale responses on clear/unmount.
 * - Uncertain network outcomes surface `code: "uncertain_outcome"` and are never
 *   automatically retried.
 *
 * Limitation: because the database schema is unchanged in Phase 3C.1, there is
 * no persistent idempotency key to deduplicate a retry after an ambiguous drop.
 */
export interface UseVoiceExecutionReturn {
  status: VoiceExecutionStatus
  task: TaskDTO | null
  error: { code: string; message: string } | null
  executeCreate: (payload: VoiceCreateTaskPayload) => Promise<TaskDTO | null>
  clear: () => void
}

export function useVoiceExecution(): UseVoiceExecutionReturn {
  const [status, setStatus] = useState<VoiceExecutionStatus>("idle")
  const statusRef = useRef<VoiceExecutionStatus>("idle")
  const [task, setTask] = useState<TaskDTO | null>(null)
  const [error, setError] = useState<{ code: string; message: string } | null>(
    null,
  )
  const abortRef = useRef<AbortController | null>(null)
  const sessionRef = useRef(0)

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      abortRef.current = null
      sessionRef.current += 1
    }
  }, [])

  const clear = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    sessionRef.current += 1
    statusRef.current = "idle"
    setStatus("idle")
    setTask(null)
    setError(null)
  }, [])

  const executeCreate = useCallback(
    async (payload: VoiceCreateTaskPayload): Promise<TaskDTO | null> => {
      if (statusRef.current === "executing") return null

      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      const sessionId = ++sessionRef.current
      statusRef.current = "executing"
      setStatus("executing")
      setTask(null)
      setError(null)

      try {
        const created = await executeVoiceCreateTask(
          {
            operation: "CREATE_TASK",
            confirmed: true,
            ...payload,
          },
          { signal: controller.signal },
        )
        if (sessionRef.current !== sessionId) return null

        setTask(created)
        statusRef.current = "success"
        setStatus("success")
        return created
      } catch (err) {
        if (sessionRef.current !== sessionId) return null

        const failure = err as { code?: unknown; message?: unknown }
        const hasSafeCode =
          typeof failure?.code === "string" && failure.code.length > 0
        const hasSafeMessage =
          typeof failure?.message === "string" && failure.message.length > 0

        if (hasSafeCode) {
          setError({
            code: failure.code as string,
            message: hasSafeMessage
              ? (failure.message as string)
              : "Could not complete that action.",
          })
        } else {
          setError({
            code: "uncertain_outcome",
            message:
              "Could not confirm whether the task was created. Please check your tasks before trying again.",
          })
        }
        statusRef.current = "error"
        setStatus("error")
        return null
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null
        }
      }
    },
    [],
  )

  return { status, task, error, executeCreate, clear }
}
