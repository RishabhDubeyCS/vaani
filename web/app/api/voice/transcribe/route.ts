import { SarvamAITimeoutError } from "sarvamai";

import { requireOrgContext } from "@/lib/auth/org-context";
import { SarvamConfigError } from "@/lib/sarvam/client";
import { SARVAM_STT_TIMEOUT_SECONDS } from "@/lib/sarvam/config";
import {
  SarvamTranscriptionEmptyError,
  SarvamTranscriptionError,
  transcribeSpeech,
} from "@/lib/sarvam/speech";
import { ApiError, errorResponse, jsonData } from "@/lib/utils/api-error";
import { readMultipartAudioFile } from "@/lib/voice/multipart";
import { transcriptionRateLimiter } from "@/lib/voice/rate-limit";

/**
 * POST /api/voice/transcribe — transcribe one browser-recorded audio clip.
 *
 * Contract:
 * - Auth: Clerk session with an active organization (`requireOrgContext`),
 *   checked before the request body is read or any paid call is made.
 *   Organization/user identity is never taken from the request.
 * - Input: `multipart/form-data` with a single file field named `audio`
 *   (allowlisted audio MIME types, ≤1 MiB actual bytes; other fields are
 *   ignored, including any client-supplied duration).
 * - Success: `{ data: { transcript, languageCode, languageProbability, requestId } }`.
 * - Errors: `{ error: { code, message } }` — 400 invalid/missing/empty,
 *   401/403 auth, 413 oversized, 415 unsupported type, 429 rate limited,
 *   502 empty/provider failure, 503 Sarvam not configured, 504 timeout.
 *   Raw provider messages, audio contents and transcripts are never logged
 *   or forwarded.
 * - Rate limiting is a temporary in-memory per-user/org guard (see
 *   `lib/voice/rate-limit.ts` for its documented limitation).
 */
export async function POST(request: Request) {
  try {
    const org = await requireOrgContext();

    const quota = transcriptionRateLimiter.consume(
      `${org.organizationId}:${org.userId}`,
    );

    if (!quota.allowed) {
      throw new ApiError(
        429,
        "rate_limited",
        "Too many transcription requests. Try again later.",
      );
    }

    const { bytes, mimeType, extension } =
      await readMultipartAudioFile(request);

    // Reconstruct a File with a server-chosen name (never the client's
    // filename) and the validated base MIME type, for the SDK upload.
    const file = new File([new Uint8Array(bytes)], `recording.${extension}`, {
      type: mimeType,
    });

    const controller = new AbortController();
    const abortFromRequest = () => controller.abort();
    if (request.signal.aborted) {
      controller.abort();
    } else {
      request.signal.addEventListener("abort", abortFromRequest, { once: true });
    }
    const timer = setTimeout(
      () => controller.abort(),
      SARVAM_STT_TIMEOUT_SECONDS * 1000,
    );

    try {
      const result = await transcribeSpeech(file, {
        timeoutSeconds: SARVAM_STT_TIMEOUT_SECONDS,
        signal: controller.signal,
      });

      return jsonData({
        transcript: result.transcript,
        languageCode: result.languageCode,
        languageProbability: result.languageProbability,
        requestId: result.requestId,
      });
    } catch (err) {
      if (err instanceof SarvamConfigError) {
        throw new ApiError(
          503,
          "sarvam_not_configured",
          "AI service is not configured.",
        );
      }

      if (err instanceof SarvamTranscriptionEmptyError) {
        throw new ApiError(
          502,
          "sarvam_empty_response",
          "AI service returned an empty transcription.",
        );
      }

      if (err instanceof SarvamTranscriptionError) {
        throw new ApiError(
          isTimeoutFailure(err.cause) ? 504 : 502,
          isTimeoutFailure(err.cause)
            ? "sarvam_timeout"
            : "sarvam_transcription_failed",
          isTimeoutFailure(err.cause)
            ? "AI service timed out."
            : "AI service could not transcribe the audio.",
        );
      }

      throw err;
    } finally {
      request.signal.removeEventListener("abort", abortFromRequest);
      clearTimeout(timer);
    }
  } catch (err) {
    return errorResponse(err);
  }
}

function isTimeoutFailure(cause: unknown): boolean {
  if (cause instanceof SarvamAITimeoutError) {
    return true;
  }

  return (
    cause instanceof Error &&
    (cause.name === "AbortError" || cause.name === "TimeoutError")
  );
}
