import { isClerkConfigured } from "@/lib/auth/clerk-config";
import { getUserId } from "@/lib/auth/org-context";
import {
  SarvamConfigError,
  SarvamEmptyResponseError,
  chatCompletion,
} from "@/lib/sarvam/client";
import {
  ApiError,
  errorResponse,
  jsonData,
} from "@/lib/utils/api-error";

// Development-only Sarvam smoke test. Never available in production builds,
// and requires a signed-in user even in development so the paid API cannot
// be consumed anonymously. (No `dynamic` segment config: this app uses
// `cacheComponents`, with which route handlers are dynamic by construction.)

/**
 * GET /api/test (development only, authenticated)
 * Sends one fixed Hinglish prompt through the shared Sarvam client and
 * returns `{ data: { reply } }`. Production requests get a plain 404.
 */
export async function GET() {
  if (process.env.NODE_ENV !== "development") {
    return errorResponse(new ApiError(404, "not_found", "Not found."));
  }

  try {
    if (!isClerkConfigured()) {
      throw new ApiError(
        503,
        "auth_not_configured",
        "Authentication is not configured.",
      );
    }

    const userId = await getUserId();

    if (!userId) {
      throw new ApiError(401, "unauthorized", "Authentication required.");
    }

    const reply = await chatCompletion([
      { role: "user", content: "Namaste! Ek line mein apna parichay do." },
    ]);

    return jsonData({ reply });
  } catch (err) {
    if (err instanceof SarvamConfigError) {
      return errorResponse(
        new ApiError(503, "sarvam_not_configured", "AI service is not configured."),
      );
    }

    if (err instanceof SarvamEmptyResponseError) {
      return errorResponse(
        new ApiError(
          502,
          "sarvam_empty_response",
          "AI service returned an empty response.",
        ),
      );
    }

    // Never forward raw provider errors to the client.
    return errorResponse(err);
  }
}
