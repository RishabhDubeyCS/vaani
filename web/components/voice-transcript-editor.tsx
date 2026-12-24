"use client"

import { useCallback } from "react"

import { cn } from "@/lib/utils"

export interface TranscriptEditorProps {
  value?: string
  onChange?: (value: string) => void
  placeholder?: string
  className?: string
  disabled?: boolean
}

/**
 * TranscriptEditor — editable native textarea for the transcript.
 * Fully controlled: the parent owns the value and receives onChange callbacks.
 * No shadcn dependency needed — keeps the dependency surface minimal.
 */
export function TranscriptEditor({
  value = "",
  onChange,
  placeholder = "Transcript will appear here...",
  className,
  disabled = false,
}: TranscriptEditorProps) {
  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      onChange?.(e.target.value)
    },
    [onChange],
  )

  return (
    <div className={cn("w-full", className)}>
      <textarea
        value={value}
        onChange={handleChange}
        placeholder={placeholder}
        disabled={disabled}
        className={cn(
          "w-full min-h-[120px] rounded-lg border border-input bg-background p-4 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring transition-colors disabled:bg-muted disabled:opacity-50",
          className,
        )}
        aria-label="Transcript editor"
        spellCheck={true}
      />
    </div>
  )
}
