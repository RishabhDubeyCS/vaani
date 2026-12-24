import { beforeEach, describe, expect, it, vi } from "vitest";
import { SarvamAITimeoutError } from "sarvamai";

vi.mock("server-only", () => ({}));

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) =>
      new Response(JSON.stringify(body), {
        status: init?.status ?? 200,
        headers: { "content-type": "application/json" },
      }),
  },
}));

const mocks = vi.hoisted(() => {
  class SarvamConfigError extends Error {
    constructor() {
      super("SARVAM_API_KEY is not configured.");
      this.name = "SarvamConfigError";
    }
  }
  class SarvamTranscriptionEmptyError extends Error {
    constructor(languageCode?: string) {
      super(`Sarvam returned no transcript (language_code: ${languageCode ?? "unknown"}).`);
      this.name = "SarvamTranscriptionEmptyError";
    }
  }
  class SarvamTranscriptionError extends Error {
    constructor(cause: unknown) {
      super("Sarvam transcription failed.", { cause });
      this.name = "SarvamTranscriptionError";
    }
  }
  return {
    requireOrgContext: vi.fn(),
    transcribeSpeech: vi.fn(),
    SarvamConfigError,
    SarvamTranscriptionEmptyError,
    SarvamTranscriptionError,
  };
});

vi.mock("@/lib/auth/org-context", () => ({
  requireOrgContext: mocks.requireOrgContext,
}));

vi.mock("@/lib/sarvam/client", () => ({
  SarvamConfigError: mocks.SarvamConfigError,
}));

vi.mock("@/lib/sarvam/speech", () => ({
  transcribeSpeech: mocks.transcribeSpeech,
  SarvamTranscriptionEmptyError: mocks.SarvamTranscriptionEmptyError,
  SarvamTranscriptionError: mocks.SarvamTranscriptionError,
}));

import { POST } from "@/app/api/voice/transcribe/route";
import { ApiError } from "@/lib/utils/api-error";
import { MAX_AUDIO_BYTES } from "@/lib/voice/multipart";
import {
  TRANSCRIPTION_RATE_LIMIT_PER_MINUTE,
  transcriptionRateLimiter,
} from "@/lib/voice/rate-limit";

const RESULT = {
  transcript: "मेरा phone number है",
  languageCode: "hi-IN",
  languageProbability: 0.92,
  requestId: "req-123",
};

function audioRequest(
  file: File | null,
  extraFields: Record<string, string> = {},
  signal?: AbortSignal,
): Request {
  const form = new FormData();
  for (const [key, value] of Object.entries(extraFields)) {
    form.append(key, value);
  }
  if (file) {
    form.append("audio", file, file.name);
  }
  return new Request("http://localhost/api/voice/transcribe", {
    method: "POST",
    body: form,
    signal,
  });
}

function webmFile(): File {
  return new File(["fake-webm-audio-bytes"], "clip.webm", {
    type: "audio/webm",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  transcriptionRateLimiter.reset();
  mocks.requireOrgContext.mockResolvedValue({
    userId: "user_session",
    organizationId: "org_session",
    orgRole: "org:admin",
    orgSlug: "session-org",
  });
  mocks.transcribeSpeech.mockResolvedValue(RESULT);
});

describe("POST /api/voice/transcribe success", () => {
  it("transcribes a valid audio File and returns typed metadata", async () => {
    const res = await POST(audioRequest(webmFile()));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ data: RESULT });
    expect(mocks.requireOrgContext).toHaveBeenCalledTimes(1);
    expect(mocks.transcribeSpeech).toHaveBeenCalledTimes(1);

    const [fileArg, optionsArg] = mocks.transcribeSpeech.mock.calls[0]!;
    expect(fileArg).toBeInstanceOf(File);
    expect((fileArg as File).type).toBe("audio/webm");
    expect((fileArg as File).name).toBe("recording.webm");
    expect((fileArg as File).size).toBeGreaterThan(0);
    expect(optionsArg).toMatchObject({ timeoutSeconds: 60 });
    expect((optionsArg as { signal?: unknown }).signal).toBeInstanceOf(
      AbortSignal,
    );
  });

  it("accepts MediaRecorder webm with codec parameter and ignores client duration", async () => {
    const file = new File(["bytes"], "rec.webm", {
      type: "video/webm;codecs=opus",
    });
    const res = await POST(audioRequest(file, { duration: "9999" }));

    expect(res.status).toBe(200);
    const [fileArg] = mocks.transcribeSpeech.mock.calls[0]!;
    expect((fileArg as File).type).toBe("video/webm");
  });
});

describe("POST /api/voice/transcribe auth (before any processing)", () => {
  it("returns 401 without a signed-in user and never calls Sarvam", async () => {
    mocks.requireOrgContext.mockRejectedValue(
      new ApiError(401, "unauthorized", "Authentication required."),
    );

    const res = await POST(audioRequest(webmFile()));

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "unauthorized" },
    });
    expect(mocks.transcribeSpeech).not.toHaveBeenCalled();
  });

  it("returns 403 without an active organization and never calls Sarvam", async () => {
    mocks.requireOrgContext.mockRejectedValue(
      new ApiError(403, "organization_required", "An active organization is required."),
    );

    const res = await POST(audioRequest(webmFile()));

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "organization_required" },
    });
    expect(mocks.transcribeSpeech).not.toHaveBeenCalled();
  });
});

