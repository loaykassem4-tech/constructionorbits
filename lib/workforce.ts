import { roundHalfUp2 } from "./financial-calculations";

export type WorkerType = "temporary" | "permanent";
export type PayrollSheetType = "temporary_weekly" | "permanent_allocation";
export type PayrollSheetStatus = "draft" | "approved" | "reversed";
export type PayrollPaymentStatus = "unpaid" | "partial" | "paid";

/**
 * Saudi-market common monthly allowances & government fee breakdown for permanent employees.
 * All fields are optional; when provided, they sum automatically into total monthly charges.
 */
export interface PermanentAllowancesBreakdown {
  housing_transport?: number; // السكن والنقل
  medical_insurance?: number; // التأمين الطبي
  gosi?: number; // التأمينات الاجتماعية
  expatriate_levy?: number; // المقابل المالي (700/800 ر.س)
  iqama_license?: number; // رسوم الإقامة والرخصة
  end_of_service?: number; // مخصص نهاية الخدمة
  other?: number; // مخصصات أخرى
}

export const ALLOWANCE_FIELD_LABELS_AR: ReadonlyArray<{
  key: keyof PermanentAllowancesBreakdown;
  label: string;
  placeholder: string;
  category: "gov" | "other";
}> = [
  {
    key: "housing_transport",
    label: "السكن والنقل",
    placeholder: "مثال: 1500",
    category: "other",
  },
  {
    key: "medical_insurance",
    label: "التأمين الطبي",
    placeholder: "مثال: 350",
    category: "other",
  },
  {
    key: "gosi",
    label: "التأمينات الاجتماعية",
    placeholder: "مثال: 400",
    category: "gov",
  },
  {
    key: "expatriate_levy",
    label: "المقابل المالي (700/800 ر.س)",
    placeholder: "مثال: 800",
    category: "gov",
  },
  {
    key: "iqama_license",
    label: "رسوم الإقامة والرخصة",
    placeholder: "مثال: 200",
    category: "gov",
  },
  {
    key: "end_of_service",
    label: "مخصص نهاية الخدمة",
    placeholder: "مثال: 250",
    category: "other",
  },
  {
    key: "other",
    label: "مخصصات أخرى",
    placeholder: "مثال: 0",
    category: "other",
  },
] as const;

export const WEEKDAYS_SAT_TO_FRI = [
  { key: "sat", label: "السبت" },
  { key: "sun", label: "الأحد" },
  { key: "mon", label: "الاثنين" },
  { key: "tue", label: "الثلاثاء" },
  { key: "wed", label: "الأربعاء" },
  { key: "thu", label: "الخميس" },
  { key: "fri", label: "الجمعة" },
] as const;

export function sumAllowancesBreakdown(
  breakdown: PermanentAllowancesBreakdown | null | undefined
): { govFees: number; otherAllowances: number; total: number } {
  if (!breakdown) {
    return { govFees: 0, otherAllowances: 0, total: 0 };
  }

  let govFees = 0;
  let otherAllowances = 0;

  for (const field of ALLOWANCE_FIELD_LABELS_AR) {
    const raw = breakdown[field.key];
    const val = typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : 0;
    if (field.category === "gov") {
      govFees += val;
    } else {
      otherAllowances += val;
    }
  }

  govFees = roundHalfUp2(govFees);
  otherAllowances = roundHalfUp2(otherAllowances);
  return {
    govFees,
    otherAllowances,
    total: roundHalfUp2(govFees + otherAllowances),
  };
}

export interface LoadedRateInput {
  baseMonthlySalary: number;
  monthlyGovFees: number;
  monthlyOtherAllowances: number;
  paidMonthsPerYear?: number;
  effectiveWorkMonthsPerYear?: number;
  workDaysPerMonth?: number;
}

export interface LoadedRateResult {
  monthlyGrossPackage: number;
  loadedMonthlyCost: number;
  loadedDailyRate: number;
  paidMonthsPerYear: number;
  effectiveWorkMonthsPerYear: number;
  workDaysPerMonth: number;
}

/**
 * Authoritative preview of the Saudi permanent employee loaded cost formula:
 *   التكلفة الشهرية المحمّلة = (الراتب + المصاريف الشهرية) × الأشهر المدفوعة ÷ أشهر العمل الفعلية
 *   التكلفة اليومية المحمّلة = التكلفة الشهرية المحمّلة ÷ أيام العمل الشهرية
 * Defaults: 12 paid months / 11 effective work months / 26 work days per month.
 */
