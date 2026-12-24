import { describe, expect, it } from "vitest"

import {
  TaskQueryValidationError,
  canSelectCandidate,
  parseTaskQueryIntent,
  type TaskQueryResolution,
} from "@/lib/voice/task-query-contract"

const VALID_FIND = {
  intent: "FIND_TASK",
  taskReference: "React project",
  status: null,
  dueDate: null,
  clarificationRequired: false,
  clarificationQuestion: null,
  languageCode: "en-IN",
}

describe("parseTaskQueryIntent", () => {
  it("accepts valid FIND_TASK, LIST_TASKS, GET_TASK_DETAILS, UNCLEAR, and NOT_SUPPORTED results", () => {
    expect(parseTaskQueryIntent(VALID_FIND)).toEqual(VALID_FIND)

    expect(
      parseTaskQueryIntent({
        intent: "LIST_TASKS",
        taskReference: null,
        status: "pending",
        dueDate: "2026-12-25",
        clarificationRequired: false,
        clarificationQuestion: null,
        languageCode: "en-IN",
      }),
    ).toEqual({
      intent: "LIST_TASKS",
      taskReference: null,
      status: "pending",
      dueDate: "2026-12-25",
      clarificationRequired: false,
      clarificationQuestion: null,
      languageCode: "en-IN",
    })

    expect(
      parseTaskQueryIntent({
        intent: "GET_TASK_DETAILS",
        taskReference: "  डेटाबेस असाइनमेंट  ",
        status: null,
        dueDate: null,
        clarificationRequired: false,
        clarificationQuestion: null,
        languageCode: "hi-IN",
      }),
    ).toMatchObject({
      intent: "GET_TASK_DETAILS",
      taskReference: "डेटाबेस असाइनमेंट",
      languageCode: "hi-IN",
    })

    expect(
      parseTaskQueryIntent({
        intent: "UNCLEAR",
        taskReference: null,
        status: null,
        dueDate: null,
        clarificationRequired: true,
        clarificationQuestion: "Which task would you like me to find?",
        languageCode: "en-IN",
      }).intent,
    ).toBe("UNCLEAR")

    expect(
      parseTaskQueryIntent({
        intent: "NOT_SUPPORTED",
        taskReference: null,
        status: null,
        dueDate: null,
        clarificationRequired: false,
        clarificationQuestion: null,
        languageCode: "hi-IN",
      }).intent,
    ).toBe("NOT_SUPPORTED")
  })

  it("requires a meaningful taskReference for FIND_TASK and GET_TASK_DETAILS", () => {
    for (const intent of ["FIND_TASK", "GET_TASK_DETAILS"]) {
      for (const taskReference of [null, "", "   ", "???", "x".repeat(201)]) {
        expect(() =>
          parseTaskQueryIntent({ ...VALID_FIND, intent, taskReference }),
        ).toThrow(TaskQueryValidationError)
      }
    }
  })

  it("rejects invalid statuses, dates, language codes, and non-objects", () => {
    for (const patch of [
      { status: "done" },
      { status: "overdue" },
      { dueDate: "2026-02-30" },
      { dueDate: "25-12-2026" },
      { dueDate: "1969-12-31" },
      { dueDate: "" },
      { languageCode: "bad code" },
      { clarificationRequired: "false" },
      { intent: "DELETE_TASK" },
      { intent: "CREATE_TASK" },
    ]) {
      expect(() =>
        parseTaskQueryIntent({ ...VALID_FIND, ...patch }),
      ).toThrow(TaskQueryValidationError)
    }

    for (const value of [null, [], "FIND_TASK", 42]) {
      expect(() => parseTaskQueryIntent(value)).toThrow(TaskQueryValidationError)
    }
  })

  it("rejects unknown fields including model-generated IDs and SQL", () => {
    for (const extra of [
      { id: "c000000000000000000000001" },
      { taskId: "c000000000000000000000001" },
      { organizationId: "org_evil" },
      { createdBy: "user_evil" },
      { sql: "SELECT * FROM tasks" },
      { operation: "DELETE" },
    ]) {
      expect(() =>
        parseTaskQueryIntent({ ...VALID_FIND, ...extra }),
      ).toThrow(TaskQueryValidationError)
    }
  })

  it("enforces intent-specific clarification and null-field invariants", () => {
    expect(() =>
      parseTaskQueryIntent({
        ...VALID_FIND,
        clarificationRequired: true,
        clarificationQuestion: "Which one?",
      }),
    ).toThrow(TaskQueryValidationError)

    expect(() =>
      parseTaskQueryIntent({
        ...VALID_FIND,
        intent: "LIST_TASKS",
      }),
    ).toThrow(TaskQueryValidationError)

    expect(() =>
      parseTaskQueryIntent({
        ...VALID_FIND,
        intent: "UNCLEAR",
        clarificationRequired: true,
        clarificationQuestion: "Which task?",
      }),
    ).toThrow(TaskQueryValidationError)

    expect(() =>
      parseTaskQueryIntent({
        intent: "UNCLEAR",
        taskReference: null,
        status: null,
        dueDate: null,
        clarificationRequired: false,
        clarificationQuestion: null,
        languageCode: "en-IN",
      }),
    ).toThrow(TaskQueryValidationError)

    expect(() =>
      parseTaskQueryIntent({
        intent: "NOT_SUPPORTED",
        taskReference: "React project",
        status: null,
        dueDate: null,
        clarificationRequired: false,
        clarificationQuestion: null,
        languageCode: "en-IN",
      }),
    ).toThrow(TaskQueryValidationError)
  })
})

describe("canSelectCandidate", () => {
  const base: TaskQueryResolution = {
    intent: "FIND_TASK",
    resolution: "ambiguous",
    searchCompleteness: "complete",
    tasks: [],
    totalCount: 0,
    truncated: false,
    filters: { status: null, dueDate: null, taskReference: "React" },
    languageCode: "en-IN",
    message: null,
    clarificationQuestion: null,
  }

  it("allows selection only when searchCompleteness is complete for ambiguous or list results", () => {
    expect(
      canSelectCandidate({
        ...base,
        resolution: "ambiguous",
        searchCompleteness: "complete",
      }),
    ).toBe(true)
    expect(
      canSelectCandidate({
        ...base,
        resolution: "list",
        searchCompleteness: "complete",
      }),
    ).toBe(true)
    expect(
      canSelectCandidate({
        ...base,
        resolution: "ambiguous",
        searchCompleteness: "incomplete",
      }),
    ).toBe(false)
    expect(
      canSelectCandidate({
        ...base,
        resolution: "list",
        searchCompleteness: "incomplete",
      }),
    ).toBe(false)
    expect(
      canSelectCandidate({
        ...base,
        resolution: "incomplete",
        searchCompleteness: "incomplete",
      }),
    ).toBe(false)
    expect(
      canSelectCandidate({
        ...base,
        resolution: "unique",
        searchCompleteness: "incomplete",
      }),
    ).toBe(false)
    expect(
      canSelectCandidate({
        ...base,
        resolution: "unique",
        searchCompleteness: "complete",
      }),
    ).toBe(false)
    expect(canSelectCandidate(null)).toBe(false)
  })
})
