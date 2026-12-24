import { beforeEach, describe, expect, it, vi } from "vitest"

import { createHookHarness } from "./helpers/hook-harness"

const mocks = vi.hoisted(() => ({
  resolveTaskQuery: vi.fn(),
}))

vi.mock("@/lib/voice/resolve-client", () => ({
  resolveTaskQuery: mocks.resolveTaskQuery,
}))

import { useVoiceTaskQuery } from "@/hooks/useVoiceTaskQuery"
import type { TaskQueryResolution } from "@/lib/voice/task-query-contract"
import type { TaskDTO } from "@/types/task"

const TASK_1: TaskDTO = {
  id: "c000000000000000000000001",
  organizationId: "org_a",
  createdBy: "user_a",
  title: "React project phase 1",
  description: "",
  status: "pending",
  priority: "medium",
  dueDate: null,
  source: "voice",
  sourceTranscript: null,
  createdAt: "2026-12-24T10:00:00.000Z",
  updatedAt: "2026-12-24T10:00:00.000Z",
}

const TASK_2: TaskDTO = {
  ...TASK_1,
  id: "c000000000000000000000002",
  title: "React project phase 2",
  priority: "high",
}

const UNIQUE: TaskQueryResolution = {
  intent: "FIND_TASK",
  resolution: "unique",
  searchCompleteness: "complete",
  tasks: [TASK_1],
  totalCount: 1,
  truncated: false,
  filters: { status: null, dueDate: null, taskReference: "phase 1" },
  languageCode: "en-IN",
  message: null,
  clarificationQuestion: null,
}

const AMBIGUOUS: TaskQueryResolution = {
  intent: "FIND_TASK",
  resolution: "ambiguous",
  searchCompleteness: "complete",
  tasks: [TASK_1, TASK_2],
  totalCount: 2,
  truncated: false,
  filters: { status: null, dueDate: null, taskReference: "React project" },
  languageCode: "en-IN",
  message: "Multiple tasks matched.",
  clarificationQuestion: "Which one?",
}

const INCOMPLETE: TaskQueryResolution = {
  intent: "FIND_TASK",
  resolution: "incomplete",
  searchCompleteness: "incomplete",
  tasks: [TASK_1],
  totalCount: 1,
  truncated: true,
  filters: { status: null, dueDate: null, taskReference: "React project" },
  languageCode: "en-IN",
  message: "I found a possible match, but I couldn't verify that it is the only matching task.",
  clarificationQuestion: "Could you provide a more specific task name?",
}

async function flush() {
  await Promise.resolve()
  await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.resolveTaskQuery.mockResolvedValue(UNIQUE)
})

