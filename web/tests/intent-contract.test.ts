import { describe, expect, it } from "vitest"

import {
  buildTimeContext,
  IntentValidationError,
  isValidTimeZone,
  parseTaskIntent,
  parseTranscript,
} from "@/lib/voice/intent-contract"

const VALID_CREATE = {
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

describe("intent contract validation", () => {
  it("accepts a valid CREATE_TASK result", () => {
    expect(parseTaskIntent(VALID_CREATE)).toEqual(VALID_CREATE)
  })

  it("defaults priority to medium and normalizes empty strings to null", () => {
    const result = parseTaskIntent({
      ...VALID_CREATE,
      priority: undefined,
      description: "   ",
    })
    expect(result.priority).toBe("medium")
    expect(result.description).toBeNull()
  })

  it("accepts NOT_SUPPORTED and UNCLEAR intents", () => {
    expect(
      parseTaskIntent({
        intent: "NOT_SUPPORTED",
        title: null,
        description: null,
        dueDate: null,
        dueTime: null,
        priority: "medium",
        languageCode: "en-IN",
        clarificationRequired: false,
        clarificationQuestion: null,
      }).intent,
    ).toBe("NOT_SUPPORTED")

    expect(
      parseTaskIntent({
        intent: "UNCLEAR",
        title: null,
        description: null,
        dueDate: null,
        dueTime: null,
        priority: "medium",
        languageCode: "hi-IN",
        clarificationRequired: true,
        clarificationQuestion: "कौन सा काम करना है?",
      }).intent,
    ).toBe("UNCLEAR")
  })

  it("accepts English, Hindi and Hinglish unsupported requests", () => {
    const unsupported = (languageCode: string) => ({
      intent: "NOT_SUPPORTED",
      title: null,
      description: null,
      dueDate: null,
      dueTime: null,
      priority: "medium",
      languageCode,
      clarificationRequired: false,
      clarificationQuestion: null,
    })

    for (const code of ["en-IN", "hi-IN"]) {
      expect(parseTaskIntent(unsupported(code))).toEqual(unsupported(code))
    }
  })

  it("rejects invalid intent, priority, date, time and language code", () => {
    for (const patch of [
      { intent: "DELETE_TASK" },
      { priority: "urgent" },
      { dueDate: "2026-02-30" },
      { dueDate: "25-12-2026" },
      { dueTime: "24:00" },
      { dueTime: "10:60" },
      { languageCode: "not a code" },
      { clarificationRequired: "false" },
    ]) {
      expect(() => parseTaskIntent({ ...VALID_CREATE, ...patch })).toThrow(
        IntentValidationError,
      )
    }
  })

  it("rejects missing title, excessively long values and unexpected extra fields", () => {
    expect(() => parseTaskIntent({ ...VALID_CREATE, title: null })).toThrow(
      IntentValidationError,
    )
    expect(() => parseTaskIntent({ ...VALID_CREATE, title: "x".repeat(201) })).toThrow(
      IntentValidationError,
    )
    expect(() =>
      parseTaskIntent({ ...VALID_CREATE, description: "x".repeat(2001) }),
    ).toThrow(IntentValidationError)
    expect(() =>
      parseTaskIntent({ ...VALID_CREATE, deleteAllTasks: true }),
    ).toThrow(IntentValidationError)
  })

  it("enforces clarification consistency and prevents fake task previews", () => {
    expect(() =>
      parseTaskIntent({
        ...VALID_CREATE,
        clarificationRequired: true,
        clarificationQuestion: null,
      }),
    ).toThrow(IntentValidationError)
    expect(() =>
      parseTaskIntent({
        ...VALID_CREATE,
        clarificationQuestion: "What time?",
      }),
    ).toThrow(IntentValidationError)
    expect(() =>
      parseTaskIntent({ ...VALID_CREATE, intent: "NOT_SUPPORTED" }),
    ).toThrow(IntentValidationError)
    expect(() =>
      parseTaskIntent({ ...VALID_CREATE, intent: "UNCLEAR" }),
    ).toThrow(IntentValidationError)
  })

  it("rejects invalid NOT_SUPPORTED outputs with echoed task fields or clarification", () => {
    const base = {
      intent: "NOT_SUPPORTED",
      title: null,
      description: null,
      dueDate: null,
      dueTime: null,
      priority: "medium",
      languageCode: "en-IN",
      clarificationRequired: false,
      clarificationQuestion: null,
    }

    for (const patch of [
      { title: "Delete all my complete task" },
      { description: "Delete all completed tasks" },
      { dueDate: "2026-12-25" },
      { dueTime: "10:00" },
      { priority: "high" },
      { clarificationRequired: true, clarificationQuestion: "Which tasks?" },
      { clarificationQuestion: "Which tasks?" },
      { deleteAll: true },
      { operation: "delete" },
    ]) {
      expect(() => parseTaskIntent({ ...base, ...patch })).toThrow(
        IntentValidationError,
      )
    }
  })

  it("rejects non-object model output", () => {
    for (const value of [null, [], "CREATE_TASK", 42]) {
      expect(() => parseTaskIntent(value)).toThrow(IntentValidationError)
    }
  })

  it("validates transcript length and timezone inputs", () => {
    expect(parseTranscript("  कल assignment  ")).toBe("कल assignment")
    expect(() => parseTranscript("   ")).toThrow(IntentValidationError)
    expect(() => parseTranscript("x".repeat(5001))).toThrow(IntentValidationError)
    expect(isValidTimeZone("Asia/Kolkata")).toBe(true)
    expect(isValidTimeZone("UTC")).toBe(true)
    expect(isValidTimeZone("Mars/Phobos")).toBe(false)
    expect(isValidTimeZone("+05:30")).toBe(false)
  })

  it("builds deterministic local date and time in the supplied timezone", () => {
    const reference = Date.parse("2026-12-24T18:30:00.000Z")
    expect(buildTimeContext("Asia/Kolkata", reference)).toEqual({
      timeZone: "Asia/Kolkata",
      referenceEpochMs: reference,
      referenceDate: "2026-12-25",
      referenceTime: "00:00",
    })
    expect(buildTimeContext("UTC", reference).referenceDate).toBe("2026-12-24")
    expect(() => buildTimeContext("Invalid/Zone", reference)).toThrow(
      IntentValidationError,
    )
  })
})
