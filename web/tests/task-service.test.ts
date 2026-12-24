import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { ApiError } from "@/lib/utils/api-error";
import {
  createTask,
  createVoiceTask,
  deleteTask,
  getTask,
  listTasks,
  parseCreateTaskInput,
  parseCreateVoiceTaskInput,
  parsePaginationParams,
  parseStatusFilter,
  parseUpdateTaskInput,
  updateTask,
  type TaskDb,
} from "@/services/task-service";

type Row = {
  id: string;
  organizationId: string;
  createdBy: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  dueDate: Date | null;
  source: string;
  sourceTranscript: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function cuid(n: number): string {
  return `c${String(n).padStart(24, "0")}`;
}

/** In-memory fake honouring the Prisma where/order/skip/take semantics used by the service. */
function createFakeDb() {
  const rows: Row[] = [];
  let seq = 0;
  let tick = 0;
  const nextDate = () => {
    tick += 1;
    return new Date(Date.UTC(2026, 0, 1) + tick * 1000);
  };
  const matches = (row: Row, where: Record<string, unknown>) =>
    Object.entries(where).every(
      ([key, value]) => (row as unknown as Record<string, unknown>)[key] === value,
    );

  const task = {
    findMany: vi.fn(
      async (args: {
        where: Record<string, unknown>;
        orderBy?: { createdAt: "desc" };
        skip?: number;
        take?: number;
      }) => {
        let found = rows.filter((r) => matches(r, args.where));
        found = [...found].sort(
          (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
        );
        const skip = args.skip ?? 0;
        const take = args.take ?? found.length;
        found = found.slice(skip, skip + take);
        return found.map((r) => ({ ...r }));
      },
    ),
    create: vi.fn(async (args: { data: Record<string, unknown> }) => {
      seq += 1;
      const now = nextDate();
      const row: Row = {
        id: cuid(seq),
        organizationId: args.data.organizationId as string,
        createdBy: args.data.createdBy as string,
        title: args.data.title as string,
        description: (args.data.description as string) ?? "",
        status: (args.data.status as string) ?? "pending",
        priority: (args.data.priority as string) ?? "medium",
        dueDate: (args.data.dueDate as Date | null) ?? null,
        source: (args.data.source as string) ?? "manual",
        sourceTranscript:
          (args.data.sourceTranscript as string | null) ?? null,
        createdAt: now,
        updatedAt: now,
      };
      rows.push(row);
      return { ...row };
    }),
    findFirst: vi.fn(
      async (args: { where: Record<string, unknown> }) => {
        const found = rows.find((r) => matches(r, args.where));
        return found ? { ...found } : null;
      },
    ),
    update: vi.fn(
      async (args: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const row = rows.find((r) => r.id === args.where.id);
        if (!row) {
          throw new Error("P2025");
        }
        Object.assign(row, args.data, { updatedAt: nextDate() });
        return { ...row };
      },
    ),
    deleteMany: vi.fn(
      async (args: { where: Record<string, unknown> }) => {
        const before = rows.length;
        for (let i = rows.length - 1; i >= 0; i -= 1) {
          if (matches(rows[i]!, args.where)) {
            rows.splice(i, 1);
          }
        }
        return { count: before - rows.length };
      },
    ),
  };

  return { db: { task } as unknown as TaskDb, rows, task };
}

function expectApiError(fn: () => unknown, status: number, code: string) {
  try {
    fn();
    expect.unreachable("expected ApiError to be thrown");
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(status);
    expect((err as ApiError).code).toBe(code);
  }
}

async function expectAsyncApiError(
  promise: Promise<unknown>,
  status: number,
  code: string,
) {
  await expect(promise).rejects.toMatchObject({ status, code });
}

describe("parseCreateTaskInput", () => {
  it("applies manual defaults and trims", () => {
    const input = parseCreateTaskInput({ title: "  Kal report  " });
    expect(input).toMatchObject({
      title: "Kal report",
      description: "",
      status: "pending",
      priority: "medium",
      dueDate: null,
      source: "manual",
      sourceTranscript: null,
    });
  });

  it("requires a non-empty title within limits", () => {
    expectApiError(() => parseCreateTaskInput({}), 400, "invalid_input");
    expectApiError(
      () => parseCreateTaskInput({ title: "   " }),
      400,
      "invalid_input",
    );
    expectApiError(
      () => parseCreateTaskInput({ title: "x".repeat(201) }),
      400,
      "invalid_input",
    );
    expectApiError(
      () => parseCreateTaskInput({ title: 42 }),
      400,
      "invalid_input",
    );
  });

  it("enforces description limit and enum/date validation", () => {
    expectApiError(
      () => parseCreateTaskInput({ title: "t", description: "x".repeat(2001) }),
      400,
      "invalid_input",
    );
    expectApiError(
      () => parseCreateTaskInput({ title: "t", status: "done" }),
      400,
      "invalid_input",
    );
    expectApiError(
      () => parseCreateTaskInput({ title: "t", priority: "urgent" }),
      400,
      "invalid_input",
    );
    expectApiError(
      () => parseCreateTaskInput({ title: "t", dueDate: "not-a-date" }),
      400,
      "invalid_input",
    );
    const input = parseCreateTaskInput({
      title: "t",
      dueDate: "2026-01-02T00:00:00.000Z",
      status: "in_progress",
      priority: "high",
    });
    expect(input.dueDate?.toISOString()).toBe("2026-01-02T00:00:00.000Z");
  });

  it("rejects client-supplied voice provenance", () => {
    expectApiError(
      () => parseCreateTaskInput({ title: "t", source: "voice" }),
      400,
      "invalid_input",
    );
    expectApiError(
      () =>
        parseCreateTaskInput({ title: "t", sourceTranscript: "forged" }),
      400,
      "invalid_input",
    );
  });

  it("ignores client-supplied identity fields (never mass-assigned)", () => {
    const input = parseCreateTaskInput({
      title: "t",
      organizationId: "org_evil",
      createdBy: "user_evil",
    });
    expect(input).not.toHaveProperty("organizationId");
    expect(input).not.toHaveProperty("createdBy");
  });
});

describe("parseUpdateTaskInput", () => {
  it("requires at least one field and a non-empty title when present", () => {
    expectApiError(() => parseUpdateTaskInput({}), 400, "invalid_input");
    expectApiError(
      () => parseUpdateTaskInput({ title: "  " }),
      400,
      "invalid_input",
    );
    expect(parseUpdateTaskInput({ status: "completed" })).toEqual({
      status: "completed",
    });
    expect(parseUpdateTaskInput({ dueDate: null })).toEqual({ dueDate: null });
  });

  it("rejects client-supplied voice provenance", () => {
    expectApiError(
      () => parseUpdateTaskInput({ source: "voice" }),
      400,
      "invalid_input",
    );
    expectApiError(
      () => parseUpdateTaskInput({ title: "t", sourceTranscript: "x" }),
      400,
      "invalid_input",
    );
  });
});

describe("parsePaginationParams / parseStatusFilter", () => {
  it("defaults to a bounded page and caps the limit", () => {
    expect(parsePaginationParams(null, null)).toEqual({ limit: 100, offset: 0 });
    expect(parsePaginationParams("200", "5")).toEqual({ limit: 200, offset: 5 });
    expectApiError(() => parsePaginationParams("201", null), 400, "invalid_input");
    expectApiError(() => parsePaginationParams("0", null), 400, "invalid_input");
    expectApiError(() => parsePaginationParams("abc", null), 400, "invalid_input");
    expectApiError(() => parsePaginationParams(null, "-1"), 400, "invalid_input");
  });

  it("validates the status filter", () => {
    expect(parseStatusFilter(null)).toBeUndefined();
    expect(parseStatusFilter("pending")).toBe("pending");
    expectApiError(() => parseStatusFilter("bogus"), 400, "invalid_input");
  });
});

describe("task service with Prisma-shaped fake db", () => {
  it("create stamps session organization/creator even when body spoofs them", async () => {
    const { db, task } = createFakeDb();
    const dto = await createTask(
      "org_session",
      "user_session",
      { title: "Task", organizationId: "org_evil", createdBy: "user_evil" },
      db,
    );
    expect(dto.organizationId).toBe("org_session");
    expect(dto.createdBy).toBe("user_session");
    expect(dto.source).toBe("manual");
    expect(dto.sourceTranscript).toBeNull();
    expect(task.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        organizationId: "org_session",
        createdBy: "user_session",
      }),
    });
  });

  it("rejects voice provenance on create/update before touching the db", async () => {
    const { db, task } = createFakeDb();
    await expectAsyncApiError(
      createTask("org_a", "user_a", { title: "t", source: "voice" }, db),
      400,
      "invalid_input",
    );
    const created = await createTask("org_a", "user_a", { title: "t" }, db);
    await expectAsyncApiError(
      updateTask("org_a", created.id, { sourceTranscript: "forged" }, db),
      400,
      "invalid_input",
    );
    expect(task.create).toHaveBeenCalledTimes(1);
  });

  it("lists only the caller's organization, newest first, with pagination", async () => {
    const { db } = createFakeDb();
    await createTask("org_a", "user_a", { title: "A1" }, db);
    await createTask("org_a", "user_a", { title: "A2", status: "completed" }, db);
    await createTask("org_b", "user_b", { title: "B1" }, db);
    await createTask("org_a", "user_a", { title: "A3" }, db);

    const page1 = await listTasks("org_a", { limit: 2, offset: 0 }, db);
    expect(page1.map((t) => t.title)).toEqual(["A3", "A2"]);
    const page2 = await listTasks("org_a", { limit: 2, offset: 2 }, db);
    expect(page2.map((t) => t.title)).toEqual(["A1"]);

    const completed = await listTasks(
      "org_a",
      { status: "completed", limit: 100, offset: 0 },
      db,
    );
    expect(completed.map((t) => t.title)).toEqual(["A2"]);
    expect(
      completed.every((t) => t.organizationId === "org_a"),
    ).toBe(true);
  });

  it("get/update/delete are indistinguishable across organizations (404 semantics)", async () => {
    const { db, rows } = createFakeDb();
    const created = await createTask("org_a", "user_a", { title: "Secret" }, db);

    expect((await getTask("org_a", created.id, db))?.title).toBe("Secret");
    expect(await getTask("org_b", created.id, db)).toBeNull();
    expect(
      await updateTask("org_b", created.id, { status: "completed" }, db),
    ).toBeNull();
    expect(await deleteTask("org_b", created.id, db)).toBe(false);
    expect(rows).toHaveLength(1);

    expect((await getTask("org_a", cuid(999), db))).toBeNull();
  });

  it("update and delete apply within the owning organization", async () => {
    const { db } = createFakeDb();
    const created = await createTask("org_a", "user_a", { title: "Old" }, db);
    const updated = await updateTask(
      "org_a",
      created.id,
      { title: "New", status: "completed", priority: "high" },
      db,
    );
    expect(updated).toMatchObject({
      id: created.id,
      title: "New",
      status: "completed",
      priority: "high",
    });
    expect(await deleteTask("org_a", created.id, db)).toBe(true);
    expect(await getTask("org_a", created.id, db)).toBeNull();
    expect(await deleteTask("org_a", created.id, db)).toBe(false);
  });

  it("invalid ids return null/false without querying", async () => {
    const { db, task } = createFakeDb();
    expect(await getTask("org_a", "not-a-cuid", db)).toBeNull();
    expect(await getTask("org_a", "../etc/passwd", db)).toBeNull();
    expect(await updateTask("org_a", "nope", { title: "x" }, db)).toBeNull();
    expect(await deleteTask("org_a", "nope", db)).toBe(false);
    expect(task.findFirst).not.toHaveBeenCalled();
    expect(task.deleteMany).not.toHaveBeenCalled();
  });
});

