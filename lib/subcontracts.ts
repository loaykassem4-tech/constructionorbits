import type { Locale } from "./i18n";

export type SubcontractStatus =
  | "draft"
  | "submitted"
  | "active"
  | "completed"
  | "terminated";

export type OpeningBalanceStatus = "none" | "draft" | "approved";

export type SubcontractVariationStatus =
  | "draft"
  | "submitted"
  | "approved"
  | "rejected";

export type SubcontractorIpcStatus =
  | "draft"
  | "submitted"
  | "approved"
  | "paid"
  | "rejected"
  | "voided";

export type SubcontractorDeductionType =
  | "price_reduction"
  | "contra_charge"
  | "penalty"
  | "other";

export interface SubcontractorContractRow {
  id: string;
  project_id: string;
  contract_no: string;
  subcontractor_id?: string | null;
  subcontractor_name: string;
  subcontractor_vat_no: string | null;
  trade_specialty: string | null;
  advance_pct: number;
  retention_pct: number;
  vat_pct: number;
  contract_value_sar: number;
  status: SubcontractStatus;
  cutoff_date: string | null;
  opening_advance_paid_sar: number;
  opening_advance_recovered_sar: number;
  opening_retention_held_sar: number;
  opening_status: OpeningBalanceStatus;
  opening_approved_by: string | null;
  opening_approved_at: string | null;
  notes: string | null;
  created_by: string;
  submitted_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SubcontractorContractLineRow {
  id: string;
  contract_id: string;
  boq_line_uid: string;
  description: string;
  unit: string;
  contract_qty: number;
  unit_rate_sar: number;
  opening_certified_qty: number;
  opening_certified_gross_sar: number;
  added_by_variation_id: string | null;
  created_at: string;
}

export interface SubcontractorAdvanceRow {
  id: string;
  project_id: string;
  contract_id: string;
  advance_date: string;
  amount_ex_vat_sar: number;
  vat_sar: number;
  total_sar: number;
  vendor_tax_invoice_no: string | null;
  notes: string | null;
  created_by: string;
  created_at: string;
}

export interface SubcontractVariationRow {
  id: string;
  project_id: string;
  contract_id: string;
  vo_no: string;
  reason: string;
  amount_sar: number;
  client_vo_id: string | null;
  status: SubcontractVariationStatus;
  rejection_reason: string | null;
  created_by: string;
  submitted_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SubcontractVariationLineRow {
  id: string;
  variation_id: string;
  contract_line_id: string | null;
  boq_line_uid: string;
  description: string;
  unit: string;
  qty_delta: number;
  unit_rate_sar: number;
  line_amount_sar: number;
  created_at: string;
}

export interface SubcontractorIpcRow {
  id: string;
  project_id: string;
  contract_id: string;
  ipc_number: number;
  period_from: string;
  period_to: string;
  vendor_tax_invoice_no: string | null;
  vendor_tax_invoice_date: string | null;
  previous_gross_sar: number;
  current_gross_sar: number;
  gross_cumulative_sar: number;
  advance_recovery_sar: number;
  retention_deduction_sar: number;
  price_reductions_sar: number;
  other_deductions_sar: number;
  other_reduces_cost_sar: number;
  vat_base_sar: number;
  vat_sar: number;
  net_payable_sar: number;
  cost_posted_sar: number;
  status: SubcontractorIpcStatus;
  duplicate_ack_reason: string | null;
  duplicate_ack_by: string | null;
  rejection_reason: string | null;
  void_reason: string | null;
  voided_by: string | null;
  voided_at: string | null;
  created_by: string;
  submitted_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  paid_by: string | null;
  paid_at: string | null;
  paid_date: string | null;
  payment_ref: string | null;
  created_at: string;
  updated_at: string;
}

export interface SubcontractorIpcLineRow {
  id: string;
  ipc_id: string;
  contract_line_id: string;
  boq_line_uid: string;
  unit_rate_sar: number;
  previous_qty: number;
  previous_gross_sar: number;
  cumulative_qty: number;
  cumulative_gross_sar: number;
  current_qty: number;
  current_gross_sar: number;
  reduction_reason: string | null;
  created_at: string;
}

export interface SubcontractorIpcDeductionRow {
  id: string;
  ipc_id: string;
  deduction_type: SubcontractorDeductionType;
  amount_sar: number;
  reason: string;
  reduces_cost: boolean;
  created_at: string;
}

export interface SubcontractorRetentionReleaseRow {
  id: string;
  project_id: string;
  contract_id: string;
  amount_sar: number;
  release_date: string;
  reason: string;
  payment_ref: string | null;
  created_by: string;
  approved_by: string;
  created_at: string;
}

export interface SubcontractorVsClientComparisonRow {
  project_id: string;
  boq_line_uid: string;
  item_code: string | null;
  title: string | null;
  boq_qty: number | null;
  subcontractor_unit: string | null;
  client_unit: string | null;
  subcontractor_certified_qty: number;
  client_certified_qty: number;
  unit_mismatch: boolean;
  subcontractor_exceeds_client: boolean;
}

export function getSubcontractStatusLabel(
  status: SubcontractStatus,
  locale: Locale
): string {
  const isEn = locale === "en";
  const map: Record<SubcontractStatus, { ar: string; en: string }> = {
    draft: { ar: "مسودة", en: "Draft" },
    submitted: { ar: "بانتظار الاعتماد", en: "Submitted" },
    active: { ar: "نشط", en: "Active" },
    completed: { ar: "مكتمل", en: "Completed" },
    terminated: { ar: "منهي", en: "Terminated" },
  };
  return isEn ? map[status].en : map[status].ar;
}

export function getSubcontractStatusBadgeClass(status: SubcontractStatus): string {
  switch (status) {
    case "draft":
      return "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200 dark:bg-slate-500/20 dark:text-slate-200 dark:ring-slate-400/30";
    case "submitted":
      return "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30";
    case "active":
      return "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30";
    case "completed":
      return "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30";
    case "terminated":
      return "bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-200 dark:bg-rose-500/15 dark:text-rose-200 dark:ring-rose-400/30";
  }
}

export function getSubcontractIpcStatusLabel(
  status: SubcontractorIpcStatus,
  locale: Locale
): string {
  const isEn = locale === "en";
  const map: Record<SubcontractorIpcStatus, { ar: string; en: string }> = {
    draft: { ar: "مسودة", en: "Draft" },
    submitted: { ar: "مقدم للاعتماد", en: "Submitted" },
    approved: { ar: "معتمد", en: "Approved" },
    paid: { ar: "مدفوع", en: "Paid" },
    rejected: { ar: "مرفوض", en: "Rejected" },
    voided: { ar: "ملغي (عكسي)", en: "Voided" },
  };
  return isEn ? map[status].en : map[status].ar;
}

export function getSubcontractIpcStatusBadgeClass(
  status: SubcontractorIpcStatus
): string {
  switch (status) {
    case "draft":
      return "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200 dark:bg-slate-500/20 dark:text-slate-200 dark:ring-slate-400/30";
    case "submitted":
      return "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30";
    case "approved":
      return "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30";
    case "paid":
      return "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30";
    case "rejected":
    case "voided":
      return "bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-200 dark:bg-rose-500/15 dark:text-rose-200 dark:ring-rose-400/30";
  }
}

export function getSvoStatusLabel(
  status: SubcontractVariationStatus,
  locale: Locale
): string {
  const isEn = locale === "en";
  const map: Record<SubcontractVariationStatus, { ar: string; en: string }> = {
    draft: { ar: "مسودة", en: "Draft" },
    submitted: { ar: "مقدم للاعتماد", en: "Submitted" },
    approved: { ar: "معتمد", en: "Approved" },
    rejected: { ar: "مرفوض", en: "Rejected" },
  };
  return isEn ? map[status].en : map[status].ar;
}

export function getSvoStatusBadgeClass(
  status: SubcontractVariationStatus
): string {
  switch (status) {
    case "draft":
      return "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200 dark:bg-slate-500/20 dark:text-slate-200 dark:ring-slate-400/30";
    case "submitted":
      return "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30";
    case "approved":
      return "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30";
    case "rejected":
      return "bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-200 dark:bg-rose-500/15 dark:text-rose-200 dark:ring-rose-400/30";
  }
}

export function getDeductionTypeLabel(
  type: SubcontractorDeductionType,
  locale: Locale
): string {
  const isEn = locale === "en";
  switch (type) {
    case "price_reduction":
      return isEn ? "Price Reduction (pre-VAT)" : "تخفيض سعر (قبل الضريبة)";
    case "contra_charge":
      return isEn ? "Contra Charge" : "خصم مقابل أعمال";
    case "penalty":
      return isEn ? "Penalty" : "غرامة";
    case "other":
      return isEn ? "Other Deduction" : "استقطاع آخر";
  }
}
