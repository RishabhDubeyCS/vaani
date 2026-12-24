import { requireOrgContext } from "@/lib/auth/org-context";
import {
  IntentValidationError,
  buildTimeContext,
  isValidTimeZone,
  parseTranscript,
} from "@/lib/voice/intent-contract";
import {
  IntentExtractionError,
  extractTaskIntent,
} from "@/lib/voice/intent-service";
import { ApiError, errorResponse, jsonData, parseJsonObjectBody } from "@/lib/utils/api-error";

/**
 * POST /api/voice/understand — interpret a transcript as a structured task intent.
 *
 * Contract:
 * - Auth: Clerk session with an active organization (`requireOrgContext`),
 *   checked before the request body is read or any AI call is made.
 *   Organization/user identity is never taken from the request.
 * - Input: JSON `{ transcript, timeZone }` with `transcript` ≤5000 characters
 *   and a validated IANA `timeZone`. The server generates the current date and
 *   time in that timezone; client-supplied clocks are never trusted.
 * - Success: `{ data: TaskIntent }` (validated, display-safe preview only).
 * - Errors: `{ error: { code, message } }` — 400 invalid input/timezone,
 *   401/403/503 auth, 502 provider/invalid output, 504 provider timeout.
 * - No database access: this milestone never creates, updates or deletes tasks.
 */
export async function POST(request: Request) {
  try {
    await requireOrgContext();

    const body = await parseJsonObjectBody(request);

    let transcript: string;
    let timeZone: string;
    try {
      transcript = parseTranscript(body.transcript);
      if (!isValidTimeZone(body.timeZone)) {
        throw new ApiError(400, "invalid_timezone", "Invalid IANA timezone.");
      }
      timeZone = body.timeZone;
    } catch (err) {
      if (err instanceof ApiError) {
        throw err;
      }
      throw new ApiError(
        400,
        "invalid_input",
        err instanceof IntentValidationError
          ? err.message
          : "Invalid request input.",
      );
    }

    const timeContext = buildTimeContext(timeZone);
    const intent = await extractTaskIntent(transcript, timeContext);

    return jsonData(intent);
  } catch (err) {
    if (err instanceof IntentExtractionError) {
      return errorResponse(new ApiError(err.status, err.code, err.message));
    }
    return errorResponse(err);
  }
}
