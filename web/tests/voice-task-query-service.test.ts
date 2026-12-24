import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import type { TaskDb } from "@/services/task-service"
import {
  DEFAULT_LIST_LIMIT,
  MAX_CANDIDATE_COUNT,
  resolveVoiceTaskQuery,
} from "@/services/voice-task-query-service"
import type { TaskQueryIntent } from "@/lib/voice/task-query-contract"

type Row = {
  id: string
  organizationId: string
  createdBy: string
  title: string
  description: string
  status: string
  priority: string
  dueDate: Date | null
  source: string
  sourceTranscript: string | null
  createdAt: Date
  updatedAt: Date
}

function cuid(n: number): string {
  return `c${String(n).padStart(24, "0")}`
}

function makeRow(n: number, overrides: Partial<Row> = {}): Row {
  const ts = new Date(Date.UTC(2026, 11, 20) + n * 1000)
  return {
    id: cuid(n),
    organizationId: "org_a",
    createdBy: "user_a",
    title: `Task ${n}`,
    description: "",
    status: "pending",
    priority: "medium",
    dueDate: null,
    source: "voice",
    sourceTranscript: null,
    createdAt: ts,
    updatedAt: ts,
    ...overrides,
  }
}

function createFakeDb(seed: Row[]) {
  const task = {
    findMany: vi.fn(
      async (args: {
        where: {
          organizationId: string
          status?: string
          dueDate?: { gte: Date; lt: Date }
        }
        skip?: number
        take?: number
      }) => {
        let found = seed.filter(
          (r) => r.organizationId === args.where.organizationId,
        )
        if (args.where.status) {
          found = found.filter((r) => r.status === args.where.status)
        }
        if (args.where.dueDate) {
          const { gte, lt } = args.where.dueDate
          found = found.filter(
            (r) =>
              r.dueDate !== null &&
              r.dueDate.getTime() >= gte.getTime() &&
              r.dueDate.getTime() < lt.getTime(),
          )
        }
        found = [...found].sort((a, b) => {
          const dt = b.createdAt.getTime() - a.createdAt.getTime()
          return dt !== 0 ? dt : b.id.localeCompare(a.id)
        })
        const skip = args.skip ?? 0
        const take = args.take ?? found.length
        return found.slice(skip, skip + take).map((r) => ({ ...r }))
      },
    ),
    create: vi.fn(),
    update: vi.fn(),
    deleteMany: vi.fn(),
  }
  return { db: { task } as unknown as TaskDb, task }
}

const findIntent = (
  taskReference: string,
  extra: Partial<TaskQueryIntent> = {},
): TaskQueryIntent => ({
  intent: "FIND_TASK",
  taskReference,
  status: null,
  dueDate: null,
  clarificationRequired: false,
  clarificationQuestion: null,
  languageCode: "en-IN",
  ...extra,
})

