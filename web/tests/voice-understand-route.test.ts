import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const mocks = vi.hoisted(() => ({
  requireOrgContext: vi.fn(),
  chatCompletion: vi.fn(),
  getDb: vi.fn(),
}))

vi.mock("@/lib/auth/org-context", () => ({
  requireOrgContext: mocks.requireOrgContext,
}))

vi.mock("@/lib/sarvam/client", () => {
  class SarvamConfigError extends Error {
    constructor() {
      super("SARVAM_API_KEY is not configured.")
      this.name = "SarvamConfigError"
    }
  }
  class SarvamEmptyResponseError extends Error {
    constructor() {
      super("Sarvam returned no assistant content.")
      this.name = "SarvamEmptyResponseError"
    }
  }
  return {
    chatCompletion: mocks.chatCompletion,
    SarvamConfigError,
    SarvamEmptyResponseError,
  }
})

vi.mock("@/lib/db/client", () => ({ getDb: mocks.getDb }))

import { POST } from "@/app/api/voice/understand/route"
import { ApiError } from "@/lib/utils/api-error"

const INTENT = {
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

function request(body: unknown): Request {
  return new Request("http://localhost/api/voice/understand", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}

const VALID_BODY = {
  transcript: "मुझे कल 10 बजे database का assignment complete करना है।",
  timeZone: "Asia/Kolkata",
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
  mocks.requireOrgContext.mockResolvedValue({
    userId: "user_session",
    organizationId: "org_session",
    orgRole: "org:admin",
    orgSlug: "session-org",
  })
  mocks.chatCompletion.mockResolvedValue(JSON.stringify(INTENT))
})

describe("POST /api/voice/understand auth", () => {
  it("returns 401 without a signed-in user and never calls the provider", async () => {
    mocks.requireOrgContext.mockRejectedValue(
      new ApiError(401, "unauthorized", "Authentication required."),
    )
    const res = await POST(request(VALID_BODY))
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "unauthorized" },
    })
    expect(mocks.chatCompletion).not.toHaveBeenCalled()
  })

  it("returns 403 without an active organization", async () => {
    mocks.requireOrgContext.mockRejectedValue(
      new ApiError(403, "organization_required", "An active organization is required."),
    )
    const res = await POST(request(VALID_BODY))
    expect(res.status).toBe(403)
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "organization_required" },
    })
    expect(mocks.chatCompletion).not.toHaveBeenCalled()
  })

  it("returns 503 when authentication is not configured", async () => {
    mocks.requireOrgContext.mockRejectedValue(
      new ApiError(503, "auth_not_configured", "Authentication is not configured."),
    )
    const res = await POST(request(VALID_BODY))
    expect(res.status).toBe(503)
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "auth_not_configured" },
    })
  })
})

describe("POST /api/voice/understand validation", () => {
  it("rejects malformed JSON and oversized bodies", async () => {
    const malformed = await POST(request("not-json"))
    expect(malformed.status).toBe(400)
    await expect(malformed.json()).resolves.toMatchObject({
      error: { code: "invalid_body" },
    })

    const huge = await POST(request({ ...VALID_BODY, transcript: "x".repeat(40_000) }))
    expect(huge.status).toBe(413)
    await expect(huge.json()).resolves.toMatchObject({
      error: { code: "payload_too_large" },
    })
    expect(mocks.chatCompletion).not.toHaveBeenCalled()
  })

  it("rejects missing, empty and oversized transcripts", async () => {
    for (const transcript of [undefined, "  ", "x".repeat(5001)]) {
      const res = await POST(request({ ...VALID_BODY, transcript }))
      expect(res.status).toBe(400)
      await expect(res.json()).resolves.toMatchObject({
        error: { code: "invalid_input" },
      })
    }
    expect(mocks.chatCompletion).not.toHaveBeenCalled()
  })

  it("rejects invalid timezones", async () => {
    for (const timeZone of [undefined, "Mars/Phobos", "+05:30", 123]) {
      const res = await POST(request({ ...VALID_BODY, timeZone }))
      expect(res.status).toBe(400)
      await expect(res.json()).resolves.toMatchObject({
        error: { code: "invalid_timezone" },
      })
    }
    expect(mocks.chatCompletion).not.toHaveBeenCalled()
  })
})

describe("POST /api/voice/understand success and provider failures", () => {
  it("uses the server clock in the requested timezone and returns a validated intent", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.parse("2026-12-24T18:30:00.000Z"))
    const res = await POST(request(VALID_BODY))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ data: INTENT })

    const messages = mocks.chatCompletion.mock.calls[0]![0]
    expect(messages[1].content).toContain("Current local date: 2026-12-25")
    expect(messages[1].content).toContain("Current local time (24-hour): 00:00")
    expect(mocks.getDb).not.toHaveBeenCalled()
  })

  it("maps provider and output failures without leaking raw provider detail", async () => {
    mocks.chatCompletion.mockResolvedValueOnce("{ broken json")
    const badJson = await POST(request(VALID_BODY))
    expect(badJson.status).toBe(502)
    await expect(badJson.json()).resolves.toMatchObject({
      error: { code: "intent_invalid_json" },
    })

    mocks.chatCompletion.mockResolvedValueOnce(
      JSON.stringify({ ...INTENT, priority: "urgent" }),
    )
    const badOutput = await POST(request(VALID_BODY))
    expect(badOutput.status).toBe(502)
    await expect(badOutput.json()).resolves.toMatchObject({
      error: { code: "intent_invalid_output" },
    })

    mocks.chatCompletion.mockRejectedValueOnce(new Error("SECRET_PROVIDER_DETAIL"))
    const generic = await POST(request(VALID_BODY))
    expect(generic.status).toBe(502)
    expect(await generic.text()).not.toContain("SECRET_PROVIDER_DETAIL")
    expect(mocks.getDb).not.toHaveBeenCalled()
  })
})
