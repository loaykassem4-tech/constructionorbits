/**
 * Pure, Deterministic Critical Path Method (CPM) Scheduling Engine for Construction Orbits (COC).
 *
 * Rules:
 * - Zero database calls, zero LLM/AI calls, zero recursion (iterative Kahn topological sort).
 * - Time model: `S` = first worked date (`YYYY-MM-DD`); `F` = day after last worked date (exclusive);
 *   display finish = `F - 1` (calendar day before `F`).
 * - Retained Logic for in-progress / completed / not-started activities.
 * - Never silently defaults the data date (missing/invalid dataDate throws `CpmEngineError`).
 * - Never mutates imported P6 values.
 * - Every fallback or assumption emits `{ code, severity, activityId?, params }`.
 */

import {
  addCalendarDays,
  addWorkingDays,
  diffCalendarDays,
  isValidIsoDate,
  nextWorkingDay,
  previousWorkingDay,
  resolveCalendar,
  subtractWorkingDays,
  workingDaysBetween,
  getSaudiRegulatoryWarnings,
  type CalendarEvalContext,
  type P6CalendarInput,
  type ResolvedCalendar,
  type SaudiCalendarOptions,
  type ScheduleWarning,
} from "./saudi-calendar";

export type CpmPredType = "PR_FS" | "PR_SS" | "PR_FF" | "PR_SF";

export type CpmTaskType =
  | "TT_Task"
  | "TT_Rsrc"
  | "TT_Mile"
  | "TT_FinMile"
  | "TT_LOE"
  | "TT_WBS"
  | (string & {});

export type CpmStatusCode =
  | "TK_NotStart"
  | "TK_Active"
  | "TK_Complete"
  | (string & {});

export type CpmConstraintType =
  | "CS_MSOA"
  | "CS_MSOB"
  | "CS_MEOA"
  | "CS_MEOB"
  | "CS_MSO"
  | "CS_MEO"
  | "CS_MANDSTART"
  | "CS_MANDFIN"
  | "CS_ALAP"
  | (string & {});

export interface CpmActivityInput {
  id: string;
  taskCode: string;
  taskName: string;
  taskType: CpmTaskType;
  statusCode: CpmStatusCode;
  wbsId?: string | null;
  calendarId?: string | null;
  /** Activity-level hours per day fallback if calendar lacks dayHrCnt. */
  dayHrCnt?: number | null;
  /** Planned/original duration in hours. */
  targetDurationHours?: number | null;
  /** Remaining duration in hours (used for not-started and in-progress tasks). */
  remainingDurationHours: number | null;
  actualStart?: string | null;
  actualFinish?: string | null;
  constraintType?: CpmConstraintType | null;
  constraintDate?: string | null;
  constraintType2?: CpmConstraintType | null;
  constraintDate2?: string | null;
  // Imported P6 values (read-only, used only by compareWithP6)
  p6EarlyStart?: string | null;
  p6EarlyFinish?: string | null;
  p6LateStart?: string | null;
  p6LateFinish?: string | null;
  p6TotalFloatHours?: number | null;
  p6FreeFloatHours?: number | null;
}

export interface CpmRelationshipInput {
  predecessorId: string;
  successorId: string;
  type: CpmPredType;
  lagHours: number | null;
  /** Optional marker for cross-project / external relationships. */
  isExternal?: boolean;
}

export interface CpmEngineInput {
  /** Required schedule data date (`YYYY-MM-DD`). Never silently defaulted. */
  dataDate: string;
  /** Optional project planned start date (`YYYY-MM-DD`). */
  projectStart?: string | null;
  /** Optional project Must Finish By date (`YYYY-MM-DD`, inclusive). */
  mustFinishBy?: string | null;
  activities: ReadonlyArray<CpmActivityInput>;
  relationships: ReadonlyArray<CpmRelationshipInput>;
  calendars: ReadonlyArray<P6CalendarInput>;
  /** Threshold in working days for near-critical classification (`0 < TF <= nearCriticalDays`). Default 5. */
  nearCriticalDays?: number;
  /** Options for Saudi fallback calendar and regulatory warnings. */
  saudiCalendarOptions?: SaudiCalendarOptions;
  /** Emit Saudi Ramadan & midday outdoor ban info warnings. Default true. */
  includeSaudiRegulatoryWarnings?: boolean;
}

export interface CpmActivityResult {
  id: string;
  taskCode: string;
  taskName: string;
  taskType: CpmTaskType;
  statusCode: CpmStatusCode;
  calendarId: string;
  calendarSource: "p6" | "saudi_fallback";
  dayHrCnt: number;
  remainingDurationDays: number;
  /** Early Start (`YYYY-MM-DD`, first worked date; null if cycle-affected). */
  earlyStart: string | null;
  /** Early Finish display date (`YYYY-MM-DD`, inclusive `F - 1`; null if cycle-affected). */
  earlyFinish: string | null;
  /** Exclusive Early Finish (`F`, day after last worked date; null if cycle-affected). */
  earlyFinishExclusive: string | null;
  /** Late Start (`YYYY-MM-DD`; null for completed or cycle-affected). */
  lateStart: string | null;
  /** Late Finish display date (`YYYY-MM-DD`, inclusive `LF - 1`; null for completed or cycle-affected). */
  lateFinish: string | null;
  /** Exclusive Late Finish (`LF`; null for completed or cycle-affected). */
  lateFinishExclusive: string | null;
  /** Total Float in activity-calendar working days (`LF - EF`; null for completed, LOE/WBS, or cycle-affected). */
  totalFloatDays: number | null;
  /** Free Float in activity-calendar working days (null for completed, LOE/WBS, or cycle-affected). */
  freeFloatDays: number | null;
  isCritical: boolean;
  isNearCritical: boolean;
  isCycleAffected: boolean;
  isMilestone: boolean;
  isSummaryOrLoe: boolean;
}

export interface CpmGraphDiagnostics {
  hasCycles: boolean;
  cyclePaths: string[][];
  cycleAffectedIds: string[];
  selfLinks: string[];
  duplicateLinks: string[];
  danglingLinks: string[];
  externalLinks: string[];
  openEndNoPredecessorIds: string[];
  openEndNoSuccessorIds: string[];
}

export interface CpmEngineResult {
  dataDate: string;
  projectStart: string | null;
  mustFinishBy: string | null;
  /** Project early start across scheduled activities (display date). */
  projectEarlyStart: string | null;
  /** Project early finish across scheduled activities (display date). */
  projectEarlyFinish: string | null;
  /** Project late finish boundary used for backward pass (display date). */
  projectLateFinish: string | null;
  nearCriticalDays: number;
  activities: CpmActivityResult[];
  activityById: Record<string, CpmActivityResult>;
  criticalPathIds: string[];
  nearCriticalIds: string[];
  diagnostics: CpmGraphDiagnostics;
  warnings: ScheduleWarning[];
}

export class CpmEngineError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "CpmEngineError";
    this.code = code;
  }
}

// ============================================================================
// Internal Helpers
// ============================================================================

const SUPPORTED_CONSTRAINTS = new Set<string>([
  "CS_MSOA",
  "CS_MSOB",
  "CS_MEOA",
  "CS_MEOB",
  "CS_MSO",
  "CS_MEO",
  "CS_MANDSTART",
  "CS_MANDFIN",
]);

function roundAwayFromZero(value: number): number {
  if (value === 0) return 0;
  return value > 0 ? Math.ceil(value) : -Math.ceil(Math.abs(value));
}

function hoursToWorkDays(
  hours: number | null | undefined,
  dayHrCnt: number,
  warningCode: "NON_INTEGER_DURATION" | "NON_INTEGER_LAG",
  warnings: ScheduleWarning[],
  activityId: string,
  extraParams: Record<string, string | number | boolean | null> = {}
): number {
  if (hours === null || hours === undefined || !Number.isFinite(hours) || hours === 0) {
    return 0;
  }
  const exact = hours / dayHrCnt;
  // Guard against floating-point noise (e.g. 24 / 8 = 3.0000000000000004)
  const nearestInt = Math.round(exact);
  if (Math.abs(exact - nearestInt) < 1e-9) {
    return nearestInt;
  }
  const rounded = roundAwayFromZero(exact);
  warnings.push({
    code: warningCode,
    severity: "warning",
    activityId,
    params: {
      hours,
      dayHrCnt,
      exactDays: Math.round(exact * 1000) / 1000,
      roundedDays: rounded,
      ...extraParams,
    },
  });
  return rounded;
}