export function calculatePermanentLoadedRate(
  input: LoadedRateInput
): LoadedRateResult {
  const base = input.baseMonthlySalary;
  const gov = input.monthlyGovFees;
  const other = input.monthlyOtherAllowances;
  const paidMonths = input.paidMonthsPerYear ?? 12;
  const effectiveMonths = input.effectiveWorkMonthsPerYear ?? 11;
  const workDays = input.workDaysPerMonth ?? 26;

  if (
    !Number.isFinite(base) ||
    base < 0 ||
    !Number.isFinite(gov) ||
    gov < 0 ||
    !Number.isFinite(other) ||
    other < 0
  ) {
    throw new Error("Salary and allowances must be >= 0");
  }
  if (!Number.isFinite(paidMonths) || paidMonths <= 0) {
    throw new Error("paidMonthsPerYear must be > 0");
  }
  if (!Number.isFinite(effectiveMonths) || effectiveMonths <= 0) {
    throw new Error("effectiveWorkMonthsPerYear must be > 0");
  }
  if (!Number.isFinite(workDays) || workDays <= 0) {
    throw new Error("workDaysPerMonth must be > 0");
  }

  const monthlyGrossPackage = roundHalfUp2(base + gov + other);
  const loadedMonthlyCost = roundHalfUp2(
    (monthlyGrossPackage * paidMonths) / effectiveMonths
  );
  const loadedDailyRate = roundHalfUp2(loadedMonthlyCost / workDays);

  return {
    monthlyGrossPackage,
    loadedMonthlyCost,
    loadedDailyRate,
    paidMonthsPerYear: paidMonths,
    effectiveWorkMonthsPerYear: effectiveMonths,
    workDaysPerMonth: workDays,
  };
}

export interface PayrollLineCalculationInput {
  daysWorked: number;
  dailyRateSnapshot: number;
  overtimeAmount?: number;
  deductionAmount?: number;
  advanceAmount?: number;
}

export interface PayrollLineCalculationResult {
  baseEarned: number;
  grossEarned: number; // تكلفة المشروع = أيام × السعر + إضافي - خصم
  netPayable: number; // الصافي المدفوع = الإجمالي المستحق - السلفة
}

/**
 * Authoritative preview of payroll line accounting equation:
 * - Project cost (grossEarned) = (daysWorked * dailyRateSnapshot) + overtime - deduction
 * - Advance is deducted from netPayable ONLY and NEVER changes grossEarned / project cost.
 */
export function calculatePayrollLineAmounts(
  input: PayrollLineCalculationInput
): PayrollLineCalculationResult {
  const days = input.daysWorked;
  const rate = input.dailyRateSnapshot;
  const overtime = input.overtimeAmount ?? 0;
  const deduction = input.deductionAmount ?? 0;
  const advance = input.advanceAmount ?? 0;

  if (
    days < 0 ||
    rate < 0 ||
    overtime < 0 ||
    deduction < 0 ||
    advance < 0
  ) {
    throw new Error("Payroll line inputs must be >= 0");
  }

  const baseEarned = roundHalfUp2(days * rate);
  const grossEarned = roundHalfUp2(baseEarned + overtime - deduction);
  if (grossEarned < 0) {
    throw new Error("grossEarned cannot be negative");
  }
  const netPayable = roundHalfUp2(grossEarned - advance);

  return {
    baseEarned,
    grossEarned,
    netPayable,
  };
}

export interface AggregatedProjectPosting {
  projectId: string;
  amount: number;
  description: string;
}

/**
 * Aggregates approved payroll sheet lines into EXACTLY ONE posting per project,
 * containing ZERO worker names or individual salaries (protects privacy from tech_office).
 * Unallocated lines are excluded from project postings.
 */
export function buildAggregatedPayrollPostings(
  sheetNumber: string,
  periodStart: string,
  periodEnd: string,
  lines: ReadonlyArray<{
    projectId: string | null;
    isUnallocated: boolean;
    grossEarned: number;
  }>
): {
  projectPostings: AggregatedProjectPosting[];
  totalUnallocatedOverhead: number;
} {
  const byProject = new Map<string, number>();
  let totalUnallocated = 0;

  for (const line of lines) {
    if (line.isUnallocated || !line.projectId) {
      totalUnallocated += line.grossEarned;
      continue;
    }
    byProject.set(
      line.projectId,
      (byProject.get(line.projectId) ?? 0) + line.grossEarned
    );
  }

  const projectPostings: AggregatedProjectPosting[] = [];
  for (const [projectId, rawAmount] of byProject.entries()) {
    const amount = roundHalfUp2(rawAmount);
    if (amount > 0) {
      projectPostings.push({
        projectId,
        amount,
        description: `كشف أجور معتمد رقم ${sheetNumber} للفترة من ${periodStart} إلى ${periodEnd} (إجمالي العمالة بدون تفاصيل فردية)`,
      });
    }
  }

  return {
    projectPostings,
    totalUnallocatedOverhead: roundHalfUp2(totalUnallocated),
  };
}
