"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { isUserRole, type UserRole } from "@/lib/permissions";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { TaskPriority, TaskStatus } from "@/lib/team-kpis";

export type TeamActionResult<T = void> =
  | { ok: true; data?: T; warning?: string }
  | { ok: false; error: string };

function cleanError(err: { message?: string } | null | undefined, fallback: string): string {
  const msg = err?.message?.trim();
  return msg && msg.length > 0 ? msg : fallback;
}

export async function adminSetUserRoleAction(input: {
  targetUserId: string;
  role: UserRole;
  isActive: boolean;
  reason?: string;
}): Promise<TeamActionResult> {
  const auth = await requireActionPermission("users:manage");
  if (!auth.ok) return { ok: false, error: auth.error };

  if (!isValidUuid(input.targetUserId) || !isUserRole(input.role)) {
    return { ok: false, error: "بيانات المستخدم أو الدور غير صالحة." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_set_user_role", {
    p_target_user_id: input.targetUserId,
    p_role: input.role,
    p_is_active: input.isActive,
    p_reason: input.reason?.trim() || null,
  });

  if (error) {
    return { ok: false, error: cleanError(error, "تعذر تحديث دور المستخدم.") };
  }

  revalidatePath("/team");
  revalidatePath("/users");
  return { ok: true };
}

