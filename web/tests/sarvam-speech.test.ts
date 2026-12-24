import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => {
  class SarvamConfigError extends Error {
    constructor() {
      super("SARVAM_API_KEY is not configured.");
      this.name = "SarvamConfigError";
    }
  }
  return {
    getSarvamClient: vi.fn(),
    SarvamConfigError,
  };
});

vi.mock("@/lib/sarvam/client", () => ({
  getSarvamClient: mocks.getSarvamClient,
  SarvamConfigError: mocks.SarvamConfigError,
}));

import { SarvamConfigError } from "@/lib/sarvam/client";
import {
  SARVAM_STT_LANGUAGE_CODE,
  SARVAM_STT_MODE,
  SARVAM_STT_MODEL,
  SARVAM_STT_TIMEOUT_SECONDS,
} from "@/lib/sarvam/config";
import {
  SarvamTranscriptionEmptyError,
  SarvamTranscriptionError,
  transcribeSpeech,
  type TranscriptionFile,
} from "@/lib/sarvam/speech";

const fakeFile = { name: "clip.webm" } as unknown as TranscriptionFile;
let transcribeMock: ReturnType<typeof vi.fn>;

function useFakeClient() {
  transcribeMock = vi.fn();
  mocks.getSarvamClient.mockReturnValue({
    speechToText: { transcribe: transcribeMock },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useFakeClient();
});

describe("STT configuration constants", () => {
  it("pins saaras:v4 + codemix + auto-detect, per SDK types/current docs", () => {
    expect(SARVAM_STT_MODEL).toBe("saaras:v4");
    expect(SARVAM_STT_MODE).toBe("codemix");
    expect(SARVAM_STT_LANGUAGE_CODE).toBe("unknown");
    expect(SARVAM_STT_TIMEOUT_SECONDS).toBeGreaterThan(0);
  });
});

describe("transcribeSpeech success path", () => {
  it("returns trimmed transcript with detected language metadata", async () => {
    transcribeMock.mockResolvedValue({
      transcript: "  मेरा phone number है  ",
      language_code: "hi-IN",
      language_probability: 0.92,
      request_id: "req-123",
    });

    const result = await transcribeSpeech(fakeFile);

    expect(result).toEqual({
      transcript: "मेरा phone number है",
      languageCode: "hi-IN",
      languageProbability: 0.92,
      requestId: "req-123",
    });
    expect(transcribeMock).toHaveBeenCalledTimes(1);
    expect(transcribeMock).toHaveBeenCalledWith(
      {
        file: fakeFile,
        model: SARVAM_STT_MODEL,
        mode: SARVAM_STT_MODE,
        language_code: SARVAM_STT_LANGUAGE_CODE,
      },
      expect.objectContaining({
        timeoutInSeconds: SARVAM_STT_TIMEOUT_SECONDS,
      }),
    );
    expect(mocks.getSarvamClient).toHaveBeenCalledTimes(1);
  });

  it("maps absent language fields to null", async () => {
    transcribeMock.mockResolvedValue({ transcript: "hello task" });

    await expect(transcribeSpeech(fakeFile)).resolves.toEqual({
      transcript: "hello task",
      languageCode: null,
      languageProbability: null,
      requestId: null,
    });
  });

  it("passes explicit timeout and abort signal through to the SDK", async () => {
    transcribeMock.mockResolvedValue({ transcript: "ok" });
    const controller = new AbortController();

    await transcribeSpeech(fakeFile, {
      timeoutSeconds: 5,
      signal: controller.signal,
    });

    expect(transcribeMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        timeoutInSeconds: 5,
        abortSignal: controller.signal,
      }),
    );
  });
});

describe("transcribeSpeech empty responses", () => {
  it("throws SarvamTranscriptionEmptyError for blank transcripts", async () => {
    transcribeMock.mockResolvedValue({
      transcript: "   ",
      language_code: "hi-IN",
    });

    await expect(transcribeSpeech(fakeFile)).rejects.toBeInstanceOf(
      SarvamTranscriptionEmptyError,
    );
  });

  it("throws SarvamTranscriptionEmptyError when transcript is missing", async () => {
    transcribeMock.mockResolvedValue({ language_code: undefined });

    await expect(transcribeSpeech(fakeFile)).rejects.toBeInstanceOf(
      SarvamTranscriptionEmptyError,
    );
    expect(transcribeMock).toHaveBeenCalledTimes(1);
  });
});

describe("transcribeSpeech failures", () => {
  it("propagates SarvamConfigError untouched and never calls the provider", async () => {
    mocks.getSarvamClient.mockImplementation(() => {
      throw new SarvamConfigError();
    });

    await expect(transcribeSpeech(fakeFile)).rejects.toBeInstanceOf(
      SarvamConfigError,
    );
    expect(transcribeMock).not.toHaveBeenCalled();
  });

  it("wraps provider failures in a sanitized SarvamTranscriptionError", async () => {
    const providerError = new Error("provider internal detail SECRETXYZ");
    transcribeMock.mockRejectedValue(providerError);

    let caught: unknown;
    try {
      await transcribeSpeech(fakeFile);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(SarvamTranscriptionError);
    expect((caught as Error).message).toBe("Sarvam transcription failed.");
    expect((caught as Error).message).not.toContain("SECRETXYZ");
    expect((caught as { cause?: unknown }).cause).toBe(providerError);
  });
});
