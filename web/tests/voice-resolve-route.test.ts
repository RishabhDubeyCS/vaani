import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const mocks = vi.hoisted(() => ({
  requireOrgContext: vi.fn(),
  extractTaskQueryIntent: vi.fn(),
  resolveVoiceTaskQuery: vi.fn(),
  getDb: vi.fn(),
}))

vi.mock("@/lib/auth/org-context", () => ({
  requireOrgContext: mocks.requireOrgContext,
}))

vi.mock("@/lib/voice/task-query-service", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/voice/task-query-service")
  >("@/lib/voice/task-query-service")
  return {
    ...actual,
    extractTaskQueryIntent: mocks.extractTaskQueryIntent,
  }
})

vi.mock("@/services/voice-task-query-service", () => ({
  resolveVoiceTaskQuery: mocks.resolveVoiceTaskQuery,
}))

vi.mock("@/lib/db/client", () => ({ getDb: mocks.getDb }))

import { POST } from "@/app/api/voice/resolve/route"
import { ApiError } from "@/lib/utils/api-error"
import { taskQueryRateLimiter } from "@/lib/voice/rate-limit"
import { TaskQueryExtractionError } from "@/lib/voice/task-query-service"

const ORG = {
  userId: "user_session",
  organizationId: "org_session",
  orgRole: "org:admin",
  orgSlug: "session-org",
}

const VALID_BODY = {
  transcript: "Find my React project",
  timeZone: "Asia/Kolkata",
}

const QUERY_INTENT = {
  intent: "FIND_TASK",
  taskReference: "React project",
  status: null,
  dueDate: null,
  clarificationRequired: false,
  clarificationQuestion: null,
  languageCode: "en-IN",
}

const RESOLUTION = {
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

function request(body: unknown): Request {
  return new Request("http://localhost/api/voice/resolve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  taskQueryRateLimiter.reset()
  mocks.requireOrgContext.mockResolvedValue(ORG)
  mocks.extractTaskQueryIntent.mockResolvedValue(QUERY_INTENT)
  mocks.resolveVoiceTaskQuery.mockResolvedValue(RESOLUTION)
})

describe("POST /api/voice/resolve auth and validation", () => {
  it("returns 401, 403, and 503 without calling AI or DB", async () => {
    for (const err of [
      new ApiError(401, "unauthorized", "Authentication required."),
      new ApiError(403, "organization_required", "An active organization is required."),
      new ApiError(503, "auth_not_configured", "Authentication is not configured."),
    ]) {
      mocks.requireOrgContext.mockRejectedValueOnce(err)
      const res = await POST(request(VALID_BODY))
      expect(res.status).toBe(err.status)
      await expect(res.json()).resolves.toMatchObject({
        error: { code: err.code },
      })
    }
    expect(mocks.extractTaskQueryIntent).not.toHaveBeenCalled()
    expect(mocks.resolveVoiceTaskQuery).not.toHaveBeenCalled()
  })

  it("rejects malformed JSON, oversized bodies, invalid timezone, and spoofed fields", async () => {
    const malformed = await POST(request("{bad"))
    expect(malformed.status).toBe(400)
    await expect(malformed.json()).resolves.toMatchObject({
      error: { code: "invalid_body" },
    })

    const huge = await POST(
      request({ ...VALID_BODY, transcript: "x".repeat(40_000) }),
    )
    expect(huge.status).toBe(413)
    await expect(huge.json()).resolves.toMatchObject({
      error: { code: "payload_too_large" },
    })

    const badZone = await POST(
      request({ ...VALID_BODY, timeZone: "Mars/Phobos" }),
    )
    expect(badZone.status).toBe(400)
    await expect(badZone.json()).resolves.toMatchObject({
      error: { code: "invalid_timezone" },
    })

    for (const extra of [
      { organizationId: "org_evil" },
      { createdBy: "user_evil" },
      { id: "c000000000000000000000009" },
      { referenceEpochMs: 123 },
    ]) {
      const res = await POST(request({ ...VALID_BODY, ...extra }))
      expect(res.status).toBe(400)
      await expect(res.json()).resolves.toMatchObject({
        error: { code: "invalid_input" },
      })
    }

    expect(mocks.extractTaskQueryIntent).not.toHaveBeenCalled()
    expect(mocks.resolveVoiceTaskQuery).not.toHaveBeenCalled()
  })

  it("enforces per-user/org rate limiting", async () => {
    for (let i = 0; i < 30; i += 1) {
      const res = await POST(request(VALID_BODY))
      expect(res.status).toBe(200)
    }
    const limited = await POST(request(VALID_BODY))
    expect(limited.status).toBe(429)
    await expect(limited.json()).resolves.toMatchObject({
      error: { code: "rate_limited" },
    })
  })
})

describe("POST /api/voice/resolve success and error handling", () => {
  it("resolves queries using server-derived org ID and returns { data }", async () => {
    const res = await POST(request(VALID_BODY))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ data: RESOLUTION })

    expect(mocks.extractTaskQueryIntent).toHaveBeenCalledWith(
      "Find my React project",
      expect.objectContaining({ timeZone: "Asia/Kolkata" }),
    )
    expect(mocks.resolveVoiceTaskQuery).toHaveBeenCalledWith(
      "org_session",
      QUERY_INTENT,
      "Asia/Kolkata",
    )
    expect(mocks.getDb).not.toHaveBeenCalled()
  })

  it("maps provider failures and collapses unexpected errors without leaking details", async () => {
    mocks.extractTaskQueryIntent.mockRejectedValueOnce(
      new TaskQueryExtractionError(
        "query_timeout",
        "AI service timed out.",
        504,
      ),
    )
    const timeout = await POST(request(VALID_BODY))
    expect(timeout.status).toBe(504)
    await expect(timeout.json()).resolves.toMatchObject({
      error: { code: "query_timeout" },
    })

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.resolveVoiceTaskQuery.mockRejectedValueOnce(
      new Error("FATAL: postgres://secret-db-password"),
    )
    const dbErr = await POST(request(VALID_BODY))
    expect(dbErr.status).toBe(500)
    const bodyText = await dbErr.text()
    expect(JSON.parse(bodyText)).toEqual({
      error: { code: "internal_error", message: "Internal server error." },
    })
    expect(bodyText).not.toContain("secret-db-password")
    errorSpy.mockRestore()
  })
})
