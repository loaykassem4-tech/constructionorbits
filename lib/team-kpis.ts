/**
 * Pure, deterministic Team Performance KPI Engine for Construction Orbits (COC).
 *
 * Rules:
 * - Zero database calls, zero side effects, zero SAR / financial / salary fields.
 * - All calendar date comparisons use Asia/Riyadh YYYY-MM-DD dates.
 * - Zero denominator ALWAYS returns `null` (displayed as "—"), never 0% or 100%.
 * - Procurement follow-up % is strictly a TEAM KPI (never in individual reviews).
 * - Staff utilization % is `null` ("N/A") until a verified workers -> user_profiles link exists.
 */

export type TaskPriority = "low" | "medium" | "high" | "critical";
export type TaskStatus =
  | "todo"
  | "in_progress"
  | "blocked"
  | "done"
  | "cancelled";

export interface KpiPeriodInput {
  /** Inclusive period start (YYYY-MM-DD, Asia/Riyadh). */
  periodStart: string;
  /** Inclusive period end (YYYY-MM-DD, Asia/Riyadh). */
  periodEnd: string;
  /** Reference "today" date (YYYY-MM-DD, Asia/Riyadh). */
  today: string;
}

export interface KpiTaskInput {
  id: string;
  priority: TaskPriority;
  status: TaskStatus;
  /** YYYY-MM-DD (Asia/Riyadh) or null if unscheduled. */
  dueDate: string | null;
  /** ISO-8601 timestamp (timestamptz) set by server when marked done. */
  completedAt: string | null;
}

export interface KpiAssignmentInput {
  projectId: string;
  /** YYYY-MM-DD inclusive. */
  assignedFrom: string;
  /** YYYY-MM-DD inclusive, or null if open-ended. */
  assignedTo: string | null;
}

export interface KpiDailyLogInput {
  projectId: string;
  /** YYYY-MM-DD (Asia/Riyadh). */
  logDate: string;
}

export interface WorkingCalendarConfig {
  /**
   * Days of week considered OFF (0 = Sunday, 1 = Monday, ..., 5 = Friday, 6 = Saturday).
   * Defaults to `[5]` (Friday off — Saudi construction week).
   */
  offWeekdays?: ReadonlyArray<number>;
  /** Explicit holiday dates in YYYY-MM-DD format. */
  holidays?: ReadonlyArray<string>;
}

export interface KpiProcurementItemInput {
  id: string;
  isLongLead: boolean;
  /** YYYY-MM-DD */
  requiredOnSiteDate: string | null;
  /** YYYY-MM-DD actual delivery / close date, if closed. */
  actualDeliveryDate: string | null;
  status: string;
}

export interface IndividualKpiSnapshot {
  periodStart: string;
  periodEnd: string;
  asOfDate: string;
  onTimeCompletionPct: number | null;
  onTimeNumerator: number;
  onTimeDenominator: number;
  overdueCount: number;
  openHighPriorityCount: number;
  dailyLogRegularityPct: number | null;
  dailyLogDistinctProjectDays: number;
  dailyLogExpectedProjectDays: number;
  staffUtilizationPct: null;
  staffUtilizationReason: "NO_WORKER_USER_LINK";
}

export interface TeamProcurementKpiResult {
  periodStart: string;
  periodEnd: string;
  asOfDate: string;
  followUpPct: number | null;
  onTimeCount: number;
  dueCount: number;
  isTeamOnly: true;
}

const riyadhDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Riyadh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Converts a timestamp (ISO string or Date) into an Asia/Riyadh calendar date (YYYY-MM-DD).
 */
