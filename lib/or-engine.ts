/**
 * Pure, deterministic Operations Research (OR) Engine for Construction Orbits (COC).
 *
 * Rules:
 * - Zero database calls, zero LLM calls, zero side effects.
 * - Full floating-point precision internally; round to 2 decimals on output only.
 * - Missing inputs never silently become 0 — explicit N/A / null + warning codes.
 * - Every result carries `inputs`, `assumptions`, `dataDate`, and `warnings`.
 */

import { roundHalfUp2 } from "./financial-calculations";

export type RiskRagStatus = "green" | "amber" | "red" | "na";

export interface OrEngineResultMeta {
  dataDate: string | null;
  assumptions: string[];
  warnings: string[];
}

// ============================================================================
// 1. What-If Sensitivity & Break-Even Engine
// ============================================================================

export interface WhatIfCategoryCosts {
  material: number;
  labor: number;
  equipment: number;
  subcontractor: number;
  other: number;
}

export interface WhatIfAnalysisInput {
  dataDate?: string | null;
  /** Net contract value including approved VOs (excluding VAT). */
  revenue: number;
  /** Total approved budget at completion (BAC). */
  bac: number | null;
  /** Earned Value (EV). Null if unbudgeted/unavailable. */
  earnedValueEv: number | null;
  /** BOQ-linked actual_costs (net, excl. VAT). */
  linkedActualCostAc: number;
  /** Project-level unlinked actual_costs (boq_item_id IS NULL, e.g., payroll rows). */
  unlinkedActualCostAc: number;
  /**
   * Remaining costs per category derived from remaining_qty × budgeted_unit_cost.
   * When omitted, falls back to max(bac - ac, 0) split into categoryWeights / other
   * with `confidence: "low"`.
   */
  remainingByCategory?: Partial<WhatIfCategoryCosts> | null;
  /** Material inflation shock in % (e.g. 10 = +10%). */
  materialInflationPct: number;
  /** Productivity drop shock in % (0 <= p <= 90, e.g. 20 = -20% productivity => labor / 0.8). */
  productivityDropPct: number;
  /** Overhead % applied additively on direct cost (matching lib/financial-calculations.ts). */
  overheadPct?: number;
  /** Contingency % applied additively on direct cost. */
  contingencyPct?: number;
  /** Target net margin % for scenario RAG status (default 12%). */
  targetMarginPct?: number;
  /** Number of BOQ lines with budget_unit_cost = 0. */
  unbudgetedBoqLinesCount?: number;
  /** Share (0..1) of contract value belonging to unbudgeted BOQ lines. */
  unbudgetedContractShare?: number;
}

export interface WhatIfScenarioResult {
  materialInflationPct: number;
  productivityDropPct: number;
  adjustedMaterialEtc: number;
  adjustedLaborEtc: number;
  adjustedEtc: number;
  directEac: number;
  totalCost: number;
  profit: number;
  marginPct: number | null;
  breakEvenRevenue: number;
  scenarioStatus: RiskRagStatus;
}

export interface WhatIfAnalysisResult extends OrEngineResultMeta {
  inputs: {
    revenue: number;
    bac: number | null;
    earnedValueEv: number | null;
    actualCostAc: number;
    linkedActualCostAc: number;
    unlinkedActualCostAc: number;
    materialInflationPct: number;
    productivityDropPct: number;
    overheadPct: number;
    contingencyPct: number;
    targetMarginPct: number;
    unbudgetedBoqLinesCount: number;
    unbudgetedContractShare: number;
  };
  /** Always null because `procurement_items` has no `po_amount` column. */
  committedCost: null;
  committedCostReason: "NO_PO_AMOUNT_SCHEMA";
  confidence: "high" | "low";
  cpi: number | null;
  performanceStatus: RiskRagStatus;
  baseline: WhatIfScenarioResult;
  scenario: WhatIfScenarioResult;
  stressMatrix: WhatIfScenarioResult[];
}

