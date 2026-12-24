"use client"

import { useRouter } from "next/navigation"
import { cn } from "@/lib/utils"
import type { TaskDTO } from "@/types/task"
import { VoiceButton } from "@/components/ui/voice-button"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Button } from "@/components/ui/button"
import { CustomWaveform } from "@/components/ui/waveform"
import { RecordingTimer } from "@/components/voice-timer"
import { VoiceStatus } from "@/components/voice-status"
import { TranscriptEditor } from "@/components/voice-transcript-editor"
import { VoiceIntentPreview } from "@/components/voice-intent-preview"
import { VoiceTaskResults } from "@/components/voice-task-results"
import { useVoiceRecorder } from "@/hooks/useVoiceRecorder"
import { useEditableTranscript } from "@/hooks/useEditableTranscript"
import { useVoiceUnderstanding } from "@/hooks/useVoiceUnderstanding"
import { useVoiceExecution } from "@/hooks/useVoiceExecution"
import { useVoiceTaskQuery } from "@/hooks/useVoiceTaskQuery"
import { Mic, X, RefreshCw, Sparkles, Search } from "lucide-react"

export interface VoiceWorkspaceProps {
  onTranscriptComplete?: (transcript: string) => void
  onTaskCreated?: (task: TaskDTO) => void
}

/**
 * VoiceWorkspace — composes the complete voice recording, transcription,
 * AI understanding and confirmed task-creation experience. Delegates audio
 * resource ownership to useVoiceRecorder and persistence to /api/voice/execute.
 *
 * Component tree:
 *   VoiceWorkspace
 *   ├── VoiceButton          (controlled UI shell, no audio ownership)
 *   ├── CustomWaveform       (canvas visualiser, no audio ownership)
 *   ├── RecordingTimer       (MM:SS display)
 *   ├── VoiceStatus          (state-based status label)
 *   ├── TranscriptEditor     (editable textarea)
 *   └── VoiceIntentPreview   (editable structured AI preview & confirmation)
 */