function maxDate(a: string, b: string): string {
  return a >= b ? a : b;
}

function minDate(a: string, b: string): string {
  return a <= b ? a : b;
}

function isStartMilestone(taskType: string): boolean {
  return taskType === "TT_Mile";
}

function isFinishMilestone(taskType: string): boolean {
  return taskType === "TT_FinMile";
}

function isSummaryOrLoeType(taskType: string): boolean {
  return taskType === "TT_LOE" || taskType === "TT_WBS";
}

/**
 * Given an exclusive finish boundary `minF` (`F = lastWorked + 1`),
 * returns the earliest exclusive finish `>= minF` whose `F - 1` is a working day on `cal`.
 */
function alignFinishForward(
  minF: string,
  cal: ResolvedCalendar,
  ctx: CalendarEvalContext
): string {
  const minLastWorked = addCalendarDays(minF, -1);
  const alignedLastWorked = nextWorkingDay(minLastWorked, cal, ctx);
  return addCalendarDays(alignedLastWorked, 1);
}

/**
 * Given an exclusive finish boundary `maxF`, returns the latest exclusive finish `<= maxF`
 * whose `F - 1` is a working day on `cal`.
 */
function alignFinishBackward(
  maxF: string,
  cal: ResolvedCalendar,
  ctx: CalendarEvalContext
): string {
  const maxLastWorked = addCalendarDays(maxF, -1);
  const alignedLastWorked = previousWorkingDay(maxLastWorked, cal, ctx);
  return addCalendarDays(alignedLastWorked, 1);
}

/**
 * Given working start `S` and duration `d >= 0` on `cal`, computes exclusive finish `F`.
 */
function finishFromStart(
  startIso: string,
  durationDays: number,
  taskType: string,
  cal: ResolvedCalendar,
  ctx: CalendarEvalContext
): string {
  if (durationDays <= 0) {
    if (isFinishMilestone(taskType)) {
      return startIso;
    }
    return startIso;
  }
  const s = nextWorkingDay(startIso, cal, ctx);
  const lastWorked = addWorkingDays(s, durationDays - 1, cal, ctx);
  return addCalendarDays(lastWorked, 1);
}

/**
 * Given exclusive finish `F` and duration `d >= 0` on `cal`, computes working start `S`.
 */
function startFromFinish(
  finishExclusiveIso: string,
  durationDays: number,
  taskType: string,
  cal: ResolvedCalendar,
  ctx: CalendarEvalContext
): string {
  if (durationDays <= 0) {
    if (isFinishMilestone(taskType)) {
      return finishExclusiveIso;
    }
    return finishExclusiveIso;
  }
  const lastWorked = previousWorkingDay(addCalendarDays(finishExclusiveIso, -1), cal, ctx);
  return subtractWorkingDays(lastWorked, durationDays - 1, cal, ctx);
}

interface NormalizedEdge {
  predId: string;
  succId: string;
  type: CpmPredType;
  lagDays: number;
  lagHours: number;
}

/**
 * Computes the forward pass constraint imposed by `edge` (`pred -> succ`)
 * using lag on `predCal`, then aligned to `succCal`.
 * Returns either a minimum `S_succ` (`minStart`) or minimum `F_succ` (`minFinishExcl`).
 */
function computeForwardEdgeBound(
  edge: NormalizedEdge,
  predS: string,
  predF: string,
  predCal: ResolvedCalendar,
  succCal: ResolvedCalendar,
  predCtx: CalendarEvalContext,
  succCtx: CalendarEvalContext
): { kind: "start" | "finish"; date: string } {
  const { type, lagDays } = edge;

  if (type === "PR_FS") {
    let minStart: string;
    if (lagDays === 0) {
      minStart = nextWorkingDay(predF, succCal, succCtx);
    } else {
      const base = nextWorkingDay(predF, predCal, predCtx);
      const shifted = addWorkingDays(base, lagDays, predCal, predCtx);
      minStart = nextWorkingDay(shifted, succCal, succCtx);
    }
    return { kind: "start", date: minStart };
  }

  if (type === "PR_SS") {
    let minStart: string;
    if (lagDays === 0) {
      minStart = nextWorkingDay(predS, succCal, succCtx);
    } else {
      const base = nextWorkingDay(predS, predCal, predCtx);
      const shifted = addWorkingDays(base, lagDays, predCal, predCtx);
      minStart = nextWorkingDay(shifted, succCal, succCtx);
    }
    return { kind: "start", date: minStart };
  }

  if (type === "PR_FF") {
    let minF: string;
    if (lagDays === 0) {
      minF = alignFinishForward(predF, succCal, succCtx);
    } else {
      const predLastWorked = previousWorkingDay(addCalendarDays(predF, -1), predCal, predCtx);
      const shiftedLastWorked = addWorkingDays(predLastWorked, lagDays, predCal, predCtx);
      minF = alignFinishForward(addCalendarDays(shiftedLastWorked, 1), succCal, succCtx);
    }
    return { kind: "finish", date: minF };
  }

  // PR_SF: F_succ >= S_pred + lag
  let minF: string;
  if (lagDays === 0) {
    minF = alignFinishForward(predS, succCal, succCtx);
  } else {
    const base = nextWorkingDay(predS, predCal, predCtx);
    const shifted = addWorkingDays(base, lagDays, predCal, predCtx);
    minF = alignFinishForward(shifted, succCal, succCtx);
  }
  return { kind: "finish", date: minF };
}

/**
 * Computes the backward pass upper bound imposed by `edge` (`pred -> succ`)
 * on `pred` using lag on `predCal`.
 * Returns either a maximum `S_pred` (`kind: "start"`) or maximum `F_pred` (`kind: "finish"`).
 */
function computeBackwardEdgeBound(
  edge: NormalizedEdge,
  succLS: string,
  succLF: string,
  predCal: ResolvedCalendar,
  predCtx: CalendarEvalContext
): { kind: "start" | "finish"; date: string } {
  const { type, lagDays } = edge;

  if (type === "PR_FS") {
    // S_succ >= F_pred + lag  ==>  F_pred <= S_succ - lag
    if (lagDays === 0) {
      const maxLastWorked = previousWorkingDay(addCalendarDays(succLS, -1), predCal, predCtx);
      return { kind: "finish", date: addCalendarDays(maxLastWorked, 1) };
    }
    const base = previousWorkingDay(succLS, predCal, predCtx);
    const shifted = addWorkingDays(base, -lagDays, predCal, predCtx);
    const maxLastWorked = previousWorkingDay(addCalendarDays(shifted, -1), predCal, predCtx);
    return { kind: "finish", date: addCalendarDays(maxLastWorked, 1) };
  }

  if (type === "PR_SS") {
    // S_succ >= S_pred + lag  ==>  S_pred <= S_succ - lag
    const base = previousWorkingDay(succLS, predCal, predCtx);
    const shifted = lagDays === 0 ? base : addWorkingDays(base, -lagDays, predCal, predCtx);
    return { kind: "start", date: previousWorkingDay(shifted, predCal, predCtx) };
  }

  if (type === "PR_FF") {
    // F_succ >= F_pred + lag  ==>  F_pred <= F_succ - lag
    const succLastWorked = previousWorkingDay(addCalendarDays(succLF, -1), predCal, predCtx);
    const maxLastWorked =
      lagDays === 0
        ? succLastWorked
        : addWorkingDays(succLastWorked, -lagDays, predCal, predCtx);
    return { kind: "finish", date: addCalendarDays(maxLastWorked, 1) };
  }

  // PR_SF: F_succ >= S_pred + lag  ==>  S_pred <= F_succ - lag
  const base = previousWorkingDay(succLF, predCal, predCtx);
  const shifted = lagDays === 0 ? base : addWorkingDays(base, -lagDays, predCal, predCtx);
  return { kind: "start", date: previousWorkingDay(shifted, predCal, predCtx) };
}

