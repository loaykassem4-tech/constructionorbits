"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/auth";
import {
  canonicalizeInstitution,
  type GuaranteeCategory,
  type GuaranteeDirection,
  type GuaranteeRecordType,
} from "@/lib/guarantees";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface GuaranteeActionResult {
  ok: boolean;
  message: string;
  code?: string;
  id?: string;
}

function extractErrorCode(error: { message?: string } | null | undefined): string | undefined {
  const msg = (error?.message ?? "").trim();
  const match = /^([A-Z0-9_]+):/.exec(msg);
  return match ? match[1] : undefined;
}

function revalidateGuaranteePaths(id?: string) {
  revalidatePath("/guarantees");
  revalidatePath("/");
  revalidatePath("/projects");
  if (id) {
    revalidatePath(`/guarantees/${id}`);
  }
}

export async function createGuaranteeInsuranceAction(input: {
  recordType: GuaranteeRecordType;
  category: GuaranteeCategory;
  direction: GuaranteeDirection | null;
  projectId: string | null;
  subcontractId: string | null;
  counterpartyName: string | null;
  referenceNo: string;
  issuingInstitution: string;
  amountSar: number;
  premiumSar: number | null;
  issueDate: string;
  expiryDate: string;
  notes: string | null;
  replacesId?: string | null;
}): Promise<GuaranteeActionResult> {
  const permission =
    input.projectId === null ? "guarantee:company_manage" : "guarantee:write";
  await requirePermission(permission);

  const canonicalInstitution = canonicalizeInstitution(
    input.issuingInstitution,
    input.recordType
  );
  if (!canonicalInstitution) {
    return { ok: false, message: "جهة الإصدار مطلوبة." };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("create_guarantee_insurance", {
    p_record_type: input.recordType,
    p_category: input.category,
    p_direction: input.recordType === "bank_guarantee" ? input.direction : null,
    p_project_id: input.projectId,
    p_subcontract_id:
      input.recordType === "bank_guarantee" &&
      input.direction === "received_from_subcontractor"
        ? input.subcontractId || null
        : null,
    p_counterparty_name: input.counterpartyName?.trim() || null,
    p_reference_no: input.referenceNo.trim(),
    p_issuing_institution: canonicalInstitution,
    p_amount_sar: input.amountSar,
    p_premium_sar: input.recordType === "insurance" ? input.premiumSar : null,
    p_issue_date: input.issueDate,
    p_expiry_date: input.expiryDate,
    p_notes: input.notes?.trim() || null,
    p_replaces_id: input.replacesId || null,
  });

  if (error) {
    return {
      ok: false,
      code: extractErrorCode(error),
      message: mapRpcErrorToArabic(error),
    };
  }

  const createdId =
    data && typeof data === "object" && "id" in data
      ? String((data as { id: string }).id)
      : undefined;

  revalidateGuaranteePaths(createdId);
  if (input.replacesId) {
    revalidateGuaranteePaths(input.replacesId);
  }
  return {
    ok: true,
    id: createdId,
    message: input.replacesId
      ? "تم إصدار التجديد بنجاح وتحديث السجل السابق إلى مُستبدل."
      : "تم حفظ السجل بنجاح.",
  };
}

export async function updateGuaranteeInsuranceAction(input: {
  id: string;
  isCompanyLevel: boolean;
  counterpartyName: string | null;
  notes: string | null;
  premiumSar: number | null;
}): Promise<GuaranteeActionResult> {
  await requirePermission(
    input.isCompanyLevel ? "guarantee:company_manage" : "guarantee:write"
  );

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("update_guarantee_insurance", {
    p_id: input.id,
    p_counterparty_name: input.counterpartyName?.trim() || null,
    p_notes: input.notes?.trim() || null,
    p_premium_sar: input.premiumSar,
  });

  if (error) {
    return {
      ok: false,
      code: extractErrorCode(error),
      message: mapRpcErrorToArabic(error),
    };
  }

  revalidateGuaranteePaths(input.id);
  return { ok: true, message: "تم تحديث البيانات الوصفية بنجاح." };
}

export async function extendGuaranteeAction(input: {
  id: string;
  isCompanyLevel: boolean;
  expectedExpiryDate: string;
  newExpiryDate: string;
  reason: string;
}): Promise<GuaranteeActionResult> {
  await requirePermission(
    input.isCompanyLevel ? "guarantee:company_manage" : "guarantee:write"
  );

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("extend_guarantee", {
    p_id: input.id,
    p_expected_expiry_date: input.expectedExpiryDate,
    p_new_expiry_date: input.newExpiryDate,
    p_reason: input.reason.trim(),
  });

  if (error) {
    return {
      ok: false,
      code: extractErrorCode(error),
      message: mapRpcErrorToArabic(error),
    };
  }

  revalidateGuaranteePaths(input.id);
  return { ok: true, message: "تم تمديد تاريخ الانتهاء وتسجيله في السجل." };
}

export async function adjustGuaranteeAmountAction(input: {
  id: string;
  isCompanyLevel: boolean;
  newAmountSar: number;
  reason: string;
}): Promise<GuaranteeActionResult> {
  await requirePermission(
    input.isCompanyLevel ? "guarantee:company_manage" : "guarantee:write"
  );

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("adjust_guarantee_amount", {
    p_id: input.id,
    p_new_amount_sar: input.newAmountSar,
    p_reason: input.reason.trim(),
  });

  if (error) {
    return {
      ok: false,
      code: extractErrorCode(error),
      message: mapRpcErrorToArabic(error),
    };
  }

  revalidateGuaranteePaths(input.id);
  return { ok: true, message: "تم تعديل المبلغ وتسجيله في السجل." };
}

export async function releaseGuaranteeAction(input: {
  id: string;
  reason: string;
}): Promise<GuaranteeActionResult> {
  await requirePermission("guarantee:close");

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("release_guarantee", {
    p_id: input.id,
    p_reason: input.reason.trim(),
  });

  if (error) {
    return {
      ok: false,
      code: extractErrorCode(error),
      message: mapRpcErrorToArabic(error),
    };
  }

  revalidateGuaranteePaths(input.id);
  return { ok: true, message: "تم الإفراج عن السجل نهائياً." };
}

export async function claimGuaranteeAction(input: {
  id: string;
  claimedAmountSar: number;
  reason: string;
}): Promise<GuaranteeActionResult> {
  await requirePermission("guarantee:close");

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("claim_guarantee", {
    p_id: input.id,
    p_claimed_amount_sar: input.claimedAmountSar,
    p_reason: input.reason.trim(),
  });

  if (error) {
    return {
      ok: false,
      code: extractErrorCode(error),
      message: mapRpcErrorToArabic(error),
    };
  }

  revalidateGuaranteePaths(input.id);
  return { ok: true, message: "تم تسجيل المطالبة / التسييل نهائياً." };
}

export async function cancelGuaranteeAction(input: {
  id: string;
  reason: string;
}): Promise<GuaranteeActionResult> {
  await requirePermission("guarantee:close");

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("cancel_guarantee", {
    p_id: input.id,
    p_reason: input.reason.trim(),
  });

  if (error) {
    return {
      ok: false,
      code: extractErrorCode(error),
      message: mapRpcErrorToArabic(error),
    };
  }

  revalidateGuaranteePaths(input.id);
  return { ok: true, message: "تم إلغاء السجل نهائياً." };
}
