import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createHookHarness } from "./helpers/hook-harness"

const mocks = vi.hoisted(() => ({
  transcribeAudio: vi.fn(),
}))

vi.mock("@/lib/voice/transcribe-client", () => ({
  transcribeAudio: mocks.transcribeAudio,
}))

import { useVoiceRecorder } from "@/hooks/useVoiceRecorder"

const RESULT = {
  transcript: "नमस्ते",
  languageCode: "hi-IN",
  languageProbability: 0.92,
  requestId: "req-1",
}

class MockTrack {
  stop = vi.fn()
}

class MockStream {
  tracks = [new MockTrack()]
  getTracks() {
    return this.tracks
  }
}

class MockAnalyser {
  fftSize = 2048
  smoothingTimeConstant = 0.8
  frequencyBinCount = 1024
  getByteFrequencyData = vi.fn((data: Uint8Array) => data.fill(128))
}

class MockAudioContext {
  static instances: MockAudioContext[] = []
  state: AudioContextState = "running"
  sources: MockStream[] = []
  createAnalyser = vi.fn(() => new MockAnalyser())
  createMediaStreamSource = vi.fn((stream: MockStream) => {
    this.sources.push(stream)
    return { connect: vi.fn() }
  })
  resume = vi.fn(async () => {
    this.state = "running"
  })
  close = vi.fn(async () => {
    this.state = "closed"
  })
  constructor() {
    MockAudioContext.instances.push(this)
  }
}

class MockMediaRecorder {
  static instances: MockMediaRecorder[] = []
  static nextMimeType = "video/webm;codecs=vp9,opus"
  static nextChunk = "audio-bytes"
  state: "inactive" | "recording" = "inactive"
  mimeType: string
  stream: MockStream
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: (() => void) | null = null

  constructor(stream: MockStream) {
    this.stream = stream
    this.mimeType = MockMediaRecorder.nextMimeType
    MockMediaRecorder.instances.push(this)
  }

  start = vi.fn(() => {
    this.state = "recording"
  })

  stop = vi.fn(() => {
    if (this.state === "inactive") {
      throw new Error("InvalidStateError")
    }
    this.state = "inactive"
    queueMicrotask(() => {
      this.ondataavailable?.({
        data: new Blob([MockMediaRecorder.nextChunk], { type: this.mimeType }),
      })
      this.onstop?.()
    })
  })
}

let getUserMedia: ReturnType<typeof vi.fn>
let intervalCallback: (() => void) | null
let rafCallback: FrameRequestCallback | null
let now = 0

async function flush() {
  await Promise.resolve()
  await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  vi.clearAllMocks()
  MockMediaRecorder.instances = []
  MockAudioContext.instances = []
  MockMediaRecorder.nextMimeType = "video/webm;codecs=vp9,opus"
  MockMediaRecorder.nextChunk = "audio-bytes"
  intervalCallback = null
  rafCallback = null
  now = 0
  getUserMedia = vi.fn(async () => new MockStream())

  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } })
  vi.stubGlobal("window", { AudioContext: MockAudioContext })
  vi.stubGlobal("MediaRecorder", MockMediaRecorder)
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    rafCallback = cb
    return 1
  })
  vi.stubGlobal("cancelAnimationFrame", () => {
    rafCallback = null
  })
  vi.stubGlobal("setInterval", (cb: () => void) => {
    intervalCallback = cb
    return 1
  })
  vi.stubGlobal("clearInterval", () => {
    intervalCallback = null
  })
  vi.spyOn(Date, "now").mockImplementation(() => now)
  mocks.transcribeAudio.mockResolvedValue(RESULT)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function startRecording(options: Parameters<typeof useVoiceRecorder>[0] = {}) {
  const harness = createHookHarness(() => useVoiceRecorder(options))
  await harness.current.start()
  await flush()
  return harness
}

describe("useVoiceRecorder — microphone ownership", () => {
  it("acquires exactly one MediaStream and shares it between MediaRecorder, AudioContext and the hook", async () => {
    const harness = await startRecording()

    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(MockMediaRecorder.instances).toHaveLength(1)
    expect(MockAudioContext.instances).toHaveLength(1)

    const recorder = MockMediaRecorder.instances[0]!
    const context = MockAudioContext.instances[0]!
    expect(recorder.stream).toBe(context.sources[0])
    expect(harness.current.stream).toBe(recorder.stream)
    expect(harness.current.isMicActive).toBe(true)

    rafCallback?.(0)
    await flush()
    expect(harness.current.waveformData).toHaveLength(40)
    expect(harness.current.waveformData[0]).toBeGreaterThan(0)

    harness.unmount()
  })

  it("stops tracks and closes the AudioContext on stop", async () => {
    const harness = await startRecording()
    const stream = MockMediaRecorder.instances[0]!.stream
    const context = MockAudioContext.instances[0]!

    await harness.current.stop()
    await flush()

    expect(stream.tracks[0]!.stop).toHaveBeenCalledTimes(1)
    expect(context.close).toHaveBeenCalledTimes(1)
    expect(harness.current.state).toBe("success")
    expect(harness.current.stream).toBeNull()
    expect(harness.current.isMicActive).toBe(false)
    harness.unmount()
  })

  it("stops tracks and does not upload on cancel", async () => {
    const harness = await startRecording()
    const stream = MockMediaRecorder.instances[0]!.stream

    harness.current.cancel()
    await flush()

    expect(stream.tracks[0]!.stop).toHaveBeenCalledTimes(1)
    expect(mocks.transcribeAudio).not.toHaveBeenCalled()
    expect(harness.current.state).toBe("idle")
    expect(harness.current.isMicActive).toBe(false)
    harness.unmount()
  })

  it("stops tracks and aborts on unmount", async () => {
    const harness = await startRecording()
    const stream = MockMediaRecorder.instances[0]!.stream
    const context = MockAudioContext.instances[0]!

    harness.unmount()
    await flush()

    expect(stream.tracks[0]!.stop).toHaveBeenCalledTimes(1)
    expect(context.close).toHaveBeenCalledTimes(1)
  })

  it("stops a late permission stream when cancelled before getUserMedia resolves", async () => {
    let resolvePermission!: (stream: MockStream) => void
    getUserMedia.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePermission = resolve as (stream: MockStream) => void
        }),
    )

    const harness = createHookHarness(() => useVoiceRecorder())
    const pendingStart = harness.current.start()
    harness.current.cancel()
    const lateStream = new MockStream()
    resolvePermission(lateStream)
    await pendingStart
    await flush()

    expect(lateStream.tracks[0]!.stop).toHaveBeenCalledTimes(1)
    expect(MockMediaRecorder.instances).toHaveLength(0)
    expect(MockAudioContext.instances).toHaveLength(0)
    expect(mocks.transcribeAudio).not.toHaveBeenCalled()
    expect(harness.current.state).toBe("idle")
    harness.unmount()
  })
})

