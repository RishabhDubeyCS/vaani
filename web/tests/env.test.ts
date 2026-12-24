import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) =>
      new Response(JSON.stringify(body), {
        status: init?.status ?? 200,
        headers: { "content-type": "application/json" },
      }),
  },
}));

import { isClerkConfigured } from "@/lib/auth/clerk-config";
import { getSarvamApiKey, requireDatabaseUrl } from "@/lib/env";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("requireDatabaseUrl", () => {
  it("returns the trimmed DATABASE_URL when set", () => {
    vi.stubEnv("DATABASE_URL", "  postgresql://example.invalid/db  ");
    expect(requireDatabaseUrl()).toBe("postgresql://example.invalid/db");
  });

  it("throws a safe 503 when DATABASE_URL is missing or blank", () => {
    vi.stubEnv("DATABASE_URL", "");
    expect(() => requireDatabaseUrl()).toThrowError(
      expect.objectContaining({ status: 503, code: "db_not_configured" }),
    );

    vi.stubEnv("DATABASE_URL", "   ");
    expect(() => requireDatabaseUrl()).toThrowError(
      expect.objectContaining({ status: 503, code: "db_not_configured" }),
    );
  });
});

describe("getSarvamApiKey", () => {
  it("returns the trimmed key when set", () => {
    vi.stubEnv("SARVAM_API_KEY", "  secret-ish-value  ");
    expect(getSarvamApiKey()).toBe("secret-ish-value");
  });

  it("returns null when missing or blank (service decides its own error)", () => {
    vi.stubEnv("SARVAM_API_KEY", "");
    expect(getSarvamApiKey()).toBeNull();

    vi.stubEnv("SARVAM_API_KEY", "   ");
    expect(getSarvamApiKey()).toBeNull();
  });
});

describe("isClerkConfigured", () => {
  it("is true only when both Clerk keys are present", () => {
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_test_example");
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_example");
    expect(isClerkConfigured()).toBe(true);

    vi.stubEnv("CLERK_SECRET_KEY", "");
    expect(isClerkConfigured()).toBe(false);

    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_example");
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "  ");
    expect(isClerkConfigured()).toBe(false);
  });
});

describe("per-service isolation", () => {
  it("database validation does not require Sarvam or Clerk keys", () => {
    vi.stubEnv("DATABASE_URL", "postgresql://example.invalid/db");
    vi.stubEnv("SARVAM_API_KEY", "");
    vi.stubEnv("CLERK_SECRET_KEY", "");
    expect(requireDatabaseUrl()).toBe("postgresql://example.invalid/db");
    expect(getSarvamApiKey()).toBeNull();
    expect(isClerkConfigured()).toBe(false);
  });
});
