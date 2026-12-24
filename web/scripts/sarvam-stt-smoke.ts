import { existsSync, readFileSync, createReadStream } from "node:fs";
import { join } from "node:path";

import { SarvamAIClient } from "sarvamai";

import {
  SARVAM_STT_LANGUAGE_CODE,
  SARVAM_STT_MODE,
  SARVAM_STT_MODEL,
  SARVAM_STT_TIMEOUT_SECONDS,
} from "../lib/sarvam/config.ts";

/**
 * MANUAL live smoke test for Sarvam speech-to-text (paid API call — kept
 * out of `npm test` so CI never consumes credits).
 *
 * Usage: generate or record a short (≤30s) audio file, then run:
 *   npm run sarvam:stt-smoke -- <path-to-audio-file>
 *
 * Uses the same config constants as the app wrapper
 * (`lib/sarvam/speech.ts`) but its own client/env loading, matching the
 * standalone pattern of `scripts/sarvam-test.ts`. Prints the transcript
 * and detected-language metadata for the supplied test recording.
 */

// Minimal .env.local loader (values already set in the environment win).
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

async function main(): Promise<void> {
  const audioPath = process.argv[2];

  if (!audioPath || !existsSync(audioPath)) {
    throw new Error(
      "Usage: npm run sarvam:stt-smoke -- <path-to-short-audio-file>",
    );
  }

  const apiKey = process.env.SARVAM_API_KEY?.trim();

  if (!apiKey) {
    throw new Error("SARVAM_API_KEY is not set.");
  }

  const client = new SarvamAIClient({ apiSubscriptionKey: apiKey });

  const response = await client.speechToText.transcribe(
    {
      file: createReadStream(audioPath),
      model: SARVAM_STT_MODEL,
      mode: SARVAM_STT_MODE,
      language_code: SARVAM_STT_LANGUAGE_CODE,
    },
    { timeoutInSeconds: SARVAM_STT_TIMEOUT_SECONDS },
  );

  console.log(
    JSON.stringify(
      {
        transcript: response.transcript,
        language_code: response.language_code ?? null,
        language_probability: response.language_probability ?? null,
        request_id: response.request_id ?? null,
      },
      null,
      2,
    ),
  );
}

main().catch((error: unknown) => {
  const statusCode =
    typeof error === "object" && error !== null && "statusCode" in error
      ? (error as { statusCode?: unknown }).statusCode
      : undefined;
  const status =
    typeof statusCode === "number" ? ` (status ${statusCode})` : "";
  console.error(`Sarvam STT API request failed${status}.`);
  process.exitCode = 1;
});
