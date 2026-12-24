import { requireOrgContext } from "@/lib/auth/org-context";
import {
  ApiError,
  errorResponse,
  jsonData,
  parseJsonObjectBody,
} from "@/lib/utils/api-error";
import { deleteTask, getTask, updateTask } from "@/services/task-service";

type TaskRouteContext = { params: Promise<{ id: string }> };

function taskNotFound(): ApiError {
  // Same response for missing IDs and other organizations' tasks —
  // cross-tenant existence is never revealed.
  return new ApiError(404, "task_not_found", "Task not found.");
}

/** GET /api/tasks/[id] — fetch one task from the caller's organization. */
export async function GET(_request: Request, context: TaskRouteContext) {
  try {
    const org = await requireOrgContext();
    const { id } = await context.params;
    const task = await getTask(org.organizationId, id);

    if (!task) {
      throw taskNotFound();
    }

    return jsonData(task);
  } catch (err) {
    return errorResponse(err);
  }
}

/** PATCH /api/tasks/[id] — update a task in the caller's organization. */
export async function PATCH(request: Request, context: TaskRouteContext) {
  try {
    const org = await requireOrgContext();
    const { id } = await context.params;
    const body = await parseJsonObjectBody(request);
    const task = await updateTask(org.organizationId, id, body);

    if (!task) {
      throw taskNotFound();
    }

    return jsonData(task);
  } catch (err) {
    return errorResponse(err);
  }
}

/** DELETE /api/tasks/[id] — delete a task in the caller's organization. */
export async function DELETE(_request: Request, context: TaskRouteContext) {
  try {
    const org = await requireOrgContext();
    const { id } = await context.params;
    const deleted = await deleteTask(org.organizationId, id);

    if (!deleted) {
      throw taskNotFound();
    }

    return jsonData({ id, deleted: true });
  } catch (err) {
    return errorResponse(err);
  }
}
