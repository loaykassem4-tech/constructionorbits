"use client";

import { useMemo, useState, useTransition } from "react";
import {
  AlertTriangle,
  Calendar,
  Check,
  ClipboardList,
  Plus,
  RotateCcw,
  X,
} from "lucide-react";
import {
  createProjectTaskAction,
  transitionOwnTaskStatusAction,
  updateProjectTaskAdminAction,
} from "@/app/(dashboard)/team/actions";
import { EmptyState } from "@/components/EmptyState";
import { tTeam, type Locale } from "@/lib/i18n";
import type { UserRole } from "@/lib/permissions";
import type {
  ProjectTaskViewRow,
  TeamBoqOption,
  TeamProjectOption,
  TeamUserOption,
} from "@/lib/team-data";
import type { TaskPriority, TaskStatus } from "@/lib/team-kpis";

const STATUS_ORDER: readonly TaskStatus[] = [
  "todo",
  "in_progress",
  "blocked",
  "done",
  "cancelled",
];

const PRIORITY_ORDER: readonly TaskPriority[] = [
  "low",
  "medium",
  "high",
  "critical",
];

const STATUS_LABELS: Record<TaskStatus, Record<Locale, string>> = {
  todo: { ar: "قيد الانتظار", en: "To Do" },
  in_progress: { ar: "قيد التنفيذ", en: "In Progress" },
  blocked: { ar: "معلّقة", en: "Blocked" },
  done: { ar: "مكتملة", en: "Done" },
  cancelled: { ar: "ملغاة", en: "Cancelled" },
};

const PRIORITY_LABELS: Record<TaskPriority, Record<Locale, string>> = {
  low: { ar: "منخفضة", en: "Low" },
  medium: { ar: "متوسطة", en: "Medium" },
  high: { ar: "عالية", en: "High" },
  critical: { ar: "حرجة", en: "Critical" },
};

const STATUS_BADGE: Record<TaskStatus, string> = {
  todo: "bg-muted text-foreground ring-border",
  in_progress:
    "bg-sky-100 text-sky-900 ring-sky-300 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30",
  blocked:
    "bg-amber-100 text-amber-950 ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30",
  done: "bg-emerald-100 text-emerald-900 ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30",
  cancelled:
    "bg-slate-200 text-slate-700 ring-slate-300 dark:bg-slate-500/20 dark:text-slate-300 dark:ring-slate-400/30",
};

const PRIORITY_BADGE: Record<TaskPriority, string> = {
  low: "bg-muted text-muted-foreground ring-border",
  medium:
    "bg-sky-50 text-sky-800 ring-sky-200 dark:bg-sky-500/10 dark:text-sky-200 dark:ring-sky-400/30",
  high: "bg-amber-50 text-amber-900 ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30",
  critical:
    "bg-red-50 text-red-900 ring-red-300 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30",
};

