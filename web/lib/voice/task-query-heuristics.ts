import type { IntentTimeContext } from "@/lib/voice/intent-contract"
import type {
  TaskQueryDateClarification,
  TaskQueryDateClarificationOption,
  TaskQueryIntent,
} from "@/lib/voice/task-query-contract"

type RelativeDateInterpretation =
  | { kind: "unambiguous"; date: string }
  | { kind: "ambiguous"; options: TaskQueryDateClarification }
  | { kind: "invalid_context" }

const QUERY_FILLER_WORDS = new Set([
  "a",
  "an",
  "the",
  "my",
  "me",
  "mera",
  "meri",
  "mere",
  "mujhe",
  "mujhko",
  "please",
  "find",
  "show",
  "display",
  "list",
  "get",
  "open",
  "check",
  "where",
  "locate",
  "search",
  "dikhao",
  "dikha",
  "dikhana",
  "batao",
  "dhundo",
  "dhoondo",
  "use",
  "karo",
  "ka",
  "ki",
  "ke",
  "ko",
  "wala",
  "wali",
  "wale",
  "kaam",
  "task",
  "tasks",
  "काम",
  "कार्य",
  "मुझे",
  "मेरा",
  "मेरी",
  "मेरे",
  "दिखाओ",
  "दिखाना",
  "ढूंढो",
  "ढूँढो",
  "खोजो",
  "करो",
  "का",
  "की",
  "के",
  "को",
  "वाला",
  "वाली",
  "वाले",
])

const DATE_WORDS = new Set([
  "today",
  "tomorrow",
  "yesterday",
  "aaj",
  "kal",
  "parson",
  "pichle",
  "pichhla",
  "pichhle",
  "aane",
  "आज",
  "कल",
  "परसों",
  "पिछले",
  "पिछला",
  "आने",
  "due",
  "date",
  "on",
  "for",
  "day",
  "before",
  "after",
])

const VAGUE_REFERENCES = new Set([
  "that",
  "thing",
  "it",
  "one",
  "wo",
  "wahi",
  "वो",
  "वही",
])

function normalizeQueryText(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function hasPhrase(normalized: string, phrase: string): boolean {
  return ` ${normalized} `.includes(` ${phrase} `)
}

function isValidLocalDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (
    year < 1970 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false
  }
  const check = new Date(Date.UTC(year, month - 1, day))
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  )
}