function evaluateScenarioCore(params: {
  revenue: number;
  actualCostAc: number;
  remaining: WhatIfCategoryCosts;
  materialInflationPct: number;
  productivityDropPct: number;
  overheadPct: number;
  contingencyPct: number;
  targetMarginPct: number;
  hasUnbudgetedLines: boolean;
}): WhatIfScenarioResult {
  const m = params.materialInflationPct / 100;
  // Clamp productivity drop to [0, 0.9] per spec (never divide by 0)
  const p = Math.min(0.9, Math.max(0, params.productivityDropPct / 100));

  const adjustedMaterialEtc = params.remaining.material * (1 + m);
  // Productivity drop divides remaining labor by (1 - p), NOT * (1 + p)
  const adjustedLaborEtc = params.remaining.labor / (1 - p);
  const adjustedEtc =
    adjustedMaterialEtc +
    adjustedLaborEtc +
    params.remaining.equipment +
    params.remaining.subcontractor +
    params.remaining.other;

  const directEac = params.actualCostAc + adjustedEtc;
  const totalCost =
    directEac * (1 + (params.overheadPct + params.contingencyPct) / 100);
  const profit = params.revenue - totalCost;
  const marginPct = params.revenue > 0 ? (profit / params.revenue) * 100 : null;
  const breakEvenRevenue = totalCost;

  let scenarioStatus: RiskRagStatus;
  if (params.revenue <= 0 || marginPct === null) {
    scenarioStatus = "na";
  } else if (profit < 0) {
    scenarioStatus = "red";
  } else if (marginPct < params.targetMarginPct) {
    scenarioStatus = "amber";
  } else {
    scenarioStatus = params.hasUnbudgetedLines ? "amber" : "green";
  }

  return {
    materialInflationPct: roundHalfUp2(params.materialInflationPct),
    productivityDropPct: roundHalfUp2(p * 100),
    adjustedMaterialEtc: roundHalfUp2(adjustedMaterialEtc),
    adjustedLaborEtc: roundHalfUp2(adjustedLaborEtc),
    adjustedEtc: roundHalfUp2(adjustedEtc),
    directEac: roundHalfUp2(directEac),
    totalCost: roundHalfUp2(totalCost),
    profit: roundHalfUp2(profit),
    marginPct: marginPct === null ? null : roundHalfUp2(marginPct),
    breakEvenRevenue: roundHalfUp2(breakEvenRevenue),
    scenarioStatus,
  };
}

