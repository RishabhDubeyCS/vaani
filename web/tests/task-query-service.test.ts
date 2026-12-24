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

import { buildTimeContext } from "@/lib/voice/intent-contract"
import {
  TaskQueryExtractionError,
  extractTaskQueryIntent,
} from "@/lib/voice/task-query-service"

const TIME = buildTimeContext("Asia/Kolkata", Date.parse("2026-12-24T18:30:00.000Z"))
const DECEMBER_24 = buildTimeContext(
  "Asia/Kolkata",
  Date.parse("2026-12-24T12:00:00.000Z"),
)

beforeEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe("extractTaskQueryIntent", () => {
  it("supports English, Hindi, and Hinglish task searches with server clock context", async () => {
    const english = {
      intent: "FIND_TASK",
      taskReference: "React project",
      status: null,
      dueDate: null,
      clarificationRequired: false,
      clarificationQuestion: null,
      languageCode: "en-IN",
    }
    mocks.chatCompletion.mockResolvedValueOnce(JSON.stringify(english))
    expect(await extractTaskQueryIntent("Find my React project.", TIME)).toEqual(
      english,
    )

    const messages = mocks.chatCompletion.mock.calls[0]![0]
    expect(messages[1].content).toContain("2026-12-25")
    expect(messages[1].content).toContain("00:00")
    expect(messages[1].content).toContain("Asia/Kolkata")

    const hindi = {
      intent: "GET_TASK_DETAILS",
      taskReference: "डेटाबेस असाइनमेंट",
      status: null,
      dueDate: null,
      clarificationRequired: false,
      clarificationQuestion: null,
      languageCode: "hi-IN",
    }
    mocks.chatCompletion.mockResolvedValueOnce(JSON.stringify(hindi))
    expect(
      await extractTaskQueryIntent("मेरा डेटाबेस असाइनमेंट कब due है?", TIME),
    ).toEqual(hindi)

    const hinglish = {
      intent: "FIND_TASK",
      taskReference: "database assignment",
      status: null,
      dueDate: null,
      clarificationRequired: false,
      clarificationQuestion: null,
      languageCode: "hi-IN",
    }
    mocks.chatCompletion.mockResolvedValueOnce(`\`\`\`json\n${JSON.stringify(hinglish)}\n\`\`\``)
    expect(
      await extractTaskQueryIntent("Mera database assignment find karo.", TIME),
    ).toEqual(hinglish)
  })

  it("supports status-listing, relative-date, and ambiguous queries", async () => {
    const listPending = {
      intent: "LIST_TASKS",
      taskReference: null,
      status: "pending",
      dueDate: null,
      clarificationRequired: false,
      clarificationQuestion: null,
      languageCode: "en-IN",
    }
    mocks.chatCompletion.mockResolvedValueOnce(JSON.stringify(listPending))
    expect(await extractTaskQueryIntent("Show my pending tasks.", TIME)).toEqual(
      listPending,
    )

    const dueTomorrow = {
      intent: "LIST_TASKS",
      taskReference: null,
      status: null,
      dueDate: "2026-12-26",
      clarificationRequired: false,
      clarificationQuestion: null,
      languageCode: "en-IN",
    }
    mocks.chatCompletion.mockResolvedValueOnce(JSON.stringify(dueTomorrow))
    expect(
      await extractTaskQueryIntent("Which tasks are due tomorrow?", TIME),
    ).toEqual(dueTomorrow)

    const unclear = {
      intent: "UNCLEAR",
      taskReference: null,
      status: null,
      dueDate: null,
      clarificationRequired: true,
      clarificationQuestion: "Which task are you referring to?",
      languageCode: "en-IN",
    }
    mocks.chatCompletion.mockResolvedValueOnce(JSON.stringify(unclear))
    expect(await extractTaskQueryIntent("Find that thing.", TIME)).toEqual(unclear)
  })

  it("corrects a broad AI LIST_TASKS result when a Hindi query names a task", async () => {
    mocks.chatCompletion.mockResolvedValueOnce(
      JSON.stringify({
        intent: "LIST_TASKS",
        taskReference: null,
        status: null,
        dueDate: null,
        clarificationRequired: false,
        clarificationQuestion: null,
        languageCode: "hi-IN",
      }),
    )

    await expect(
      extractTaskQueryIntent("मुझे Java project दिखाना।", DECEMBER_24),
    ).resolves.toMatchObject({
      intent: "FIND_TASK",
      taskReference: "java project",
    })
  })

  it("corrects a Hinglish named assignment without changing an explicit list", async () => {
    mocks.chatCompletion.mockResolvedValueOnce(
      JSON.stringify({
        intent: "LIST_TASKS",
        taskReference: null,
        status: null,
        dueDate: null,
        clarificationRequired: false,
        clarificationQuestion: null,
        languageCode: "hi-IN",
      }),
    )

    await expect(
      extractTaskQueryIntent("Mera mathematics assignment dhundo.", DECEMBER_24),
    ).resolves.toMatchObject({
      intent: "FIND_TASK",
      taskReference: "mathematics assignment",
    })
  })

  it("keeps explicit collection requests as LIST_TASKS", async () => {
    const list = {
      intent: "LIST_TASKS",
      taskReference: null,
      status: null,
      dueDate: null,
      clarificationRequired: false,
      clarificationQuestion: null,
      languageCode: "en-IN",
    }
    mocks.chatCompletion.mockResolvedValueOnce(JSON.stringify(list))

    await expect(
      extractTaskQueryIntent("Show all my tasks.", DECEMBER_24),
    ).resolves.toEqual(list)
  })

  it("clarifies ambiguous Hindi kal without calling the model", async () => {
    const result = await extractTaskQueryIntent(
      "कल वाला assignment find करो।",
      DECEMBER_24,
    )

    expect(result).toMatchObject({
      intent: "UNCLEAR",
      clarificationRequired: true,
      clarificationQuestion: "आप किस दिन वाले assignment की बात कर रहे हैं?",
      languageCode: "hi-IN",
    })
    expect(result.dateClarification?.options).toEqual([
      expect.objectContaining({
        kind: "yesterday",
        date: "2026-12-23",
        label: "Yesterday — 23 December 2026",
      }),
      expect.objectContaining({
        kind: "tomorrow",
        date: "2026-12-25",
        label: "Tomorrow — 25 December 2026",
      }),
    ])
    expect(mocks.chatCompletion).not.toHaveBeenCalled()
  })

  it("keeps parson ambiguous but uses the correct two-day candidates", async () => {
    const result = await extractTaskQueryIntent(
      "परसों वाला assignment find करो।",
      DECEMBER_24,
    )

    expect(result.intent).toBe("UNCLEAR")
    expect(result.dateClarification?.options).toEqual([
      expect.objectContaining({
        kind: "day_before_yesterday",
        date: "2026-12-22",
        label: "Day before yesterday — 22 December 2026",
      }),
      expect.objectContaining({
        kind: "day_after_tomorrow",
        date: "2026-12-26",
        label: "Day after tomorrow — 26 December 2026",
      }),
    ])
    expect(mocks.chatCompletion).not.toHaveBeenCalled()
  })

  it("resolves unambiguous relative dates from the server timezone context", async () => {
    const find = {
      intent: "FIND_TASK",
      taskReference: "assignment",
      status: null,
      dueDate: null,
      clarificationRequired: false,
      clarificationQuestion: null,
      languageCode: "en-IN",
    }
    mocks.chatCompletion
      .mockResolvedValueOnce(JSON.stringify(find))
      .mockResolvedValueOnce(JSON.stringify(find))

    await expect(
      extractTaskQueryIntent("Find my assignment from yesterday.", DECEMBER_24),
    ).resolves.toMatchObject({ intent: "FIND_TASK", dueDate: "2026-12-23" })
    await expect(
      extractTaskQueryIntent("Find my assignment for tomorrow.", DECEMBER_24),
    ).resolves.toMatchObject({ intent: "FIND_TASK", dueDate: "2026-12-25" })
  })

  it("uses the requested timezone's local calendar date", async () => {
    const newYork = buildTimeContext(
      "America/New_York",
      Date.parse("2026-12-24T17:00:00.000Z"),
    )
    mocks.chatCompletion.mockResolvedValueOnce(
      JSON.stringify({
        intent: "LIST_TASKS",
        taskReference: null,
        status: null,
        dueDate: null,
        clarificationRequired: false,
        clarificationQuestion: null,
        languageCode: "en-US",
      }),
    )

    await expect(
      extractTaskQueryIntent("Which tasks are due tomorrow?", newYork),
    ).resolves.toMatchObject({ dueDate: "2026-12-25" })
    expect(mocks.chatCompletion.mock.calls[0]![0][1].content).toContain(
      "Timezone: America/New_York",
    )
  })

  it("applies an explicit date chosen from clarification even if the provider repeats UNCLEAR", async () => {
    mocks.chatCompletion.mockResolvedValueOnce(
      JSON.stringify({
        intent: "UNCLEAR",
        taskReference: null,
        status: null,
        dueDate: null,
        clarificationRequired: true,
        clarificationQuestion: "Which date?",
        languageCode: "hi-IN",
      }),
    )

    await expect(
      extractTaskQueryIntent(
        "कल वाला assignment find करो।\nUse due date 2026-12-23.",
        DECEMBER_24,
      ),
    ).resolves.toMatchObject({
      intent: "FIND_TASK",
      taskReference: "assignment",
      dueDate: "2026-12-23",
      clarificationRequired: false,
      clarificationQuestion: null,
    })
  })

  it("fails closed when a relative date has no valid server date context", async () => {
    const invalidContext = { ...DECEMBER_24, referenceDate: "not-a-date" }
    const result = await extractTaskQueryIntent(
      "Show my tasks due tomorrow.",
      invalidContext,
    )

    expect(result.intent).toBe("UNCLEAR")
    expect(result.dueDate).toBeNull()
    expect(result.clarificationRequired).toBe(true)
    expect(mocks.chatCompletion).not.toHaveBeenCalled()
  })

  it("rejects malformed JSON and invalid structured output (including AI-generated IDs)", async () => {
    mocks.chatCompletion.mockResolvedValueOnce("{ broken")
    await expect(extractTaskQueryIntent("test", TIME)).rejects.toMatchObject({
      code: "query_invalid_json",
      status: 502,
    })

    mocks.chatCompletion.mockResolvedValueOnce(
      JSON.stringify({
        intent: "FIND_TASK",
        taskReference: "React project",
        taskId: "c000000000000000000000001",
        status: null,
        dueDate: null,
        clarificationRequired: false,
        clarificationQuestion: null,
        languageCode: "en-IN",
      }),
    )
    await expect(extractTaskQueryIntent("test", TIME)).rejects.toBeInstanceOf(
      TaskQueryExtractionError,
    )
    mocks.chatCompletion.mockResolvedValueOnce(
      JSON.stringify({
        intent: "CREATE_TASK",
        taskReference: "React project",
        status: null,
        dueDate: null,
        clarificationRequired: false,
        clarificationQuestion: null,
        languageCode: "en-IN",
      }),
    )
    await expect(extractTaskQueryIntent("test", TIME)).rejects.toMatchObject({
      code: "query_invalid_output",
      status: 502,
    })
  })

  it("maps config error, empty response, and timeout safely", async () => {
    const { SarvamConfigError, SarvamEmptyResponseError } = await import(
      "@/lib/sarvam/client"
    )
    mocks.chatCompletion.mockRejectedValueOnce(new SarvamConfigError())
    await expect(extractTaskQueryIntent("test", TIME)).rejects.toMatchObject({
      code: "sarvam_not_configured",
      status: 503,
    })

    mocks.chatCompletion.mockRejectedValueOnce(new SarvamEmptyResponseError("length"))
    await expect(extractTaskQueryIntent("test", TIME)).rejects.toMatchObject({
      code: "sarvam_empty_response",
      status: 502,
    })

    vi.useFakeTimers()
    mocks.chatCompletion.mockImplementationOnce(
      () => new Promise<string>(() => undefined),
    )
    const pending = extractTaskQueryIntent("test", TIME)
    const assertion = expect(pending).rejects.toMatchObject({
      code: "query_timeout",
      status: 504,
    })
    await vi.advanceTimersByTimeAsync(60_000)
    await assertion
  })
})
