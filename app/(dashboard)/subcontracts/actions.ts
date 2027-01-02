"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import {
  isManualDuplicateRpcError,
  isStaleStateRpcError,
} from "@/lib/procurement-3way";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import type { SubcontractorDeductionType } from "@/lib/subcontracts";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface SubcontractActionResult {
  ok: boolean;
  message: string;
  code?: "STALE_STATE" | "MANUAL_DUPLICATE_SUSPECTED";
  id?: string;
}

function handleRpcError(
  error: { message?: string; code?: string },
  detectDuplicate = false
): SubcontractActionResult {
  if (isStaleStateRpcError(error)) {
    return {
      ok: false,
      code: "STALE_STATE",
      message: mapRpcErrorToArabic(error),
    };
  }
  if (detectDuplicate && isManualDuplicateRpcError(error.message)) {
    return {
      ok: false,
      code: "MANUAL_DUPLICATE_SUSPECTED",
      message: mapRpcErrorToArabic(error),
    };
  }
  return { ok: false, message: mapRpcErrorToArabic(error) };
}

export async function createSubcontractorContractAction(input: {
  projectId: string;
  subcontractorId?: string | null;
  subcontractorName: string;
  subcontractorVatNo?: string | null;
  tradeSpecialty?: string | null;
  advancePct: number;
  retentionPct: number;
  vatPct: number;
  cutoffDate?: string | null;
  notes?: string | null;
  lines: Array<{
    boq_line_uid: string;
    description: string;
    unit: string;
    contract_qty: number;
    unit_rate_sar: number;
  }>;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.projectId)) {
    return { ok: false, message: "معرف المشروع غير صالح." };
  }
  const subcontractorId = input.subcontractorId?.trim() || null;
  if (subcontractorId && !isValidUuid(subcontractorId)) {
    return { ok: false, message: "معرف المقاول المختار من الدليل غير صالح." };
  }
  if (!input.subcontractorName.trim() && !subcontractorId) {
    return { ok: false, message: "اسم مقاول الباطن مطلوب." };
  }
  if (input.vatPct > 0 && !input.subcontractorVatNo?.trim()) {
    return {
      ok: false,
      message: "الرقم الضريبي مطلوب عند تطبيق ضريبة قيمة مضافة 15%.",
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("create_subcontractor_contract", {
      p_project_id: input.projectId,
      p_subcontractor_name: input.subcontractorName.trim(),
      p_subcontractor_vat_no: input.subcontractorVatNo?.trim() || null,
      p_trade_specialty: input.tradeSpecialty?.trim() || null,
      p_advance_pct: input.advancePct,
      p_retention_pct: input.retentionPct,
      p_vat_pct: input.vatPct,
      p_lines: input.lines,
      p_cutoff_date: input.cutoffDate?.trim() || null,
      p_notes: input.notes?.trim() || null,
      p_subcontractor_id: subcontractorId,
    });
    if (error) return handleRpcError(error);
    const row = data as { id?: string } | null;
    revalidatePath("/subcontracts");
    revalidatePath("/subcontractors");
    return {
      ok: true,
      message: "تم إنشاء مسودة عقد مقاول الباطن بنجاح.",
      id: typeof row?.id === "string" ? row.id : undefined,
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function updateSubcontractorContractDraftAction(input: {
  contractId: string;
  expectedStatus: string;
  subcontractorId?: string | null;
  subcontractorName: string;
  subcontractorVatNo?: string | null;
  tradeSpecialty?: string | null;
  advancePct: number;
  retentionPct: number;
  vatPct: number;
  cutoffDate?: string | null;
  notes?: string | null;
  lines: Array<{
    boq_line_uid: string;
    description: string;
    unit: string;
    contract_qty: number;
    unit_rate_sar: number;
  }>;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.contractId)) {
    return { ok: false, message: "معرف العقد غير صالح." };
  }
  const subcontractorId = input.subcontractorId?.trim() || null;
  if (subcontractorId && !isValidUuid(subcontractorId)) {
    return { ok: false, message: "معرف المقاول المختار من الدليل غير صالح." };
  }
  if (!input.subcontractorName.trim() && !subcontractorId) {
    return { ok: false, message: "اسم مقاول الباطن مطلوب." };
  }
  if (input.vatPct > 0 && !input.subcontractorVatNo?.trim()) {
    return {
      ok: false,
      message: "الرقم الضريبي مطلوب عند تطبيق ضريبة قيمة مضافة 15%.",
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(
      "update_subcontractor_contract_draft",
      {
        p_contract_id: input.contractId,
        p_expected_status: input.expectedStatus,
        p_subcontractor_name: input.subcontractorName.trim(),
        p_subcontractor_vat_no: input.subcontractorVatNo?.trim() || null,
        p_trade_specialty: input.tradeSpecialty?.trim() || null,
        p_advance_pct: input.advancePct,
        p_retention_pct: input.retentionPct,
        p_vat_pct: input.vatPct,
        p_lines: input.lines,
        p_cutoff_date: input.cutoffDate?.trim() || null,
        p_notes: input.notes?.trim() || null,
        p_subcontractor_id: subcontractorId,
      }
    );
    if (error) return handleRpcError(error);
    const row = data as { id?: string } | null;
    revalidatePath("/subcontracts");
    revalidatePath("/subcontractors");
    revalidatePath(`/subcontracts/${input.contractId}`);
    return {
      ok: true,
      message: "تم تحديث مسودة عقد مقاول الباطن بنجاح.",
      id: typeof row?.id === "string" ? row.id : input.contractId,
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function deleteSubcontractorContractDraftAction(input: {
  contractId: string;
  expectedStatus: string;
  reason?: string | null;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.contractId)) {
    return { ok: false, message: "معرف العقد غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc(
      "cancel_or_delete_subcontractor_contract_draft",
      {
        p_contract_id: input.contractId,
        p_expected_status: input.expectedStatus,
        p_reason: input.reason?.trim() || null,
      }
    );
    if (error) return handleRpcError(error);
    revalidatePath("/subcontracts");
    revalidatePath("/subcontractors");
    revalidatePath(`/subcontracts/${input.contractId}`);
    return {
      ok: true,
      message: "تم حذف مسودة عقد مقاول الباطن بنجاح.",
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function submitSubcontractorContractAction(input: {
  contractId: string;
  expectedStatus: string;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:write");
  if (!auth.ok) return { ok: false, message: auth.error };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("submit_subcontractor_contract", {
      p_contract_id: input.contractId,
      p_expected_status: input.expectedStatus,
    });
    if (error) return handleRpcError(error);
    revalidatePath("/subcontracts");
    revalidatePath(`/subcontracts/${input.contractId}`);
    return { ok: true, message: "تم إرسال العقد للاعتماد بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function approveSubcontractorContractAction(input: {
  contractId: string;
  expectedStatus: string;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:approve");
  if (!auth.ok) return { ok: false, message: auth.error };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("approve_subcontractor_contract", {
      p_contract_id: input.contractId,
      p_expected_status: input.expectedStatus,
    });
    if (error) return handleRpcError(error);
    revalidatePath("/subcontracts");
    revalidatePath(`/subcontracts/${input.contractId}`);
    return { ok: true, message: "تم اعتماد وتفعيل عقد مقاول الباطن بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function setSubcontractOpeningBalancesAction(input: {
  contractId: string;
  cutoffDate: string;
  openingAdvancePaidSar: number;
  openingAdvanceRecoveredSar: number;
  openingRetentionHeldSar: number;
  lineOpenings: Array<{
    contract_line_id: string;
    opening_certified_qty: number;
  }>;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:write");
  if (!auth.ok) return { ok: false, message: auth.error };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("set_subcontract_opening_balances", {
      p_contract_id: input.contractId,
      p_cutoff_date: input.cutoffDate,
      p_opening_advance_paid_sar: input.openingAdvancePaidSar,
      p_opening_advance_recovered_sar: input.openingAdvanceRecoveredSar,
      p_opening_retention_held_sar: input.openingRetentionHeldSar,
      p_line_openings: input.lineOpenings,
    });
    if (error) return handleRpcError(error);
    revalidatePath(`/subcontracts/${input.contractId}`);
    return { ok: true, message: "تم حفظ مسودة الأرصدة الافتتاحية بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function approveSubcontractOpeningBalancesAction(input: {
  contractId: string;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:opening_approve");
  if (!auth.ok) return { ok: false, message: auth.error };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("approve_subcontract_opening_balances", {
      p_contract_id: input.contractId,
    });
    if (error) return handleRpcError(error);
    revalidatePath(`/subcontracts/${input.contractId}`);
    return { ok: true, message: "تم اعتماد وقفل الأرصدة الافتتاحية بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function recordSubcontractorAdvanceAction(input: {
  contractId: string;
  advanceDate: string;
  amountExVatSar: number;
  vendorTaxInvoiceNo?: string | null;
  notes?: string | null;
  idempotencyKey?: string | null;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:finance");
  if (!auth.ok) return { ok: false, message: auth.error };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("record_subcontractor_advance", {
      p_contract_id: input.contractId,
      p_advance_date: input.advanceDate,
      p_amount_ex_vat_sar: input.amountExVatSar,
      p_vendor_tax_invoice_no: input.vendorTaxInvoiceNo?.trim() || null,
      p_notes: input.notes?.trim() || null,
      p_idempotency_key: input.idempotencyKey || null,
    });
    if (error) return handleRpcError(error);
    revalidatePath(`/subcontracts/${input.contractId}`);
    return { ok: true, message: "تم تسجيل الدفعة المقدمة بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function releaseSubcontractorRetentionAction(input: {
  contractId: string;
  amountSar: number;
  releaseDate: string;
  reason: string;
  paymentRef?: string | null;
  idempotencyKey?: string | null;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:finance");
  if (!auth.ok) return { ok: false, message: auth.error };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("release_subcontractor_retention", {
      p_contract_id: input.contractId,
      p_amount_sar: input.amountSar,
      p_release_date: input.releaseDate,
      p_reason: input.reason.trim(),
      p_payment_ref: input.paymentRef?.trim() || null,
      p_idempotency_key: input.idempotencyKey || null,
    });
    if (error) return handleRpcError(error);
    revalidatePath(`/subcontracts/${input.contractId}`);
    return { ok: true, message: "تم صرف ضمان حسن التنفيذ بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function createSubcontractVariationAction(input: {
  contractId: string;
  reason: string;
  clientVoId?: string | null;
  lines: Array<
    | { contract_line_id: string; qty_delta: number }
    | {
        boq_line_uid: string;
        description: string;
        unit: string;
        qty_delta: number;
        unit_rate_sar: number;
      }
  >;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:write");
  if (!auth.ok) return { ok: false, message: auth.error };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("create_subcontract_variation", {
      p_contract_id: input.contractId,
      p_reason: input.reason.trim(),
      p_lines: input.lines,
      p_client_vo_id: input.clientVoId || null,
    });
    if (error) return handleRpcError(error);
    const row = data as { id?: string } | null;
    revalidatePath(`/subcontracts/${input.contractId}`);
    return {
      ok: true,
      message: "تم إنشاء مسودة أمر التغيير بنجاح.",
      id: typeof row?.id === "string" ? row.id : undefined,
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function submitSubcontractVariationAction(input: {
  contractId: string;
  variationId: string;
  expectedStatus: string;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:write");
  if (!auth.ok) return { ok: false, message: auth.error };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("submit_subcontract_variation", {
      p_variation_id: input.variationId,
      p_expected_status: input.expectedStatus,
    });
    if (error) return handleRpcError(error);
    revalidatePath(`/subcontracts/${input.contractId}`);
    return { ok: true, message: "تم إرسال أمر التغيير للاعتماد." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function approveSubcontractVariationAction(input: {
  contractId: string;
  variationId: string;
  expectedStatus: string;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:approve");
  if (!auth.ok) return { ok: false, message: auth.error };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("approve_subcontract_variation", {
      p_variation_id: input.variationId,
      p_expected_status: input.expectedStatus,
    });
    if (error) return handleRpcError(error);
    revalidatePath(`/subcontracts/${input.contractId}`);
    return { ok: true, message: "تم اعتماد أمر التغيير بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function createSubcontractorIpcAction(input: {
  contractId: string;
  periodFrom: string;
  periodTo: string;
  vendorTaxInvoiceNo?: string | null;
  vendorTaxInvoiceDate?: string | null;
  lines: Array<{
    contract_line_id: string;
    cumulative_qty: number;
    reduction_reason?: string | null;
  }>;
  deductions: Array<{
    deduction_type: SubcontractorDeductionType;
    amount_sar: number;
    reason: string;
    reduces_cost: boolean;
  }>;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:write");
  if (!auth.ok) return { ok: false, message: auth.error };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("create_subcontractor_ipc", {
      p_contract_id: input.contractId,
      p_period_from: input.periodFrom,
      p_period_to: input.periodTo,
      p_lines: input.lines,
      p_deductions: input.deductions,
      p_vendor_tax_invoice_no: input.vendorTaxInvoiceNo?.trim() || null,
      p_vendor_tax_invoice_date: input.vendorTaxInvoiceDate?.trim() || null,
    });
    if (error) return handleRpcError(error);
    const row = data as { id?: string } | null;
    revalidatePath(`/subcontracts/${input.contractId}`);
    return {
      ok: true,
      message: "تم إنشاء مسودة المستخلص بنجاح.",
      id: typeof row?.id === "string" ? row.id : undefined,
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function submitSubcontractorIpcAction(input: {
  contractId: string;
  ipcId: string;
  expectedStatus: string;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:write");
  if (!auth.ok) return { ok: false, message: auth.error };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("submit_subcontractor_ipc", {
      p_ipc_id: input.ipcId,
      p_expected_status: input.expectedStatus,
    });
    if (error) return handleRpcError(error);
    revalidatePath(`/subcontracts/${input.contractId}`);
    revalidatePath(`/subcontracts/${input.contractId}/ipcs/${input.ipcId}`);
    return { ok: true, message: "تم تقديم المستخلص للاعتماد بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function approveSubcontractorIpcAction(input: {
  contractId: string;
  ipcId: string;
  expectedStatus: string;
  duplicateAckReason?: string | null;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:approve");
  if (!auth.ok) return { ok: false, message: auth.error };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("approve_subcontractor_ipc", {
      p_ipc_id: input.ipcId,
      p_expected_status: input.expectedStatus,
      p_duplicate_ack_reason: input.duplicateAckReason?.trim() || null,
    });
    if (error) return handleRpcError(error, true);
    revalidatePath(`/subcontracts/${input.contractId}`);
    revalidatePath(`/subcontracts/${input.contractId}/ipcs/${input.ipcId}`);
    revalidatePath("/projects");
    return {
      ok: true,
      message: "تم اعتماد المستخلص وترحيل التكاليف الفعلية بنجاح.",
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function rejectSubcontractorIpcAction(input: {
  contractId: string;
  ipcId: string;
  expectedStatus: string;
  reason: string;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:approve");
  if (!auth.ok) return { ok: false, message: auth.error };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("reject_subcontractor_ipc", {
      p_ipc_id: input.ipcId,
      p_expected_status: input.expectedStatus,
      p_reason: input.reason.trim(),
    });
    if (error) return handleRpcError(error);
    revalidatePath(`/subcontracts/${input.contractId}`);
    revalidatePath(`/subcontracts/${input.contractId}/ipcs/${input.ipcId}`);
    return { ok: true, message: "تم رفض المستخلص." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function markSubcontractorIpcPaidAction(input: {
  contractId: string;
  ipcId: string;
  expectedStatus: string;
  paidDate: string;
  paymentRef: string;
  vendorTaxInvoiceNo?: string | null;
  vendorTaxInvoiceDate?: string | null;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:finance");
  if (!auth.ok) return { ok: false, message: auth.error };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("mark_subcontractor_ipc_paid", {
      p_ipc_id: input.ipcId,
      p_expected_status: input.expectedStatus,
      p_paid_date: input.paidDate,
      p_payment_ref: input.paymentRef.trim(),
      p_vendor_tax_invoice_no: input.vendorTaxInvoiceNo?.trim() || null,
      p_vendor_tax_invoice_date: input.vendorTaxInvoiceDate?.trim() || null,
    });
    if (error) return handleRpcError(error);
    revalidatePath(`/subcontracts/${input.contractId}`);
    revalidatePath(`/subcontracts/${input.contractId}/ipcs/${input.ipcId}`);
    return { ok: true, message: "تم تسجيل سداد المستخلص بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function voidSubcontractorIpcAction(input: {
  contractId: string;
  ipcId: string;
  expectedStatus: string;
  reason: string;
}): Promise<SubcontractActionResult> {
  const auth = await requireActionPermission("subcontract:approve");
  if (!auth.ok) return { ok: false, message: auth.error };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("void_subcontractor_ipc", {
      p_ipc_id: input.ipcId,
      p_expected_status: input.expectedStatus,
      p_reason: input.reason.trim(),
    });
    if (error) return handleRpcError(error);
    revalidatePath(`/subcontracts/${input.contractId}`);
    revalidatePath(`/subcontracts/${input.contractId}/ipcs/${input.ipcId}`);
    revalidatePath("/projects");
    return {
      ok: true,
      message: "تم إلغاء المستخلص وعكس قيود التكاليف الفعلية بنجاح.",
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}
