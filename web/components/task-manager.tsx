"use client";

import { useEffect, useState, type FormEvent } from "react";

import type { TaskDTO, TaskStatus } from "@/types/task";

type ApiErrorBody = { error: { code: string; message: string } };
type ApiDataBody<T> = { data: T };

async function readError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as ApiErrorBody;
    return body.error?.message ?? "Something went wrong. Please try again.";
  } catch {
    return "Something went wrong. Please try again.";
  }
}

/**
 * Minimal task UI backed by the organization-scoped `/api/tasks` endpoints.
 * The browser never sends an organization ID — the server derives it from
 * the Clerk session on every request.
 */
export function TaskManager({
  organizationId,
}: {
  organizationId: string;
}) {
  const [tasks, setTasks] = useState<TaskDTO[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Refetch whenever the active organization changes (the dashboard also
  // keys this component by organizationId, remounting it on switch) so a
  // previous organization's tasks are never shown under the new one.
  // Reads are bounded server-side; page through until a short page arrives.
  useEffect(() => {
    let cancelled = false;
    const PAGE_SIZE = 100;

    // No synchronous state reset here: the dashboard keys this component by
    // organizationId, so an org switch remounts it with fresh state.
    void (async () => {
      const collected: TaskDTO[] = [];

      try {
        for (let offset = 0; ; offset += PAGE_SIZE) {
          const res = await fetch(
            `/api/tasks?limit=${PAGE_SIZE}&offset=${offset}`,
            { cache: "no-store" },
          );

          if (cancelled) {
            return;
          }

          if (!res.ok) {
            setLoadError(await readError(res));
            setTasks([]);
            return;
          }

          const body = (await res.json()) as ApiDataBody<TaskDTO[]>;
          collected.push(...body.data);

          if (body.data.length < PAGE_SIZE) {
            break;
          }
        }

        if (!cancelled) {
          setLoadError(null);
          setTasks(collected);
        }
      } catch {
        if (!cancelled) {
          setLoadError("Could not reach the server. Please try again.");
          setTasks([]);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [organizationId]);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setCreating(true);

    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          ...(dueDate ? { dueDate: new Date(dueDate).toISOString() } : {}),
        }),
      });

      if (!res.ok) {
        setFormError(await readError(res));
        return;
      }

      const body = (await res.json()) as ApiDataBody<TaskDTO>;
      setTasks((prev) => [body.data, ...(prev ?? [])]);
      setTitle("");
      setDueDate("");
    } catch {
      setFormError("Could not reach the server. Please try again.");
    } finally {
      setCreating(false);
    }
  }

  async function handleStatusChange(task: TaskDTO, status: TaskStatus) {
    setBusyId(task.id);
    setLoadError(null);

    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });

      if (!res.ok) {
        setLoadError(await readError(res));
        return;
      }

      const body = (await res.json()) as ApiDataBody<TaskDTO>;
      setTasks((prev) =>
        (prev ?? []).map((t) => (t.id === task.id ? body.data : t)),
      );
    } catch {
      setLoadError("Could not reach the server. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(task: TaskDTO) {
    setBusyId(task.id);
    setLoadError(null);

    try {
      const res = await fetch(`/api/tasks/${task.id}`, { method: "DELETE" });

      if (!res.ok) {
        setLoadError(await readError(res));
        return;
      }

      setTasks((prev) => (prev ?? []).filter((t) => t.id !== task.id));
    } catch {
      setLoadError("Could not reach the server. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="mt-10">
      <form
        onSubmit={handleCreate}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="flex min-w-64 flex-1 flex-col gap-1 text-sm text-black/70">
          New task
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Kal report bhej dena hai"
            required
            maxLength={200}
            className="rounded-lg border border-black/15 bg-white px-3 py-2 text-[#191919] outline-none focus:border-black/40"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm text-black/70">
          Due date (optional)
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className="rounded-lg border border-black/15 bg-white px-3 py-2 text-[#191919] outline-none focus:border-black/40"
          />
        </label>
        <button
          type="submit"
          disabled={creating || title.trim().length === 0}
          className="rounded-full bg-[#191919] px-5 py-2 text-white disabled:opacity-40"
        >
          {creating ? "Adding…" : "Add task"}
        </button>
      </form>

      {formError ? (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {formError}
        </p>
      ) : null}

      {loadError ? (
        <p role="alert" className="mt-8 text-sm text-red-700">
          {loadError}
        </p>
      ) : null}

      {tasks === null ? (
        <p className="mt-10 text-black/50">Loading tasks…</p>
      ) : tasks.length === 0 ? (
        <p className="mt-10 text-black/50">No tasks yet. Add your first one above.</p>
      ) : (
        <ul className="mt-8 flex flex-col gap-3">
          {tasks.map((task) => (
            <li
              key={task.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/10 bg-white px-4 py-3"
            >
              <div>
                <p className="font-medium text-[#191919]">{task.title}</p>
                <p className="text-sm text-black/50">
                  {task.status.replace("_", " ")} · {task.priority}
                  {task.dueDate
                    ? ` · due ${new Date(task.dueDate).toLocaleDateString()}`
                    : ""}
                  {task.source === "voice" ? " · voice" : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {task.status !== "completed" ? (
                  <button
                    type="button"
                    disabled={busyId === task.id}
                    onClick={() => void handleStatusChange(task, "completed")}
                    className="rounded-full border border-black/15 px-4 py-1 text-sm disabled:opacity-40"
                  >
                    Mark done
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busyId === task.id}
                    onClick={() => void handleStatusChange(task, "pending")}
                    className="rounded-full border border-black/15 px-4 py-1 text-sm disabled:opacity-40"
                  >
                    Reopen
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyId === task.id}
                  onClick={() => void handleDelete(task)}
                  className="rounded-full border border-red-200 px-4 py-1 text-sm text-red-700 disabled:opacity-40"
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
