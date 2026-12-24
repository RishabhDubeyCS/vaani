import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { resolveTaskQuery } from "@/lib/voice/resolve-client"
import type { TaskQueryResolution } from "@/lib/voice/task-query-contract"

const RESULT: TaskQueryResolution = {
  intent: "FIND_TASK",
  resolution: "unique",
  searchCompleteness: "complete",
  tasks: [
    {
      id: "c000000000000000000000001",
      organizationId: "org_session",
      createdBy: "user_session",
      title: "React project",
      description: "",
      status: "pending",
      priority: "medium",
      dueDate: null,
      source: "voice",
      sourceTranscript: "Create React project",
      createdAt: "2026-12-24T10:00:00.000Z",
      updatedAt: "2026-12-24T10:00:00.000Z",
    },
  ],
  totalCount: 1,
  truncated: false,
  filters: {
    status: null,
    dueDate: null,
    taskReference: "React project",
  },
  languageCode: "en-IN",
  message: null,
  clarificationQuestion: null,
}

function response(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => response(200, { data: RESULT })))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("resolveTaskQuery", () => {
  it("posts the current transcript and timezone and returns the resolution", async () => {
    expect(await resolveTaskQuery("Find my React project", "Asia/Kolkata")).toEqual(
      RESULT,
    )
    const [url, init] = vi.mocked(fetch).mock.calls[0]!
    expect(url).toBe("/api/voice/resolve")
    expect(init?.method).toBe("POST")
    expect(JSON.parse(init?.body as string)).toEqual({
      transcript: "Find my React project",
      timeZone: "Asia/Kolkata",
    })
  })

  it("maps server error envelopes and invalid 2xx payloads safely", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      response(429, { error: { code: "rate_limited", message: "Slow down." } }),
    )
    await expect(resolveTaskQuery("test", "UTC")).rejects.toMatchObject({
      code: "rate_limited",
      message: "Slow down.",
      status: 429,
    })

    vi.mocked(fetch).mockResolvedValueOnce(response(200, { oops: true }))
    await expect(resolveTaskQuery("test", "UTC")).rejects.toMatchObject({
      code: "task_query_failed",
      status: 200,
    })
  })

  it("propagates external abort signals", async () => {
    const controller = new AbortController()
    vi.mocked(fetch).mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          )
        }),
    )
    const pending = resolveTaskQuery("test", "UTC", { signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toThrow("Aborted")
  })
})
