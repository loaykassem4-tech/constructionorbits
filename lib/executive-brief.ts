import type { Locale } from "./i18n";
import {
  formatPrintDate,
  formatPrintIndex,
  formatPrintNumber,
  formatPrintSAR,
  type CashflowDeficitSlot,
  type WhatIfStressTestSlot,
} from "./print-format";

export interface BriefCriticalActivity {
  task_code: string;
  task_name: string;
  total_float_hr_cnt: number | null;
  total_float_work_days: number | null;
  planned_start: string | null;
}

export interface ExecutiveBriefInput {
  projectName: string;
  projectCode: string;
  isParentRollup: boolean;
  dataDate: string | null;
  contractValue: number | null;
  actualCostAc: number | null;
  cpi: number | null;
  spi: number | null;
  /** Number of BOQ lines with budget_unit_cost = 0 / incomplete cost coverage. */
  unbudgetedBoqCount: number;
  /** True only when an active .xer batch exists for this project. */
  hasActiveXer: boolean;
  criticalActivities: ReadonlyArray<BriefCriticalActivity>;
  whatIfSlot?: WhatIfStressTestSlot | null;
  /**
   * Peak cashflow deficit slot.
   * MUST be omitted / undefined for `tech_office` (never fetched or serialized).
   */
  cashflowSlot?: CashflowDeficitSlot | null;
  /** Whether the caller is permitted to include cashflow information (admin/pm/finance only). */
  includeCashflow: boolean;
}

/**
 * Deterministic critical-activity sort:
 *   1. Lowest total_float_hr_cnt (null last)
 *   2. Earliest planned_start (null last)
 *   3. task_code ascending
 */
export function selectTopCriticalActivities(
  activities: ReadonlyArray<BriefCriticalActivity>,
  limit = 3
): BriefCriticalActivity[] {
  return [...activities]
    .sort((a, b) => {
      const tfA =
        typeof a.total_float_hr_cnt === "number" && Number.isFinite(a.total_float_hr_cnt)
          ? a.total_float_hr_cnt
          : Number.POSITIVE_INFINITY;
      const tfB =
        typeof b.total_float_hr_cnt === "number" && Number.isFinite(b.total_float_hr_cnt)
          ? b.total_float_hr_cnt
          : Number.POSITIVE_INFINITY;
      if (tfA !== tfB) return tfA - tfB;

      const startA = a.planned_start || "9999-12-31";
      const startB = b.planned_start || "9999-12-31";
      if (startA !== startB) return startA.localeCompare(startB);

      return a.task_code.localeCompare(b.task_code);
    })
    .slice(0, limit);
}

/**
 * Pure, deterministic plain-text Executive Brief generator (AR & EN),
 * formatted for WhatsApp / email sharing.
 */
