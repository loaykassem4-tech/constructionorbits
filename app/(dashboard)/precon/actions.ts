"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import type {
  PreconAssumptionType,
  PreconBidOutcome,
  PreconCostType,
  PreconFinishTier,
  PreconStudyStatus,
} from "@/lib/precon-pricing";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface PreconActionResult {
  ok: boolean;
  message: string;
  id?: string;
  projectId?: string;
  alreadyConverted?: boolean;
}

function revalidatePrecon(studyId?: string) {
  revalidatePath("/precon");
  revalidatePath("/");
  if (studyId) {
    revalidatePath(`/precon/${studyId}`);
    revalidatePath(`/print/precon/${studyId}`);
  }
}

export async function createPreconStudyAction(input: {
  projectName: string;
  clientName?: string | null;
  location?: string | null;
  floors?: number | null;
  approxAreaSqm?: number | null;
  approxHeightM?: number | null;
  scopeChecklist: string[];
  finishTier: PreconFinishTier;
  outputLanguage: "ar" | "en" | "bilingual";
  validUntil?: string | null;
}): Promise<PreconActionResult> {
  const auth = await requireActionPermission("precon:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  const projectName = input.projectName.trim();
  if (!projectName) return { ok: false, message: "اسم المشروع مطلوب." };

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("create_precon_study", {
    p_project_name: projectName,
    p_client_id: null,
    p_client_name: input.clientName?.trim() || null,
    p_location: input.location?.trim() || null,
    p_floors: input.floors ?? null,
    p_approx_area_sqm: input.approxAreaSqm ?? null,
    p_approx_height_m: input.approxHeightM ?? null,
    p_scope_checklist: input.scopeChecklist ?? [],
    p_finish_tier: input.finishTier,
    p_output_language: input.outputLanguage,
    p_valid_until: input.validUntil || null,
  });

  if (error) return { ok: false, message: mapRpcErrorToArabic(error.message) };
  const row = data as { id?: string } | null;
  revalidatePrecon(row?.id);
  return { ok: true, message: "تم إنشاء دراسة ما قبل التنفيذ بنجاح.", id: row?.id };
}

export async function updatePreconStudyDetailsAction(input: {
  studyId: string;
  projectName?: string | null;
  clientName?: string | null;
  location?: string | null;
  floors?: number | null;
  approxAreaSqm?: number | null;
  approxHeightM?: number | null;
  scopeChecklist?: string[];
  finishTier?: PreconFinishTier;
  outputLanguage?: "ar" | "en" | "bilingual";
  validUntil?: string | null;
  contingencyPct?: number | null;
  overheadPct?: number | null;
  profitPct?: number | null;
  vatPct?: number | null;
}): Promise<PreconActionResult> {
  const auth = await requireActionPermission("precon:write");
  if (!auth.ok) return { ok: false, message: auth.error };
  if (!isValidUuid(input.studyId)) return { ok: false, message: "معرف الدراسة غير صالح." };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("update_precon_study_details", {
    p_study_id: input.studyId,
    p_project_name: input.projectName?.trim() || null,
    p_client_id: null,
    p_client_name: input.clientName?.trim() || null,
    p_location: input.location?.trim() || null,
    p_floors: input.floors ?? null,
    p_approx_area_sqm: input.approxAreaSqm ?? null,
    p_approx_height_m: input.approxHeightM ?? null,
    p_scope_checklist: input.scopeChecklist ?? null,
    p_finish_tier: input.finishTier ?? null,
    p_output_language: input.outputLanguage ?? null,
    p_valid_until: input.validUntil || null,
    p_contingency_pct: input.contingencyPct ?? null,
    p_overhead_pct: input.overheadPct ?? null,
    p_profit_pct: input.profitPct ?? null,
    p_vat_pct: input.vatPct ?? null,
  });

  if (error) return { ok: false, message: mapRpcErrorToArabic(error.message) };
  revalidatePrecon(input.studyId);
  return { ok: true, message: "تم تحديث بيانات الدراسة وإعادة احتساب التسعير بنجاح." };
}

export async function upsertPreconClarificationAction(input: {
  studyId: string;
  clarificationId?: string | null;
  question: string;
  isBlocking: boolean;
  answer?: string | null;
  status?: "open" | "answered" | "closed" | null;
}): Promise<PreconActionResult> {
  const auth = await requireActionPermission("precon:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("upsert_precon_clarification", {
    p_study_id: input.studyId,
    p_question: input.question.trim(),
    p_is_blocking: input.isBlocking,
    p_clarification_id: input.clarificationId || null,
    p_answer: input.answer?.trim() || null,
    p_status: input.status ?? null,
  });

  if (error) return { ok: false, message: mapRpcErrorToArabic(error.message) };
  revalidatePrecon(input.studyId);
  return { ok: true, message: "تم حفظ الاستفسار بنجاح." };
}

export async function addPreconAssumptionAction(input: {
  studyId: string;
  entryType: PreconAssumptionType;
  description: string;
  impactNotes?: string | null;
}): Promise<PreconActionResult> {
  const auth = await requireActionPermission("precon:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("add_precon_assumption", {
    p_study_id: input.studyId,
    p_entry_type: input.entryType,
    p_description: input.description.trim(),
    p_impact_notes: input.impactNotes?.trim() || null,
  });

  if (error) return { ok: false, message: mapRpcErrorToArabic(error.message) };
  revalidatePrecon(input.studyId);
  return { ok: true, message: "تمت إضافة البند إلى سجل الافتراضات والمخاطر." };
}

