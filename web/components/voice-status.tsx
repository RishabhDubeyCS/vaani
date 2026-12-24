import { useMemo } from "react"

import { cn } from "@/lib/utils"

export interface VoiceStatusProps {
  state: "idle" | "recording" | "processing" | "success" | "error"
  error?: { message?: string } | null
  className?: string
}

/**
 * VoiceStatus — human-readable status label derived from recorder state.
 * Purely presentational.
 */
export function VoiceStatus({
  state,
  error,
  className,
}: VoiceStatusProps) {
  const label = useMemo(() => {
    switch (state) {
      case "idle":
        return "Ready to record"
      case "recording":
        return "Recording"
      case "processing":
        return "Transcribing"
      case "success":
        return "Transcription complete"
      case "error":
        return error?.message ?? "Error"
      default:
        return "Ready to record"
    }
  }, [state, error?.message])

  return (
    <span className={cn("text-sm text-muted-foreground", className)}>
      {label}
    </span>
  )
}
