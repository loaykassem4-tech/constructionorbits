/**
 * Pure, Deterministic BOQ-to-CPM Schedule Generator Engine (Phase 10B-1).
 *
 * Rules:
 * - Zero AI/LLM calls, zero DB calls, zero `Date.now()`, zero random IDs.
 * - Same input ALWAYS produces byte-identical output (explicit tie-breakers).
 * - Reuses `lib/saudi-calendar.ts` and `lib/cpm-engine.ts` — never duplicates date math.
 * - Missing/zero/negative/lump-sum rates are flagged "Needs duration" — NEVER invented or defaulted to 0.
 * - Saving and exporting are blocked while ANY activity has missing duration.
 */

import {
  runCpmSchedule,
  type CpmActivityInput,
  type CpmActivityResult,
  type CpmEngineResult,
  type CpmPredType,
  type CpmRelationshipInput,
} from "./cpm-engine";
import {
  isValidIsoDate,
  type P6CalendarInput,
  type SaudiCalendarOptions,
  type ScheduleWarning,
} from "./saudi-calendar";
import {
  DEFAULT_TRADE_SEQUENCE,
  mapBoqDisciplineToTrade,
  type ScheduleTradeKey,
  type TradeKey,
} from "./trade-sequence";

export type GeneratedRateSource =
  | "master_rate"
  | "inline_rate"
  | "manual"
  | "milestone";

export type GeneratedLinkSource =
  | "assumed"
  | "template"
  | "milestone"
  | "manual";

export interface GeneratorBoqLineInput {
  boqItemId: string;
  boqLineUid: string;
  boqVersion: number;
  itemCode: string;
  title: string;
  unit: string | null;
  plannedQty: number;
  discipline: string | null;
  specialty?: string | null;
  category?: string | null;
  measurementType?: "quantity" | "lump_sum" | string | null;
  /** Optional master productivity_rate_id linked via boq_cost_breakdowns or user selection. */
  productivityRateId?: string | null;
  /** Deterministic BOQ ordering index (from import order). */
  lineOrder: number;
}

export interface GeneratorProductivityRateInput {
  id: string;
  label: string;
  unit: string;
  discipline: string | null;
  /** `productivity_rates.daily_rate_per_worker` — treated as 1-worker crew rate by default. */
  dailyRatePerWorker: number | null;
}

export interface ActivityUserOverride {
  tradeOverride?: ScheduleTradeKey | null;
  /** Inline daily rate per crew (applies to this schedule only, never writes master table). */
  inlineDailyRatePerCrew?: number | null;
  crews?: number | null;
  /** Manual duration in working days (when entered directly). */
  manualDurationDays?: number | null;
  manualReason?: string | null;
}

export interface TradeLinkOverride {
  fromTrade: TradeKey;
  toTrade: TradeKey;
  type: CpmPredType;
  lagDays: number;
  removed?: boolean;
}

export interface ActivityLinkOverride {
  id?: string;
  predecessorCode: string;
  successorCode: string;
  type: CpmPredType;
  lagDays: number;
  /** If true, suppresses an auto-generated assumed/template link with same pred->succ. */
  removed?: boolean;
}

export interface ScheduleGeneratorInput {
  projectId: string;
  projectName: string;
  boqVersion: number;
  /** Required schedule start date (`YYYY-MM-DD`). */
  projectStartDate: string;
  /** Required schedule data date (`YYYY-MM-DD`). Passed explicitly, never defaulted via Date.now(). */
  dataDate: string;
  boqLines: ReadonlyArray<GeneratorBoqLineInput>;
  productivityRates: ReadonlyArray<GeneratorProductivityRateInput>;
  /** Existing saved activity code map (`boq_line_uid -> activity_code`) for stable IDs on regeneration. */
  existingCodesByBoqUid?: Readonly<Record<string, string>>;
  /** Per-`boq_line_uid` inline user overrides (preserved across regeneration). */
  overridesByBoqUid?: Readonly<Record<string, ActivityUserOverride>>;
  /** Custom trade order (defaults to `DEFAULT_TRADE_SEQUENCE`). */
  tradeSequence?: ReadonlyArray<TradeKey>;
  /** Custom inter-trade link overrides (type/lag/remove). */
  tradeLinkOverrides?: ReadonlyArray<TradeLinkOverride>;
  /** Custom activity-level link overrides (FS/SS/FF/SF, lag, remove). */
  activityLinkOverrides?: ReadonlyArray<ActivityLinkOverride>;
  /** Calendar configuration (defaults to Saudi Sat-Thu 8h/day fallback if none supplied). */
  calendars?: ReadonlyArray<P6CalendarInput>;
  calendarId?: string | null;
  dayHrCnt?: number;
  saudiCalendarOptions?: SaudiCalendarOptions;
  nearCriticalDays?: number;
}