export function computeWhatIfAnalysis(
  input: WhatIfAnalysisInput
): WhatIfAnalysisResult {
  const warnings: string[] = ["NO_PO_AMOUNT_SCHEMA"];
  const assumptions: string[] = [
    "Revenue and AC are Net (excluding VAT).",
    "Shocks apply to remaining work (ETC) only, never to sunk AC.",
    "Productivity drop p adjusts remaining labor as labor / (1 - p), capped at p = 0.90.",
    "Overhead and contingency are applied additively on direct EAC.",
    "Committed open PO cost is N/A because procurement_items has no po_amount column.",
  ];

  const overheadPct = input.overheadPct ?? 0;
  const contingencyPct = input.contingencyPct ?? 0;
  const targetMarginPct = input.targetMarginPct ?? 12;
  const actualCostAc = input.linkedActualCostAc + input.unlinkedActualCostAc;

  if (input.productivityDropPct > 90) {
    warnings.push("PRODUCTIVITY_DROP_CAPPED_AT_90");
  }

  let confidence: "high" | "low" = "high";
  let remaining: WhatIfCategoryCosts;

  if (input.remainingByCategory) {
    remaining = {
      material: Math.max(0, input.remainingByCategory.material ?? 0),
      labor: Math.max(0, input.remainingByCategory.labor ?? 0),
      equipment: Math.max(0, input.remainingByCategory.equipment ?? 0),
      subcontractor: Math.max(0, input.remainingByCategory.subcontractor ?? 0),
      other: Math.max(0, input.remainingByCategory.other ?? 0),
    };
  } else {
    confidence = "low";
    warnings.push("ETC_FALLBACK_BUDGET_MINUS_ACTUAL");
    const fallbackEtc = Math.max(0, (input.bac ?? 0) - actualCostAc);
    // Conservative split when BOQ category breakdown is absent
    remaining = {
      material: fallbackEtc * 0.6,
      labor: fallbackEtc * 0.3,
      equipment: 0,
      subcontractor: 0,
      other: fallbackEtc * 0.1,
    };
    assumptions.push(
      "ETC category breakdown unavailable; fallback assumes 60% material / 30% labor / 10% other on max(BAC - AC, 0)."
    );
  }

  const unbudgetedCount = input.unbudgetedBoqLinesCount ?? 0;
  const unbudgetedShare =
    input.unbudgetedContractShare ?? (unbudgetedCount > 0 ? 1 : 0);
  const hasUnbudgetedLines = unbudgetedCount > 0 || unbudgetedShare > 0;
  if (hasUnbudgetedLines) {
    warnings.push("INCOMPLETE_BUDGET_CAPS_STATUS");
  }

  if (input.revenue <= 0) {
    warnings.push("ZERO_OR_NEGATIVE_REVENUE");
  }

  const cpi =
    actualCostAc > 0 &&
    input.earnedValueEv !== null &&
    input.earnedValueEv !== undefined &&
    Number.isFinite(input.earnedValueEv)
      ? input.earnedValueEv / actualCostAc
      : null;

  let performanceStatus: RiskRagStatus;
  if (cpi === null) {
    performanceStatus = "na";
  } else if (cpi >= 1) {
    performanceStatus = "green";
  } else if (cpi >= 0.95) {
    performanceStatus = "amber";
  } else {
    performanceStatus = "red";
  }

  const baseline = evaluateScenarioCore({
    revenue: input.revenue,
    actualCostAc,
    remaining,
    materialInflationPct: 0,
    productivityDropPct: 0,
    overheadPct,
    contingencyPct,
    targetMarginPct,
    hasUnbudgetedLines,
  });

  const scenario = evaluateScenarioCore({
    revenue: input.revenue,
    actualCostAc,
    remaining,
    materialInflationPct: input.materialInflationPct,
    productivityDropPct: input.productivityDropPct,
    overheadPct,
    contingencyPct,
    targetMarginPct,
    hasUnbudgetedLines,
  });

  const matShocks = [0, 10, 20];
  const prodShocks = [0, 10, 20];
  const stressMatrix: WhatIfScenarioResult[] = [];
  for (const mPct of matShocks) {
    for (const pPct of prodShocks) {
      stressMatrix.push(
        evaluateScenarioCore({
          revenue: input.revenue,
          actualCostAc,
          remaining,
          materialInflationPct: mPct,
          productivityDropPct: pPct,
          overheadPct,
          contingencyPct,
          targetMarginPct,
          hasUnbudgetedLines,
        })
      );
    }
  }

  return {
    dataDate: input.dataDate ?? null,
    assumptions,
    warnings,
    inputs: {
      revenue: roundHalfUp2(input.revenue),
      bac: input.bac === null ? null : roundHalfUp2(input.bac),
      earnedValueEv:
        input.earnedValueEv === null ? null : roundHalfUp2(input.earnedValueEv),
      actualCostAc: roundHalfUp2(actualCostAc),
      linkedActualCostAc: roundHalfUp2(input.linkedActualCostAc),
      unlinkedActualCostAc: roundHalfUp2(input.unlinkedActualCostAc),
      materialInflationPct: roundHalfUp2(input.materialInflationPct),
      productivityDropPct: roundHalfUp2(input.productivityDropPct),
      overheadPct: roundHalfUp2(overheadPct),
      contingencyPct: roundHalfUp2(contingencyPct),
      targetMarginPct: roundHalfUp2(targetMarginPct),
      unbudgetedBoqLinesCount: unbudgetedCount,
      unbudgetedContractShare: roundHalfUp2(unbudgetedShare),
    },
    committedCost: null,
    committedCostReason: "NO_PO_AMOUNT_SCHEMA",
    confidence,
    cpi: cpi === null ? null : roundHalfUp2(cpi),
    performanceStatus,
    baseline,
    scenario,
    stressMatrix,
  };
}

// ============================================================================
// 2. Critical Path & Schedule Risk Advisor
// ============================================================================