describe("useVoiceRecorder — request cancellation", () => {
  it("creates an AbortController and passes its signal and maxAudioBytes into transcribeAudio", async () => {
    let resolveTranscription!: (value: typeof RESULT) => void
    mocks.transcribeAudio.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveTranscription = resolve as (value: typeof RESULT) => void
        }),
    )

    const harness = await startRecording({ maxAudioBytes: 512 * 1024 })
    await harness.current.stop()
    await flush()

    expect(mocks.transcribeAudio).toHaveBeenCalledTimes(1)
    const options = mocks.transcribeAudio.mock.calls[0]![1]
    expect(options.signal).toBeInstanceOf(AbortSignal)
    expect(options.signal.aborted).toBe(false)
    expect(options.maxAudioBytes).toBe(512 * 1024)

    resolveTranscription(RESULT)
    await flush()
    expect(harness.current.state).toBe("success")
    harness.unmount()
  })

  it("aborts the signal on reset and ignores a stale response", async () => {
    let resolveTranscription!: (value: typeof RESULT) => void
    const onTranscript = vi.fn()
    mocks.transcribeAudio.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveTranscription = resolve as (value: typeof RESULT) => void
        }),
    )

    const harness = await startRecording({ onTranscript })
    await harness.current.stop()
    await flush()
    const signal = mocks.transcribeAudio.mock.calls[0]![1].signal as AbortSignal

    harness.current.reset()
    expect(signal.aborted).toBe(true)
    expect(harness.current.state).toBe("idle")

    resolveTranscription(RESULT)
    await flush()
    expect(onTranscript).not.toHaveBeenCalled()
    expect(harness.current.state).toBe("idle")
    harness.unmount()
  })

  it("aborts the signal on unmount", async () => {
    let rejectTranscription!: (error: unknown) => void
    mocks.transcribeAudio.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectTranscription = reject
        }),
    )

    const harness = await startRecording()
    await harness.current.stop()
    await flush()
    const signal = mocks.transcribeAudio.mock.calls[0]![1].signal as AbortSignal

    harness.unmount()
    expect(signal.aborted).toBe(true)

    rejectTranscription(new Error("aborted"))
    await flush()
  })

  it("prevents duplicate submissions on rapid double stop and after cancel", async () => {
    const harness = await startRecording()
    await Promise.all([harness.current.stop(), harness.current.stop()])
    await flush()
    expect(mocks.transcribeAudio).toHaveBeenCalledTimes(1)
    harness.unmount()

    const cancelled = await startRecording()
    cancelled.current.cancel()
    await cancelled.current.stop()
    await flush()
    expect(mocks.transcribeAudio).toHaveBeenCalledTimes(1)
    cancelled.unmount()
  })
})

describe("useVoiceRecorder — recording lifecycle and validation", () => {
  it("automatically stops and uploads at 30 seconds", async () => {
    const harness = await startRecording()
    now = 30_000
    intervalCallback?.()
    await flush()

    expect(mocks.transcribeAudio).toHaveBeenCalledTimes(1)
    expect(harness.current.state).toBe("success")
    expect(harness.current.transcript).toBe(RESULT.transcript)
    harness.unmount()
  })

  it("rejects audio above maxAudioBytes before upload", async () => {
    MockMediaRecorder.nextChunk = "x".repeat(2048)
    const harness = await startRecording({ maxAudioBytes: 1024 })
    await harness.current.stop()
    await flush()

    expect(mocks.transcribeAudio).not.toHaveBeenCalled()
    expect(harness.current.error?.code).toBe("payload_too_large")
    expect(harness.current.state).toBe("idle")
    harness.unmount()
  })

  it("normalises codec parameters and accepts all allowlisted MIME types", async () => {
    for (const mimeType of [
      "video/webm;codecs=vp9,opus",
      "audio/wave",
      "audio/x-flac;codecs=flac",
    ]) {
      MockMediaRecorder.nextMimeType = mimeType
      const harness = await startRecording()
      await harness.current.stop()
      await flush()
      expect(harness.current.state).toBe("success")
      harness.unmount()
      MockMediaRecorder.instances = []
      MockAudioContext.instances = []
    }
    expect(mocks.transcribeAudio).toHaveBeenCalledTimes(3)
  })

  it("rejects unsupported MIME types before upload", async () => {
    MockMediaRecorder.nextMimeType = "application/pdf"
    const harness = await startRecording()
    await harness.current.stop()
    await flush()

    expect(mocks.transcribeAudio).not.toHaveBeenCalled()
    expect(harness.current.error?.code).toBe("unsupported_media_type")
    harness.unmount()
  })
})
