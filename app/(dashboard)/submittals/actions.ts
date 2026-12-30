"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import type {
  SubmittalDecision,
  SubmittalDiscipline,
  SubmittalRevisionStatus,
  SubmittalType,
} from "@/lib/submittals";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface SubmittalActionResult {
  ok: boolean;
  message: string;
  id?: string;
}

function revalidateSubmittals(submittalId?: string) {
  revalidatePath("/submittals");
  revalidatePath("/");
  if (submittalId) revalidatePath(`/submittals/${submittalId}`);
}

export async function createSubmittalAction(input: {
  projectId: string;
  submittalType: SubmittalType;
  submittalNo: string;
  title: string;
  discipline: SubmittalDiscipline;
  description?: string | null;
}): Promise<SubmittalActionResult> {
  const auth = await requireActionPermission("submittals:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.projectId)) {
    return { ok: false, message: "يرجى اختيار مشروع صالح." };
  }
  const submittalNo = input.submittalNo.trim();
  const title = input.title.trim();
  if (!submittalNo || !title) {
    return { ok: false, message: "رقم الاعتماد والعنوان مطلوبان." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("create_submittal", {
      p_project_id: input.projectId,
      p_submittal_type: input.submittalType,
      p_submittal_no: submittalNo,
      p_title: title,
      p_discipline: input.discipline,
      p_description: input.description?.trim() || null,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر إنشاء سجل الاعتماد."),
      };
    }

    const payload = data as { submittal?: { id?: string } } | null;
    const id = payload?.submittal?.id;
    revalidateSubmittals(id);
    return { ok: true, message: "تم إنشاء الاعتماد والإصدار الأول (Rev 00) بنجاح.", id };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function createSubmittalRevisionAction(input: {
  submittalId: string;
}): Promise<SubmittalActionResult> {
  const auth = await requireActionPermission("submittals:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.submittalId)) {
    return { ok: false, message: "معرف الاعتماد غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("create_submittal_revision", {
      p_submittal_id: input.submittalId,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر إنشاء إصدار جديد."),
      };
    }

    const row = data as { id?: string; revision_code?: string } | null;
    revalidateSubmittals(input.submittalId);
    return {
      ok: true,
      message: row?.revision_code
        ? `تم إنشاء الإصدار ${row.revision_code} كمسودة.`
        : "تم إنشاء إصدار جديد كمسودة.",
      id: row?.id,
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function submitSubmittalRevisionAction(input: {
  submittalId: string;
  revisionId: string;
  submittedDate: string;
  requiredResponseDate: string;
}): Promise<SubmittalActionResult> {
  const auth = await requireActionPermission("submittals:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.revisionId)) {
    return { ok: false, message: "معرف الإصدار غير صالح." };
  }
  if (!input.submittedDate || !input.requiredResponseDate) {
    return { ok: false, message: "تاريخ التقديم وتاريخ الرد المطلوب إلزاميان." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("submit_submittal_revision", {
      p_revision_id: input.revisionId,
      p_submitted_date: input.submittedDate,
      p_required_response_date: input.requiredResponseDate,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر إرسال الإصدار للاستشاري."),
      };
    }

    revalidateSubmittals(input.submittalId);
    return { ok: true, message: "تم إرسال الإصدار للاستشاري بنجاح.", id: input.revisionId };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function recordSubmittalDecisionAction(input: {
  submittalId: string;
  revisionId: string;
  expectedStatus: SubmittalRevisionStatus;
  decision: SubmittalDecision;
  consultantName: string;
  decisionDate: string;
  comments?: string | null;
}): Promise<SubmittalActionResult> {
  const auth = await requireActionPermission("submittals:decide");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.revisionId)) {
    return { ok: false, message: "معرف الإصدار غير صالح." };
  }
  if (!input.consultantName.trim() || !input.decisionDate) {
    return { ok: false, message: "اسم الاستشاري وتاريخ القرار مطلوبان." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("record_submittal_decision", {
      p_revision_id: input.revisionId,
      p_expected_status: input.expectedStatus,
      p_decision: input.decision,
      p_consultant_name: input.consultantName.trim(),
      p_decision_date: input.decisionDate,
      p_comments: input.comments?.trim() || null,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر تسجيل قرار الاستشاري."),
      };
    }

    revalidateSubmittals(input.submittalId);
    revalidatePath("/inspections");
    return { ok: true, message: "تم تسجيل قرار الاستشاري بنجاح.", id: input.revisionId };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}
