import { TASK_PRIORITIES, type TaskPriority } from "@/types/task"

export const TASK_INTENTS = ["CREATE_TASK", "NOT_SUPPORTED", "UNCLEAR"] as const
export type TaskIntentKind = (typeof TASK_INTENTS)[number]

/** Validated, display-safe structured interpretation of a spoken request. */
export interface TaskIntent {
  intent: TaskIntentKind
  title: string | null
  description: string | null
  dueDate: string | null
  dueTime: string | null
  priority: TaskPriority
  languageCode: string | null
  clarificationRequired: boolean
  clarificationQuestion: string | null
}

/** Server-generated clock context passed to the AI model. */
export interface IntentTimeContext {
  /** Validated IANA timezone name. */
  timeZone: string
  /** Server-generated current instant (epoch ms). */
  referenceEpochMs: number
  /** Local calendar date at the reference instant, YYYY-MM-DD. */
  referenceDate: string
  /** Local 24-hour time at the reference instant, HH:mm. */
  referenceTime: string
}

export class IntentValidationError extends Error {
  constructor(message = "Invalid structured intent output.") {
    super(message)
    this.name = "IntentValidationError"
  }
}

export const MAX_TRANSCRIPT_LENGTH = 5000
const MAX_TITLE_LENGTH = 200
const MAX_DESCRIPTION_LENGTH = 2000
const MAX_CLARIFICATION_LENGTH = 500
const MAX_TIMEZONE_LENGTH = 64

const INTENT_KEYS: ReadonlySet<string> = new Set([
  "intent",
  "title",
  "description",
  "dueDate",
  "dueTime",
  "priority",
  "languageCode",
  "clarificationRequired",
  "clarificationQuestion",
])

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/
const LANGUAGE_PATTERN = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/
const TIMEZONE_PATTERN = /^[A-Za-z0-9_+./-]+$/

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function fail(message: string): never {
  throw new IntentValidationError(message)
}

function parseOptionalText(
  value: unknown,
  field: string,
  maxLength: number,
): string | null {
  if (value === undefined || value === null) {
    return null
  }
  if (typeof value !== "string") {
    fail(`"${field}" must be a string or null.`)
  }
  const trimmed = value.trim()
  if (trimmed.length > maxLength) {
    fail(`"${field}" exceeds ${maxLength} characters.`)
  }
  return trimmed.length > 0 ? trimmed : null
}

function parseLocalDate(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null
  }
  if (typeof value !== "string") {
    fail('"dueDate" must be a YYYY-MM-DD string or null.')
  }
  const match = DATE_PATTERN.exec(value)
  if (!match) {
    fail('"dueDate" must use YYYY-MM-DD format.')
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    fail('"dueDate" is out of range.')
  }
  const check = new Date(Date.UTC(year, month - 1, day))
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    fail('"dueDate" is not a valid calendar date.')
  }
  return value
}

function parseLocalTime(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null
  }
  if (typeof value !== "string" || !TIME_PATTERN.test(value)) {
    fail('"dueTime" must use 24-hour HH:mm format or null.')
  }
  return value
}

function parseLanguageCode(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null
  }
  if (typeof value !== "string" || !LANGUAGE_PATTERN.test(value.trim())) {
    fail('"languageCode" must be a BCP-47 language code or null.')
  }
  return value.trim()
}

/** Validates an IANA timezone name before it reaches Intl or the AI model. */
export function isValidTimeZone(timeZone: unknown): timeZone is string {
  if (
    typeof timeZone !== "string" ||
    timeZone.length === 0 ||
    timeZone.length > MAX_TIMEZONE_LENGTH ||
    !TIMEZONE_PATTERN.test(timeZone)
  ) {
    return false
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone })
    return true
  } catch {
    return false
  }
}

