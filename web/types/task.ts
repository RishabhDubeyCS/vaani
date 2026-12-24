export const TASK_STATUSES = ["pending", "in_progress", "completed"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ["low", "medium", "high"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_SOURCES = ["manual", "voice"] as const;
export type TaskSource = (typeof TASK_SOURCES)[number];

/** Wire shape returned by the Task API (dates as ISO strings). */
export interface TaskDTO {
  id: string;
  organizationId: string;
  createdBy: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  source: TaskSource;
  sourceTranscript: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Normalized, validated create payload (server-side only).
 * `source`/`sourceTranscript` are server-assigned provenance: the manual
 * create path always stamps `manual`/`null`. Future voice creation will set
 * them server-side from the STT pipeline — clients may not supply them.
 */
export interface CreateTaskInput {
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: Date | null;
  source: TaskSource;
  sourceTranscript: string | null;
}

/** Normalized, validated partial-update payload (server-side only). */
export interface UpdateTaskInput {
  title?: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  dueDate?: Date | null;
}
