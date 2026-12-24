"use client"

import { useCallback, useEffect, useRef, useState } from "react"

import type { TaskIntent } from "@/lib/voice/intent-contract"
import { understandTranscript } from "@/lib/voice/understand-client"

export type VoiceUnderstandingStatus =
  | "idle"
  | "understanding"
  | "success"
  | "clarification_required"
  | "unsupported"
  | "error"

export type EditableIntentFields = Partial<
  Pick<TaskIntent, "title" | "description" | "dueDate" | "dueTime" | "priority">
>

export interface UseVoiceUnderstandingReturn {
  status: VoiceUnderstandingStatus
  intent: TaskIntent | null
  sourceTranscript: string | null
  error: { code: string; message: string } | null
  understand: (transcript: string) => Promise<void>
  updateIntent: (patch: EditableIntentFields) => void
  clear: () => void
}

export function useVoiceUnderstanding(): UseVoiceUnderstandingReturn {
  const [status, setStatus] = useState<VoiceUnderstandingStatus>("idle")
  const statusRef = useRef<VoiceUnderstandingStatus>("idle")
  const [intent, setIntent] = useState<TaskIntent | null>(null)
  const [sourceTranscript, setSourceTranscript] = useState<string | null>(null)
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
    setIntent(null)
    setSourceTranscript(null)
    setError(null)
  }, [])

  const understand = useCallback(async (transcript: string) => {
    const trimmed = transcript.trim()
    if (!trimmed || statusRef.current === "understanding") return

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const sessionId = ++sessionRef.current
    statusRef.current = "understanding"
    setStatus("understanding")
    setIntent(null)
    setSourceTranscript(trimmed)
    setError(null)

    try {
      const timeZone =
        Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
      const result = await understandTranscript(trimmed, timeZone, {
        signal: controller.signal,
      })
      if (sessionRef.current !== sessionId) return

      const nextStatus: VoiceUnderstandingStatus =
        result.intent === "NOT_SUPPORTED"
          ? "unsupported"
          : result.intent === "UNCLEAR" || result.clarificationRequired
            ? "clarification_required"
            : "success"

      setIntent(result)
      statusRef.current = nextStatus
      setStatus(nextStatus)
    } catch (err) {
      if (sessionRef.current !== sessionId || controller.signal.aborted) return

      const failure = err as { code?: string; message?: string }
      setError({
        code: failure.code || "understanding_failed",
        message: failure.message || "Could not understand the request.",
      })
      setSourceTranscript(null)
      statusRef.current = "error"
      setStatus("error")
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
      }
    }
  }, [])

  const updateIntent = useCallback((patch: EditableIntentFields) => {
    setIntent((prev) => (prev ? { ...prev, ...patch } : prev))
  }, [])

  return {
    status,
    intent,
    sourceTranscript,
    error,
    understand,
    updateIntent,
    clear,
  }
}
