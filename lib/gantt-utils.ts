/**
 * Pure, deterministic Gantt chart geometry, filtering, and warning translation helpers.
 *
 * Rules:
 * - Zero React/DOM/DB imports — safe for Vitest and client components.
 * - Time axis is ALWAYS LTR (earlier date -> smaller X in pixels, even under Arabic RTL).
 * - All date arithmetic delegates to UTC `YYYY-MM-DD` helpers from `lib/saudi-calendar.ts`.
 */

import type {
  CpmGraphDiagnostics,
  CpmPredType,
  P6ActivityComparisonRow,
  P6VarianceCause,
} from "./cpm-engine";
import {
  addCalendarDays,
  diffCalendarDays,
  isValidIsoDate,
  type ScheduleWarning,
} from "./saudi-calendar";
import type { Locale } from "./i18n";

export type GanttZoom = "week" | "month" | "quarter";

export const ZOOM_PX_PER_DAY: Readonly<Record<GanttZoom, number>> = {
  week: 28,
  month: 10,
  quarter: 4,
};

export interface P6CpmGanttRelationLink {
  activityId: string;
  taskCode: string;
  taskName: string;
  type: CpmPredType;
  lagHours: number | null;
}

export interface P6CpmGanttRow {
  id: string;
  taskCode: string;
  taskName: string;
  taskType: string;
  statusCode: string;
  wbsId: string | null;
  wbsName: string | null;
  discipline?: string | null;
  calendarId: string;
  calendarName: string;
  calendarSource: "p6" | "saudi_fallback";
  dayHrCnt: number;
  remainingDurationDays: number;
  remainingDurationHours: number | null;
  actualStart: string | null;
  actualFinish: string | null;
  earlyStart: string | null;
  earlyFinish: string | null;
  lateStart: string | null;
  lateFinish: string | null;
  totalFloatDays: number | null;
  freeFloatDays: number | null;
  isCritical: boolean;
  isNearCritical: boolean;
  isCycleAffected: boolean;
  isMilestone: boolean;
  isSummaryOrLoe: boolean;
  constraintType: string | null;
  constraintDate: string | null;
  constraintType2: string | null;
  constraintDate2: string | null;
  comparison: P6ActivityComparisonRow;
  predecessors: P6CpmGanttRelationLink[];
  successors: P6CpmGanttRelationLink[];
}

export interface P6CpmWbsOption {
  id: string;
  shortName: string;
  name: string;
  depth: number;
}

export interface P6CpmGanttBatchMeta {
  id: string;
  fileName: string;
  projShortName: string;
  dataDate: string | null;
  planStartDate: string | null;
  planEndDate: string | null;
  importedAt: string;
  taskCount: number;
}

export interface P6CpmGanttSummary {
  total: number;
  critical: number;
  nearCritical: number;
  completed: number;
  inProgress: number;
  notStarted: number;
  milestones: number;
  cycleAffected: number;
  varianceCount: number;
  unexplainedVariances: number;
}

export type P6CpmGanttPayload =
  | {
      status: "ready";
      projectName?: string | null;
      projectCode?: string | null;
      batch: P6CpmGanttBatchMeta;
      todayIso: string;
      dataDate: string;
      projectEarlyStart: string | null;
      projectEarlyFinish: string | null;
      projectLateFinish: string | null;
      mustFinishBy: string | null;
      nearCriticalDays: number;
      hasDiscipline: boolean;
      disciplines: string[];
      wbsOptions: P6CpmWbsOption[];
      rows: P6CpmGanttRow[];
      diagnostics: CpmGraphDiagnostics;
      warnings: ScheduleWarning[];
      summary: P6CpmGanttSummary;
    }
  | {
      status:
        | "no_active_batch"
        | "missing_data_date"
        | "schema_missing"
        | "forbidden"
        | "error";
      projectName?: string | null;
      projectCode?: string | null;
      batch?: P6CpmGanttBatchMeta | null;
      todayIso: string;
      messageAr: string;
      messageEn: string;
    };

// ============================================================================
// Filters
// ============================================================================

