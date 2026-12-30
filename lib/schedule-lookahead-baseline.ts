/**
 * Pure, Deterministic 3-Week Look-Ahead & Schedule Baseline Variance Engine (Phase 11A-2).
 *
 * Guarantees:
 * - Zero database calls, zero LLM/AI calls, ZERO cost/SAR fields.
 * - Look-Ahead window: `todayIso` through `todayIso + 20` calendar days (21 days inclusive, Asia/Riyadh).
 * - Unfinished overdue activities (`finishDate < todayIso` and not completed) are flagged separately.
 * - Baseline matching uses normalized activity codes (`code.trim().toUpperCase()`).
 * - Finish variance = `currentFinish - baselineFinish` in calendar days (positive = delay, negative = ahead).
 * - Duplicate activity codes in the current schedule are explicitly detected and reported.
 * - Added (current-only) and removed (baseline-only) activities are explicitly listed.
 */

import { addCalendarDays, diffCalendarDays, isValidIsoDate } from "./saudi-calendar";

export interface ScheduleActivitySnapshot {
  activityCode: string;
  taskName: string;
  wbsLabel: string | null;
  statusCode: string;
  /** Inclusive display start date (YYYY-MM-DD). */
  startDate: string | null;
  /** Inclusive display finish date (YYYY-MM-DD). */
  finishDate: string | null;
  durationDays: number | null;
  totalFloatDays?: number | null;
  isMilestone: boolean;
  isCritical: boolean;
}

export interface ScheduleBaselineRecord {
  id: string;
  project_id: string;
  baseline_name: string;
  source_type: "p6" | "generated";
  source_id: string;
  data_date: string | null;
  is_comparison_baseline: boolean;
  activity_count: number;
  notes: string | null;
  created_by: string;
  created_at: string;
}

export interface ScheduleBaselineActivityRecord {
  id: string;
  baseline_id: string;
  activity_code: string;
  normalized_code: string;
  task_name: string;
  wbs_label: string | null;
  start_date: string | null;
  finish_date: string | null;
  duration_days: number | null;
  is_milestone: boolean;
  is_critical: boolean;
  sort_order: number;
}

export interface LookAheadActivityItem extends ScheduleActivitySnapshot {
  isOverdue: boolean;
  /** Positive calendar days past finishDate for overdue unfinished activities. */
  overdueDays: number | null;
  startsInWindow: boolean;
  finishesInWindow: boolean;
}

export interface ThreeWeekLookAheadResult {
  windowStartIso: string;
  windowEndIso: string;
  overdueActivities: LookAheadActivityItem[];
  windowActivities: LookAheadActivityItem[];
  totalActionableCount: number;
}

export interface BaselineMatchedActivity {
  normalizedCode: string;
  activityCode: string;
  taskName: string;
  wbsLabel: string | null;
  statusCode: string;
  baselineStart: string | null;
  baselineFinish: string | null;
  currentStart: string | null;
  currentFinish: string | null;
  /** currentFinish - baselineFinish in calendar days (positive = delay, negative = ahead). */
  finishVarianceDays: number | null;
  isCritical: boolean;
  isMilestone: boolean;
}

export interface BaselineComparisonResult {
  matched: BaselineMatchedActivity[];
  addedActivities: ScheduleActivitySnapshot[];
  removedActivities: ScheduleBaselineActivityRecord[];
  duplicateCurrentCodes: string[];
  summary: {
    matchedCount: number;
    delayedCount: number;
    aheadCount: number;
    onTimeCount: number;
    missingDateCount: number;
    addedCount: number;
    removedCount: number;
    maxDelayDays: number | null;
  };
}

export function normalizeActivityCode(code: string): string {
  return code.trim().toUpperCase();
}

export function isActivityCompleted(statusCode: string): boolean {
  const norm = statusCode.trim().toUpperCase();
  return norm === "TK_COMPLETE" || norm === "COMPLETED" || norm === "DONE";
}

/**
 * Computes the deterministic 3-Week Look-Ahead (`todayIso .. todayIso + 20`, 21 days inclusive)
 * and separately flags unfinished overdue activities (`finishDate < todayIso`).
 */