export async function setUserReportingLineAction(input: {
  userId: string;
  managerId: string;
}): Promise<TeamActionResult> {
  const auth = await requireActionPermission("users:manage");
  if (!auth.ok) return { ok: false, error: auth.error };

  if (!isValidUuid(input.userId) || !isValidUuid(input.managerId)) {
    return { ok: false, error: "معرفات المستخدم أو المدير غير صالحة." };
  }

  if (input.userId === input.managerId) {
    return { ok: false, error: "لا يمكن للمستخدم أن يكون مديراً لنفسه." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("set_user_reporting_line", {
    p_user_id: input.userId,
    p_manager_id: input.managerId,
  });

  if (error) {
    return {
      ok: false,
      error: cleanError(error, "تعذر تحديث الخط الإداري (تحقق من عدم وجود حلقة)."),
    };
  }

  revalidatePath("/team");
  return { ok: true };
}

export async function upsertProjectAssignmentAction(input: {
  userId: string;
  projectId: string;
  assignedFrom: string;
  assignedTo?: string | null;
}): Promise<TeamActionResult> {
  const auth = await requireActionPermission("users:manage");
  if (!auth.ok) return { ok: false, error: auth.error };

  if (!isValidUuid(input.userId) || !isValidUuid(input.projectId)) {
    return { ok: false, error: "معرف المستخدم أو المشروع غير صالح." };
  }
  if (!input.assignedFrom) {
    return { ok: false, error: "تاريخ بداية التعيين مطلوب." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("upsert_user_project_assignment", {
    p_user_id: input.userId,
    p_project_id: input.projectId,
    p_assigned_from: input.assignedFrom,
    p_assigned_to: input.assignedTo || null,
  });

  if (error) {
    return { ok: false, error: cleanError(error, "تعذر حفظ تعيين المشروع.") };
  }

  revalidatePath("/team");
  revalidatePath(`/projects/${input.projectId}`);
  return { ok: true };
}

export async function removeProjectAssignmentAction(input: {
  assignmentId: string;
  reason?: string;
}): Promise<TeamActionResult> {
  const auth = await requireActionPermission("users:manage");
  if (!auth.ok) return { ok: false, error: auth.error };

  if (!isValidUuid(input.assignmentId)) {
    return { ok: false, error: "معرف التعيين غير صالح." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("remove_user_project_assignment", {
    p_assignment_id: input.assignmentId,
    p_reason: input.reason?.trim() || null,
  });

  if (error) {
    return { ok: false, error: cleanError(error, "تعذر إزالة التعيين.") };
  }

  revalidatePath("/team");
  return { ok: true };
}

export async function createProjectTaskAction(input: {
  title: string;
  description?: string | null;
  projectId?: string | null;
  boqItemId?: string | null;
  p6TaskCode?: string | null;
  assigneeId: string;
  priority: TaskPriority;
  dueDate?: string | null;
}): Promise<TeamActionResult> {
  const auth = await requireActionPermission("overview:view");
  if (!auth.ok) return { ok: false, error: auth.error };

  if (auth.profile.role !== "admin" && auth.profile.role !== "pm") {
    return { ok: false, error: "إنشاء المهام مقتصر على الإدارة ومدير المشروع." };
  }

  if (!input.title.trim()) {
    return { ok: false, error: "عنوان المهمة مطلوب." };
  }
  if (!isValidUuid(input.assigneeId)) {
    return { ok: false, error: "يرجى اختيار مسؤول صالح عن المهمة." };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("create_project_task", {
    p_title: input.title.trim(),
    p_description: input.description?.trim() || null,
    p_project_id: input.projectId || null,
    p_boq_item_id: input.boqItemId || null,
    p_p6_task_code: input.p6TaskCode?.trim() || null,
    p_assignee_id: input.assigneeId,
    p_priority: input.priority,
    p_due_date: input.dueDate || null,
  });

  if (error) {
    return { ok: false, error: cleanError(error, "تعذر إنشاء المهمة.") };
  }

  const p6Warning = Boolean(
    data &&
      typeof data === "object" &&
      (data as Record<string, unknown>).p6_activity_missing_warning
  );

  revalidatePath("/team");
  if (input.projectId && isValidUuid(input.projectId)) {
    revalidatePath(`/projects/${input.projectId}/tasks`);
  }

  return {
    ok: true,
    warning: p6Warning
      ? "تم حفظ المهمة مع تحذير: رمز نشاط P6 غير موجود في الإصدار النشط."
      : undefined,
  };
}

export async function updateProjectTaskAdminAction(input: {
  taskId: string;
  projectId?: string | null;
  title?: string | null;
  description?: string | null;
  assigneeId?: string | null;
  priority?: TaskPriority | null;
  dueDate?: string | null;
  status?: TaskStatus | null;
  blockedReason?: string | null;
  reason?: string | null;
}): Promise<TeamActionResult> {
  const auth = await requireActionPermission("overview:view");
  if (!auth.ok) return { ok: false, error: auth.error };

  if (auth.profile.role !== "admin" && auth.profile.role !== "pm") {
    return { ok: false, error: "تعديل أو إلغاء أو إعادة فتح المهام مقتصر على الإدارة ومدير المشروع." };
  }

  if (!isValidUuid(input.taskId)) {
    return { ok: false, error: "معرف المهمة غير صالح." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("update_project_task_admin", {
    p_task_id: input.taskId,
    p_title: input.title?.trim() || null,
    p_description: input.description ?? null,
    p_assignee_id: input.assigneeId || null,
    p_priority: input.priority || null,
    p_due_date: input.dueDate || null,
    p_status: input.status || null,
    p_blocked_reason: input.blockedReason?.trim() || null,
    p_reason: input.reason?.trim() || null,
  });

  if (error) {
    return { ok: false, error: cleanError(error, "تعذر تحديث المهمة.") };
  }

  revalidatePath("/team");
  if (input.projectId && isValidUuid(input.projectId)) {
    revalidatePath(`/projects/${input.projectId}/tasks`);
  }
  return { ok: true };
}

export async function transitionOwnTaskStatusAction(input: {
  taskId: string;
  projectId?: string | null;
  status: Exclude<TaskStatus, "cancelled">;
  blockedReason?: string | null;
}): Promise<TeamActionResult> {
  const auth = await requireActionPermission("overview:view");
  if (!auth.ok) return { ok: false, error: auth.error };

  if (!isValidUuid(input.taskId)) {
    return { ok: false, error: "معرف المهمة غير صالح." };
  }

  if (input.status === "blocked" && !input.blockedReason?.trim()) {
    return { ok: false, error: "يجب إدخال سبب التعليق عند اختيار حالة معلّقة." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("transition_own_task_status", {
    p_task_id: input.taskId,
    p_status: input.status,
    p_blocked_reason: input.blockedReason?.trim() || null,
  });

  if (error) {
    return { ok: false, error: cleanError(error, "تعذر تغيير حالة المهمة.") };
  }

  revalidatePath("/team");
  if (input.projectId && isValidUuid(input.projectId)) {
    revalidatePath(`/projects/${input.projectId}/tasks`);
  }
  return { ok: true };
}
