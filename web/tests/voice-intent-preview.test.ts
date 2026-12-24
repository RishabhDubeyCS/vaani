import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import { VoiceIntentPreview } from "@/components/voice-intent-preview"
import type { VoiceExecutionStatus } from "@/hooks/useVoiceExecution"
import type { TaskIntent } from "@/lib/voice/intent-contract"

const CREATE: TaskIntent = {
  intent: "CREATE_TASK",
  title: "Complete database assignment",
  description: null,
  dueDate: "2026-12-25",
  dueTime: "10:00",
  priority: "medium",
  languageCode: "hi-IN",
  clarificationRequired: false,
  clarificationQuestion: null,
}

const UNSUPPORTED: TaskIntent = {
  intent: "NOT_SUPPORTED",
  title: null,
  description: null,
  dueDate: null,
  dueTime: null,
  priority: "medium",
  languageCode: "en-IN",
  clarificationRequired: false,
  clarificationQuestion: null,
}

const UNCLEAR: TaskIntent = {
  ...CREATE,
  intent: "UNCLEAR",
  title: null,
  dueDate: null,
  dueTime: null,
  clarificationRequired: true,
  clarificationQuestion: "कौन सा काम करना है?",
}

function renderPreview(
  status: "idle" | "understanding" | "success" | "clarification_required" | "unsupported" | "error",
  intent: TaskIntent | null,
  error: { code: string; message: string } | null = null,
  extra: {
    executionStatus?: VoiceExecutionStatus
    executionTaskTitle?: string | null
    executionError?: { code: string; message: string } | null
    onConfirmCreate?: () => void
    onReset?: () => void
  } = {},
): string {
  return renderToStaticMarkup(
    createElement(VoiceIntentPreview, {
      status,
      intent,
      error,
      onEdit: vi.fn(),
      ...extra,
    }),
  )
}

describe("VoiceIntentPreview rendering", () => {
  it("renders an informative message and no task preview for NOT_SUPPORTED", () => {
    const html = renderPreview("unsupported", UNSUPPORTED)
    expect(html).toContain("This request is not supported yet.")
    expect(html).not.toContain("Vaani Understanding")
    expect(html).not.toContain("Task title")
    expect(html).not.toContain("Due date")
    expect(html).not.toContain("Priority")
    expect(html).not.toContain("Understanding your request...")
  })

  it("renders ShimmeringText only during understanding", () => {
    const loading = renderPreview("understanding", null)
    expect(loading).toContain("Understanding your request...")
    expect(loading).toContain("vaani-shimmering-text")
    expect(loading).not.toContain("Task title")

    expect(renderPreview("idle", null)).toBe("")
    expect(renderPreview("success", CREATE)).not.toContain(
      "Understanding your request...",
    )
    expect(renderPreview("unsupported", UNSUPPORTED)).not.toContain(
      "Understanding your request...",
    )
    expect(
      renderPreview("error", null, {
        code: "intent_invalid_output",
        message: "AI service returned an invalid structured result.",
      }),
    ).not.toContain("Understanding your request...")
  })

  it("renders editable fields for CREATE_TASK and clarification question for UNCLEAR", () => {
    const create = renderPreview("success", CREATE)
    expect(create).toContain("Vaani Understanding")
    expect(create).toContain("Task title")
    expect(create).toContain("Due date")
    expect(create).toContain("Priority")
    expect(create).toContain("hi-IN")

    const unclear = renderPreview("clarification_required", UNCLEAR)
    expect(unclear).toContain("कौन सा काम करना है?")
    expect(unclear).not.toContain("Task title")
  })

  it("renders safe error messages", () => {
    const html = renderPreview("error", null, {
      code: "ai_provider_failed",
      message: "AI service could not understand the request.",
    })
    expect(html).toContain("AI service could not understand the request.")
    expect(html).toContain('role="alert"')
  })
})

describe("VoiceIntentPreview task execution confirmation", () => {
  it("shows Confirm & Create Task only for CREATE_TASK previews", () => {
    const createHtml = renderPreview("success", CREATE, null, {
      onConfirmCreate: vi.fn(),
    })
    expect(createHtml).toContain("Confirm &amp; Create Task")

    const unsupportedHtml = renderPreview("unsupported", UNSUPPORTED, null, {
      onConfirmCreate: vi.fn(),
    })
    expect(unsupportedHtml).not.toContain("Confirm &amp; Create Task")

    const unclearHtml = renderPreview("clarification_required", UNCLEAR, null, {
      onConfirmCreate: vi.fn(),
    })
    expect(unclearHtml).not.toContain("Confirm &amp; Create Task")
  })

  it("disables confirmation and fields and shows ShimmeringText while executing", () => {
    const html = renderPreview("success", CREATE, null, {
      executionStatus: "executing",
      onConfirmCreate: vi.fn(),
    })
    expect(html).toContain("Creating task...")
    expect(html).toContain("vaani-shimmering-text")
    expect(html).toContain("Creating…")
    expect(html).toContain("disabled")
  })

  it("renders success confirmation even after the intent preview is cleared", () => {
    const html = renderPreview("idle", null, null, {
      executionStatus: "success",
      executionTaskTitle: "Complete database assignment",
      onReset: vi.fn(),
    })
    expect(html).toContain("Task created")
    expect(html).toContain("Complete database assignment")
    expect(html).toContain('href="/dashboard"')
    expect(html).toContain("New Recording")
    expect(html).not.toContain("Confirm &amp; Create Task")
    expect(html).not.toContain("Task title")
  })

  it("preserves the editable preview on error and allows retry for deterministic failures", () => {
    const html = renderPreview("success", { ...CREATE, title: "Edited title" }, null, {
      executionStatus: "error",
      executionError: {
        code: "invalid_input",
        message: "Please specify a date for the due time.",
      },
      onConfirmCreate: vi.fn(),
    })
    expect(html).toContain("Please specify a date for the due time.")
    expect(html).toContain('role="alert"')
    expect(html).toContain('value="Edited title"')
    expect(html).toContain("Confirm &amp; Create Task")
    expect(html).not.toContain("I checked my tasks")
  })

  it("guards against blind retry after uncertain network outcomes", () => {
    const html = renderPreview("success", CREATE, null, {
      executionStatus: "error",
      executionError: {
        code: "uncertain_outcome",
        message:
          "Could not confirm whether the task was created. Please check your tasks before trying again.",
      },
      onConfirmCreate: vi.fn(),
    })
    expect(html).toContain("Could not confirm whether the task was created.")
    expect(html).toContain('href="/dashboard"')
    expect(html).toContain("I checked my tasks — allow retry")
    expect(html).toMatch(/disabled[^>]*>Confirm &amp; Create Task/)
  })

  it("disables Confirm & Create Task when the edited title is blank", () => {
    const html = renderPreview("success", { ...CREATE, title: "   " }, null, {
      onConfirmCreate: vi.fn(),
    })
    expect(html).toMatch(/disabled[^>]*>Confirm &amp; Create Task/)
  })
})
