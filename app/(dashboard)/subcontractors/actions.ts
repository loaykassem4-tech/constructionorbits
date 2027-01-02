"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { parseNonNegativeNumber } from "@/lib/number-input";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import type {
  SubcontractorClassificationStatus,
  SubcontractorEvaluationPeriodType,
  SubcontractorQuoteStatus,
} from "@/lib/subcontracts";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface SubcontractorActionResult {
  ok: boolean;
  message: string;
}

export async function createSubcontractorAction(input: {
  nameAr: string;
  nameEn?: string | null;
  crNumber?: string | null;
  vatNumber?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  notes?: string | null;
}): Promise<SubcontractorActionResult> {
  const auth = await requireActionPermission("subcontractors:manage");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  const nameAr = (input.nameAr ?? "").trim();
  if (!nameAr) {
    return { ok: false, message: "اسم المقاول بالعربية مطلوب." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("create_subcontractor", {
    p_name_ar: nameAr,
    p_name_en: input.nameEn?.trim() || null,
    p_cr_number: input.crNumber?.trim() || null,
    p_vat_number: input.vatNumber?.trim() || null,
    p_contact_name: input.contactName?.trim() || null,
    p_contact_phone: input.contactPhone?.trim() || null,
    p_contact_email: input.contactEmail?.trim() || null,
    p_notes: input.notes?.trim() || null,
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath("/subcontractors");
  revalidatePath("/subcontracts");
  return { ok: true, message: "تمت إضافة مقاول الباطن بنجاح." };
}

export async function updateSubcontractorAction(input: {
  subcontractorId: string;
  nameAr: string;
  nameEn?: string | null;
  crNumber?: string | null;
  vatNumber?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  notes?: string | null;
  isActive: boolean;
}): Promise<SubcontractorActionResult> {
  const auth = await requireActionPermission("subcontractors:manage");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(input.subcontractorId)) {
    return { ok: false, message: "معرف المقاول غير صالح." };
  }

  const nameAr = (input.nameAr ?? "").trim();
  if (!nameAr) {
    return { ok: false, message: "اسم المقاول بالعربية مطلوب." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("update_subcontractor", {
    p_subcontractor_id: input.subcontractorId,
    p_name_ar: nameAr,
    p_name_en: input.nameEn?.trim() || null,
    p_cr_number: input.crNumber?.trim() || null,
    p_vat_number: input.vatNumber?.trim() || null,
    p_contact_name: input.contactName?.trim() || null,
    p_contact_phone: input.contactPhone?.trim() || null,
    p_contact_email: input.contactEmail?.trim() || null,
    p_notes: input.notes?.trim() || null,
    p_is_active: input.isActive,
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath("/subcontractors");
  revalidatePath("/subcontracts");
  return { ok: true, message: "تم تحديث بيانات مقاول الباطن بنجاح." };
}

export async function linkSubcontractorContractAction(input: {
  contractId: string;
  subcontractorId: string | null;
  reason?: string | null;
}): Promise<SubcontractorActionResult> {
  const auth = await requireActionPermission("subcontractors:manage");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(input.contractId)) {
    return { ok: false, message: "معرف عقد الباطن غير صالح." };
  }
  if (input.subcontractorId !== null && !isValidUuid(input.subcontractorId)) {
    return { ok: false, message: "معرف المقاول غير صالح." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("link_subcontractor_contract", {
    p_contract_id: input.contractId,
    p_subcontractor_id: input.subcontractorId,
    p_reason: input.reason?.trim() || null,
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath("/subcontractors");
  revalidatePath("/subcontracts");
  revalidatePath(`/subcontracts/${input.contractId}`);
  return {
    ok: true,
    message: input.subcontractorId
      ? "تم ربط العقد بالمقاول يدوياً وتوثيقه في سجل التدقيق."
      : "تم فك ربط العقد وتوثيقه في سجل التدقيق.",
  };
}

// ============================================================================
// Phase 1B: Classification Actions
// ============================================================================

export async function updateSubcontractorClassificationAction(input: {
  subcontractorId: string;
  classificationStatus: SubcontractorClassificationStatus;
  notes?: string | null;
}): Promise<SubcontractorActionResult> {
  const auth = await requireActionPermission("subcontractors:manage");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(input.subcontractorId)) {
    return { ok: false, message: "معرف المقاول غير صالح." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("update_subcontractor_classification", {
    p_subcontractor_id: input.subcontractorId,
    p_classification_status: input.classificationStatus,
    p_notes: input.notes?.trim() || null,
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath("/subcontractors");
  revalidatePath("/subcontracts");
  return { ok: true, message: "تم تحديث تصنيف المقاول وتوثيقه في سجل التدقيق." };
}

// ============================================================================
// Phase 1B: Performance Evaluation Actions
// ============================================================================

function parseEvaluationScores(scores: {
  qualityScore: string | number;
  scheduleScore: string | number;
  hseScore: string | number;
  cooperationScore: string | number;
  billingAccuracyScore: string | number;
}) {
  const fields = [
    { raw: scores.qualityScore, label: "الجودة الفنية" },
    { raw: scores.scheduleScore, label: "الالتزام بالجدول الزمني" },
    { raw: scores.hseScore, label: "السلامة المهنية ونظافة الموقع" },
    { raw: scores.cooperationScore, label: "التعاون ومعالجة الملاحظات" },
    { raw: scores.billingAccuracyScore, label: "دقة المستخلصات والالتزام بالتسعير" },
  ];

  const parsed: number[] = [];
  for (const f of fields) {
    const res = parseNonNegativeNumber(f.raw, {
      fieldLabel: f.label,
      integer: true,
      max: 5,
      strictlyPositive: true,
    });
    if (!res.ok) {
      return { ok: false as const, error: res.error };
    }
    parsed.push(res.value);
  }

  return {
    ok: true as const,
    values: {
      qualityScore: parsed[0],
      scheduleScore: parsed[1],
      hseScore: parsed[2],
      cooperationScore: parsed[3],
      billingAccuracyScore: parsed[4],
    },
  };
}

export async function createSubcontractorEvaluationAction(input: {
  subcontractorId: string;
  projectId?: string | null;
  contractId?: string | null;
  periodType: SubcontractorEvaluationPeriodType;
  periodStart: string;
  periodEnd: string;
  qualityScore: string | number;
  scheduleScore: string | number;
  hseScore: string | number;
  cooperationScore: string | number;
  billingAccuracyScore: string | number;
  strengths?: string | null;
  weaknesses?: string | null;
  notes?: string | null;
}): Promise<SubcontractorActionResult> {
  const auth = await requireActionPermission("subcontract:write");
  if (!auth.ok) {
    const financeAuth = await requireActionPermission("subcontractors:manage");
    if (!financeAuth.ok) {
      return { ok: false, message: auth.error };
    }
  }

  if (!isValidUuid(input.subcontractorId)) {
    return { ok: false, message: "معرف المقاول غير صالح." };
  }
  if (input.projectId && !isValidUuid(input.projectId)) {
    return { ok: false, message: "معرف المشروع غير صالح." };
  }
  if (input.contractId && !isValidUuid(input.contractId)) {
    return { ok: false, message: "معرف العقد غير صالح." };
  }

  const scores = parseEvaluationScores(input);
  if (!scores.ok) {
    return { ok: false, message: scores.error };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("create_subcontractor_evaluation", {
    p_subcontractor_id: input.subcontractorId,
    p_project_id: input.projectId || null,
    p_contract_id: input.contractId || null,
    p_period_type: input.periodType,
    p_period_start: input.periodStart,
    p_period_end: input.periodEnd,
    p_quality_score: scores.values.qualityScore,
    p_schedule_score: scores.values.scheduleScore,
    p_hse_score: scores.values.hseScore,
    p_cooperation_score: scores.values.cooperationScore,
    p_billing_accuracy_score: scores.values.billingAccuracyScore,
    p_strengths: input.strengths?.trim() || null,
    p_weaknesses: input.weaknesses?.trim() || null,
    p_notes: input.notes?.trim() || null,
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath("/subcontractors");
  return { ok: true, message: "تم إنشاء مسودة تقييم المقاول بنجاح." };
}

export async function updateSubcontractorEvaluationDraftAction(input: {
  evaluationId: string;
  expectedStatus: string;
  projectId?: string | null;
  contractId?: string | null;
  periodType: SubcontractorEvaluationPeriodType;
  periodStart: string;
  periodEnd: string;
  qualityScore: string | number;
  scheduleScore: string | number;
  hseScore: string | number;
  cooperationScore: string | number;
  billingAccuracyScore: string | number;
  strengths?: string | null;
  weaknesses?: string | null;
  notes?: string | null;
}): Promise<SubcontractorActionResult> {
  const auth = await requireActionPermission("subcontract:write");
  if (!auth.ok) {
    const financeAuth = await requireActionPermission("subcontractors:manage");
    if (!financeAuth.ok) {
      return { ok: false, message: auth.error };
    }
  }

  if (!isValidUuid(input.evaluationId)) {
    return { ok: false, message: "معرف التقييم غير صالح." };
  }

  const scores = parseEvaluationScores(input);
  if (!scores.ok) {
    return { ok: false, message: scores.error };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("update_subcontractor_evaluation_draft", {
    p_evaluation_id: input.evaluationId,
    p_expected_status: input.expectedStatus,
    p_project_id: input.projectId || null,
    p_contract_id: input.contractId || null,
    p_period_type: input.periodType,
    p_period_start: input.periodStart,
    p_period_end: input.periodEnd,
    p_quality_score: scores.values.qualityScore,
    p_schedule_score: scores.values.scheduleScore,
    p_hse_score: scores.values.hseScore,
    p_cooperation_score: scores.values.cooperationScore,
    p_billing_accuracy_score: scores.values.billingAccuracyScore,
    p_strengths: input.strengths?.trim() || null,
    p_weaknesses: input.weaknesses?.trim() || null,
    p_notes: input.notes?.trim() || null,
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath("/subcontractors");
  return { ok: true, message: "تم تحديث مسودة التقييم بنجاح." };
}

export async function deleteSubcontractorEvaluationDraftAction(input: {
  evaluationId: string;
  expectedStatus?: string;
}): Promise<SubcontractorActionResult> {
  const auth = await requireActionPermission("subcontract:write");
  if (!auth.ok) {
    const financeAuth = await requireActionPermission("subcontractors:manage");
    if (!financeAuth.ok) {
      return { ok: false, message: auth.error };
    }
  }

  if (!isValidUuid(input.evaluationId)) {
    return { ok: false, message: "معرف التقييم غير صالح." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("delete_subcontractor_evaluation_draft", {
    p_evaluation_id: input.evaluationId,
    p_expected_status: input.expectedStatus ?? "draft",
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath("/subcontractors");
  return { ok: true, message: "تم حذف مسودة التقييم." };
}

export async function submitSubcontractorEvaluationAction(input: {
  evaluationId: string;
  expectedStatus?: string;
}): Promise<SubcontractorActionResult> {
  const auth = await requireActionPermission("subcontract:write");
  if (!auth.ok) {
    const financeAuth = await requireActionPermission("subcontractors:manage");
    if (!financeAuth.ok) {
      return { ok: false, message: auth.error };
    }
  }

  if (!isValidUuid(input.evaluationId)) {
    return { ok: false, message: "معرف التقييم غير صالح." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("submit_subcontractor_evaluation", {
    p_evaluation_id: input.evaluationId,
    p_expected_status: input.expectedStatus ?? "draft",
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath("/subcontractors");
  return { ok: true, message: "تم إرسال التقييم للاعتماد." };
}

export async function approveSubcontractorEvaluationAction(input: {
  evaluationId: string;
  expectedStatus?: string;
}): Promise<SubcontractorActionResult> {
  const auth = await requireActionPermission("subcontract:approve");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(input.evaluationId)) {
    return { ok: false, message: "معرف التقييم غير صالح." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("approve_subcontractor_evaluation", {
    p_evaluation_id: input.evaluationId,
    p_expected_status: input.expectedStatus ?? "submitted",
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath("/subcontractors");
  return { ok: true, message: "تم اعتماد تقييم المقاول وتحديث بطاقة الأداء." };
}

export async function rejectSubcontractorEvaluationAction(input: {
  evaluationId: string;
  expectedStatus?: string;
  reason: string;
}): Promise<SubcontractorActionResult> {
  const auth = await requireActionPermission("subcontract:approve");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(input.evaluationId)) {
    return { ok: false, message: "معرف التقييم غير صالح." };
  }

  const reason = (input.reason ?? "").trim();
  if (!reason) {
    return { ok: false, message: "يرجى إدخال سبب رفض التقييم." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("reject_subcontractor_evaluation", {
    p_evaluation_id: input.evaluationId,
    p_expected_status: input.expectedStatus ?? "submitted",
    p_reason: reason,
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath("/subcontractors");
  return { ok: true, message: "تم رفض التقييم مع توثيق السبب." };
}

// ============================================================================
// Phase 1B: Subcontractor Quotes Actions
// ============================================================================

export async function createSubcontractorQuoteAction(input: {
  subcontractorId: string;
  projectId?: string | null;
  discipline: string;
  itemDescription: string;
  unit: string;
  unitRateSar: string | number;
  quoteDate: string;
  validUntil?: string | null;
  advancePct?: string | number;
  retentionPct?: string | number;
  paymentTermsDays?: string | number | null;
  quoteRef?: string | null;
  notes?: string | null;
  status?: Exclude<SubcontractorQuoteStatus, "archived">;
}): Promise<SubcontractorActionResult> {
  const auth = await requireActionPermission("subcontract:read");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(input.subcontractorId)) {
    return { ok: false, message: "معرف المقاول غير صالح." };
  }
  if (input.projectId && !isValidUuid(input.projectId)) {
    return { ok: false, message: "معرف المشروع غير صالح." };
  }

  const rateRes = parseNonNegativeNumber(input.unitRateSar, {
    fieldLabel: "فئة السعر (صافي قبل الضريبة)",
    strictlyPositive: true,
  });
  if (!rateRes.ok) {
    return { ok: false, message: rateRes.error };
  }

  const advRes = parseNonNegativeNumber(input.advancePct ?? 0, {
    fieldLabel: "نسبة الدفعة المقدمة",
    allowEmptyAsZero: true,
    max: 50,
  });
  if (!advRes.ok) {
    return { ok: false, message: advRes.error };
  }

  const retRes = parseNonNegativeNumber(input.retentionPct ?? 0, {
    fieldLabel: "نسبة الضمان",
    allowEmptyAsZero: true,
    max: 20,
  });
  if (!retRes.ok) {
    return { ok: false, message: retRes.error };
  }

  let paymentTermsDays: number | null = null;
  if (
    input.paymentTermsDays !== undefined &&
    input.paymentTermsDays !== null &&
    String(input.paymentTermsDays).trim() !== ""
  ) {
    const termsRes = parseNonNegativeNumber(input.paymentTermsDays, {
      fieldLabel: "مدة السداد (أيام)",
      integer: true,
    });
    if (!termsRes.ok) {
      return { ok: false, message: termsRes.error };
    }
    paymentTermsDays = termsRes.value;
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("create_subcontractor_quote", {
    p_subcontractor_id: input.subcontractorId,
    p_project_id: input.projectId || null,
    p_discipline: input.discipline.trim(),
    p_item_description: input.itemDescription.trim(),
    p_unit: input.unit.trim(),
    p_unit_rate_sar: rateRes.value,
    p_quote_date: input.quoteDate,
    p_valid_until: input.validUntil || null,
    p_advance_pct: advRes.value,
    p_retention_pct: retRes.value,
    p_payment_terms_days: paymentTermsDays,
    p_quote_ref: input.quoteRef?.trim() || null,
    p_notes: input.notes?.trim() || null,
    p_status: input.status ?? "active",
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath("/subcontractors");
  return { ok: true, message: "تم تسجيل عرض السعر بنجاح." };
}

export async function updateSubcontractorQuoteAction(input: {
  quoteId: string;
  projectId?: string | null;
  discipline: string;
  itemDescription: string;
  unit: string;
  unitRateSar: string | number;
  quoteDate: string;
  validUntil?: string | null;
  advancePct?: string | number;
  retentionPct?: string | number;
  paymentTermsDays?: string | number | null;
  quoteRef?: string | null;
  notes?: string | null;
  status?: Exclude<SubcontractorQuoteStatus, "archived">;
}): Promise<SubcontractorActionResult> {
  const auth = await requireActionPermission("subcontract:read");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(input.quoteId)) {
    return { ok: false, message: "معرف عرض السعر غير صالح." };
  }

  const rateRes = parseNonNegativeNumber(input.unitRateSar, {
    fieldLabel: "فئة السعر (صافي قبل الضريبة)",
    strictlyPositive: true,
  });
  if (!rateRes.ok) {
    return { ok: false, message: rateRes.error };
  }

  const advRes = parseNonNegativeNumber(input.advancePct ?? 0, {
    fieldLabel: "نسبة الدفعة المقدمة",
    allowEmptyAsZero: true,
    max: 50,
  });
  if (!advRes.ok) {
    return { ok: false, message: advRes.error };
  }

  const retRes = parseNonNegativeNumber(input.retentionPct ?? 0, {
    fieldLabel: "نسبة الضمان",
    allowEmptyAsZero: true,
    max: 20,
  });
  if (!retRes.ok) {
    return { ok: false, message: retRes.error };
  }

  let paymentTermsDays: number | null = null;
  if (
    input.paymentTermsDays !== undefined &&
    input.paymentTermsDays !== null &&
    String(input.paymentTermsDays).trim() !== ""
  ) {
    const termsRes = parseNonNegativeNumber(input.paymentTermsDays, {
      fieldLabel: "مدة السداد (أيام)",
      integer: true,
    });
    if (!termsRes.ok) {
      return { ok: false, message: termsRes.error };
    }
    paymentTermsDays = termsRes.value;
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("update_subcontractor_quote", {
    p_quote_id: input.quoteId,
    p_project_id: input.projectId || null,
    p_discipline: input.discipline.trim(),
    p_item_description: input.itemDescription.trim(),
    p_unit: input.unit.trim(),
    p_unit_rate_sar: rateRes.value,
    p_quote_date: input.quoteDate,
    p_valid_until: input.validUntil || null,
    p_advance_pct: advRes.value,
    p_retention_pct: retRes.value,
    p_payment_terms_days: paymentTermsDays,
    p_quote_ref: input.quoteRef?.trim() || null,
    p_notes: input.notes?.trim() || null,
    p_status: input.status ?? "active",
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath("/subcontractors");
  return { ok: true, message: "تم تحديث عرض السعر بنجاح." };
}

export async function archiveSubcontractorQuoteAction(input: {
  quoteId: string;
  reason?: string | null;
}): Promise<SubcontractorActionResult> {
  const auth = await requireActionPermission("subcontract:read");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(input.quoteId)) {
    return { ok: false, message: "معرف عرض السعر غير صالح." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("archive_subcontractor_quote", {
    p_quote_id: input.quoteId,
    p_reason: input.reason?.trim() || null,
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath("/subcontractors");
  return { ok: true, message: "تمت أرشفة عرض السعر." };
}
