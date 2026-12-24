"use client"

import { ArrowLeft, Calendar, Search } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { ShimmeringText } from "@/components/ui/shimmering-text"
import { Skeleton } from "@/components/ui/skeleton"
import {
  canSelectCandidate,
  type TaskQueryResolution,
} from "@/lib/voice/task-query-contract"
import type { VoiceTaskQueryStatus } from "@/hooks/useVoiceTaskQuery"
import type { TaskDTO } from "@/types/task"

export interface VoiceTaskResultsProps {
  status: VoiceTaskQueryStatus
  result: TaskQueryResolution | null
  selectedTask: TaskDTO | null
  error: { code: string; message: string } | null
  onSelectTask: (taskId: string | null) => void
  onClarificationOption?: (date: string) => void
  onRetry?: () => void
  className?: string
}

function formatDueDate(iso: string | null): string {
  if (!iso) return "No due date"
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return "Invalid date"
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date)
}

function formatStatus(status: TaskDTO["status"]): string {
  return status.replace("_", " ")
}

function SourceBadge({ source }: { source: TaskDTO["source"] }) {
  return (
    <span className="rounded border bg-background px-2 py-0.5 text-xs text-muted-foreground">
      {source}
    </span>
  )
}

function TaskDetailsCard({
  task,
  showBack,
  onBack,
  backLabel,
  className,
}: {
  task: TaskDTO
  showBack: boolean
  onBack: () => void
  backLabel: string
  className?: string
}) {
  return (
    <section
      className={cn("space-y-4 rounded-lg border bg-muted/30 p-4", className)}
      aria-label="Task details"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {showBack && (
            <Button type="button" variant="ghost" size="sm" onClick={onBack}>
              <ArrowLeft size={14} aria-hidden="true" />
              {backLabel}
            </Button>
          )}
          <h2 className="text-sm font-medium">Task Details</h2>
        </div>
        <SourceBadge source={task.source} />
      </div>

      <Separator />

      <div className="space-y-2">
        <p className="text-base font-medium text-foreground">{task.title}</p>
        {task.description ? (
          <p className="text-sm text-muted-foreground whitespace-pre-wrap">
            {task.description}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">No description</p>
        )}
      </div>

      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <div className="rounded-lg border bg-background px-3 py-2">
          <dt className="text-xs text-muted-foreground">Status</dt>
          <dd className="font-medium capitalize">{formatStatus(task.status)}</dd>
        </div>
        <div className="rounded-lg border bg-background px-3 py-2">
          <dt className="text-xs text-muted-foreground">Priority</dt>
          <dd className="font-medium capitalize">{task.priority}</dd>
        </div>
        <div className="rounded-lg border bg-background px-3 py-2">
          <dt className="flex items-center gap-1 text-xs text-muted-foreground">
            <Calendar size={12} aria-hidden="true" />
            Due date
          </dt>
          <dd className="font-medium">{formatDueDate(task.dueDate)}</dd>
        </div>
      </dl>
    </section>
  )
}

