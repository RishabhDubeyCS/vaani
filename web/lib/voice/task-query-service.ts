import "server-only"

import {
  SarvamConfigError,
  SarvamEmptyResponseError,
  chatCompletion,
  type SarvamChatMessage,
} from "@/lib/sarvam/client"
import type { IntentTimeContext } from "@/lib/voice/intent-contract"

import {
  TaskQueryValidationError,
  parseTaskQueryIntent,
  type TaskQueryIntent,
} from "./task-query-contract"
import {
  buildRelativeDateClarification,
  correctBroadTaskQueryIntent,
  interpretRelativeTaskDate,
  isTaskDateLookup,
} from "./task-query-heuristics"

export type TaskQueryExtractionErrorCode =
  | "sarvam_not_configured"
  | "sarvam_empty_response"
  | "query_timeout"
  | "ai_provider_failed"
  | "query_invalid_json"
  | "query_invalid_output"

export class TaskQueryExtractionError extends Error {
  readonly code: TaskQueryExtractionErrorCode
  readonly status: number

  constructor(code: TaskQueryExtractionErrorCode, message: string, status: number) {
    super(message)
    this.name = "TaskQueryExtractionError"
    this.code = code
    this.status = status
  }
}

const QUERY_TIMEOUT_MS = 60_000

const SYSTEM_PROMPT = `You are Vaani's multilingual READ-ONLY task query parser.
You understand Hindi (Devanagari and Romanised), English, and Hinglish code-mixed speech.

Your ONLY job is to interpret a user's request to find, list, or inspect existing tasks.
Never create, update, complete, or delete tasks. Never generate task IDs, organisation IDs,
SQL, Prisma queries, URLs, markdown, or prose.
Return ONLY one JSON object with exactly these keys:
{
  "intent": "FIND_TASK" | "LIST_TASKS" | "GET_TASK_DETAILS" | "UNCLEAR" | "NOT_SUPPORTED",
  "taskReference": string | null,
  "status": "pending" | "in_progress" | "completed" | null,
  "dueDate": "YYYY-MM-DD" | null,
  "clarificationRequired": boolean,
  "clarificationQuestion": string | null,
  "languageCode": string | null
}

Rules:
- FIND_TASK: the user wants to locate a specific existing task (e.g. "Find my React project",
  "Mera database assignment find karo", "Where is my backend API task?").
  Extract a concise human-readable "taskReference" (strip filler words like "find my" / "mera").
  Leave "status" and "dueDate" null unless explicitly requested as filters.
- GET_TASK_DETAILS: the user asks for details (due date, priority, status, description) of a
  specific existing task (e.g. "Mera database assignment kab due hai?",
  "What is the priority of my React project?").
  Extract a concise "taskReference".
- LIST_TASKS: the user wants to list/show tasks, optionally filtered by status or due date
  (e.g. "Show my pending tasks", "Mere completed tasks dikhao", "Show all my tasks",
  "Which tasks are due tomorrow?").
  "taskReference" MUST be null. Map status only to "pending", "in_progress", or "completed"
  (use null for "all" or unspecified). Resolve relative dates against the server-supplied clock.
- UNCLEAR: the reference or query is too vague to search reliably (e.g. "wo wala kaam dikhao",
  "find that thing"). Set "taskReference": null, "status": null, "dueDate": null,
  "clarificationRequired": true, and provide a short "clarificationQuestion" in the user's language.
- NOT_SUPPORTED: the user asks to create, update, edit, complete, mark done, delete, or perform
  any mutating or non-task operation (e.g. "Create a task", "Delete my React project",
  "Mark database assignment done"). Set "taskReference": null, "status": null, "dueDate": null,
  "clarificationRequired": false, "clarificationQuestion": null.
- "languageCode": BCP-47 code such as "en-IN" or "hi-IN" when detectable, else null.
- Never invent a task reference, status, or due date. Never guess when ambiguous.

Date resolution:
- The server supplies the authoritative current local date, current local time, and IANA timezone.
- Resolve relative expressions ("today", "tomorrow", "aaj", "kal", "next Monday") against that clock.
- "कल"/"kal" and "परसों"/"parson" are ambiguous in Hindi. When they appear in a
  task lookup without an explicit modifier such as "पिछले" or "आने वाला", return
  UNCLEAR and ask whether the user means yesterday or tomorrow. Never guess.
- A named subject or category (for example "Java project", "mathematics assignment",
  or "Java-related tasks") is FIND_TASK, even when the user says "show" or "dikhao".
  Use LIST_TASKS only for an explicit collection request such as "all my tasks",
  "mere saare pending tasks", or "which tasks are due tomorrow".

Examples:
1. "Find my React project." ->
   {"intent":"FIND_TASK","taskReference":"React project","status":null,"dueDate":null,"clarificationRequired":false,"clarificationQuestion":null,"languageCode":"en-IN"}
2. "Show my pending tasks." ->
   {"intent":"LIST_TASKS","taskReference":null,"status":"pending","dueDate":null,"clarificationRequired":false,"clarificationQuestion":null,"languageCode":"en-IN"}
3. "Mere completed tasks dikhao." ->
   {"intent":"LIST_TASKS","taskReference":null,"status":"completed","dueDate":null,"clarificationRequired":false,"clarificationQuestion":null,"languageCode":"hi-IN"}
4. "Mera database assignment kab due hai?" ->
   {"intent":"GET_TASK_DETAILS","taskReference":"database assignment","status":null,"dueDate":null,"clarificationRequired":false,"clarificationQuestion":null,"languageCode":"hi-IN"}
5. "Which tasks are due tomorrow?" ->
   {"intent":"LIST_TASKS","taskReference":null,"status":null,"dueDate":"<tomorrow YYYY-MM-DD>","clarificationRequired":false,"clarificationQuestion":null,"languageCode":"en-IN"}
6. "Wo wala kaam dikhao." ->
   {"intent":"UNCLEAR","taskReference":null,"status":null,"dueDate":null,"clarificationRequired":true,"clarificationQuestion":"Aap kis task ko dekhna chahte hain?","languageCode":"hi-IN"}
7. "Delete my React project." ->
   {"intent":"NOT_SUPPORTED","taskReference":null,"status":null,"dueDate":null,"clarificationRequired":false,"clarificationQuestion":null,"languageCode":"en-IN"}`