export function buildExecutiveBrief(
  input: ExecutiveBriefInput,
  locale: Locale = "ar"
): string {
  const isEn = locale === "en";
  const hasIncompleteBudget = input.unbudgetedBoqCount > 0;
  const scopeLabel = input.isParentRollup
    ? isEn
      ? "Parent Roll-up"
      : "تجميع المشروع الرئيسي والفرعية (Parent Roll-up)"
    : isEn
      ? "Single Project"
      : "مشروع مفرد (Single Project)";

  const dataDateStr = input.dataDate ? formatPrintDate(input.dataDate, locale) : "—";
  const contractStr = formatPrintSAR(input.contractValue, locale);
  const acStr = formatPrintSAR(input.actualCostAc, locale);
  const cpiStr = hasIncompleteBudget ? "N/A" : formatPrintIndex(input.cpi);
  const spiStr = hasIncompleteBudget ? "N/A" : formatPrintIndex(input.spi);

  const lines: string[] = [];

  if (isEn) {
    lines.push(`*Executive Brief — ${input.projectName} (${input.projectCode})*`);
    lines.push(`Scope: ${scopeLabel}`);
    lines.push(`Data Date: ${dataDateStr}`);
    lines.push("");
    lines.push(`• Contract Value: ${contractStr}`);
    lines.push(`• Actual Cost (AC): ${acStr}`);
    lines.push(`• CPI: ${cpiStr} | SPI: ${spiStr}`);

    if (hasIncompleteBudget) {
      lines.push(
        `• What-If (+10% material / -20% productivity): N/A`
      );
      lines.push(
        `⚠ Incomplete Budget Warning: ${input.unbudgetedBoqCount} BOQ line(s) have budget_unit_cost = 0. Profit and EVM cost metrics are marked N/A to avoid misleading figures.`
      );
    } else if (
      input.whatIfSlot &&
      input.whatIfSlot.stressedProfitSar !== null &&
      Number.isFinite(input.whatIfSlot.stressedProfitSar)
    ) {
      lines.push(
        `• What-If (+10% material / -20% productivity): ${formatPrintSAR(
          input.whatIfSlot.stressedProfitSar,
          "en"
        )}`
      );
    } else {
      lines.push(
        `• What-If (+10% material / -20% productivity): — / N/A (Pending Optimization Engine)`
      );
    }

    if (input.includeCashflow && input.cashflowSlot) {
      if (
        input.cashflowSlot.peakDeficitSar !== null &&
        Number.isFinite(input.cashflowSlot.peakDeficitSar)
      ) {
        lines.push(
          `• Peak Cashflow Deficit (Gross, SAR): ${formatPrintSAR(
            input.cashflowSlot.peakDeficitSar,
            "en"
          )} (${input.cashflowSlot.peakDeficitMonth ?? "—"})`
        );
      } else {
        lines.push(
          `• Peak Cashflow Deficit (Gross, SAR): — / N/A (Pending Optimization Engine)`
        );
      }
    }

    if (input.hasActiveXer && input.criticalActivities.length > 0) {
      const top3 = selectTopCriticalActivities(input.criticalActivities, 3);
      lines.push("");
      lines.push("Top 3 Critical Activities (P6 .xer):");
      top3.forEach((act, idx) => {
        const tf = formatPrintNumber(act.total_float_work_days);
        const start = act.planned_start
          ? formatPrintDate(act.planned_start, "en")
          : "—";
        lines.push(`${idx + 1}. [${act.task_code}] ${act.task_name} (TF: ${tf}d | Start: ${start})`);
      });
    }
  } else {
    lines.push(`*ملخص تنفيذي — ${input.projectName} (${input.projectCode})*`);
    lines.push(`النطاق: ${scopeLabel}`);
    lines.push(`تاريخ البيانات: ${dataDateStr}`);
    lines.push("");
    lines.push(`• قيمة العقد: ${contractStr}`);
    lines.push(`• التكلفة الفعلية (AC): ${acStr}`);
    lines.push(`• مؤشر التكلفة (CPI): ${cpiStr} | مؤشر الجدول (SPI): ${spiStr}`);

    if (hasIncompleteBudget) {
      lines.push(
        `• اختبار الحساسية (+10% مواد / -20% إنتاجية): N/A`
      );
      lines.push(
        `⚠ تحذير عدم اكتمال الميزانية: يوجد ${input.unbudgetedBoqCount} بند/بنود في جدول الكميات بدون تكلفة تقديرية (budget_unit_cost = 0). تم عرض مؤشرات الربحية كـ N/A لتفادي أرقام مضللة.`
      );
    } else if (
      input.whatIfSlot &&
      input.whatIfSlot.stressedProfitSar !== null &&
      Number.isFinite(input.whatIfSlot.stressedProfitSar)
    ) {
      lines.push(
        `• اختبار الحساسية (+10% مواد / -20% إنتاجية): ${formatPrintSAR(
          input.whatIfSlot.stressedProfitSar,
          "ar"
        )}`
      );
    } else {
      lines.push(
        `• اختبار الحساسية (+10% مواد / -20% إنتاجية): — / N/A (بانتظار محرك التحسين Optimization Engine)`
      );
    }

    if (input.includeCashflow && input.cashflowSlot) {
      if (
        input.cashflowSlot.peakDeficitSar !== null &&
        Number.isFinite(input.cashflowSlot.peakDeficitSar)
      ) {
        lines.push(
          `• ذروة العجز النقدي (Gross، ر.س): ${formatPrintSAR(
            input.cashflowSlot.peakDeficitSar,
            "ar"
          )} (${input.cashflowSlot.peakDeficitMonth ?? "—"})`
        );
      } else {
        lines.push(
          `• ذروة العجز النقدي (Gross، ر.س): — / N/A (بانتظار محرك التحسين Optimization Engine)`
        );
      }
    }

    if (input.hasActiveXer && input.criticalActivities.length > 0) {
      const top3 = selectTopCriticalActivities(input.criticalActivities, 3);
      lines.push("");
      lines.push("أبرز 3 أنشطة حرجة (P6 .xer):");
      top3.forEach((act, idx) => {
        const tf = formatPrintNumber(act.total_float_work_days);
        const start = act.planned_start
          ? formatPrintDate(act.planned_start, "ar")
          : "—";
        lines.push(
          `${idx + 1}. [${act.task_code}] ${act.task_name} (الفائض: ${tf} يوم | البداية: ${start})`
        );
      });
    }
  }

  return lines.join("\n");
}