function TaskRowButton({
  task,
  onSelect,
  disabled = false,
  unverified = false,
}: {
  task: TaskDTO
  onSelect: () => void
  disabled?: boolean
  unverified?: boolean
}) {
  return (
    <button
      type="button"
      onClick={disabled ? undefined : onSelect}
      disabled={disabled}
      aria-disabled={disabled || undefined}
      className={cn(
        "flex w-full flex-col gap-1.5 rounded-lg border bg-background px-3 py-3 text-left transition-colors focus:outline-none focus:ring-2 focus:ring-ring",
        disabled
          ? "cursor-not-allowed opacity-75"
          : "hover:bg-muted/60",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-foreground">{task.title}</span>
        <div className="flex items-center gap-1.5">
          {unverified && (
            <span className="rounded border border-dashed bg-muted px-2 py-0.5 text-xs text-muted-foreground">
              Unverified
            </span>
          )}
          <SourceBadge source={task.source} />
        </div>
      </div>
      {task.description && (
        <p className="line-clamp-2 text-xs text-muted-foreground">
          {task.description}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="capitalize">{formatStatus(task.status)}</span>
        <span>·</span>
        <span className="capitalize">{task.priority} priority</span>
        <span>·</span>
        <span>{formatDueDate(task.dueDate)}</span>
      </div>
    </button>
  )
}

/**
 * Read-only task identification results panel. Reuses existing UI primitives
 * and never exposes update, complete, or delete actions.
 */
export function VoiceTaskResults({
  status,
  result,
  selectedTask,
  error,
  onSelectTask,
  onClarificationOption,
  onRetry,
  className,
}: VoiceTaskResultsProps) {
  if (status === "idle") return null

  if (status === "searching") {
    return (
      <section
        className={cn(
          "space-y-3 rounded-lg border bg-muted/50 px-4 py-3 text-sm",
          className,
        )}
        role="status"
        aria-live="polite"
      >
        <div className="flex items-center gap-2">
          <Search
            size={14}
            className="shrink-0 animate-pulse text-muted-foreground"
            aria-hidden="true"
          />
          <ShimmeringText
            text="Searching your tasks..."
            duration={1.8}
            repeatDelay={0.3}
            startOnView={false}
            className="text-sm font-medium"
          />
        </div>
        <div className="space-y-2">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      </section>
    )
  }

  if (status === "error") {
    return (
      <div
        className={cn(
          "space-y-3 rounded-lg border border-destructive bg-destructive/10 p-4 text-sm text-destructive",
          className,
        )}
        role="alert"
      >
        <p>{error?.message ?? "Could not search your tasks."}</p>
        {onRetry && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="text-foreground"
            onClick={onRetry}
          >
            Try Again
          </Button>
        )}
      </div>
    )
  }

  if (!result) return null

  if (result.resolution === "clarification_required") {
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
          {result.clarificationQuestion ?? "Which task would you like me to find?"}
        </p>
        {result.dateClarification && (
          <div className="flex flex-wrap gap-2 pt-1" aria-label="Date choices">
            {result.dateClarification.options.map((option) => (
              <Button
                key={`${option.kind}-${option.date}`}
                type="button"
                variant="outline"
                size="sm"
                disabled={!onClarificationOption}
                onClick={() => onClarificationOption?.(option.date)}
              >
                {option.label}
              </Button>
            ))}
          </div>
        )}
      </div>
    )
  }

  if (result.resolution === "not_supported") {
    return (
      <div
        className={cn(
          "rounded-lg border bg-muted/50 p-4 text-sm text-muted-foreground",
          className,
        )}
        role="status"
      >
        {result.message ??
          "Task search is read-only. Ask me to find, list, or check details of your tasks."}
      </div>
    )
  }

  if (result.resolution === "none") {
    return (
      <div
        className={cn(
          "space-y-1 rounded-lg border bg-muted/50 p-4 text-sm",
          className,
        )}
        role="status"
      >
        <p className="font-medium">No matching tasks found</p>
        <p className="text-muted-foreground">
          {result.message ?? "Try a different task name or filter."}
        </p>
      </div>
    )
  }

  if (
    result.resolution === "incomplete" ||
    (result.resolution === "unique" && result.searchCompleteness === "incomplete")
  ) {
    return (
      <section
        className={cn(
          "space-y-3 rounded-lg border bg-muted/50 p-4 text-sm",
          className,
        )}
        role="status"
        aria-label="Search incomplete"
      >
        <div className="space-y-1">
          <p className="font-medium text-foreground">
            Could not finish verifying matches
          </p>
          <p className="text-muted-foreground">
            {result.message ??
              "Could you provide a more specific task name or filter?"}
          </p>
        </div>

        {result.tasks.length > 0 && (
          <>
            <Separator />
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">
                Unverified possible match
              </p>
              {result.tasks.map((task) => (
                <TaskRowButton
                  key={task.id}
                  task={task}
                  onSelect={() => {}}
                  disabled
                  unverified
                />
              ))}
            </div>
          </>
        )}

        {onRetry && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              Search Again
            </Button>
          </div>
        )}
      </section>
    )
  }

  const isComplete = result.searchCompleteness === "complete"
  const selectionAllowed = canSelectCandidate(result)

  if (selectedTask && isComplete) {
    const canGoBack = selectionAllowed
    return (
      <TaskDetailsCard
        task={selectedTask}
        showBack={canGoBack}
        onBack={() => onSelectTask(null)}
        backLabel={
          result.resolution === "ambiguous" ? "Back to matches" : "Back to list"
        }
        className={className}
      />
    )
  }

  const isAmbiguous = result.resolution === "ambiguous"
  const heading = isAmbiguous
    ? "Multiple matching tasks"
    : "Matching tasks"

  return (
    <section
      className={cn("space-y-3 rounded-lg border bg-muted/30 p-4", className)}
      aria-label={heading}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{heading}</h2>
        <span className="text-xs text-muted-foreground">
          {result.tasks.length}
          {result.truncated ? "+" : ""} task
          {result.tasks.length === 1 ? "" : "s"}
        </span>
      </div>

      {isAmbiguous && (
        <p className="text-sm text-muted-foreground" role="status">
          {!isComplete
            ? result.message ??
              "Multiple tasks matched your request, and additional matches may exist. Narrow your search before selecting a task."
            : result.clarificationQuestion ??
              "Multiple tasks matched your request. Please choose one."}
        </p>
      )}

      {!isAmbiguous && result.message && (
        <p className="text-xs text-muted-foreground">{result.message}</p>
      )}

      {!selectionAllowed && (
        <p className="text-xs text-muted-foreground">
          These results are unverified because not all tasks were searched. Narrow your search to select a task.
        </p>
      )}

      <Separator />

      <ul className="space-y-2">
        {result.tasks.map((task) => (
          <li key={task.id}>
            <TaskRowButton
              task={task}
              onSelect={() => onSelectTask(task.id)}
              disabled={!selectionAllowed}
              unverified={!isComplete}
            />
          </li>
        ))}
      </ul>

      {!selectionAllowed && onRetry && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            Search Again
          </Button>
        </div>
      )}
    </section>
  )
}