/**
 * Iterative cycle path extraction on nodes left unresolved by Kahn's algorithm.
 * Returns distinct cycle paths (each ending with the repeated start node).
 */
function findCyclePathsIterative(
  cycleNodes: Set<string>,
  outgoing: Map<string, NormalizedEdge[]>
): string[][] {
  const paths: string[][] = [];
  const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=on-stack, 2=done

  for (const start of cycleNodes) {
    if ((state.get(start) ?? 0) !== 0) continue;

    const stack: Array<{ node: string; idx: number }> = [{ node: start, idx: 0 }];
    const pathStack: string[] = [start];
    const pathIndex = new Map<string, number>([[start, 0]]);
    state.set(start, 1);

    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const edges = outgoing.get(top.node) ?? [];
      if (top.idx >= edges.length) {
        state.set(top.node, 2);
        stack.pop();
        pathStack.pop();
        pathIndex.delete(top.node);
        continue;
      }

      const next = edges[top.idx].succId;
      top.idx += 1;
      if (!cycleNodes.has(next)) continue;

      const nextState = state.get(next) ?? 0;
      if (nextState === 1) {
        const idx = pathIndex.get(next);
        if (idx !== undefined) {
          paths.push([...pathStack.slice(idx), next]);
        }
      } else if (nextState === 0) {
        state.set(next, 1);
        pathIndex.set(next, pathStack.length);
        pathStack.push(next);
        stack.push({ node: next, idx: 0 });
      }
    }
  }

  return paths;
}

// ============================================================================
// Main Deterministic CPM Engine
// ============================================================================

