import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) =>
      new Response(JSON.stringify(body), {
        status: init?.status ?? 200,
        headers: { "content-type": "application/json" },
      }),
  },
}));

const mocks = vi.hoisted(() => ({
  requireOrgContext: vi.fn(),
  listTasks: vi.fn(),
  createTask: vi.fn(),
  getTask: vi.fn(),
  updateTask: vi.fn(),
  deleteTask: vi.fn(),
}));

vi.mock("@/lib/auth/org-context", () => ({
  requireOrgContext: mocks.requireOrgContext,
}));

vi.mock("@/services/task-service", () => ({
  listTasks: mocks.listTasks,
  createTask: mocks.createTask,
  getTask: mocks.getTask,
  updateTask: mocks.updateTask,
  deleteTask: mocks.deleteTask,
  parseStatusFilter: (v: string | null) => v ?? undefined,
  parsePaginationParams: (limit: string | null, offset: string | null) => ({
    limit: limit === null ? 100 : Number(limit),
    offset: offset === null ? 0 : Number(offset),
  }),
}));

import { GET as getList, POST } from "@/app/api/tasks/route";
import {
  DELETE,
  GET as getOne,
  PATCH,
} from "@/app/api/tasks/[id]/route";
import { ApiError } from "@/lib/utils/api-error";

const ORG = {
  userId: "user_session",
  organizationId: "org_session",
  orgRole: "org:admin",
  orgSlug: "session-org",
};

function jsonRequest(url: string, body?: unknown, method = "GET"): Request {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireOrgContext.mockResolvedValue(ORG);
  mocks.listTasks.mockResolvedValue([]);
  mocks.createTask.mockResolvedValue({ id: "c000000000000000000000001" });
  mocks.getTask.mockResolvedValue({ id: "c000000000000000000000001" });
  mocks.updateTask.mockResolvedValue({ id: "c000000000000000000000001" });
  mocks.deleteTask.mockResolvedValue(true);
});

describe("GET /api/tasks", () => {
  it("derives organization from the session, ignoring client-supplied org params", async () => {
    const res = await getList(
      jsonRequest(
        "http://localhost/api/tasks?organizationId=org_evil&limit=10&offset=5",
      ),
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ data: [] });
    expect(mocks.listTasks).toHaveBeenCalledWith("org_session", {
      status: undefined,
      limit: 10,
      offset: 5,
    });
  });

  it("returns 401 when unauthenticated and 403 without an active organization", async () => {
    mocks.requireOrgContext.mockRejectedValue(
      new ApiError(401, "unauthorized", "Authentication required."),
    );
    const unauth = await getList(jsonRequest("http://localhost/api/tasks"));
    expect(unauth.status).toBe(401);
    await expect(unauth.json()).resolves.toEqual({
      error: { code: "unauthorized", message: "Authentication required." },
    });

    mocks.requireOrgContext.mockRejectedValue(
      new ApiError(403, "organization_required", "An active organization is required."),
    );
    const noOrg = await getList(jsonRequest("http://localhost/api/tasks"));
    expect(noOrg.status).toBe(403);
    await expect(noOrg.json()).resolves.toMatchObject({
      error: { code: "organization_required" },
    });
  });
});

describe("POST /api/tasks", () => {
  it("creates with session-derived identity (201) regardless of spoofed body fields", async () => {
    const res = await POST(
      jsonRequest("http://localhost/api/tasks", {
        title: "Hello",
        organizationId: "org_evil",
        createdBy: "user_evil",
      }, "POST"),
    );
    expect(res.status).toBe(201);
    expect(mocks.createTask).toHaveBeenCalledWith(
      "org_session",
      "user_session",
      expect.objectContaining({ title: "Hello" }),
    );
  });

  it("returns 401 when unauthenticated without creating", async () => {
    mocks.requireOrgContext.mockRejectedValue(
      new ApiError(401, "unauthorized", "Authentication required."),
    );
    const res = await POST(
      jsonRequest("http://localhost/api/tasks", { title: "Hello" }, "POST"),
    );
    expect(res.status).toBe(401);
    expect(mocks.createTask).not.toHaveBeenCalled();
  });
});

describe("/api/tasks/[id]", () => {
  const ctx = { params: Promise.resolve({ id: "c000000000000000000000001" }) };

  it("returns 404 for a task that is missing or in another organization", async () => {
    mocks.getTask.mockResolvedValue(null);
    const res = await getOne(new Request("http://localhost/api/tasks/x"), ctx);
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({
      error: { code: "task_not_found", message: "Task not found." },
    });
    expect(mocks.getTask).toHaveBeenCalledWith(
      "org_session",
      "c000000000000000000000001",
    );
  });

  it("patches and deletes within the session organization", async () => {
    const patchRes = await PATCH(
      jsonRequest("http://localhost/api/tasks/x", { status: "completed" }, "PATCH"),
      ctx,
    );
    expect(patchRes.status).toBe(200);
    expect(mocks.updateTask).toHaveBeenCalledWith(
      "org_session",
      "c000000000000000000000001",
      { status: "completed" },
    );

    const delRes = await DELETE(
      new Request("http://localhost/api/tasks/x", { method: "DELETE" }),
      ctx,
    );
    expect(delRes.status).toBe(200);
    await expect(delRes.json()).resolves.toEqual({
      data: { id: "c000000000000000000000001", deleted: true },
    });
  });
});
