import "server-only"

import {
  SarvamConfigError,
  SarvamEmptyResponseError,
  chatCompletion,
  type SarvamChatMessage,
} from "@/lib/sarvam/client"

import {
  IntentValidationError,
  parseTaskIntent,
  type IntentTimeContext,
  type TaskIntent,
} from "./intent-contract"

export type IntentExtractionErrorCode =
  | "sarvam_not_configured"
  | "sarvam_empty_response"
  | "intent_timeout"
  | "ai_provider_failed"
  | "intent_invalid_json"
  | "intent_invalid_output"

export class IntentExtractionError extends Error {
  readonly code: IntentExtractionErrorCode
  readonly status: number

  constructor(code: IntentExtractionErrorCode, message: string, status: number) {
    super(message)
    this.name = "IntentExtractionError"
    this.code = code
    this.status = status
  }
}

const INTENT_TIMEOUT_MS = 60_000

const SYSTEM_PROMPT = `You are Vaani's multilingual intent parser for a voice task assistant.
You understand Hindi (Devanagari and Romanised), English, and Hinglish code-mixed speech.

Your ONLY job is to interpret a user's spoken transcript as a structured task intent.
Never create, update, delete, or claim to have performed any action. Never output prose,
markdown, or explanations. Return ONLY one JSON object with exactly these keys:
{
  "intent": "CREATE_TASK" | "NOT_SUPPORTED" | "UNCLEAR",
  "title": string | null,
  "description": string | null,
  "dueDate": "YYYY-MM-DD" | null,
  "dueTime": "HH:mm" | null,
  "priority": "low" | "medium" | "high",
  "languageCode": string | null,
  "clarificationRequired": boolean,
  "clarificationQuestion": string | null
}

Rules:
- CREATE_TASK: the user clearly asks to create/do/remember a task. "title" is required,
  concise and actionable, preserving meaning without inventing requirements. Translate or
  normalise mixed-language wording into a clear title.
- NOT_SUPPORTED: the user asks for an action outside creating a new task. This includes
  deleting/removing/clearing tasks, updating/editing/marking existing tasks done,
  listing/showing/filtering tasks, cancelling existing tasks, reminders/alarms,
  calendar events, messages, calls, or any other operation. This applies even if the
  wording is grammatically imperfect (e.g. "Delete all my complete task").
  For NOT_SUPPORTED you MUST output exactly: "intent": "NOT_SUPPORTED",
  "title": null, "description": null, "dueDate": null, "dueTime": null,
  "priority": "medium", "clarificationRequired": false,
  "clarificationQuestion": null. NEVER copy the requested action into "title" or
  "description", never extract a date/time, never ask a clarifying question, and
  never execute or claim to have performed the operation. Set "languageCode" to the
  detected language of the input (e.g. "en-IN", "hi-IN"), or null if undetectable.
- UNCLEAR: the task cannot be reliably identified (e.g. "kal wala kaam"). "title" must be
  null, clarificationRequired must be true, and clarificationQuestion must be a short
  question in the user's language. Never invent a title.
- "description" is optional context; use null when unnecessary.
- "dueDate" is a local calendar date in YYYY-MM-DD; "dueTime" is local 24-hour HH:mm.
  Use null when no date or time is stated. Never guess a date or time.
- "priority" defaults to "medium". Use "high" only when the user explicitly indicates
  high importance or urgency; never infer high priority merely because a task sounds urgent.
- "languageCode" is a BCP-47 code such as "hi-IN" or "en-IN" when detectable, else null.
  Never invent a detection result.
- "clarificationRequired" is true only when a necessary detail cannot be understood
  confidently; in that case "clarificationQuestion" must be a concise question in the
  user's language. Otherwise "clarificationQuestion" must be null.
- If the user gives a vague time of day (e.g. "afternoon", "shaam") without an exact time,
  do not invent a time; ask for clarification only if an exact time is necessary.

Date/time resolution:
- The server supplies the authoritative current local date, current local time and IANA
  timezone. Resolve relative expressions ("today", "tomorrow", "day after tomorrow",
  "next Monday", "aaj", "kal", "kal subah 10 baje", "Monday ko") against that date and
  timezone. Do not use any other clock.
- If a relative expression is ambiguous or cannot be resolved confidently, do not guess.

Examples:
1. Hindi CREATE_TASK: "मुझे कल सुबह 10 बजे database assignment पूरा करना है।"
   -> CREATE_TASK, title "Complete database assignment", dueDate = tomorrow, dueTime "10:00".
2. English CREATE_TASK: "Remind me to finish my project tomorrow afternoon."
   -> CREATE_TASK, title "Finish my project", dueDate = tomorrow, dueTime null.
3. Hinglish CREATE_TASK: "Kal mujhe React project complete karna hai."
   -> CREATE_TASK, title "Complete React project", dueDate = tomorrow, dueTime null.
4. Priority: "Complete the API security bug today. It is very important."
   -> CREATE_TASK, title "Complete API security bug", dueDate = today, priority "high".
5. Unclear: "Kal wala kaam karna hai."
   -> UNCLEAR, title null, clarificationRequired true, clarificationQuestion in Hindi.

Unsupported few-shot examples (exact JSON output, adapt languageCode to the input language):
- "Delete all my completed tasks." ->
  {"intent":"NOT_SUPPORTED","title":null,"description":null,"dueDate":null,"dueTime":null,"priority":"medium","languageCode":"en-IN","clarificationRequired":false,"clarificationQuestion":null}
- "Delete all my complete task." ->
  {"intent":"NOT_SUPPORTED","title":null,"description":null,"dueDate":null,"dueTime":null,"priority":"medium","languageCode":"en-IN","clarificationRequired":false,"clarificationQuestion":null}
- "Delete my tasks." ->
  {"intent":"NOT_SUPPORTED","title":null,"description":null,"dueDate":null,"dueTime":null,"priority":"medium","languageCode":"en-IN","clarificationRequired":false,"clarificationQuestion":null}
- "Update my existing tasks." ->
  {"intent":"NOT_SUPPORTED","title":null,"description":null,"dueDate":null,"dueTime":null,"priority":"medium","languageCode":"en-IN","clarificationRequired":false,"clarificationQuestion":null}
- "Show all my completed tasks." ->
  {"intent":"NOT_SUPPORTED","title":null,"description":null,"dueDate":null,"dueTime":null,"priority":"medium","languageCode":"en-IN","clarificationRequired":false,"clarificationQuestion":null}
- "Cancel my existing task." ->
  {"intent":"NOT_SUPPORTED","title":null,"description":null,"dueDate":null,"dueTime":null,"priority":"medium","languageCode":"en-IN","clarificationRequired":false,"clarificationQuestion":null}
- Hindi "मेरे सभी पूरे हुए कार्य हटा दो।" ->
  {"intent":"NOT_SUPPORTED","title":null,"description":null,"dueDate":null,"dueTime":null,"priority":"medium","languageCode":"hi-IN","clarificationRequired":false,"clarificationQuestion":null}
- Hinglish "Mere completed tasks delete kar do." ->
  {"intent":"NOT_SUPPORTED","title":null,"description":null,"dueDate":null,"dueTime":null,"priority":"medium","languageCode":"hi-IN","clarificationRequired":false,"clarificationQuestion":null}`

