"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import type {
  DelayCauseCategory,
  DelayRecordType,
  DelayStatus,
} from "@/lib/field-qa-types";
import { isValidUuid } from "@/lib/format";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface DelayActionResult {
  ok: boolean;
  message: string;
  id?: string;
}

function revalidateDelays(id?: string) {
  revalidatePath("/delays");
  if (id) revalidatePath(`/delays/${id}`);
}

export async function createProjectDelayAction(input: {
  projectId: string;
  recordType: DelayRecordType;
  title: string;
  description: string;
  causeCategory: DelayCauseCategory;
  startDate: string;
  awarenessDate: string;
  endDate?: string | null;
  issuedByName?: string | null;
  noticePeriodDays?: number;
  noticeSentDate?: string | null;
  claimedEotDays?: number;
  costImpactFlag?: boolean;
  changeOrderId?: string | null;
}): Promise<DelayActionResult> {
  const auth = await requireActionPermission("delays:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.projectId)) {
    return { ok: false, message: "يرجى اختيار مشروع صالح." };
  }
  if (!input.title.trim() || !input.description.trim()) {
    return { ok: false, message: "العنوان والوصف مطلوبان." };
  }
  if (!input.startDate || !input.awarenessDate) {
    return { ok: false, message: "تاريخ البداية وتاريخ العلم مطلوبان." };
  }

  const coId =
    input.changeOrderId && isValidUuid(input.changeOrderId)
      ? input.changeOrderId
      : null;

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("create_project_delay", {
      p_project_id: input.projectId,
      p_record_type: input.recordType,
      p_title: input.title.trim(),
      p_description: input.description.trim(),
      p_cause_category: input.causeCategory,
      p_start_date: input.startDate,
      p_awareness_date: input.awarenessDate,
      p_end_date: input.endDate || null,
      p_issued_by_name: input.issuedByName?.trim() || null,
      p_notice_period_days: input.noticePeriodDays ?? 28,
      p_notice_sent_date: input.noticeSentDate || null,
      p_claimed_eot_days: input.claimedEotDays ?? 0,
      p_cost_impact_flag: Boolean(input.costImpactFlag),
      p_change_order_id: coId,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر تسجيل السجل حالياً."),
      };
    }

    const row = data as { id?: string } | null;
    const id = typeof row?.id === "string" ? row.id : undefined;
    revalidateDelays(id);
    return { ok: true, message: "تم تسجيل الحدث / التوجيه بنجاح.", id };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function transitionProjectDelayAction(input: {
  id: string;
  expectedStatus: DelayStatus;
  nextStatus: DelayStatus;
  reason?: string | null;
  approvedEotDays?: number | null;
  decisionDate?: string | null;
  decisionRemarks?: string | null;
  noticeSentDate?: string | null;
}): Promise<DelayActionResult> {
  const requiredPerm =
    input.nextStatus === "under_review" ? "delays:write" : "delays:submit_eot";
  const auth = await requireActionPermission(requiredPerm);
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.id)) {
    return { ok: false, message: "معرف السجل غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("transition_project_delay", {
      p_id: input.id,
      p_expected_status: input.expectedStatus,
      p_next_status: input.nextStatus,
      p_reason: input.reason?.trim() || null,
      p_approved_eot_days:
        typeof input.approvedEotDays === "number" ? input.approvedEotDays : null,
      p_decision_date: input.decisionDate || null,
      p_decision_remarks: input.decisionRemarks?.trim() || null,
      p_notice_sent_date: input.noticeSentDate || null,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر تحديث حالة السجل."),
      };
    }

    revalidateDelays(input.id);
    return { ok: true, message: "تم تحديث حالة السجل بنجاح.", id: input.id };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}