describe("parseCreateVoiceTaskInput / createVoiceTask", () => {
  it("stamps voice provenance, stores trimmed transcript, and uses session identity", async () => {
    const { db, task } = createFakeDb();
    const due = new Date("2026-12-25T04:30:00.000Z");
    const dto = await createVoiceTask(
      "org_session",
      "user_session",
      {
        title: "  Complete database assignment  ",
        description: "  Chapter 5  ",
        dueDate: due,
        priority: "high",
      },
      "  Mujhe kal database assignment complete karna hai  ",
      db,
    );

    expect(dto).toMatchObject({
      organizationId: "org_session",
      createdBy: "user_session",
      title: "Complete database assignment",
      description: "Chapter 5",
      status: "pending",
      priority: "high",
      dueDate: "2026-12-25T04:30:00.000Z",
      source: "voice",
      sourceTranscript: "Mujhe kal database assignment complete karna hai",
    });
    expect(task.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        organizationId: "org_session",
        createdBy: "user_session",
        source: "voice",
        sourceTranscript: "Mujhe kal database assignment complete karna hai",
      }),
    });
  });

  it("normalizes null or omitted description to empty string and defaults priority", () => {
    const input = parseCreateVoiceTaskInput(
      { title: "Call mentor", description: null, dueDate: null },
      "Call mentor",
    );
    expect(input).toEqual({
      title: "Call mentor",
      description: "",
      status: "pending",
      priority: "medium",
      dueDate: null,
      source: "voice",
      sourceTranscript: "Call mentor",
    });
  });

  it("rejects invalid title, description, priority, dueDate, and transcript", () => {
    expectApiError(
      () => parseCreateVoiceTaskInput({ title: "  " }, "t"),
      400,
      "invalid_input",
    );
    expectApiError(
      () => parseCreateVoiceTaskInput({ title: "x".repeat(201) }, "t"),
      400,
      "invalid_input",
    );
    expectApiError(
      () => parseCreateVoiceTaskInput({ title: "ok", description: "x".repeat(2001) }, "t"),
      400,
      "invalid_input",
    );
    expectApiError(
      () => parseCreateVoiceTaskInput({ title: "ok", description: 123 }, "t"),
      400,
      "invalid_input",
    );
    expectApiError(
      () => parseCreateVoiceTaskInput({ title: "ok", priority: "urgent" }, "t"),
      400,
      "invalid_input",
    );
    expectApiError(
      () => parseCreateVoiceTaskInput({ title: "ok", dueDate: "2026-12-25" }, "t"),
      400,
      "invalid_input",
    );
    expectApiError(
      () => parseCreateVoiceTaskInput({ title: "ok", dueDate: new Date("invalid") }, "t"),
      400,
      "invalid_input",
    );
    expectApiError(
      () => parseCreateVoiceTaskInput({ title: "ok" }, "   "),
      400,
      "invalid_input",
    );
    expectApiError(
      () => parseCreateVoiceTaskInput({ title: "ok" }, "x".repeat(5001)),
      400,
      "invalid_input",
    );
  });

  it("rejects spoofed identity, provenance, id, or status fields before touching db", async () => {
    const { db, task } = createFakeDb();
    for (const extra of [
      { source: "manual" },
      { sourceTranscript: "forged" },
      { organizationId: "org_evil" },
      { createdBy: "user_evil" },
      { status: "completed" },
      { id: cuid(1) },
    ]) {
      await expectAsyncApiError(
        createVoiceTask("org_a", "user_a", { title: "ok", ...extra }, "ok", db),
        400,
        "invalid_input",
      );
    }
    expect(task.create).not.toHaveBeenCalled();
  });
});