export interface GanttFilterState {
  wbsId: string; // "all" or WBS ID
  search: string;
  discipline: string; // "all" or discipline
  criticalOnly: boolean;
}

export function filterGanttRows(
  rows: ReadonlyArray<P6CpmGanttRow>,
  filters: GanttFilterState
): P6CpmGanttRow[] {
  const q = filters.search.trim().toLowerCase();
  return rows.filter((row) => {
    if (filters.criticalOnly && !row.isCritical) {
      return false;
    }
    if (filters.wbsId !== "all" && row.wbsId !== filters.wbsId) {
      return false;
    }
    if (
      filters.discipline !== "all" &&
      (row.discipline ?? "") !== filters.discipline
    ) {
      return false;
    }
    if (q.length > 0) {
      const hay = `${row.id} ${row.taskCode} ${row.taskName} ${row.wbsName ?? ""}`.toLowerCase();
      if (!hay.includes(q)) {
        return false;
      }
    }
    return true;
  });
}

// ============================================================================
// LTR Time Axis Geometry (Always Left-to-Right)
// ============================================================================

export interface GanttTimeDomain {
  startIso: string;
  endIso: string;
  totalDays: number;
  pxPerDay: number;
  totalWidthPx: number;
}

export function computeTimeDomain(params: {
  rows: ReadonlyArray<Pick<P6CpmGanttRow, "earlyStart" | "earlyFinish" | "actualStart" | "actualFinish">>;
  dataDate: string;
  todayIso: string;
  zoom: GanttZoom;
}): GanttTimeDomain {
  const pxPerDay = ZOOM_PX_PER_DAY[params.zoom];
  let minDate = params.dataDate;
  let maxDate = params.dataDate;

  const consider = (d: string | null | undefined) => {
    if (!d || !isValidIsoDate(d)) return;
    if (d < minDate) minDate = d;
    if (d > maxDate) maxDate = d;
  };

  // Only include today if reasonably close (within 180 days of schedule) so old schedules stay readable
  for (const r of params.rows) {
    consider(r.earlyStart);
    consider(r.earlyFinish);
    consider(r.actualStart);
    consider(r.actualFinish);
  }

  if (
    isValidIsoDate(params.todayIso) &&
    diffCalendarDays(minDate, params.todayIso) >= -180 &&
    diffCalendarDays(maxDate, params.todayIso) <= 180
  ) {
    consider(params.todayIso);
  }

  const padBefore = params.zoom === "week" ? 5 : params.zoom === "month" ? 10 : 21;
  const padAfter = params.zoom === "week" ? 10 : params.zoom === "month" ? 21 : 45;

  const startIso = addCalendarDays(minDate, -padBefore);
  const endIso = addCalendarDays(maxDate, padAfter);
  const totalDays = Math.max(14, diffCalendarDays(startIso, endIso) + 1);
  const totalWidthPx = Math.max(600, totalDays * pxPerDay);

  return {
    startIso,
    endIso,
    totalDays,
    pxPerDay,
    totalWidthPx,
  };
}

/**
 * Pure LTR date-to-X mapping in pixels from `domainStartIso`.
 * Strictly monotonic left-to-right regardless of UI locale/RTL.
 */
export function dateToX(
  dateIso: string,
  domainStartIso: string,
  zoom: GanttZoom
): number {
  return diffCalendarDays(domainStartIso, dateIso) * ZOOM_PX_PER_DAY[zoom];
}

export interface GanttBarSegment {
  leftPx: number;
  widthPx: number;
}

/**
 * Maps an inclusive `[startIso, endIso]` date range to an LTR bar `{ leftPx, widthPx }`.
 */
export function spanToBarGeometry(
  startIso: string,
  endIsoInclusive: string,
  domainStartIso: string,
  zoom: GanttZoom
): GanttBarSegment {
  const pxPerDay = ZOOM_PX_PER_DAY[zoom];
  const leftPx = dateToX(startIso, domainStartIso, zoom);
  const spanDays = Math.max(1, diffCalendarDays(startIso, endIsoInclusive) + 1);
  return {
    leftPx,
    widthPx: Math.max(4, spanDays * pxPerDay),
  };
}

