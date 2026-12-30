"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import type {
  InspectionDiscipline,
  InspectionStatus,
  InspectionType,
} from "@/lib/field-qa-types";
import { isValidUuid } from "@/lib/format";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface InspectionActionResult {
  ok: boolean;
  message: string;
  id?: string;
}

function revalidateInspections(id?: string) {
  revalidatePath("/inspections");
  if (id) revalidatePath(`/inspections/${id}`);
}

export async function createInspectionRequestAction(input: {
  projectId: string;
  requestType: InspectionType;
  title: string;
  locationArea: string;
  discipline: InspectionDiscipline;
  requiredInspectionDate: string;
  boqItemId?: string | null;
  requestedDate?: string | null;
}): Promise<InspectionActionResult> {
  const auth = await requireActionPermission("inspections:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.projectId)) {
    return { ok: false, message: "يرجى اختيار مشروع صالح." };
  }
  const title = input.title.trim();
  const locationArea = input.locationArea.trim();
  if (!title || !locationArea) {
    return { ok: false, message: "العنوان والموقع / المنطقة مطلوبان." };
  }
  if (!input.requiredInspectionDate) {
    return { ok: false, message: "تاريخ الفحص المطلوب إلزامي." };
  }
  const boqItemId =
    input.boqItemId && isValidUuid(input.boqItemId) ? input.boqItemId : null;

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("create_inspection_request", {
      p_project_id: input.projectId,
      p_request_type: input.requestType,
      p_title: title,
      p_location_area: locationArea,
      p_discipline: input.discipline,
      p_required_inspection_date: input.requiredInspectionDate,
      p_boq_item_id: boqItemId,
      p_requested_date: input.requestedDate || null,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر إنشاء طلب الفحص حالياً."),
      };
    }

    const row = data as { id?: string } | null;
    const id = typeof row?.id === "string" ? row.id : undefined;
    revalidateInspections(id);
    return { ok: true, message: "تم إنشاء مسودة طلب الفحص بنجاح.", id };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function transitionInspectionRequestAction(input: {
  id: string;
  expectedStatus: InspectionStatus;
  nextStatus: "submitted" | "cancelled";
}): Promise<InspectionActionResult> {
  const auth = await requireActionPermission("inspections:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.id)) {
    return { ok: false, message: "معرف الطلب غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("transition_inspection_request", {
      p_id: input.id,
      p_expected_status: input.expectedStatus,
      p_next_status: input.nextStatus,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر تحديث حالة طلب الفحص."),
      };
    }

    revalidateInspections(input.id);
    return {
      ok: true,
      message:
        input.nextStatus === "submitted"
          ? "تم تقديم طلب الفحص للاستشاري بنجاح."
          : "تم إلغاء مسودة طلب الفحص.",
      id: input.id,
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function recordInspectionDecisionAction(input: {
  id: string;
  expectedStatus: InspectionStatus;
  decision: "approved" | "approved_with_comments" | "rejected";
  consultantName: string;
  inspectedDate: string;
  consultantRemarks?: string | null;
}): Promise<InspectionActionResult> {
  const auth = await requireActionPermission("inspections:decide");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.id)) {
    return { ok: false, message: "معرف الطلب غير صالح." };
  }
  if (!input.consultantName.trim()) {
    return { ok: false, message: "اسم الاستشاري مطلوب." };
  }
  if (!input.inspectedDate) {
    return { ok: false, message: "تاريخ الفحص الفعلي مطلوب." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("record_inspection_decision", {
      p_id: input.id,
      p_expected_status: input.expectedStatus,
      p_decision: input.decision,
      p_consultant_name: input.consultantName.trim(),
      p_inspected_date: input.inspectedDate,
      p_consultant_remarks: input.consultantRemarks?.trim() || null,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر تسجيل قرار الاستشاري."),
      };
    }

    revalidateInspections(input.id);
    return {
      ok: true,
      message: "تم تسجيل قرار الاستشاري بنجاح.",
      id: input.id,
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function closeInspectionCommentsAction(input: {
  id: string;
  expectedStatus: InspectionStatus;
  remarks?: string | null;
}): Promise<InspectionActionResult> {
  const auth = await requireActionPermission("inspections:decide");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.id)) {
    return { ok: false, message: "معرف الطلب غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("close_inspection_comments", {
      p_id: input.id,
      p_expected_status: input.expectedStatus,
      p_remarks: input.remarks?.trim() || null,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر إغلاق الملاحظات."),
      };
    }

    revalidateInspections(input.id);
    return { ok: true, message: "تم إغلاق الملاحظات وقفل المرفقات بنجاح.", id: input.id };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function createInspectionResubmissionAction(input: {
  previousId: string;
  requiredInspectionDate?: string | null;
}): Promise<InspectionActionResult> {
  const auth = await requireActionPermission("inspections:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.previousId)) {
    return { ok: false, message: "معرف الطلب السابق غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("create_inspection_resubmission", {
      p_previous_id: input.previousId,
      p_required_inspection_date: input.requiredInspectionDate || null,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر إنشاء مراجعة جديدة للطلب."),
      };
    }

    const row = data as { id?: string } | null;
    const id = typeof row?.id === "string" ? row.id : undefined;
    revalidateInspections(input.previousId);
    revalidateInspections(id);
    return { ok: true, message: "تم إنشاء مسودة إعادة التقديم بنجاح.", id };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function linkWirDrawingRevisionAction(input: {
  inspectionId: string;
  drawingRevisionId: string | null;
}): Promise<InspectionActionResult> {
  const auth = await requireActionPermission("inspections:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.inspectionId)) {
    return { ok: false, message: "معرف طلب الفحص غير صالح." };
  }
  if (
    input.drawingRevisionId !== null &&
    !isValidUuid(input.drawingRevisionId)
  ) {
    return { ok: false, message: "معرف إصدار المخطط غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("link_wir_drawing_revision", {
      p_inspection_id: input.inspectionId,
      p_drawing_revision_id: input.drawingRevisionId,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر ربط المخطط التنفيذي بطلب الفحص."),
      };
    }

    revalidateInspections(input.inspectionId);
    return {
      ok: true,
      message: input.drawingRevisionId
        ? "تم ربط المخطط التنفيذي بطلب الفحص بنجاح."
        : "تم إلغاء ربط المخطط التنفيذي.",
      id: input.inspectionId,
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}