export function runCpmSchedule(input: CpmEngineInput): CpmEngineResult {
  if (!input.dataDate || !isValidIsoDate(input.dataDate)) {
    throw new CpmEngineError(
      "MISSING_OR_INVALID_DATA_DATE",
      `A valid YYYY-MM-DD dataDate is required (received: "${String(input.dataDate)}"). Never silently default the data date.`
    );
  }

  const dataDate = input.dataDate;
  const projectStart =
    input.projectStart && isValidIsoDate(input.projectStart) ? input.projectStart : null;
  const mustFinishBy =
    input.mustFinishBy && isValidIsoDate(input.mustFinishBy) ? input.mustFinishBy : null;
  const nearCriticalDays = input.nearCriticalDays ?? 5;
  const includeSaudiRegWarnings = input.includeSaudiRegulatoryWarnings ?? true;

  const warnings: ScheduleWarning[] = [];

  // 1. Index calendars & resolve each on demand (with per-calendar holiday cache)
  const rawCalMap = new Map<string, P6CalendarInput>();
  for (const cal of input.calendars) {
    rawCalMap.set(cal.id, cal);
  }

  const resolvedCalCache = new Map<string, ResolvedCalendar>();
  const calCtxCache = new Map<string, CalendarEvalContext>();
  const warnedYearsGlobal = new Set<string>();

  function getCalContext(cal: ResolvedCalendar): CalendarEvalContext {
    let ctx = calCtxCache.get(cal.id);
    if (!ctx) {
      ctx = {
        warnings,
        warnedYears: warnedYearsGlobal,
        holidayCache: new Map(),
      };
      calCtxCache.set(cal.id, ctx);
    }
    return ctx;
  }

  function resolveActivityCalendar(act: CpmActivityInput): ResolvedCalendar {
    const calId = act.calendarId ?? "";
    const cacheKey = calId ? `ID:${calId}` : `FALLBACK:${act.dayHrCnt ?? 8}`;
    const existing = resolvedCalCache.get(cacheKey);
    if (existing) {
      if (existing.source === "saudi_fallback") {
        warnings.push({
          code: "CALENDAR_FALLBACK_SAUDI",
          severity: "warning",
          activityId: act.id,
          params: {
            calendarId: calId || null,
            reason: calId ? "missing_or_unparseable_clndr_data" : "missing_calendar",
          },
        });
      }
      return existing;
    }

    const rawCal = calId ? rawCalMap.get(calId) ?? null : null;
    const resolved = resolveCalendar(
      rawCal ??
        (calId
          ? { id: calId, name: calId, dayHrCnt: act.dayHrCnt ?? null, clndrData: null }
          : null),
      {
        activityId: act.id,
        saudiOptions: {
          ...input.saudiCalendarOptions,
          dayHrCnt: act.dayHrCnt ?? input.saudiCalendarOptions?.dayHrCnt ?? 8,
        },
        warnings,
      }
    );
    resolvedCalCache.set(cacheKey, resolved);
    return resolved;
  }

  // 2. Index activities, resolve calendars & durations
  const actMap = new Map<string, CpmActivityInput>();
  const actCalMap = new Map<string, ResolvedCalendar>();
  const actDurDaysMap = new Map<string, number>();

  for (const act of input.activities) {
    actMap.set(act.id, act);

    if (act.taskType === "TT_Rsrc") {
      warnings.push({
        code: "RESOURCE_CALENDAR_UNSUPPORTED",
        severity: "warning",
        activityId: act.id,
        params: { taskType: act.taskType, taskCode: act.taskCode },
      });
    }

    const cal = resolveActivityCalendar(act);
    actCalMap.set(act.id, cal);

    if (isStartMilestone(act.taskType) || isFinishMilestone(act.taskType)) {
      actDurDaysMap.set(act.id, 0);
    } else if (act.statusCode === "TK_Complete") {
      actDurDaysMap.set(act.id, 0);
    } else {
      const remHrs = act.remainingDurationHours ?? act.targetDurationHours ?? 0;
      const durDays = Math.max(
        0,
        hoursToWorkDays(remHrs, cal.dayHrCnt, "NON_INTEGER_DURATION", warnings, act.id, {
          taskCode: act.taskCode,
        })
      );
      actDurDaysMap.set(act.id, durDays);
    }
  }

  // 3. Validate & normalize relationships (exclude LOE/WBS from driving logic)
  const selfLinks: string[] = [];
  const duplicateLinks: string[] = [];
  const danglingLinks: string[] = [];
  const externalLinks: string[] = [];
  const seenEdgeKeys = new Set<string>();

  const outgoing = new Map<string, NormalizedEdge[]>();
  const incoming = new Map<string, NormalizedEdge[]>();
  // Keep raw LOE/WBS links separately so LOE activities can span their linked activities after passes
  const loeLinkedIds = new Map<string, Set<string>>();

  for (const rel of input.relationships) {
    const label = `${rel.predecessorId}->${rel.successorId}:${rel.type}`;
    if (rel.isExternal) {
      externalLinks.push(label);
      warnings.push({
        code: "EXTERNAL_LINK",
        severity: "warning",
        activityId: rel.successorId,
        params: { predecessorId: rel.predecessorId, successorId: rel.successorId, type: rel.type },
      });
      continue;
    }

    const pred = actMap.get(rel.predecessorId);
    const succ = actMap.get(rel.successorId);

    if (!pred || !succ) {
      danglingLinks.push(label);
      warnings.push({
        code: "DANGLING_LINK",
        severity: "warning",
        activityId: succ?.id ?? pred?.id,
        params: { predecessorId: rel.predecessorId, successorId: rel.successorId, type: rel.type },
      });
      continue;
    }

    if (rel.predecessorId === rel.successorId) {
      selfLinks.push(label);
      warnings.push({
        code: "SELF_LINK",
        severity: "warning",
        activityId: rel.predecessorId,
        params: { type: rel.type },
      });
      continue;
    }

    const lagHrs = rel.lagHours ?? 0;
    const dedupKey = `${rel.predecessorId}|${rel.successorId}|${rel.type}|${lagHrs}`;
    if (seenEdgeKeys.has(dedupKey)) {
      duplicateLinks.push(label);
      warnings.push({
        code: "DUPLICATE_LINK",
        severity: "warning",
        activityId: rel.successorId,
        params: { predecessorId: rel.predecessorId, successorId: rel.successorId, type: rel.type, lagHours: lagHrs },
      });
      continue;
    }
    seenEdgeKeys.add(dedupKey);

    // LOE / WBS never drive logic
    if (isSummaryOrLoeType(pred.taskType) || isSummaryOrLoeType(succ.taskType)) {
      if (isSummaryOrLoeType(pred.taskType) && !isSummaryOrLoeType(succ.taskType)) {
        let s = loeLinkedIds.get(pred.id);
        if (!s) {
          s = new Set();
          loeLinkedIds.set(pred.id, s);
        }
        s.add(succ.id);
      }
      if (isSummaryOrLoeType(succ.taskType) && !isSummaryOrLoeType(pred.taskType)) {
        let s = loeLinkedIds.get(succ.id);
        if (!s) {
          s = new Set();
          loeLinkedIds.set(succ.id, s);
        }
        s.add(pred.id);
      }
      continue;
    }

    const predCal = actCalMap.get(pred.id)!;
    const lagDays = hoursToWorkDays(lagHrs, predCal.dayHrCnt, "NON_INTEGER_LAG", warnings, succ.id, {
      predecessorId: pred.id,
      successorId: succ.id,
      type: rel.type,
    });

    const edge: NormalizedEdge = {
      predId: pred.id,
      succId: succ.id,
      type: rel.type,
      lagDays,
      lagHours: lagHrs,
    };

    let outList = outgoing.get(pred.id);
    if (!outList) {
      outList = [];
      outgoing.set(pred.id, outList);
    }
    outList.push(edge);

    let inList = incoming.get(succ.id);
    if (!inList) {
      inList = [];
      incoming.set(succ.id, inList);
    }
    inList.push(edge);
  }

  // 4. Kahn topological sort (iterative, zero recursion) on non-LOE/WBS activities
  const schedulableIds: string[] = [];
  const inDegree = new Map<string, number>();

  for (const act of input.activities) {
    if (isSummaryOrLoeType(act.taskType)) continue;
    schedulableIds.push(act.id);
    inDegree.set(act.id, (incoming.get(act.id) ?? []).length);
  }

  const queue: string[] = [];
  let qHead = 0;
  for (const id of schedulableIds) {
    if ((inDegree.get(id) ?? 0) === 0) {
      queue.push(id);
    }
  }

  const topoOrder: string[] = [];
  while (qHead < queue.length) {
    const u = queue[qHead];
    qHead += 1;
    topoOrder.push(u);

    const outEdges = outgoing.get(u);
    if (!outEdges) continue;
    for (const e of outEdges) {
      const nextDeg = (inDegree.get(e.succId) ?? 1) - 1;
      inDegree.set(e.succId, nextDeg);
      if (nextDeg === 0) {
        queue.push(e.succId);
      }
    }
  }

  const cycleAffectedSet = new Set<string>();
  let cyclePaths: string[][] = [];
  if (topoOrder.length < schedulableIds.length) {
    for (const id of schedulableIds) {
      if ((inDegree.get(id) ?? 0) > 0) {
        cycleAffectedSet.add(id);
      }
    }
    cyclePaths = findCyclePathsIterative(cycleAffectedSet, outgoing);
    for (const path of cyclePaths) {
      warnings.push({
        code: "CYCLE_DETECTED",
        severity: "error",
        activityId: path[0],
        params: { path: path.join(" -> "), length: path.length - 1 },
      });
    }
  }

  // Open ends detection (non-completed, non-LOE/WBS, non-cycle-affected)
  const openEndNoPredecessorIds: string[] = [];
  const openEndNoSuccessorIds: string[] = [];
  for (const id of topoOrder) {
    const act = actMap.get(id)!;
    if (act.statusCode === "TK_Complete") continue;
    if ((incoming.get(id) ?? []).length === 0) {
      openEndNoPredecessorIds.push(id);
    }
    if ((outgoing.get(id) ?? []).length === 0) {
      openEndNoSuccessorIds.push(id);
    }
  }
  if (openEndNoPredecessorIds.length > 1) {
    for (const id of openEndNoPredecessorIds) {
      warnings.push({
        code: "OPEN_END_NO_PREDECESSOR",
        severity: "info",
        activityId: id,
        params: { taskCode: actMap.get(id)!.taskCode },
      });
    }
  }
  if (openEndNoSuccessorIds.length > 1) {
    for (const id of openEndNoSuccessorIds) {
      warnings.push({
        code: "OPEN_END_NO_SUCCESSOR",
        severity: "info",
        activityId: id,
        params: { taskCode: actMap.get(id)!.taskCode },
      });
    }
  }

  // 5. Forward Pass (Retained Logic + Constraints)
  const earlyS = new Map<string, string>();
  const earlyF = new Map<string, string>();
  // For in-progress activities, track remaining start separately so display ES = actualStart while remaining work starts >= dataDate
  const effectiveStartForSucc = new Map<string, string>();

  const notStartedFloor = projectStart && projectStart > dataDate ? projectStart : dataDate;

  // Validate constraints once per activity
  const getActivityConstraints = (
    act: CpmActivityInput
  ): Array<{ type: string; date: string }> => {
    const list: Array<{ type: string; date: string }> = [];
    const pairs: Array<[string | null | undefined, string | null | undefined]> = [
      [act.constraintType, act.constraintDate],
      [act.constraintType2, act.constraintDate2],
    ];
    for (const [rawType, rawDate] of pairs) {
      const cType = rawType?.trim();
      if (!cType) continue;
      if (cType === "CS_ALAP" || !SUPPORTED_CONSTRAINTS.has(cType)) {
        warnings.push({
          code: "UNSUPPORTED_CONSTRAINT",
          severity: "warning",
          activityId: act.id,
          params: { constraintType: cType, constraintDate: rawDate ?? null },
        });
        continue;
      }
      if (!rawDate || !isValidIsoDate(rawDate)) {
        warnings.push({
          code: "INVALID_CONSTRAINT_DATE",
          severity: "warning",
          activityId: act.id,
          params: { constraintType: cType, constraintDate: rawDate ?? null },
        });
        continue;
      }
      list.push({ type: cType, date: rawDate });
    }
    return list;
  };

  const actConstraintsMap = new Map<string, Array<{ type: string; date: string }>>();

  for (const id of topoOrder) {
    const act = actMap.get(id)!;
    const cal = actCalMap.get(id)!;
    const ctx = getCalContext(cal);
    const durDays = actDurDaysMap.get(id) ?? 0;
    const constraints = getActivityConstraints(act);
    actConstraintsMap.set(id, constraints);

    const inEdges = incoming.get(id) ?? [];

    // --- Completed Activity ---
    if (act.statusCode === "TK_Complete") {
      const actStart = act.actualStart && isValidIsoDate(act.actualStart) ? act.actualStart : null;
      const actFinish = act.actualFinish && isValidIsoDate(act.actualFinish) ? act.actualFinish : null;

      if (!actStart || !actFinish) {
        warnings.push({
          code: "INCONSISTENT_ACTUALS",
          severity: "warning",
          activityId: act.id,
          params: { reason: "completed_missing_actual_dates", actualStart: actStart, actualFinish: actFinish },
        });
      } else if (actFinish < actStart) {
        warnings.push({
          code: "INCONSISTENT_ACTUALS",
          severity: "warning",
          activityId: act.id,
          params: { reason: "actual_finish_before_actual_start", actualStart: actStart, actualFinish: actFinish },
        });
      }
      if (actStart && actStart > dataDate) {
        warnings.push({
          code: "INCONSISTENT_ACTUALS",
          severity: "warning",
          activityId: act.id,
          params: { reason: "actual_start_after_data_date", actualStart: actStart, dataDate },
        });
      }
      if (actFinish && actFinish > dataDate) {
        warnings.push({
          code: "INCONSISTENT_ACTUALS",
          severity: "warning",
          activityId: act.id,
          params: { reason: "actual_finish_after_data_date", actualFinish: actFinish, dataDate },
        });
      }

      // Check out-of-sequence: completed task has an unfinished predecessor
      for (const e of inEdges) {
        const predAct = actMap.get(e.predId)!;
        if (predAct.statusCode !== "TK_Complete") {
          warnings.push({
            code: "OUT_OF_SEQUENCE_PROGRESS",
            severity: "warning",
            activityId: act.id,
            params: { predecessorId: predAct.id, predecessorStatus: predAct.statusCode, type: e.type },
          });
        }
      }

      const s = actStart ?? actFinish ?? dataDate;
      const dispF = actFinish ?? actStart ?? dataDate;
      const fExcl = isStartMilestone(act.taskType)
        ? s
        : addCalendarDays(dispF, 1);

      earlyS.set(id, s);
      earlyF.set(id, fExcl);
      effectiveStartForSucc.set(id, s);
      continue;
    }

    // --- In-Progress Activity (Retained Logic) ---
    if (act.statusCode === "TK_Active") {
      const actStart = act.actualStart && isValidIsoDate(act.actualStart) ? act.actualStart : null;
      if (!actStart) {
        warnings.push({
          code: "INCONSISTENT_ACTUALS",
          severity: "warning",
          activityId: act.id,
          params: { reason: "active_missing_actual_start" },
        });
      } else if (actStart > dataDate) {
        warnings.push({
          code: "INCONSISTENT_ACTUALS",
          severity: "warning",
          activityId: act.id,
          params: { reason: "actual_start_after_data_date", actualStart: actStart, dataDate },
        });
      }
      if (act.actualFinish && isValidIsoDate(act.actualFinish)) {
        warnings.push({
          code: "INCONSISTENT_ACTUALS",
          severity: "warning",
          activityId: act.id,
          params: { reason: "active_has_actual_finish", actualFinish: act.actualFinish },
        });
      }

      // Remaining work starts no earlier than dataDate AND respects unfinished predecessors (Retained Logic)
      let remStart = nextWorkingDay(dataDate, cal, ctx);
      let remFinishMin: string | null = null;

      for (const e of inEdges) {
        const predAct = actMap.get(e.predId)!;
        const predS = earlyS.get(e.predId)!;
        const predF = earlyF.get(e.predId)!;
        const predCal = actCalMap.get(e.predId)!;
        const predCtx = getCalContext(predCal);

        // Out-of-sequence check: in-progress task has an unfinished FS predecessor
        if (e.type === "PR_FS" && predAct.statusCode !== "TK_Complete") {
          warnings.push({
            code: "OUT_OF_SEQUENCE_PROGRESS",
            severity: "warning",
            activityId: act.id,
            params: { predecessorId: predAct.id, predecessorStatus: predAct.statusCode, type: e.type },
          });
        } else if (e.type === "PR_SS" && predAct.statusCode === "TK_NotStart") {
          warnings.push({
            code: "OUT_OF_SEQUENCE_PROGRESS",
            severity: "warning",
            activityId: act.id,
            params: { predecessorId: predAct.id, predecessorStatus: predAct.statusCode, type: e.type },
          });
        }

        const bound = computeForwardEdgeBound(e, predS, predF, predCal, cal, predCtx, ctx);
        if (bound.kind === "start") {
          // Lag from actuals never places remaining work before dataDate
          remStart = maxDate(remStart, bound.date);
        } else {
          remFinishMin = remFinishMin ? maxDate(remFinishMin, bound.date) : bound.date;
        }
      }

      let fExcl = finishFromStart(remStart, durDays, act.taskType, cal, ctx);
      if (remFinishMin && remFinishMin > fExcl) {
        fExcl = remFinishMin;
      }

      // Apply forward finish constraints (MEOA, MEO, MANDFIN)
      for (const c of constraints) {
        if (c.type === "CS_MEOA" || c.type === "CS_MEO") {
          const cF = alignFinishForward(addCalendarDays(c.date, 1), cal, ctx);
          fExcl = maxDate(fExcl, cF);
        } else if (c.type === "CS_MANDFIN") {
          const cF = alignFinishForward(addCalendarDays(c.date, 1), cal, ctx);
          if (fExcl > cF) {
            warnings.push({
              code: "CONSTRAINT_BROKEN_LOGIC",
              severity: "warning",
              activityId: act.id,
              params: { constraintType: c.type, constraintDate: c.date, computedFinish: addCalendarDays(fExcl, -1) },
            });
          }
          fExcl = cF;
        }
      }

      const displayStart = actStart ?? remStart;
      earlyS.set(id, displayStart);
      earlyF.set(id, fExcl);
      effectiveStartForSucc.set(id, displayStart);
      continue;
    }

    // --- Not-Started Activity ---
    if (act.actualStart || act.actualFinish) {
      warnings.push({
        code: "INCONSISTENT_ACTUALS",
        severity: "warning",
        activityId: act.id,
        params: {
          reason: "not_started_has_actual_dates",
          actualStart: act.actualStart ?? null,
          actualFinish: act.actualFinish ?? null,
        },
      });
    }

    const baseStart = nextWorkingDay(notStartedFloor, cal, ctx);
    let es = baseStart;
    let efMin: string | null = null;

    if (isFinishMilestone(act.taskType)) {
      // Unlinked finish milestone sits at baseStart (exclusive finish = baseStart + 1) unless driven by preds
      if (inEdges.length === 0) {
        const fExcl = addCalendarDays(baseStart, 1);
        es = fExcl;
        efMin = fExcl;
      } else {
        // Driven by predecessors; never before dataDate/notStartedFloor
        let drivenF = baseStart;
        for (const e of inEdges) {
          const predS = earlyS.get(e.predId)!;
          const predF = earlyF.get(e.predId)!;
          const predCal = actCalMap.get(e.predId)!;
          const predCtx = getCalContext(predCal);
          const bound = computeForwardEdgeBound(e, predS, predF, predCal, cal, predCtx, ctx);
          if (bound.kind === "start") {
            // FS/SS into a Finish Milestone: finish milestone occurs at the end of pred (predF) if lag=0
            if (e.type === "PR_FS" && e.lagDays === 0) {
              drivenF = maxDate(drivenF, alignFinishForward(predF, cal, ctx));
            } else {
              drivenF = maxDate(drivenF, alignFinishForward(bound.date, cal, ctx));
            }
          } else {
            drivenF = maxDate(drivenF, bound.date);
          }
        }
        // Never before notStartedFloor (display finish >= previous working day or notStartedFloor)
        const floorF = alignFinishForward(baseStart, cal, ctx);
        const fExcl = maxDate(drivenF, floorF);
        es = fExcl;
        efMin = fExcl;
      }
    } else {
      for (const e of inEdges) {
        const predS = earlyS.get(e.predId)!;
        const predF = earlyF.get(e.predId)!;
        const predCal = actCalMap.get(e.predId)!;
        const predCtx = getCalContext(predCal);
        const bound = computeForwardEdgeBound(e, predS, predF, predCal, cal, predCtx, ctx);
        if (bound.kind === "start") {
          es = maxDate(es, bound.date);
        } else {
          efMin = efMin ? maxDate(efMin, bound.date) : bound.date;
        }
      }
    }

    let ef: string;
    if (isFinishMilestone(act.taskType)) {
      ef = efMin!;
      es = ef;
    } else if (isStartMilestone(act.taskType) || durDays === 0) {
      if (efMin && efMin > es) {
        es = nextWorkingDay(efMin, cal, ctx);
      }
      ef = es;
    } else {
      ef = finishFromStart(es, durDays, act.taskType, cal, ctx);
      if (efMin && efMin > ef) {
        ef = efMin;
        es = maxDate(baseStart, startFromFinish(ef, durDays, act.taskType, cal, ctx));
      }
    }

    // Apply forward constraints
    for (const c of constraints) {
      if (c.type === "CS_MSOA" || c.type === "CS_MSO") {
        const cS = nextWorkingDay(c.date, cal, ctx);
        if (cS > es) {
          es = cS;
          ef = isFinishMilestone(act.taskType)
            ? addCalendarDays(es, 1)
            : finishFromStart(es, durDays, act.taskType, cal, ctx);
        }
      } else if (c.type === "CS_MEOA" || c.type === "CS_MEO") {
        const cF = alignFinishForward(addCalendarDays(c.date, 1), cal, ctx);
        if (cF > ef) {
          ef = cF;
          es = isFinishMilestone(act.taskType)
            ? ef
            : maxDate(baseStart, startFromFinish(ef, durDays, act.taskType, cal, ctx));
        }
      } else if (c.type === "CS_MANDSTART") {
        const cS = nextWorkingDay(c.date, cal, ctx);
        if (es > cS) {
          warnings.push({
            code: "CONSTRAINT_BROKEN_LOGIC",
            severity: "warning",
            activityId: act.id,
            params: { constraintType: c.type, constraintDate: c.date, logicEarlyStart: es },
          });
        }
        es = cS;
        ef = isFinishMilestone(act.taskType)
          ? addCalendarDays(es, 1)
          : finishFromStart(es, durDays, act.taskType, cal, ctx);
      } else if (c.type === "CS_MANDFIN") {
        const cF = alignFinishForward(addCalendarDays(c.date, 1), cal, ctx);
        if (ef > cF) {
          warnings.push({
            code: "CONSTRAINT_BROKEN_LOGIC",
            severity: "warning",
            activityId: act.id,
            params: { constraintType: c.type, constraintDate: c.date, logicEarlyFinish: addCalendarDays(ef, -1) },
          });
        }
        ef = cF;
        es = isFinishMilestone(act.taskType)
          ? ef
          : startFromFinish(ef, durDays, act.taskType, cal, ctx);
      }
    }

    earlyS.set(id, es);
    earlyF.set(id, ef);
    effectiveStartForSucc.set(id, es);
  }

  // Compute Project Early Start & Early Finish across non-cycle-affected activities
  let projectEarlyStart: string | null = null;
  let projectEarlyFinishExcl: string | null = null;
  let projectEarlyFinishDisplay: string | null = null;

  for (const id of topoOrder) {
    const act = actMap.get(id)!;
    const es = earlyS.get(id)!;
    const ef = earlyF.get(id)!;
    const dispS = isFinishMilestone(act.taskType) ? addCalendarDays(ef, -1) : es;
    const dispF =
      isStartMilestone(act.taskType) || (actDurDaysMap.get(id) === 0 && !isFinishMilestone(act.taskType) && act.statusCode !== "TK_Complete")
        ? es
        : addCalendarDays(ef, -1);

    if (!projectEarlyStart || dispS < projectEarlyStart) {
      projectEarlyStart = dispS;
    }
    if (!projectEarlyFinishExcl || ef > projectEarlyFinishExcl) {
      projectEarlyFinishExcl = ef;
    }
    if (!projectEarlyFinishDisplay || dispF > projectEarlyFinishDisplay) {
      projectEarlyFinishDisplay = dispF;
    }
  }

  // Backward pass boundary: mustFinishBy (inclusive -> exclusive = +1 day) if set, else latest early finish
  const backwardBoundaryExcl = mustFinishBy
    ? addCalendarDays(mustFinishBy, 1)
    : projectEarlyFinishExcl;

  // 6. Backward Pass (reverse topological order)
  const lateS = new Map<string, string>();
  const lateF = new Map<string, string>();

  for (let i = topoOrder.length - 1; i >= 0; i -= 1) {
    const id = topoOrder[i];
    const act = actMap.get(id)!;
    if (act.statusCode === "TK_Complete") {
      continue; // Completed activities are excluded from float & critical path
    }

    const cal = actCalMap.get(id)!;
    const ctx = getCalContext(cal);
    const durDays = actDurDaysMap.get(id) ?? 0;
    const constraints = actConstraintsMap.get(id) ?? [];

    let lf = backwardBoundaryExcl
      ? isStartMilestone(act.taskType) || (durDays === 0 && !isFinishMilestone(act.taskType))
        ? previousWorkingDay(backwardBoundaryExcl, cal, ctx)
        : alignFinishBackward(backwardBoundaryExcl, cal, ctx)
      : earlyF.get(id)!;

    let lsMax: string | null = null;

    const outEdges = outgoing.get(id) ?? [];
    for (const e of outEdges) {
      if (cycleAffectedSet.has(e.succId)) continue;
      const succAct = actMap.get(e.succId)!;
      if (succAct.statusCode === "TK_Complete") continue;

      const succLS = lateS.get(e.succId);
      const succLF = lateF.get(e.succId);
      if (!succLS || !succLF) continue;

      if (isFinishMilestone(succAct.taskType) && e.type === "PR_FS" && e.lagDays === 0) {
        // FS(0) into Finish Milestone means pred finish <= milestone finish
        const aligned = alignFinishBackward(succLF, cal, ctx);
        lf = minDate(lf, aligned);
        continue;
      }

      const bound = computeBackwardEdgeBound(e, succLS, succLF, cal, ctx);
      if (bound.kind === "finish") {
        lf = minDate(lf, bound.date);
      } else {
        lsMax = lsMax ? minDate(lsMax, bound.date) : bound.date;
      }
    }

    // Derive LS from LF (and tighten if SS/SF gave a tighter LS bound)
    let ls: string;
    if (isFinishMilestone(act.taskType)) {
      if (lsMax && lsMax < lf) {
        lf = alignFinishBackward(lsMax, cal, ctx);
      }
      ls = lf;
    } else if (isStartMilestone(act.taskType) || durDays === 0) {
      ls = lsMax ? minDate(lf, lsMax) : lf;
      lf = ls;
    } else {
      ls = startFromFinish(lf, durDays, act.taskType, cal, ctx);
      if (lsMax && lsMax < ls) {
        ls = lsMax;
        lf = finishFromStart(ls, durDays, act.taskType, cal, ctx);
      }
    }

    // Apply backward constraints
    for (const c of constraints) {
      if (c.type === "CS_MEOB" || c.type === "CS_MEO") {
        const cF = alignFinishBackward(addCalendarDays(c.date, 1), cal, ctx);
        if (cF < lf) {
          lf = cF;
          ls = isFinishMilestone(act.taskType)
            ? lf
            : startFromFinish(lf, durDays, act.taskType, cal, ctx);
        }
      } else if (c.type === "CS_MSOB" || c.type === "CS_MSO") {
        const cS = previousWorkingDay(c.date, cal, ctx);
        if (cS < ls) {
          ls = cS;
          lf = isFinishMilestone(act.taskType)
            ? addCalendarDays(ls, 1)
            : finishFromStart(ls, durDays, act.taskType, cal, ctx);
        }
      } else if (c.type === "CS_MANDSTART") {
        const cS = nextWorkingDay(c.date, cal, ctx);
        if (ls < cS) {
          warnings.push({
            code: "CONSTRAINT_BROKEN_LOGIC",
            severity: "warning",
            activityId: act.id,
            params: { constraintType: c.type, constraintDate: c.date, logicLateStart: ls },
          });
        }
        ls = cS;
        lf = isFinishMilestone(act.taskType)
          ? addCalendarDays(ls, 1)
          : finishFromStart(ls, durDays, act.taskType, cal, ctx);
      } else if (c.type === "CS_MANDFIN") {
        const cF = alignFinishForward(addCalendarDays(c.date, 1), cal, ctx);
        if (lf < cF) {
          warnings.push({
            code: "CONSTRAINT_BROKEN_LOGIC",
            severity: "warning",
            activityId: act.id,
            params: { constraintType: c.type, constraintDate: c.date, logicLateFinish: addCalendarDays(lf, -1) },
          });
        }
        lf = cF;
        ls = isFinishMilestone(act.taskType)
          ? lf
          : startFromFinish(lf, durDays, act.taskType, cal, ctx);
      }
    }

    lateS.set(id, ls);
    lateF.set(id, lf);
  }

  // 7. Compute Float (TF, FF), Criticality, and LOE/WBS spanning dates
  const results: CpmActivityResult[] = [];
  const activityById: Record<string, CpmActivityResult> = {};
  const criticalPathIds: string[] = [];
  const nearCriticalIds: string[] = [];

  // First build non-LOE/WBS results
  for (const act of input.activities) {
    if (isSummaryOrLoeType(act.taskType)) continue;

    const cal = actCalMap.get(act.id)!;
    const ctx = getCalContext(cal);
    const durDays = actDurDaysMap.get(act.id) ?? 0;
    const isMile = isStartMilestone(act.taskType) || isFinishMilestone(act.taskType);

    if (cycleAffectedSet.has(act.id)) {
      const res: CpmActivityResult = {
        id: act.id,
        taskCode: act.taskCode,
        taskName: act.taskName,
        taskType: act.taskType,
        statusCode: act.statusCode,
        calendarId: cal.id,
        calendarSource: cal.source,
        dayHrCnt: cal.dayHrCnt,
        remainingDurationDays: durDays,
        earlyStart: null,
        earlyFinish: null,
        earlyFinishExclusive: null,
        lateStart: null,
        lateFinish: null,
        lateFinishExclusive: null,
        totalFloatDays: null,
        freeFloatDays: null,
        isCritical: false,
        isNearCritical: false,
        isCycleAffected: true,
        isMilestone: isMile,
        isSummaryOrLoe: false,
      };
      results.push(res);
      activityById[act.id] = res;
      continue;
    }

    const es = earlyS.get(act.id)!;
    const ef = earlyF.get(act.id)!;
    const dispES = isFinishMilestone(act.taskType) ? addCalendarDays(ef, -1) : es;
    const dispEF =
      isStartMilestone(act.taskType) || (durDays === 0 && !isFinishMilestone(act.taskType) && act.statusCode !== "TK_Complete")
        ? es
        : addCalendarDays(ef, -1);

    if (act.statusCode === "TK_Complete") {
      const res: CpmActivityResult = {
        id: act.id,
        taskCode: act.taskCode,
        taskName: act.taskName,
        taskType: act.taskType,
        statusCode: act.statusCode,
        calendarId: cal.id,
        calendarSource: cal.source,
        dayHrCnt: cal.dayHrCnt,
        remainingDurationDays: 0,
        earlyStart: dispES,
        earlyFinish: dispEF,
        earlyFinishExclusive: ef,
        lateStart: null,
        lateFinish: null,
        lateFinishExclusive: null,
        totalFloatDays: null,
        freeFloatDays: null,
        isCritical: false,
        isNearCritical: false,
        isCycleAffected: false,
        isMilestone: isMile,
        isSummaryOrLoe: false,
      };
      results.push(res);
      activityById[act.id] = res;
      continue;
    }

    const ls = lateS.get(act.id)!;
    const lf = lateF.get(act.id)!;
    const dispLS = isFinishMilestone(act.taskType) ? addCalendarDays(lf, -1) : ls;
    const dispLF =
      isStartMilestone(act.taskType) || (durDays === 0 && !isFinishMilestone(act.taskType))
        ? ls
        : addCalendarDays(lf, -1);

    // Total Float = LF - EF in activity-calendar working days
    const tf = workingDaysBetween(ef, lf, cal, ctx);

    // Free Float = minimum successor slack by relationship type (to project early finish if no successor)
    let ff: number | null = null;
    const outEdges = (outgoing.get(act.id) ?? []).filter(
      (e) => !cycleAffectedSet.has(e.succId) && actMap.get(e.succId)!.statusCode !== "TK_Complete"
    );

    if (outEdges.length === 0) {
      if (projectEarlyFinishExcl) {
        ff = workingDaysBetween(ef, projectEarlyFinishExcl, cal, ctx);
      } else {
        ff = 0;
      }
    } else {
      for (const e of outEdges) {
        const succES = earlyS.get(e.succId)!;
        const succEF = earlyF.get(e.succId)!;
        const succAct = actMap.get(e.succId)!;

        let slack: number;
        if (isFinishMilestone(succAct.taskType) && e.type === "PR_FS" && e.lagDays === 0) {
          slack = workingDaysBetween(ef, succEF, cal, ctx);
        } else {
          // Use backward bound from successor's EARLY dates to compute exact slack on activity's calendar
          const maxBound = computeBackwardEdgeBound(e, succES, succEF, cal, ctx);
          if (maxBound.kind === "finish") {
            slack = workingDaysBetween(ef, maxBound.date, cal, ctx);
          } else {
            slack = workingDaysBetween(es, maxBound.date, cal, ctx);
          }
        }
        ff = ff === null ? slack : Math.min(ff, slack);
      }
    }

    const isCritical = tf <= 0;
    const isNearCritical = tf > 0 && tf <= nearCriticalDays;
    if (isCritical) criticalPathIds.push(act.id);
    if (isNearCritical) nearCriticalIds.push(act.id);

    if (includeSaudiRegWarnings && dispES && dispEF) {
      const regWarns = getSaudiRegulatoryWarnings({
        startIso: dispES,
        endIso: dispEF,
        activityId: act.id,
        yearConfigs: input.saudiCalendarOptions?.yearConfigs,
      });
      for (const w of regWarns) {
        warnings.push(w);
      }
    }

    const res: CpmActivityResult = {
      id: act.id,
      taskCode: act.taskCode,
      taskName: act.taskName,
      taskType: act.taskType,
      statusCode: act.statusCode,
      calendarId: cal.id,
      calendarSource: cal.source,
      dayHrCnt: cal.dayHrCnt,
      remainingDurationDays: durDays,
      earlyStart: dispES,
      earlyFinish: dispEF,
      earlyFinishExclusive: ef,
      lateStart: dispLS,
      lateFinish: dispLF,
      lateFinishExclusive: lf,
      totalFloatDays: tf,
      freeFloatDays: ff,
      isCritical,
      isNearCritical,
      isCycleAffected: false,
      isMilestone: isMile,
      isSummaryOrLoe: false,
    };
    results.push(res);
    activityById[act.id] = res;
  }

  // 8. Date LOE / WBS activities AFTER the passes (they never drive logic)
  for (const act of input.activities) {
    if (!isSummaryOrLoeType(act.taskType)) continue;
    const cal = actCalMap.get(act.id)!;
    const ctx = getCalContext(cal);

    let spanES: string | null = null;
    let spanEF: string | null = null;
    let spanLS: string | null = null;
    let spanLF: string | null = null;

    // Collect driven/referenced activities: linked activities first, else same WBS, else whole project
    const linked = loeLinkedIds.get(act.id);
    const candidates: CpmActivityResult[] = [];
    if (linked && linked.size > 0) {
      for (const cid of linked) {
        const r = activityById[cid];
        if (r && r.earlyStart && r.earlyFinish) candidates.push(r);
      }
    } else if (act.wbsId) {
      for (const r of results) {
        const raw = actMap.get(r.id);
        if (raw?.wbsId === act.wbsId && r.earlyStart && r.earlyFinish) {
          candidates.push(r);
        }
      }
    }

    for (const c of candidates) {
      if (c.earlyStart && (!spanES || c.earlyStart < spanES)) spanES = c.earlyStart;
      if (c.earlyFinish && (!spanEF || c.earlyFinish > spanEF)) spanEF = c.earlyFinish;
      if (c.lateStart && (!spanLS || c.lateStart < spanLS)) spanLS = c.lateStart;
      if (c.lateFinish && (!spanLF || c.lateFinish > spanLF)) spanLF = c.lateFinish;
    }

    if (!spanES) spanES = projectEarlyStart;
    if (!spanEF) spanEF = projectEarlyFinishDisplay;

    const efExcl = spanEF ? addCalendarDays(spanEF, 1) : null;
    const lfExcl = spanLF ? addCalendarDays(spanLF, 1) : null;
    const durDays =
      spanES && efExcl ? Math.max(0, workingDaysBetween(spanES, efExcl, cal, ctx)) : 0;

    const res: CpmActivityResult = {
      id: act.id,
      taskCode: act.taskCode,
      taskName: act.taskName,
      taskType: act.taskType,
      statusCode: act.statusCode,
      calendarId: cal.id,
      calendarSource: cal.source,
      dayHrCnt: cal.dayHrCnt,
      remainingDurationDays: durDays,
      earlyStart: spanES,
      earlyFinish: spanEF,
      earlyFinishExclusive: efExcl,
      lateStart: spanLS,
      lateFinish: spanLF,
      lateFinishExclusive: lfExcl,
      totalFloatDays: null,
      freeFloatDays: null,
      isCritical: false,
      isNearCritical: false,
      isCycleAffected: false,
      isMilestone: false,
      isSummaryOrLoe: true,
    };
    results.push(res);
    activityById[act.id] = res;
  }

  // Restore original input order in `results`
  const orderedResults = input.activities.map((a) => activityById[a.id]);

  return {
    dataDate,
    projectStart,
    mustFinishBy,
    projectEarlyStart,
    projectEarlyFinish: projectEarlyFinishDisplay,
    projectLateFinish: backwardBoundaryExcl
      ? addCalendarDays(backwardBoundaryExcl, -1)
      : null,
    nearCriticalDays,
    activities: orderedResults,
    activityById,
    criticalPathIds,
    nearCriticalIds,
    diagnostics: {
      hasCycles: cycleAffectedSet.size > 0,
      cyclePaths,
      cycleAffectedIds: Array.from(cycleAffectedSet),
      selfLinks,
      duplicateLinks,
      danglingLinks,
      externalLinks,
      openEndNoPredecessorIds,
      openEndNoSuccessorIds,
    },
    warnings,
  };
}

