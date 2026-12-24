import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { transcribeAudio } from "@/lib/voice/transcribe-client"

const RESULT = {
  transcript: "hello",
  languageCode: "en-IN",
  languageProbability: 0.88,
  requestId: "req-1",
}

function response(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => response(200, { data: RESULT })))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("transcribeAudio", () => {
  it("sends the audio field with a normalized extension and maps the success envelope", async () => {
    const blob = new Blob(["bytes"], { type: "video/webm;codecs=vp9,opus" })
    const result = await transcribeAudio(blob)

    expect(result).toEqual(RESULT)
    const [url, init] = vi.mocked(fetch).mock.calls[0]!
    expect(url).toBe("/api/voice/transcribe")
    expect(init?.method).toBe("POST")
    const form = init?.body as FormData
    const file = form.get("audio") as File
    expect(file.name).toBe("recording.webm")
    expect(file.type).toBe("video/webm;codecs=vp9,opus")
  })

  it("uses allowlisted extensions for audio/wave and audio/x-flac", async () => {
    for (const [mimeType, extension] of [
      ["audio/wave", "wav"],
      ["audio/x-flac;codecs=flac", "flac"],
    ]) {
      await transcribeAudio(new Blob(["bytes"], { type: mimeType }))
      const form = vi.mocked(fetch).mock.calls.at(-1)![1]?.body as FormData
      expect((form.get("audio") as File).name).toBe(`recording.${extension}`)
    }
  })

  it("validates blob size against the configured maxAudioBytes", async () => {
    await expect(
      transcribeAudio(new Blob(["x".repeat(2048)], { type: "audio/webm" }), {
        maxAudioBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: "payload_too_large" })
    expect(fetch).not.toHaveBeenCalled()

    await expect(
      transcribeAudio(new Blob(["x".repeat(1024 * 1024 + 1)], { type: "audio/webm" })),
    ).rejects.toMatchObject({ code: "payload_too_large" })
    expect(fetch).not.toHaveBeenCalled()
  })

  it("propagates external abort signals to the fetch request", async () => {
    const controller = new AbortController()
    vi.mocked(fetch).mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          const signal = init?.signal
          signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          )
        }),
    )

    const pending = transcribeAudio(new Blob(["bytes"], { type: "audio/webm" }), {
      signal: controller.signal,
    })
    controller.abort()
    await expect(pending).rejects.toThrow("Aborted")
    expect(vi.mocked(fetch).mock.calls[0]![1]?.signal?.aborted).toBe(true)
  })

  it("maps server error envelopes without leaking provider detail", async () => {
    vi.mocked(fetch).mockResolvedValue(
      response(503, {
        error: { code: "sarvam_not_configured", message: "AI service is not configured." },
      }),
    )

    await expect(
      transcribeAudio(new Blob(["bytes"], { type: "audio/webm" })),
    ).rejects.toMatchObject({
      code: "sarvam_not_configured",
      status: 503,
      message: "AI service is not configured.",
    })
  })

  it("aborts after the 60-second request timeout", async () => {
    vi.useFakeTimers()
    let fetchSignal: AbortSignal | null | undefined
    vi.mocked(fetch).mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          fetchSignal = init?.signal
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          )
        }),
    )

    const pending = transcribeAudio(new Blob(["bytes"], { type: "audio/webm" }))
    const assertion = expect(pending).rejects.toThrow("Aborted")
    await vi.advanceTimersByTimeAsync(60_000)
    await assertion
    expect(fetchSignal?.aborted).toBe(true)
  })
})