function extractJsonObject(content: string): unknown {
  let candidate = content.trim()
  if (candidate.startsWith("```")) {
    candidate = candidate.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")
  }
  try {
    return JSON.parse(candidate) as unknown
  } catch {
    throw new IntentExtractionError(
      "intent_invalid_json",
      "The AI service returned malformed JSON.",
      502,
    )
  }
}

function classifyProviderError(err: unknown): IntentExtractionError {
  if (err instanceof IntentExtractionError) {
    return err
  }
  if (err instanceof SarvamConfigError) {
    return new IntentExtractionError(
      "sarvam_not_configured",
      "AI service is not configured.",
      503,
    )
  }
  if (err instanceof SarvamEmptyResponseError) {
    return new IntentExtractionError(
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
    return new IntentExtractionError(
      "intent_timeout",
      "AI service timed out.",
      504,
    )
  }
  return new IntentExtractionError(
    "ai_provider_failed",
    "AI service could not understand the request.",
    502,
  )
}

/**
 * Interprets a validated transcript into a structured {@link TaskIntent}.
 * Uses the shared Sarvam chat client and validates every model output against
 * the Phase 1 contract before returning it. Never touches the database.
 */
export async function extractTaskIntent(
  transcript: string,
  timeContext: IntentTimeContext,
): Promise<TaskIntent> {
  const messages: SarvamChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: `Current local date: ${timeContext.referenceDate}
Current local time (24-hour): ${timeContext.referenceTime}
Timezone: ${timeContext.timeZone}

Transcript: ${transcript}`,
    },
  ]

  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    const content = await Promise.race([
      chatCompletion(messages),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("Intent extraction timed out.")),
          INTENT_TIMEOUT_MS,
        )
      }),
    ])

    const parsed = extractJsonObject(content)
    try {
      return parseTaskIntent(parsed)
    } catch (err) {
      if (err instanceof IntentValidationError) {
        throw new IntentExtractionError(
          "intent_invalid_output",
          "AI service returned an invalid structured result.",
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
