import "server-only";

import { getDb, type DbClient } from "@/lib/db/client";
import { ApiError } from "@/lib/utils/api-error";
import type { Task } from "@/generated/prisma/client";
import { Prisma } from "@/generated/prisma/client";
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  type CreateTaskInput,
  type TaskDTO,
  type TaskPriority,
  type TaskStatus,
  type UpdateTaskInput,
} from "@/types/task";

/**
 * Task business logic (Prisma / Neon PostgreSQL). Tenant isolation invariant:
 * EVERY query includes `organizationId` from the verified session context, and
 * IDs are always matched together with the organization — a task from another
 * organization is indistinguishable from a missing one (404, no existence leak).
 * Client-supplied `organizationId`/`createdBy` are ignored; client-supplied
 * `source`/`sourceTranscript` are rejected (server-assigned provenance).
 */

const TITLE_MAX_LENGTH = 200;
const DESCRIPTION_MAX_LENGTH = 2000;
const SOURCE_TRANSCRIPT_MAX_LENGTH = 5000;

export const DEFAULT_PAGE_LIMIT = 100;
export const MAX_PAGE_LIMIT = 200;
const MAX_PAGE_OFFSET = 10_000;

export interface ListTasksOptions {
  status?: TaskStatus;
  dueDateRange?: { gte: Date; lt: Date };
  limit: number;
  offset: number;
}

/** Minimal Prisma surface used here (allows injecting a fake in tests). */
export type TaskDb = Pick<DbClient, "task">;

const CUID_PATTERN = /^c[a-z0-9]{24}$/;

function badRequest(message: string): ApiError {
  return new ApiError(400, "invalid_input", message);
}

function toTaskDTO(doc: Task): TaskDTO {
  return {
    id: doc.id,
    organizationId: doc.organizationId,
    createdBy: doc.createdBy,
    title: doc.title,
    description: doc.description ?? "",
    status: doc.status as TaskStatus,
    priority: doc.priority as TaskPriority,
    dueDate: doc.dueDate ? doc.dueDate.toISOString() : null,
    source: doc.source as TaskDTO["source"],
    sourceTranscript: doc.sourceTranscript ?? null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

function parseOptionalString(
  body: Record<string, unknown>,
  field: string,
  maxLength: number,
): string | undefined {
  const value = body[field];

  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== "string") {
    throw badRequest(`"${field}" must be a string.`);
  }

  const trimmed = value.trim();

  if (trimmed.length > maxLength) {
    throw badRequest(`"${field}" must be at most ${maxLength} characters.`);
  }

  return trimmed;
}

function parseEnum<T extends string>(
  value: unknown,
  field: string,
  allowed: readonly T[],
): T | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    throw badRequest(
      `"${field}" must be one of: ${allowed.join(", ")}.`,
    );
  }

  return value as T;
}

function parseDueDate(
  value: unknown,
): Date | null | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (value === null) {
    return null;
  }

  if (typeof value !== "string" || value.trim().length === 0) {
    throw badRequest('"dueDate" must be an ISO date string or null.');
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw badRequest('"dueDate" must be a valid date.');
  }

  return date;
}

/**
 * Voice provenance is assigned by the server (future STT pipeline), never by
 * clients. Reject—rather than silently ignore—so forged manual tasks cannot
 * masquerade as voice-originated ones.
 */
function assertNoClientProvenance(body: Record<string, unknown>): void {
  if (Object.hasOwn(body, "source") || Object.hasOwn(body, "sourceTranscript")) {
    throw badRequest('"source" and "sourceTranscript" are assigned by the server.');
  }
}

/** Validates + normalizes an unknown request body into a create payload. */
export function parseCreateTaskInput(
  body: Record<string, unknown>,
): CreateTaskInput {
  assertNoClientProvenance(body);

  const title = parseOptionalString(body, "title", TITLE_MAX_LENGTH);

  if (!title) {
    throw badRequest('"title" is required.');
  }

  return {
    title,
    description:
      parseOptionalString(body, "description", DESCRIPTION_MAX_LENGTH) ?? "",
    status: parseEnum(body.status, "status", TASK_STATUSES) ?? "pending",
    priority:
      parseEnum(body.priority, "priority", TASK_PRIORITIES) ?? "medium",
    dueDate: parseDueDate(body.dueDate) ?? null,
    source: "manual",
    sourceTranscript: null,
  };
}

