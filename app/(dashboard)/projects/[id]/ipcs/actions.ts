"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { parseNonNegativeNumber } from "@/lib/number-input";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { IpcCertificateStatus, IpcCertificateType } from "@/lib/types";

export interface IpcActionResult {
  ok: boolean;
  message: string;
  ipcId?: string;
}

function revalidateIpcPaths(projectId: string, ipcId?: string) {
  revalidatePath("/projects");
  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/ipcs`);
  if (ipcId) {
    revalidatePath(`/projects/${projectId}/ipcs/${ipcId}`);
  }
}

export interface CreateDraftIpcLineFormInput {
  boqItemId: string;
  currentQty: string | number;
}

export interface CreateDraftIpcActionInput {
  projectId: string;
  certificateType: IpcCertificateType;
  periodFrom: string;
  periodTo: string;
  retentionPct: string | number;
  advanceRecoveryPct: string | number;
  priceReductions: string | number;
  otherWithholdings: string | number;
  vatPct: string | number;
  lines: CreateDraftIpcLineFormInput[];
}

export async function createDraftIpcAction(
  input: CreateDraftIpcActionInput
): Promise<IpcActionResult> {
  const auth = await requireActionPermission("ipc:create");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(input.projectId)) {
    return { ok: false, message: "معرف المشروع غير صالح." };
  }

  if (
    input.certificateType !== "interim" &&
    input.certificateType !== "final"
  ) {
    return {
      ok: false,
      message: "نوع المستخلص يجب أن يكون مستخلص جاري أو ختامي.",
    };
  }

  const periodFrom =
    typeof input.periodFrom === "string" ? input.periodFrom.trim() : "";
  const periodTo =
    typeof input.periodTo === "string" ? input.periodTo.trim() : "";
  if (!periodFrom || !periodTo) {
    return { ok: false, message: "فترة المستخلص (من / إلى) مطلوبة." };
  }
  if (periodTo < periodFrom) {
    return {
      ok: false,
      message: "تاريخ نهاية الفترة يجب أن يكون مساوياً أو بعد تاريخ البداية.",
    };
  }

  const parsedRetention = parseNonNegativeNumber(input.retentionPct, {
    fieldLabel: "نسبة الضمان (Retention)",
    allowEmptyAsZero: true,
    max: 20,
  });
  if (!parsedRetention.ok) return { ok: false, message: parsedRetention.error };

  const parsedAdvance = parseNonNegativeNumber(input.advanceRecoveryPct, {
    fieldLabel: "نسبة استرداد الدفعة المقدمة",
    allowEmptyAsZero: true,
    max: 50,
  });
  if (!parsedAdvance.ok) return { ok: false, message: parsedAdvance.error };

  const parsedPriceRed = parseNonNegativeNumber(input.priceReductions, {
    fieldLabel: "تخفيضات الأسعار",
    allowEmptyAsZero: true,
  });
  if (!parsedPriceRed.ok) return { ok: false, message: parsedPriceRed.error };

  const parsedOtherWh = parseNonNegativeNumber(input.otherWithholdings, {
    fieldLabel: "استقطاعات أخرى",
    allowEmptyAsZero: true,
  });
  if (!parsedOtherWh.ok) return { ok: false, message: parsedOtherWh.error };

  const parsedVat = parseNonNegativeNumber(input.vatPct, {
    fieldLabel: "نسبة ضريبة القيمة المضافة",
    allowEmptyAsZero: true,
    max: 100,
  });
  if (!parsedVat.ok) return { ok: false, message: parsedVat.error };

  const rawLines = Array.isArray(input.lines) ? input.lines : [];
  if (rawLines.length === 0) {
    return {
      ok: false,
      message: "يجب إضافة بند واحد على الأقل إلى المستخلص.",
    };
  }

  const seenBoqIds = new Set<string>();
  const linesPayload: Array<{ boq_item_id: string; current_qty: number }> = [];

  for (let i = 0; i < rawLines.length; i++) {
    const row = rawLines[i];
    if (!isValidUuid(row.boqItemId)) {
      return {
        ok: false,
        message: `يرجى اختيار بند جدول كميات صالح في الصف رقم ${i + 1}.`,
      };
    }
    if (seenBoqIds.has(row.boqItemId)) {
      return {
        ok: false,
        message: `لا يمكن تكرار نفس البند داخل المستخلص (صف ${i + 1}).`,
      };
    }
    seenBoqIds.add(row.boqItemId);

    const parsedQty = parseNonNegativeNumber(row.currentQty, {
      fieldLabel: `الكمية الحالية (صف ${i + 1})`,
    });
    if (!parsedQty.ok) return { ok: false, message: parsedQty.error };

    linesPayload.push({
      boq_item_id: row.boqItemId,
      current_qty: parsedQty.value,
    });
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("create_draft_ipc", {
      p_project_id: input.projectId,
      p_certificate_type: input.certificateType,
      p_period_from: periodFrom,
      p_period_to: periodTo,
      p_lines: linesPayload,
      p_retention_pct: parsedRetention.value,
      p_advance_recovery_pct: parsedAdvance.value,
      p_price_reductions: parsedPriceRed.value,
      p_other_withholdings: parsedOtherWh.value,
      p_vat_pct: parsedVat.value,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(
          error,
          "تعذر إنشاء مسودة المستخلص حالياً. يرجى مراجعة البيانات والمحاولة مرة أخرى."
        ),
      };
    }

    const row = data as { id?: string } | null;
    const ipcId = typeof row?.id === "string" ? row.id : undefined;

    revalidateIpcPaths(input.projectId, ipcId);

    return {
      ok: true,
      message: "تم إنشاء مسودة المستخلص بنجاح.",
      ipcId,
    };
  } catch {
    return {
      ok: false,
      message: "تعذر الاتصال بالخادم لإنشاء مسودة المستخلص.",
    };
  }
}

export interface TransitionIpcStatusActionInput {
  projectId: string;
  ipcId: string;
  nextStatus: Exclude<IpcCertificateStatus, "draft">;
  expectedStatus?: IpcCertificateStatus;
  reason?: string | null;
}

export async function transitionIpcStatusAction(
  input: TransitionIpcStatusActionInput
): Promise<IpcActionResult> {
  if (!isValidUuid(input.projectId) || !isValidUuid(input.ipcId)) {
    return { ok: false, message: "معرف المشروع أو المستخلص غير صالح." };
  }

  // Match exact SQL role gates per transition (DB remains authoritative)
  const requiredPermission =
    input.nextStatus === "submitted"
      ? "ipc:create"
      : input.nextStatus === "paid"
        ? "ipc:pay"
        : "ipc:approve";

  const auth = await requireActionPermission(requiredPermission);
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (
    input.nextStatus !== "submitted" &&
    input.nextStatus !== "approved" &&
    input.nextStatus !== "rejected" &&
    input.nextStatus !== "paid"
  ) {
    return { ok: false, message: "الحالة المطلوبة غير صالحة." };
  }

  const cleanReason =
    typeof input.reason === "string" && input.reason.trim().length > 0
      ? input.reason.trim()
      : null;

  if (input.nextStatus === "rejected" && !cleanReason) {
    return {
      ok: false,
      message: "يجب ذكر سبب الرفض عند رفض المستخلص.",
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const rpcParams = input.expectedStatus
      ? {
          p_ipc_id: input.ipcId,
          p_next_status: input.nextStatus,
          p_reason: cleanReason,
          p_expected_status: input.expectedStatus,
        }
      : {
          p_ipc_id: input.ipcId,
          p_next_status: input.nextStatus,
          p_reason: cleanReason,
        };
    const { error } = await supabase.rpc("transition_ipc_status", rpcParams);

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(
          error,
          "تعذر تحديث حالة المستخلص حالياً."
        ),
      };
    }

    revalidateIpcPaths(input.projectId, input.ipcId);

    const successMessages: Record<
      Exclude<IpcCertificateStatus, "draft">,
      string
    > = {
      submitted: "تم إرسال المستخلص للاعتماد بنجاح.",
      approved: "تم اعتماد المستخلص بنجاح.",
      rejected: "تم رفض المستخلص بنجاح.",
      paid: "تم تسجيل المستخلص كمدفوع بنجاح.",
    };

    return {
      ok: true,
      message: successMessages[input.nextStatus],
      ipcId: input.ipcId,
    };
  } catch {
    return {
      ok: false,
      message: "تعذر الاتصال بالخادم لتحديث حالة المستخلص.",
    };
  }
}
