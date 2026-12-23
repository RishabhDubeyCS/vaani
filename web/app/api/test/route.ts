import { NextResponse } from "next/server";
import { SarvamAIClient } from "sarvamai";

export async function GET() {
  try {
    const client = new SarvamAIClient({
      apiSubscriptionKey: process.env.SARVAM_API_KEY!,
    });

    const response = await client.chat.completionsV2({
      model: "sarvam-105b",
      messages: [
        { role: "user", content: "Namaste! Ek line mein apna parichay do." },
      ],
      max_tokens: 200,
    });

    return NextResponse.json({ reply: response.choices?.[0]?.message?.content });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Unknown error" },
      { status: 500 }
    );
  }
}