/** Validates + normalizes an unknown request body into a partial update. */
export function parseUpdateTaskInput(
  body: Record<string, unknown>,
): UpdateTaskInput {
  assertNoClientProvenance(body);

  const update: UpdateTaskInput = {};

  const title = parseOptionalString(body, "title", TITLE_MAX_LENGTH);
  if (title !== undefined) {
    if (title.length === 0) {
      throw badRequest('"title" must not be empty.');
    }
    update.title = title;
  }

  const description = parseOptionalString(
    body,
    "description",
    DESCRIPTION_MAX_LENGTH,
  );
  if (description !== undefined) {
    update.description = description;
  }

  const status = parseEnum(body.status, "status", TASK_STATUSES);
  if (status !== undefined) {
    update.status = status;
  }

  const priority = parseEnum(body.priority, "priority", TASK_PRIORITIES);
  if (priority !== undefined) {
    update.priority = priority;
  }

  const dueDate = parseDueDate(body.dueDate);
  if (dueDate !== undefined) {
    update.dueDate = dueDate;
  }

  if (Object.keys(update).length === 0) {
    throw badRequest("At least one updatable field is required.");
  }

  return update;
}

/** Validates an optional `?status=` filter value. */
export function parseStatusFilter(
  value: string | null,
): TaskStatus | undefined {
  if (value === null) {
    return undefined;
  }

  if (!(TASK_STATUSES as readonly string[]).includes(value)) {
    throw badRequest(
      `"status" must be one of: ${TASK_STATUSES.join(", ")}.`,
    );
  }

  return value as TaskStatus;
}

function parsePageParam(
  value: string | null,
  field: string,
  fallback: number,
  max: number,
): number {
  if (value === null) {
    return fallback;
  }

  if (!/^\d+$/.test(value)) {
    throw badRequest(`"${field}" must be a non-negative integer.`);
  }

  const parsed = Number(value);

  if (!Number.isSafeInteger(parsed) || parsed > max) {
    throw badRequest(`"${field}" must be at most ${max}.`);
  }

  return parsed;
}

/**
 * Bounded pagination: `?limit=` defaults to {@link DEFAULT_PAGE_LIMIT} and is
 * capped at {@link MAX_PAGE_LIMIT}; `?offset=` defaults to 0. Existing
 * clients that send no params now receive the first bounded page instead of
 * an unbounded list (the in-repo UI pages through with limit/offset).
 */
export function parsePaginationParams(
  limitValue: string | null,
  offsetValue: string | null,
): { limit: number; offset: number } {
  const limit = parsePageParam(
    limitValue,
    "limit",
    DEFAULT_PAGE_LIMIT,
    MAX_PAGE_LIMIT,
  );

  if (limitValue !== null && limit < 1) {
    throw badRequest('"limit" must be at least 1.');
  }

  const offset = parsePageParam(offsetValue, "offset", 0, MAX_PAGE_OFFSET);

  return { limit, offset };
}

export function isValidTaskId(id: string): boolean {
  return CUID_PATTERN.test(id);
}

export async function listTasks(
  organizationId: string,
  options: ListTasksOptions = { limit: DEFAULT_PAGE_LIMIT, offset: 0 },
  db: TaskDb = getDb(),
): Promise<TaskDTO[]> {
  const docs = await db.task.findMany({
    where: {
      organizationId,
      ...(options.status ? { status: options.status } : {}),
      ...(options.dueDateRange
        ? {
            dueDate: {
              gte: options.dueDateRange.gte,
              lt: options.dueDateRange.lt,
            },
          }
        : {}),
    },
    // Deterministic tie-breaker ensures offset pagination never skips or
    // duplicates rows sharing the same createdAt timestamp.
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: options.offset,
    take: options.limit,
  });

  return docs.map(toTaskDTO);
}

