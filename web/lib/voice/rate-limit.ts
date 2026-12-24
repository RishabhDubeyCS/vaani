/**
 * Temporary in-memory rate limiter for paid transcription calls.
 *
 * LIMITATION: state is per-process (each serverless instance has its own
 * counters), so this is a abuse brake, not a distributed quota. A
 * production-grade limiter (e.g. Upstash/Redis-backed) should replace this
 * when voice traffic grows; the interface (`consume(key)`) is all callers
 * depend on. Keys must be server-derived (organization + user), never
 * client-supplied.
 */
export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until the current window resets (0 when allowed). */
  retryAfterSeconds: number;
}

export const TRANSCRIPTION_RATE_LIMIT_PER_MINUTE = 20;
export const TRANSCRIPTION_RATE_WINDOW_MS = 60_000;

export class FixedWindowRateLimiter {
  private readonly windows = new Map<
    string,
    { count: number; windowStart: number }
  >();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  consume(key: string, now: number = Date.now()): RateLimitResult {
    // Opportunistic cleanup so the map cannot grow without bound.
    if (this.windows.size > 10_000) {
      for (const [k, entry] of this.windows) {
        if (now - entry.windowStart >= this.windowMs) {
          this.windows.delete(k);
        }
      }
    }

    const existing = this.windows.get(key);

    if (!existing || now - existing.windowStart >= this.windowMs) {
      this.windows.set(key, { count: 1, windowStart: now });
      return { allowed: true, retryAfterSeconds: 0 };
    }

    if (existing.count < this.limit) {
      existing.count += 1;
      return { allowed: true, retryAfterSeconds: 0 };
    }

    return {
      allowed: false,
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((existing.windowStart + this.windowMs - now) / 1000),
      ),
    };
  }

  reset(): void {
    this.windows.clear();
  }
}

/** Shared limiter instance for POST /api/voice/transcribe. */
export const transcriptionRateLimiter = new FixedWindowRateLimiter(
  TRANSCRIPTION_RATE_LIMIT_PER_MINUTE,
  TRANSCRIPTION_RATE_WINDOW_MS,
);

export const TASK_QUERY_RATE_LIMIT_PER_MINUTE = 30;

/** Shared limiter instance for POST /api/voice/resolve (read-only AI queries). */
export const taskQueryRateLimiter = new FixedWindowRateLimiter(
  TASK_QUERY_RATE_LIMIT_PER_MINUTE,
  TRANSCRIPTION_RATE_WINDOW_MS,
);
