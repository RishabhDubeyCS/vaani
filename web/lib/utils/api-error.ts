import { NextResponse } from "next/server";

/**
 * Error type whose status/code/message are safe to send to clients.
 * Anything that is not an `ApiError` is collapsed to a generic 500 —
 * raw provider errors, stack traces, and internals never reach clients.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

/** Consistent success envelope: `{ data: ... }`. */
export function jsonData(data: unknown, status = 200): NextResponse {
  return NextResponse.json({ data }, { status });
}

/** Consistent error envelope: `{ error: { code, message } }`. */
export function errorResponse(err: unknown): NextResponse {
  if (err instanceof ApiError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message } },
      { status: err.status },
    );
  }

  // Log only the error name server-side — never messages that could embed
  // credentials, tokens, or provider internals.
  console.error(
    "[api] unhandled error:",
    err instanceof Error ? err.name : "unknown",
  );

  return NextResponse.json(
    { error: { code: "internal_error", message: "Internal server error." } },
    { status: 500 },
  );
}

/** Maximum accepted JSON request-body size (bytes) for object payloads. */
export const MAX_JSON_BODY_BYTES = 32 * 1024;

function payloadTooLarge(): ApiError {
  return new ApiError(413, "payload_too_large", "Request body is too large.");
}

/**
 * Reads a request body with a hard byte cap, without buffering unbounded
 * input: a plausible `Content-Length` over the cap is rejected up front, and
 * the cap is enforced again while streaming (the header is never trusted —
 * chunked/lying senders are cut off mid-stream and the reader is cancelled).
 * The accumulated text is therefore at most `MAX_JSON_BODY_BYTES` bytes.
 */
async function readBodyTextBounded(request: Request): Promise<string> {
  const declaredLength = request.headers.get("content-length");

  if (declaredLength !== null && /^\d+$/.test(declaredLength)) {
    const parsed = Number(declaredLength);

    if (Number.isSafeInteger(parsed) && parsed > MAX_JSON_BODY_BYTES) {
      throw payloadTooLarge();
    }
  }

  if (!request.body) {
    return "";
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let text = "";

  try {
    for (;;) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      totalBytes += value.byteLength;

      if (totalBytes > MAX_JSON_BODY_BYTES) {
        // Stop consuming immediately; cancel() also tears down the source.
        await reader.cancel().catch(() => undefined);
        throw payloadTooLarge();
      }

      text += decoder.decode(value, { stream: true });
    }

    text += decoder.decode();
    return text;
  } finally {
    reader.releaseLock();
  }
}

/**
 * Parses a request body that must be a JSON object.
 * The body is read with a bounded stream (see {@link readBodyTextBounded}):
 * oversized payloads are rejected 413 `payload_too_large` without ever being
 * fully buffered; malformed JSON (including an empty body), arrays, `null`
 * and primitive values throw a safe 400 `invalid_body`.
 */
export async function parseJsonObjectBody(
  request: Request,
): Promise<Record<string, unknown>> {
  const text = await readBodyTextBounded(request);

  let body: unknown;

  try {
    body = JSON.parse(text) as unknown;
  } catch {
    throw new ApiError(400, "invalid_body", "Request body must be valid JSON.");
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new ApiError(400, "invalid_body", "Request body must be a JSON object.");
  }

  return body as Record<string, unknown>;
}