export async function createTask(
  organizationId: string,
  createdBy: string,
  body: Record<string, unknown>,
  db: TaskDb = getDb(),
): Promise<TaskDTO> {
  const input = parseCreateTaskInput(body);

  const doc = await db.task.create({
    data: {
      organizationId,
      createdBy,
      ...input,
    },
  });

  return toTaskDTO(doc);
}

const VOICE_TASK_KEYS: ReadonlySet<string> = new Set([
  "title",
  "description",
  "dueDate",
  "priority",
]);

/**
 * Trusted voice task creation. `organizationId`, `createdBy` and
 * `sourceTranscript` come exclusively from the server-side verified context;
 * `source` is always stamped `"voice"`. Client-supplied identity or provenance
 * fields are rejected, never ignored, so spoofing cannot slip through.
 */
export function parseCreateVoiceTaskInput(
  body: Record<string, unknown>,
  sourceTranscript: string,
): CreateTaskInput {
  for (const key of Object.keys(body)) {
    if (!VOICE_TASK_KEYS.has(key)) {
      throw badRequest(`"${key}" is not an allowed voice task field.`);
    }
  }

  const title = parseOptionalString(body, "title", TITLE_MAX_LENGTH);
  if (!title) {
    throw badRequest('"title" is required.');
  }

  if (typeof sourceTranscript !== "string") {
    throw badRequest("A valid source transcript is required.");
  }

  const transcript = sourceTranscript.trim();
  if (transcript.length === 0 || transcript.length > SOURCE_TRANSCRIPT_MAX_LENGTH) {
    throw badRequest("A valid source transcript is required.");
  }

  const dueDate = body.dueDate;
  if (
    dueDate !== undefined &&
    dueDate !== null &&
    (!(dueDate instanceof Date) || Number.isNaN(dueDate.getTime()))
  ) {
    throw badRequest('"dueDate" must be a valid Date or null.');
  }

  const normalizedBody =
    body.description === null ? { ...body, description: "" } : body;

  return {
    title,
    description:
      parseOptionalString(normalizedBody, "description", DESCRIPTION_MAX_LENGTH) ?? "",
    status: "pending",
    priority:
      parseEnum(body.priority, "priority", TASK_PRIORITIES) ?? "medium",
    dueDate: (dueDate as Date | null | undefined) ?? null,
    source: "voice",
    sourceTranscript: transcript,
  };
}

export async function createVoiceTask(
  organizationId: string,
  createdBy: string,
  body: Record<string, unknown>,
  sourceTranscript: string,
  db: TaskDb = getDb(),
): Promise<TaskDTO> {
  const input = parseCreateVoiceTaskInput(body, sourceTranscript);

  const doc = await db.task.create({
    data: {
      organizationId,
      createdBy,
      ...input,
    },
  });

  return toTaskDTO(doc);
}

export async function getTask(
  organizationId: string,
  id: string,
  db: TaskDb = getDb(),
): Promise<TaskDTO | null> {
  if (!isValidTaskId(id)) {
    return null;
  }

  const doc = await db.task.findFirst({
    where: { id, organizationId },
  });

  return doc ? toTaskDTO(doc) : null;
}

export async function updateTask(
  organizationId: string,
  id: string,
  body: Record<string, unknown>,
  db: TaskDb = getDb(),
): Promise<TaskDTO | null> {
  if (!isValidTaskId(id)) {
    return null;
  }

  const input = parseUpdateTaskInput(body);

  const existing = await db.task.findFirst({
    where: { id, organizationId },
  });

  if (!existing) {
    return null;
  }

  try {
    const doc = await db.task.update({
      where: { id },
      data: input,
    });
    return toTaskDTO(doc);
  } catch (err) {
    // Deleted between the existence check and the update: same 404 semantics.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2025"
    ) {
      return null;
    }
    throw err;
  }
}

export async function deleteTask(
  organizationId: string,
  id: string,
  db: TaskDb = getDb(),
): Promise<boolean> {
  if (!isValidTaskId(id)) {
    return false;
  }

  const result = await db.task.deleteMany({
    where: { id, organizationId },
  });
  return result.count > 0;
}
