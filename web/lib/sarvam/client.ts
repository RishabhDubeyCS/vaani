import "server-only";

import { SarvamAIClient } from "sarvamai";

import { getSarvamApiKey } from "@/lib/env";

import { SARVAM_CHAT_MAX_TOKENS, SARVAM_CHAT_MODEL } from "./config";

/** Minimal chat-message shape accepted by Sarvam's completionsV2 API. */
export interface SarvamChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Thrown when `SARVAM_API_KEY` is missing/blank. Safe to surface as 503. */
export class SarvamConfigError extends Error {
  constructor() {
    super("SARVAM_API_KEY is not configured.");
    this.name = "SarvamConfigError";
  }
}

/** Thrown when the model returns no usable assistant content. */
export class SarvamEmptyResponseError extends Error {
  constructor(finishReason: string | undefined) {
    super(
      `Sarvam returned no assistant content (finish_reason: ${
        finishReason ?? "unknown"
      }).`,
    );
    this.name = "SarvamEmptyResponseError";
  }
}

let cachedClient: SarvamAIClient | null = null;

/**
 * Returns a cached Sarvam client. Validates the API key first so a missing
 * key fails fast with a typed, safe error instead of an opaque SDK throw.
 * The key is read server-side only and is never logged or returned.
 */
export function getSarvamClient(): SarvamAIClient {
  const apiKey = getSarvamApiKey();

  if (!apiKey) {
    throw new SarvamConfigError();
  }

  cachedClient ??= new SarvamAIClient({ apiSubscriptionKey: apiKey });
  return cachedClient;
}

/**
 * Runs a single chat completion and returns the trimmed assistant text.
 * Throws {@link SarvamConfigError} for missing configuration and
 * {@link SarvamEmptyResponseError} when the response has no visible content
 * (e.g. token budget exhausted by reasoning, `finish_reason: "length"`).
 */
export async function chatCompletion(
  messages: SarvamChatMessage[],
): Promise<string> {
  const client = getSarvamClient();

  const response = await client.chat.completionsV2({
    model: SARVAM_CHAT_MODEL,
    messages,
    max_tokens: SARVAM_CHAT_MAX_TOKENS,
  });

  const choice = response.choices?.[0];
  const content = choice?.message?.content;

  if (typeof content !== "string" || content.trim().length === 0) {
    throw new SarvamEmptyResponseError(choice?.finish_reason);
  }

  return content.trim();
}