export async function upsertPreconCostItemAction(input: {
  studyId: string;
  itemId?: string | null;
  costType: PreconCostType;
  description: string;
  unit: string;
  qty: number;
  unitCostSar?: number | null;
  materialPriceId?: string | null;
  overrideReason?: string | null;
}): Promise<PreconActionResult> {
  const auth = await requireActionPermission("precon:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("upsert_precon_cost_item", {
    p_study_id: input.studyId,
    p_cost_type: input.costType,
    p_description: input.description.trim(),
    p_unit: input.unit.trim(),
    p_qty: input.qty,
    p_unit_cost_sar: input.unitCostSar ?? null,
    p_material_price_id: input.materialPriceId || null,
    p_override_reason: input.overrideReason?.trim() || null,
    p_item_id: input.itemId || null,
    p_sort_order: 0,
  });

  if (error) return { ok: false, message: mapRpcErrorToArabic(error.message) };
  revalidatePrecon(input.studyId);
  return { ok: true, message: "تم حفظ بند التكلفة وإعادة احتساب التسعير." };
}

export async function upsertPreconMethodStatementAction(input: {
  studyId: string;
  statementId?: string | null;
  templateId?: string | null;
  trade: string;
  titleAr: string;
  titleEn?: string | null;
  contentAr: string;
  contentEn?: string | null;
  isAiDraft?: boolean;
}): Promise<PreconActionResult> {
  const auth = await requireActionPermission("precon:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("upsert_precon_method_statement", {
    p_study_id: input.studyId,
    p_trade: input.trade.trim(),
    p_title_ar: input.titleAr.trim(),
    p_content_ar: input.contentAr.trim(),
    p_title_en: input.titleEn?.trim() || null,
    p_content_en: input.contentEn?.trim() || null,
    p_template_id: input.templateId || null,
    p_is_ai_draft: Boolean(input.isAiDraft),
    p_statement_id: input.statementId || null,
  });

  if (error) return { ok: false, message: mapRpcErrorToArabic(error.message) };
  revalidatePrecon(input.studyId);
  return { ok: true, message: "تم حفظ مسودة طريقة التنفيذ." };
}

export async function approvePreconMethodStatementAction(input: {
  studyId: string;
  statementId: string;
}): Promise<PreconActionResult> {
  const auth = await requireActionPermission("precon:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("approve_precon_method_statement", {
    p_statement_id: input.statementId,
  });

  if (error) return { ok: false, message: mapRpcErrorToArabic(error.message) };
  revalidatePrecon(input.studyId);
  return { ok: true, message: "تم اعتماد طريقة التنفيذ بنجاح." };
}

export async function transitionPreconStudyAction(input: {
  studyId: string;
  expectedStatus: PreconStudyStatus;
  nextStatus: PreconStudyStatus;
  reason?: string | null;
}): Promise<PreconActionResult> {
  const neededPerm =
    input.nextStatus === "approved" ? "precon:approve" : "precon:write";
  const auth = await requireActionPermission(neededPerm);
  if (!auth.ok) return { ok: false, message: auth.error };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("transition_precon_study", {
    p_study_id: input.studyId,
    p_expected_status: input.expectedStatus,
    p_next_status: input.nextStatus,
    p_reason: input.reason?.trim() || null,
  });

  if (error) return { ok: false, message: mapRpcErrorToArabic(error.message) };
  revalidatePrecon(input.studyId);
  return { ok: true, message: "تم تحديث مرحلة الدراسة بنجاح." };
}

export async function extendPreconValidityAction(input: {
  studyId: string;
  newValidUntil: string;
  reason: string;
}): Promise<PreconActionResult> {
  const auth = await requireActionPermission("precon:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("extend_precon_validity", {
    p_study_id: input.studyId,
    p_new_valid_until: input.newValidUntil,
    p_reason: input.reason.trim(),
  });

  if (error) return { ok: false, message: mapRpcErrorToArabic(error.message) };
  revalidatePrecon(input.studyId);
  return { ok: true, message: "تم تمديد صلاحية العرض وتوثيقه بنجاح." };
}

export async function recordPreconBidOutcomeAction(input: {
  studyId: string;
  bidOutcome: PreconBidOutcome;
  reason?: string | null;
  competitorPriceSar?: number | null;
}): Promise<PreconActionResult> {
  const auth = await requireActionPermission("precon:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("record_precon_bid_outcome", {
    p_study_id: input.studyId,
    p_bid_outcome: input.bidOutcome,
    p_reason: input.reason?.trim() || null,
    p_competitor_price_sar: input.competitorPriceSar ?? null,
  });

  if (error) return { ok: false, message: mapRpcErrorToArabic(error.message) };
  revalidatePrecon(input.studyId);
  return { ok: true, message: "تم تسجيل نتيجة المنافسة بنجاح." };
}

export async function convertPreconStudyToProjectAction(input: {
  studyId: string;
  projectCode?: string | null;
  clientName?: string | null;
}): Promise<PreconActionResult> {
  const auth = await requireActionPermission("precon:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("convert_precon_study_to_project", {
    p_study_id: input.studyId,
    p_project_code: input.projectCode?.trim() || null,
    p_client_id: null,
    p_client_name: input.clientName?.trim() || null,
  });

  if (error) return { ok: false, message: mapRpcErrorToArabic(error.message) };
  const payload = data as {
    project_id?: string;
    already_converted?: boolean;
  } | null;

  revalidatePrecon(input.studyId);
  revalidatePath("/projects");
  return {
    ok: true,
    message: payload?.already_converted
      ? "هذه الدراسة محوّلة مسبقاً إلى مشروع نشط."
      : "تم تحويل الدراسة إلى مشروع نشط بجدول كميات فارغ بنجاح.",
    projectId: payload?.project_id,
    alreadyConverted: Boolean(payload?.already_converted),
  };
}