export interface InProgressBarSegments {
  actual: GanttBarSegment | null;
  remaining: GanttBarSegment | null;
}

/**
 * Splits an in-progress (`TK_Active`) activity into its actual (completed-to-date)
 * and remaining portions relative to `dataDate`.
 */
export function computeInProgressSegments(
  row: Pick<P6CpmGanttRow, "statusCode" | "actualStart" | "earlyStart" | "earlyFinish">,
  dataDate: string,
  domainStartIso: string,
  zoom: GanttZoom
): InProgressBarSegments {
  if (row.statusCode !== "TK_Active" || !row.earlyFinish) {
    return { actual: null, remaining: null };
  }

  const start = row.actualStart ?? row.earlyStart;
  if (!start) {
    return { actual: null, remaining: null };
  }

  const dayBeforeDataDate = addCalendarDays(dataDate, -1);
  let actual: GanttBarSegment | null = null;
  if (start <= dayBeforeDataDate) {
    const actualEnd = dayBeforeDataDate < row.earlyFinish ? dayBeforeDataDate : row.earlyFinish;
    actual = spanToBarGeometry(start, actualEnd, domainStartIso, zoom);
  }

  let remaining: GanttBarSegment | null = null;
  const remStart = dataDate > start ? dataDate : start;
  if (remStart <= row.earlyFinish) {
    remaining = spanToBarGeometry(remStart, row.earlyFinish, domainStartIso, zoom);
  }

  return { actual, remaining };
}

// ============================================================================
// Timeline Ticks (Major & Minor Headers)
// ============================================================================

export interface TimelineTick {
  key: string;
  label: string;
  leftPx: number;
  widthPx: number;
}

const MONTH_NAMES_EN = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

const MONTH_NAMES_AR = [
  "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
  "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
] as const;

