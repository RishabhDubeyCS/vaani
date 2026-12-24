import { beforeEach, describe, expect, it, vi } from "vitest"

import { createHookHarness } from "./helpers/hook-harness"

const mocks = vi.hoisted(() => ({
  executeVoiceCreateTask: vi.fn(),
}))

vi.mock("@/lib/voice/execute-client", () => ({
  executeVoiceCreateTask: mocks.executeVoiceCreateTask,
}))

import {
  useVoiceExecution,
  type VoiceCreateTaskPayload,
} from "@/hooks/useVoiceExecution"
import type { TaskDTO } from "@/types/task"

const PAYLOAD: VoiceCreateTaskPayload = {
  transcript: "Mujhe kal database assignment complete karna hai",
  timeZone: "Asia/Kolkata",
  title: "Edited database assignment",
  description: "Finish ER diagram",
  dueDate: "2026-12-25",
  dueTime: "10:00",
  priority: "high",
}

const CREATED_TASK: TaskDTO = {
  id: "c000000000000000000000001",
  organizationId: "org_session",
  createdBy: "user_session",
  title: "Edited database assignment",
  description: "Finish ER diagram",
  status: "pending",
  priority: "high",
  dueDate: "2026-12-25T04:30:00.000Z",
  source: "voice",
  sourceTranscript: "Mujhe kal database assignment complete karna hai",
  createdAt: "2026-12-24T13:00:00.000Z",
  updatedAt: "2026-12-24T13:00:00.000Z",
}

async function flush() {
  await Promise.resolve()
  await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.executeVoiceCreateTask.mockResolvedValue(CREATED_TASK)
})

describe("useVoiceExecution", () => {
  it("prevents duplicate concurrent submissions and resolves with the created task", async () => {
    const harness = createHookHarness(() => useVoiceExecution())

    const [first, second] = await Promise.all([
      harness.current.executeCreate(PAYLOAD),
      harness.current.executeCreate(PAYLOAD),
    ])
    await flush()

    expect(mocks.executeVoiceCreateTask).toHaveBeenCalledTimes(1)
    expect(mocks.executeVoiceCreateTask).toHaveBeenCalledWith(
      { operation: "CREATE_TASK", confirmed: true, ...PAYLOAD },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
    expect(first).toEqual(CREATED_TASK)
    expect(second).toBeNull()
    expect(harness.current.status).toBe("success")
    expect(harness.current.task).toEqual(CREATED_TASK)
    harness.unmount()
  })

  it("handles safe errors and allows manual retry after deterministic failure", async () => {
    const harness = createHookHarness(() => useVoiceExecution())
    mocks.executeVoiceCreateTask.mockRejectedValueOnce({
      code: "clarification_required",
      message: "Please specify a date for the due time.",
    })

    const failed = await harness.current.executeCreate(PAYLOAD)
    expect(failed).toBeNull()
    expect(harness.current.status).toBe("error")
    expect(harness.current.error).toEqual({
      code: "clarification_required",
      message: "Please specify a date for the due time.",
    })

    const retried = await harness.current.executeCreate({
      ...PAYLOAD,
      dueDate: "2026-12-26",
    })
    expect(retried).toEqual(CREATED_TASK)
    expect(harness.current.status).toBe("success")
    expect(harness.current.error).toBeNull()
    harness.unmount()
  })

  it("collapses uncoded failures to uncertain_outcome without leaking raw messages", async () => {
    const harness = createHookHarness(() => useVoiceExecution())
    mocks.executeVoiceCreateTask.mockRejectedValueOnce(
      new Error("INTERNAL_SOCKET_RESET_SECRET"),
    )

    await harness.current.executeCreate(PAYLOAD)
    expect(harness.current.status).toBe("error")
    expect(harness.current.error?.code).toBe("uncertain_outcome")
    expect(harness.current.error?.message).not.toContain("INTERNAL_SOCKET_RESET_SECRET")
    harness.unmount()
  })

  it("aborts on clear and unmount and ignores stale responses", async () => {
    let resolveRequest!: (task: TaskDTO) => void
    mocks.executeVoiceCreateTask.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRequest = resolve
        }),
    )

    const harness = createHookHarness(() => useVoiceExecution())
    const pending = harness.current.executeCreate(PAYLOAD)
    const signal = mocks.executeVoiceCreateTask.mock.calls[0]![1]
      .signal as AbortSignal

    harness.current.clear()
    expect(signal.aborted).toBe(true)
    expect(harness.current.status).toBe("idle")

    resolveRequest(CREATED_TASK)
    expect(await pending).toBeNull()
    await flush()
    expect(harness.current.status).toBe("idle")
    expect(harness.current.task).toBeNull()
    harness.unmount()

    const second = createHookHarness(() => useVoiceExecution())
    const pending2 = second.current.executeCreate(PAYLOAD)
    const signal2 = mocks.executeVoiceCreateTask.mock.calls[1]![1]
      .signal as AbortSignal
    second.unmount()
    expect(signal2.aborted).toBe(true)
    resolveRequest(CREATED_TASK)
    expect(await pending2).toBeNull()
  })
})
