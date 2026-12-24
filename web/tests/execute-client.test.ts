import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  executeVoiceCreateTask,
  type CreateVoiceTaskRequest,
} from "@/lib/voice/execute-client"
import type { TaskDTO } from "@/types/task"

const REQUEST: CreateVoiceTaskRequest = {
  operation: "CREATE_TASK",
  confirmed: true,
  transcript: "Mujhe kal database assignment complete karna hai",
  timeZone: "Asia/Kolkata",
  title: "Complete database assignment",
  description: null,
  dueDate: "2026-12-25",
  dueTime: "10:00",
  priority: "medium",
}

const TASK: TaskDTO = {
  id: "c000000000000000000000001",
  organizationId: "org_session",
  createdBy: "user_session",
  title: "Complete database assignment",
  description: "",
  status: "pending",
  priority: "medium",
  dueDate: "2026-12-25T04:30:00.000Z",
  source: "voice",
  sourceTranscript: "Mujhe kal database assignment complete karna hai",
  createdAt: "2026-12-24T13:00:00.000Z",
  updatedAt: "2026-12-24T13:00:00.000Z",
}

function response(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => response(201, { data: TASK })))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("executeVoiceCreateTask", () => {
  it("posts the confirmed request payload and returns the created task", async () => {
    expect(await executeVoiceCreateTask(REQUEST)).toEqual(TASK)
    const [url, init] = vi.mocked(fetch).mock.calls[0]!
    expect(url).toBe("/api/voice/execute")
    expect(init?.method).toBe("POST")
    expect(init?.headers).toEqual({ "content-type": "application/json" })
    expect(JSON.parse(init?.body as string)).toEqual(REQUEST)
  })

  it("maps server error envelopes safely", async () => {
    vi.mocked(fetch).mockResolvedValue(
      response(400, {
        error: {
          code: "clarification_required",
          message: "Please specify a date for the due time.",
        },
      }),
    )
    await expect(executeVoiceCreateTask(REQUEST)).rejects.toMatchObject({
      code: "clarification_required",
      message: "Please specify a date for the due time.",
      status: 400,
    })
  })

  it("surfaces network failures, timeouts, 502/504, and malformed 2xx responses as uncertain_outcome", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("Failed to fetch"))
    await expect(executeVoiceCreateTask(REQUEST)).rejects.toMatchObject({
      code: "uncertain_outcome",
      uncertain: true,
    })

    vi.mocked(fetch).mockResolvedValueOnce(
      response(504, { error: { code: "gateway", message: "raw gateway" } }),
    )
    await expect(executeVoiceCreateTask(REQUEST)).rejects.toMatchObject({
      code: "uncertain_outcome",
      uncertain: true,
      status: 504,
    })

    vi.mocked(fetch).mockResolvedValueOnce(
      new Response("not-json", { status: 201 }),
    )
    await expect(executeVoiceCreateTask(REQUEST)).rejects.toMatchObject({
      code: "uncertain_outcome",
      uncertain: true,
    })

    vi.mocked(fetch).mockResolvedValueOnce(response(201, { data: {} }))
    await expect(executeVoiceCreateTask(REQUEST)).rejects.toMatchObject({
      code: "uncertain_outcome",
      uncertain: true,
    })
  })

  it("propagates external aborts and maps internal timeout to uncertain_outcome", async () => {
    const controller = new AbortController()
    vi.mocked(fetch).mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          )
        }),
    )
    const externalPending = executeVoiceCreateTask(REQUEST, {
      signal: controller.signal,
    })
    controller.abort()
    await expect(externalPending).rejects.toThrow("Aborted")

    vi.useFakeTimers()
    vi.mocked(fetch).mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          )
        }),
    )
    const timedPending = executeVoiceCreateTask(REQUEST)
    const assertion = expect(timedPending).rejects.toMatchObject({
      code: "uncertain_outcome",
      uncertain: true,
    })
    await vi.advanceTimersByTimeAsync(60_000)
    await assertion
  })
})
