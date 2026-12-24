import { describe, expect, it } from "vitest"

import {
  DueDateConversionError,
  convertLocalDueDateTime,
} from "@/lib/voice/due-date"

function expectDueDateError(
  fn: () => unknown,
  code: DueDateConversionError["code"],
) {
  try {
    fn()
    expect.unreachable("expected DueDateConversionError")
  } catch (err) {
    expect(err).toBeInstanceOf(DueDateConversionError)
    expect((err as DueDateConversionError).code).toBe(code)
  }
}

describe("convertLocalDueDateTime", () => {
  it("returns null when neither date nor time is supplied", () => {
    expect(convertLocalDueDateTime(null, null, "Asia/Kolkata")).toBeNull()
    expect(convertLocalDueDateTime(undefined, undefined, "UTC")).toBeNull()
  })

  it("converts local date and time in the validated timezone to UTC", () => {
    expect(
      convertLocalDueDateTime("2026-12-25", "10:00", "Asia/Kolkata")?.toISOString(),
    ).toBe("2026-12-25T04:30:00.000Z")
    expect(
      convertLocalDueDateTime("2026-07-15", "14:30", "America/New_York")?.toISOString(),
    ).toBe("2026-07-15T18:30:00.000Z")
    expect(
      convertLocalDueDateTime("2026-01-15", "14:30", "America/New_York")?.toISOString(),
    ).toBe("2026-01-15T19:30:00.000Z")
  })

  it("uses local midnight when date is supplied without time", () => {
    expect(
      convertLocalDueDateTime("2026-12-25", null, "Asia/Kolkata")?.toISOString(),
    ).toBe("2026-12-24T18:30:00.000Z")
    expect(
      convertLocalDueDateTime("2026-12-25", undefined, "UTC")?.toISOString(),
    ).toBe("2026-12-25T00:00:00.000Z")
  })

  it("requires clarification when time is supplied without date", () => {
    expectDueDateError(
      () => convertLocalDueDateTime(null, "10:00", "Asia/Kolkata"),
      "clarification_required",
    )
    expectDueDateError(
      () => convertLocalDueDateTime(undefined, "09:15", "UTC"),
      "clarification_required",
    )
  })

  it("rejects invalid dates, times, empty strings, and invalid timezones", () => {
    expectDueDateError(
      () => convertLocalDueDateTime("2026-02-30", null, "UTC"),
      "invalid_due_date",
    )
    expectDueDateError(
      () => convertLocalDueDateTime("25-12-2026", null, "UTC"),
      "invalid_due_date",
    )
    expectDueDateError(
      () => convertLocalDueDateTime("1969-12-31", null, "UTC"),
      "invalid_due_date",
    )
    expectDueDateError(
      () => convertLocalDueDateTime("", null, "UTC"),
      "invalid_due_date",
    )
    expectDueDateError(
      () => convertLocalDueDateTime("2026-12-25", "24:00", "UTC"),
      "invalid_due_date",
    )
    expectDueDateError(
      () => convertLocalDueDateTime("2026-12-25", "9:00", "UTC"),
      "invalid_due_date",
    )
    expectDueDateError(
      () => convertLocalDueDateTime("2026-12-25", "", "UTC"),
      "invalid_due_date",
    )
    expectDueDateError(
      () => convertLocalDueDateTime("2026-12-25", "10:00", "Mars/Phobos"),
      "invalid_due_date",
    )
  })

  it("requires clarification for nonexistent spring-forward DST times", () => {
    expectDueDateError(
      () => convertLocalDueDateTime("2026-03-08", "02:30", "America/New_York"),
      "clarification_required",
    )
  })

  it("requires clarification for ambiguous fall-back DST times including 30-minute shifts", () => {
    expectDueDateError(
      () => convertLocalDueDateTime("2026-11-01", "01:30", "America/New_York"),
      "clarification_required",
    )
    expectDueDateError(
      () => convertLocalDueDateTime("2026-04-05", "01:45", "Australia/Lord_Howe"),
      "clarification_required",
    )
  })
})