export interface OrP6ActivityInput {
  p6TaskId: string;
  taskCode: string;
  taskName: string;
  statusCode: string;
  dayHrCnt: number | null;
  totalFloatHrCnt: number | null;
  remainDrtnHrCnt: number | null;
  plannedFinish: string | null;
  isCritical: boolean;
  successorCount?: number;
}

export interface RankedScheduleRiskActivity {
  p6TaskId: string;
  taskCode: string;
  taskName: string;
  totalFloatHrCnt: number | null;
  totalFloatWorkDays: number | null;
  remainDrtnHrCnt: number | null;
  plannedFinish: string | null;
  isCritical: boolean;
  isNearCritical: boolean;
  isDelayed: boolean;
  successorCount: number;
}

export interface ScheduleRiskResult extends OrEngineResultMeta {
  totalActivities: number;
  criticalCount: number;
  nearCriticalCount: number;
  delayedCount: number;
  isDataDateStale: boolean;
  dataDateAgeDays: number | null;
  topPriorityActivities: RankedScheduleRiskActivity[];
}

function diffCalendarDays(laterIso: string, earlierIso: string): number {
  const [y1, m1, d1] = laterIso.slice(0, 10).split("-").map(Number);
  const [y2, m2, d2] = earlierIso.slice(0, 10).split("-").map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t1 - t2) / 86_400_000);
}

export function analyzeScheduleRisk(input: {
  dataDate: string | null;
  referenceDateIso: string;
  activities: ReadonlyArray<OrP6ActivityInput>;
  topN?: number;
}): ScheduleRiskResult {
  const warnings: string[] = [];
  const assumptions: string[] = [
    "Reads P6 forward/backward pass values as-is without recalculating CPM.",
    "Near-critical threshold uses each activity's own calendar day_hr_cnt (0 < TF <= 5 * day_hr_cnt).",
    "Delayed means status_code !== 'TK_Complete' and planned finish < dataDate.",
  ];

  let dataDateAgeDays: number | null = null;
  let isDataDateStale = false;
  if (input.dataDate) {
    dataDateAgeDays = diffCalendarDays(input.referenceDateIso, input.dataDate);
    if (dataDateAgeDays > 30) {
      isDataDateStale = true;
      warnings.push("STALE_DATA_DATE");
    }
  } else {
    warnings.push("MISSING_DATA_DATE");
  }

  if (input.activities.length === 0) {
    warnings.push("NO_ACTIVE_SCHEDULE_TASKS");
  }

  const ranked: RankedScheduleRiskActivity[] = input.activities.map((a) => {
    const validDayHr =
      typeof a.dayHrCnt === "number" && Number.isFinite(a.dayHrCnt) && a.dayHrCnt > 0
        ? a.dayHrCnt
        : null;
    const isNearCritical =
      a.statusCode !== "TK_Complete" &&
      a.totalFloatHrCnt !== null &&
      validDayHr !== null &&
      a.totalFloatHrCnt > 0 &&
      a.totalFloatHrCnt <= 5 * validDayHr;

    const isDelayed =
      a.statusCode !== "TK_Complete" &&
      Boolean(input.dataDate) &&
      Boolean(a.plannedFinish) &&
      a.plannedFinish! < input.dataDate!;

    const tfDays =
      a.totalFloatHrCnt !== null && validDayHr !== null
        ? roundHalfUp2(a.totalFloatHrCnt / validDayHr)
        : null;

    return {
      p6TaskId: a.p6TaskId,
      taskCode: a.taskCode,
      taskName: a.taskName,
      totalFloatHrCnt: a.totalFloatHrCnt,
      totalFloatWorkDays: tfDays,
      remainDrtnHrCnt: a.remainDrtnHrCnt,
      plannedFinish: a.plannedFinish,
      isCritical: a.isCritical,
      isNearCritical,
      isDelayed,
      successorCount: a.successorCount ?? 0,
    };
  });

  ranked.sort((a, b) => {
    const tfA = a.totalFloatHrCnt ?? Number.POSITIVE_INFINITY;
    const tfB = b.totalFloatHrCnt ?? Number.POSITIVE_INFINITY;
    if (tfA !== tfB) return tfA - tfB;

    if (a.isDelayed !== b.isDelayed) return a.isDelayed ? -1 : 1;

    const remA = a.remainDrtnHrCnt ?? -1;
    const remB = b.remainDrtnHrCnt ?? -1;
    if (remA !== remB) return remB - remA;

    if (a.successorCount !== b.successorCount) {
      return b.successorCount - a.successorCount;
    }

    return a.taskCode.localeCompare(b.taskCode);
  });

  return {
    dataDate: input.dataDate,
    assumptions,
    warnings,
    totalActivities: ranked.length,
    criticalCount: ranked.filter((r) => r.isCritical).length,
    nearCriticalCount: ranked.filter((r) => r.isNearCritical).length,
    delayedCount: ranked.filter((r) => r.isDelayed).length,
    isDataDateStale,
    dataDateAgeDays,
    topPriorityActivities: ranked.slice(0, input.topN ?? 10),
  };
}

