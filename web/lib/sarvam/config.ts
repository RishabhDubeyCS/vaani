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
