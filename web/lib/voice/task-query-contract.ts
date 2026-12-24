import { TASK_STATUSES, type TaskDTO, type TaskStatus } from "@/types/task"

export const TASK_QUERY_INTENTS = [
  "FIND_TASK",
  "LIST_TASKS",
  "GET_TASK_DETAILS",
  "UNCLEAR",
  "NOT_SUPPORTED",
] as const

export type TaskQueryIntentKind = (typeof TASK_QUERY_INTENTS)[number]

/**
 * Validated, read-only structured interpretation of a natural-language task
 * query (search, list, or details). Kept separate from Milestone 3B's
 * `TaskIntent` so creation validation is never weakened or overloaded.
 *
 * The model may NEVER supply database IDs, organization IDs, user IDs, SQL,
 * or executable operations — unexpected keys are strictly rejected.
 */
export interface TaskQueryIntent {
  intent: TaskQueryIntentKind
  taskReference: string | null
  status: TaskStatus | null
  dueDate: string | null
  clarificationRequired: boolean
  clarificationQuestion: string | null
  languageCode: string | null
  /** Server-generated metadata for an ambiguous relative-date clarification. */
  dateClarification?: TaskQueryDateClarification
}

export type SearchCompleteness = "complete" | "incomplete"

export type TaskQueryDateClarificationKind =
  | "yesterday"
  | "tomorrow"
  | "day_before_yesterday"
  | "day_after_tomorrow"

export interface TaskQueryDateClarificationOption {
  kind: TaskQueryDateClarificationKind
  /** Local calendar date in the validated user timezone. */
  date: string
  /** Display-safe label containing the relative term and absolute date. */
  label: string
}

export interface TaskQueryDateClarification {
  options: TaskQueryDateClarificationOption[]
}

export type TaskResolutionKind =
  | "unique"
  | "ambiguous"
  | "none"
  | "incomplete"
  | "list"
  | "clarification_required"
  | "not_supported"

export interface TaskQueryResolution {
  intent: TaskQueryIntentKind
  resolution: TaskResolutionKind
  searchCompleteness: SearchCompleteness
  tasks: TaskDTO[]
  totalCount: number
  truncated: boolean
  filters: {
    status: TaskStatus | null
    dueDate: string | null
    taskReference: string | null
  }
  languageCode: string | null
  message: string | null
  clarificationQuestion: string | null
  dateClarification?: TaskQueryDateClarification
}

/**
 * Single authoritative guard controlling whether candidates in a query
 * resolution may be selected by the user. Candidate selection is strictly
 * forbidden whenever `searchCompleteness !== "complete"`, regardless of
 * `resolution`, so unverified results can never be promoted as confirmed tasks.
 */
export function canSelectCandidate(
  resolution: TaskQueryResolution | null | undefined,
): boolean {
  if (!resolution || resolution.searchCompleteness !== "complete") {
    return false
  }
  return (
    resolution.resolution === "ambiguous" ||
    resolution.resolution === "list"
  )
}

export class TaskQueryValidationError extends Error {
  constructor(message = "Invalid task query output.") {
    super(message)
    this.name = "TaskQueryValidationError"
  }
}

export const MAX_TASK_REFERENCE_LENGTH = 200
const MAX_CLARIFICATION_LENGTH = 500

const QUERY_INTENT_KEYS: ReadonlySet<string> = new Set([
  "intent",
  "taskReference",
  "status",
  "dueDate",
  "clarificationRequired",
  "clarificationQuestion",
  "languageCode",
])

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const LANGUAGE_PATTERN = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function fail(message: string): never {
  throw new TaskQueryValidationError(message)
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

function parseStatus(value: unknown): TaskStatus | null {
  if (value === undefined || value === null) {
    return null
  }
  if (
    typeof value !== "string" ||
    !(TASK_STATUSES as readonly string[]).includes(value)
  ) {
    fail(`"status" must be one of: ${TASK_STATUSES.join(", ")} or null.`)
  }
  return value as TaskStatus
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

function parseLanguageCode(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null
  }
  if (typeof value !== "string" || !LANGUAGE_PATTERN.test(value.trim())) {
    fail('"languageCode" must be a BCP-47 language code or null.')
  }
  return value.trim()
}

/** Rejects task references that carry no searchable letters or digits. */
function isMeaningfulReference(value: string): boolean {
  return /[\p{L}\p{N}]/u.test(value)
}

/**
 * Strictly validates an untrusted model response into a {@link TaskQueryIntent}.
 * Rejects unknown fields (including any AI-generated `id`, `taskId`,
 * `organizationId`, `createdBy`, `sql`, etc.), invalid status/date/language
 * filters, missing references, and contradictory clarification flags.
 */
export function parseTaskQueryIntent(raw: unknown): TaskQueryIntent {
  if (!isPlainObject(raw)) {
    fail("Task query intent must be an object.")
  }

  for (const key of Object.keys(raw)) {
    if (!QUERY_INTENT_KEYS.has(key)) {
      fail("Task query intent contains an unexpected field.")
    }
  }

  const intent = raw.intent
  if (
    typeof intent !== "string" ||
    !(TASK_QUERY_INTENTS as readonly string[]).includes(intent)
  ) {
    fail(
      `"intent" must be one of: ${TASK_QUERY_INTENTS.join(", ")}.`,
    )
  }

  if (typeof raw.clarificationRequired !== "boolean") {
    fail('"clarificationRequired" must be a boolean.')
  }

  const taskReference = parseOptionalText(
    raw.taskReference,
    "taskReference",
    MAX_TASK_REFERENCE_LENGTH,
  )
  const status = parseStatus(raw.status)
  const dueDate = parseLocalDate(raw.dueDate)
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

  if (intent === "FIND_TASK" || intent === "GET_TASK_DETAILS") {
    if (!taskReference || !isMeaningfulReference(taskReference)) {
      fail(`"taskReference" is required for ${intent}.`)
    }
    if (raw.clarificationRequired) {
      fail(`${intent} must not require clarification when a reference is supplied.`)
    }
  } else if (intent === "LIST_TASKS") {
    if (taskReference !== null) {
      fail('"taskReference" must be null for LIST_TASKS.')
    }
    if (raw.clarificationRequired) {
      fail("LIST_TASKS must not require clarification.")
    }
  } else if (intent === "UNCLEAR") {
    if (!raw.clarificationRequired || !clarificationQuestion) {
      fail("UNCLEAR must include a clarification question.")
    }
    if (taskReference !== null || status !== null || dueDate !== null) {
      fail("UNCLEAR must not include task reference or filters.")
    }
  } else {
    // NOT_SUPPORTED
    if (
      taskReference !== null ||
      status !== null ||
      dueDate !== null ||
      raw.clarificationRequired
    ) {
      fail("NOT_SUPPORTED must not include query fields or clarification.")
    }
  }

  return {
    intent: intent as TaskQueryIntentKind,
    taskReference,
    status,
    dueDate,
    clarificationRequired: raw.clarificationRequired,
    clarificationQuestion,
    languageCode,
  }
}