export function buildTimelineTicks(
  domain: GanttTimeDomain,
  zoom: GanttZoom,
  locale: Locale
): { major: TimelineTick[]; minor: TimelineTick[] } {
  const major: TimelineTick[] = [];
  const minor: TimelineTick[] = [];
  const monthNames = locale === "ar" ? MONTH_NAMES_AR : MONTH_NAMES_EN;

  // Build month-level buckets across [startIso, endIso]
  let curYear = Number(domain.startIso.slice(0, 4));
  let curMonth = Number(domain.startIso.slice(5, 7)); // 1..12
  const endYear = Number(domain.endIso.slice(0, 4));
  const endMonth = Number(domain.endIso.slice(5, 7));

  while (curYear < endYear || (curYear === endYear && curMonth <= endMonth)) {
    const mStart = `${String(curYear).padStart(4, "0")}-${String(curMonth).padStart(2, "0")}-01`;
    const nextY = curMonth === 12 ? curYear + 1 : curYear;
    const nextM = curMonth === 12 ? 1 : curMonth + 1;
    const nextMStart = `${String(nextY).padStart(4, "0")}-${String(nextM).padStart(2, "0")}-01`;
    const mEnd = addCalendarDays(nextMStart, -1);

    const clampedStart = mStart < domain.startIso ? domain.startIso : mStart;
    const clampedEnd = mEnd > domain.endIso ? domain.endIso : mEnd;

    if (clampedStart <= clampedEnd) {
      const leftPx = dateToX(clampedStart, domain.startIso, zoom);
      const widthPx =
        (diffCalendarDays(clampedStart, clampedEnd) + 1) * domain.pxPerDay;
      const label = `${monthNames[curMonth - 1]} ${curYear}`;

      if (zoom === "quarter") {
        minor.push({ key: `m-${curYear}-${curMonth}`, label: monthNames[curMonth - 1], leftPx, widthPx });
      } else {
        major.push({ key: `M-${curYear}-${curMonth}`, label, leftPx, widthPx });
      }
    }

    curYear = nextY;
    curMonth = nextM;
  }

  if (zoom === "quarter") {
    // Major = Quarters (Q1..Q4)
    let qYear = Number(domain.startIso.slice(0, 4));
    let qIdx = Math.floor((Number(domain.startIso.slice(5, 7)) - 1) / 3); // 0..3
    const endQYear = Number(domain.endIso.slice(0, 4));
    const endQIdx = Math.floor((Number(domain.endIso.slice(5, 7)) - 1) / 3);

    while (qYear < endQYear || (qYear === endQYear && qIdx <= endQIdx)) {
      const startMonth = qIdx * 3 + 1;
      const qStart = `${String(qYear).padStart(4, "0")}-${String(startMonth).padStart(2, "0")}-01`;
      const nextQYear = qIdx === 3 ? qYear + 1 : qYear;
      const nextQMonth = qIdx === 3 ? 1 : startMonth + 3;
      const qEnd = addCalendarDays(
        `${String(nextQYear).padStart(4, "0")}-${String(nextQMonth).padStart(2, "0")}-01`,
        -1
      );
      const clampedStart = qStart < domain.startIso ? domain.startIso : qStart;
      const clampedEnd = qEnd > domain.endIso ? domain.endIso : qEnd;
      if (clampedStart <= clampedEnd) {
        major.push({
          key: `Q-${qYear}-${qIdx + 1}`,
          label: locale === "ar" ? `ر${qIdx + 1} ${qYear}` : `Q${qIdx + 1} ${qYear}`,
          leftPx: dateToX(clampedStart, domain.startIso, zoom),
          widthPx: (diffCalendarDays(clampedStart, clampedEnd) + 1) * domain.pxPerDay,
        });
      }
      qYear = nextQYear;
      qIdx = (qIdx + 1) % 4;
    }
  } else {
    // Minor = 7-day week columns for week & month zoom
    let cursor = domain.startIso;
    let idx = 0;
    while (cursor <= domain.endIso) {
      const endOfStep = addCalendarDays(cursor, 6);
      const clampedEnd = endOfStep > domain.endIso ? domain.endIso : endOfStep;
      const leftPx = dateToX(cursor, domain.startIso, zoom);
      const widthPx =
        (diffCalendarDays(cursor, clampedEnd) + 1) * domain.pxPerDay;
      minor.push({
        key: `w-${idx}-${cursor}`,
        label: cursor.slice(5), // MM-DD
        leftPx,
        widthPx,
      });
      cursor = addCalendarDays(cursor, 7);
      idx += 1;
    }
  }

  return { major, minor };
}

// ============================================================================
// Warning & Variance Cause Translations (AR / EN)
// ============================================================================