export function TaskBoardClient({
  locale,
  callerId,
  callerRole,
  todayIso,
  fixedProjectId,
  tasks,
  users,
  projects,
  boqItems,
}: {
  locale: Locale;
  callerId: string;
  callerRole: UserRole;
  todayIso: string;
  fixedProjectId?: string;
  tasks: ProjectTaskViewRow[];
  users: TeamUserOption[];
  projects: TeamProjectOption[];
  boqItems: TeamBoqOption[];
}) {
  const isManager = callerRole === "admin" || callerRole === "pm";
  const isRtl = locale === "ar";
  const [isPending, startTransition] = useTransition();

  // Filters
  const [assigneeFilter, setAssigneeFilter] = useState("");
  const [projectFilter, setProjectFilter] = useState(fixedProjectId ?? "");
  const [statusFilter, setStatusFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);

  // Feedback
  const [feedback, setFeedback] = useState<{
    kind: "ok" | "warning" | "error";
    text: string;
  } | null>(null);

  // Create form modal state (admin/pm)
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [newProjectId, setNewProjectId] = useState(fixedProjectId ?? "");
  const [newBoqItemId, setNewBoqItemId] = useState("");
  const [newP6Code, setNewP6Code] = useState("");
  const [newAssigneeId, setNewAssigneeId] = useState(
    users.find((u) => u.is_active)?.id ?? ""
  );
  const [newPriority, setNewPriority] = useState<TaskPriority>("medium");
  const [newDueDate, setNewDueDate] = useState("");

  // Blocked reason dialog state
  const [blockingTask, setBlockingTask] = useState<ProjectTaskViewRow | null>(
    null
  );
  const [blockedReasonInput, setBlockedReasonInput] = useState("");

  // Admin edit dialog state
  const [editingTask, setEditingTask] = useState<ProjectTaskViewRow | null>(
    null
  );
  const [editAssignee, setEditAssignee] = useState("");
  const [editPriority, setEditPriority] = useState<TaskPriority>("medium");
  const [editDueDate, setEditDueDate] = useState("");

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (assigneeFilter && t.assignee_id !== assigneeFilter) return false;
      if (projectFilter && t.project_id !== projectFilter) return false;
      if (statusFilter && t.status !== statusFilter) return false;
      if (priorityFilter && t.priority !== priorityFilter) return false;
      if (overdueOnly) {
        const isOverdue =
          t.due_date !== null &&
          t.due_date < todayIso &&
          t.status !== "done" &&
          t.status !== "cancelled";
        if (!isOverdue) return false;
      }
      return true;
    });
  }, [
    tasks,
    assigneeFilter,
    projectFilter,
    statusFilter,
    priorityFilter,
    overdueOnly,
    todayIso,
  ]);

  const filteredBoqItems = useMemo(() => {
    if (!newProjectId) return [];
    return boqItems.filter((b) => b.project_id === newProjectId);
  }, [boqItems, newProjectId]);

  const handleCreateTask = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    startTransition(async () => {
      const res = await createProjectTaskAction({
        title,
        description: description || null,
        projectId: newProjectId || null,
        boqItemId: newBoqItemId || null,
        p6TaskCode: newP6Code || null,
        assigneeId: newAssigneeId,
        priority: newPriority,
        dueDate: newDueDate || null,
      });
      if (!res.ok) {
        setFeedback({ kind: "error", text: res.error });
        return;
      }
      setFeedback({
        kind: res.warning ? "warning" : "ok",
        text:
          res.warning ??
          (isRtl ? "تم إنشاء المهمة بنجاح." : "Task created successfully."),
      });
      setTitle("");
      setDescription("");
      setNewBoqItemId("");
      setNewP6Code("");
      setNewDueDate("");
      setCreateOpen(false);
    });
  };

  const handleOwnTransition = (
    task: ProjectTaskViewRow,
    nextStatus: Exclude<TaskStatus, "cancelled">,
    reason?: string
  ) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await transitionOwnTaskStatusAction({
        taskId: task.id,
        projectId: task.project_id,
        status: nextStatus,
        blockedReason: reason ?? null,
      });
      if (!res.ok) {
        setFeedback({ kind: "error", text: res.error });
        return;
      }
      setFeedback({
        kind: "ok",
        text: isRtl ? "تم تحديث حالة المهمة." : "Task status updated.",
      });
      setBlockingTask(null);
      setBlockedReasonInput("");
    });
  };

  const handleAdminStatusChange = (
    task: ProjectTaskViewRow,
    nextStatus: TaskStatus,
    reason?: string
  ) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await updateProjectTaskAdminAction({
        taskId: task.id,
        projectId: task.project_id,
        status: nextStatus,
        blockedReason: reason ?? null,
      });
      if (!res.ok) {
        setFeedback({ kind: "error", text: res.error });
        return;
      }
      setFeedback({
        kind: "ok",
        text: isRtl ? "تم تحديث المهمة." : "Task updated.",
      });
      setBlockingTask(null);
      setBlockedReasonInput("");
    });
  };

  const openEditModal = (task: ProjectTaskViewRow) => {
    setEditingTask(task);
    setEditAssignee(task.assignee_id);
    setEditPriority(task.priority);
    setEditDueDate(task.due_date ?? "");
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTask) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await updateProjectTaskAdminAction({
        taskId: editingTask.id,
        projectId: editingTask.project_id,
        assigneeId: editAssignee,
        priority: editPriority,
        dueDate: editDueDate || null,
      });
      if (!res.ok) {
        setFeedback({ kind: "error", text: res.error });
        return;
      }
      setFeedback({
        kind: "ok",
        text: isRtl ? "تم حفظ تعديلات المهمة." : "Task changes saved.",
      });
      setEditingTask(null);
    });
  };

  return (
    <div className="space-y-4" dir={isRtl ? "rtl" : "ltr"}>
      {feedback ? (
        <div
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
            feedback.kind === "error"
              ? "border-red-300/60 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
              : feedback.kind === "warning"
                ? "border-amber-300/60 bg-amber-50 text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
                : "border-emerald-300/60 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
          }`}
        >
          {feedback.kind === "ok" ? (
            <Check className="h-4 w-4 shrink-0 text-success" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      {/* Filter Bar + Create Button */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          {isManager ? (
            <select
              value={assigneeFilter}
              onChange={(e) => setAssigneeFilter(e.target.value)}
              aria-label={tTeam("filter_assignee", locale)}
              className="rounded-xl border border-border bg-background px-3 py-1.5 text-xs text-foreground"
            >
              <option value="">
                {tTeam("filter_assignee", locale)}: {tTeam("filter_all", locale)}
              </option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name}
                </option>
              ))}
            </select>
          ) : null}

          {!fixedProjectId ? (
            <select
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              aria-label={tTeam("filter_project", locale)}
              className="rounded-xl border border-border bg-background px-3 py-1.5 text-xs text-foreground"
            >
              <option value="">
                {tTeam("filter_project", locale)}: {tTeam("filter_all", locale)}
              </option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.project_code} — {p.name}
                </option>
              ))}
            </select>
          ) : null}

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label={tTeam("filter_status", locale)}
            className="rounded-xl border border-border bg-background px-3 py-1.5 text-xs text-foreground"
          >
            <option value="">
              {tTeam("filter_status", locale)}: {tTeam("filter_all", locale)}
            </option>
            {STATUS_ORDER.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s][locale]}
              </option>
            ))}
          </select>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            aria-label={tTeam("filter_priority", locale)}
            className="rounded-xl border border-border bg-background px-3 py-1.5 text-xs text-foreground"
          >
            <option value="">
              {tTeam("filter_priority", locale)}: {tTeam("filter_all", locale)}
            </option>
            {PRIORITY_ORDER.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABELS[p][locale]}
              </option>
            ))}
          </select>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground">
            <input
              type="checkbox"
              checked={overdueOnly}
              onChange={(e) => setOverdueOnly(e.target.checked)}
              className="rounded border-border accent-primary"
            />
            <span>{tTeam("filter_overdue_only", locale)}</span>
          </label>
        </div>

        {isManager ? (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary-hover"
          >
            <Plus className="h-4 w-4" />
            <span>{tTeam("new_task", locale)}</span>
          </button>
        ) : null}
      </div>

      {/* Task List */}
      {filteredTasks.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title={tTeam("no_tasks_title", locale)}
          description={tTeam("no_tasks_desc", locale)}
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filteredTasks.map((task) => {
            const isAssignee = task.assignee_id === callerId;
            const isOverdue =
              task.due_date !== null &&
              task.due_date < todayIso &&
              task.status !== "done" &&
              task.status !== "cancelled";
            const canOwnTransition =
              isAssignee && task.status !== "done" && task.status !== "cancelled";

            return (
              <article
                key={task.id}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="text-sm font-bold text-foreground">
                      {task.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${PRIORITY_BADGE[task.priority]}`}
                      >
                        {PRIORITY_LABELS[task.priority][locale]}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${STATUS_BADGE[task.status]}`}
                      >
                        {STATUS_LABELS[task.status][locale]}
                      </span>
                      {isOverdue ? (
                        <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-900 ring-1 ring-red-300 dark:bg-red-500/20 dark:text-red-200 dark:ring-red-400/30">
                          {tTeam("overdue_badge", locale)}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {task.description ? (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {task.description}
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                    <span>
                      {isRtl ? "المسؤول:" : "Assignee:"}{" "}
                      <strong className="text-foreground">
                        {task.assignee_name}
                      </strong>
                    </span>
                    <span>
                      {task.project_name
                        ? `${task.project_code ?? ""} ${task.project_name}`
                        : tTeam("no_project", locale)}
                    </span>
                    {task.due_date ? (
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Calendar className="h-3 w-3" />
                        {task.due_date}
                      </span>
                    ) : null}
                    {task.p6_task_code ? (
                      <span className="font-mono text-foreground" dir="ltr">
                        P6: {task.p6_task_code}
                      </span>
                    ) : null}
                  </div>

                  {task.p6_missing_warning ? (
                    <div className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300/70 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" />
                      <span>{tTeam("p6_missing_warning", locale)}</span>
                    </div>
                  ) : null}

                  {task.status === "blocked" && task.blocked_reason ? (
                    <p className="rounded-lg border border-amber-300/60 bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                      <strong>{tTeam("blocked_reason_label", locale)}:</strong>{" "}
                      {task.blocked_reason}
                    </p>
                  ) : null}
                </div>

                {/* Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canOwnTransition
                      ? (["todo", "in_progress", "blocked", "done"] as const)
                          .filter((s) => s !== task.status)
                          .map((next) => (
                            <button
                              key={next}
                              type="button"
                              disabled={isPending}
                              onClick={() => {
                                if (next === "blocked") {
                                  setBlockingTask(task);
                                  setBlockedReasonInput(
                                    task.blocked_reason ?? ""
                                  );
                                } else {
                                  handleOwnTransition(task, next);
                                }
                              }}
                              className="rounded-lg border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                            >
                              {STATUS_LABELS[next][locale]}
                            </button>
                          ))
                      : null}
                  </div>

                  {isManager ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => openEditModal(task)}
                        className="rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-semibold text-foreground hover:bg-muted disabled:opacity-50"
                      >
                        {tTeam("edit", locale)}
                      </button>
                      {task.status === "done" || task.status === "cancelled" ? (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleAdminStatusChange(task, "todo")}
                          className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-muted disabled:opacity-50 dark:text-accent"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>{tTeam("reopen", locale)}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() =>
                            handleAdminStatusChange(task, "cancelled")
                          }
                          className="rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-semibold text-danger hover:bg-danger/10 disabled:opacity-50"
                        >
                          {tTeam("cancel", locale)}
                        </button>
                      )}
                    </div>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Blocked Reason Modal */}
      {blockingTask ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 text-foreground shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold">
                {tTeam("blocked_reason_label", locale)}
              </h3>
              <button
                type="button"
                onClick={() => setBlockingTask(null)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              rows={3}
              required
              value={blockedReasonInput}
              onChange={(e) => setBlockedReasonInput(e.target.value)}
              placeholder={
                isRtl
                  ? "اشرح سبب تعليق المهمة..."
                  : "Explain why this task is blocked..."
              }
              className="mt-3 w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBlockingTask(null)}
                className="rounded-xl border border-border px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted"
              >
                {tTeam("cancel", locale)}
              </button>
              <button
                type="button"
                disabled={isPending || !blockedReasonInput.trim()}
                onClick={() => {
                  if (blockingTask.assignee_id === callerId) {
                    handleOwnTransition(
                      blockingTask,
                      "blocked",
                      blockedReasonInput
                    );
                  } else {
                    handleAdminStatusChange(
                      blockingTask,
                      "blocked",
                      blockedReasonInput
                    );
                  }
                }}
                className="rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
              >
                {tTeam("save", locale)}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Create Task Modal (admin/pm) */}
      {createOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleCreateTask}
            className="w-full max-w-lg space-y-3 rounded-2xl border border-border bg-card p-5 text-foreground shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold">
                {tTeam("new_task", locale)}
              </h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={isRtl ? "عنوان المهمة" : "Task title"}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            />
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={isRtl ? "وصف مختصر (اختياري)" : "Description (optional)"}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <select
                required
                value={newAssigneeId}
                onChange={(e) => setNewAssigneeId(e.target.value)}
                className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
              >
                <option value="">
                  {isRtl ? "اختر المسؤول" : "Select assignee"}
                </option>
                {users
                  .filter((u) => u.is_active)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.full_name}
                    </option>
                  ))}
              </select>

              <select
                value={newPriority}
                onChange={(e) =>
                  setNewPriority(e.target.value as TaskPriority)
                }
                className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
              >
                {PRIORITY_ORDER.map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABELS[p][locale]}
                  </option>
                ))}
              </select>

              {!fixedProjectId ? (
                <select
                  value={newProjectId}
                  onChange={(e) => {
                    setNewProjectId(e.target.value);
                    setNewBoqItemId("");
                  }}
                  className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
                >
                  <option value="">{tTeam("no_project", locale)}</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.project_code} — {p.name}
                    </option>
                  ))}
                </select>
              ) : null}

              <input
                type="date"
                value={newDueDate}
                onChange={(e) => setNewDueDate(e.target.value)}
                className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
                aria-label={isRtl ? "تاريخ الاستحقاق" : "Due date"}
              />

              {newProjectId && filteredBoqItems.length > 0 ? (
                <select
                  value={newBoqItemId}
                  onChange={(e) => setNewBoqItemId(e.target.value)}
                  className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
                >
                  <option value="">
                    {isRtl ? "بند BOQ (اختياري)" : "BOQ Item (optional)"}
                  </option>
                  {filteredBoqItems.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.item_code} — {b.title}
                    </option>
                  ))}
                </select>
              ) : null}

              {newProjectId ? (
                <input
                  type="text"
                  value={newP6Code}
                  onChange={(e) => setNewP6Code(e.target.value)}
                  dir="ltr"
                  placeholder={
                    isRtl ? "رمز نشاط P6 (اختياري)" : "P6 Task Code (optional)"
                  }
                  className="rounded-xl border border-border bg-background px-3 py-2 font-mono text-xs text-foreground"
                />
              ) : null}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted"
              >
                {tTeam("cancel", locale)}
              </button>
              <button
                type="submit"
                disabled={isPending || !title.trim() || !newAssigneeId}
                className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
              >
                {tTeam("create", locale)}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Admin Edit Task Modal */}
      {editingTask ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-card p-5 text-foreground shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold">{editingTask.title}</h3>
              <button
                type="button"
                onClick={() => setEditingTask(null)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <select
              value={editAssignee}
              onChange={(e) => setEditAssignee(e.target.value)}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name}
                </option>
              ))}
            </select>
            <select
              value={editPriority}
              onChange={(e) => setEditPriority(e.target.value as TaskPriority)}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            >
              {PRIORITY_ORDER.map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABELS[p][locale]}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={editDueDate}
              onChange={(e) => setEditDueDate(e.target.value)}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingTask(null)}
                className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted"
              >
                {tTeam("cancel", locale)}
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
              >
                {tTeam("save", locale)}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