export function VoiceWorkspace({
  onTranscriptComplete,
  onTaskCreated,
}: VoiceWorkspaceProps = {}) {
  const router = useRouter()
  const {
    transcript,
    onChange: onTranscriptChange,
    setFromTranscription,
    clear: clearTranscript,
  } = useEditableTranscript()
  const understanding = useVoiceUnderstanding()
  const execution = useVoiceExecution()
  const taskQuery = useVoiceTaskQuery()

  const {
    state,
    duration,
    waveformData,
    stream,
    isMicActive,
    error,
    start,
    stop,
    cancel,
    reset,
  } = useVoiceRecorder({
    onTranscript: (result) => {
      taskQuery.clear()
      execution.clear()
      understanding.clear()
      setFromTranscription(result.transcript)
      onTranscriptComplete?.(result.transcript)
    },
  })

  const isRecording = state === "recording"
  const isProcessing = state === "processing"
  const isSuccess = state === "success"
  const isError = state === "error"
  const isIdle = state === "idle"
  const isExecuting = execution.status === "executing"
  const isSearching = taskQuery.status === "searching"

  const buttonState = isIdle
    ? "idle"
    : isRecording
      ? "recording"
      : isProcessing
        ? "processing"
        : isSuccess
          ? "success"
          : "error"

  const handleStart = async () => {
    taskQuery.clear()
    execution.clear()
    understanding.clear()
    clearTranscript()
    await start()
  }

  const handleStop = async () => {
    await stop()
  }

  const handleCancel = () => {
    taskQuery.clear()
    execution.clear()
    understanding.clear()
    cancel()
    clearTranscript()
  }

  const handleReset = () => {
    taskQuery.clear()
    execution.clear()
    understanding.clear()
    reset()
    clearTranscript()
  }

  const handleUnderstand = () => {
    if (!transcript || isExecuting || isSearching) return
    taskQuery.clear()
    execution.clear()
    void understanding.understand(transcript)
  }

  const handleFindTasks = () => {
    if (!transcript || isExecuting || isSearching) return
    execution.clear()
    understanding.clear()
    void taskQuery.resolve(transcript)
  }

  const handleDateClarification = (date: string) => {
    if (!transcript || isExecuting || isSearching) return
    execution.clear()
    understanding.clear()
    void taskQuery.resolve(`${transcript}\nUse due date ${date}.`)
  }

  const handleConfirmCreate = async () => {
    const intent = understanding.intent
    if (!intent || intent.intent !== "CREATE_TASK") return
    if (execution.status === "executing") return

    const sourceTranscript = (
      understanding.sourceTranscript ??
      transcript ??
      ""
    ).trim()
    if (!sourceTranscript) return

    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"

    const created = await execution.executeCreate({
      transcript: sourceTranscript,
      timeZone,
      title: (intent.title ?? "").trim(),
      description: intent.description,
      dueDate: intent.dueDate,
      dueTime: intent.dueTime,
      priority: intent.priority,
    })

    if (created) {
      understanding.clear()
      clearTranscript()
      onTaskCreated?.(created)
      router.refresh()
    }
  }

  const buttonLabel = isIdle
    ? "Start Recording"
    : isRecording
      ? "Stop Recording"
      : isProcessing
        ? "Transcribing…"
        : isSuccess
          ? "Record Again"
          : "Try Again"

  return (
    <div className="w-full max-w-2xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-medium tracking-tight">
          Voice Transcription
        </h1>
        <p className="text-sm text-muted-foreground">
          Record audio and transcribe it using Sarvam AI.
        </p>
      </div>

      {/* Status row */}
      <div className="flex items-center justify-between gap-4 px-4 py-3 rounded-lg border bg-muted/50">
        <VoiceStatus state={buttonState} error={error} />
        <div className="flex items-center gap-3">
          {isRecording && (
            <>
              <RecordingTimer duration={duration} />
              <Separator orientation="vertical" className="h-4" />
            </>
          )}
          <span className={cn("text-xs", isMicActive && "text-destructive")}>
            {isMicActive ? "Mic active" : "Mic idle"}
          </span>
        </div>
      </div>

      {/* Voice button + waveform */}
      <div className="flex flex-col items-center gap-4">
        <VoiceButton
          state={buttonState}
          onPress={isIdle || isError || isSuccess ? handleStart : handleStop}
          disabled={isProcessing}
          label={buttonLabel}
          stream={stream}
          waveformData={waveformData}
          icon={
            isIdle || isSuccess || isError ? (
              <Mic size={24} strokeWidth={2} />
            ) : (
              <X size={24} strokeWidth={2} />
            )
          }
        />

        {isRecording && (
          <Button variant="outline" size="sm" onClick={handleCancel}>
            <X size={14} /> Cancel
          </Button>
        )}

        {(isRecording || isProcessing) && (
          <CustomWaveform
            active={isRecording}
            data={waveformData}
            height={40}
            className="w-full max-w-md"
          />
        )}
      </div>

      {/* Error banner */}
      {isError && error && (
        <div className="rounded-lg border border-destructive bg-destructive/10 p-4 text-destructive text-sm">
          {error.message}
          <button
            onClick={handleReset}
            className="ml-2 text-xs underline text-destructive hover:opacity-70"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Transcript editor */}
      {transcript && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium">Transcript</h2>
            {isSuccess && (
              <Button variant="outline" size="sm" onClick={handleReset}>
                <RefreshCw size={14} /> New Recording
              </Button>
            )}
          </div>
          <TranscriptEditor
            value={transcript}
            onChange={onTranscriptChange}
            disabled={isProcessing || isExecuting || isSearching}
            className="w-full"
          />
          <p className="text-xs text-muted-foreground">
            {transcript.length} characters
          </p>
        </div>
      )}

      {/* Understand Request / Find Tasks + previews */}
      {(transcript || execution.status !== "idle" || taskQuery.status !== "idle") && (
        <div className="space-y-3">
          {transcript && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                onClick={handleUnderstand}
                disabled={
                  isRecording ||
                  isProcessing ||
                  isExecuting ||
                  isSearching ||
                  !transcript.trim() ||
                  understanding.status === "understanding"
                }
              >
                <Sparkles size={14} />
                {understanding.status === "understanding"
                  ? "Understanding…"
                  : "Understand Request"}
              </Button>
              <Button
                variant="outline"
                onClick={handleFindTasks}
                disabled={
                  isRecording ||
                  isProcessing ||
                  isExecuting ||
                  isSearching ||
                  !transcript.trim() ||
                  understanding.status === "understanding"
                }
              >
                <Search size={14} />
                {isSearching ? "Searching…" : "Find Tasks"}
              </Button>
            </div>
          )}
          <VoiceIntentPreview
            status={understanding.status}
            intent={understanding.intent}
            error={understanding.error}
            onEdit={understanding.updateIntent}
            executionStatus={execution.status}
            executionTaskTitle={execution.task?.title ?? null}
            executionError={execution.error}
            onConfirmCreate={() => void handleConfirmCreate()}
            onReset={handleReset}
          />
          <VoiceTaskResults
            status={taskQuery.status}
            result={taskQuery.result}
            selectedTask={taskQuery.selectedTask}
            error={taskQuery.error}
            onSelectTask={taskQuery.selectTask}
            onClarificationOption={handleDateClarification}
            onRetry={handleFindTasks}
          />
        </div>
      )}

      {/* Idle placeholder */}
      {!transcript && isIdle && !isRecording && !isProcessing && (
        <div className="h-32 rounded-lg border border-dashed bg-muted/50 flex items-center justify-center">
          <Skeleton className="w-1/2 h-8" />
          <Skeleton className="w-3/4 h-4 mt-2" />
        </div>
      )}
    </div>
  )
}
