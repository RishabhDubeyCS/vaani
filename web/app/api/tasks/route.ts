import { requireOrgContext } from "@/lib/auth/org-context";
import { errorResponse, jsonData, parseJsonObjectBody } from "@/lib/utils/api-error";
import {
  createTask,
  listTasks,
  parsePaginationParams,
  parseStatusFilter,
} from "@/services/task-service";

/**
 * GET /api/tasks — list tasks in the caller's active organization.
 * Optional `?status=pending|in_progress|completed` filter and bounded
 * `?limit=&offset=` pagination (defaults/caps in task-service).
 * Organization is taken from the verified Clerk session only.
 */
export async function GET(request: Request) {
  try {
    const org = await requireOrgContext();
    const params = new URL(request.url).searchParams;
    const status = parseStatusFilter(params.get("status"));
    const { limit, offset } = parsePaginationParams(
      params.get("limit"),
      params.get("offset"),
    );
    const tasks = await listTasks(org.organizationId, { status, limit, offset });
    return jsonData(tasks);
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * POST /api/tasks — create a task in the caller's active organization.
 * `organizationId`/`createdBy` always come from the session; any values
 * sent by the client are ignored.
 */
export async function POST(request: Request) {
  try {
    const org = await requireOrgContext();
    const body = await parseJsonObjectBody(request);
    const task = await createTask(org.organizationId, org.userId, body);
    return jsonData(task, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
