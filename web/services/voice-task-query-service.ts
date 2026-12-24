import "server-only"

import {
  MAX_PAGE_LIMIT,
  listTasks,
  type TaskDb,
} from "@/services/task-service"
import {
  DueDateConversionError,
  convertLocalDueDateTime,
} from "@/lib/voice/due-date"
import type {
  SearchCompleteness,
  TaskQueryIntent,
  TaskQueryResolution,
  TaskResolutionKind,
} from "@/lib/voice/task-query-contract"
import type { TaskDTO } from "@/types/task"

export type { SearchCompleteness, TaskQueryResolution, TaskResolutionKind }

/** Hard bounds keep voice queries fast and predictable. */
export const DEFAULT_LIST_LIMIT = 20
export const MAX_CANDIDATE_COUNT = 10
export const SEARCH_BATCH_SIZE = MAX_PAGE_LIMIT
export const MAX_SEARCH_BATCHES = 5
/** Maximum tasks inspected per FIND_TASK / GET_TASK_DETAILS query (5 × 200). */
export const MAX_TASK_SCAN = SEARCH_BATCH_SIZE * MAX_SEARCH_BATCHES

export interface ResolveQueryOptions {
  /** Bounded internal batch size (clamped to `[1, MAX_PAGE_LIMIT]`). */
  batchSize?: number
  /** Bounded internal batch count (clamped to `[1, MAX_SEARCH_BATCHES]`). */
  maxBatches?: number
}

/**
 * Common English/Hinglish filler words stripped only during token matching
 * (never during exact normalized title comparison).
 */
const STOP_WORDS: ReadonlySet<string> = new Set([
  "a",
  "an",
  "the",
  "my",
  "me",
  "all",
  "please",
  "find",
  "show",
  "list",
  "get",
  "open",
  "check",
  "task",
  "tasks",
  "mera",
  "meri",
  "mere",
  "mujhko",
  "mujhe",
  "ka",
  "ki",
  "ke",
  "ko",
  "wala",
  "wali",
  "wale",
  "kaam",
  "dikhao",
  "batao",
  "karo",
])

/**
 * Unicode-safe normalization preserving letters, combining marks (essential
 * for Devanagari matras), and digits.
 */
export function normalizeMatchText(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function tokenize(normalized: string): string[] {
  return normalized.length === 0 ? [] : normalized.split(" ")
}

function significantTokens(normalized: string): string[] {
  const all = tokenize(normalized)
  const filtered = all.filter((token) => !STOP_WORDS.has(token))
  return filtered.length > 0 ? filtered : all
}

function hasContiguousSubsequence(haystack: string[], needle: string[]): boolean {
  if (needle.length === 0 || needle.length > haystack.length) {
    return false
  }
  for (let i = 0; i <= haystack.length - needle.length; i += 1) {
    let allMatch = true
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) {
        allMatch = false
        break
      }
    }
    if (allMatch) return true
  }
  return false
}

function tokenMatches(queryToken: string, candidateToken: string): boolean {
  if (queryToken === candidateToken) return true
  if (queryToken.length >= 4 && candidateToken.startsWith(queryToken)) return true
  if (candidateToken.length >= 4 && queryToken.startsWith(candidateToken)) return true
  return false
}

function matchCoverage(queryTokens: string[], targetTokens: string[]): number {
  if (queryTokens.length === 0 || targetTokens.length === 0) return 0
  let matched = 0
  for (const qt of queryTokens) {
    if (targetTokens.some((ct) => tokenMatches(qt, ct))) {
      matched += 1
    }
  }
  return matched / queryTokens.length
}

