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

// ============================================================================
// Primavera P6 (.xer) Chunked Atomic Import Actions (Migration 000010)
// ============================================================================

export interface BeginP6ImportInput {
  projectId: string;
  p6ProjId: string;
  projShortName: string;
  fileName: string;
  fileSha256: string;
  encodingUsed: "utf-8" | "windows-1256" | "windows-1252";
  headerVersion?: string | null;
  planStartDate?: string | null;
  planEndDate?: string | null;
  scdEndDate?: string | null;
  dataDate?: string | null;
  calendarDaysDuration?: number | null;
  warnings: Array<{
    code: string;
    count: number;
    messageAr: string;
    messageEn: string;
    samples?: string[];
  }>;
}

export interface BeginP6ImportResult {
  ok: boolean;
  message: string;
  batchId?: string;
  idempotentReplay?: boolean;
  isActive?: boolean;
}

export async function beginP6ImportBatchAction(
  input: BeginP6ImportInput
): Promise<BeginP6ImportResult> {
  const auth = await requireActionPermission("projects:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.projectId)) {
    return { ok: false, message: "معرف المشروع غير صالح." };
  }
  if (!/^[0-9a-f]{64}$/i.test(input.fileSha256.trim())) {
    return { ok: false, message: "بصمة الملف (SHA-256) غير صالحة." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("begin_p6_import_batch", {
      p_project_id: input.projectId,
      p_p6_proj_id: input.p6ProjId,
      p_proj_short_name: input.projShortName,
      p_file_name: input.fileName,
      p_file_sha256: input.fileSha256.toLowerCase(),
      p_encoding_used: input.encodingUsed,
      p_header_version: input.headerVersion || null,
      p_plan_start_date: input.planStartDate || null,
      p_plan_end_date: input.planEndDate || null,
      p_scd_end_date: input.scdEndDate || null,
      p_data_date: input.dataDate || null,
      p_calendar_days_duration: input.calendarDaysDuration ?? null,
      p_warnings: input.warnings ?? [],
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر بدء استيراد جدول P6."),
      };
    }

    const row = data as {
      batch_id?: string;
      idempotent_replay?: boolean;
      is_active?: boolean;
    } | null;

    return {
      ok: true,
      message: row?.idempotent_replay
        ? "هذا الملف مستورد مسبقاً بنفس البصمة (SHA-256)."
        : "تم إنشاء دفعة الاستيراد بنجاح.",
      batchId: row?.batch_id,
      idempotentReplay: Boolean(row?.idempotent_replay),
      isActive: Boolean(row?.is_active),
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم لبدء الاستيراد." };
  }
}

export async function appendP6ImportChunkAction(input: {
  batchId: string;
  calendars?: unknown[];
  wbsNodes?: unknown[];
  activities?: unknown[];
  predecessors?: unknown[];
}): Promise<{ ok: boolean; message: string }> {
  const auth = await requireActionPermission("projects:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.batchId)) {
    return { ok: false, message: "معرف دفعة الاستيراد غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("append_p6_import_chunk", {
      p_batch_id: input.batchId,
      p_calendars: input.calendars ?? [],
      p_wbs_nodes: input.wbsNodes ?? [],
      p_activities: input.activities ?? [],
      p_predecessors: input.predecessors ?? [],
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر رفع جزء من بيانات جدول P6."),
      };
    }

    return { ok: true, message: "OK" };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم أثناء رفع البيانات." };
  }
}

export async function finalizeP6ImportBatchAction(input: {
  projectId: string;
  batchId: string;
}): Promise<{ ok: boolean; message: string }> {
  const auth = await requireActionPermission("projects:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.projectId) || !isValidUuid(input.batchId)) {
    return { ok: false, message: "معرف المشروع أو الدفعة غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("finalize_p6_import_batch", {
      p_batch_id: input.batchId,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر تفعيل جدول P6 المستورد."),
      };
    }

    revalidatePath(`/projects/${input.projectId}`);
    revalidatePath(`/projects/${input.projectId}/activities`);

    return {
      ok: true,
      message: "تم استيراد جدول Primavera P6 وتفعيله بنجاح.",
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم لتفعيل الجدول." };
  }
}

export async function activateP6BatchAction(input: {
  projectId: string;
  batchId: string;
}): Promise<{ ok: boolean; message: string }> {
  const auth = await requireActionPermission("projects:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.projectId) || !isValidUuid(input.batchId)) {
    return { ok: false, message: "معرف المشروع أو الدفعة غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("activate_p6_batch", {
      p_batch_id: input.batchId,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر تفعيل هذا الإصدار."),
      };
    }

    revalidatePath(`/projects/${input.projectId}`);
    revalidatePath(`/projects/${input.projectId}/activities`);

    return {
      ok: true,
      message: "تم تفعيل الإصدار المحدد بنجاح.",
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم لتفعيل الإصدار." };
  }
}
