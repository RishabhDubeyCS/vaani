import "server-only";

import type { SarvamAIClient } from "sarvamai";

import { getSarvamClient, SarvamConfigError } from "./client";
import {
  SARVAM_STT_LANGUAGE_CODE,
  SARVAM_STT_MODE,
  SARVAM_STT_MODEL,
  SARVAM_STT_TIMEOUT_SECONDS,
} from "./config";

/**
 * Server-side speech-to-text wrapper around the shared Sarvam client
 * singleton (see `./client.ts`). Kept separate from the chat client so the
 * working chat implementation is untouched and this wrapper stays unit-
 * testable by mocking `getSarvamClient`.
 */

/** Audio input accepted by the SDK's transcribe endpoint (File/Blob/stream/…). */
export type TranscriptionFile = Parameters<
  SarvamAIClient["speechToText"]["transcribe"]
>[0]["file"];

/** Typed transcription result: transcript plus detected-language metadata. */
export interface TranscriptionResult {
  /** Trimmed transcript text (never empty — see {@link SarvamTranscriptionEmptyError}). */
  transcript: string;
  /** Detected BCP-47 language (e.g. `"hi-IN"`), or `null` when undetected. */
  languageCode: string | null;
  /** Detection confidence 0–1; present when auto-detecting, else `null`. */
  languageProbability: number | null;
  /** Provider request id for support/debugging, or `null` when not returned. */
  requestId: string | null;
}

export interface TranscribeSpeechOptions {
  /** Per-request timeout in seconds (default {@link SARVAM_STT_TIMEOUT_SECONDS}). */
  timeoutSeconds?: number;
  /** Optional abort signal propagated to the SDK request. */
  signal?: AbortSignal;
}

/**
 * Thrown when Sarvam returns no usable transcript (missing/blank text).
 * The message is safe to log server-side; route handlers should map it to a
 * generic API error (same convention as `SarvamEmptyResponseError`).
 */
export class SarvamTranscriptionEmptyError extends Error {
  constructor(languageCode: string | undefined) {
    super(
      `Sarvam returned no transcript (language_code: ${
        languageCode ?? "unknown"
      }).`,
    );
    this.name = "SarvamTranscriptionEmptyError";
  }
}

/**
 * Thrown when the provider call itself fails (network, 4xx/5xx, timeout…).
 * The message is intentionally generic — raw provider errors (which can
 * embed request details) are retained only on `cause` for server-side
 * logging and must never be forwarded to clients.
 */
export class SarvamTranscriptionError extends Error {
  constructor(cause: unknown) {
    super("Sarvam transcription failed.", { cause });
    this.name = "SarvamTranscriptionError";
  }
}

/**
 * Transcribes one audio file with the configured Saaras model/mode and
 * automatic language detection.
 *
 * Throws {@link SarvamConfigError} when `SARVAM_API_KEY` is not configured
 * (propagated untouched from the shared client), {@link
 * SarvamTranscriptionEmptyError} when no transcript text comes back, and
 * {@link SarvamTranscriptionError} for any other provider failure.
 */
export async function transcribeSpeech(
  file: TranscriptionFile,
  options: TranscribeSpeechOptions = {},
): Promise<TranscriptionResult> {
  const client = getSarvamClient();

  let response: Awaited<ReturnType<typeof client.speechToText.transcribe>>;

  try {
    response = await client.speechToText.transcribe(
      {
        file,
        model: SARVAM_STT_MODEL,
        mode: SARVAM_STT_MODE,
        language_code: SARVAM_STT_LANGUAGE_CODE,
      },
      {
        timeoutInSeconds:
          options.timeoutSeconds ?? SARVAM_STT_TIMEOUT_SECONDS,
        abortSignal: options.signal,
      },
    );
  } catch (err) {
    if (err instanceof SarvamConfigError) {
      throw err;
    }
    throw new SarvamTranscriptionError(err);
  }

  const transcript =
    typeof response.transcript === "string"
      ? response.transcript.trim()
      : "";

  if (transcript.length === 0) {
    throw new SarvamTranscriptionEmptyError(response.language_code);
  }

  return {
    transcript,
    languageCode: response.language_code ?? null,
    languageProbability: response.language_probability ?? null,
    requestId: response.request_id ?? null,
  };
}