function nextLocalDateString(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number)
  const next = new Date(Date.UTC(y!, m! - 1, d! + 1))
  const year = String(next.getUTCFullYear()).padStart(4, "0")
  const month = String(next.getUTCMonth() + 1).padStart(2, "0")
  const day = String(next.getUTCDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

function localDayStartUtc(dateStr: string, timeZone: string): Date {
  try {
    const start = convertLocalDueDateTime(dateStr, null, timeZone)
    if (start) return start
  } catch (err) {
    if (
      err instanceof DueDateConversionError &&
      err.code === "clarification_required"
    ) {
      // Rare timezone where 00:00 is skipped by spring-forward DST.
      const fallback = convertLocalDueDateTime(dateStr, "01:00", timeZone)
      if (fallback) return fallback
    }
    throw err
  }
  throw new DueDateConversionError("invalid_due_date", "Invalid due date filter.")
}

export function buildLocalDayRange(
  dateStr: string,
  timeZone: string,
): { gte: Date; lt: Date } {
  return {
    gte: localDayStartUtc(dateStr, timeZone),
    lt: localDayStartUtc(nextLocalDateString(dateStr), timeZone),
  }
}

interface CandidateBucket {
  items: TaskDTO[]
  total: number
  seenIds: Set<string>
}

interface ScoredCandidate {
  task: TaskDTO
  coverage: number
}

function createBucket(): CandidateBucket {
  return { items: [], total: 0, seenIds: new Set() }
}

function addToBucket(bucket: CandidateBucket, task: TaskDTO): void {
  if (bucket.seenIds.has(task.id)) return
  bucket.seenIds.add(task.id)
  bucket.total += 1
  if (bucket.items.length < MAX_CANDIDATE_COUNT) {
    bucket.items.push(task)
  }
}

/**
 * Classifies one batch of tasks into bounded per-tier buckets without holding
 * the entire organization's tasks in memory. Priority order is preserved:
 * 1. Exact normalized title match.
 * 2. Exact contiguous token-sequence match in title.
 * 3. Strong token match on title (full coverage outranks partial coverage).
 * 4. Title + description fallback (used only when title tiers are all empty).
 */
interface TierAccumulators {
  exact: CandidateBucket
  phrase: CandidateBucket
  titleFull: CandidateBucket
  titlePartial: ScoredCandidate[]
  titlePartialTotal: number
  titlePartialIds: Set<string>
  description: CandidateBucket
}

function createAccumulators(): TierAccumulators {
  return {
    exact: createBucket(),
    phrase: createBucket(),
    titleFull: createBucket(),
    titlePartial: [],
    titlePartialTotal: 0,
    titlePartialIds: new Set(),
    description: createBucket(),
  }
}

function classifyBatch(
  batch: TaskDTO[],
  normRef: string,
  refTokens: string[],
  sigRefTokens: string[],
  acc: TierAccumulators,
): void {
  const minCoverage = sigRefTokens.length === 1 ? 1 : 0.6

  for (const task of batch) {
    const normTitle = normalizeMatchText(task.title)
    if (normTitle === normRef) {
      addToBucket(acc.exact, task)
      continue
    }

    const titleTokens = tokenize(normTitle)
    if (hasContiguousSubsequence(titleTokens, refTokens)) {
      addToBucket(acc.phrase, task)
      continue
    }

    const titleCoverage = matchCoverage(sigRefTokens, titleTokens)
    if (titleCoverage === 1) {
      addToBucket(acc.titleFull, task)
      continue
    }

    if (titleCoverage >= minCoverage) {
      if (!acc.titlePartialIds.has(task.id)) {
        acc.titlePartialIds.add(task.id)
        acc.titlePartialTotal += 1
        acc.titlePartial.push({ task, coverage: titleCoverage })
        acc.titlePartial.sort((a, b) => b.coverage - a.coverage)
        if (acc.titlePartial.length > MAX_CANDIDATE_COUNT) {
          acc.titlePartial.length = MAX_CANDIDATE_COUNT
        }
      }
      continue
    }

    // Only keep description fallback candidates while no title tier has matched.
    if (
      task.description &&
      acc.exact.total === 0 &&
      acc.phrase.total === 0 &&
      acc.titleFull.total === 0 &&
      acc.titlePartialTotal === 0
    ) {
      const combinedTokens = tokenize(
        normalizeMatchText(`${task.title} ${task.description}`),
      )
      if (matchCoverage(sigRefTokens, combinedTokens) >= 1) {
        addToBucket(acc.description, task)
      }
    }
  }
}

function selectWinningTier(acc: TierAccumulators): {
  items: TaskDTO[]
  total: number
  isTopTier: boolean
} {
  if (acc.exact.total > 0) {
    return { items: acc.exact.items, total: acc.exact.total, isTopTier: true }
  }
  if (acc.phrase.total > 0) {
    return { items: acc.phrase.items, total: acc.phrase.total, isTopTier: false }
  }
  if (acc.titleFull.total > 0) {
    return { items: acc.titleFull.items, total: acc.titleFull.total, isTopTier: false }
  }
  if (acc.titlePartialTotal > 0) {
    return {
      items: acc.titlePartial.map((entry) => entry.task),
      total: acc.titlePartialTotal,
      isTopTier: false,
    }
  }
  if (acc.description.total > 0) {
    return {
      items: acc.description.items,
      total: acc.description.total,
      isTopTier: false,
    }
  }
  return { items: [], total: 0, isTopTier: false }
}

function clampOption(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isInteger(value) || value < 1) {
    return fallback
  }
  return Math.min(value, max)
}