export function toRiyadhDateISO(input: string | Date): string {
  const date = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) {
    throw new Error("Invalid timestamp passed to toRiyadhDateISO");
  }
  const parts = riyadhDateFormatter.formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value ?? "";
  const m = parts.find((p) => p.type === "month")?.value ?? "";
  const d = parts.find((p) => p.type === "day")?.value ?? "";
  return `${y}-${m}-${d}`;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function parseUtcDate(isoDate: string): Date {
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function maxIsoDate(a: string, b: string): string {
  return a >= b ? a : b;
}

function minIsoDate(a: string, b: string): string {
  return a <= b ? a : b;
}

function countWorkingDaysInclusive(
  startIso: string,
  endIso: string,
  offWeekdaysSet: ReadonlySet<number>,
  holidaySet: ReadonlySet<string>
): number {
  if (endIso < startIso) return 0;
  let count = 0;
  const cursor = parseUtcDate(startIso);
  const endMs = parseUtcDate(endIso).getTime();

  while (cursor.getTime() <= endMs) {
    const iso = formatUtcDate(cursor);
    const weekday = cursor.getUTCDay();
    if (!offWeekdaysSet.has(weekday) && !holidaySet.has(iso)) {
      count += 1;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return count;
}

/**
 * Computes individual task KPIs:
 * - On-time completion %: tasks due in [periodStart, periodEnd] completed on or before due_date
 *   ÷ tasks due in [periodStart, min(periodEnd, today)] excluding cancelled.
 *   A task due today and still open is NOT yet counted in the denominator.
 * - Overdue count: due_date < today and status NOT IN ('done', 'cancelled').
 * - Open high-priority count: priority IN ('high', 'critical') and status NOT IN ('done', 'cancelled').
 */
export function computeTaskKpis(
  tasks: ReadonlyArray<KpiTaskInput>,
  period: KpiPeriodInput
): {
  onTimeCompletionPct: number | null;
  onTimeNumerator: number;
  onTimeDenominator: number;
  overdueCount: number;
  openHighPriorityCount: number;
} {
  const { periodStart, periodEnd, today } = period;
  const effectiveEnd = minIsoDate(periodEnd, today);

  let numerator = 0;
  let denominator = 0;
  let overdueCount = 0;
  let openHighPriorityCount = 0;

  for (const task of tasks) {
    const isClosedDone = task.status === "done";
    const isCancelled = task.status === "cancelled";

    if (!isClosedDone && !isCancelled) {
      if (task.priority === "high" || task.priority === "critical") {
        openHighPriorityCount += 1;
      }
      if (task.dueDate !== null && task.dueDate < today) {
        overdueCount += 1;
      }
    }

    if (isCancelled || task.dueDate === null) continue;

    // Must fall inside the evaluation period and not after today
    if (task.dueDate < periodStart || task.dueDate > effectiveEnd) continue;

    // Task due today and still open is NOT yet counted
    if (task.dueDate === today && !isClosedDone) continue;

    denominator += 1;

    if (isClosedDone && task.completedAt !== null) {
      const completedRiyadhDate = toRiyadhDateISO(task.completedAt);
      if (completedRiyadhDate <= task.dueDate) {
        numerator += 1;
      }
    }
  }

  return {
    onTimeCompletionPct:
      denominator === 0 ? null : round2((numerator / denominator) * 100),
    onTimeNumerator: numerator,
    onTimeDenominator: denominator,
    overdueCount,
    openHighPriorityCount,
  };
}

/**
 * Computes Daily Log Regularity % for a site_engineer:
 * Distinct (project_id, log_date) with a log by this user ÷ expected working
 * project-days within their assignment dates up to today.
 * Capped at 100%. Returns `null` when expected days = 0.
 */
export function computeDailyLogRegularity(params: {
  assignments: ReadonlyArray<KpiAssignmentInput>;
  logs: ReadonlyArray<KpiDailyLogInput>;
  period: KpiPeriodInput;
  calendar?: WorkingCalendarConfig;
}): {
  dailyLogRegularityPct: number | null;
  distinctProjectDays: number;
  expectedProjectDays: number;
} {
  const { assignments, logs, period, calendar } = params;
  const offWeekdaysSet = new Set<number>(calendar?.offWeekdays ?? [5]); // Default: Friday off
  const holidaySet = new Set<string>(calendar?.holidays ?? []);

  const effectiveEnd = minIsoDate(period.periodEnd, period.today);
  if (effectiveEnd < period.periodStart || assignments.length === 0) {
    return {
      dailyLogRegularityPct: null,
      distinctProjectDays: 0,
      expectedProjectDays: 0,
    };
  }

  // Merge effective window per project and compute expected working days
  const projectWindows = new Map<string, { start: string; end: string }>();
  let expectedProjectDays = 0;

  for (const a of assignments) {
    const start = maxIsoDate(period.periodStart, a.assignedFrom);
    const end =
      a.assignedTo !== null
        ? minIsoDate(effectiveEnd, a.assignedTo)
        : effectiveEnd;

    if (end < start) continue;

    expectedProjectDays += countWorkingDaysInclusive(
      start,
      end,
      offWeekdaysSet,
      holidaySet
    );
    projectWindows.set(a.projectId, { start, end });
  }

  if (expectedProjectDays === 0) {
    return {
      dailyLogRegularityPct: null,
      distinctProjectDays: 0,
      expectedProjectDays: 0,
    };
  }

  const distinctKeys = new Set<string>();
  for (const log of logs) {
    const win = projectWindows.get(log.projectId);
    if (!win) continue;
    if (log.logDate < win.start || log.logDate > win.end) continue;
    distinctKeys.add(`${log.projectId}:${log.logDate}`);
  }

  const distinctProjectDays = distinctKeys.size;
  const rawPct = (distinctProjectDays / expectedProjectDays) * 100;
  const cappedPct = Math.min(100, round2(rawPct));

  return {
    dailyLogRegularityPct: cappedPct,
    distinctProjectDays,
    expectedProjectDays,
  };
}

/**
 * Computes TEAM-ONLY Procurement Follow-up % (never attributed to an individual
 * because procurement_items has no owner/assignee column).
 */
export function computeTeamProcurementFollowUp(
  items: ReadonlyArray<KpiProcurementItemInput>,
  period: KpiPeriodInput
): TeamProcurementKpiResult {
  const effectiveEnd = minIsoDate(period.periodEnd, period.today);
  let onTimeCount = 0;
  let dueCount = 0;

  for (const item of items) {
    if (!item.isLongLead || !item.requiredOnSiteDate) continue;
    if (
      item.requiredOnSiteDate < period.periodStart ||
      item.requiredOnSiteDate > effectiveEnd
    ) {
      continue;
    }

    dueCount += 1;

    const isDeliveredOrClosed =
      item.actualDeliveryDate !== null ||
      item.status === "delivered" ||
      item.status === "closed";

    if (
      isDeliveredOrClosed &&
      item.actualDeliveryDate !== null &&
      item.actualDeliveryDate <= item.requiredOnSiteDate
    ) {
      onTimeCount += 1;
    }
  }

  return {
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
    asOfDate: period.today,
    followUpPct: dueCount === 0 ? null : round2((onTimeCount / dueCount) * 100),
    onTimeCount,
    dueCount,
    isTeamOnly: true,
  };
}

/**
 * Computes the complete, zero-SAR individual employee KPI snapshot
 * (used strictly server-side for drafts & frozen on publish in 6C).
 */
export function computeEmployeeKpiSnapshot(params: {
  role: string;
  tasks: ReadonlyArray<KpiTaskInput>;
  assignments?: ReadonlyArray<KpiAssignmentInput>;
  dailyLogs?: ReadonlyArray<KpiDailyLogInput>;
  period: KpiPeriodInput;
  calendar?: WorkingCalendarConfig;
}): IndividualKpiSnapshot {
  const taskKpis = computeTaskKpis(params.tasks, params.period);

  const isSiteEngineer = params.role === "site_engineer";
  const regularity = isSiteEngineer
    ? computeDailyLogRegularity({
        assignments: params.assignments ?? [],
        logs: params.dailyLogs ?? [],
        period: params.period,
        calendar: params.calendar,
      })
    : {
        dailyLogRegularityPct: null,
        distinctProjectDays: 0,
        expectedProjectDays: 0,
      };

  return {
    periodStart: params.period.periodStart,
    periodEnd: params.period.periodEnd,
    asOfDate: params.period.today,
    onTimeCompletionPct: taskKpis.onTimeCompletionPct,
    onTimeNumerator: taskKpis.onTimeNumerator,
    onTimeDenominator: taskKpis.onTimeDenominator,
    overdueCount: taskKpis.overdueCount,
    openHighPriorityCount: taskKpis.openHighPriorityCount,
    dailyLogRegularityPct: regularity.dailyLogRegularityPct,
    dailyLogDistinctProjectDays: regularity.distinctProjectDays,
    dailyLogExpectedProjectDays: regularity.expectedProjectDays,
    staffUtilizationPct: null,
    staffUtilizationReason: "NO_WORKER_USER_LINK",
  };
}