describe("POST /api/voice/transcribe upload validation", () => {
  it("rejects a missing audio field with 400", async () => {
    const res = await POST(audioRequest(null, { title: "no file here" }));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "invalid_input" },
    });
    expect(mocks.transcribeSpeech).not.toHaveBeenCalled();
  });

  it("rejects unsupported MIME types with 415", async () => {
    const file = new File(["%PDF-fake"], "doc.pdf", {
      type: "application/pdf",
    });
    const res = await POST(audioRequest(file));

    expect(res.status).toBe(415);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "unsupported_media_type" },
    });
    expect(mocks.transcribeSpeech).not.toHaveBeenCalled();
  });

  it("rejects empty uploads with 400", async () => {
    const file = new File([], "empty.webm", { type: "audio/webm" });
    const res = await POST(audioRequest(file));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "invalid_input" },
    });
    expect(mocks.transcribeSpeech).not.toHaveBeenCalled();
  });

  it("rejects oversized uploads with 413 based on actual bytes", async () => {
    const file = new File([new Uint8Array(MAX_AUDIO_BYTES + 1)], "big.webm", {
      type: "audio/webm",
    });
    const res = await POST(audioRequest(file));

    expect(res.status).toBe(413);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "payload_too_large" },
    });
    expect(mocks.transcribeSpeech).not.toHaveBeenCalled();
  });

  it("rejects malformed multipart bodies with 400", async () => {
    const garbage = new Request("http://localhost/api/voice/transcribe", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=zzz" },
      body: "this is not multipart at all",
    });
    const res = await POST(garbage);

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "invalid_body" },
    });

    const plain = new Request("http://localhost/api/voice/transcribe", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "hello",
    });
    const plainRes = await POST(plain);
    expect(plainRes.status).toBe(400);
    expect(mocks.transcribeSpeech).not.toHaveBeenCalled();
  });
});

describe("POST /api/voice/transcribe Sarvam error mapping", () => {
  it("maps configuration failure to 503 sarvam_not_configured", async () => {
    mocks.transcribeSpeech.mockRejectedValue(new mocks.SarvamConfigError());

    const res = await POST(audioRequest(webmFile()));

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "sarvam_not_configured" },
    });
  });

  it("maps empty transcription to 502 sarvam_empty_response", async () => {
    mocks.transcribeSpeech.mockRejectedValue(
      new mocks.SarvamTranscriptionEmptyError("hi-IN"),
    );

    const res = await POST(audioRequest(webmFile()));

    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "sarvam_empty_response" },
    });
  });

  it("maps provider timeout to 504 sarvam_timeout", async () => {
    mocks.transcribeSpeech.mockRejectedValue(
      new mocks.SarvamTranscriptionError(
        new SarvamAITimeoutError("timed out after 60s"),
      ),
    );

    const res = await POST(audioRequest(webmFile()));

    expect(res.status).toBe(504);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "sarvam_timeout" },
    });
  });

  it("maps generic provider failure to 502 without leaking provider detail", async () => {
    mocks.transcribeSpeech.mockRejectedValue(
      new mocks.SarvamTranscriptionError(
        new Error("provider internal SECRETXYZ boom"),
      ),
    );

    const res = await POST(audioRequest(webmFile()));
    const text = await res.text();

    expect(res.status).toBe(502);
    expect(text).toContain("sarvam_transcription_failed");
    expect(text).not.toContain("SECRETXYZ");
  });
});

describe("POST /api/voice/transcribe rate limiting", () => {
  it("returns 429 after the per-user/org window limit", async () => {
    for (let i = 0; i < TRANSCRIPTION_RATE_LIMIT_PER_MINUTE; i++) {
      const okRes = await POST(audioRequest(webmFile()));
      expect(okRes.status).toBe(200);
    }

    const limited = await POST(audioRequest(webmFile()));

    expect(limited.status).toBe(429);
    await expect(limited.json()).resolves.toMatchObject({
      error: { code: "rate_limited" },
    });
    expect(mocks.transcribeSpeech).toHaveBeenCalledTimes(
      TRANSCRIPTION_RATE_LIMIT_PER_MINUTE,
    );
  });
});

describe("POST /api/voice/transcribe client abort propagation", () => {
  it("aborts the upstream signal when the client disconnects", async () => {
    let capturedSignal: AbortSignal | undefined;
    mocks.transcribeSpeech.mockImplementation(
      async (_file: File, options: { signal?: AbortSignal }) => {
        capturedSignal = options.signal;
        return new Promise((_resolve, reject) => {
          options.signal?.addEventListener("abort", () =>
            reject(
              new mocks.SarvamTranscriptionError(
                new DOMException("Aborted", "AbortError"),
              ),
            ),
          );
        });
      },
    );

    const controller = new AbortController();
    const resPromise = POST(audioRequest(webmFile(), {}, controller.signal));
    await vi.waitFor(() => expect(capturedSignal).toBeDefined());
    controller.abort();

    expect(capturedSignal?.aborted).toBe(true);
    const res = await resPromise;
    expect(res.status).toBe(504);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "sarvam_timeout" },
    });
  });
});
