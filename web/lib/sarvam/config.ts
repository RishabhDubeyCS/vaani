/**
 * Shared Sarvam chat configuration — single source of truth for the API
 * route and the standalone test script.
 *
 * Why `sarvam-105b-conversations` (verified against the live API):
 * - The previous route used `sarvam-105b` with `max_tokens: 200`. That model
 *   spends its completion budget on reasoning tokens first (SDK docs:
 *   reasoning tokens are billed as completion tokens and count toward
 *   `max_tokens`). Live probe: `finish_reason: "length"`, 0 content chars,
 *   all 200 completion tokens consumed by reasoning → `{ reply: null }`.
 * - Raising the cap alone is a poor fix: with `reasoning_effort: "low"` and
 *   `max_tokens: 1024` the same prompt still burned 516 completion tokens.
 * - `sarvam-105b-conversations` is Sarvam's dialogue/voice-agent model; the
 *   same probe with `max_tokens: 512` returned `finish_reason: "stop"` with
 *   real content in 39 completion tokens and no reasoning overhead.
 */
export const SARVAM_CHAT_MODEL = "sarvam-105b-conversations" as const;

export const SARVAM_CHAT_MAX_TOKENS = 512;

/**
 * Speech-to-text configuration (verified against the installed
 * `sarvamai@1.1.25` SDK types and current Sarvam documentation):
 * - `saaras:v4` is the current default/recommended model (22 Indic
 *   languages + English, all five output modes); `saaras:v3` is legacy and
 *   formats codemix numbers differently.
 * - `codemix` is Sarvam's mode for code-mixed speech (English words in Latin
 *   script, Indic words in native script) — the shape of Vaani's Hinglish
 *   input.
 * - `unknown` enables automatic language detection (the user may speak
 *   Hindi, English or Hinglish per utterance); the response then carries
 *   the detected `language_code` and a `language_probability`. If a future
 *   UI lets users pick a language, pass that code instead for accuracy.
 * - REST transcription accepts at most ~30s of audio per request, so the
 *   request timeout allows processing headroom beyond the audio length.
 */
export const SARVAM_STT_MODEL = "saaras:v4" as const;

export const SARVAM_STT_MODE = "codemix" as const;

export const SARVAM_STT_LANGUAGE_CODE = "unknown" as const;

export const SARVAM_STT_TIMEOUT_SECONDS = 60;