function shiftLocalDate(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split("-").map(Number)
  const shifted = new Date(Date.UTC(year!, month! - 1, day! + days))
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-${String(shifted.getUTCDate()).padStart(2, "0")}`
}

function formatAbsoluteDate(date: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "UTC",
    dateStyle: "long",
  }).format(new Date(`${date}T00:00:00.000Z`))
}

function dateOptions(
  referenceDate: string,
  relative: "kal" | "parson",
): TaskQueryDateClarification {
  const firstDate = shiftLocalDate(referenceDate, relative === "kal" ? -1 : -2)
  const secondDate = shiftLocalDate(referenceDate, relative === "kal" ? 1 : 2)
  const options: TaskQueryDateClarificationOption[] = [
    {
      kind: relative === "kal" ? "yesterday" : "day_before_yesterday",
      date: firstDate,
      label: `${relative === "kal" ? "Yesterday" : "Day before yesterday"} — ${formatAbsoluteDate(firstDate)}`,
    },
    {
      kind: relative === "kal" ? "tomorrow" : "day_after_tomorrow",
      date: secondDate,
      label: `${relative === "kal" ? "Tomorrow" : "Day after tomorrow"} — ${formatAbsoluteDate(secondDate)}`,
    },
  ]
  return { options }
}

function explicitLocalDate(normalized: string): string | null {
  const match = /(^|\s)(\d{4}-\d{2}-\d{2})(?=\s|$)/.exec(normalized)
  return match && isValidLocalDate(match[2]!) ? match[2]! : null
}

function isHindiOrHinglish(value: string): boolean {
  if (/[\u0900-\u097F]/u.test(value)) return true
  const normalized = normalizeQueryText(value)
  return [
    "mujhe",
    "mera",
    "meri",
    "mere",
    "kal",
    "aaj",
    "parson",
    "dikhao",
    "dikhana",
    "karo",
    "wala",
  ].some((word) => hasPhrase(normalized, word))
}

function hasTaskLookupLanguage(normalized: string): boolean {
  return [
    "task",
    "tasks",
    "assignment",
    "project",
    "काम",
    "कार्य",
    "असाइनमेंट",
    "प्रोजेक्ट",
    "find",
    "show",
    "locate",
    "ढूंढो",
    "ढूँढो",
    "खोजो",
    "दिखाओ",
    "दिखाना",
  ].some((word) => hasPhrase(normalized, word))
}

/**
 * Extracts a subject only for the narrow case where the AI returned
 * LIST_TASKS without a reference. This is a correction guard, not a
 * replacement for the model's multilingual understanding.
 */
export function inferTaskReference(transcript: string): string | null {
  const normalized = normalizeQueryText(transcript)
    .replace(/\b\d{4}-\d{2}-\d{2}\b/gu, " ")
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  const words = normalized
    .split(" ")
    .filter(
      (word) =>
        word.length > 0 &&
        !QUERY_FILLER_WORDS.has(word) &&
        !DATE_WORDS.has(word),
    )

  const reference = words.join(" ").trim()
  if (!reference || words.every((word) => VAGUE_REFERENCES.has(word))) {
    return null
  }
  if (
    words.every((word) =>
      [
        "pending",
        "completed",
        "in",
        "progress",
        "all",
        "every",
        "सारे",
        "सभी",
        "सब",
      ].includes(word),
    )
  ) {
    return null
  }
  return reference
}

function isExplicitCollectionQuery(transcript: string): boolean {
  const normalized = normalizeQueryText(transcript)
  return (
    [
      "all",
      "every",
      "saare",
      "sare",
      "sabhi",
      "sab",
      "सारे",
      "सभी",
      "सब",
    ].some((word) => hasPhrase(normalized, word)) ||
    /(pending|completed|in progress|pending वाले|पूरे|अधूरे)\s+(task|tasks|काम|कार्य)/u.test(
      normalized,
    ) ||
    /(?:which|what|kaun se|कौन से)\s+(task|tasks|काम|कार्य)/u.test(normalized) ||
    /(?:task|tasks|काम|कार्य)\s+(?:are\s+)?(?:due|की\s+तारीख)/u.test(
      normalized,
    )
  )
}

export function correctBroadTaskQueryIntent(
  intent: TaskQueryIntent,
  transcript: string,
): TaskQueryIntent {
  const inferredReference = inferTaskReference(transcript)
  if (!inferredReference || isExplicitCollectionQuery(transcript)) return intent

  // A date-choice click replays the original transcript with an explicit ISO
  // date. If the provider still treats the original "kal" as ambiguous, the
  // explicit server-issued date plus the named subject is sufficient to safely
  // promote it to the existing FIND_TASK contract.
  if (intent.intent === "UNCLEAR" && explicitLocalDate(normalizeQueryText(transcript))) {
    return {
      ...intent,
      intent: "FIND_TASK",
      taskReference: inferredReference,
      clarificationRequired: false,
      clarificationQuestion: null,
    }
  }

  if (intent.intent !== "LIST_TASKS" || intent.taskReference !== null) {
    return intent
  }

  return {
    ...intent,
    intent: "FIND_TASK",
    taskReference: inferredReference,
  }
}

/**
 * Resolves relative date language against the server-provided local date.
 * `kal`/`परसों` are deliberately ambiguous; no date is guessed for them.
 */
export function interpretRelativeTaskDate(
  transcript: string,
  timeContext: Pick<IntentTimeContext, "referenceDate">,
): RelativeDateInterpretation | null {
  const normalized = normalizeQueryText(transcript)
  const explicit = explicitLocalDate(normalized)
  if (explicit) return { kind: "unambiguous", date: explicit }

  const hasRelativeDate = [
    "today",
    "tomorrow",
    "yesterday",
    "day before yesterday",
    "day after tomorrow",
    "aaj",
    "kal",
    "parson",
    "आज",
    "कल",
    "परसों",
    "पिछले कल",
    "आने वाला कल",
    "pichle kal",
    "pichhla kal",
    "pichhle kal",
    "aane wala kal",
    "aane wale kal",
  ].some((phrase) => hasPhrase(normalized, phrase))

  if (!hasRelativeDate) return null
  if (!isValidLocalDate(timeContext.referenceDate)) {
    return { kind: "invalid_context" }
  }

  const unambiguousOffsets: Array<[string, number]> = [
    ["day before yesterday", -2],
    ["day after tomorrow", 2],
    ["पिछले कल", -1],
    ["pichle kal", -1],
    ["pichhla kal", -1],
    ["pichhle kal", -1],
    ["आने वाला कल", 1],
    ["aane wala kal", 1],
    ["aane wale kal", 1],
    ["yesterday", -1],
    ["tomorrow", 1],
    ["today", 0],
    ["aaj", 0],
    ["आज", 0],
  ]
  for (const [phrase, offset] of unambiguousOffsets) {
    if (hasPhrase(normalized, phrase)) {
      return {
        kind: "unambiguous",
        date: shiftLocalDate(timeContext.referenceDate, offset),
      }
    }
  }

  if (
    hasPhrase(normalized, "kal") ||
    hasPhrase(normalized, "कल")
  ) {
    return {
      kind: "ambiguous",
      options: dateOptions(timeContext.referenceDate, "kal"),
    }
  }
  if (hasPhrase(normalized, "parson") || hasPhrase(normalized, "परसों")) {
    return {
      kind: "ambiguous",
      options: dateOptions(timeContext.referenceDate, "parson"),
    }
  }

  return null
}

export function buildRelativeDateClarification(
  transcript: string,
  timeContext: Pick<IntentTimeContext, "referenceDate">,
): TaskQueryIntent {
  const interpretation = interpretRelativeTaskDate(transcript, timeContext)
  const hindi = isHindiOrHinglish(transcript)
  const normalized = normalizeQueryText(transcript)
  const subject =
    hasPhrase(normalized, "assignment") || hasPhrase(normalized, "असाइनमेंट")
      ? "assignment"
      : "task"

  if (interpretation?.kind === "ambiguous") {
    const isParson =
      interpretation.options.options[0]?.kind === "day_before_yesterday"
    return {
      intent: "UNCLEAR",
      taskReference: null,
      status: null,
      dueDate: null,
      clarificationRequired: true,
      clarificationQuestion: hindi
        ? isParson
          ? `क्या आप दो दिन पहले या दो दिन बाद वाले ${subject} की बात कर रहे हैं?`
          : `आप किस दिन वाले ${subject} की बात कर रहे हैं?`
        : isParson
          ? `Did you mean the day before yesterday or the day after tomorrow for this ${subject}?`
          : `Did you mean yesterday or tomorrow for this ${subject}?`,
      languageCode: hindi ? "hi-IN" : "en-IN",
      dateClarification: interpretation.options,
    }
  }

  return {
    intent: "UNCLEAR",
    taskReference: null,
    status: null,
    dueDate: null,
    clarificationRequired: true,
    clarificationQuestion: hindi
      ? "कृपया इस task के लिए पूरी तारीख बताइए।"
      : "Please provide the exact date for this task.",
    languageCode: hindi ? "hi-IN" : "en-IN",
  }
}

export function isTaskDateLookup(transcript: string): boolean {
  return hasTaskLookupLanguage(normalizeQueryText(transcript))
}

