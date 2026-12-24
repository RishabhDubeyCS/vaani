"use client"

import { useCallback, useEffect, useRef, useState } from "react"

import {
  canSelectCandidate,
  type TaskQueryResolution,
} from "@/lib/voice/task-query-contract"
import { resolveTaskQuery } from "@/lib/voice/resolve-client"
import type { TaskDTO } from "@/types/task"

export type VoiceTaskQueryStatus = "idle" | "searching" | "success" | "error"

export interface UseVoiceTaskQueryReturn {
  status: VoiceTaskQueryStatus
  result: TaskQueryResolution | null
  selectedTask: TaskDTO | null
  error: { code: string; message: string } | null
  resolve: (transcript: string) => Promise<void>
  selectTask: (taskId: string | null) => void
  clear: () => void
}

/**
 * Single-flight, read-only hook for natural-language task identification via
 * POST /api/voice/resolve. Aborts in-flight requests and discards stale
 * responses on clear/unmount.
 *
 * Selection safety:
 * - Uses `resultRef` alongside `sessionRef` and `statusRef` so same-tick rapid
 *   clicks cannot bypass guards before React re-renders.
 * - `selectedTask` is cleared on every new search, error, clear, and unmount.
 * - `selectedTask` may only be set when `searchCompleteness === "complete"`.
 */
export function useVoiceTaskQuery(): UseVoiceTaskQueryReturn {
  const [status, setStatus] = useState<VoiceTaskQueryStatus>("idle")
  const statusRef = useRef<VoiceTaskQueryStatus>("idle")
  const [result, setResult] = useState<TaskQueryResolution | null>(null)
  const resultRef = useRef<TaskQueryResolution | null>(null)
  const [selectedTask, setSelectedTask] = useState<TaskDTO | null>(null)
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
      statusRef.current = "idle"
      resultRef.current = null
    }
  }, [])

  const clear = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    sessionRef.current += 1
    statusRef.current = "idle"
    resultRef.current = null
    setStatus("idle")
    setResult(null)
    setSelectedTask(null)
    setError(null)
  }, [])

  const resolve = useCallback(async (transcript: string) => {
    const trimmed = transcript.trim()
    if (!trimmed || statusRef.current === "searching") return

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const sessionId = ++sessionRef.current
    statusRef.current = "searching"
    resultRef.current = null
    setStatus("searching")
    setResult(null)
    setSelectedTask(null)
    setError(null)

    try {
      const timeZone =
        Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
      const response = await resolveTaskQuery(trimmed, timeZone, {
        signal: controller.signal,
      })
      if (sessionRef.current !== sessionId) return

      resultRef.current = response
      setResult(response)
      if (
        response.searchCompleteness === "complete" &&
        response.resolution === "unique" &&
        response.tasks.length === 1
      ) {
        setSelectedTask(response.tasks[0]!)
      } else {
        setSelectedTask(null)
      }
      statusRef.current = "success"
      setStatus("success")
    } catch (err) {
      if (sessionRef.current !== sessionId || controller.signal.aborted) return

      resultRef.current = null
      setResult(null)
      setSelectedTask(null)
      const failure = err as { code?: unknown; message?: unknown }
      setError({
        code:
          typeof failure?.code === "string" && failure.code.length > 0
            ? failure.code
            : "task_query_failed",
        message:
          typeof failure?.message === "string" && failure.message.length > 0
            ? failure.message
            : "Could not search your tasks.",
      })
      statusRef.current = "error"
      setStatus("error")
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
      }
    }
  }, [])

  const selectTask = useCallback((taskId: string | null) => {
    const current = resultRef.current
    if (
      taskId === null ||
      statusRef.current !== "success" ||
      !canSelectCandidate(current)
    ) {
      setSelectedTask(null)
      return
    }
    const match = current!.tasks.find((task) => task.id === taskId) ?? null
    setSelectedTask(match)
  }, [])

  return { status, result, selectedTask, error, resolve, selectTask, clear }
}