// ============================================================================
// P6 Parity Comparison (Pure Function)
// ============================================================================

export type P6VarianceCause =
  | "calendar_fallback_saudi"
  | "non_integer_duration"
  | "non_integer_lag"
  | "resource_calendar_unsupported"
  | "unsupported_constraint"
  | "out_of_sequence_progress"
  | "inconsistent_actuals"
  | "cycle_affected"
  | "missing_p6_data"
  | "unexplained";

export interface P6ActivityComparisonRow {
  activityId: string;
  taskCode: string;
  taskName: string;
  computed: {
    earlyStart: string | null;
    earlyFinish: string | null;
    lateStart: string | null;
    lateFinish: string | null;
    totalFloatDays: number | null;
    freeFloatDays: number | null;
  };
  imported: {
    earlyStart: string | null;
    earlyFinish: string | null;
    lateStart: string | null;
    lateFinish: string | null;
    totalFloatDays: number | null;
    freeFloatDays: number | null;
  };
  variance: {
    /** Calendar-day diff (`computed - imported`). */
    earlyStartDays: number | null;
    earlyFinishDays: number | null;
    lateStartDays: number | null;
    lateFinishDays: number | null;
    /** Working-day diff (`computed - imported`). */
    totalFloatDays: number | null;
    freeFloatDays: number | null;
  };
  hasVariance: boolean;
  causes: P6VarianceCause[];
}

