"use client"

import { useCallback, useState } from "react"

export interface UseEditableTranscriptReturn {
  /** Current transcript text (null until a result arrives or the user edits). */
  transcript: string | null
  /** Connect to TranscriptEditor onChange. */
  onChange: (value: string) => void
  /** Replace with a newly completed transcription result. */
  setFromTranscription: (value: string) => void
  /** Clear the transcript when starting a new recording or resetting. */
  clear: () => void
}

export function useEditableTranscript(): UseEditableTranscriptReturn {
  const [transcript, setTranscript] = useState<string | null>(null)

  const onChange = useCallback((value: string) => {
    setTranscript(value)
  }, [])

  const setFromTranscription = useCallback((value: string) => {
    setTranscript(value)
  }, [])

  const clear = useCallback(() => {
    setTranscript(null)
  }, [])

  return { transcript, onChange, setFromTranscription, clear }
}
