/**
 * Client-side transcription utility for POST /api/voice/transcribe.
 *
 * Sends a browser-recorded Blob as multipart/form-data with the `audio`
 * file field, mirroring the server contract:
 * - Maximum 1 MiB actual bytes (client-side pre-validation)
 * - Allowed MIME types aligned with lib/voice/multipart.ts
 * - 60 second request timeout via AbortController
 * - Typed success/error envelopes matching the route handler
 *
 * No server-side code is imported — this is a browser-only fetch wrapper.
 */

export interface TranscriptionResult {
  transcript: string
  languageCode: string | null
  languageProbability: number | null
  requestId: string | null
}

export interface TranscriptionError {
  code: string
  message: string
  status?: number
}

const MAX_AUDIO_BYTES = 1024 * 1024
const REQUEST_TIMEOUT_MS = 60 * 1000

const MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  "audio/webm": "webm",
  "video/webm": "webm",
  "audio/mp4": "mp4",
  "video/mp4": "mp4",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/aac": "aac",
  "audio/flac": "flac",
  "audio/x-flac": "flac",
  "audio/opus": "opus",
}

function extensionForMimeType(mimeType: string): string {
  const base = mimeType.split(";")[0]!.trim().toLowerCase()
  return MIME_EXTENSIONS[base] ?? "webm"
}

export async function transcribeAudio(
  blob: Blob,
  options: { signal?: AbortSignal; maxAudioBytes?: number } = {},
): Promise<TranscriptionResult> {
  const maxAudioBytes = options.maxAudioBytes ?? MAX_AUDIO_BYTES

  if (blob.size === 0) {
    throw {
      code: "invalid_input",
      message: "Audio recording is empty.",
    } as TranscriptionError
  }

  if (blob.size > maxAudioBytes) {
    throw {
      code: "payload_too_large",
      message: "Recording exceeds 1 MiB. Keep it under 30 seconds.",
    } as TranscriptionError
  }

  const { signal: externalSignal } = options
  const controller = new AbortController()

  if (externalSignal) {
    externalSignal.addEventListener(
      "abort",
      () => controller.abort(),
      { once: true },
    )
  }

  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  try {
    const extension = extensionForMimeType(blob.type)
    const file = new File([blob], `recording.${extension}`, {
      type: blob.type,
    })

    const formData = new FormData()
    formData.append("audio", file)

    const res = await fetch("/api/voice/transcribe", {
      method: "POST",
      body: formData,
      signal: controller.signal,
    })

    if (!res.ok) {
      let code = "transcription_failed"
      let message = "Transcription failed."

      try {
        const body = await res.json()
        code = body.error?.code ?? code
        message = body.error?.message ?? message
      } catch {
        // Ignore parse errors — use defaults so provider detail never leaks.
      }

      throw {
        code,
        message,
        status: res.status,
      } as TranscriptionError
    }

    const body = await res.json()
    return body.data as TranscriptionResult
  } finally {
    clearTimeout(timeout)
  }
}
