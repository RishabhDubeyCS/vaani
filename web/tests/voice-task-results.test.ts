import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import { VoiceTaskResults } from "@/components/voice-task-results"
import type { TaskQueryResolution } from "@/lib/voice/task-query-contract"
import type { TaskDTO } from "@/types/task"

const TASK_1: TaskDTO = {
  id: "c000000000000000000000001",
  organizationId: "org_a",
  createdBy: "user_a",
  title: "Database assignment",
  description: "Finish ER diagram",
  status: "pending",
  priority: "high",
  dueDate: "2026-12-25T04:30:00.000Z",
  source: "voice",
  sourceTranscript: "Mera database assignment",
  createdAt: "2026-12-24T10:00:00.000Z",
  updatedAt: "2026-12-24T10:00:00.000Z",
}

const TASK_2: TaskDTO = {
  ...TASK_1,
  id: "c000000000000000000000002",
  title: "Database backup script",
  priority: "low",
  source: "manual",
  dueDate: null,
}

const BASE: TaskQueryResolution = {
  intent: "FIND_TASK",
  resolution: "unique",
  searchCompleteness: "complete",
  tasks: [TASK_1],
  totalCount: 1,
  truncated: false,
  filters: { status: null, dueDate: null, taskReference: "database" },
  languageCode: "en-IN",
  message: null,
  clarificationQuestion: null,
}

