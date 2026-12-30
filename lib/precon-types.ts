import type { Locale } from "./i18n";
import type {
  PreconAssumptionType,
  PreconBidOutcome,
  PreconCostType,
  PreconFinishTier,
  PreconStudyStatus,
} from "./precon-pricing";
import { addCalendarDays } from "./saudi-calendar";

export interface PreconStudyRow {
  id: string;
  study_code: string;
  project_name: string;
  client_id: string | null;
  client_name: string | null;
  location: string | null;
  floors: number | null;
  approx_area_sqm: number | null;
  approx_height_m: number | null;
  scope_checklist: string[];
  finish_tier: PreconFinishTier;
  currency: "SAR";
  output_language: "ar" | "en" | "bilingual";
  contingency_pct: number;
  overhead_pct: number;
  profit_pct: number;
  vat_pct: number;
  direct_cost_sar: number;
  contingency_sar: number;
  overhead_sar: number;
  profit_sar: number;
  subtotal_sar: number;
  vat_sar: number;
  total_sar: number;
  status: PreconStudyStatus;
  revision_no: number;
  valid_until: string | null;
  bid_outcome: PreconBidOutcome | null;
  bid_outcome_reason: string | null;
  competitor_price_sar: number | null;
  bid_outcome_recorded_by: string | null;
  bid_outcome_recorded_at: string | null;
  converted_project_id: string | null;
  converted_by: string | null;
  converted_at: string | null;
  created_by: string;
  submitted_by: string | null;
  submitted_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  cancelled_by: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface PreconClarificationRow {
  id: string;
  study_id: string;
  question: string;
  answer: string | null;
  status: "open" | "answered" | "closed";
  is_blocking: boolean;
  created_by: string;
  answered_by: string | null;
  answered_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PreconAssumptionRow {
  id: string;
  study_id: string;
  entry_type: PreconAssumptionType;
  description: string;
  impact_notes: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface PreconCostItemRow {
  id: string;
  study_id: string;
  cost_type: PreconCostType;
  description: string;
  unit: string;
  qty: number;
  unit_cost_sar: number;
  line_total_sar: number;
  material_price_id: string | null;
  source_unit_cost_sar: number | null;
  is_overridden: boolean;
  override_reason: string | null;
  overridden_by: string | null;
  overridden_at: string | null;
  sort_order: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface PreconMethodTemplateRow {
  id: string;
  trade: string;
  title_ar: string;
  title_en: string | null;
  content_ar: string;
  content_en: string | null;
  is_active: boolean;
}

export interface PreconMethodStatementRow {
  id: string;
  study_id: string;
  template_id: string | null;
  trade: string;
  title_ar: string;
  title_en: string | null;
  content_ar: string;
  content_en: string | null;
  is_ai_draft: boolean;
  status: "draft" | "approved";
  approved_by: string | null;
  approved_at: string | null;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export type PreconValidityState = "none" | "valid" | "expiring_soon" | "expired";

export function getPreconValidityState(
  validUntil: string | null,
  status: PreconStudyStatus,
  bidOutcome: PreconBidOutcome | null,
  todayIso: string
): PreconValidityState {
  if (!validUntil) return "none";
  if (status === "converted" || status === "cancelled" || bidOutcome !== null) {
    return "valid";
  }
  if (validUntil < todayIso) return "expired";
  if (validUntil <= addCalendarDays(todayIso, 7)) return "expiring_soon";
  return "valid";
}

export function getPreconStatusLabel(
  status: PreconStudyStatus,
  locale: Locale = "ar"
): string {
  const map: Record<PreconStudyStatus, { ar: string; en: string }> = {
    intake: { ar: "استقبال", en: "Intake" },
    clarification: { ar: "استفسارات", en: "Clarification" },
    estimation: { ar: "تسعير", en: "Estimation" },
    review: { ar: "مراجعة", en: "Review" },
    approved: { ar: "معتمد", en: "Approved" },
    converted: { ar: "محوّل لمشروع", en: "Converted" },
    cancelled: { ar: "ملغى", en: "Cancelled" },
  };
  return map[status][locale];
}

export function getPreconStatusBadgeClass(status: PreconStudyStatus): string {
  switch (status) {
    case "approved":
      return "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30";
    case "converted":
      return "bg-indigo-50 text-indigo-800 ring-1 ring-inset ring-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-200 dark:ring-indigo-400/30";
    case "review":
      return "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30";
    case "estimation":
      return "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30";
    case "cancelled":
      return "bg-red-50 text-red-800 ring-1 ring-inset ring-red-200 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30";
    default:
      return "bg-muted text-muted-foreground ring-1 ring-inset ring-border";
  }
}

export function getPreconBidOutcomeLabel(
  outcome: PreconBidOutcome,
  locale: Locale = "ar"
): string {
  const map: Record<PreconBidOutcome, { ar: string; en: string }> = {
    won: { ar: "فوز (Won)", en: "Won" },
    lost: { ar: "خسارة (Lost)", en: "Lost" },
    withdrawn: { ar: "انسحاب (Withdrawn)", en: "Withdrawn" },
  };
  return map[outcome][locale];
}

export function getPreconBidOutcomeBadgeClass(outcome: PreconBidOutcome): string {
  switch (outcome) {
    case "won":
      return "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200";
    case "lost":
      return "bg-red-50 text-red-800 ring-1 ring-inset ring-red-300 dark:bg-red-500/15 dark:text-red-200";
    case "withdrawn":
      return "bg-slate-200 text-slate-700 ring-1 ring-inset ring-slate-300 dark:bg-slate-500/20 dark:text-slate-300";
  }
}

export function getPreconCostTypeLabel(
  costType: PreconCostType,
  locale: Locale = "ar"
): string {
  const map: Record<PreconCostType, { ar: string; en: string }> = {
    material: { ar: "مواد", en: "Material" },
    labor: { ar: "عمالة", en: "Labor" },
    equipment: { ar: "معدات", en: "Equipment" },
    subcontract: { ar: "مقاول باطن", en: "Subcontract" },
    other: { ar: "أخرى", en: "Other" },
  };
  return map[costType][locale];
}

export function getPreconAssumptionTypeLabel(
  entryType: PreconAssumptionType,
  locale: Locale = "ar"
): string {
  const map: Record<PreconAssumptionType, { ar: string; en: string }> = {
    assumption: { ar: "افتراض", en: "Assumption" },
    limitation: { ar: "قيد / محدد", en: "Limitation" },
    risk: { ar: "مخاطرة", en: "Risk" },
    issue: { ar: "إشكالية", en: "Issue" },
  };
  return map[entryType][locale];
}

export function getPreconFinishTierLabel(
  tier: PreconFinishTier,
  locale: Locale = "ar"
): string {
  const map: Record<PreconFinishTier, { ar: string; en: string }> = {
    economy: { ar: "اقتصادي", en: "Economy" },
    standard: { ar: "قياسي", en: "Standard" },
    premium: { ar: "فاخر", en: "Premium" },
  };
  return map[tier][locale];
}

export function getPreconPrintWatermark(
  status: PreconStudyStatus,
  locale: Locale = "ar"
): string | null {
  if (status === "approved" || status === "converted") {
    return null;
  }
  return locale === "en" ? "DRAFT" : "مسودة — DRAFT";
}
