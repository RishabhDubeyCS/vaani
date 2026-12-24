import "server-only";

import { ApiError } from "@/lib/utils/api-error";

/**
 * Bounded multipart/form-data reader for the single `audio` file field.
 *
 * Deliberately separate from the JSON body reader (`parseJsonObjectBody`):
 * audio uploads are binary and larger, so this reader streams with a hard
 * byte cap (Content-Length precheck + actual-bytes enforcement with reader
 * cancellation), then parses the buffered multipart envelope. The buffer is
 * therefore bounded by `MAX_MULTIPART_BODY_BYTES` (~1 MiB) at all times.
 *
 * Duration note: multipart carries no reliable duration metadata, and
 * client-supplied duration fields are ignored entirely. The byte cap below
 * bounds a 30-second clip at any plausible speech bitrate (it covers ~30s of
 * uncompressed 16 kHz mono WAV), and Sarvam's REST endpoint itself rejects
 * audio over ~30s — that provider rejection is mapped to a safe 502 by the
 * route. True server-side duration probing would require decoding the
 * container (no extra dependencies by design).
 */

/** Conservative cap: ~30s of 16 kHz mono 16-bit WAV, less for compressed audio. */
export const MAX_AUDIO_BYTES = 1024 * 1024;

/** Allowance for multipart boundaries/headers around the file part. */
const MAX_MULTIPART_OVERHEAD_BYTES = 16 * 1024;

export const MAX_MULTIPART_BODY_BYTES =
  MAX_AUDIO_BYTES + MAX_MULTIPART_OVERHEAD_BYTES;

/** Base MIME type → file extension used for the reconstructed upload. */
export const ALLOWED_AUDIO_MIME_TYPES: Readonly<Record<string, string>> = {
  // Browser MediaRecorder outputs: Chrome/Edge/Firefox webm, Safari mp4.
  "audio/webm": "webm",
  "video/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "mp4",
  "video/mp4": "mp4",
  // Sarvam-supported upload formats (SDK request docs).
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/aac": "aac",
  "audio/flac": "flac",
  "audio/x-flac": "flac",
  "audio/opus": "opus",
};

export interface MultipartAudioFile {
  bytes: Uint8Array;
  /** Normalized base MIME type (parameters such as codecs stripped). */
  mimeType: string;
  /** Safe extension for the reconstructed file, from the allowlist. */
  extension: string;
}

function payloadTooLarge(): ApiError {
  return new ApiError(413, "payload_too_large", "Request body is too large.");
}

function invalidBody(message: string): ApiError {
  return new ApiError(400, "invalid_body", message);
}

/** Streams the request body with a hard cap; cancels the reader when exceeded. */
async function readBodyBounded(
  request: Request,
  maxBytes: number,
): Promise<Buffer> {
  const declaredLength = request.headers.get("content-length");

  if (declaredLength !== null && /^\d+$/.test(declaredLength)) {
    const parsed = Number(declaredLength);

    if (Number.isSafeInteger(parsed) && parsed > maxBytes) {
      throw payloadTooLarge();
    }
  }

  if (!request.body) {
    return Buffer.alloc(0);
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      totalBytes += value.byteLength;

      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw payloadTooLarge();
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, totalBytes);
}

function parseBoundary(contentType: string): string {
  const match = /multipart\/form-data\s*;\s*boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(
    contentType,
  );
  const boundary = match?.[1] ?? match?.[2];

  if (!boundary) {
    throw invalidBody("Expected multipart/form-data with a boundary.");
  }

  return boundary;
}

interface PartHeaders {
  name: string | null;
  contentType: string | null;
}

function parsePartHeaders(headerText: string): PartHeaders {
  let name: string | null = null;
  let contentType: string | null = null;

  for (const line of headerText.split("\r\n")) {
    const colon = line.indexOf(":");

    if (colon === -1) {
      continue;
    }

    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (key === "content-disposition") {
      const match = /\bname="([^"]*)"/.exec(value);
      name = match?.[1] ?? null;
    } else if (key === "content-type") {
      contentType = value.split(";")[0]!.trim().toLowerCase();
    }
  }

  return { name, contentType };
}

/**
 * Reads and validates the `audio` file part from a multipart request.
 * Throws safe `ApiError`s: 400 (malformed/missing/empty), 413 (oversized),
 * 415 (unsupported type). Other form fields are ignored — never trusted.
 */
export async function readMultipartAudioFile(
  request: Request,
): Promise<MultipartAudioFile> {
  const boundary = parseBoundary(request.headers.get("content-type") ?? "");
  const body = await readBodyBounded(request, MAX_MULTIPART_BODY_BYTES);

  const marker = Buffer.from(`--${boundary}`);
  const delimiter = Buffer.from(`\r\n--${boundary}`);

  let cursor = body.indexOf(marker);

  if (cursor === -1) {
    throw invalidBody("Malformed multipart body.");
  }

  for (;;) {
    let pos = cursor + marker.length;

    // `--boundary--` terminates the body.
    if (body[pos] === 0x2d && body[pos + 1] === 0x2d) {
      break;
    }

    // Otherwise a part follows after CRLF.
    if (body[pos] === 0x0d && body[pos + 1] === 0x0a) {
      pos += 2;
    }

    const headerEnd = body.indexOf("\r\n\r\n", pos);

    if (headerEnd === -1) {
      throw invalidBody("Malformed multipart body.");
    }

    const headers = parsePartHeaders(
      body.subarray(pos, headerEnd).toString("latin1"),
    );
    const contentStart = headerEnd + 4;
    const nextDelimiter = body.indexOf(delimiter, contentStart);

    if (nextDelimiter === -1) {
      throw invalidBody("Malformed multipart body.");
    }

    if (headers.name === "audio" && headers.contentType) {
      const bytes = body.subarray(contentStart, nextDelimiter);

      if (bytes.byteLength === 0) {
        throw new ApiError(400, "invalid_input", "Audio file is empty.");
      }

      if (bytes.byteLength > MAX_AUDIO_BYTES) {
        throw payloadTooLarge();
      }

      const extension = ALLOWED_AUDIO_MIME_TYPES[headers.contentType];

      if (!extension) {
        throw new ApiError(
          415,
          "unsupported_media_type",
          "Unsupported audio type.",
        );
      }

      return { bytes, mimeType: headers.contentType, extension };
    }

    cursor = nextDelimiter + 2;
  }

  throw new ApiError(400, "invalid_input", 'Multipart field "audio" is required.');
}