export function computeThreeWeekLookAhead(
  activities: ReadonlyArray<ScheduleActivitySnapshot>,
  todayIso: string
): ThreeWeekLookAheadResult {
  if (!isValidIsoDate(todayIso)) {
    throw new Error(`INVALID_TODAY_ISO: ${todayIso}`);
  }

  const windowStartIso = todayIso;
  const windowEndIso = addCalendarDays(todayIso, 20);

  const overdueActivities: LookAheadActivityItem[] = [];
  const windowActivities: LookAheadActivityItem[] = [];

  for (const act of activities) {
    if (isActivityCompleted(act.statusCode)) {
      continue;
    }

    const start = act.startDate && isValidIsoDate(act.startDate) ? act.startDate : null;
    const finish = act.finishDate && isValidIsoDate(act.finishDate) ? act.finishDate : null;
    const effectiveStart = start ?? finish;
    const effectiveFinish = finish ?? start;

    if (!effectiveStart || !effectiveFinish) {
      continue;
    }

    // Unfinished overdue: finish date is strictly before today
    if (effectiveFinish < windowStartIso) {
      const overdueDays = diffCalendarDays(effectiveFinish, windowStartIso);
      overdueActivities.push({
        ...act,
        isOverdue: true,
        overdueDays,
        startsInWindow: false,
        finishesInWindow: false,
      });
      continue;
    }

    // Overlaps [windowStartIso, windowEndIso] inclusive
    if (effectiveStart <= windowEndIso && effectiveFinish >= windowStartIso) {
      windowActivities.push({
        ...act,
        isOverdue: false,
        overdueDays: null,
        startsInWindow: effectiveStart >= windowStartIso && effectiveStart <= windowEndIso,
        finishesInWindow: effectiveFinish >= windowStartIso && effectiveFinish <= windowEndIso,
      });
    }
  }

  overdueActivities.sort((a, b) => {
    const finCmp = (a.finishDate ?? "").localeCompare(b.finishDate ?? "");
    if (finCmp !== 0) return finCmp;
    return a.activityCode.localeCompare(b.activityCode);
  });

  windowActivities.sort((a, b) => {
    const startCmp = (a.startDate ?? a.finishDate ?? "").localeCompare(
      b.startDate ?? b.finishDate ?? ""
    );
    if (startCmp !== 0) return startCmp;
    return a.activityCode.localeCompare(b.activityCode);
  });

  return {
    windowStartIso,
    windowEndIso,
    overdueActivities,
    windowActivities,
    totalActionableCount: overdueActivities.length + windowActivities.length,
  };
}

/**
 * Compares the current active schedule against an immutable baseline snapshot
 * by normalized activity code (`upper(trim(code))`).
 *
 * Finish variance = `currentFinish - baselineFinish` in calendar days:
 *   - Positive (> 0) = delay
 *   - Negative (< 0) = ahead of baseline
 *   - 0 = on time
 */
export function compareScheduleWithBaseline(
  currentActivities: ReadonlyArray<ScheduleActivitySnapshot>,
  baselineActivities: ReadonlyArray<ScheduleBaselineActivityRecord>
): BaselineComparisonResult {
  const currentByCode = new Map<string, ScheduleActivitySnapshot>();
  const duplicateSet = new Set<string>();

  for (const act of currentActivities) {
    const norm = normalizeActivityCode(act.activityCode);
    if (!norm) continue;
    if (currentByCode.has(norm)) {
      duplicateSet.add(norm);
    } else {
      currentByCode.set(norm, act);
    }
  }

  const baselineByCode = new Map<string, ScheduleBaselineActivityRecord>();
  for (const b of baselineActivities) {
    const norm = normalizeActivityCode(b.normalized_code || b.activity_code);
    if (!norm) continue;
    baselineByCode.set(norm, b);
  }

  const matched: BaselineMatchedActivity[] = [];
  const addedActivities: ScheduleActivitySnapshot[] = [];
  const removedActivities: ScheduleBaselineActivityRecord[] = [];

  let delayedCount = 0;
  let aheadCount = 0;
  let onTimeCount = 0;
  let missingDateCount = 0;
  let maxDelayDays: number | null = null;

  for (const [norm, cur] of currentByCode.entries()) {
    const base = baselineByCode.get(norm);
    if (!base) {
      addedActivities.push(cur);
      continue;
    }

    const baseFin =
      base.finish_date && isValidIsoDate(base.finish_date) ? base.finish_date : null;
    const curFin =
      cur.finishDate && isValidIsoDate(cur.finishDate) ? cur.finishDate : null;

    let finishVarianceDays: number | null = null;
    if (baseFin && curFin) {
      // diffCalendarDays(a, b) returns b - a, so diffCalendarDays(baseFin, curFin) = curFin - baseFin
      finishVarianceDays = diffCalendarDays(baseFin, curFin);
      if (finishVarianceDays > 0) {
        delayedCount += 1;
        if (maxDelayDays === null || finishVarianceDays > maxDelayDays) {
          maxDelayDays = finishVarianceDays;
        }
      } else if (finishVarianceDays < 0) {
        aheadCount += 1;
      } else {
        onTimeCount += 1;
      }
    } else {
      missingDateCount += 1;
    }

    matched.push({
      normalizedCode: norm,
      activityCode: cur.activityCode,
      taskName: cur.taskName,
      wbsLabel: cur.wbsLabel ?? base.wbs_label,
      statusCode: cur.statusCode,
      baselineStart: base.start_date,
      baselineFinish: baseFin,
      currentStart: cur.startDate,
      currentFinish: curFin,
      finishVarianceDays,
      isCritical: cur.isCritical,
      isMilestone: cur.isMilestone,
    });
  }

  for (const [norm, base] of baselineByCode.entries()) {
    if (!currentByCode.has(norm)) {
      removedActivities.push(base);
    }
  }

  matched.sort((a, b) => {
    const varA = a.finishVarianceDays ?? -999999;
    const varB = b.finishVarianceDays ?? -999999;
    if (varB !== varA) return varB - varA;
    return a.activityCode.localeCompare(b.activityCode);
  });

  addedActivities.sort((a, b) => a.activityCode.localeCompare(b.activityCode));
  removedActivities.sort((a, b) => a.activity_code.localeCompare(b.activity_code));

  return {
    matched,
    addedActivities,
    removedActivities,
    duplicateCurrentCodes: Array.from(duplicateSet).sort(),
    summary: {
      matchedCount: matched.length,
      delayedCount,
      aheadCount,
      onTimeCount,
      missingDateCount,
      addedCount: addedActivities.length,
      removedCount: removedActivities.length,
      maxDelayDays,
    },
  };
}