export interface P6ComparisonReport {
  totalCompared: number;
  exactMatchCount: number;
  varianceCount: number;
  unexplainedCount: number;
  rows: P6ActivityComparisonRow[];
}

function dateDiffOrNull(computed: string | null, imported: string | null): number | null {
  if (!computed || !imported) return null;
  return diffCalendarDays(imported, computed);
}

function numDiffOrNull(computed: number | null, imported: number | null): number | null {
  if (computed === null || imported === null) return null;
  return Math.round((computed - imported) * 100) / 100;
}

/**
 * Pure comparison of CPM engine output against imported Primavera P6 values.
 * Assigns ONLY detectable causes from engine warnings/state; if any variance
 * exists with no detectable cause, assigns `"unexplained"`.
 */
export function compareWithP6(
  cpmResult: CpmEngineResult,
  activities: ReadonlyArray<CpmActivityInput>
): P6ComparisonReport {
  const warningsByAct = new Map<string, Set<string>>();
  for (const w of cpmResult.warnings) {
    if (!w.activityId) continue;
    let set = warningsByAct.get(w.activityId);
    if (!set) {
      set = new Set();
      warningsByAct.set(w.activityId, set);
    }
    set.add(w.code);
  }

  const rows: P6ActivityComparisonRow[] = [];
  let exactMatchCount = 0;
  let varianceCount = 0;
  let unexplainedCount = 0;

  for (const raw of activities) {
    const comp = cpmResult.activityById[raw.id];
    if (!comp) continue;

    const dayHr = comp.dayHrCnt > 0 ? comp.dayHrCnt : 8;
    const importedTF =
      raw.p6TotalFloatHours !== null && raw.p6TotalFloatHours !== undefined
        ? Math.round((raw.p6TotalFloatHours / dayHr) * 100) / 100
        : null;
    const importedFF =
      raw.p6FreeFloatHours !== null && raw.p6FreeFloatHours !== undefined
        ? Math.round((raw.p6FreeFloatHours / dayHr) * 100) / 100
        : null;

    const imported = {
      earlyStart: raw.p6EarlyStart ?? null,
      earlyFinish: raw.p6EarlyFinish ?? null,
      lateStart: raw.p6LateStart ?? null,
      lateFinish: raw.p6LateFinish ?? null,
      totalFloatDays: importedTF,
      freeFloatDays: importedFF,
    };

    const computed = {
      earlyStart: comp.earlyStart,
      earlyFinish: comp.earlyFinish,
      lateStart: comp.lateStart,
      lateFinish: comp.lateFinish,
      totalFloatDays: comp.totalFloatDays,
      freeFloatDays: comp.freeFloatDays,
    };

    const variance = {
      earlyStartDays: dateDiffOrNull(computed.earlyStart, imported.earlyStart),
      earlyFinishDays: dateDiffOrNull(computed.earlyFinish, imported.earlyFinish),
      lateStartDays: dateDiffOrNull(computed.lateStart, imported.lateStart),
      lateFinishDays: dateDiffOrNull(computed.lateFinish, imported.lateFinish),
      totalFloatDays: numDiffOrNull(computed.totalFloatDays, imported.totalFloatDays),
      freeFloatDays: numDiffOrNull(computed.freeFloatDays, imported.freeFloatDays),
    };

    const hasVariance =
      (variance.earlyStartDays !== null && variance.earlyStartDays !== 0) ||
      (variance.earlyFinishDays !== null && variance.earlyFinishDays !== 0) ||
      (variance.lateStartDays !== null && variance.lateStartDays !== 0) ||
      (variance.lateFinishDays !== null && variance.lateFinishDays !== 0) ||
      (variance.totalFloatDays !== null && Math.abs(variance.totalFloatDays) > 1e-6) ||
      (variance.freeFloatDays !== null && Math.abs(variance.freeFloatDays) > 1e-6);

    const causes: P6VarianceCause[] = [];
    const actWarns = warningsByAct.get(raw.id);

    if (hasVariance) {
      if (comp.isCycleAffected) causes.push("cycle_affected");
      if (comp.calendarSource === "saudi_fallback") causes.push("calendar_fallback_saudi");
      if (actWarns?.has("NON_INTEGER_DURATION")) causes.push("non_integer_duration");
      if (actWarns?.has("NON_INTEGER_LAG")) causes.push("non_integer_lag");
      if (actWarns?.has("RESOURCE_CALENDAR_UNSUPPORTED")) causes.push("resource_calendar_unsupported");
      if (actWarns?.has("UNSUPPORTED_CONSTRAINT")) causes.push("unsupported_constraint");
      if (actWarns?.has("OUT_OF_SEQUENCE_PROGRESS")) causes.push("out_of_sequence_progress");
      if (actWarns?.has("INCONSISTENT_ACTUALS")) causes.push("inconsistent_actuals");

      if (causes.length === 0) {
        causes.push("unexplained");
        unexplainedCount += 1;
      }
      varianceCount += 1;
    } else {
      const anyImportedPresent =
        imported.earlyStart !== null ||
        imported.earlyFinish !== null ||
        imported.lateStart !== null ||
        imported.lateFinish !== null ||
        imported.totalFloatDays !== null;
      if (!anyImportedPresent && !comp.isSummaryOrLoe) {
        causes.push("missing_p6_data");
      }
      exactMatchCount += 1;
    }

    rows.push({
      activityId: raw.id,
      taskCode: raw.taskCode,
      taskName: raw.taskName,
      computed,
      imported,
      variance,
      hasVariance,
      causes,
    });
  }

  return {
    totalCompared: rows.length,
    exactMatchCount,
    varianceCount,
    unexplainedCount,
    rows,
  };
}