export interface GeneratedActivity {
  activityCode: string;
  boqLineUid: string | null;
  boqItemId: string | null;
  boqVersion: number | null;
  itemCode: string | null;
  taskName: string;
  taskType: "TT_Task" | "TT_Mile" | "TT_FinMile";
  wbsTrade: ScheduleTradeKey;
  wbsCategory: string;
  plannedQty: number | null;
  unit: string | null;
  productivityRate: number | null;
  rateSource: GeneratedRateSource;
  crews: number;
  durationDays: number | null;
  needsDuration: boolean;
  manualReason: string | null;
  assumptions: string[];
  warnings: ScheduleWarning[];
  sortOrder: number;
  /** Populated ONLY when all activities have valid durations (`hasMissingDuration === false`). */
  earlyStart: string | null;
  earlyFinish: string | null;
  lateStart: string | null;
  lateFinish: string | null;
  totalFloatDays: number | null;
  freeFloatDays: number | null;
  isCritical: boolean;
  isNearCritical: boolean;
}

export interface GeneratedLink {
  predecessorCode: string;
  successorCode: string;
  predType: CpmPredType;
  lagDays: number;
  linkSource: GeneratedLinkSource;
  isAssumed: boolean;
}

export interface ExcludedBoqLine {
  boqLineUid: string;
  boqItemId: string;
  itemCode: string;
  title: string;
  plannedQty: number;
  reason: "non_positive_qty";
}

export interface ActiveTradePair {
  fromTrade: TradeKey;
  toTrade: TradeKey;
  fromActivityCode: string;
  toActivityCode: string;
  type: CpmPredType;
  lagDays: number;
  isRemoved: boolean;
  isOverridden: boolean;
}

export interface ScheduleGeneratorSummary {
  totalTasks: number;
  totalMilestones: number;
  excludedCount: number;
  missingDurationCount: number;
  warningActivityCount: number;
  /** Null whenever ANY activity has missing duration (never treat missing as 0). */
  projectFinishDate: string | null;
  totalDurationWorkDays: number | null;
  criticalCount: number | null;
  nearCriticalCount: number | null;
}

export interface ScheduleGeneratorResult {
  projectId: string;
  boqVersion: number;
  projectStartDate: string;
  dataDate: string;
  dayHrCnt: number;
  tradeSequence: TradeKey[];
  presentTrades: TradeKey[];
  activeTradeLinks: ActiveTradePair[];
  activities: GeneratedActivity[];
  links: GeneratedLink[];
  excludedLines: ExcludedBoqLine[];
  warnings: ScheduleWarning[];
  linkValidationErrors: ScheduleWarning[];
  hasMissingDuration: boolean;
  isSaveAllowed: boolean;
  isExportAllowed: boolean;
  summary: ScheduleGeneratorSummary;
  /** Present ONLY when `hasMissingDuration === false` and no link errors block CPM. */
  cpmResult: CpmEngineResult | null;
}

export const PROJECT_START_MILESTONE_CODE = "MS_START";
export const PROJECT_FINISH_MILESTONE_CODE = "MF_FINISH";

// ============================================================================
// Pure Duration & Unit Helpers
// ============================================================================

export function normalizeUnit(unit: string | null | undefined): string {
  return (unit ?? "").trim().toLowerCase();
}

/**
 * Deterministic duration formula:
 *   `max(1, ceil(planned_qty / (daily_rate_per_crew * crews) - 1e-9))`
 * Returns `null` if inputs are missing or non-positive.
 */
export function computeDurationDays(
  plannedQty: number,
  dailyRatePerCrew: number,
  crews = 1
): number | null {
  if (
    !Number.isFinite(plannedQty) ||
    plannedQty <= 0 ||
    !Number.isFinite(dailyRatePerCrew) ||
    dailyRatePerCrew <= 0 ||
    !Number.isFinite(crews) ||
    crews <= 0
  ) {
    return null;
  }
  const raw = plannedQty / (dailyRatePerCrew * crews);
  return Math.max(1, Math.ceil(raw - 1e-9));
}

function parseNumericCode(code: string): number | null {
  const m = /^A(\d+)$/.exec(code);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) ? n : null;
}

function formatActivityCode(num: number): string {
  return `A${String(num)}`;
}

/**
 * Checks whether adding/keeping `links` over `codes` creates a cycle using
 * iterative Kahn's topological sort (zero recursion).
 */