describe("useVoiceTaskQuery", () => {
  it("prevents duplicate concurrent searches and auto-selects a unique match", async () => {
    const harness = createHookHarness(() => useVoiceTaskQuery())
    await harness.current.resolve("   ")
    expect(mocks.resolveTaskQuery).not.toHaveBeenCalled()

    await Promise.all([
      harness.current.resolve("Find phase 1"),
      harness.current.resolve("Find phase 1"),
    ])
    await flush()

    expect(mocks.resolveTaskQuery).toHaveBeenCalledTimes(1)
    expect(harness.current.status).toBe("success")
    expect(harness.current.selectedTask).toEqual(TASK_1)
    harness.unmount()
  })

  it("supports selecting a candidate from ambiguous matches and clearing selection", async () => {
    mocks.resolveTaskQuery.mockResolvedValueOnce(AMBIGUOUS)
    const harness = createHookHarness(() => useVoiceTaskQuery())
    await harness.current.resolve("Find React project")
    expect(harness.current.selectedTask).toBeNull()

    harness.current.selectTask(TASK_2.id)
    expect(harness.current.selectedTask).toEqual(TASK_2)

    harness.current.selectTask(null)
    expect(harness.current.selectedTask).toBeNull()
    harness.unmount()
  })

  it("never auto-selects or promotes an incomplete result to selectedTask", async () => {
    mocks.resolveTaskQuery.mockResolvedValueOnce(INCOMPLETE)
    const harness = createHookHarness(() => useVoiceTaskQuery())
    await harness.current.resolve("Find React project")
    expect(harness.current.result?.resolution).toBe("incomplete")
    expect(harness.current.selectedTask).toBeNull()

    harness.current.selectTask(TASK_1.id)
    expect(harness.current.selectedTask).toBeNull()

    // Incomplete `unique` response must never auto-select or accept manual selection.
    mocks.resolveTaskQuery.mockResolvedValueOnce({
      ...UNIQUE,
      searchCompleteness: "incomplete",
    })
    await harness.current.resolve("Find phase 1")
    expect(harness.current.selectedTask).toBeNull()
    harness.current.selectTask(TASK_1.id)
    expect(harness.current.selectedTask).toBeNull()

    // Incomplete `ambiguous` response must never allow candidate selection.
    mocks.resolveTaskQuery.mockResolvedValueOnce({
      ...AMBIGUOUS,
      searchCompleteness: "incomplete",
      truncated: true,
    })
    await harness.current.resolve("Find React")
    expect(harness.current.result?.resolution).toBe("ambiguous")
    expect(harness.current.result?.searchCompleteness).toBe("incomplete")
    expect(harness.current.selectedTask).toBeNull()
    harness.current.selectTask(TASK_1.id)
    harness.current.selectTask(TASK_2.id)
    expect(harness.current.selectedTask).toBeNull()
    harness.unmount()
  })

  it("clears a previously selected task when starting a new incomplete search or resetting", async () => {
    const harness = createHookHarness(() => useVoiceTaskQuery())

    // Start with a legitimate complete unique selection.
    mocks.resolveTaskQuery.mockResolvedValueOnce(UNIQUE)
    await harness.current.resolve("Find phase 1")
    expect(harness.current.selectedTask).toEqual(TASK_1)

    // Next search is incomplete ambiguous: previous selection must clear immediately and stay null.
    let resolveSecond!: (r: TaskQueryResolution) => void
    mocks.resolveTaskQuery.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSecond = resolve
        }),
    )
    const pending = harness.current.resolve("Find React project")
    expect(harness.current.status).toBe("searching")
    expect(harness.current.selectedTask).toBeNull()

    resolveSecond({
      ...AMBIGUOUS,
      searchCompleteness: "incomplete",
      truncated: true,
    })
    await pending
    expect(harness.current.selectedTask).toBeNull()
    harness.current.selectTask(TASK_2.id)
    expect(harness.current.selectedTask).toBeNull()

    // Reset clears selection even after a complete ambiguous selection.
    mocks.resolveTaskQuery.mockResolvedValueOnce(AMBIGUOUS)
    await harness.current.resolve("Find React project")
    harness.current.selectTask(TASK_2.id)
    expect(harness.current.selectedTask).toEqual(TASK_2)

    harness.current.clear()
    expect(harness.current.selectedTask).toBeNull()
    // Same-tick stale selectTask call must be rejected via resultRef.
    harness.current.selectTask(TASK_2.id)
    expect(harness.current.selectedTask).toBeNull()
    harness.unmount()
  })

  it("ignores an older async response so it cannot overwrite a newer incomplete result", async () => {
    let resolveOld!: (r: TaskQueryResolution) => void
    let resolveNew!: (r: TaskQueryResolution) => void

    mocks.resolveTaskQuery
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveNew = resolve
          }),
      )

    const harness = createHookHarness(() => useVoiceTaskQuery())
    const oldPending = harness.current.resolve("old query")
    harness.current.clear()

    const newPending = harness.current.resolve("new query")
    resolveNew({ ...AMBIGUOUS, searchCompleteness: "incomplete", truncated: true })
    await newPending

    resolveOld(UNIQUE)
    await oldPending
    await flush()

    expect(harness.current.result?.searchCompleteness).toBe("incomplete")
    expect(harness.current.result?.resolution).toBe("ambiguous")
    expect(harness.current.selectedTask).toBeNull()
    harness.unmount()
  })

  it("handles errors and supports retry", async () => {
    const harness = createHookHarness(() => useVoiceTaskQuery())
    mocks.resolveTaskQuery.mockRejectedValueOnce({
      code: "query_timeout",
      message: "AI service timed out.",
    })
    await harness.current.resolve("Find React project")
    expect(harness.current.status).toBe("error")
    expect(harness.current.error).toEqual({
      code: "query_timeout",
      message: "AI service timed out.",
    })

    await harness.current.resolve("Find React project")
    expect(harness.current.status).toBe("success")
    expect(harness.current.error).toBeNull()
    harness.unmount()
  })

  it("aborts and discards stale results on clear and unmount", async () => {
    let resolveFn!: (r: TaskQueryResolution) => void
    mocks.resolveTaskQuery.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFn = resolve
        }),
    )

    const harness = createHookHarness(() => useVoiceTaskQuery())
    const pending = harness.current.resolve("Find React project")
    const signal = mocks.resolveTaskQuery.mock.calls[0]![2].signal as AbortSignal

    harness.current.clear()
    expect(signal.aborted).toBe(true)
    expect(harness.current.status).toBe("idle")
    expect(harness.current.result).toBeNull()

    resolveFn(UNIQUE)
    await pending
    await flush()
    expect(harness.current.status).toBe("idle")
    harness.unmount()
  })
})
