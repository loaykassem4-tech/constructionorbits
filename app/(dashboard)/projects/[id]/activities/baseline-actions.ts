"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface BaselineActionResult {
  ok: boolean;
  message: string;
}

export async function saveScheduleBaselineAction(input: {
  projectId: string;
  baselineName: string;
  sourceType: "p6" | "generated";
  sourceId: string;
  dataDate: string | null;
  setAsComparison: boolean;
  notes?: string | null;
  activities: Array<{
    activityCode: string;
    taskName: string;
    wbsLabel: string | null;
    startDate: string | null;
    finishDate: string | null;
    durationDays: number | null;
    isMilestone: boolean;
    isCritical: boolean;
    sortOrder: number;
  }>;
}): Promise<BaselineActionResult> {
  const auth = await requireActionPermission("projects:write");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(input.projectId) || !isValidUuid(input.sourceId)) {
    return { ok: false, message: "معرف المشروع أو مصدر الجدول غير صالح." };
  }

  const name = (input.baselineName ?? "").trim();
  if (!name) {
    return { ok: false, message: "اسم خط الأساس مطلوب." };
  }

  if (!Array.isArray(input.activities) || input.activities.length === 0) {
    return { ok: false, message: "لا توجد أنشطة لحفظها في خط الأساس." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("save_schedule_baseline", {
    p_project_id: input.projectId,
    p_baseline_name: name,
    p_source_type: input.sourceType,
    p_source_id: input.sourceId,
    p_data_date: input.dataDate,
    p_activities: input.activities,
    p_set_as_comparison: input.setAsComparison,
    p_notes: input.notes?.trim() || null,
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath(`/projects/${input.projectId}/activities`);
  return { ok: true, message: "تم حفظ خط الأساس غير القابل للتعديل بنجاح." };
}

export async function selectComparisonBaselineAction(input: {
  projectId: string;
  baselineId: string;
}): Promise<BaselineActionResult> {
  const auth = await requireActionPermission("projects:write");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(input.projectId) || !isValidUuid(input.baselineId)) {
    return { ok: false, message: "معرف خط الأساس غير صالح." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("select_comparison_baseline", {
    p_baseline_id: input.baselineId,
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath(`/projects/${input.projectId}/activities`);
  return { ok: true, message: "تم اعتماد خط الأساس المحدد للمقارنة بنجاح." };
}