/** Formats the current instant in a validated IANA timezone. */
export function buildTimeContext(
  timeZone: string,
  referenceEpochMs: number = Date.now(),
): IntentTimeContext {
  if (!isValidTimeZone(timeZone)) {
    fail("Invalid IANA timezone.")
  }
  if (!Number.isFinite(referenceEpochMs)) {
    fail("Invalid reference instant.")
  }

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(referenceEpochMs))

  const part = (type: string): string =>
    parts.find((entry) => entry.type === type)?.value ?? ""

  return {
    timeZone,
    referenceEpochMs,
    referenceDate: `${part("year")}-${part("month")}-${part("day")}`,
    referenceTime: `${part("hour")}:${part("minute")}`,
  }
}

/**
 * Strictly validates an untrusted model response into a {@link TaskIntent}.
 * Rejects unknown fields, invalid enums/date/time values, contradictory
 * clarification fields, and invented titles for unsupported/unclear requests.
 */
export function parseTaskIntent(raw: unknown): TaskIntent {
  if (!isPlainObject(raw)) {
    fail("Structured intent must be an object.")
  }
  for (const key of Object.keys(raw)) {
    if (!INTENT_KEYS.has(key)) {
      fail("Structured intent contains an unexpected field.")
    }
  }

  const intent = raw.intent
  if (typeof intent !== "string" || !(TASK_INTENTS as readonly string[]).includes(intent)) {
    fail('"intent" must be CREATE_TASK, NOT_SUPPORTED or UNCLEAR.')
  }

  const priority = raw.priority === undefined ? "medium" : raw.priority
  if (
    typeof priority !== "string" ||
    !(TASK_PRIORITIES as readonly string[]).includes(priority)
  ) {
    fail('"priority" must be low, medium or high.')
  }

  if (typeof raw.clarificationRequired !== "boolean") {
    fail('"clarificationRequired" must be a boolean.')
  }

  const title = parseOptionalText(raw.title, "title", MAX_TITLE_LENGTH)
  const description = parseOptionalText(
    raw.description,
    "description",
    MAX_DESCRIPTION_LENGTH,
  )
  const dueDate = parseLocalDate(raw.dueDate)
  const dueTime = parseLocalTime(raw.dueTime)
  const languageCode = parseLanguageCode(raw.languageCode)
  const clarificationQuestion = parseOptionalText(
    raw.clarificationQuestion,
    "clarificationQuestion",
    MAX_CLARIFICATION_LENGTH,
  )

  if (raw.clarificationRequired && !clarificationQuestion) {
    fail('"clarificationQuestion" is required when clarification is needed.')
  }
  if (!raw.clarificationRequired && clarificationQuestion !== null) {
    fail('"clarificationQuestion" must be null when clarification is unnecessary.')
  }

  if (intent === "CREATE_TASK") {
    if (!title) {
      fail('"title" is required for CREATE_TASK.')
    }
  } else if (intent === "NOT_SUPPORTED") {
    if (
      priority !== "medium" ||
      title !== null ||
      description !== null ||
      dueDate !== null ||
      dueTime !== null ||
      raw.clarificationRequired
    ) {
      fail("NOT_SUPPORTED must not include task fields or clarification.")
    }
  } else {
    if (title !== null || !raw.clarificationRequired) {
      fail("UNCLEAR must request clarification and must not invent a title.")
    }
  }

  return {
    intent: intent as TaskIntentKind,
    title,
    description,
    dueDate,
    dueTime,
    priority: priority as TaskPriority,
    languageCode,
    clarificationRequired: raw.clarificationRequired,
    clarificationQuestion,
  }
}

/** Validates a transcript string from an API request body. */
export function parseTranscript(value: unknown): string {
  if (typeof value !== "string") {
    fail('"transcript" must be a string.')
  }
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    fail('"transcript" must not be empty.')
  }
  if (trimmed.length > MAX_TRANSCRIPT_LENGTH) {
    fail(`"transcript" must be at most ${MAX_TRANSCRIPT_LENGTH} characters.`)
  }
  return trimmed
}
