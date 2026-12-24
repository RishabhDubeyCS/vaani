import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { TaskIntent } from "@/lib/voice/intent-contract"
import { understandTranscript } from "@/lib/voice/understand-client"

const INTENT: TaskIntent = {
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

function response(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => response(200, { data: INTENT })))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("understandTranscript", () => {
  it("posts the edited transcript and browser timezone and returns the intent", async () => {
    expect(await understandTranscript("कल assignment", "Asia/Kolkata")).toEqual(
      INTENT,
    )
    const [url, init] = vi.mocked(fetch).mock.calls[0]!
    expect(url).toBe("/api/voice/understand")
    expect(init?.method).toBe("POST")
    expect(init?.headers).toEqual({ "content-type": "application/json" })
    expect(JSON.parse(init?.body as string)).toEqual({
      transcript: "कल assignment",
      timeZone: "Asia/Kolkata",
    })
  })

  it("maps server error envelopes", async () => {
    vi.mocked(fetch).mockResolvedValue(
      response(400, { error: { code: "invalid_timezone", message: "Bad zone" } }),
    )
    await expect(
      understandTranscript("test", "Mars/Phobos"),
    ).rejects.toMatchObject({ code: "invalid_timezone", message: "Bad zone", status: 400 })
  })

  it("propagates external abort signals", async () => {
    const controller = new AbortController()
    vi.mocked(fetch).mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          )
        }),
    )
    const pending = understandTranscript("test", "UTC", {
      signal: controller.signal,
    })
    controller.abort()
    await expect(pending).rejects.toThrow("Aborted")
    expect(vi.mocked(fetch).mock.calls[0]![1]?.signal?.aborted).toBe(true)
  })

  it("aborts after the 60-second timeout", async () => {
    vi.useFakeTimers()
    let fetchSignal: AbortSignal | null | undefined
    vi.mocked(fetch).mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          fetchSignal = init?.signal
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          )
        }),
    )
    const pending = understandTranscript("test", "UTC")
    const assertion = expect(pending).rejects.toThrow("Aborted")
    await vi.advanceTimersByTimeAsync(60_000)
    await assertion
    expect(fetchSignal?.aborted).toBe(true)
  })
})
