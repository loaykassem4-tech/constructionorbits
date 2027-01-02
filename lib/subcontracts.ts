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

// ============================================================================
// Phase 1B: Classification, Performance Evaluations, Quotes & Price Comparison
// ============================================================================

export type SubcontractorClassificationStatus =
  | "preferred"
  | "approved"
  | "watch"
  | "blacklisted";

export type SubcontractorEvaluationPeriodType =
  | "per_project"
  | "quarterly"
  | "annual"
  | "ad_hoc";

export type SubcontractorEvaluationStatus =
  | "draft"
  | "submitted"
  | "approved"
  | "rejected";

export type SubcontractorQuoteStatus =
  | "active"
  | "awarded"
  | "expired"
  | "archived";

export interface SubcontractorEvaluationRow {
  id: string;
  subcontractor_id: string;
  project_id: string | null;
  contract_id: string | null;
  period_type: SubcontractorEvaluationPeriodType;
  period_start: string;
  period_end: string;
  quality_score: number;
  schedule_score: number;
  hse_score: number;
  cooperation_score: number;
  billing_accuracy_score: number;
  overall_score: number;
  strengths: string | null;
  weaknesses: string | null;
  notes: string | null;
  status: SubcontractorEvaluationStatus;
  rejection_reason: string | null;
  created_by: string;
  submitted_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SubcontractorQuoteRow {
  id: string;
  subcontractor_id: string;
  project_id: string | null;
  boq_item_id: string | null;
  discipline: string;
  item_description: string;
  unit: string;
  unit_rate_sar: number;
  quote_date: string;
  valid_until: string | null;
  advance_pct: number;
  retention_pct: number;
  payment_terms_days: number | null;
  quote_ref: string | null;
  notes: string | null;
  status: SubcontractorQuoteStatus;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export interface SubcontractorScorecardRow {
  subcontractor_id: string;
  name_ar: string;
  name_en: string | null;
  is_active: boolean;
  classification_status: SubcontractorClassificationStatus;
  classification_notes: string | null;
  classification_updated_at: string | null;
  classification_updated_by: string | null;
  approved_evaluation_count: number;
  avg_overall_score: number | null;
  avg_quality_score: number | null;
  avg_schedule_score: number | null;
  avg_hse_score: number | null;
  avg_cooperation_score: number | null;
  avg_billing_accuracy_score: number | null;
  approved_contract_count: number;
  distinct_project_count: number;
  original_contracts_value_sar: number;
  approved_svo_value_sar: number;
  svo_ratio_pct: number | null;
}

export interface SubcontractorPriceHistoryRow {
  source_type: "contract" | "quote";
  source_id: string;
  subcontractor_id: string;
  subcontractor_name: string;
  project_id: string | null;
  discipline: string;
  item_description: string;
  unit: string;
  unit_rate_sar: number;
  price_date: string;
  advance_pct: number;
  retention_pct: number;
  payment_terms_days: number | null;
  reference_no: string | null;
  status: string;
}

function toFiniteNumber(v: unknown, fallback = 0): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toNullableNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

export function isClassificationStatus(
  v: unknown
): v is SubcontractorClassificationStatus {
  return (
    v === "preferred" ||
    v === "approved" ||
    v === "watch" ||
    v === "blacklisted"
  );
}

export function normalizeScorecardRow(
  raw: Record<string, unknown>
): SubcontractorScorecardRow {
  return {
    subcontractor_id: String(raw.subcontractor_id ?? ""),
    name_ar: String(raw.name_ar ?? ""),
    name_en: typeof raw.name_en === "string" ? raw.name_en : null,
    is_active: Boolean(raw.is_active),
    classification_status: isClassificationStatus(raw.classification_status)
      ? raw.classification_status
      : "approved",
    classification_notes:
      typeof raw.classification_notes === "string"
        ? raw.classification_notes
        : null,
    classification_updated_at:
      typeof raw.classification_updated_at === "string"
        ? raw.classification_updated_at
        : null,
    classification_updated_by:
      typeof raw.classification_updated_by === "string"
        ? raw.classification_updated_by
        : null,
    approved_evaluation_count: Math.trunc(
      toFiniteNumber(raw.approved_evaluation_count)
    ),
    avg_overall_score: toNullableNumber(raw.avg_overall_score),
    avg_quality_score: toNullableNumber(raw.avg_quality_score),
    avg_schedule_score: toNullableNumber(raw.avg_schedule_score),
    avg_hse_score: toNullableNumber(raw.avg_hse_score),
    avg_cooperation_score: toNullableNumber(raw.avg_cooperation_score),
    avg_billing_accuracy_score: toNullableNumber(
      raw.avg_billing_accuracy_score
    ),
    approved_contract_count: Math.trunc(
      toFiniteNumber(raw.approved_contract_count)
    ),
    distinct_project_count: Math.trunc(
      toFiniteNumber(raw.distinct_project_count)
    ),
    original_contracts_value_sar: toFiniteNumber(
      raw.original_contracts_value_sar
    ),
    approved_svo_value_sar: toFiniteNumber(raw.approved_svo_value_sar),
    svo_ratio_pct: toNullableNumber(raw.svo_ratio_pct),
  };
}

export function normalizePriceHistoryRow(
  raw: Record<string, unknown>
): SubcontractorPriceHistoryRow {
  return {
    source_type: raw.source_type === "quote" ? "quote" : "contract",
    source_id: String(raw.source_id ?? ""),
    subcontractor_id: String(raw.subcontractor_id ?? ""),
    subcontractor_name: String(raw.subcontractor_name ?? ""),
    project_id: typeof raw.project_id === "string" ? raw.project_id : null,
    discipline: String(raw.discipline ?? ""),
    item_description: String(raw.item_description ?? ""),
    unit: String(raw.unit ?? ""),
    unit_rate_sar: toFiniteNumber(raw.unit_rate_sar),
    price_date: String(raw.price_date ?? ""),
    advance_pct: toFiniteNumber(raw.advance_pct),
    retention_pct: toFiniteNumber(raw.retention_pct),
    payment_terms_days: toNullableNumber(raw.payment_terms_days),
    reference_no:
      typeof raw.reference_no === "string" ? raw.reference_no : null,
    status: String(raw.status ?? ""),
  };
}

export function getClassificationLabel(
  status: SubcontractorClassificationStatus,
  locale: Locale
): string {
  const isEn = locale === "en";
  switch (status) {
    case "preferred":
      return isEn ? "Preferred" : "مفضل";
    case "approved":
      return isEn ? "Approved" : "معتمد";
    case "watch":
      return isEn ? "Watch" : "تحت المراقبة";
    case "blacklisted":
      return isEn ? "Blacklisted" : "موقوف";
  }
}

export function getClassificationBadgeClass(
  status: SubcontractorClassificationStatus
): string {
  switch (status) {
    case "preferred":
      return "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30";
    case "approved":
      return "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30";
    case "watch":
      return "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30";
    case "blacklisted":
      return "bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-200 dark:bg-rose-500/15 dark:text-rose-200 dark:ring-rose-400/30";
  }
}

export function getEvaluationStatusLabel(
  status: SubcontractorEvaluationStatus,
  locale: Locale
): string {
  const isEn = locale === "en";
  switch (status) {
    case "draft":
      return isEn ? "Draft" : "مسودة";
    case "submitted":
      return isEn ? "Submitted" : "بانتظار الاعتماد";
    case "approved":
      return isEn ? "Approved" : "معتمد";
    case "rejected":
      return isEn ? "Rejected" : "مرفوض";
  }
}

export function getEvaluationStatusBadgeClass(
  status: SubcontractorEvaluationStatus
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

export function getEvaluationPeriodLabel(
  period: SubcontractorEvaluationPeriodType,
  locale: Locale
): string {
  const isEn = locale === "en";
  switch (period) {
    case "per_project":
      return isEn ? "Per Project" : "لكل مشروع";
    case "quarterly":
      return isEn ? "Quarterly" : "ربع سنوي";
    case "annual":
      return isEn ? "Annual" : "سنوي";
    case "ad_hoc":
      return isEn ? "Ad-hoc" : "تقييم خاص";
  }
}

export function getQuoteStatusLabel(
  status: SubcontractorQuoteStatus,
  locale: Locale
): string {
  const isEn = locale === "en";
  switch (status) {
    case "active":
      return isEn ? "Active" : "سارٍ";
    case "awarded":
      return isEn ? "Awarded" : "مرسى";
    case "expired":
      return isEn ? "Expired" : "منتهي الصلاحية";
    case "archived":
      return isEn ? "Archived" : "مؤرشف";
  }
}

export interface ComparisonPreviewCandidate {
  subcontractorId: string;
  unit: string;
  unitRateSar: number;
  avgOverallScore: number | null;
}

export interface BestValuePreviewResult {
  /** Indicative preview only — never an automated award decision. */
  isPreviewOnly: true;
  eligible: boolean;
  winnerSubcontractorId: string | null;
  lowestRateSar: number | null;
  scoresBySubcontractorId: Record<string, number>;
}

/**
 * Indicative preview formula ONLY (50% price competitiveness + 50% overall score).
 * Eligible ONLY when >= 2 compared subcontractors share the exact same unit and
 * have valid positive unit rates. DB views remain the authoritative source of
 * raw prices and approved overall_score values.
 */
export function computeBestValuePreview(
  candidates: ReadonlyArray<ComparisonPreviewCandidate>
): BestValuePreviewResult {
  const valid = candidates.filter(
    (c) =>
      c.unit.trim().length > 0 &&
      Number.isFinite(c.unitRateSar) &&
      c.unitRateSar > 0
  );

  if (valid.length < 2) {
    return {
      isPreviewOnly: true,
      eligible: false,
      winnerSubcontractorId: null,
      lowestRateSar: null,
      scoresBySubcontractorId: {},
    };
  }

  const normalizedUnits = new Set(valid.map((c) => c.unit.trim().toLowerCase()));
  if (normalizedUnits.size !== 1) {
    return {
      isPreviewOnly: true,
      eligible: false,
      winnerSubcontractorId: null,
      lowestRateSar: null,
      scoresBySubcontractorId: {},
    };
  }

  const lowestRateSar = Math.min(...valid.map((c) => c.unitRateSar));
  const scoresBySubcontractorId: Record<string, number> = {};
  let winnerSubcontractorId: string | null = null;
  let bestScore = -1;

  for (const c of valid) {
    const priceComponent = (lowestRateSar / c.unitRateSar) * 50;
    const perfComponent =
      c.avgOverallScore !== null && Number.isFinite(c.avgOverallScore)
        ? (Math.max(0, Math.min(5, c.avgOverallScore)) / 5) * 50
        : 0;
    const total = Math.round((priceComponent + perfComponent) * 100) / 100;
    scoresBySubcontractorId[c.subcontractorId] = total;
    if (total > bestScore) {
      bestScore = total;
      winnerSubcontractorId = c.subcontractorId;
    }
  }

  return {
    isPreviewOnly: true,
    eligible: true,
    winnerSubcontractorId,
    lowestRateSar,
    scoresBySubcontractorId,
  };
}