describe("VoiceTaskResults", () => {
  it("renders ShimmeringText and skeleton placeholders while searching", () => {
    const html = renderToStaticMarkup(
      createElement(VoiceTaskResults, {
        status: "searching",
        result: null,
        selectedTask: null,
        error: null,
        onSelectTask: vi.fn(),
      }),
    )
    expect(html).toContain("Searching your tasks...")
    expect(html).toContain("vaani-shimmering-text")
    expect(html).toContain('data-slot="skeleton"')
  })

  it("renders unique task details with no mutation controls", () => {
    const html = renderToStaticMarkup(
      createElement(VoiceTaskResults, {
        status: "success",
        result: BASE,
        selectedTask: TASK_1,
        error: null,
        onSelectTask: vi.fn(),
      }),
    )
    expect(html).toContain("Task Details")
    expect(html).toContain("Database assignment")
    expect(html).toContain("Finish ER diagram")
    expect(html).toContain("high")
    expect(html).toContain("voice")
    expect(html).not.toContain("Delete")
    expect(html).not.toContain("Mark done")
    expect(html).not.toContain("Update")
  })

  it("renders selectable candidates for ambiguous results", () => {
    const html = renderToStaticMarkup(
      createElement(VoiceTaskResults, {
        status: "success",
        result: { ...BASE, resolution: "ambiguous", tasks: [TASK_1, TASK_2], totalCount: 2, clarificationQuestion: "Which database task?" },
        selectedTask: null,
        error: null,
        onSelectTask: vi.fn(),
      }),
    )
    expect(html).toContain("Multiple matching tasks")
    expect(html).toContain("Which database task?")
    expect(html).toContain("Database assignment")
    expect(html).toContain("Database backup script")
    expect(html).toContain("manual")
    expect(html).toContain("voice")
  })

  it("renders empty, clarification, not_supported, and error states with retry", () => {
    const empty = renderToStaticMarkup(
      createElement(VoiceTaskResults, {
        status: "success",
        result: { ...BASE, resolution: "none", tasks: [], totalCount: 0, message: "No matching task was found." },
        selectedTask: null,
        error: null,
        onSelectTask: vi.fn(),
      }),
    )
    expect(empty).toContain("No matching tasks found")

    const unclear = renderToStaticMarkup(
      createElement(VoiceTaskResults, {
        status: "success",
        result: { ...BASE, intent: "UNCLEAR", resolution: "clarification_required", tasks: [], totalCount: 0, clarificationQuestion: "Which task?" },
        selectedTask: null,
        error: null,
        onSelectTask: vi.fn(),
      }),
    )
    expect(unclear).toContain("Which task?")

    const unsupported = renderToStaticMarkup(
      createElement(VoiceTaskResults, {
        status: "success",
        result: { ...BASE, intent: "NOT_SUPPORTED", resolution: "not_supported", tasks: [], totalCount: 0, message: "Task search is read-only." },
        selectedTask: null,
        error: null,
        onSelectTask: vi.fn(),
      }),
    )
    expect(unsupported).toContain("Task search is read-only.")

    const err = renderToStaticMarkup(
      createElement(VoiceTaskResults, {
        status: "error",
        result: null,
        selectedTask: null,
        error: { code: "query_timeout", message: "AI service timed out." },
        onSelectTask: vi.fn(),
        onRetry: vi.fn(),
      }),
    )
    expect(err).toContain("AI service timed out.")
    expect(err).toContain("Try Again")
    expect(err).toContain('role="alert"')
  })

  it("renders ambiguous date choices with absolute dates", () => {
    const html = renderToStaticMarkup(
      createElement(VoiceTaskResults, {
        status: "success",
        result: {
          ...BASE,
          intent: "UNCLEAR",
          resolution: "clarification_required",
          tasks: [],
          totalCount: 0,
          clarificationQuestion:
            "आप किस दिन वाले assignment की बात कर रहे हैं?",
          dateClarification: {
            options: [
              {
                kind: "yesterday",
                date: "2026-12-23",
                label: "Yesterday — 23 December 2026",
              },
              {
                kind: "tomorrow",
                date: "2026-12-25",
                label: "Tomorrow — 25 December 2026",
              },
            ],
          },
        },
        selectedTask: null,
        error: null,
        onSelectTask: vi.fn(),
        onClarificationOption: vi.fn(),
      }),
    )
    expect(html).toContain("आप किस दिन वाले assignment की बात कर रहे हैं?")
    expect(html).toContain("Yesterday — 23 December 2026")
    expect(html).toContain("Tomorrow — 25 December 2026")
  })

  it("renders incomplete results cautiously without presenting them as confirmed unique", () => {
    const withCandidate = renderToStaticMarkup(
      createElement(VoiceTaskResults, {
        status: "success",
        result: {
          ...BASE,
          resolution: "incomplete",
          searchCompleteness: "incomplete",
          truncated: true,
          message:
            "I found a possible match, but I couldn't verify that it is the only matching task. Could you provide a more specific task name?",
        },
        selectedTask: null,
        error: null,
        onSelectTask: vi.fn(),
        onRetry: vi.fn(),
      }),
    )
    expect(withCandidate).toContain("Could not finish verifying matches")
    expect(withCandidate).toContain("Unverified possible match")
    expect(withCandidate).toContain("Database assignment")
    expect(withCandidate).toContain("Search Again")
    expect(withCandidate).not.toContain("Task Details")
    expect(withCandidate).not.toContain("Delete")
    expect(withCandidate).not.toContain("Mark done")

    const noCandidate = renderToStaticMarkup(
      createElement(VoiceTaskResults, {
        status: "success",
        result: {
          ...BASE,
          resolution: "incomplete",
          searchCompleteness: "incomplete",
          tasks: [],
          totalCount: 0,
          truncated: true,
          message:
            "I couldn't finish searching all of your tasks, so I can't confirm whether a matching task exists.",
        },
        selectedTask: null,
        error: null,
        onSelectTask: vi.fn(),
        onRetry: vi.fn(),
      }),
    )
    expect(noCandidate).toContain("Could not finish verifying matches")
    expect(noCandidate).not.toContain("No matching tasks found")
    expect(noCandidate).not.toContain("Unverified possible match")
  })

  it("notes incomplete search, marks candidates Unverified, disables buttons, and blocks Task Details", () => {
    const html = renderToStaticMarkup(
      createElement(VoiceTaskResults, {
        status: "success",
        result: {
          ...BASE,
          resolution: "ambiguous",
          searchCompleteness: "incomplete",
          tasks: [TASK_1, TASK_2],
          totalCount: 2,
          truncated: true,
          message:
            "Multiple tasks matched your request, and additional matches may exist.",
        },
        // Even if a stale selectedTask is passed, Task Details must NOT render.
        selectedTask: TASK_1,
        error: null,
        onSelectTask: vi.fn(),
        onRetry: vi.fn(),
      }),
    )
    expect(html).toContain("Multiple matching tasks")
    expect(html).toContain("additional matches may exist")
    expect(html).toContain("2+ tasks")
    expect(html).toContain("Unverified")
    expect(html).toContain("disabled")
    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain("Search Again")
    expect(html).not.toContain("Task Details")
    expect(html).not.toContain("Delete")
    expect(html).not.toContain("Mark done")
    expect(html).not.toContain("Update")
  })

  it("keeps complete ambiguous candidates selectable without Unverified badge", () => {
    const html = renderToStaticMarkup(
      createElement(VoiceTaskResults, {
        status: "success",
        result: {
          ...BASE,
          resolution: "ambiguous",
          searchCompleteness: "complete",
          tasks: [TASK_1, TASK_2],
          totalCount: 2,
          clarificationQuestion: "Which database task?",
        },
        selectedTask: null,
        error: null,
        onSelectTask: vi.fn(),
      }),
    )
    expect(html).toContain("Multiple matching tasks")
    expect(html).not.toContain("Unverified")
    expect(html).not.toContain('aria-disabled="true"')
  })

  it("treats an incomplete unique response as unverified and never shows Task Details", () => {
    const html = renderToStaticMarkup(
      createElement(VoiceTaskResults, {
        status: "success",
        result: {
          ...BASE,
          resolution: "unique",
          searchCompleteness: "incomplete",
          truncated: true,
        },
        selectedTask: TASK_1,
        error: null,
        onSelectTask: vi.fn(),
        onRetry: vi.fn(),
      }),
    )
    expect(html).toContain("Could not finish verifying matches")
    expect(html).toContain("Unverified")
    expect(html).toContain('aria-disabled="true"')
    expect(html).not.toContain("Task Details")
  })
})
