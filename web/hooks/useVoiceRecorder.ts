"use client"

import { useCallback, useEffect, useRef, useState } from "react"

import { transcribeAudio, type TranscriptionResult } from "@/lib/voice/transcribe-client"

export type VoiceRecorderState =
  | "idle"
  | "recording"
  | "processing"
  | "success"
  | "error"

export interface UseVoiceRecorderOptions {
  /** Fired when a transcription result is received from the server. */
  onTranscript?: (result: TranscriptionResult) => void
  /** Fired when a transcription or microphone error occurs. */
  onError?: (error: { code: string; message: string }) => void
  /** Maximum recording duration in seconds (default 30, aligned with Sarvam limit). */
  maxDurationSeconds?: number
  /** Maximum audio size in bytes (default 1 MiB, aligned with server cap). */
  maxAudioBytes?: number
}

export interface UseVoiceRecorderReturn {
  state: VoiceRecorderState
  /** Elapsed recording duration in seconds. */
  duration: number
  /** Normalized waveform bar values (0–1), updated ~30fps while recording. */
  waveformData: number[]
  /** The single MediaStream owned by this hook, or null when idle. */
  stream: MediaStream | null
  /** True when a microphone stream is currently open. */
  isMicActive: boolean
  /** Active error, if any. */
  error: { code: string; message: string } | null
  /** Final transcript text, null until a successful transcription. */
  transcript: string | null
  /** Request microphone access and begin recording. */
  start: () => Promise<void>
  /** Stop recording and upload for transcription. */
  stop: () => Promise<void>
  /** Cancel an in-progress recording and release resources. */
  cancel: () => void
  /** Reset all state to idle. */
  reset: () => void
}

const DEFAULT_MAX_DURATION_SECONDS = 30
const DEFAULT_MAX_AUDIO_BYTES = 1024 * 1024
const WAVEFORM_BAR_COUNT = 40
const ALLOWED_MIME_TYPES: ReadonlySet<string> = new Set([
  "audio/webm",
  "video/webm",
  "audio/mp4",
  "video/mp4",
  "audio/ogg",
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/aac",
  "audio/flac",
  "audio/x-flac",
  "audio/opus",
])

/**
 * Custom hook that owns the complete audio lifecycle:
 * MediaStream, MediaRecorder, AudioContext, AnalyserNode, recording Blob,
 * upload request, animation frames and timer.
 *
 * A single `getUserMedia` call owns the microphone. The same MediaStream
 * feeds both MediaRecorder (capture) and AnalyserNode (waveform visualisation).
 * Consumers visualise `waveformData` (or the exposed `stream`) instead of
 * acquiring a second microphone stream or creating a second AudioContext.
 * A session-ref guard prevents race conditions from stale async callbacks.
 */
