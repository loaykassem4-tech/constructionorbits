/**
 * 4-Sheet Excel (`.xlsx`) Schedule Activity List Exporter (Phase 10B-2).
 *
 * Sheets:
 * 1. Summary
 * 2. Activity List
 * 3. Critical Path (ordered by ES, then ID)
 * 4. Milestones
 *
 * Guarantees:
 * - Zero cost/SAR columns in ANY sheet for ANY role in 10B.
 * - Formula injection protection (`= + - @ \t \r` prefixed with `'`).
 * - Frozen header row (`ySplit: 1`), autofilter, and RTL view when locale === "ar".
 * - Real Excel numeric cells for durations, float, qty, and rate.
 */

import * as XLSX from "xlsx";
import { neutralizeCsvFormula, sanitizeSheetName } from "./export-tabular";
import type { Locale } from "./i18n";
import type { ScheduleGeneratorResult } from "./schedule-generator";
import { getTradeLabel } from "./trade-sequence";

function formatPredecessorsForCode(
  code: string,
  links: ScheduleGeneratorResult["links"]
): string {
  const preds = links
    .filter((l) => l.successorCode === code)
    .map((l) => {
      const t = l.predType.replace("PR_", "");
      const lag = l.lagDays !== 0 ? `${l.lagDays > 0 ? "+" : ""}${l.lagDays}d` : "";
      return `${l.predecessorCode} (${t}${lag})`;
    });
  return preds.join(", ");
}

function makeTextCell(raw: string | null | undefined): XLSX.CellObject {
  const safe = neutralizeCsvFormula(String(raw ?? ""));
  return { t: "s", v: safe, z: "@" };
}

function makeNumCell(raw: number | null | undefined, int = false): XLSX.CellObject {
  if (raw === null || raw === undefined || !Number.isFinite(raw)) {
    return { t: "s", v: "", z: "@" };
  }
  return { t: "n", v: raw, z: int ? "0" : "0.00" };
}

function makeDateCell(iso: string | null | undefined): XLSX.CellObject {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    return { t: "s", v: "", z: "@" };
  }
  // Store true Excel date serial (UTC midnight avoids timezone shift)
  const [y, m, d] = iso.split("-").map(Number);
  const utcMs = Date.UTC(y, m - 1, d);
  const excelEpoch = Date.UTC(1899, 11, 30);
  const serial = Math.round((utcMs - excelEpoch) / 86_400_000);
  return { t: "n", v: serial, z: "yyyy-mm-dd" };
}

function finalizeSheet(
  ws: XLSX.WorkSheet,
  rowCount: number,
  colWidths: number[],
  locale: Locale,
  enableAutofilter: boolean
): void {
  const lastCol = Math.max(0, colWidths.length - 1);
  const lastRow = Math.max(0, rowCount - 1);
  ws["!ref"] = XLSX.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: lastRow, c: lastCol },
  });
  ws["!cols"] = colWidths.map((wch) => ({ wch }));
  ws["!views"] = [
    {
      state: "frozen",
      ySplit: 1,
      rightToLeft: locale === "ar",
    },
  ];
  if (enableAutofilter && lastRow >= 1) {
    ws["!autofilter"] = {
      ref: XLSX.utils.encode_range({
        s: { r: 0, c: 0 },
        e: { r: lastRow, c: lastCol },
      }),
    };
  }
}

function writeRow(
  ws: XLSX.WorkSheet,
  rowIdx: number,
  cells: ReadonlyArray<XLSX.CellObject>
): void {
  cells.forEach((cell, colIdx) => {
    ws[XLSX.utils.encode_cell({ r: rowIdx, c: colIdx })] = cell;
  });
}