// ============================================================================
// 3. Cashflow Stress-Test (Gross, incl. VAT — admin/pm/finance ONLY)
// ============================================================================

export interface CashflowIpcInput {
  status: string;
  netPayable: number;
  paidAt: string | null;
  approvedAt: string | null;
}

export interface CashflowCostInput {
  costDate: string;
  /** Net amount from actual_costs.amount. */
  amount: number;
  /** Gross amount from actual_costs.gross_amount (nullable on legacy rows). */
  grossAmount: number | null;
}

export interface CashflowMonthBucket {
  month: string; // YYYY-MM
  inflow: number;
  outflow: number;
  net: number;
  cumulativeBalance: number;
}

export interface CashflowStressTestResult extends OrEngineResultMeta {
  openingBalance: number;
  collectionDelayDays: number;
  safetyBufferPct: number;
  monthlyLedger: CashflowMonthBucket[];
  peakDeficit: number;
  peakDeficitMonth: string | null;
  requiredBuffer: number;
  legacyMissingGrossCount: number;
}

function addDaysToIso(iso: string, days: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function toYearMonth(iso: string): string {
  return iso.slice(0, 7);
}

export function computeCashflowStressTest(input: {
  dataDate?: string | null;
  openingBalance?: number;
  collectionDelayDays?: number;
  safetyBufferPct?: number;
  ipcs: ReadonlyArray<CashflowIpcInput>;
  actualCosts: ReadonlyArray<CashflowCostInput>;
}): CashflowStressTestResult {
  const openingBalance = input.openingBalance ?? 0;
  const collectionDelayDays = input.collectionDelayDays ?? 60;
  const safetyBufferPct = input.safetyBufferPct ?? 10;

  const warnings: string[] = [];
  const assumptions: string[] = [
    "Cashflow basis is Gross (including VAT).",
    "Paid IPCs use paid_at and net_payable (already net of retention/advance recovery + VAT).",
    "Unpaid approved IPCs project inflow at approved_at + collectionDelayDays.",
    "Outflows read actual_costs ONCE (COALESCE(gross_amount, amount)); custody advances are never double-counted.",
  ];

  const byMonth = new Map<string, { inflow: number; outflow: number }>();
  const ensureMonth = (m: string) => {
    let b = byMonth.get(m);
    if (!b) {
      b = { inflow: 0, outflow: 0 };
      byMonth.set(m, b);
    }
    return b;
  };

  for (const ipc of input.ipcs) {
    if (ipc.status === "paid" && ipc.paidAt) {
      ensureMonth(toYearMonth(ipc.paidAt)).inflow += ipc.netPayable;
    } else if (ipc.status === "approved" && ipc.approvedAt) {
      const projectedDate = addDaysToIso(ipc.approvedAt, collectionDelayDays);
      ensureMonth(toYearMonth(projectedDate)).inflow += ipc.netPayable;
    }
  }

  let legacyMissingGrossCount = 0;
  for (const cost of input.actualCosts) {
    if (!cost.costDate) continue;
    let outflowAmt: number;
    if (cost.grossAmount !== null && cost.grossAmount !== undefined && Number.isFinite(cost.grossAmount)) {
      outflowAmt = cost.grossAmount;
    } else {
      legacyMissingGrossCount += 1;
      outflowAmt = cost.amount;
    }
    ensureMonth(toYearMonth(cost.costDate)).outflow += outflowAmt;
  }

  if (legacyMissingGrossCount > 0) {
    warnings.push("LEGACY_MISSING_GROSS_AMOUNT");
  }

  const sortedMonths = Array.from(byMonth.keys()).sort();
  let running = openingBalance;
  let minBalance = openingBalance;
  let peakDeficitMonth: string | null = null;

  const monthlyLedger: CashflowMonthBucket[] = sortedMonths.map((month) => {
    const b = byMonth.get(month)!;
    const net = b.inflow - b.outflow;
    running += net;
    if (running < minBalance) {
      minBalance = running;
      peakDeficitMonth = month;
    }
    return {
      month,
      inflow: roundHalfUp2(b.inflow),
      outflow: roundHalfUp2(b.outflow),
      net: roundHalfUp2(net),
      cumulativeBalance: roundHalfUp2(running),
    };
  });

  const peakDeficit = Math.max(0, -minBalance);
  const requiredBuffer = peakDeficit * (1 + safetyBufferPct / 100);

  return {
    dataDate: input.dataDate ?? null,
    assumptions,
    warnings,
    openingBalance: roundHalfUp2(openingBalance),
    collectionDelayDays,
    safetyBufferPct: roundHalfUp2(safetyBufferPct),
    monthlyLedger,
    peakDeficit: roundHalfUp2(peakDeficit),
    peakDeficitMonth: peakDeficit > 0 ? peakDeficitMonth : null,
    requiredBuffer: roundHalfUp2(requiredBuffer),
    legacyMissingGrossCount,
  };
}

// ============================================================================
// 4. Staff Utilization Summary (admin/pm/finance ONLY)
// ============================================================================

export interface StaffUnallocatedInputRow {
  workerId: string;
  workerCode: string;
  fullName: string;
  unallocatedDays: number;
  unallocatedCost: number;
}

export interface StaffUtilizationResult extends OrEngineResultMeta {
  totalUnallocatedDays: number;
  totalUnallocatedCost: number;
  workerCount: number;
  byWorker: Array<{
    workerId: string;
    workerCode: string;
    fullName: string;
    unallocatedDays: number;
    unallocatedCost: number;
  }>;
  reallocationNote: string;
}

export function analyzeStaffUtilization(
  rows: ReadonlyArray<StaffUnallocatedInputRow>,
  dataDate: string | null = null
): StaffUtilizationResult {
  const byWorkerMap = new Map<
    string,
    {
      workerId: string;
      workerCode: string;
      fullName: string;
      unallocatedDays: number;
      unallocatedCost: number;
    }
  >();

  let totalDays = 0;
  let totalCost = 0;

  for (const r of rows) {
    totalDays += r.unallocatedDays;
    totalCost += r.unallocatedCost;
    const existing = byWorkerMap.get(r.workerId);
    if (existing) {
      existing.unallocatedDays += r.unallocatedDays;
      existing.unallocatedCost += r.unallocatedCost;
    } else {
      byWorkerMap.set(r.workerId, {
        workerId: r.workerId,
        workerCode: r.workerCode,
        fullName: r.fullName,
        unallocatedDays: r.unallocatedDays,
        unallocatedCost: r.unallocatedCost,
      });
    }
  }

  const byWorker = Array.from(byWorkerMap.values())
    .map((w) => ({
      ...w,
      unallocatedDays: roundHalfUp2(w.unallocatedDays),
      unallocatedCost: roundHalfUp2(w.unallocatedCost),
    }))
    .sort((a, b) => b.unallocatedCost - a.unallocatedCost);

  return {
    dataDate,
    assumptions: [
      "Derived from approved permanent_allocation lines marked unallocated (v_permanent_unallocated_costs).",
    ],
    warnings: [],
    totalUnallocatedDays: roundHalfUp2(totalDays),
    totalUnallocatedCost: roundHalfUp2(totalCost),
    workerCount: byWorker.length,
    byWorker,
    reallocationNote:
      "Reallocating permanent staff moves cost from unallocated overhead to a project and does not reduce total company cost unless replacing an external hire.",
  };
}
