import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const mocks = vi.hoisted(() => ({
  requireOrgContext: vi.fn(),
  createVoiceTask: vi.fn(),
  getDb: vi.fn(),
}))

vi.mock("@/lib/auth/org-context", () => ({
  requireOrgContext: mocks.requireOrgContext,
}))

vi.mock("@/services/task-service", () => ({
  createVoiceTask: mocks.createVoiceTask,
}))

vi.mock("@/lib/db/client", () => ({ getDb: mocks.getDb }))

import { POST } from "@/app/api/voice/execute/route"
import { ApiError } from "@/lib/utils/api-error"

const ORG = {
  userId: "user_session",
  organizationId: "org_session",
  orgRole: "org:admin",
  orgSlug: "session-org",
}

const VALID_BODY = {
  operation: "CREATE_TASK",
  confirmed: true,
  transcript: "Mujhe kal database assignment complete karna hai",
  timeZone: "Asia/Kolkata",
  title: "Complete database assignment",
  description: "",
  dueDate: "2026-12-25",
  dueTime: null,
  priority: "medium",
}

const CREATED_TASK = {
  id: "c000000000000000000000001",
  organizationId: "org_session",
  createdBy: "user_session",
  title: "Complete database assignment",
  description: "",
  status: "pending",
  priority: "medium",
  dueDate: "2026-12-24T18:30:00.000Z",
  source: "voice",
  sourceTranscript: "Mujhe kal database assignment complete karna hai",
  createdAt: "2026-12-24T13:00:00.000Z",
  updatedAt: "2026-12-24T13:00:00.000Z",
}

function request(body: unknown): Request {
  return new Request("http://localhost/api/voice/execute", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.requireOrgContext.mockResolvedValue(ORG)
  mocks.createVoiceTask.mockResolvedValue(CREATED_TASK)
})

describe("POST /api/voice/execute auth", () => {
  it("returns 401 when unauthenticated without writing", async () => {
    mocks.requireOrgContext.mockRejectedValue(
      new ApiError(401, "unauthorized", "Authentication required."),
    )
    const res = await POST(request(VALID_BODY))
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({
      error: { code: "unauthorized", message: "Authentication required." },
    })
    expect(mocks.createVoiceTask).not.toHaveBeenCalled()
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
    expect(mocks.createVoiceTask).not.toHaveBeenCalled()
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
    expect(mocks.createVoiceTask).not.toHaveBeenCalled()
  })
})

