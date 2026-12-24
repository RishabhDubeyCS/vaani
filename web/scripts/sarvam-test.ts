import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { SarvamAIClient } from "sarvamai";

import {
  SARVAM_CHAT_MAX_TOKENS,
  SARVAM_CHAT_MODEL,
} from "../lib/sarvam/config.ts";

/**
 * Minimal .env.local loader for the standalone script (values already set
 * in the real environment win). Avoids depending on `@next/env`, which is
 * only a transitive dependency of Next.js.
 */
function loadLocalEnv(): void {
  for (const file of [".env.local", ".env"]) {
    const path = join(process.cwd(), file);

    if (!existsSync(path)) {
      continue;
    }

    for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
      const match = line.match(/^\s*([^#=\s]+)\s*=\s*(.*)\s*$/);

      if (match && process.env[match[1]] === undefined) {
        process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
      }
    }
  }
}

loadLocalEnv();

async function main() {
  const apiKey = process.env.SARVAM_API_KEY?.trim();

  if (!apiKey) {
    throw new Error("SARVAM_API_KEY is not set.");
  }

  const client = new SarvamAIClient({
    apiSubscriptionKey: apiKey,
  });

  // Same model + token budget as the API route (lib/sarvam/config.ts).
  const response = await client.chat.completionsV2({
    model: SARVAM_CHAT_MODEL,
    messages: [{ role: "user", content: "Hello! Briefly introduce yourself." }],
    max_tokens: SARVAM_CHAT_MAX_TOKENS,
  });

  const choice = response.choices?.[0];
  const assistantMessage = choice?.message?.content;

  if (typeof assistantMessage !== "string" || assistantMessage.trim().length === 0) {
    throw new Error(
      `Sarvam returned no assistant message (finish_reason: ${
        choice?.finish_reason ?? "unknown"
      }).`,
    );
  }

  console.log(assistantMessage.trim());
}

main().catch((error) => {
  const statusCode =
    typeof error === "object" && error !== null && "statusCode" in error
      ? (error as { statusCode?: unknown }).statusCode
      : undefined;
  const status = typeof statusCode === "number" ? ` (status ${statusCode})` : "";
  console.error(`Sarvam API request failed${status}.`);
  process.exitCode = 1;
});