function baseFilters(intent: TaskQueryIntent) {
  return {
    status: intent.status,
    dueDate: intent.dueDate,
    taskReference: intent.taskReference,
  }
}

/**
 * Resolves a validated, read-only {@link TaskQueryIntent} strictly within the
 * authenticated caller's `organizationId`. Reuses `listTasks()` exclusively —
 * never executes direct Prisma queries or mutations, and never trusts any
 * AI-supplied task ID.
 *
 * Completeness invariant:
 * - Scans bounded batches in deterministic `(createdAt DESC, id DESC)` order
 *   until all matching-scope rows are exhausted OR the bounded batch budget is
 *   reached (stopping early only when Tier 1 exact matches are already >= 2).
 * - Never reports `unique` or `none` when `searchCompleteness === "incomplete"`.
 */
export async function resolveVoiceTaskQuery(
  organizationId: string,
  intent: TaskQueryIntent,
  timeZone: string,
  db?: TaskDb,
  options?: ResolveQueryOptions,
): Promise<TaskQueryResolution> {
  if (intent.intent === "UNCLEAR") {
    return {
      intent: intent.intent,
      resolution: "clarification_required",
      searchCompleteness: "complete",
      tasks: [],
      totalCount: 0,
      truncated: false,
      filters: baseFilters(intent),
      languageCode: intent.languageCode,
      message: null,
      clarificationQuestion:
        intent.clarificationQuestion ?? "Which task would you like me to find?",
      ...(intent.dateClarification
        ? { dateClarification: intent.dateClarification }
        : {}),
    }
  }

  if (intent.intent === "NOT_SUPPORTED") {
    return {
      intent: intent.intent,
      resolution: "not_supported",
      searchCompleteness: "complete",
      tasks: [],
      totalCount: 0,
      truncated: false,
      filters: baseFilters(intent),
      languageCode: intent.languageCode,
      message:
        "Task search is read-only. Ask me to find, list, or check details of your tasks.",
      clarificationQuestion: null,
    }
  }

  const dueDateRange = intent.dueDate
    ? buildLocalDayRange(intent.dueDate, timeZone)
    : undefined

  if (intent.intent === "LIST_TASKS") {
    // Fetch one extra row to report truncation and completeness accurately.
    const fetched = await listTasks(
      organizationId,
      {
        status: intent.status ?? undefined,
        dueDateRange,
        limit: DEFAULT_LIST_LIMIT + 1,
        offset: 0,
      },
      db,
    )
    const truncated = fetched.length > DEFAULT_LIST_LIMIT
    const tasks = truncated ? fetched.slice(0, DEFAULT_LIST_LIMIT) : fetched

    return {
      intent: intent.intent,
      resolution: tasks.length === 0 ? "none" : "list",
      searchCompleteness: truncated ? "incomplete" : "complete",
      tasks,
      totalCount: tasks.length,
      truncated,
      filters: baseFilters(intent),
      languageCode: intent.languageCode,
      message:
        tasks.length === 0
          ? "No tasks matched your filters."
          : truncated
            ? `Showing the most recent ${tasks.length} matching tasks.`
            : null,
      clarificationQuestion: null,
    }
  }

  // FIND_TASK or GET_TASK_DETAILS — bounded paginated org-scoped scan.
  const normRef = normalizeMatchText(intent.taskReference ?? "")
  if (!normRef) {
    return {
      intent: intent.intent,
      resolution: "none",
      searchCompleteness: "complete",
      tasks: [],
      totalCount: 0,
      truncated: false,
      filters: baseFilters(intent),
      languageCode: intent.languageCode,
      message: "No matching task was found.",
      clarificationQuestion: null,
    }
  }

  const refTokens = tokenize(normRef)
  const sigRefTokens = significantTokens(normRef)
  const batchSize = clampOption(options?.batchSize, SEARCH_BATCH_SIZE, MAX_PAGE_LIMIT)
  const maxBatches = clampOption(options?.maxBatches, MAX_SEARCH_BATCHES, MAX_SEARCH_BATCHES)

  const acc = createAccumulators()
  let searchCompleteness: SearchCompleteness = "incomplete"
  let stoppedEarlyAmbiguousExact = false

  for (let batchIndex = 0; batchIndex < maxBatches; batchIndex += 1) {
    const offset = batchIndex * batchSize
    const batch = await listTasks(
      organizationId,
      {
        status: intent.status ?? undefined,
        dueDateRange,
        limit: batchSize,
        offset,
      },
      db,
    )

    classifyBatch(batch, normRef, refTokens, sigRefTokens, acc)

    if (batch.length < batchSize) {
      searchCompleteness = "complete"
      break
    }

    // Multiple exact normalized title matches already prove ambiguity — no
    // lower-tier match can ever supersede Tier 1.
    if (acc.exact.total >= 2) {
      stoppedEarlyAmbiguousExact = true
      searchCompleteness = "incomplete"
      break
    }

    if (batchIndex === maxBatches - 1) {
      // Exact completeness check at the budget boundary (even for exact multiples).
      const peek = await listTasks(
        organizationId,
        {
          status: intent.status ?? undefined,
          dueDateRange,
          limit: 1,
          offset: offset + batchSize,
        },
        db,
      )
      searchCompleteness = peek.length === 0 ? "complete" : "incomplete"
    }
  }

  const winning = selectWinningTier(acc)

  // If multiple matches are already known in the winning tier (or early-stopped
  // exact ambiguity), report ambiguous even if more tasks remain unexamined.
  if (winning.total >= 2 || stoppedEarlyAmbiguousExact) {
    const candidateTruncated = winning.total > MAX_CANDIDATE_COUNT
    return {
      intent: intent.intent,
      resolution: "ambiguous",
      searchCompleteness,
      tasks: winning.items,
      totalCount: winning.total,
      truncated: candidateTruncated || searchCompleteness === "incomplete",
      filters: baseFilters(intent),
      languageCode: intent.languageCode,
      message:
        searchCompleteness === "incomplete"
          ? "Multiple tasks matched your request, and additional matches may exist. Please choose a task or narrow your search."
          : "Multiple tasks matched your request. Please choose the task you meant.",
      clarificationQuestion: "Which of these tasks did you mean?",
    }
  }

  // Completeness invariant: never claim `none` or `unique` when incomplete.
  if (searchCompleteness === "incomplete") {
    if (winning.total === 1) {
      return {
        intent: intent.intent,
        resolution: "incomplete",
        searchCompleteness: "incomplete",
        tasks: winning.items,
        totalCount: 1,
        truncated: true,
        filters: baseFilters(intent),
        languageCode: intent.languageCode,
        message:
          "I found a possible match, but I couldn't verify that it is the only matching task. Could you provide a more specific task name?",
        clarificationQuestion: "Could you provide a more specific task name?",
      }
    }

    return {
      intent: intent.intent,
      resolution: "incomplete",
      searchCompleteness: "incomplete",
      tasks: [],
      totalCount: 0,
      truncated: true,
      filters: baseFilters(intent),
      languageCode: intent.languageCode,
      message:
        "I couldn't finish searching all of your tasks, so I can't confirm whether a matching task exists. Could you narrow your search with a more specific name or filter?",
      clarificationQuestion: "Could you provide a more specific task name?",
    }
  }

  // Complete search: definitive outcomes.
  if (winning.total === 0) {
    return {
      intent: intent.intent,
      resolution: "none",
      searchCompleteness: "complete",
      tasks: [],
      totalCount: 0,
      truncated: false,
      filters: baseFilters(intent),
      languageCode: intent.languageCode,
      message: "No matching task was found.",
      clarificationQuestion: null,
    }
  }

  return {
    intent: intent.intent,
    resolution: "unique",
    searchCompleteness: "complete",
    tasks: winning.items,
    totalCount: 1,
    truncated: false,
    filters: baseFilters(intent),
    languageCode: intent.languageCode,
    message: null,
    clarificationQuestion: null,
  }
}
