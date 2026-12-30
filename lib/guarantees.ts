import type { Locale } from "./i18n";
import type { UserRole } from "./permissions";

export type GuaranteeRecordType = "bank_guarantee" | "insurance";

export type GuaranteeCategory =
  | "bid_bond"
  | "performance_bond"
  | "advance_payment"
  | "retention"
  | "car"
  | "workers_comp"
  | "general_liability"
  | "other";

export type GuaranteeDirection =
  | "issued_to_client"
  | "received_from_subcontractor";

export type GuaranteeStoredStatus =
  | "active"
  | "released"
  | "claimed"
  | "cancelled"
  | "superseded";

export type GuaranteeComputedStatus =
  | "active"
  | "expiring_soon"
  | "expired"
  | "released"
  | "claimed"
  | "cancelled"
  | "superseded";

export type GuaranteeAlertSeverity = "critical" | "warning" | "info";

export const GUARANTEE_CATEGORIES_BY_TYPE: Record<
  GuaranteeRecordType,
  readonly GuaranteeCategory[]
> = {
  bank_guarantee: [
    "bid_bond",
    "performance_bond",
    "advance_payment",
    "retention",
  ],
  insurance: ["car", "workers_comp", "general_liability", "other"],
};

export interface GuaranteeInsuranceRow {
  id: string;
  record_type: GuaranteeRecordType;
  category: GuaranteeCategory;
  direction: GuaranteeDirection | null;
  project_id: string | null;
  subcontract_id: string | null;
  counterparty_name: string | null;
  reference_no: string;
  reference_no_norm: string;
  issuing_institution: string;
  issuing_institution_norm: string;
  amount_sar: number;
  premium_sar: number | null;
  issue_date: string;
  expiry_date: string;
  status: GuaranteeStoredStatus;
  replaces_id: string | null;
  claimed_amount_sar: number | null;
  closed_at: string | null;
  closed_by: string | null;
  close_reason: string | null;
  notes: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface GuaranteeExtensionRow {
  id: string;
  guarantee_id: string;
  event_type: "extension" | "amount_change";
  old_expiry_date: string;
  new_expiry_date: string;
  old_amount_sar: number;
  new_amount_sar: number;
  reason: string;
  actor_id: string;
  created_at: string;
}

export interface GuaranteeAlertViewRow {
  id: string;
  project_id: string | null;
  is_company_level: boolean;
  record_type: GuaranteeRecordType;
  category: GuaranteeCategory;
  direction: GuaranteeDirection | null;
  subcontract_id: string | null;
  counterparty_name: string | null;
  reference_no: string;
  issuing_institution: string;
  amount_sar: number;
  issue_date: string;
  expiry_date: string;
  days_remaining: number;
  effective_status: "expired" | "expiring_soon";
  severity: GuaranteeAlertSeverity;
}

// ============================================================================
// Canonical Institutions (AR/EN labels + aliases -> single stored English name)
// ============================================================================

export interface CanonicalInstitutionOption {
  value: string;
  labelEn: string;
  labelAr: string;
  aliases: readonly string[];
}

export const BANK_INSTITUTIONS: readonly CanonicalInstitutionOption[] = [
  {
    value: "Al Rajhi Bank",
    labelEn: "Al Rajhi Bank",
    labelAr: "مصرف الراجحي",
    aliases: ["al rajhi", "alrajhi", "rajhi", "الراجحي", "بنك الراجحي", "مصرف الراجحي"],
  },
  {
    value: "SNB",
    labelEn: "SNB (Saudi National Bank)",
    labelAr: "البنك الأهلي السعودي (SNB)",
    aliases: [
      "snb",
      "saudi national bank",
      "ncb",
      "al ahli",
      "الأهلي",
      "البنك الأهلي",
      "البنك الأهلي السعودي",
      "الاهلي",
      "البنك الاهلي",
      "البنك الاهلي السعودي",
    ],
  },
  {
    value: "Riyad Bank",
    labelEn: "Riyad Bank",
    labelAr: "بنك الرياض",
    aliases: ["riyad bank", "riyad", "riyadh bank", "بنك الرياض", "الرياض"],
  },
  {
    value: "SAB",
    labelEn: "SAB (Saudi Awwal Bank)",
    labelAr: "البنك السعودي الأول (SAB)",
    aliases: [
      "sab",
      "sabb",
      "saudi awwal bank",
      "الأول",
      "السعودي الأول",
      "البنك السعودي الأول",
      "ساب",
      "بنك ساب",
    ],
  },
  {
    value: "Alinma Bank",
    labelEn: "Alinma Bank",
    labelAr: "مصرف الإنماء",
    aliases: ["alinma", "alinma bank", "inma", "الإنماء", "مصرف الإنماء", "بنك الإنماء", "الانماء", "مصرف الانماء"],
  },
  {
    value: "Bank Albilad",
    labelEn: "Bank Albilad",
    labelAr: "بنك البلاد",
    aliases: ["albilad", "bank albilad", "al bilad", "البلاد", "بنك البلاد"],
  },
  {
    value: "ANB",
    labelEn: "ANB (Arab National Bank)",
    labelAr: "البنك العربي الوطني (ANB)",
    aliases: [
      "anb",
      "arab national bank",
      "العربي",
      "البنك العربي",
      "البنك العربي الوطني",
    ],
  },
  {
    value: "Bank AlJazira",
    labelEn: "Bank AlJazira",
    labelAr: "بنك الجزيرة",
    aliases: ["aljazira", "bank aljazira", "al jazira", "الجزيرة", "بنك الجزيرة"],
  },
];

export const INSURER_INSTITUTIONS: readonly CanonicalInstitutionOption[] = [
  {
    value: "Tawuniya",
    labelEn: "Tawuniya",
    labelAr: "التعاونية للتأمين",
    aliases: ["tawuniya", "the company for cooperative insurance", "التعاونية", "التعاونية للتأمين", "شركة التعاونية"],
  },
  {
    value: "Bupa Arabia",
    labelEn: "Bupa Arabia",
    labelAr: "بوبا العربية",
    aliases: ["bupa", "bupa arabia", "بوبا", "بوبا العربية"],
  },
  {
    value: "MedGulf",
    labelEn: "MedGulf",
    labelAr: "ميدغلف للتأمين",
    aliases: ["medgulf", "med gulf", "ميدغلف", "ميدغلف للتأمين"],
  },
  {
    value: "Walaa",
    labelEn: "Walaa",
    labelAr: "ولاء للتأمين",
    aliases: ["walaa", "walaa cooperative insurance", "ولاء", "ولاء للتأمين"],
  },
];

export function getInstitutionsForType(
  recordType: GuaranteeRecordType
): readonly CanonicalInstitutionOption[] {
  return recordType === "bank_guarantee"
    ? BANK_INSTITUTIONS
    : INSURER_INSTITUTIONS;
}

function normalizeLookupText(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Resolves user-supplied institution text (AR or EN, preset or custom "Other")
 * to its canonical English stored value if it matches any known name or alias,
 * otherwise returns the trimmed raw string.
 */
export function canonicalizeInstitution(
  raw: string,
  recordType: GuaranteeRecordType
): string {
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (!trimmed) return "";

  const needle = normalizeLookupText(trimmed);
  const needleNoSpace = needle.replace(/\s+/g, "");
  const list = getInstitutionsForType(recordType);

  for (const item of list) {
    const candidates = [item.value, item.labelEn, item.labelAr, ...item.aliases];
    for (const c of candidates) {
      const cNorm = normalizeLookupText(c);
      if (needle === cNorm || needleNoSpace === cNorm.replace(/\s+/g, "")) {
        return item.value;
      }
    }
  }

  return trimmed;
}

export function getInstitutionDisplayLabel(
  storedValue: string,
  recordType: GuaranteeRecordType,
  locale: Locale
): string {
  const list = getInstitutionsForType(recordType);
  const match = list.find(
    (item) => normalizeLookupText(item.value) === normalizeLookupText(storedValue)
  );
  if (!match) return storedValue;
  return locale === "en" ? match.labelEn : match.labelAr;
}

// ============================================================================
// Pure Date & Status Computation (strictly YYYY-MM-DD, no browser-local Date!)
// ============================================================================

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isoToUtcDayNumber(isoDate: string): number | null {
  const m = ISO_DATE_RE.exec(isoDate.trim().slice(0, 10));
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

/**
 * Difference in whole calendar days: expiryDateIso - todayRiyadhIso.
 * Uses pure YYYY-MM-DD UTC epoch-day math — independent of browser timezone.
 */
export function diffRiyadhDays(
  expiryDateIso: string,
  todayRiyadhIso: string
): number | null {
  const expDay = isoToUtcDayNumber(expiryDateIso);
  const todayDay = isoToUtcDayNumber(todayRiyadhIso);
  if (expDay === null || todayDay === null) return null;
  return expDay - todayDay;
}

export interface ComputedGuaranteeStatusInfo {
  status: GuaranteeComputedStatus;
  daysRemaining: number | null;
  severity: GuaranteeAlertSeverity | null;
}

export function computeGuaranteeStatus(
  storedStatus: GuaranteeStoredStatus,
  expiryDateIso: string,
  todayRiyadhIso: string
): ComputedGuaranteeStatusInfo {
  const daysRemaining = diffRiyadhDays(expiryDateIso, todayRiyadhIso);

  if (storedStatus !== "active") {
    return { status: storedStatus, daysRemaining, severity: null };
  }

  if (daysRemaining === null) {
    return { status: "active", daysRemaining: null, severity: null };
  }

  if (daysRemaining < 0) {
    return { status: "expired", daysRemaining, severity: "critical" };
  }

  if (daysRemaining <= 60) {
    const severity: GuaranteeAlertSeverity =
      daysRemaining <= 15 ? "critical" : daysRemaining <= 30 ? "warning" : "info";
    return { status: "expiring_soon", daysRemaining, severity };
  }

  return { status: "active", daysRemaining, severity: null };
}

// ============================================================================
// Pure KPI & APG Coverage Helpers
// ============================================================================

export interface GuaranteeKpis {
  issuedToClientSar: number;
  receivedFromSubSar: number;
  insuranceCoverSar: number;
  expiringSoonCount: number;
  expiredCount: number;
  activeCompanyPoliciesCount: number;
}

/**
 * Computes separate KPIs (never summed across guarantee directions or insurance).
 * Money totals include ONLY unexpired `active` records (daysRemaining >= 0).
 */
export function computeGuaranteeKpis(
  rows: readonly Pick<
    GuaranteeInsuranceRow,
    "record_type" | "direction" | "project_id" | "amount_sar" | "status" | "expiry_date"
  >[],
  todayRiyadhIso: string
): GuaranteeKpis {
  let issuedToClientSar = 0;
  let receivedFromSubSar = 0;
  let insuranceCoverSar = 0;
  let expiringSoonCount = 0;
  let expiredCount = 0;
  let activeCompanyPoliciesCount = 0;

  for (const row of rows) {
    const computed = computeGuaranteeStatus(
      row.status,
      row.expiry_date,
      todayRiyadhIso
    );
    if (computed.status === "expired") {
      expiredCount += 1;
    } else if (computed.status === "expiring_soon") {
      expiringSoonCount += 1;
    }

    if (row.status === "active" && (computed.daysRemaining ?? 0) >= 0) {
      if (row.project_id === null && row.record_type === "insurance") {
        activeCompanyPoliciesCount += 1;
      }
      if (row.record_type === "bank_guarantee") {
        if (row.direction === "issued_to_client") {
          issuedToClientSar += Number(row.amount_sar);
        } else if (row.direction === "received_from_subcontractor") {
          receivedFromSubSar += Number(row.amount_sar);
        }
      } else if (row.record_type === "insurance") {
        insuranceCoverSar += Number(row.amount_sar);
      }
    }
  }

  return {
    issuedToClientSar,
    receivedFromSubSar,
    insuranceCoverSar,
    expiringSoonCount,
    expiredCount,
    activeCompanyPoliciesCount,
  };
}

export interface ApgCoverageResult {
  requiredSar: number;
  coveredSar: number;
  shortfallSar: number;
  hasShortfall: boolean;
  coveringCount: number;
}

/**
 * Checks whether active, unexpired Advance Payment Guarantees (APGs) received from
 * a subcontractor cover the total unrecovered advance (including the amount being entered).
 */
export function computeApgCoverage(
  guarantees: readonly Pick<
    GuaranteeInsuranceRow,
    "record_type" | "direction" | "category" | "subcontract_id" | "status" | "expiry_date" | "amount_sar"
  >[],
  subcontractId: string,
  unrecoveredAdvanceSar: number,
  enteringAmountSar: number,
  todayRiyadhIso: string
): ApgCoverageResult {
  const requiredSar = Math.max(
    0,
    Number(unrecoveredAdvanceSar || 0) + Number(enteringAmountSar || 0)
  );
  let coveredSar = 0;
  let coveringCount = 0;

  for (const g of guarantees) {
    if (
      g.record_type !== "bank_guarantee" ||
      g.direction !== "received_from_subcontractor" ||
      g.category !== "advance_payment" ||
      g.subcontract_id !== subcontractId ||
      g.status !== "active"
    ) {
      continue;
    }
    const days = diffRiyadhDays(g.expiry_date, todayRiyadhIso);
    if (days !== null && days >= 0) {
      coveredSar += Number(g.amount_sar || 0);
      coveringCount += 1;
    }
  }

  const shortfallSar = Math.max(0, requiredSar - coveredSar);
  return {
    requiredSar,
    coveredSar,
    shortfallSar,
    hasShortfall: shortfallSar > 0.005,
    coveringCount,
  };
}

// ============================================================================
// Role Helpers (matching migrations 000017 & 000018)
// ============================================================================

export function canRoleManageProjectGuarantee(role: UserRole): boolean {
  return role === "admin" || role === "pm" || role === "finance";
}

export function canRoleManageCompanyInsurance(role: UserRole): boolean {
  return role === "admin" || role === "finance";
}

export function canRoleCloseGuarantee(role: UserRole): boolean {
  return role === "admin" || role === "finance";
}

export function canRoleUploadGuaranteeAttachment(
  role: UserRole,
  isCompanyLevel: boolean
): boolean {
  return isCompanyLevel
    ? canRoleManageCompanyInsurance(role)
    : canRoleManageProjectGuarantee(role);
}

// ============================================================================
// Labels & Badge Styling (AR/EN)
// ============================================================================

export function getRecordTypeLabel(
  recordType: GuaranteeRecordType,
  locale: Locale
): string {
  if (recordType === "bank_guarantee") {
    return locale === "en" ? "Bank Guarantee" : "ضمان بنكي";
  }
  return locale === "en" ? "Insurance Policy" : "وثيقة تأمين";
}

export function getGuaranteeCategoryLabel(
  category: GuaranteeCategory,
  locale: Locale
): string {
  const map: Record<GuaranteeCategory, { ar: string; en: string }> = {
    bid_bond: { ar: "ضمان ابتدائي", en: "Bid Bond" },
    performance_bond: { ar: "ضمان حسن تنفيذ", en: "Performance Bond" },
    advance_payment: { ar: "ضمان دفعة مقدمة", en: "Advance Payment" },
    retention: { ar: "ضمان استقطاع", en: "Retention Bond" },
    car: { ar: "تأمين جميع أخطار المقاولين", en: "CAR Insurance" },
    workers_comp: { ar: "تأمين إصابات العمل", en: "Workers' Comp" },
    general_liability: { ar: "مسؤولية مدنية عامة", en: "General Liability" },
    other: { ar: "أخرى", en: "Other" },
  };
  return locale === "en" ? map[category].en : map[category].ar;
}

export function getGuaranteeDirectionLabel(
  direction: GuaranteeDirection | null,
  locale: Locale
): string {
  if (!direction) return "—";
  if (direction === "issued_to_client") {
    return locale === "en" ? "Issued to Client" : "صادر للعميل";
  }
  return locale === "en"
    ? "Received from Subcontractor"
    : "مستلم من مقاول باطن";
}

export function getGuaranteeStatusLabel(
  status: GuaranteeComputedStatus,
  locale: Locale
): string {
  const map: Record<GuaranteeComputedStatus, { ar: string; en: string }> = {
    active: { ar: "سارٍ", en: "Active" },
    expiring_soon: { ar: "قريب الانتهاء", en: "Expiring Soon" },
    expired: { ar: "منتهي", en: "Expired" },
    released: { ar: "مُفرج عنه", en: "Released" },
    claimed: { ar: "مُسيّل / مطالَب به", en: "Claimed" },
    cancelled: { ar: "ملغي", en: "Cancelled" },
    superseded: { ar: "مُستبدل", en: "Superseded" },
  };
  return locale === "en" ? map[status].en : map[status].ar;
}

export function getGuaranteeStatusBadgeClass(
  status: GuaranteeComputedStatus
): string {
  switch (status) {
    case "active":
      return "bg-emerald-50 text-emerald-900 ring-1 ring-inset ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30";
    case "expiring_soon":
      return "bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30";
    case "expired":
      return "bg-red-50 text-red-900 ring-1 ring-inset ring-red-300 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30";
    case "released":
      return "bg-sky-50 text-sky-900 ring-1 ring-inset ring-sky-300 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30";
    case "claimed":
      return "bg-purple-50 text-purple-900 ring-1 ring-inset ring-purple-300 dark:bg-purple-500/15 dark:text-purple-200 dark:ring-purple-400/30";
    case "cancelled":
    case "superseded":
      return "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-300 dark:bg-slate-500/20 dark:text-slate-300 dark:ring-slate-400/30";
  }
}

export function buildExpiredGuaranteesHref(
  includeCompanyGuarantees: boolean
): string {
  return includeCompanyGuarantees
    ? "/guarantees?status=expired"
    : "/guarantees?status=expired&scope=project";
}