function extractJsonObject(content: string): unknown {
  let candidate = content.trim()
  if (candidate.startsWith("```")) {
    candidate = candidate.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")
  }
  try {
    return JSON.parse(candidate) as unknown
  } catch {
    throw new TaskQueryExtractionError(
      "query_invalid_json",
      "The AI service returned malformed JSON.",
      502,
    )
  }
}

function classifyProviderError(err: unknown): TaskQueryExtractionError {
  if (err instanceof TaskQueryExtractionError) {
    return err
  }
  if (err instanceof SarvamConfigError) {
    return new TaskQueryExtractionError(
      "sarvam_not_configured",
      "AI service is not configured.",
      503,
    )
  }
  if (err instanceof SarvamEmptyResponseError) {
    return new TaskQueryExtractionError(
      "sarvam_empty_response",
      "AI service returned an empty response.",
      502,
    )
  }
  if (
    err instanceof Error &&
    (err.name === "AbortError" ||
      err.name === "TimeoutError" ||
      /timed?\s*out/i.test(err.message))
  ) {
    return new TaskQueryExtractionError(
      "query_timeout",
      "AI service timed out.",
      504,
    )
  }
  return new TaskQueryExtractionError(
    "ai_provider_failed",
    "AI service could not understand the task query.",
    502,
  )
}

/**
 * Interprets a validated transcript as a read-only {@link TaskQueryIntent}.
 * Reuses the shared Sarvam chat client and validates every output against
 * `parseTaskQueryIntent`. Never accesses the database or logs transcript text.
 */
export async function extractTaskQueryIntent(
  transcript: string,
  timeContext: IntentTimeContext,
): Promise<TaskQueryIntent> {
  const relativeDate = interpretRelativeTaskDate(transcript, timeContext)
  if (relativeDate?.kind === "ambiguous" && isTaskDateLookup(transcript)) {
    return buildRelativeDateClarification(transcript, timeContext)
  }
  if (relativeDate?.kind === "invalid_context" && isTaskDateLookup(transcript)) {
    return buildRelativeDateClarification(transcript, timeContext)
  }

  const messages: SarvamChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: `Current local date: ${timeContext.referenceDate}
Current local time (24-hour): ${timeContext.referenceTime}
Timezone: ${timeContext.timeZone}

Query: ${transcript}`,
    },
  ]

  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    const content = await Promise.race([
      chatCompletion(messages),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("Task query extraction timed out.")),
          QUERY_TIMEOUT_MS,
        )
      }),
    ])

    const parsed = extractJsonObject(content)
    try {
      const validated = parseTaskQueryIntent(parsed)
      const corrected = correctBroadTaskQueryIntent(validated, transcript)
      if (
        relativeDate?.kind === "unambiguous" &&
        corrected.intent !== "UNCLEAR" &&
        corrected.intent !== "NOT_SUPPORTED"
      ) {
        return { ...corrected, dueDate: relativeDate.date }
      }
      return corrected
    } catch (err) {
      if (err instanceof TaskQueryValidationError) {
        throw new TaskQueryExtractionError(
          "query_invalid_output",
          "AI service returned an invalid task query.",
          502,
        )
      }
      throw err
    }
  } catch (err) {
    throw classifyProviderError(err)
  } finally {
    if (timer !== null) {
      clearTimeout(timer)
    }
  }
}