export function translateScheduleWarning(
  warning: ScheduleWarning,
  locale: Locale
): string {
  const p = warning.params ?? {};
  const isAr = locale === "ar";

  switch (warning.code) {
    case "CALENDAR_FALLBACK_SAUDI":
      return isAr
        ? `تم استخدام التقويم السعودي الافتراضي (السبت–الخميس، 8 ساعات) لغياب بيانات تقويم P6 (${String(p.reason ?? "")}).`
        : `Fell back to Saudi standard calendar (Sat–Thu, 8h/day) due to ${String(p.reason ?? "missing P6 calendar")}.`;
    case "CALENDAR_DEFAULT_DAY_HOURS":
      return isAr
        ? `تم افتراض ${String(p.assumedDayHrCnt ?? 8)} ساعات عمل/يوم للتقويم ${String(p.calendarId ?? "")}.`
        : `Assumed ${String(p.assumedDayHrCnt ?? 8)} working hours/day for calendar ${String(p.calendarId ?? "")}.`;
    case "SAUDI_CALENDAR_YEAR_MISSING":
      return isAr
        ? `سنة ${String(p.year ?? "")} غير موجودة في إعدادات الأعياد السعودية؛ لم تُحتسب إجازات العيد لهذه السنة.`
        : `Year ${String(p.year ?? "")} is missing from Saudi Eid configuration; Eid holidays were not applied for this year.`;
    case "SAUDI_CALENDAR_YEAR_UNCONFIRMED":
      return isAr
        ? `تواريخ رمضان والعيد لسنة ${String(p.year ?? "")} تقديرية (أم القرى) ولم تُؤكَّد رسمياً بعد.`
        : `Ramadan/Eid dates for ${String(p.year ?? "")} are Umm al-Qura projections (not yet officially confirmed).`;
    case "SAUDI_RAMADAN_OVERLAP":
      return isAr
        ? `يتداخل النشاط مع شهر رمضان ${String(p.year ?? "")} (${String(p.ramadanStart ?? "")} إلى ${String(p.ramadanEnd ?? "")}): الحد النظامي 6 ساعات/يوم و36 ساعة/أسبوع للعمال المسلمين (تنبيه فقط، لا يغيّر التواريخ).`
        : `Overlaps Ramadan ${String(p.year ?? "")} (${String(p.ramadanStart ?? "")} to ${String(p.ramadanEnd ?? "")}): 6h/day, 36h/week for Muslim workers (info only, no date change).`;
    case "SAUDI_MIDDAY_OUTDOOR_BAN":
      return isAr
        ? `يتداخل النشاط مع فترة حظر العمل تحت أشعة الشمس (${String(p.banStart ?? "")} إلى ${String(p.banEnd ?? "")}، 12:00–15:00 إذا كان العمل مكشوفاً).`
        : `Overlaps Saudi midday outdoor work ban (${String(p.banStart ?? "")} to ${String(p.banEnd ?? "")}, 12:00–15:00 if outdoor).`;
    case "NON_INTEGER_DURATION":
      return isAr
        ? `مدة غير صحيحة (${String(p.hours ?? "")} ساعة ÷ ${String(p.dayHrCnt ?? "")}) تم تقريبها بعيداً عن الصفر إلى ${String(p.roundedDays ?? "")} يوم عمل.`
        : `Non-integer duration (${String(p.hours ?? "")}h ÷ ${String(p.dayHrCnt ?? "")}h/d) rounded away from zero to ${String(p.roundedDays ?? "")} working days.`;
    case "NON_INTEGER_LAG":
      return isAr
        ? `تأخير علاقة غير صحيح (${String(p.hours ?? "")} ساعة) تم تقريبه بعيداً عن الصفر إلى ${String(p.roundedDays ?? "")} يوم عمل.`
        : `Non-integer link lag (${String(p.hours ?? "")}h) rounded away from zero to ${String(p.roundedDays ?? "")} working days.`;
    case "RESOURCE_CALENDAR_UNSUPPORTED":
      return isAr
        ? `نشاط من نوع TT_Rsrc (${String(p.taskCode ?? "")}): تقاويم الموارد غير مدعومة، تم استخدام تقويم النشاط.`
        : `Resource-dependent task TT_Rsrc (${String(p.taskCode ?? "")}): resource calendars unsupported; used activity calendar.`;
    case "CYCLE_DETECTED":
      return isAr
        ? `تم رصد حلقة منطقية (Cycle) تمنع حساب التواريخ للأنشطة المتأثرة: ${String(p.path ?? "")}`
        : `Circular dependency detected (affected activities have no computed dates): ${String(p.path ?? "")}`;
    case "SELF_LINK":
      return isAr
        ? `تم تجاهل علاقة ذاتية للنشاط مع نفسه (${String(p.type ?? "")}).`
        : `Ignored self-referencing link (${String(p.type ?? "")}).`;
    case "DUPLICATE_LINK":
      return isAr
        ? `تم تجاهل علاقة مكررة (${String(p.predecessorId ?? "")} → ${String(p.successorId ?? "")}).`
        : `Ignored duplicate link (${String(p.predecessorId ?? "")} → ${String(p.successorId ?? "")}).`;
    case "DANGLING_LINK":
      return isAr
        ? `تم تجاهل علاقة تشير إلى نشاط غير موجود (${String(p.predecessorId ?? "")} → ${String(p.successorId ?? "")}).`
        : `Ignored dangling link referencing missing activity (${String(p.predecessorId ?? "")} → ${String(p.successorId ?? "")}).`;
    case "EXTERNAL_LINK":
      return isAr
        ? `تم تجاهل علاقة خارجية عبر المشاريع (${String(p.predecessorId ?? "")} → ${String(p.successorId ?? "")}).`
        : `Ignored external cross-project link (${String(p.predecessorId ?? "")} → ${String(p.successorId ?? "")}).`;
    case "OPEN_END_NO_PREDECESSOR":
      return isAr
        ? `نهاية مفتوحة: النشاط ${String(p.taskCode ?? "")} ليس له أنشطة سابقة.`
        : `Open end: activity ${String(p.taskCode ?? "")} has no predecessors.`;
    case "OPEN_END_NO_SUCCESSOR":
      return isAr
        ? `نهاية مفتوحة: النشاط ${String(p.taskCode ?? "")} ليس له أنشطة لاحقة.`
        : `Open end: activity ${String(p.taskCode ?? "")} has no successors.`;
    case "UNSUPPORTED_CONSTRAINT":
      return isAr
        ? `قيد غير مدعوم (${String(p.constraintType ?? "")}) تم تجاهله.`
        : `Unsupported constraint (${String(p.constraintType ?? "")}) was ignored.`;
    case "INVALID_CONSTRAINT_DATE":
      return isAr
        ? `تاريخ قيد غير صالح للقيد ${String(p.constraintType ?? "")}.`
        : `Invalid constraint date for ${String(p.constraintType ?? "")}.`;
    case "CONSTRAINT_BROKEN_LOGIC":
      return isAr
        ? `القيد الإلزامي ${String(p.constraintType ?? "")} (${String(p.constraintDate ?? "")}) كسر المنطق الشبكي للنشاط.`
        : `Mandatory constraint ${String(p.constraintType ?? "")} (${String(p.constraintDate ?? "")}) overrode network logic.`;
    case "INCONSISTENT_ACTUALS":
      return isAr
        ? `تواريخ فعلية غير متسقة (${String(p.reason ?? "")}).`
        : `Inconsistent actual dates (${String(p.reason ?? "")}).`;
    case "OUT_OF_SEQUENCE_PROGRESS":
      return isAr
        ? `تقدم خارج التسلسل (Out-of-Sequence): النشاط السابق ${String(p.predecessorId ?? "")} غير مكتمل.`
        : `Out-of-sequence progress: predecessor ${String(p.predecessorId ?? "")} is not complete (Retained Logic applied).`;
    default:
      return isAr
        ? `تحذير جدولة (${warning.code}).`
        : `Schedule warning (${warning.code}).`;
  }
}