describe("resolveVoiceTaskQuery", () => {
  it("resolves exact normalized title matches uniquely (and handles Devanagari)", async () => {
    const { db, task } = createFakeDb([
      makeRow(1, { title: "Complete React Project!" }),
      makeRow(2, { title: "Complete React Project UI" }),
      makeRow(3, { title: "डेटाबेस असाइनमेंट" }),
    ])

    const exact = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("complete react project"),
      "Asia/Kolkata",
      db,
    )
    expect(exact.resolution).toBe("unique")
    expect(exact.tasks.map((t) => t.id)).toEqual([cuid(1)])

    const hindi = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("डेटाबेस असाइनमेंट", {
        intent: "GET_TASK_DETAILS",
        languageCode: "hi-IN",
      }),
      "Asia/Kolkata",
      db,
    )
    expect(hindi.resolution).toBe("unique")
    expect(hindi.tasks[0]?.title).toBe("डेटाबेस असाइनमेंट")
    expect(task.create).not.toHaveBeenCalled()
    expect(task.update).not.toHaveBeenCalled()
    expect(task.deleteMany).not.toHaveBeenCalled()
  })

  it("resolves a unique strong token match and falls back to description only when title misses", async () => {
    const { db } = createFakeDb([
      makeRow(1, { title: "Finish backend API auth" }),
      makeRow(2, { title: "Grocery shopping", description: "Buy milk and eggs" }),
    ])

    const strong = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("backend API task"),
      "Asia/Kolkata",
      db,
    )
    expect(strong.resolution).toBe("unique")
    expect(strong.tasks[0]?.id).toBe(cuid(1))

    const viaDesc = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("milk eggs"),
      "Asia/Kolkata",
      db,
    )
    expect(viaDesc.resolution).toBe("unique")
    expect(viaDesc.tasks[0]?.id).toBe(cuid(2))
  })

  it("keeps Java project search relevant and excludes unrelated assignments", async () => {
    const { db } = createFakeDb([
      makeRow(1, { title: "Complete Java project assignment" }),
      makeRow(2, { title: "Complete Java assignment" }),
      makeRow(3, { title: "Complete mathematics assignment" }),
      makeRow(4, { title: "Complete database assignment" }),
    ])

    const project = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("Java project"),
      "Asia/Kolkata",
      db,
    )
    expect(project.resolution).toBe("unique")
    expect(project.tasks.map((task) => task.title)).toEqual([
      "Complete Java project assignment",
    ])

    const assignment = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("Java assignment"),
      "Asia/Kolkata",
      db,
    )
    expect(assignment.tasks.map((task) => task.title)).toEqual([
      "Complete Java assignment",
    ])
    expect(assignment.tasks.map((task) => task.title)).not.toContain(
      "Complete mathematics assignment",
    )
    expect(assignment.tasks.map((task) => task.title)).not.toContain(
      "Complete database assignment",
    )
  })

  it("does not let description fallback match an unrelated title on partial coverage", async () => {
    const { db } = createFakeDb([
      makeRow(1, {
        title: "Complete mathematics assignment",
        description: "Review Java concepts",
      }),
    ])

    const result = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("Java project"),
      "Asia/Kolkata",
      db,
    )
    expect(result.resolution).toBe("none")
    expect(result.tasks).toEqual([])
  })

  it("returns ambiguous (never auto-picks newest) when multiple tasks match", async () => {
    const rows = Array.from({ length: 12 }, (_, idx) =>
      makeRow(idx + 1, { title: `React project phase ${idx + 1}` }),
    )
    const { db } = createFakeDb(rows)

    const result = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("React project"),
      "Asia/Kolkata",
      db,
    )
    expect(result.resolution).toBe("ambiguous")
    expect(result.tasks).toHaveLength(MAX_CANDIDATE_COUNT)
    expect(result.totalCount).toBe(12)
    expect(result.truncated).toBe(true)
    expect(result.clarificationQuestion).toBeTruthy()
  })

  it("returns none when no task matches and preserves organization isolation", async () => {
    const { db } = createFakeDb([
      makeRow(1, { organizationId: "org_b", title: "React project" }),
      makeRow(2, { organizationId: "org_a", title: "Database assignment" }),
    ])

    const crossOrg = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("React project"),
      "Asia/Kolkata",
      db,
    )
    expect(crossOrg.resolution).toBe("none")
    expect(crossOrg.tasks).toEqual([])
  })

  it("lists tasks with status and timezone-aware due-date filters and bounded pagination", async () => {
    const rows: Row[] = [
      // 2026-12-25 00:00 IST == 2026-12-24T18:30:00Z
      makeRow(1, {
        title: "Due IST start",
        status: "pending",
        dueDate: new Date("2026-12-24T18:30:00.000Z"),
      }),
      // 2026-12-25 23:59 IST == 2026-12-25T18:29:00Z
      makeRow(2, {
        title: "Due IST late",
        status: "pending",
        dueDate: new Date("2026-12-25T18:29:00.000Z"),
      }),
      // 2026-12-26 00:00 IST == 2026-12-25T18:30:00Z (excluded)
      makeRow(3, {
        title: "Due next IST day",
        status: "pending",
        dueDate: new Date("2026-12-25T18:30:00.000Z"),
      }),
      makeRow(4, {
        title: "Completed IST task",
        status: "completed",
        dueDate: new Date("2026-12-25T04:30:00.000Z"),
      }),
      ...Array.from({ length: 25 }, (_, i) =>
        makeRow(10 + i, { title: `Bulk pending ${i}`, status: "pending" }),
      ),
    ]
    const { db } = createFakeDb(rows)

    const dueTomorrow = await resolveVoiceTaskQuery(
      "org_a",
      {
        intent: "LIST_TASKS",
        taskReference: null,
        status: "pending",
        dueDate: "2026-12-25",
        clarificationRequired: false,
        clarificationQuestion: null,
        languageCode: "en-IN",
      },
      "Asia/Kolkata",
      db,
    )
    expect(dueTomorrow.resolution).toBe("list")
    expect(dueTomorrow.tasks.map((t) => t.title)).toEqual([
      "Due IST late",
      "Due IST start",
    ])
    expect(dueTomorrow.truncated).toBe(false)

    const bounded = await resolveVoiceTaskQuery(
      "org_a",
      {
        intent: "LIST_TASKS",
        taskReference: null,
        status: "pending",
        dueDate: null,
        clarificationRequired: false,
        clarificationQuestion: null,
        languageCode: "en-IN",
      },
      "Asia/Kolkata",
      db,
    )
    expect(bounded.resolution).toBe("list")
    expect(bounded.tasks).toHaveLength(DEFAULT_LIST_LIMIT)
    expect(bounded.truncated).toBe(true)
  })

  it("handles UNCLEAR and NOT_SUPPORTED without querying the database", async () => {
    const { db, task } = createFakeDb([])

    const unclear = await resolveVoiceTaskQuery(
      "org_a",
      {
        intent: "UNCLEAR",
        taskReference: null,
        status: null,
        dueDate: null,
        clarificationRequired: true,
        clarificationQuestion: "Which task did you mean?",
        languageCode: "en-IN",
      },
      "Asia/Kolkata",
      db,
    )
    expect(unclear.resolution).toBe("clarification_required")
    expect(unclear.clarificationQuestion).toBe("Which task did you mean?")

    const unsupported = await resolveVoiceTaskQuery(
      "org_a",
      {
        intent: "NOT_SUPPORTED",
        taskReference: null,
        status: null,
        dueDate: null,
        clarificationRequired: false,
        clarificationQuestion: null,
        languageCode: "en-IN",
      },
      "Asia/Kolkata",
      db,
    )
    expect(unsupported.resolution).toBe("not_supported")
    expect(unsupported.searchCompleteness).toBe("complete")
    expect(task.findMany).not.toHaveBeenCalled()
  })

  it("returns only date-matching candidates for a clarified relative date", async () => {
    const { db } = createFakeDb([
      makeRow(1, {
        title: "Complete Java project assignment",
        dueDate: new Date("2026-12-22T18:30:00.000Z"),
      }),
      makeRow(2, {
        title: "Complete Java assignment",
        dueDate: new Date("2026-12-25T18:30:00.000Z"),
      }),
      makeRow(3, {
        title: "Complete mathematics assignment",
        dueDate: new Date("2026-12-15T18:30:00.000Z"),
      }),
      makeRow(4, {
        title: "Complete database assignment",
        dueDate: new Date("2026-12-24T18:30:00.000Z"),
      }),
    ])

    const yesterday = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("assignment", { dueDate: "2026-12-23" }),
      "Asia/Kolkata",
      db,
    )
    expect(yesterday.resolution).toBe("unique")
    expect(yesterday.tasks.map((task) => task.title)).toEqual([
      "Complete Java project assignment",
    ])

    const tomorrow = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("assignment", { dueDate: "2026-12-25" }),
      "Asia/Kolkata",
      db,
    )
    expect(tomorrow.resolution).toBe("unique")
    expect(tomorrow.tasks.map((task) => task.title)).toEqual([
      "Complete database assignment",
    ])
  })
})

