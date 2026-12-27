"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { parseNonNegativeNumber } from "@/lib/number-input";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { CostCategory } from "@/lib/types";

const VALID_CATEGORIES = new Set<CostCategory>([
  "material",
  "labor",
  "equipment",
  "subcontractor",
  "direct_expense",
]);

export interface RecordActualCostActionInput {
  projectId: string;
  boqItemId: string;
  costDate: string;
  category: CostCategory;
  amount: string | number;
  description?: string | null;
  referenceNo?: string | null;
  isAccrued: boolean;
  isInstalled: boolean;
  idempotencyKey: string;
}

export interface RecordActualCostActionResult {
  ok: boolean;
  message: string;
  id?: string;
}

export async function recordActualCostAction(
  input: RecordActualCostActionInput
): Promise<RecordActualCostActionResult> {
  const auth = await requireActionPermission("actual_costs:write");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(input.projectId) || !isValidUuid(input.boqItemId)) {
    return {
      ok: false,
      message: "معرف المشروع أو بند جدول الكميات غير صالح.",
    };
  }

  if (!input.idempotencyKey || !isValidUuid(input.idempotencyKey)) {
    return {
      ok: false,
      message: "مفتاح منع التكرار (idempotency key) غير صالح.",
    };
  }

  const costDate = input.costDate?.trim() || "";
  if (!costDate) {
    return { ok: false, message: "تاريخ التكلفة مطلوب." };
  }

  if (!VALID_CATEGORIES.has(input.category)) {
    return { ok: false, message: "تصنيف التكلفة غير صالح." };
  }

  const parsedAmount = parseNonNegativeNumber(input.amount, {
    fieldLabel: "مبلغ التكلفة",
    strictlyPositive: true,
    max: 999_999_999_999.99,
  });
  if (!parsedAmount.ok) {
    return { ok: false, message: parsedAmount.error };
  }

  // SQL enforces <= 2 decimal places strictly
  if (Math.round(parsedAmount.value * 100) !== parsedAmount.value * 100) {
    return {
      ok: false,
      message: "مبلغ التكلفة يقبل منزلتين عشريتين كحد أقصى.",
    };
  }

  const description = input.description?.trim() || null;
  if (description && description.length > 2000) {
    return { ok: false, message: "وصف التكلفة يجب ألا يتجاوز 2000 حرف." };
  }

  const referenceNo = input.referenceNo?.trim() || null;
  if (referenceNo && referenceNo.length > 120) {
    return { ok: false, message: "الرقم المرجعي يجب ألا يتجاوز 120 حرفاً." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("record_actual_cost", {
      p_project_id: input.projectId,
      p_boq_item_id: input.boqItemId,
      p_cost_date: costDate,
      p_category: input.category,
      p_amount: parsedAmount.value,
      p_description: description,
      p_reference_no: referenceNo,
      p_is_accrued: Boolean(input.isAccrued),
      p_is_installed: Boolean(input.isInstalled),
      p_idempotency_key: input.idempotencyKey,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(
          error,
          "تعذر تسجيل التكلفة الفعلية حالياً. يرجى مراجعة البيانات والمحاولة مرة أخرى."
        ),
      };
    }

    revalidatePath("/projects");
    revalidatePath(`/projects/${input.projectId}`);
    revalidatePath(`/projects/${input.projectId}/actual-costs`);

    return {
      ok: true,
      message: "تم تسجيل التكلفة الفعلية بنجاح.",
      id: typeof data === "string" ? data : undefined,
    };
  } catch {
    return {
      ok: false,
      message: "تعذر الاتصال بالخادم لتسجيل التكلفة الفعلية.",
    };
  }
}
