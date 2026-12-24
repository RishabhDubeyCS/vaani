import { cn } from "@/lib/utils"

export interface RecordingTimerProps {
  duration?: number // seconds
  className?: string
}

/**
 * RecordingTimer — displays recording duration as MM:SS.
 * Purely presentational, no browser API usage.
 */
export function RecordingTimer({
  duration = 0,
  className,
}: RecordingTimerProps) {
  const minutes = Math.floor(duration / 60)
  const seconds = duration % 60
  const formatted = `${minutes.toString().padStart(2, "0")}:${seconds
    .toString()
    .padStart(2, "0")}`

  return (
    <span
      className={cn("font-mono text-xs text-muted-foreground", className)}
      aria-label={`Recording duration ${formatted}`}
    >
      {formatted}
    </span>
  )
}