export function detectLinkCycles(
  codes: ReadonlyArray<string>,
  links: ReadonlyArray<Pick<GeneratedLink, "predecessorCode" | "successorCode">>
): string[] {
  const codeSet = new Set(codes);
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();

  for (const c of codeSet) {
    inDegree.set(c, 0);
    adj.set(c, []);
  }

  for (const l of links) {
    if (!codeSet.has(l.predecessorCode) || !codeSet.has(l.successorCode)) continue;
    adj.get(l.predecessorCode)!.push(l.successorCode);
    inDegree.set(l.successorCode, (inDegree.get(l.successorCode) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [c, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(c);
  }

  let head = 0;
  let visited = 0;
  while (head < queue.length) {
    const u = queue[head++];
    visited += 1;
    for (const v of adj.get(u) ?? []) {
      const next = (inDegree.get(v) ?? 1) - 1;
      inDegree.set(v, next);
      if (next === 0) queue.push(v);
    }
  }

  if (visited === codeSet.size) return [];
  const affected: string[] = [];
  for (const [c, deg] of inDegree.entries()) {
    if (deg > 0) affected.push(c);
  }
  return affected.sort();
}

/**
 * Validates a candidate link edit against self-links, duplicates, and cycles.
 */
export function validateCandidateLink(params: {
  activityCodes: ReadonlyArray<string>;
  existingLinks: ReadonlyArray<GeneratedLink>;
  candidate: {
    predecessorCode: string;
    successorCode: string;
    predType: CpmPredType;
    lagDays: number;
  };
}): { ok: true } | { ok: false; code: "SELF_LINK" | "DUPLICATE_LINK" | "CYCLE_DETECTED" | "MISSING_NODE"; cycleNodes?: string[] } {
  const { activityCodes, existingLinks, candidate } = params;
  const codeSet = new Set(activityCodes);
  if (!codeSet.has(candidate.predecessorCode) || !codeSet.has(candidate.successorCode)) {
    return { ok: false, code: "MISSING_NODE" };
  }
  if (candidate.predecessorCode === candidate.successorCode) {
    return { ok: false, code: "SELF_LINK" };
  }
  const dup = existingLinks.some(
    (l) =>
      l.predecessorCode === candidate.predecessorCode &&
      l.successorCode === candidate.successorCode &&
      l.predType === candidate.predType
  );
  if (dup) {
    return { ok: false, code: "DUPLICATE_LINK" };
  }
  const cycleNodes = detectLinkCycles(activityCodes, [
    ...existingLinks,
    candidate,
  ]);
  if (cycleNodes.length > 0) {
    return { ok: false, code: "CYCLE_DETECTED", cycleNodes };
  }
  return { ok: true };
}

// ============================================================================
// Main Deterministic Generator
// ============================================================================

export function generateScheduleFromBoq(
  input: ScheduleGeneratorInput
): ScheduleGeneratorResult {
  if (!isValidIsoDate(input.projectStartDate)) {
    throw new Error(
      `INVALID_PROJECT_START_DATE: "${input.projectStartDate}" is not a valid YYYY-MM-DD date.`
    );
  }
  if (!isValidIsoDate(input.dataDate)) {
    throw new Error(
      `INVALID_DATA_DATE: "${input.dataDate}" is not a valid YYYY-MM-DD date.`
    );
  }

  const dayHrCnt =
    input.dayHrCnt !== undefined && input.dayHrCnt > 0 ? input.dayHrCnt : 8;
  const nearCriticalDays = input.nearCriticalDays ?? 5;

  // Normalize trade sequence to include all 6 template trades deterministically
  const baseSequence: TradeKey[] = [];
  const seenTrades = new Set<TradeKey>();
  for (const t of input.tradeSequence ?? DEFAULT_TRADE_SEQUENCE) {
    if (!seenTrades.has(t)) {
      seenTrades.add(t);
      baseSequence.push(t);
    }
  }
  for (const t of DEFAULT_TRADE_SEQUENCE) {
    if (!seenTrades.has(t)) {
      seenTrades.add(t);
      baseSequence.push(t);
    }
  }
  const tradeRank = new Map<ScheduleTradeKey, number>();
  baseSequence.forEach((t, idx) => tradeRank.set(t, idx));
  tradeRank.set("unclassified", baseSequence.length);

  // Index productivity rates by id (deterministic lookup)
  const rateById = new Map<string, GeneratorProductivityRateInput>();
  for (const r of input.productivityRates) {
    rateById.set(r.id, r);
  }

  const warnings: ScheduleWarning[] = [];
  const excludedLines: ExcludedBoqLine[] = [];

  // 1. Filter out planned_qty <= 0 & map trades/durations
  interface PreTask {
    line: GeneratorBoqLineInput;
    trade: ScheduleTradeKey;
    category: string;
    activityCode: string;
    plannedQty: number;
    productivityRate: number | null;
    rateSource: GeneratedRateSource;
    crews: number;
    durationDays: number | null;
    needsDuration: boolean;
    manualReason: string | null;
    assumptions: string[];
    warnings: ScheduleWarning[];
  }

  const preTasks: PreTask[] = [];

  for (const line of input.boqLines) {
    if (!Number.isFinite(line.plannedQty) || line.plannedQty <= 0) {
      excludedLines.push({
        boqLineUid: line.boqLineUid,
        boqItemId: line.boqItemId,
        itemCode: line.itemCode,
        title: line.title,
        plannedQty: line.plannedQty,
        reason: "non_positive_qty",
      });
      warnings.push({
        code: "BOQ_LINE_EXCLUDED_NON_POSITIVE_QTY",
        severity: "info",
        params: {
          boqLineUid: line.boqLineUid,
          itemCode: line.itemCode,
          plannedQty: line.plannedQty,
        },
      });
      continue;
    }

    const override = input.overridesByBoqUid?.[line.boqLineUid];
    const mapping = mapBoqDisciplineToTrade(line.discipline, line.specialty);
    const trade: ScheduleTradeKey = override?.tradeOverride ?? mapping.trade;
    const category = (line.category ?? line.specialty ?? line.discipline ?? "").trim();

    const actAssumptions: string[] = [];
    const actWarnings: ScheduleWarning[] = [];

    if (!override?.tradeOverride && mapping.isDefaultedFromCivil) {
      actWarnings.push({
        code: "CIVIL_DEFAULTED_TO_CONCRETE",
        severity: "warning",
        params: {
          boqLineUid: line.boqLineUid,
          itemCode: line.itemCode,
          assignedTrade: "concrete",
        },
      });
    }
    if (trade === "unclassified") {
      actWarnings.push({
        code: "UNCLASSIFIED_TRADE",
        severity: "warning",
        params: {
          boqLineUid: line.boqLineUid,
          itemCode: line.itemCode,
          discipline: line.discipline ?? null,
        },
      });
    }

    const crews =
      override?.crews !== undefined &&
      override?.crews !== null &&
      Number.isFinite(override.crews) &&
      override.crews > 0
        ? override.crews
        : 1;

    const isLumpSum =
      (line.measurementType ?? "").trim().toLowerCase() === "lump_sum" ||
      normalizeUnit(line.unit) === "ls" ||
      normalizeUnit(line.unit) === "l.s." ||
      normalizeUnit(line.unit) === "lump sum";

    let productivityRate: number | null = null;
    let rateSource: GeneratedRateSource = "manual";
    let durationDays: number | null = null;
    let needsDuration = false;
    const manualReason: string | null = override?.manualReason?.trim() || null;

    // Priority 1: Explicit manual duration override
    if (
      override?.manualDurationDays !== undefined &&
      override?.manualDurationDays !== null &&
      Number.isFinite(override.manualDurationDays) &&
      override.manualDurationDays >= 1
    ) {
      durationDays = Math.max(1, Math.round(override.manualDurationDays));
      rateSource = "manual";
      needsDuration = false;
      actAssumptions.push("Manual duration override applied (schedule only).");
      if (!manualReason) {
        actWarnings.push({
          code: "MANUAL_DURATION_NO_REASON",
          severity: "info",
          params: { boqLineUid: line.boqLineUid, itemCode: line.itemCode },
        });
      }
    }
    // Priority 2: Explicit inline daily rate override (schedule only, never writes master table)
    else if (
      override?.inlineDailyRatePerCrew !== undefined &&
      override?.inlineDailyRatePerCrew !== null
    ) {
      if (
        !Number.isFinite(override.inlineDailyRatePerCrew) ||
        override.inlineDailyRatePerCrew <= 0
      ) {
        needsDuration = true;
        actWarnings.push({
          code: "NEEDS_DURATION_INVALID_RATE",
          severity: "warning",
          params: {
            boqLineUid: line.boqLineUid,
            itemCode: line.itemCode,
            rate: override.inlineDailyRatePerCrew,
          },
        });
      } else {
        productivityRate = override.inlineDailyRatePerCrew;
        rateSource = "inline_rate";
        durationDays = computeDurationDays(line.plannedQty, productivityRate, crews);
        needsDuration = durationDays === null;
        actAssumptions.push(
          `Inline daily rate per crew applied (${productivityRate} ${line.unit ?? ""}/crew/day × ${crews} crew(s); schedule only).`
        );
      }
    }
    // Priority 3: Lump-sum line without manual duration -> always Needs duration
    else if (isLumpSum) {
      needsDuration = true;
      actWarnings.push({
        code: "NEEDS_DURATION_LUMP_SUM",
        severity: "warning",
        params: { boqLineUid: line.boqLineUid, itemCode: line.itemCode },
      });
    }
    // Priority 4: Master productivity_rates lookup
    else if (line.productivityRateId) {
      const masterRate = rateById.get(line.productivityRateId);
      if (!masterRate) {
        needsDuration = true;
        actWarnings.push({
          code: "NEEDS_DURATION_MISSING_RATE",
          severity: "warning",
          params: {
            boqLineUid: line.boqLineUid,
            itemCode: line.itemCode,
            productivityRateId: line.productivityRateId,
          },
        });
      } else if (normalizeUnit(masterRate.unit) !== normalizeUnit(line.unit)) {
        // NO silent unit conversion!
        needsDuration = true;
        actWarnings.push({
          code: "UNIT_MISMATCH",
          severity: "warning",
          params: {
            boqLineUid: line.boqLineUid,
            itemCode: line.itemCode,
            boqUnit: line.unit ?? "",
            rateUnit: masterRate.unit,
          },
        });
      } else if (
        masterRate.dailyRatePerWorker === null ||
        !Number.isFinite(masterRate.dailyRatePerWorker) ||
        masterRate.dailyRatePerWorker <= 0
      ) {
        needsDuration = true;
        actWarnings.push({
          code: "NEEDS_DURATION_INVALID_RATE",
          severity: "warning",
          params: {
            boqLineUid: line.boqLineUid,
            itemCode: line.itemCode,
            rate: masterRate.dailyRatePerWorker,
          },
        });
      } else {
        productivityRate = masterRate.dailyRatePerWorker;
        rateSource = "master_rate";
        durationDays = computeDurationDays(line.plannedQty, productivityRate, crews);
        needsDuration = durationDays === null;
        actAssumptions.push(
          "Master daily_rate_per_worker treated as default 1-worker crew rate (crews=1 default; editable in preview)."
        );
      }
    }
    // Missing rate
    else {
      needsDuration = true;
      actWarnings.push({
        code: "NEEDS_DURATION_MISSING_RATE",
        severity: "warning",
        params: { boqLineUid: line.boqLineUid, itemCode: line.itemCode },
      });
    }

    preTasks.push({
      line,
      trade,
      category,
      activityCode: "", // assigned deterministically below
      plannedQty: line.plannedQty,
      productivityRate,
      rateSource,
      crews,
      durationDays,
      needsDuration,
      manualReason,
      assumptions: actAssumptions,
      warnings: actWarnings,
    });
  }

  // 2. Deterministic sorting: trade order -> category -> lineOrder -> itemCode -> boqLineUid
  preTasks.sort((a, b) => {
    const rA = tradeRank.get(a.trade) ?? 999;
    const rB = tradeRank.get(b.trade) ?? 999;
    if (rA !== rB) return rA - rB;
    const catCmp = a.category.localeCompare(b.category);
    if (catCmp !== 0) return catCmp;
    if (a.line.lineOrder !== b.line.lineOrder) return a.line.lineOrder - b.line.lineOrder;
    const codeCmp = a.line.itemCode.localeCompare(b.line.itemCode);
    if (codeCmp !== 0) return codeCmp;
    return a.line.boqLineUid.localeCompare(b.line.boqLineUid);
  });

  // 3. Assign stable activity IDs: preserve existing by boq_line_uid; new lines get A1010, step 10 after max existing
  const existingMap = input.existingCodesByBoqUid ?? {};
  const usedCodes = new Set<string>();
  let maxExistingNum = 1000; // so first new line is A1010

  for (const t of preTasks) {
    const existing = existingMap[t.line.boqLineUid];
    if (existing && !usedCodes.has(existing)) {
      t.activityCode = existing;
      usedCodes.add(existing);
      const parsedNum = parseNumericCode(existing);
      if (parsedNum !== null && parsedNum > maxExistingNum) {
        maxExistingNum = parsedNum;
      }
    }
  }

  // Also ensure we never collide with an existing code belonging to a removed line
  for (const code of Object.values(existingMap)) {
    const parsedNum = parseNumericCode(code);
    if (parsedNum !== null && parsedNum > maxExistingNum) {
      maxExistingNum = parsedNum;
    }
  }

  let nextNum = Math.ceil((maxExistingNum + 10) / 10) * 10;
  for (const t of preTasks) {
    if (!t.activityCode) {
      while (usedCodes.has(formatActivityCode(nextNum))) {
        nextNum += 10;
      }
      t.activityCode = formatActivityCode(nextNum);
      usedCodes.add(t.activityCode);
      nextNum += 10;
    }
  }

  // Attach activityId to per-task warnings & collect global list
  for (const t of preTasks) {
    for (const w of t.warnings) {
      w.activityId = t.activityCode;
      warnings.push(w);
    }
  }

  // 4. Build default links (intra-trade FS lag 0 assumed + inter-trade template + Start/Finish milestones)
  const linkKey = (p: string, s: string, t: CpmPredType) => `${p}|${s}|${t}`;
  const linksMap = new Map<string, GeneratedLink>();
  const removedActivityKeys = new Set<string>();

  for (const ov of input.activityLinkOverrides ?? []) {
    if (ov.removed) {
      removedActivityKeys.add(linkKey(ov.predecessorCode, ov.successorCode, ov.type));
    }
  }

  const addLink = (l: GeneratedLink) => {
    if (l.predecessorCode === l.successorCode) return;
    const k = linkKey(l.predecessorCode, l.successorCode, l.predType);
    if (l.linkSource !== "manual" && removedActivityKeys.has(k)) return;
    if (!linksMap.has(k)) {
      linksMap.set(k, l);
    }
  };

  // Group tasks by trade
  const tasksByTrade = new Map<ScheduleTradeKey, PreTask[]>();
  for (const t of preTasks) {
    let arr = tasksByTrade.get(t.trade);
    if (!arr) {
      arr = [];
      tasksByTrade.set(t.trade, arr);
    }
    arr.push(t);
  }

  // Intra-trade default FS lag 0 (assumed)
  for (const [, tradeTasks] of tasksByTrade.entries()) {
    for (let i = 0; i < tradeTasks.length - 1; i += 1) {
      addLink({
        predecessorCode: tradeTasks[i].activityCode,
        successorCode: tradeTasks[i + 1].activityCode,
        predType: "PR_FS",
        lagDays: 0,
        linkSource: "assumed",
        isAssumed: true,
      });
    }
  }

  // Inter-trade template links (skipping absent trades; unclassified stays outside template)
  const presentTrades = baseSequence.filter((t) => (tasksByTrade.get(t)?.length ?? 0) > 0);
  const tradeOverrideMap = new Map<string, TradeLinkOverride>();
  for (const to of input.tradeLinkOverrides ?? []) {
    tradeOverrideMap.set(`${to.fromTrade}->${to.toTrade}`, to);
  }

  const activeTradeLinks: ActiveTradePair[] = [];
  for (let i = 0; i < presentTrades.length - 1; i += 1) {
    const fromTrade = presentTrades[i];
    const toTrade = presentTrades[i + 1];
    const fromTasks = tasksByTrade.get(fromTrade)!;
    const toTasks = tasksByTrade.get(toTrade)!;
    const fromActivityCode = fromTasks[fromTasks.length - 1].activityCode;
    const toActivityCode = toTasks[0].activityCode;
    const ov = tradeOverrideMap.get(`${fromTrade}->${toTrade}`);

    const pair: ActiveTradePair = {
      fromTrade,
      toTrade,
      fromActivityCode,
      toActivityCode,
      type: ov?.type ?? "PR_FS",
      lagDays: ov?.lagDays ?? 0,
      isRemoved: Boolean(ov?.removed),
      isOverridden: Boolean(ov),
    };
    activeTradeLinks.push(pair);

    if (!pair.isRemoved) {
      addLink({
        predecessorCode: fromActivityCode,
        successorCode: toActivityCode,
        predType: pair.type,
        lagDays: pair.lagDays,
        linkSource: ov ? "manual" : "template",
        isAssumed: !ov,
      });
    }
  }

  // Add manual activity-level link overrides
  const allValidCodes = new Set<string>([
    PROJECT_START_MILESTONE_CODE,
    PROJECT_FINISH_MILESTONE_CODE,
    ...preTasks.map((t) => t.activityCode),
  ]);
  const linkValidationErrors: ScheduleWarning[] = [];

  for (const ov of input.activityLinkOverrides ?? []) {
    if (ov.removed) continue;
    if (!allValidCodes.has(ov.predecessorCode) || !allValidCodes.has(ov.successorCode)) {
      linkValidationErrors.push({
        code: "LINK_MISSING_ACTIVITY",
        severity: "error",
        params: {
          predecessorCode: ov.predecessorCode,
          successorCode: ov.successorCode,
        },
      });
      continue;
    }
    if (ov.predecessorCode === ov.successorCode) {
      linkValidationErrors.push({
        code: "SELF_LINK",
        severity: "error",
        activityId: ov.predecessorCode,
        params: { type: ov.type },
      });
      continue;
    }
    const k = linkKey(ov.predecessorCode, ov.successorCode, ov.type);
    if (linksMap.has(k)) {
      linkValidationErrors.push({
        code: "DUPLICATE_LINK",
        severity: "error",
        activityId: ov.successorCode,
        params: {
          predecessorCode: ov.predecessorCode,
          successorCode: ov.successorCode,
          type: ov.type,
        },
      });
      continue;
    }
    linksMap.set(k, {
      predecessorCode: ov.predecessorCode,
      successorCode: ov.successorCode,
      predType: ov.type,
      lagDays: ov.lagDays,
      linkSource: "manual",
      isAssumed: false,
    });
  }

  // Connect Project Start milestone to every task with no predecessor,
  // and every task with no successor to Project Finish milestone (no open ends)
  if (preTasks.length > 0) {
    const hasPred = new Set<string>();
    const hasSucc = new Set<string>();
    for (const l of linksMap.values()) {
      if (l.predecessorCode !== PROJECT_START_MILESTONE_CODE) {
        hasPred.add(l.successorCode);
      }
      if (l.successorCode !== PROJECT_FINISH_MILESTONE_CODE) {
        hasSucc.add(l.predecessorCode);
      }
    }

    for (const t of preTasks) {
      if (!hasPred.has(t.activityCode)) {
        addLink({
          predecessorCode: PROJECT_START_MILESTONE_CODE,
          successorCode: t.activityCode,
          predType: "PR_FS",
          lagDays: 0,
          linkSource: "milestone",
          isAssumed: false,
        });
      }
      if (!hasSucc.has(t.activityCode)) {
        addLink({
          predecessorCode: t.activityCode,
          successorCode: PROJECT_FINISH_MILESTONE_CODE,
          predType: "PR_FS",
          lagDays: 0,
          linkSource: "milestone",
          isAssumed: false,
        });
      }
    }
  }

  // Sort links deterministically
  const links = Array.from(linksMap.values()).sort((a, b) => {
    const pCmp = a.predecessorCode.localeCompare(b.predecessorCode);
    if (pCmp !== 0) return pCmp;
    const sCmp = a.successorCode.localeCompare(b.successorCode);
    if (sCmp !== 0) return sCmp;
    return a.predType.localeCompare(b.predType);
  });

  // 5. Build GeneratedActivity list (Project Start + Tasks + Project Finish)
  const allActivities: GeneratedActivity[] = [];

  allActivities.push({
    activityCode: PROJECT_START_MILESTONE_CODE,
    boqLineUid: null,
    boqItemId: null,
    boqVersion: null,
    itemCode: null,
    taskName: "Project Start",
    taskType: "TT_Mile",
    wbsTrade: presentTrades[0] ?? "unclassified",
    wbsCategory: "Milestones",
    plannedQty: null,
    unit: null,
    productivityRate: null,
    rateSource: "milestone",
    crews: 1,
    durationDays: 0,
    needsDuration: false,
    manualReason: null,
    assumptions: [],
    warnings: [],
    sortOrder: 0,
    earlyStart: null,
    earlyFinish: null,
    lateStart: null,
    lateFinish: null,
    totalFloatDays: null,
    freeFloatDays: null,
    isCritical: false,
    isNearCritical: false,
  });

  preTasks.forEach((t, idx) => {
    allActivities.push({
      activityCode: t.activityCode,
      boqLineUid: t.line.boqLineUid,
      boqItemId: t.line.boqItemId,
      boqVersion: t.line.boqVersion,
      itemCode: t.line.itemCode,
      taskName: t.line.title,
      taskType: "TT_Task",
      wbsTrade: t.trade,
      wbsCategory: t.category,
      plannedQty: t.plannedQty,
      unit: t.line.unit,
      productivityRate: t.productivityRate,
      rateSource: t.rateSource,
      crews: t.crews,
      durationDays: t.durationDays,
      needsDuration: t.needsDuration,
      manualReason: t.manualReason,
      assumptions: t.assumptions,
      warnings: t.warnings,
      sortOrder: (idx + 1) * 10,
      earlyStart: null,
      earlyFinish: null,
      lateStart: null,
      lateFinish: null,
      totalFloatDays: null,
      freeFloatDays: null,
      isCritical: false,
      isNearCritical: false,
    });
  });

  allActivities.push({
    activityCode: PROJECT_FINISH_MILESTONE_CODE,
    boqLineUid: null,
    boqItemId: null,
    boqVersion: null,
    itemCode: null,
    taskName: "Project Finish",
    taskType: "TT_FinMile",
    wbsTrade: presentTrades[presentTrades.length - 1] ?? "unclassified",
    wbsCategory: "Milestones",
    plannedQty: null,
    unit: null,
    productivityRate: null,
    rateSource: "milestone",
    crews: 1,
    durationDays: 0,
    needsDuration: false,
    manualReason: null,
    assumptions: [],
    warnings: [],
    sortOrder: (preTasks.length + 1) * 10,
    earlyStart: null,
    earlyFinish: null,
    lateStart: null,
    lateFinish: null,
    totalFloatDays: null,
    freeFloatDays: null,
    isCritical: false,
    isNearCritical: false,
  });

  // 6. Validate cycles deterministically
  const allCodes = allActivities.map((a) => a.activityCode);
  const cycleNodes = detectLinkCycles(allCodes, links);
  if (cycleNodes.length > 0) {
    linkValidationErrors.push({
      code: "CYCLE_DETECTED",
      severity: "error",
      params: { nodes: cycleNodes.join(", ") },
    });
    warnings.push({
      code: "CYCLE_DETECTED",
      severity: "error",
      params: { nodes: cycleNodes.join(", ") },
    });
  }

  const missingDurationCount = preTasks.filter((t) => t.needsDuration).length;
  const warningActivityCount = preTasks.filter((t) => t.warnings.length > 0).length;
  const hasMissingDuration = missingDurationCount > 0;
  const hasLinkErrors = linkValidationErrors.length > 0;

  let cpmResult: CpmEngineResult | null = null;
  let projectFinishDate: string | null = null;
  let totalDurationWorkDays: number | null = null;
  let criticalCount: number | null = null;
  let nearCriticalCount: number | null = null;

  // 7. Run CPM ONLY when NO activity is missing a duration and graph has no errors
  if (!hasMissingDuration && !hasLinkErrors && preTasks.length > 0) {
    const cpmActivities: CpmActivityInput[] = allActivities.map((a) => ({
      id: a.activityCode,
      taskCode: a.activityCode,
      taskName: a.taskName,
      taskType: a.taskType,
      statusCode: "TK_NotStart",
      wbsId: a.wbsTrade,
      calendarId: input.calendarId ?? null,
      dayHrCnt,
      targetDurationHours: (a.durationDays ?? 0) * dayHrCnt,
      remainingDurationHours: (a.durationDays ?? 0) * dayHrCnt,
    }));

    const cpmLinks: CpmRelationshipInput[] = links.map((l) => ({
      predecessorId: l.predecessorCode,
      successorId: l.successorCode,
      type: l.predType,
      lagHours: l.lagDays * dayHrCnt,
    }));

    cpmResult = runCpmSchedule({
      dataDate: input.dataDate,
      projectStart: input.projectStartDate,
      activities: cpmActivities,
      relationships: cpmLinks,
      calendars: input.calendars ?? [],
      nearCriticalDays,
      saudiCalendarOptions: {
        dayHrCnt,
        ...input.saudiCalendarOptions,
      },
      includeSaudiRegulatoryWarnings: true,
    });

    for (const a of allActivities) {
      const r: CpmActivityResult | undefined = cpmResult.activityById[a.activityCode];
      if (!r) continue;
      a.earlyStart = r.earlyStart;
      a.earlyFinish = r.earlyFinish;
      a.lateStart = r.lateStart;
      a.lateFinish = r.lateFinish;
      a.totalFloatDays = r.totalFloatDays;
      a.freeFloatDays = r.freeFloatDays;
      a.isCritical = r.isCritical;
      a.isNearCritical = r.isNearCritical;
    }

    // Surface Saudi regulatory info warnings (Ramadan, midday ban) without altering dates
    for (const w of cpmResult.warnings) {
      if (
        w.code === "SAUDI_RAMADAN_OVERLAP" ||
        w.code === "SAUDI_MIDDAY_OUTDOOR_BAN" ||
        w.code === "SAUDI_CALENDAR_YEAR_MISSING" ||
        w.code === "SAUDI_CALENDAR_YEAR_UNCONFIRMED"
      ) {
        warnings.push(w);
      }
    }

    projectFinishDate = cpmResult.projectEarlyFinish;
    criticalCount = cpmResult.criticalPathIds.length;
    nearCriticalCount = cpmResult.nearCriticalIds.length;
    totalDurationWorkDays =
      cpmResult.activityById[PROJECT_FINISH_MILESTONE_CODE]?.earlyFinish &&
      cpmResult.activityById[PROJECT_START_MILESTONE_CODE]?.earlyStart
        ? preTasks.reduce((maxD, t) => Math.max(maxD, t.durationDays ?? 0), 0)
        : 0;
    // Better: compute exact working-day span between project start & finish if calendar exists via sum of critical durations
    if (cpmResult.criticalPathIds.length > 0) {
      const critSum = allActivities
        .filter((a) => a.taskType === "TT_Task" && a.isCritical)
        .reduce((acc, a) => acc + (a.durationDays ?? 0), 0);
      if (critSum > 0) totalDurationWorkDays = critSum;
    }
  }

  const canSaveAndExport = !hasMissingDuration && !hasLinkErrors && preTasks.length > 0;

  return {
    projectId: input.projectId,
    boqVersion: input.boqVersion,
    projectStartDate: input.projectStartDate,
    dataDate: input.dataDate,
    dayHrCnt,
    tradeSequence: baseSequence,
    presentTrades,
    activeTradeLinks,
    activities: allActivities,
    links,
    excludedLines,
    warnings,
    linkValidationErrors,
    hasMissingDuration,
    isSaveAllowed: canSaveAndExport,
    isExportAllowed: canSaveAndExport,
    summary: {
      totalTasks: preTasks.length,
      totalMilestones: 2,
      excludedCount: excludedLines.length,
      missingDurationCount,
      warningActivityCount,
      projectFinishDate,
      totalDurationWorkDays,
      criticalCount,
      nearCriticalCount,
    },
    cpmResult,
  };
}

// ============================================================================
// Regeneration Helpers: Diff & LocalStorage Override Re-Application
// ============================================================================

export interface DraftDiffItem {
  activityCode: string;
  boqLineUid: string | null;
  taskName: string;
  changes?: string[];
}

export interface DraftDiffResult {
  added: DraftDiffItem[];
  removed: DraftDiffItem[];
  changed: DraftDiffItem[];
  hasChanges: boolean;
}

export function computeDraftDiff(
  previousActivities: ReadonlyArray<{
    activityCode: string;
    boqLineUid: string | null;
    taskName: string;
    durationDays: number | null;
    wbsTrade: string;
    crews: number;
    productivityRate: number | null;
  }>,
  nextActivities: ReadonlyArray<{
    activityCode: string;
    boqLineUid: string | null;
    taskName: string;
    durationDays: number | null;
    wbsTrade: string;
    crews: number;
    productivityRate: number | null;
  }>
): DraftDiffResult {
  const prevByKey = new Map<string, (typeof previousActivities)[number]>();
  for (const p of previousActivities) {
    prevByKey.set(p.boqLineUid ?? p.activityCode, p);
  }
  const nextByKey = new Map<string, (typeof nextActivities)[number]>();
  for (const n of nextActivities) {
    nextByKey.set(n.boqLineUid ?? n.activityCode, n);
  }

  const added: DraftDiffItem[] = [];
  const removed: DraftDiffItem[] = [];
  const changed: DraftDiffItem[] = [];

  for (const [key, n] of nextByKey.entries()) {
    const p = prevByKey.get(key);
    if (!p) {
      added.push({
        activityCode: n.activityCode,
        boqLineUid: n.boqLineUid,
        taskName: n.taskName,
      });
      continue;
    }
    const changes: string[] = [];
    if (p.durationDays !== n.durationDays) {
      changes.push(`duration: ${p.durationDays ?? "—"} → ${n.durationDays ?? "—"}`);
    }
    if (p.wbsTrade !== n.wbsTrade) {
      changes.push(`trade: ${p.wbsTrade} → ${n.wbsTrade}`);
    }
    if (p.crews !== n.crews) {
      changes.push(`crews: ${p.crews} → ${n.crews}`);
    }
    if (p.productivityRate !== n.productivityRate) {
      changes.push(`rate: ${p.productivityRate ?? "—"} → ${n.productivityRate ?? "—"}`);
    }
    if (p.taskName !== n.taskName) {
      changes.push(`name changed`);
    }
    if (changes.length > 0) {
      changed.push({
        activityCode: n.activityCode,
        boqLineUid: n.boqLineUid,
        taskName: n.taskName,
        changes,
      });
    }
  }

  for (const [key, p] of prevByKey.entries()) {
    if (!nextByKey.has(key)) {
      removed.push({
        activityCode: p.activityCode,
        boqLineUid: p.boqLineUid,
        taskName: p.taskName,
      });
    }
  }

  return {
    added,
    removed,
    changed,
    hasChanges: added.length > 0 || removed.length > 0 || changed.length > 0,
  };
}

/**
 * Re-applies saved inline overrides onto a potentially newer BOQ version by `boq_line_uid`.
 * Returns matched overrides and the list of `boq_line_uid`s that no longer exist in the BOQ.
 */
export function reapplyOverridesByUid(
  savedOverrides: Readonly<Record<string, ActivityUserOverride>>,
  currentBoqUids: ReadonlyArray<string>
): {
  matched: Record<string, ActivityUserOverride>;
  unmatchedUids: string[];
} {
  const uidSet = new Set(currentBoqUids);
  const matched: Record<string, ActivityUserOverride> = {};
  const unmatchedUids: string[] = [];

  for (const [uid, ov] of Object.entries(savedOverrides)) {
    if (uidSet.has(uid)) {
      matched[uid] = ov;
    } else {
      unmatchedUids.push(uid);
    }
  }
  unmatchedUids.sort();
  return { matched, unmatchedUids };
}
