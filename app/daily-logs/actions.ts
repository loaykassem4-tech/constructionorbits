"use server";

import { revalidatePath } from "next/cache";
import { verifyServerActionAuth } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { getSupabaseServerClient } from "@/lib/supabase";

export interface LogActionResult {
  ok: boolean;
  alreadyChanged?: boolean;
  message: string;
}

export interface ApproveSiteDailyLogInput {
  id: string;
  boq_item_id: string | null;
  executed_qty: number;
  consultant_approved_qty: number;
  billed_qty: number;
}

function parseNonNegativeQuantity(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return value;
}

export async function approveSiteDailyLog(
  input: ApproveSiteDailyLogInput
): Promise<LogActionResult> {
  const auth = await verifyServerActionAuth();
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!input || typeof input !== "object") {
    return { ok: false, message: "بيانات اعتماد التقرير غير صالحة." };
  }

  const { id } = input;
  if (!isValidUuid(id)) {
    return { ok: false, message: "معرف التقرير غير صالح." };
  }

  const executedQty = parseNonNegativeQuantity(input.executed_qty);
  const consultantApprovedQty = parseNonNegativeQuantity(
    input.consultant_approved_qty
  );
  const billedQty = parseNonNegativeQuantity(input.billed_qty);

  if (
    executedQty === null ||
    consultantApprovedQty === null ||
    billedQty === null
  ) {
    return {
      ok: false,
      message: "يجب إدخال كميات رقمية صالحة أكبر من أو تساوي صفر.",
    };
  }

  if (consultantApprovedQty > executedQty) {
    return {
      ok: false,
      message:
        "الكمية المعتمدة من الاستشاري يجب أن تكون أقل من أو تساوي الكمية المنفذة.",
    };
  }

  if (billedQty > consultantApprovedQty) {
    return {
      ok: false,
      message:
        "الكمية المفوترة يجب أن تكون أقل من أو تساوي الكمية المعتمدة من الاستشاري.",
    };
  }

  const normalizedBoqItemId =
    input.boq_item_id === null ||
    input.boq_item_id === undefined ||
    input.boq_item_id === ""
      ? null
      : typeof input.boq_item_id === "string"
        ? input.boq_item_id.trim()
        : null;

  if (normalizedBoqItemId !== null && !isValidUuid(normalizedBoqItemId)) {
    return {
      ok: false,
      message: "معرف بند جدول الكميات غير صالح.",
    };
  }

  try {
    const supabase = getSupabaseServerClient();

    const { data: existingLog, error: logFetchError } = await supabase
      .from("site_daily_logs")
      .select("id, project_id, status")
      .eq("id", id)
      .maybeSingle();

    if (logFetchError) {
      return {
        ok: false,
        message: "تعذر التحقق من بيانات التقرير حالياً. يرجى المحاولة مرة أخرى.",
      };
    }

    if (!existingLog) {
      return {
        ok: false,
        alreadyChanged: true,
        message: "تعذر العثور على التقرير المطلوب.",
      };
    }

    if (existingLog.status !== "draft") {
      return {
        ok: false,
        alreadyChanged: true,
        message: "تم تغيير حالة التقرير بالفعل",
      };
    }

    const projectId =
      typeof existingLog.project_id === "string"
        ? existingLog.project_id
        : null;

    if (projectId) {
      const { count: boqCount, error: boqCountError } = await supabase
        .from("boq_items")
        .select("id", { count: "exact", head: true })
        .eq("project_id", projectId);

      if (boqCountError) {
        return {
          ok: false,
          message:
            "تعذر التحقق من بنود جدول الكميات للمشروع. يرجى المحاولة مرة أخرى.",
        };
      }

      const projectHasBoqItems = (boqCount ?? 0) > 0;

      if (projectHasBoqItems) {
        if (!normalizedBoqItemId) {
          return {
            ok: false,
            message: "يجب اختيار بند جدول الكميات (BOQ) قبل اعتماد التقرير.",
          };
        }

        const { data: boqRow, error: boqRowError } = await supabase
          .from("boq_items")
          .select("id")
          .eq("id", normalizedBoqItemId)
          .eq("project_id", projectId)
          .maybeSingle();

        if (boqRowError) {
          return {
            ok: false,
            message:
              "تعذر التحقق من بند جدول الكميات المحدد. يرجى المحاولة مرة أخرى.",
          };
        }

        if (!boqRow) {
          return {
            ok: false,
            message: "بند جدول الكميات المحدد لا ينتمي إلى هذا المشروع.",
          };
        }
      } else if (normalizedBoqItemId !== null) {
        return {
          ok: false,
          message: "بند جدول الكميات المحدد لا ينتمي إلى هذا المشروع.",
        };
      }
    } else if (normalizedBoqItemId !== null) {
      return {
        ok: false,
        message: "لا يمكن ربط بند جدول كميات بتقرير غير مرتبط بمشروع.",
      };
    }

    const { data, error } = await supabase
      .from("site_daily_logs")
      .update({
        boq_item_id: normalizedBoqItemId,
        executed_qty: executedQty,
        consultant_approved_qty: consultantApprovedQty,
        billed_qty: billedQty,
        status: "approved",
        approved_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("status", "draft")
      .select("id");

    if (error) {
      return {
        ok: false,
        message: "تعذر اعتماد التقرير حالياً. يرجى المحاولة مرة أخرى.",
      };
    }

    revalidatePath("/daily-logs");
    revalidatePath("/");
    revalidatePath("/projects");
    if (projectId) {
      revalidatePath(`/projects/${projectId}`);
    }

    if (!data || data.length === 0) {
      return {
        ok: false,
        alreadyChanged: true,
        message: "تم تغيير حالة التقرير بالفعل",
      };
    }

    return {
      ok: true,
      message: "تم اعتماد التقرير بنجاح.",
    };
  } catch {
    return {
      ok: false,
      message: "حدث خطأ غير متوقع أثناء اعتماد التقرير.",
    };
  }
}

export async function rejectSiteDailyLog(id: string): Promise<LogActionResult> {
  const auth = await verifyServerActionAuth();
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!id || typeof id !== "string") {
    return { ok: false, message: "معرف التقرير غير صالح." };
  }

  try {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("site_daily_logs")
      .update({
        status: "rejected",
      })
      .eq("id", id)
      .eq("status", "draft")
      .select("id");

    if (error) {
      return {
        ok: false,
        message: "تعذر رفض التقرير حالياً. يرجى المحاولة مرة أخرى.",
      };
    }

    revalidatePath("/daily-logs");
    revalidatePath("/");

    if (!data || data.length === 0) {
      return {
        ok: false,
        alreadyChanged: true,
        message: "تم تغيير حالة التقرير بالفعل",
      };
    }

    return {
      ok: true,
      message: "تم رفض التقرير.",
    };
  } catch {
    return {
      ok: false,
      message: "حدث خطأ غير متوقع أثناء رفض التقرير.",
    };
  }
}