describe("resolveVoiceTaskQuery boundary & completeness guarantees", () => {
  it("never returns unique when one match is in the first 200 and another is after row 200", async () => {
    // Rows 250..51 are newest (batch 1 = 200 rows); rows 50..1 are older (batch 2).
    const rows = Array.from({ length: 250 }, (_, idx) => {
      const n = idx + 1
      if (n === 240) return makeRow(n, { title: "Database assignment" }) // inside first 200
      if (n === 10) return makeRow(n, { title: "Database assignment" }) // beyond row 200
      return makeRow(n, { title: `Unrelated task ${n}` })
    })
    const { db, task } = createFakeDb(rows)

    const result = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("database assignment"),
      "Asia/Kolkata",
      db,
    )
    expect(result.resolution).toBe("ambiguous")
    expect(result.totalCount).toBe(2)
    expect(result.tasks.map((t) => t.id)).toEqual([cuid(240), cuid(10)])
    expect(task.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }),
    )
  })

  it("returns unique at exact 200-task and 1000-task boundaries when search is exhausted", async () => {
    const rows200 = Array.from({ length: 200 }, (_, idx) => {
      const n = idx + 1
      return makeRow(n, {
        title: n === 150 ? "Unique target alpha" : `Filler ${n}`,
      })
    })
    const { db: db200 } = createFakeDb(rows200)
    const res200 = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("Unique target alpha"),
      "Asia/Kolkata",
      db200,
    )
    expect(res200.resolution).toBe("unique")
    expect(res200.searchCompleteness).toBe("complete")
    expect(res200.truncated).toBe(false)

    const rows1000 = Array.from({ length: 1000 }, (_, idx) => {
      const n = idx + 1
      return makeRow(n, {
        title: n === 5 ? "Deep unique target" : `Filler ${n}`,
      })
    })
    const { db: db1000 } = createFakeDb(rows1000)
    const res1000 = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("Deep unique target"),
      "Asia/Kolkata",
      db1000,
    )
    expect(res1000.resolution).toBe("unique")
    expect(res1000.searchCompleteness).toBe("complete")
    expect(res1000.truncated).toBe(false)
  })

  it("finds a matching task placed beyond row 200 instead of returning none", async () => {
    const rows = Array.from({ length: 250 }, (_, idx) => {
      const n = idx + 1
      return makeRow(n, {
        title: n === 5 ? "Hidden older assignment" : `Noise task ${n}`,
      })
    })
    const { db } = createFakeDb(rows)

    const result = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("Hidden older assignment"),
      "Asia/Kolkata",
      db,
    )
    expect(result.resolution).toBe("unique")
    expect(result.searchCompleteness).toBe("complete")
    expect(result.tasks[0]?.id).toBe(cuid(5))
  })

  it("returns incomplete (never unique or none) when the search budget is exhausted", async () => {
    const rowsWithOne = Array.from({ length: 250 }, (_, idx) => {
      const n = idx + 1
      return makeRow(n, {
        title: n === 240 ? "Budget test task" : `Filler ${n}`,
      })
    })
    const { db: dbOne } = createFakeDb(rowsWithOne)
    const incompleteOne = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("Budget test task"),
      "Asia/Kolkata",
      dbOne,
      { batchSize: 200, maxBatches: 1 },
    )
    expect(incompleteOne.resolution).toBe("incomplete")
    expect(incompleteOne.searchCompleteness).toBe("incomplete")
    expect(incompleteOne.truncated).toBe(true)
    expect(incompleteOne.tasks).toHaveLength(1)

    const rowsWithZero = Array.from({ length: 250 }, (_, idx) => {
      const n = idx + 1
      return makeRow(n, {
        title: n === 5 ? "Beyond budget task" : `Filler ${n}`,
      })
    })
    const { db: dbZero } = createFakeDb(rowsWithZero)
    const incompleteZero = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("Beyond budget task"),
      "Asia/Kolkata",
      dbZero,
      { batchSize: 200, maxBatches: 1 },
    )
    expect(incompleteZero.resolution).toBe("incomplete")
    expect(incompleteZero.searchCompleteness).toBe("incomplete")
    expect(incompleteZero.truncated).toBe(true)
    expect(incompleteZero.tasks).toEqual([])
  })

  it("returns ambiguous with searchCompleteness incomplete when 2+ matches exist and budget is exceeded", async () => {
    const rows = Array.from({ length: 250 }, (_, idx) => {
      const n = idx + 1
      if (n === 240 || n === 230 || n === 5) {
        return makeRow(n, { title: "Budget ambiguous task" })
      }
      return makeRow(n, { title: `Filler ${n}` })
    })
    const { db, task } = createFakeDb(rows)

    const result = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("Budget ambiguous task"),
      "Asia/Kolkata",
      db,
      { batchSize: 200, maxBatches: 1 },
    )
    expect(result.resolution).toBe("ambiguous")
    expect(result.searchCompleteness).toBe("incomplete")
    expect(result.truncated).toBe(true)
    expect(result.tasks.map((t) => t.id)).toEqual([cuid(240), cuid(230)])
    // Early-stopped on Tier 1 exact matches >= 2 without peeking further.
    expect(task.findMany).toHaveBeenCalledTimes(1)
  })

  it("handles default >1000 budget exhaustion accurately", async () => {
    const rows = Array.from({ length: 1001 }, (_, idx) => {
      const n = idx + 1
      return makeRow(n, {
        title: n === 1001 ? "Sole recent match" : `Noise ${n}`,
      })
    })
    const { db, task } = createFakeDb(rows)

    const result = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("Sole recent match"),
      "Asia/Kolkata",
      db,
    )
    expect(result.resolution).toBe("incomplete")
    expect(result.searchCompleteness).toBe("incomplete")
    expect(result.truncated).toBe(true)
    // 5 batches + 1 single-row peek
    expect(task.findMany).toHaveBeenCalledTimes(6)
  })

  it("handles NFKC fullwidth Latin, Devanagari matras, Hinglish, punctuation, and org isolation", async () => {
    const rows = [
      makeRow(1, { title: "Ｒｅａｃｔ—Project!" }),
      makeRow(2, { title: "परीक्षा की तैयारी" }),
      makeRow(3, { title: "API Integration", organizationId: "org_b" }),
      makeRow(4, { title: "Database backup", description: "Nightly Neon dump" }),
    ]
    const { db } = createFakeDb(rows)

    const nfkc = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("react project"),
      "Asia/Kolkata",
      db,
    )
    expect(nfkc.resolution).toBe("unique")
    expect(nfkc.tasks[0]?.id).toBe(cuid(1))

    const matras = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("परीक्षा तैयारी", { languageCode: "hi-IN" }),
      "Asia/Kolkata",
      db,
    )
    expect(matras.resolution).toBe("unique")
    expect(matras.tasks[0]?.id).toBe(cuid(2))

    const isolated = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("API Integration"),
      "Asia/Kolkata",
      db,
    )
    expect(isolated.resolution).toBe("none")
    expect(isolated.searchCompleteness).toBe("complete")

    const descFallback = await resolveVoiceTaskQuery(
      "org_a",
      findIntent("neon dump"),
      "Asia/Kolkata",
      db,
    )
    expect(descFallback.resolution).toBe("unique")
    expect(descFallback.tasks[0]?.id).toBe(cuid(4))
  })
})