describe("POST /api/voice/execute validation and spoofing rejection", () => {
  it("requires explicit boolean confirmation", async () => {
    for (const confirmed of [undefined, false, "true", 1, null]) {
      const res = await POST(request({ ...VALID_BODY, confirmed }))
      expect(res.status).toBe(400)
      await expect(res.json()).resolves.toMatchObject({
        error: { code: "confirmation_required" },
      })
    }
    expect(mocks.createVoiceTask).not.toHaveBeenCalled()
  })

  it("rejects UPDATE_TASK, COMPLETE_TASK, DELETE_TASK, and missing operations", async () => {
    for (const operation of ["UPDATE_TASK", "COMPLETE_TASK", "DELETE_TASK", undefined, 123]) {
      const res = await POST(request({ ...VALID_BODY, operation }))
      expect(res.status).toBe(400)
      await expect(res.json()).resolves.toMatchObject({
        error: { code: "unsupported_operation" },
      })
    }
    expect(mocks.createVoiceTask).not.toHaveBeenCalled()
  })

  it("rejects spoofed identity, provenance, id, status, and clock fields", async () => {
    for (const extra of [
      { organizationId: "org_evil" },
      { createdBy: "user_evil" },
      { source: "manual" },
      { sourceTranscript: "forged" },
      { id: "c000000000000000000000099" },
      { status: "completed" },
      { referenceEpochMs: 123456 },
    ]) {
      const res = await POST(request({ ...VALID_BODY, ...extra }))
      expect(res.status).toBe(400)
      await expect(res.json()).resolves.toMatchObject({
        error: { code: "invalid_input" },
      })
    }
    expect(mocks.createVoiceTask).not.toHaveBeenCalled()
  })

  it("rejects malformed JSON, non-objects, oversized bodies, invalid transcripts, and bad timezones", async () => {
    const malformed = await POST(request("{not-json"))
    expect(malformed.status).toBe(400)
    await expect(malformed.json()).resolves.toMatchObject({
      error: { code: "invalid_body" },
    })

    const arrayBody = await POST(request([]))
    expect(arrayBody.status).toBe(400)
    await expect(arrayBody.json()).resolves.toMatchObject({
      error: { code: "invalid_body" },
    })

    const huge = await POST(request({ ...VALID_BODY, description: "x".repeat(40_000) }))
    expect(huge.status).toBe(413)
    await expect(huge.json()).resolves.toMatchObject({
      error: { code: "payload_too_large" },
    })

    for (const transcript of [undefined, "   ", 42, "x".repeat(5001)]) {
      const res = await POST(request({ ...VALID_BODY, transcript }))
      expect(res.status).toBe(400)
      await expect(res.json()).resolves.toMatchObject({
        error: { code: "invalid_input" },
      })
    }

    const badZone = await POST(request({ ...VALID_BODY, timeZone: "Mars/Phobos" }))
    expect(badZone.status).toBe(400)
    await expect(badZone.json()).resolves.toMatchObject({
      error: { code: "invalid_timezone" },
    })
    expect(mocks.createVoiceTask).not.toHaveBeenCalled()
  })

  it("rejects non-string dueDate/dueTime, time without date, and DST ambiguous/nonexistent times", async () => {
    const badDateType = await POST(request({ ...VALID_BODY, dueDate: 12345 }))
    expect(badDateType.status).toBe(400)
    await expect(badDateType.json()).resolves.toMatchObject({
      error: { code: "invalid_input" },
    })

    const badTimeType = await POST(request({ ...VALID_BODY, dueTime: 900 }))
    expect(badTimeType.status).toBe(400)
    await expect(badTimeType.json()).resolves.toMatchObject({
      error: { code: "invalid_input" },
    })

    const timeOnly = await POST(request({ ...VALID_BODY, dueDate: null, dueTime: "10:00" }))
    expect(timeOnly.status).toBe(400)
    await expect(timeOnly.json()).resolves.toMatchObject({
      error: { code: "clarification_required" },
    })

    const dstGap = await POST(
      request({
        ...VALID_BODY,
        timeZone: "America/New_York",
        dueDate: "2026-03-08",
        dueTime: "02:30",
      }),
    )
    expect(dstGap.status).toBe(400)
    await expect(dstGap.json()).resolves.toMatchObject({
      error: { code: "clarification_required" },
    })

    const dstFold = await POST(
      request({
        ...VALID_BODY,
        timeZone: "America/New_York",
        dueDate: "2026-11-01",
        dueTime: "01:30",
      }),
    )
    expect(dstFold.status).toBe(400)
    await expect(dstFold.json()).resolves.toMatchObject({
      error: { code: "clarification_required" },
    })

    expect(mocks.createVoiceTask).not.toHaveBeenCalled()
  })
})

describe("POST /api/voice/execute success and failure handling", () => {
  it("delegates to createVoiceTask with session identity, UTC Date, and returns 201 { data }", async () => {
    const res = await POST(request({ ...VALID_BODY, description: null }))
    expect(res.status).toBe(201)
    await expect(res.json()).resolves.toEqual({ data: CREATED_TASK })

    expect(mocks.createVoiceTask).toHaveBeenCalledWith(
      "org_session",
      "user_session",
      {
        title: "Complete database assignment",
        description: null,
        dueDate: new Date("2026-12-24T18:30:00.000Z"),
        priority: "medium",
      },
      "Mujhe kal database assignment complete karna hai",
    )
    expect(mocks.getDb).not.toHaveBeenCalled()
  })

  it("collapses database errors to generic 500 without leaking raw details", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.createVoiceTask.mockRejectedValueOnce(
      new Error("FATAL: password failed for postgres://secret-host"),
    )

    const res = await POST(request(VALID_BODY))
    expect(res.status).toBe(500)
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({
      error: { code: "internal_error", message: "Internal server error." },
    })
    expect(text).not.toContain("secret-host")
    expect(text).not.toContain("password")
    errorSpy.mockRestore()
  })
})