export function buildGeneratedScheduleWorkbook(params: {
  result: ScheduleGeneratorResult;
  projectName: string;
  projectCode: string;
  locale?: Locale;
}): XLSX.WorkBook {
  const locale = params.locale ?? "ar";
  const isAr = locale === "ar";
  const { result } = params;

  const wb = XLSX.utils.book_new();
  if (isAr) {
    wb.Workbook = { Views: [{ RTL: true }] };
  }

  // ---- Sheet 1: Summary ----
  const wsSummary: XLSX.WorkSheet = {};
  writeRow(wsSummary, 0, [
    makeTextCell(isAr ? "البند" : "Metric"),
    makeTextCell(isAr ? "القيمة" : "Value"),
  ]);
  const summaryRows: Array<[string, XLSX.CellObject]> = [
    [isAr ? "المشروع" : "Project", makeTextCell(`${params.projectCode} — ${params.projectName}`)],
    [isAr ? "تاريخ البيانات" : "Data Date", makeDateCell(result.dataDate)],
    [isAr ? "تاريخ البداية" : "Start Date", makeDateCell(result.projectStartDate)],
    [isAr ? "تاريخ الانتهاء المتوقع" : "Finish Date", makeDateCell(result.summary.projectFinishDate)],
    [isAr ? "إجمالي الأنشطة" : "Total Activities", makeNumCell(result.summary.totalTasks, true)],
    [isAr ? "المعالم" : "Milestones", makeNumCell(result.summary.totalMilestones, true)],
    [isAr ? "الأنشطة الحرجة" : "Critical Activities", makeNumCell(result.summary.criticalCount, true)],
    [isAr ? "إصدار جدول الكميات" : "BOQ Version", makeNumCell(result.boqVersion, true)],
    [isAr ? "عدد التنبيهات" : "Warnings Count", makeNumCell(result.warnings.length, true)],
  ];
  summaryRows.forEach(([k, v], i) => {
    writeRow(wsSummary, i + 1, [makeTextCell(k), v]);
  });
  finalizeSheet(wsSummary, summaryRows.length + 1, [26, 40], locale, false);
  XLSX.utils.book_append_sheet(
    wb,
    wsSummary,
    sanitizeSheetName(isAr ? "الملخص" : "Summary")
  );

  // ---- Shared headers for Activity List / Critical Path ----
  const actHeaders = isAr
    ? [
        "الرمز",
        "اسم النشاط",
        "هيكل العمل (WBS)",
        "المدة (يوم)",
        "ES",
        "EF",
        "LS",
        "LF",
        "السماحية الكلية",
        "السماحية الحرة",
        "العلاقات السابقة",
        "حرج",
        "كمية BOQ",
        "الوحدة",
        "المعدل/اليوم",
        "مصدر المدة",
      ]
    : [
        "ID",
        "Name",
        "WBS",
        "Duration (d)",
        "ES",
        "EF",
        "LS",
        "LF",
        "Total Float",
        "Free Float",
        "Predecessors",
        "Critical",
        "BOQ Qty",
        "Unit",
        "Rate/Day",
        "Duration Source",
      ];

  const actWidths = [12, 34, 24, 12, 13, 13, 13, 13, 12, 12, 28, 9, 13, 10, 12, 15];

  const mapActivityCells = (a: ScheduleGeneratorResult["activities"][number]): XLSX.CellObject[] => [
    makeTextCell(a.activityCode),
    makeTextCell(a.taskName),
    makeTextCell(
      [getTradeLabel(a.wbsTrade, locale), a.wbsCategory].filter(Boolean).join(" / ")
    ),
    makeNumCell(a.durationDays, true),
    makeDateCell(a.earlyStart),
    makeDateCell(a.earlyFinish),
    makeDateCell(a.lateStart),
    makeDateCell(a.lateFinish),
    makeNumCell(a.totalFloatDays, true),
    makeNumCell(a.freeFloatDays, true),
    makeTextCell(formatPredecessorsForCode(a.activityCode, result.links)),
    makeTextCell(a.isCritical ? (isAr ? "نعم" : "Yes") : isAr ? "لا" : "No"),
    makeNumCell(a.plannedQty, false),
    makeTextCell(a.unit),
    makeNumCell(a.productivityRate, false),
    makeTextCell(a.rateSource),
  ];

  // ---- Sheet 2: Activity List ----
  const wsActs: XLSX.WorkSheet = {};
  writeRow(wsActs, 0, actHeaders.map((h) => makeTextCell(h)));
  result.activities.forEach((a, idx) => {
    writeRow(wsActs, idx + 1, mapActivityCells(a));
  });
  finalizeSheet(wsActs, result.activities.length + 1, actWidths, locale, true);
  XLSX.utils.book_append_sheet(
    wb,
    wsActs,
    sanitizeSheetName(isAr ? "قائمة الأنشطة" : "Activity List")
  );

  // ---- Sheet 3: Critical Path (ordered by ES, then ID) ----
  const criticalActs = result.activities
    .filter((a) => a.isCritical)
    .sort((a, b) => {
      const esCmp = (a.earlyStart ?? "").localeCompare(b.earlyStart ?? "");
      if (esCmp !== 0) return esCmp;
      return a.activityCode.localeCompare(b.activityCode);
    });
  const wsCrit: XLSX.WorkSheet = {};
  writeRow(wsCrit, 0, actHeaders.map((h) => makeTextCell(h)));
  criticalActs.forEach((a, idx) => {
    writeRow(wsCrit, idx + 1, mapActivityCells(a));
  });
  finalizeSheet(wsCrit, criticalActs.length + 1, actWidths, locale, true);
  XLSX.utils.book_append_sheet(
    wb,
    wsCrit,
    sanitizeSheetName(isAr ? "المسار الحرج" : "Critical Path")
  );

  // ---- Sheet 4: Milestones ----
  const milestones = result.activities.filter(
    (a) => a.taskType === "TT_Mile" || a.taskType === "TT_FinMile"
  );
  const wsMiles: XLSX.WorkSheet = {};
  const mileHeaders = isAr
    ? ["الرمز", "اسم المعلم", "النوع", "ES", "EF", "LS", "LF", "السماحية الكلية"]
    : ["ID", "Milestone", "Type", "ES", "EF", "LS", "LF", "Total Float"];
  writeRow(wsMiles, 0, mileHeaders.map((h) => makeTextCell(h)));
  milestones.forEach((m, idx) => {
    writeRow(wsMiles, idx + 1, [
      makeTextCell(m.activityCode),
      makeTextCell(m.taskName),
      makeTextCell(m.taskType),
      makeDateCell(m.earlyStart),
      makeDateCell(m.earlyFinish),
      makeDateCell(m.lateStart),
      makeDateCell(m.lateFinish),
      makeNumCell(m.totalFloatDays, true),
    ]);
  });
  finalizeSheet(
    wsMiles,
    milestones.length + 1,
    [14, 30, 14, 13, 13, 13, 13, 14],
    locale,
    true
  );
  XLSX.utils.book_append_sheet(
    wb,
    wsMiles,
    sanitizeSheetName(isAr ? "المعالم" : "Milestones")
  );

  return wb;
}

export function serializeGeneratedScheduleXlsxBytes(params: {
  result: ScheduleGeneratorResult;
  projectName: string;
  projectCode: string;
  locale?: Locale;
}): Uint8Array {
  const wb = buildGeneratedScheduleWorkbook(params);
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer | Uint8Array;
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}
