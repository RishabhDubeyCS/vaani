import { loadEnvConfig } from "@next/env";
import { SarvamAIClient } from "sarvamai";

loadEnvConfig(process.cwd());

async function main() {
  const apiKey = process.env.SARVAM_API_KEY;

  if (!apiKey) {
    throw new Error("SARVAM_API_KEY is not set.");
  }

  const client = new SarvamAIClient({
    apiSubscriptionKey: apiKey,
  });

  const response = await client.chat.completionsV2({
    model: "sarvam-105b-conversations",
    messages: [{ role: "user", content: "Hello! Briefly introduce yourself." }],
  });

  const assistantMessage = response.choices?.[0]?.message?.content;

  if (typeof assistantMessage !== "string") {
    throw new Error("Sarvam returned no assistant message.");
  }

  console.log(assistantMessage);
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
