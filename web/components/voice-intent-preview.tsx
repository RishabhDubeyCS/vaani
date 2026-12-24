"use client"

import Link from "next/link"
import { useState } from "react"
import { Check, Sparkles } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { ShimmeringText } from "@/components/ui/shimmering-text"
import type { TaskIntent } from "@/lib/voice/intent-contract"
import type {
  EditableIntentFields,
  VoiceUnderstandingStatus,
} from "@/hooks/useVoiceUnderstanding"
import type { VoiceExecutionStatus } from "@/hooks/useVoiceExecution"

const PRIORITIES = ["low", "medium", "high"] as const

const FIELD_CLASS =
  "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"

export interface VoiceIntentPreviewProps {
  status: VoiceUnderstandingStatus
  intent: TaskIntent | null
  error: { code: string; message: string } | null
  onEdit: (patch: EditableIntentFields) => void
  executionStatus?: VoiceExecutionStatus
  executionTaskTitle?: string | null
  executionError?: { code: string; message: string } | null
  onConfirmCreate?: () => void
  onReset?: () => void
  className?: string
}

export function VoiceIntentPreview({
  status,
  intent,
  error,
  onEdit,
  executionStatus = "idle",
  executionTaskTitle,
  executionError,
  onConfirmCreate,
  onReset,
  className,
}: VoiceIntentPreviewProps) {
  const [acknowledgedError, setAcknowledgedError] = useState<{
    code: string
    message: string
  } | null>(null)

  if (status === "idle" && executionStatus === "idle") return null

  if (executionStatus === "success") {
    return (
      <section
        className={cn(
          "space-y-3 rounded-lg border bg-muted/30 p-4 text-sm",
          className,
        )}
        role="status"
        aria-live="polite"
        aria-label="Task created"
      >
        <div className="flex items-center gap-2 font-medium text-foreground">
          <Check size={16} aria-hidden="true" />
          <span>Task created</span>
        </div>
        {executionTaskTitle && (
          <p className="text-muted-foreground">{executionTaskTitle}</p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/dashboard"
            className="inline-flex h-8 items-center justify-center rounded-lg border border-border bg-background px-2.5 text-sm font-medium transition-all hover:bg-muted hover:text-foreground"
          >
            View tasks
          </Link>
          {onReset && (
            <Button type="button" variant="outline" onClick={onReset}>
              New Recording
            </Button>
          )}
        </div>
      </section>
    )
  }

  if (status === "understanding") {
    return (
      <div
        className={cn(
          "flex min-h-[56px] items-center gap-2 rounded-lg border bg-muted/50 px-4 py-3 text-sm",
          className,
        )}
        role="status"
        aria-live="polite"
      >
        <Sparkles
          size={14}
          className="shrink-0 animate-pulse text-muted-foreground"
          aria-hidden="true"
        />
        <ShimmeringText
          text="Understanding your request..."
          duration={1.8}
          repeatDelay={0.3}
          startOnView={false}
          className="text-sm font-medium"
        />
      </div>
    )
  }

  if (status === "error") {
    return (
      <div
        className={cn(
          "rounded-lg border border-destructive bg-destructive/10 p-4 text-sm text-destructive",
          className,
        )}
        role="alert"
      >
        {error?.message ?? "Could not understand the request."}
      </div>
    )
  }

  if (status === "unsupported") {
    return (
      <div
        className={cn(
          "rounded-lg border bg-muted/50 p-4 text-sm text-muted-foreground",
          className,
        )}
        role="status"
      >
        This request is not supported yet. Vaani can help you create tasks.
      </div>
    )
  }

  if (status === "clarification_required" && intent?.intent === "UNCLEAR") {
    return (
      <div
        className={cn(
          "space-y-2 rounded-lg border bg-muted/50 p-4 text-sm",
          className,
        )}
        role="status"
      >
        <p className="font-medium">Vaani needs a little more detail</p>
        <p className="text-muted-foreground">
          {intent.clarificationQuestion ?? "Could you be more specific?"}
        </p>
      </div>
    )
  }

  if (!intent) return null

  const isExecuting = executionStatus === "executing"
  const isCreateTask = intent.intent === "CREATE_TASK"
  const isUncertain =
    executionStatus === "error" && executionError?.code === "uncertain_outcome"
  const uncertainAcknowledged =
    isUncertain && acknowledgedError === executionError
  const hasTitle = (intent.title ?? "").trim().length > 0
  const canConfirm =
    isCreateTask &&
    !isExecuting &&
    hasTitle &&
    (!isUncertain || uncertainAcknowledged)

  return (
    <section
      className={cn("space-y-4 rounded-lg border bg-muted/30 p-4", className)}
      aria-label="Vaani Understanding"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium">Vaani Understanding</h2>
        <span className="rounded border bg-background px-2 py-0.5 text-xs text-muted-foreground">
          {intent.intent}
        </span>
      </div>

      {intent.clarificationRequired && intent.clarificationQuestion && (
        <div
          className="rounded-lg border bg-background p-3 text-sm text-muted-foreground"
          role="status"
        >
          {intent.clarificationQuestion}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs text-muted-foreground sm:col-span-2">
          Task title
          <input
            type="text"
            className={FIELD_CLASS}
            value={intent.title ?? ""}
            disabled={isExecuting}
            onChange={(event) => onEdit({ title: event.target.value })}
            aria-label="Task title"
          />
        </label>

        <label className="space-y-1 text-xs text-muted-foreground sm:col-span-2">
          Description
          <textarea
            className={cn(FIELD_CLASS, "min-h-[72px]")}
            value={intent.description ?? ""}
            disabled={isExecuting}
            onChange={(event) =>
              onEdit({
                description: event.target.value.length
                  ? event.target.value
                  : null,
              })
            }
            aria-label="Task description"
          />
        </label>

        <label className="space-y-1 text-xs text-muted-foreground">
          Due date
          <input
            type="date"
            className={FIELD_CLASS}
            value={intent.dueDate ?? ""}
            disabled={isExecuting}
            onChange={(event) =>
              onEdit({ dueDate: event.target.value || null })
            }
            aria-label="Due date"
          />
        </label>

        <label className="space-y-1 text-xs text-muted-foreground">
          Due time
          <input
            type="time"
            className={FIELD_CLASS}
            value={intent.dueTime ?? ""}
            disabled={isExecuting}
            onChange={(event) =>
              onEdit({ dueTime: event.target.value || null })
            }
            aria-label="Due time"
          />
        </label>

        <label className="space-y-1 text-xs text-muted-foreground">
          Priority
          <select
            className={FIELD_CLASS}
            value={intent.priority}
            disabled={isExecuting}
            onChange={(event) => {
              const priority = PRIORITIES.find(
                (candidate) => candidate === event.target.value,
              )
              if (priority) onEdit({ priority })
            }}
            aria-label="Priority"
          >
            {PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {priority}
              </option>
            ))}
          </select>
        </label>

        <div className="space-y-1 text-xs text-muted-foreground">
          Language
          <div
            className={cn(FIELD_CLASS, "flex items-center")}
            aria-label="Interpreted language"
          >
            {intent.languageCode ?? "Unknown"}
          </div>
        </div>
      </div>

      {isExecuting && (
        <div
          className="flex items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2 text-sm"
          role="status"
          aria-live="polite"
        >
          <ShimmeringText
            text="Creating task..."
            duration={1.8}
            repeatDelay={0.3}
            startOnView={false}
            className="text-sm font-medium"
          />
        </div>
      )}

      {executionStatus === "error" && executionError && (
        <div
          className="space-y-2 rounded-lg border border-destructive bg-destructive/10 p-3 text-sm text-destructive"
          role="alert"
        >
          <p>{executionError.message}</p>
          {isUncertain && (
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/dashboard"
                className="text-xs font-medium underline hover:opacity-80"
              >
                Check your tasks
              </Link>
              {!uncertainAcknowledged && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-foreground"
                  onClick={() => setAcknowledgedError(executionError)}
                >
                  I checked my tasks — allow retry
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {isCreateTask && onConfirmCreate && (
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button
            type="button"
            onClick={onConfirmCreate}
            disabled={!canConfirm}
          >
            {isExecuting
              ? "Creating…"
              : isUncertain && uncertainAcknowledged
                ? "Retry Create Task"
                : "Confirm & Create Task"}
          </Button>
        </div>
      )}
    </section>
  )
}
