import { requireOrgContext } from "@/lib/auth/org-context"
import {
  ApiError,
  errorResponse,
  jsonData,
  parseJsonObjectBody,
} from "@/lib/utils/api-error"
import { DueDateConversionError } from "@/lib/voice/due-date"
import {
  IntentValidationError,
  buildTimeContext,
  isValidTimeZone,
  parseTranscript,
} from "@/lib/voice/intent-contract"
import { taskQueryRateLimiter } from "@/lib/voice/rate-limit"
import {
  TaskQueryExtractionError,
  extractTaskQueryIntent,
} from "@/lib/voice/task-query-service"
import { resolveVoiceTaskQuery } from "@/services/voice-task-query-service"

const RESOLVE_KEYS: ReadonlySet<string> = new Set(["transcript", "timeZone"])

/**
 * POST /api/voice/resolve — read-only natural-language task identification.
 *
 * Security contract:
 * - `requireOrgContext()` runs before rate limiting, body parsing, AI calls,
 *   or DB reads. Identity comes exclusively from the verified Clerk session.
 * - Strict key allowlist (`transcript`, `timeZone`); rejects spoofed
 *   `organizationId`, `createdBy`, task IDs, or client-supplied clocks.
 * - Bounded JSON parsing (32 KiB) and per-org/user in-memory rate limiting.
 * - Strictly read-only: never creates, updates, completes, or deletes tasks.
 * - Never exposes raw provider/DB errors or logs transcript contents.
 */
export async function POST(request: Request) {
  try {
    const org = await requireOrgContext()

    const quota = taskQueryRateLimiter.consume(
      `${org.organizationId}:${org.userId}`,
    )
    if (!quota.allowed) {
      throw new ApiError(
        429,
        "rate_limited",
        "Too many task search requests. Try again later.",
      )
    }

    const body = await parseJsonObjectBody(request)

    for (const key of Object.keys(body)) {
      if (!RESOLVE_KEYS.has(key)) {
        throw new ApiError(400, "invalid_input", `"${key}" is not allowed.`)
      }
    }

    let transcript: string
    try {
      transcript = parseTranscript(body.transcript)
    } catch (err) {
      throw new ApiError(
        400,
        "invalid_input",
        err instanceof IntentValidationError
          ? err.message
          : "Invalid transcript.",
      )
    }

    if (!isValidTimeZone(body.timeZone)) {
      throw new ApiError(400, "invalid_timezone", "Invalid IANA timezone.")
    }

    const timeContext = buildTimeContext(body.timeZone)
    const queryIntent = await extractTaskQueryIntent(transcript, timeContext)
    const result = await resolveVoiceTaskQuery(
      org.organizationId,
      queryIntent,
      body.timeZone,
    )

    return jsonData(result)
  } catch (err) {
    if (err instanceof TaskQueryExtractionError) {
      return errorResponse(new ApiError(err.status, err.code, err.message))
    }
    if (err instanceof DueDateConversionError) {
      return errorResponse(new ApiError(400, "invalid_input", err.message))
    }
    return errorResponse(err)
  }
}