export function translateVarianceCause(
  cause: P6VarianceCause,
  locale: Locale
): string {
  const isAr = locale === "ar";
  switch (cause) {
    case "calendar_fallback_saudi":
      return isAr ? "استخدام التقويم السعودي الافتراضي" : "Saudi fallback calendar used";
    case "non_integer_duration":
      return isAr ? "تقريب مدة غير صحيحة" : "Non-integer duration rounded";
    case "non_integer_lag":
      return isAr ? "تقريب تأخير علاقة غير صحيح" : "Non-integer lag rounded";
    case "resource_calendar_unsupported":
      return isAr ? "تقويم الموارد (TT_Rsrc) غير مدعوم" : "Resource calendar (TT_Rsrc) unsupported";
    case "unsupported_constraint":
      return isAr ? "قيد غير مدعوم (مثل CS_ALAP)" : "Unsupported constraint (e.g. CS_ALAP)";
    case "out_of_sequence_progress":
      return isAr ? "تقدم خارج التسلسل (Retained Logic)" : "Out-of-sequence progress (Retained Logic)";
    case "inconsistent_actuals":
      return isAr ? "تواريخ فعلية غير متسقة" : "Inconsistent actual dates";
    case "cycle_affected":
      return isAr ? "متأثر بحلقة منطقية (Cycle)" : "Affected by circular dependency";
    case "missing_p6_data":
      return isAr ? "بيانات P6 غير متوفرة للمقارنة" : "Imported P6 dates/float missing";
    case "unexplained":
      return isAr ? "غير مفسّر (تحقق من إعدادات P6)" : "Unexplained (check P6 settings)";
  }
}
