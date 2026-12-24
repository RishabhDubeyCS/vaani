import { requireOrgContext } from "@/lib/auth/org-context";
import { ApiError, errorResponse, jsonData, parseJsonObjectBody } from "@/lib/utils/api-error";
import {
  DueDateConversionError,
  convertLocalDueDateTime,
} from "@/lib/voice/due-date";
import {
  IntentValidationError,
  isValidTimeZone,
  parseTranscript,
} from "@/lib/voice/intent-contract";
import { createVoiceTask } from "@/services/task-service";

/**
 * POST /api/voice/execute — execute a confirmed voice CREATE_TASK command.
 *
 * Security contract:
 * - `requireOrgContext()` runs before any body parsing or DB work.
 * - Organization/user identity comes exclusively from the verified Clerk
 *   session; `source: "voice"` and `sourceTranscript` are server-assigned.
 * - `confirmed: true` is a UI workflow gate, not a security boundary;
 *   authentication and strict server-side validation are authoritative.
 * - Only CREATE_TASK is supported in this phase; no direct Prisma mutations.
 * - Success matches POST /api/tasks: `{ data: TaskDTO }` with status 201.
 * - Limitation: no database-level idempotency key exists yet because the
 *   schema is intentionally unchanged in Phase 3C.1. Clients must not blindly
 *   retry uncertain network failures.
 */
const VOICE_EXECUTE_KEYS: ReadonlySet<string> = new Set([
  "operation",
  "confirmed",
  "transcript",
  "timeZone",
  "title",
  "description",
  "dueDate",
  "dueTime",
  "priority",
]);

export async function POST(request: Request) {
  try {
    const org = await requireOrgContext();
    const body = await parseJsonObjectBody(request);

    for (const key of Object.keys(body)) {
      if (!VOICE_EXECUTE_KEYS.has(key)) {
        throw new ApiError(400, "invalid_input", `"${key}" is not allowed.`);
      }
    }

    if (body.operation !== "CREATE_TASK") {
      throw new ApiError(
        400,
        "unsupported_operation",
        "Only CREATE_TASK is supported.",
      );
    }

    if (body.confirmed !== true) {
      throw new ApiError(
        400,
        "confirmation_required",
        "Explicit confirmation is required.",
      );
    }

    let transcript: string;
    try {
      transcript = parseTranscript(body.transcript);
    } catch (err) {
      throw new ApiError(
        400,
        "invalid_input",
        err instanceof IntentValidationError
          ? err.message
          : "Invalid transcript.",
      );
    }

    if (!isValidTimeZone(body.timeZone)) {
      throw new ApiError(400, "invalid_timezone", "Invalid IANA timezone.");
    }

    if (
      body.dueDate !== undefined &&
      body.dueDate !== null &&
      typeof body.dueDate !== "string"
    ) {
      throw new ApiError(
        400,
        "invalid_input",
        '"dueDate" must be a YYYY-MM-DD string or null.',
      );
    }

    if (
      body.dueTime !== undefined &&
      body.dueTime !== null &&
      typeof body.dueTime !== "string"
    ) {
      throw new ApiError(
        400,
        "invalid_input",
        '"dueTime" must be a 24-hour HH:mm string or null.',
      );
    }

    let dueDate: Date | null;
    try {
      dueDate = convertLocalDueDateTime(
        body.dueDate,
        body.dueTime,
        body.timeZone,
      );
    } catch (err) {
      if (err instanceof DueDateConversionError) {
        throw new ApiError(
          400,
          err.code === "clarification_required"
            ? "clarification_required"
            : "invalid_input",
          err.message,
        );
      }
      throw err;
    }

    const task = await createVoiceTask(
      org.organizationId,
      org.userId,
      {
        title: body.title,
        ...(body.description !== undefined
          ? { description: body.description }
          : {}),
        dueDate,
        ...(body.priority !== undefined ? { priority: body.priority } : {}),
      },
      transcript,
    );

    return jsonData(task, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
