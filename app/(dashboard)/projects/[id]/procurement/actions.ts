"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { parseNonNegativeNumber } from "@/lib/number-input";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface UpsertProcurementActionInput {
  projectId: string;
  id?: string | null;
  itemName: string;
  activityId?: string | null;
  discipline?: string;
  isLongLead: boolean;
  submittalDate?: string | null;
  approvalDate?: string | null;
  poNumber?: string | null;
  poDate?: string | null;
  supplierName?: string | null;
  expectedDeliveryDate?: string | null;
  actualDeliveryDate?: string | null;
  status?: string;
  notes?: string | null;
  leadTimeDays?: string | number | null;
  requiredOnSiteDate?: string | null;
}

export interface ProcurementActionResult {
  ok: boolean;
  message: string;
  id?: string;
}

export async function upsertProcurementItemAction(
  input: UpsertProcurementActionInput
): Promise<ProcurementActionResult> {
  const auth = await requireActionPermission("procurement:write");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(input.projectId)) {
    return { ok: false, message: "معرف المشروع غير صالح." };
  }
  if (input.id && !isValidUuid(input.id)) {
    return { ok: false, message: "معرف بند المشتريات غير صالح." };
  }
  if (input.activityId && !isValidUuid(input.activityId)) {
    return { ok: false, message: "معرف النشاط غير صالح." };
  }

  const itemName = input.itemName.trim();
  if (!itemName) {
    return { ok: false, message: "اسم بند المشتريات مطلوب." };
  }

  let leadTimeDays: number | null = null;
  if (
    input.leadTimeDays !== null &&
    input.leadTimeDays !== undefined &&
    String(input.leadTimeDays).trim() !== ""
  ) {
    const parsedLead = parseNonNegativeNumber(input.leadTimeDays, {
      fieldLabel: "مدة التوريد (يوم)",
      integer: true,
    });
    if (!parsedLead.ok) return { ok: false, message: parsedLead.error };
    leadTimeDays = parsedLead.value;
  }

  const status = input.status?.trim() || "pending_submittal";
  const submittalDate = input.submittalDate?.trim() || null;
  const approvalDate = input.approvalDate?.trim() || null;
  const actualDeliveryDate = input.actualDeliveryDate?.trim() || null;

  if (status === "delivered" && !actualDeliveryDate) {
    return {
      ok: false,
      message: "حالة التوريد المكتمل (delivered) تتطلب إدخال تاريخ التسليم الفعلي.",
    };
  }
  if (status !== "delivered" && actualDeliveryDate) {
    return {
      ok: false,
      message: "لا يمكن إدخال تاريخ تسليم فعلي إلا عند اختيار حالة delivered.",
    };
  }
  if (submittalDate && approvalDate && approvalDate < submittalDate) {
    return {
      ok: false,
      message: "تاريخ الاعتماد لا يمكن أن يسبق تاريخ التقديم.",
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("upsert_procurement_item", {
      p_project_id: input.projectId,
      p_item_name: itemName,
      p_id: input.id || null,
      p_activity_id: input.activityId || null,
      p_discipline: input.discipline?.trim() || "general",
      p_is_long_lead: Boolean(input.isLongLead),
      p_submittal_date: submittalDate,
      p_approval_date: approvalDate,
      p_po_number: input.poNumber?.trim() || null,
      p_po_date: input.poDate?.trim() || null,
      p_supplier_name: input.supplierName?.trim() || null,
      p_expected_delivery_date: input.expectedDeliveryDate?.trim() || null,
      p_actual_delivery_date: actualDeliveryDate,
      p_status: status,
      p_notes: input.notes?.trim() || null,
      p_lead_time_days: leadTimeDays,
      p_required_on_site_date: input.requiredOnSiteDate?.trim() || null,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(
          error,
          "تعذر حفظ بند المشتريات حالياً. يرجى مراجعة البيانات والمحاولة مرة أخرى."
        ),
      };
    }

    const row = data as { id?: string } | null;

    revalidatePath(`/projects/${input.projectId}`);
    revalidatePath(`/projects/${input.projectId}/procurement`);

    return {
      ok: true,
      message: input.id
        ? "تم تحديث بند المشتريات بنجاح."
        : "تم إضافة بند المشتريات بنجاح.",
      id: typeof row?.id === "string" ? row.id : undefined,
    };
  } catch {
    return {
      ok: false,
      message: "تعذر الاتصال بالخادم لحفظ بند المشتريات.",
    };
  }
}
