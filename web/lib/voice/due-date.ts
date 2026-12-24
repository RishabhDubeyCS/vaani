import { isValidTimeZone } from "@/lib/voice/intent-contract"

export type DueDateErrorCode =
  | "invalid_due_date"
  | "clarification_required"

export class DueDateConversionError extends Error {
  readonly code: DueDateErrorCode

  constructor(code: DueDateErrorCode, message: string) {
    super(message)
    this.name = "DueDateConversionError"
    this.code = code
  }
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/

interface WallTime {
  year: number
  month: number
  day: number
  hour: number
  minute: number
}

function wallTimeInZone(instantMs: number, timeZone: string): WallTime {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instantMs))

  const part = (type: string): number => Number(
    parts.find((entry) => entry.type === type)?.value ?? "NaN",
  )

  return {
    year: part("year"),
    month: part("month"),
    day: part("day"),
    hour: part("hour"),
    minute: part("minute"),
  }
}

function offsetForInstant(instantMs: number, timeZone: string): number {
  const wall = wallTimeInZone(instantMs, timeZone)
  return (
    Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute) -
    instantMs
  )
}

function sameWallTime(a: WallTime, b: WallTime): boolean {
  return (
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.hour === b.hour &&
    a.minute === b.minute
  )
}

/**
 * Converts a validated local date/time in an IANA timezone to the UTC instant
 * stored in PostgreSQL's `dueDate` DateTime field.
 *
 * - Date + time: resolves the local wall time in `timeZone`.
 * - Date only: local midnight (00:00) in `timeZone`.
 * - Time without date: rejected (requires clarification).
 * - Invalid date/time or timezone: rejected.
 * - DST spring-forward (nonexistent) and fall-back (ambiguous) local times are
 *   rejected rather than silently guessed.
 */
export function convertLocalDueDateTime(
  dueDate: string | null | undefined,
  dueTime: string | null | undefined,
  timeZone: string,
): Date | null {
  if (!isValidTimeZone(timeZone)) {
    throw new DueDateConversionError("invalid_due_date", "Invalid IANA timezone.")
  }
  if (dueDate === null || dueDate === undefined) {
    if (dueTime !== null && dueTime !== undefined) {
      throw new DueDateConversionError(
        "clarification_required",
        "Please specify a date for the due time.",
      )
    }
    return null
  }

  const dateMatch = DATE_PATTERN.exec(dueDate)
  if (!dateMatch) {
    throw new DueDateConversionError(
      "invalid_due_date",
      "Due date must use YYYY-MM-DD format.",
    )
  }
  const year = Number(dateMatch[1])
  const month = Number(dateMatch[2])
  const day = Number(dateMatch[3])
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    throw new DueDateConversionError("invalid_due_date", "Due date is out of range.")
  }
  const calendarCheck = new Date(Date.UTC(year, month - 1, day))
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  ) {
    throw new DueDateConversionError(
      "invalid_due_date",
      "Due date is not a valid calendar date.",
    )
  }

  const localTime = dueTime === null || dueTime === undefined
    ? "00:00"
    : dueTime
  const timeMatch = TIME_PATTERN.exec(localTime)
  if (!timeMatch) {
    throw new DueDateConversionError(
      "invalid_due_date",
      "Due time must use 24-hour HH:mm format.",
    )
  }
  const hour = Number(timeMatch[1])
  const minute = Number(timeMatch[2])
  const target: WallTime = { year, month, day, hour, minute }

  const naiveUtcMs = Date.UTC(year, month - 1, day, hour, minute)
  const dayMs = 86_400_000
  const candidateOffsets = new Set([
    offsetForInstant(naiveUtcMs - dayMs, timeZone),
    offsetForInstant(naiveUtcMs, timeZone),
    offsetForInstant(naiveUtcMs + dayMs, timeZone),
  ])

  const matches = new Set<number>()
  for (const offset of candidateOffsets) {
    const candidateMs = naiveUtcMs - offset
    if (sameWallTime(wallTimeInZone(candidateMs, timeZone), target)) {
      matches.add(candidateMs)
    }
  }

  if (matches.size === 0) {
    throw new DueDateConversionError(
      "clarification_required",
      "This local date and time does not exist in the selected timezone. Please clarify the time.",
    )
  }

  if (matches.size > 1) {
    throw new DueDateConversionError(
      "clarification_required",
      "This local date and time is ambiguous due to a daylight saving change. Please clarify the time.",
    )
  }

  const [resolvedMs] = matches
  return new Date(resolvedMs!)
}
