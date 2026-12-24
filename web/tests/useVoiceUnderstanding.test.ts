import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createHookHarness } from "./helpers/hook-harness"

const mocks = vi.hoisted(() => ({
  understandTranscript: vi.fn(),
}))

vi.mock("@/lib/voice/understand-client", () => ({
  understandTranscript: mocks.understandTranscript,
}))

import { useVoiceUnderstanding } from "@/hooks/useVoiceUnderstanding"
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

const UNCLEAR: TaskIntent = {
  ...CREATE,
  intent: "UNCLEAR",
  title: null,
  dueDate: null,
  dueTime: null,
  clarificationRequired: true,
  clarificationQuestion: "कौन सा काम करना है?",
}

const UNSUPPORTED: TaskIntent = {
  ...CREATE,
  intent: "NOT_SUPPORTED",
  title: null,
  dueDate: null,
  dueTime: null,
  languageCode: "en-IN",
}

async function flush() {
  await Promise.resolve()
  await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.understandTranscript.mockResolvedValue(CREATE)
})

afterEach(() => {
  vi.useRealTimers()
})

describe("useVoiceUnderstanding", () => {
  it("ignores empty transcripts and prevents duplicate submissions", async () => {
    const harness = createHookHarness(() => useVoiceUnderstanding())
    await harness.current.understand("   ")
    expect(mocks.understandTranscript).not.toHaveBeenCalled()
    expect(harness.current.status).toBe("idle")

    await Promise.all([
      harness.current.understand("कल assignment"),
      harness.current.understand("कल assignment"),
    ])
    await flush()
    expect(mocks.understandTranscript).toHaveBeenCalledTimes(1)
    expect(harness.current.status).toBe("success")
    expect(harness.current.intent).toEqual(CREATE)
    expect(harness.current.sourceTranscript).toBe("कल assignment")
    harness.unmount()
  })

  it("sends the currently edited transcript and browser timezone", async () => {
    const harness = createHookHarness(() => useVoiceUnderstanding())
    const pending = harness.current.understand("edited transcript")
    expect(harness.current.status).toBe("understanding")
    await pending

    expect(mocks.understandTranscript).toHaveBeenCalledWith(
      "edited transcript",
      Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
    harness.unmount()
  })

  it("supports preview edits and keeps them across rerenders", async () => {
    const harness = createHookHarness(() => useVoiceUnderstanding())
    await harness.current.understand("test")
    harness.current.updateIntent({ title: "Edited title", priority: "high" })
    harness.render()
    expect(harness.current.intent?.title).toBe("Edited title")
    expect(harness.current.intent?.priority).toBe("high")
    harness.unmount()
  })

  it("distinguishes clarification and unsupported results", async () => {
    const harness = createHookHarness(() => useVoiceUnderstanding())
    mocks.understandTranscript.mockResolvedValueOnce(UNCLEAR)
    await harness.current.understand("Kal wala kaam")
    expect(harness.current.status).toBe("clarification_required")
    expect(harness.current.intent?.clarificationQuestion).toBe("कौन सा काम करना है?")

    mocks.understandTranscript.mockResolvedValueOnce(UNSUPPORTED)
    await harness.current.understand("Delete my tasks")
    expect(harness.current.status).toBe("unsupported")
    expect(harness.current.intent?.title).toBeNull()
    harness.unmount()
  })

  it("displays errors safely", async () => {
    const harness = createHookHarness(() => useVoiceUnderstanding())
    mocks.understandTranscript.mockRejectedValue({
      code: "intent_timeout",
      message: "AI service timed out.",
    })
    await harness.current.understand("test")
    expect(harness.current.status).toBe("error")
    expect(harness.current.error).toEqual({
      code: "intent_timeout",
      message: "AI service timed out.",
    })
    harness.unmount()
  })

  it("aborts on clear and unmount and ignores stale responses", async () => {
    let resolveRequest!: (intent: TaskIntent) => void
    mocks.understandTranscript.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRequest = resolve
        }),
    )
    const harness = createHookHarness(() => useVoiceUnderstanding())
    const pending = harness.current.understand("test")
    const signal = mocks.understandTranscript.mock.calls[0]![2].signal as AbortSignal

    harness.current.clear()
    expect(signal.aborted).toBe(true)
    expect(harness.current.status).toBe("idle")
    expect(harness.current.intent).toBeNull()
    expect(harness.current.sourceTranscript).toBeNull()

    resolveRequest(CREATE)
    await pending
    await flush()
    expect(harness.current.status).toBe("idle")
    harness.unmount()

    const second = createHookHarness(() => useVoiceUnderstanding())
    const pending2 = second.current.understand("test")
    const signal2 = mocks.understandTranscript.mock.calls[1]![2].signal as AbortSignal
    second.unmount()
    expect(signal2.aborted).toBe(true)
    resolveRequest(CREATE)
    await pending2
    await flush()
  })
})
