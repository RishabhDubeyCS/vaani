import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const mocks = vi.hoisted(() => ({
  chatCompletion: vi.fn(),
}))

vi.mock("@/lib/sarvam/client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/sarvam/client")>(
    "@/lib/sarvam/client",
  )
  return { ...actual, chatCompletion: mocks.chatCompletion }
})

import { IntentExtractionError, extractTaskIntent } from "@/lib/voice/intent-service"
import { buildTimeContext } from "@/lib/voice/intent-contract"

const TIME = buildTimeContext("Asia/Kolkata", Date.parse("2026-12-24T18:30:00.000Z"))
const VALID = {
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

beforeEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe("extractTaskIntent", () => {
  it("calls chatCompletion with reference time context and returns validated JSON", async () => {
    mocks.chatCompletion.mockResolvedValue(JSON.stringify(VALID))
    const result = await extractTaskIntent("कल assignment", TIME)

    expect(result).toEqual(VALID)
    const messages = mocks.chatCompletion.mock.calls[0]![0]
    expect(messages).toHaveLength(2)
    expect(messages[0].role).toBe("system")
    expect(messages[1].content).toContain("2026-12-25")
    expect(messages[1].content).toContain("00:00")
    expect(messages[1].content).toContain("Asia/Kolkata")
    expect(messages[1].content).toContain("कल assignment")
  })

  it("accepts a fenced JSON object", async () => {
    mocks.chatCompletion.mockResolvedValue(`\`\`\`json\n${JSON.stringify(VALID)}\n\`\`\``)
    expect(await extractTaskIntent("test", TIME)).toEqual(VALID)
  })

  it("rejects malformed JSON without leaking provider output", async () => {
    mocks.chatCompletion.mockResolvedValue("{ not json")
    await expect(extractTaskIntent("test", TIME)).rejects.toMatchObject({
      code: "intent_invalid_json",
      status: 502,
    })
  })

  it("rejects empty model responses", async () => {
    const { SarvamEmptyResponseError } = await import("@/lib/sarvam/client")
    mocks.chatCompletion.mockRejectedValue(new SarvamEmptyResponseError("length"))
    await expect(extractTaskIntent("test", TIME)).rejects.toMatchObject({
      code: "sarvam_empty_response",
      status: 502,
    })
  })

  it("rejects invalid structured output", async () => {
    mocks.chatCompletion.mockResolvedValue(
      JSON.stringify({ ...VALID, priority: "urgent" }),
    )
    await expect(extractTaskIntent("test", TIME)).rejects.toBeInstanceOf(
      IntentExtractionError,
    )
    await expect(extractTaskIntent("test", TIME)).rejects.toMatchObject({
      code: "intent_invalid_output",
      status: 502,
    })
  })

  it("maps provider configuration failure and timeout", async () => {
    const { SarvamConfigError } = await import("@/lib/sarvam/client")
    mocks.chatCompletion.mockRejectedValue(new SarvamConfigError())
    await expect(extractTaskIntent("test", TIME)).rejects.toMatchObject({
      code: "sarvam_not_configured",
      status: 503,
    })

    mocks.chatCompletion.mockRejectedValue(
      Object.assign(new Error("request timed out"), { name: "TimeoutError" }),
    )
    await expect(extractTaskIntent("test", TIME)).rejects.toMatchObject({
      code: "intent_timeout",
      status: 504,
    })
  })

  it("maps ambiguous and unsupported requests safely", async () => {
    const unclear = {
      ...VALID,
      intent: "UNCLEAR",
      title: null,
      dueDate: null,
      dueTime: null,
      clarificationRequired: true,
      clarificationQuestion: "कौन सा काम करना है?",
    }
    mocks.chatCompletion.mockResolvedValueOnce(JSON.stringify(unclear))
    expect(await extractTaskIntent("Kal wala kaam", TIME)).toEqual(unclear)

    const unsupported = {
      ...VALID,
      intent: "NOT_SUPPORTED",
      title: null,
      dueDate: null,
      dueTime: null,
      languageCode: "en-IN",
      clarificationRequired: false,
      clarificationQuestion: null,
    }
    mocks.chatCompletion.mockResolvedValueOnce(JSON.stringify(unsupported))
    expect(await extractTaskIntent("Delete my tasks", TIME)).toEqual(unsupported)
  })

  it("enforces the service timeout", async () => {
    vi.useFakeTimers()
    mocks.chatCompletion.mockImplementation(
      () => new Promise<string>(() => undefined),
    )
    const pending = extractTaskIntent("test", TIME)
    const assertion = expect(pending).rejects.toMatchObject({
      code: "intent_timeout",
      status: 504,
    })
    await vi.advanceTimersByTimeAsync(60_000)
    await assertion
  })

  it("defines explicit unsupported few-shot examples and null-field rules in the prompt", async () => {
    mocks.chatCompletion.mockResolvedValueOnce(JSON.stringify(VALID))
    await extractTaskIntent("Delete all my complete task.", TIME)
    const systemPrompt = mocks.chatCompletion.mock.calls[0]![0][0].content as string
    for (const example of [
      "Delete all my completed tasks.",
      "Delete my tasks.",
      "Update my existing tasks.",
      "Show all my completed tasks.",
      "Cancel my existing task.",
      "Delete all my complete task.",
      "NEVER copy the requested action into",
      '"clarificationRequired": false',
    ]) {
      expect(systemPrompt).toContain(example)
    }
  })

  it("accepts valid English, Hindi and Hinglish NOT_SUPPORTED outputs", async () => {
    for (const languageCode of ["en-IN", "hi-IN"]) {
      const unsupported = {
        intent: "NOT_SUPPORTED",
        title: null,
        description: null,
        dueDate: null,
        dueTime: null,
        priority: "medium",
        languageCode,
        clarificationRequired: false,
        clarificationQuestion: null,
      }
      mocks.chatCompletion.mockResolvedValueOnce(JSON.stringify(unsupported))
      expect(await extractTaskIntent("Delete all my complete task.", TIME)).toEqual(
        unsupported,
      )
    }
  })

  it("rejects contradictory NOT_SUPPORTED output without weakening validation", async () => {
    mocks.chatCompletion.mockResolvedValueOnce(
      JSON.stringify({
        ...VALID,
        intent: "NOT_SUPPORTED",
        title: "Delete all my complete task",
      }),
    )
    await expect(
      extractTaskIntent("Delete all my complete task.", TIME),
    ).rejects.toMatchObject({
      code: "intent_invalid_output",
      status: 502,
    })
  })
})
