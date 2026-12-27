"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { parseNonNegativeNumber } from "@/lib/number-input";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface UpsertActivityActionInput {
  projectId: string;
  id?: string | null;
  activityCode: string;
  activityName: string;
  boqItemId?: string | null;
  wbsCode?: string | null;
  floorZone?: string | null;
  discipline?: string;
  boqWeightPct?: string | number | null;
  unit?: string | null;
  plannedQty?: string | number | null;
  plannedCost?: string | number | null;
  durationDays?: string | number | null;
  plannedStart?: string | null;
  plannedFinish?: string | null;
  actualProgressPct?: string | number | null;
  status?: string;
  productivityRateId?: string | null;
}

export interface ActivityActionResult {
  ok: boolean;
  message: string;
  id?: string;
  plannedManHours?: number | null;
}

function parseOptionalNonNegative(
  raw: string | number | null | undefined,
  fieldLabel: string,
  options?: { max?: number; integer?: boolean }
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined) {
    return { ok: true, value: null };
  }
  if (typeof raw === "string" && raw.trim() === "") {
    return { ok: true, value: null };
  }
  const res = parseNonNegativeNumber(raw, {
    fieldLabel,
    max: options?.max,
    integer: options?.integer,
  });
  if (!res.ok) return res;
  return { ok: true, value: res.value };
}

export async function upsertProjectActivityAction(
  input: UpsertActivityActionInput
): Promise<ActivityActionResult> {
  const auth = await requireActionPermission("projects:write");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(input.projectId)) {
    return { ok: false, message: "معرف المشروع غير صالح." };
  }
  if (input.id && !isValidUuid(input.id)) {
    return { ok: false, message: "معرف النشاط غير صالح." };
  }
  if (input.boqItemId && !isValidUuid(input.boqItemId)) {
    return { ok: false, message: "معرف بند جدول الكميات غير صالح." };
  }
  if (input.productivityRateId && !isValidUuid(input.productivityRateId)) {
    return { ok: false, message: "معرف معدل الإنتاجية غير صالح." };
  }

  const activityCode = input.activityCode.trim();
  const activityName = input.activityName.trim();
  if (!activityCode || !activityName) {
    return { ok: false, message: "كود النشاط واسم النشاط مطلوبان." };
  }

  const plannedQty = parseOptionalNonNegative(input.plannedQty, "الكمية المخططة");
  if (!plannedQty.ok) return { ok: false, message: plannedQty.error };

  const plannedCost = parseOptionalNonNegative(input.plannedCost, "التكلفة المخططة");
  if (!plannedCost.ok) return { ok: false, message: plannedCost.error };

  const boqWeightPct = parseOptionalNonNegative(input.boqWeightPct, "الوزن النسبي", {
    max: 100,
  });
  if (!boqWeightPct.ok) return { ok: false, message: boqWeightPct.error };

  const actualProgressPct = parseOptionalNonNegative(
    input.actualProgressPct,
    "نسبة الإنجاز الفعلي",
    { max: 100 }
  );
  if (!actualProgressPct.ok) {
    return { ok: false, message: actualProgressPct.error };
  }

  const durationDays = parseOptionalNonNegative(input.durationDays, "المدة (يوم)", {
    integer: true,
  });
  if (!durationDays.ok) return { ok: false, message: durationDays.error };

  const plannedStart = input.plannedStart?.trim() || null;
  const plannedFinish = input.plannedFinish?.trim() || null;
  if (plannedStart && plannedFinish && plannedFinish < plannedStart) {
    return {
      ok: false,
      message: "تاريخ الانتهاء يجب أن يكون بعد تاريخ البداية أو مساوياً له.",
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("upsert_project_activity", {
      p_project_id: input.projectId,
      p_activity_code: activityCode,
      p_activity_name: activityName,
      p_id: input.id || null,
      p_boq_item_id: input.boqItemId || null,
      p_wbs_code: input.wbsCode?.trim() || null,
      p_floor_zone: input.floorZone?.trim() || null,
      p_discipline: input.discipline?.trim() || "general",
      p_boq_weight_pct: boqWeightPct.value,
      p_unit: input.unit?.trim() || null,
      p_planned_qty: plannedQty.value,
      p_planned_cost: plannedCost.value,
      p_duration_days: durationDays.value,
      p_planned_start: plannedStart,
      p_planned_finish: plannedFinish,
      p_actual_progress_pct: actualProgressPct.value,
      p_status: input.status?.trim() || "not_started",
      p_productivity_rate_id: input.productivityRateId || null,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(
          error,
          "تعذر حفظ النشاط حالياً. يرجى مراجعة البيانات والمحاولة مرة أخرى."
        ),
      };
    }

    const row = data as { id?: string; planned_man_hours?: number | null } | null;

    revalidatePath(`/projects/${input.projectId}`);
    revalidatePath(`/projects/${input.projectId}/activities`);
    revalidatePath(`/projects/${input.projectId}/procurement`);

    return {
      ok: true,
      message: input.id
        ? "تم تحديث النشاط بنجاح."
        : "تم إضافة النشاط بنجاح.",
      id: typeof row?.id === "string" ? row.id : undefined,
      plannedManHours:
        typeof row?.planned_man_hours === "number"
          ? row.planned_man_hours
          : null,
    };
  } catch {
    return {
      ok: false,
      message: "تعذر الاتصال بالخادم لحفظ النشاط.",
    };
  }
}