export function useVoiceRecorder(
  options: UseVoiceRecorderOptions = {},
): UseVoiceRecorderReturn {
  const {
    onTranscript,
    onError,
    maxDurationSeconds = DEFAULT_MAX_DURATION_SECONDS,
    maxAudioBytes = DEFAULT_MAX_AUDIO_BYTES,
  } = options

  const [state, setState] = useState<VoiceRecorderState>("idle")
  const stateRef = useRef<VoiceRecorderState>("idle")
  const transition = useCallback((next: VoiceRecorderState) => {
    stateRef.current = next
    setState(next)
  }, [])
  const [duration, setDuration] = useState(0)
  const [waveformData, setWaveformData] = useState<number[]>([])
  const [error, setError] = useState<{ code: string; message: string } | null>(
    null,
  )
  const [transcript, setTranscript] = useState<string | null>(null)
  const [stream, setStream] = useState<MediaStream | null>(null)

  // --- Audio resource refs (single owner) ---
  const streamRef = useRef<MediaStream | null>(null)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)

  // --- Lifecycle refs ---
  const animationRef = useRef<number>(0)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const finalizingRef = useRef(false)
  const stopRequestedRef = useRef(false)
  const chunksRef = useRef<Blob[]>([])
  const sessionRef = useRef(0) // Race-condition guard for async callbacks
  const startTimeRef = useRef(0)

  // --- Cleanup: release every audio resource ---
  const cleanupAudio = useCallback(() => {
    // Stop MediaRecorder if still running
    const recorder = mediaRecorderRef.current
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop()
      } catch {
        /* Already stopped or inactive */
      }
    }
    mediaRecorderRef.current = null

    // Stop all microphone tracks — releases the mic hardware indicator
    const stream = streamRef.current
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop()
        } catch {
          /* Already stopped */
        }
      })
      streamRef.current = null
    }
    setStream(null)

    // Close AudioContext
    const ctx = audioContextRef.current
    if (ctx && ctx.state !== "closed") {
      try {
        ctx.close()
      } catch {
        /* Already closed */
      }
    }
    audioContextRef.current = null
    analyserRef.current = null

    // Cancel animation frame
    if (animationRef.current) {
      cancelAnimationFrame(animationRef.current)
      animationRef.current = 0
    }

    // Cancel timer interval
    if (timerRef.current !== null) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
  }, [])

  // --- Abort any in-flight upload ---
  const abortUpload = useCallback(() => {
    const controller = abortRef.current
    if (controller) {
      controller.abort()
      abortRef.current = null
    }
  }, [])

  // --- Full cleanup (audio + upload) ---
  const cleanup = useCallback(() => {
    sessionRef.current += 1
    finalizingRef.current = false
    stopRequestedRef.current = false
    abortUpload()
    cleanupAudio()
  }, [abortUpload, cleanupAudio])

  // --- Cleanup on unmount ---
  useEffect(() => {
    return () => {
      cleanup()
    }
  }, [cleanup])

  // --- STOP: finalize recording, validate blob, upload ---
  const finalizeRecording = useCallback(async () => {
    const sessionId = sessionRef.current
    if (finalizingRef.current) return
    finalizingRef.current = true

    let controller: AbortController | null = null

    try {
      const recorder = mediaRecorderRef.current
      const chunks = chunksRef.current

      if (!recorder || chunks.length === 0) {
        if (sessionRef.current === sessionId) {
          transition("idle")
          setError({ code: "no_audio", message: "No audio was recorded." })
        }
        return
      }

      const blob = new Blob(chunks, {
        type: recorder.mimeType || "audio/webm",
      })

      // --- Client-side validation before upload ---
      if (blob.size === 0) {
        if (sessionRef.current === sessionId) {
          transition("idle")
          setError({ code: "empty_recording", message: "Recording is empty." })
        }
        return
      }

      if (blob.size > maxAudioBytes) {
        if (sessionRef.current === sessionId) {
          transition("idle")
          setError({
            code: "payload_too_large",
            message: `Recording exceeds ${Math.round(
              maxAudioBytes / (1024 * 1024),
            )} MiB. Keep it under 30 seconds.`,
          })
        }
        return
      }

      const baseMime = (recorder.mimeType || "audio/webm")
        .split(";")[0]!
        .trim()
        .toLowerCase()
      if (!ALLOWED_MIME_TYPES.has(baseMime)) {
        if (sessionRef.current === sessionId) {
          transition("idle")
          setError({
            code: "unsupported_media_type",
            message: "Unsupported audio format.",
          })
        }
        return
      }

      if (sessionRef.current !== sessionId) return

      controller = new AbortController()
      abortRef.current = controller
      transition("processing")

      try {
        const result = await transcribeAudio(blob, {
          signal: controller.signal,
          maxAudioBytes,
        })

        if (sessionRef.current !== sessionId) return

        setTranscript(result.transcript)
        transition("success")
        onTranscript?.(result)
      } catch (err) {
        if (sessionRef.current !== sessionId) return

        const transcriptionError = err as {
          code?: string
          message?: string
          status?: number
        }
        setError({
          code: transcriptionError.code || "transcription_failed",
          message: transcriptionError.message || "Transcription failed.",
        })
        transition("error")
        onError?.({
          code: transcriptionError.code || "transcription_failed",
          message: transcriptionError.message || "Transcription failed.",
        })
      }
    } finally {
      if (controller && abortRef.current === controller) {
        abortRef.current = null
      }
      if (sessionRef.current === sessionId) {
        finalizingRef.current = false
        stopRequestedRef.current = false
      }
      // Release all audio resources once recording + upload is complete
      cleanupAudio()
    }
  }, [cleanupAudio, transition, maxAudioBytes, onTranscript, onError])

  const stop = useCallback(async () => {
    if (
      stateRef.current !== "recording" ||
      stopRequestedRef.current ||
      finalizingRef.current
    ) {
      return
    }
    stopRequestedRef.current = true
    const recorder = mediaRecorderRef.current
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop()
        // onstop -> finalizeRecording fires asynchronously
      } catch {
        await finalizeRecording()
      }
    } else {
      await finalizeRecording()
    }
  }, [finalizeRecording])

  // --- START: request mic, begin recording ---
  const start = useCallback(async () => {
    if (state === "recording") return

    // Invalidate any previous session and clean up
    cleanupAudio()
    abortUpload()
    finalizingRef.current = false
    stopRequestedRef.current = false
    setError(null)
    setTranscript(null)
    setDuration(0)
    setWaveformData([])
    transition("recording")

    const sessionId = ++sessionRef.current

    try {
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })

      // Guard: component may have unmounted or user may have cancelled
      // while the permission prompt was open.
      if (sessionRef.current !== sessionId || stateRef.current !== "recording") {
        mediaStream.getTracks().forEach((track) => track.stop())
        return
      }

      streamRef.current = mediaStream
      setStream(mediaStream)

      // --- AudioContext + AnalyserNode (single shared stream, waveform only) ---
      const AudioContextConstructor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext
      const audioContext = new AudioContextConstructor()
      if (audioContext.state === "suspended") {
        await audioContext.resume()
      }
      if (sessionRef.current !== sessionId || stateRef.current !== "recording") {
        mediaStream.getTracks().forEach((track) => track.stop())
        void audioContext.close().catch(() => {})
        return
      }
      audioContextRef.current = audioContext

      const analyser = audioContext.createAnalyser()
      analyser.fftSize = 2048
      analyser.smoothingTimeConstant = 0.8
      analyserRef.current = analyser

      const source = audioContext.createMediaStreamSource(mediaStream)
      source.connect(analyser)

      // --- MediaRecorder ---
      const mediaRecorder = new MediaRecorder(mediaStream)
      const chunks: Blob[] = []
      chunksRef.current = chunks

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunks.push(event.data)
        }
      }

      mediaRecorder.onstop = async () => {
        // Guard against stale callbacks from an old session
        if (sessionRef.current !== sessionId) return
        await finalizeRecording()
      }

      mediaRecorder.onerror = () => {
        if (sessionRef.current !== sessionId) return
        cleanupAudio()
        transition("idle")
        setError({
          code: "media_recorder_error",
          message: "MediaRecorder encountered an error.",
        })
      }

      mediaRecorder.start(1000) // Emit data chunks every 1s
      mediaRecorderRef.current = mediaRecorder

      // --- Timer ---
      startTimeRef.current = Date.now()
      timerRef.current = setInterval(() => {
        if (sessionRef.current !== sessionId) return
        const elapsed = Math.floor((Date.now() - startTimeRef.current) / 1000)
        setDuration(elapsed)
        if (elapsed >= maxDurationSeconds) {
          void stop()
        }
      }, 1000)

      // --- Waveform animation loop ---
      const dataArray = new Uint8Array(analyser.frequencyBinCount)
      const animate = () => {
        if (sessionRef.current !== sessionId || stateRef.current !== "recording") return
        analyser.getByteFrequencyData(dataArray)

        const bars: number[] = []
        const binCount = dataArray.length
        for (let i = 0; i < WAVEFORM_BAR_COUNT; i++) {
          const startIdx = Math.floor((i / WAVEFORM_BAR_COUNT) * binCount)
          const endIdx = Math.floor(((i + 1) / WAVEFORM_BAR_COUNT) * binCount)
          let sum = 0
          for (let j = startIdx; j < endIdx; j++) {
            sum += dataArray[j]
          }
          const avg = sum / Math.max(1, endIdx - startIdx)
          bars.push(Math.min(1, avg / 255))
        }
        setWaveformData(bars)
        animationRef.current = requestAnimationFrame(animate)
      }
      animationRef.current = requestAnimationFrame(animate)
    } catch (err) {
      if (sessionRef.current !== sessionId) return
      cleanupAudio()
      transition("idle")
      const isPermissionDenied =
        err instanceof Error &&
        (err.name === "NotAllowedError" || err.name === "PermissionDeniedError")
      setError({
        code: isPermissionDenied
          ? "microphone_permission_denied"
          : "microphone_access_failed",
        message: err instanceof Error ? err.message : "Failed to access microphone.",
      })
    }
  }, [state, maxDurationSeconds, cleanupAudio, abortUpload, stop, transition, finalizeRecording])

  // --- CANCEL: abort recording, release mic ---
  const cancel = useCallback(() => {
    if (stateRef.current !== "recording") return

    abortUpload()
    cleanupAudio()
    sessionRef.current += 1
    finalizingRef.current = false
    stopRequestedRef.current = false
    transition("idle")
    setDuration(0)
    setWaveformData([])
    setError(null)
  }, [abortUpload, cleanupAudio, transition])

  // --- RESET: full reset to idle ---
  const reset = useCallback(() => {
    cleanup()
    transition("idle")
    setDuration(0)
    setWaveformData([])
    setError(null)
    setTranscript(null)
  }, [cleanup, transition])

  return {
    state,
    duration,
    waveformData,
    stream,
    isMicActive: stream !== null,
    error,
    transcript,
    start,
    stop,
    cancel,
    reset,
  }
}
