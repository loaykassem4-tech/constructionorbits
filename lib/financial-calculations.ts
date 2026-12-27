/**
 * Pure TypeScript preview calculation helpers for Construction Orbits financial engines.
 *
 * AUTHORITATIVE SOURCE OF TRUTH:
 *   PostgreSQL RPCs and Views in `supabase/migrations/20261227000003_core_backend_engines.sql`.
 *   These helpers are strictly for UI previews and Vitest unit tests; SQL always wins.
 */

import type { ProcurementRiskStatus } from "./types";

/**
 * Rounds a finite number to 2 decimal places using half-away-from-zero semantics,
 * matching PostgreSQL `ROUND(numeric, 2)` (e.g. 1.005 -> 1.01, -1.005 -> -1.01).
 */
export function roundHalfUp2(value: number): number {
  if (!Number.isFinite(value)) {
    throw new Error("Value must be a finite number");
  }
  if (value === 0) return 0;

  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  // Add a tiny decimal-safe epsilon via exponential shift to avoid 1.005 * 100 = 100.49999999999999
  const shifted = Number(`${abs}e2`);
  const rounded = Math.round(shifted);
  return sign * Number(`${rounded}e-2`);
}

export interface BudgetUnitCostInput {
  materialUnitCost: number;
  laborUnitCost?: number;
  equipmentUnitCost?: number;
  subcontractorUnitCost?: number;
  wastePct?: number;
  overheadPct?: number;
  contingencyPct?: number;
}

export interface BudgetUnitCostResult {
  directCost: number;
  budgetUnitCost: number;
}

/**
 * Preview of `upsert_boq_cost_breakdown` formula:
 * - Waste applies to materials only
 * - Overhead and contingency are additive: direct * (1 + (overhead + contingency)/100)
 * - Rounded once at the end to 2 decimals
 */
export function calculateBudgetUnitCost(
  input: BudgetUnitCostInput
): BudgetUnitCostResult {
  const material = input.materialUnitCost;
  const labor = input.laborUnitCost ?? 0;
  const equipment = input.equipmentUnitCost ?? 0;
  const subcontractor = input.subcontractorUnitCost ?? 0;
  const wastePct = input.wastePct ?? 0;
  const overheadPct = input.overheadPct ?? 0;
  const contingencyPct = input.contingencyPct ?? 0;

  for (const cost of [material, labor, equipment, subcontractor]) {
    if (!Number.isFinite(cost) || cost < 0) {
      throw new Error("Unit costs must be >= 0");
    }
  }
  for (const pct of [wastePct, overheadPct, contingencyPct]) {
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      throw new Error("Percentages must be between 0 and 100");
    }
  }

  const directCost =
    material * (1 + wastePct / 100) + labor + equipment + subcontractor;
  const budgetUnitCost = roundHalfUp2(
    directCost * (1 + (overheadPct + contingencyPct) / 100)
  );

  return {
    directCost,
    budgetUnitCost,
  };
}

export interface IpcLineCalculationInput {
  currentQty: number;
  contractUnitPrice: number;
}

export interface IpcTotalsCalculationInput {
  lines: IpcLineCalculationInput[];
  retentionPct?: number;
  advanceRecoveryPct?: number;
  priceReductions?: number;
  otherWithholdings?: number;
  vatPct?: number;
}

export interface IpcTotalsCalculationResult {
  lineAmounts: number[];
  grossAmount: number;
  retentionAmount: number;
  advanceRecoveryAmount: number;
  taxableAmount: number;
  vatAmount: number;
  netPayable: number;
}

/**
 * Preview of `create_draft_ipc` ZATCA contracting VAT & retention formula:
 * - Each line is rounded to 2 decimals, then summed into grossAmount
 * - Retention is on grossAmount (before VAT) and does NOT reduce taxableAmount
 * - Advance recovery and priceReductions DO reduce taxableAmount
 */
export function calculateIpcTotals(
  input: IpcTotalsCalculationInput
): IpcTotalsCalculationResult {
  const retentionPct = input.retentionPct ?? 10;
  const advanceRecoveryPct = input.advanceRecoveryPct ?? 0;
  const priceReductions = roundHalfUp2(input.priceReductions ?? 0);
  const otherWithholdings = roundHalfUp2(input.otherWithholdings ?? 0);
  const vatPct = input.vatPct ?? 15;

  if (retentionPct < 0 || retentionPct > 20) {
    throw new Error("retentionPct must be between 0 and 20");
  }
  if (advanceRecoveryPct < 0 || advanceRecoveryPct > 50) {
    throw new Error("advanceRecoveryPct must be between 0 and 50");
  }
  if (vatPct < 0 || vatPct > 100) {
    throw new Error("vatPct must be between 0 and 100");
  }
  if (priceReductions < 0 || otherWithholdings < 0) {
    throw new Error("Deductions must be >= 0");
  }
  if (input.lines.length === 0) {
    throw new Error("IPC must contain at least one line");
  }

  const lineAmounts = input.lines.map((line) => {
    if (
      !Number.isFinite(line.currentQty) ||
      line.currentQty < 0 ||
      !Number.isFinite(line.contractUnitPrice) ||
      line.contractUnitPrice < 0
    ) {
      throw new Error("Line quantity and unit price must be >= 0");
    }
    return roundHalfUp2(line.currentQty * line.contractUnitPrice);
  });

  const grossAmount = roundHalfUp2(
    lineAmounts.reduce((sum, amt) => sum + amt, 0)
  );
  const retentionAmount = roundHalfUp2((grossAmount * retentionPct) / 100);
  const advanceRecoveryAmount = roundHalfUp2(
    (grossAmount * advanceRecoveryPct) / 100
  );
  const taxableAmount = roundHalfUp2(
    grossAmount - advanceRecoveryAmount - priceReductions
  );

  if (taxableAmount < 0) {
    throw new Error("taxableAmount cannot be negative");
  }

  const vatAmount = roundHalfUp2((taxableAmount * vatPct) / 100);
  const netPayable = roundHalfUp2(
    taxableAmount + vatAmount - retentionAmount - otherWithholdings
  );

  if (netPayable < 0) {
    throw new Error("netPayable cannot be negative");
  }

  return {
    lineAmounts,
    grossAmount,
    retentionAmount,
    advanceRecoveryAmount,
    taxableAmount,
    vatAmount,
    netPayable,
  };
}

/**
 * Preview of `upsert_project_activity` man-hours calculation (8 working hours/day).
 * Returns null if plannedQty or dailyRatePerWorker is null/undefined.
 * Throws if plannedQty < 0 or dailyRatePerWorker <= 0.
 */
export function calculatePlannedManHours(
  plannedQty: number | null | undefined,
  dailyRatePerWorker: number | null | undefined
): number | null {
  if (plannedQty !== null && plannedQty !== undefined && plannedQty < 0) {
    throw new Error("plannedQty must be >= 0");
  }
  if (
    dailyRatePerWorker !== null &&
    dailyRatePerWorker !== undefined &&
    dailyRatePerWorker <= 0
  ) {
    throw new Error("dailyRatePerWorker must be > 0");
  }
  if (
    plannedQty === null ||
    plannedQty === undefined ||
    dailyRatePerWorker === null ||
    dailyRatePerWorker === undefined
  ) {
    return null;
  }

  return roundHalfUp2((plannedQty / dailyRatePerWorker) * 8);
}

export interface ProcurementRiskInput {
  poDate: string | null;
  leadTimeDays: number | null;
  requiredOnSiteDate: string | null;
}

export interface ProcurementRiskResult {
  expectedDelivery: string | null;
  atRiskDelayDays: number | null;
  riskStatus: ProcurementRiskStatus;
  isPoOverdue: boolean | null;
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function diffDaysIso(aIso: string, bIso: string): number {
  const [ay, am, ad] = aIso.split("-").map(Number);
  const [by, bm, bd] = bIso.split("-").map(Number);
  const aMs = Date.UTC(ay, am - 1, ad);
  const bMs = Date.UTC(by, bm - 1, bd);
  return Math.round((aMs - bMs) / 86_400_000);
}

/**
 * Deterministic preview of `v_procurement_risk_alerts` logic.
 */
export function evaluateProcurementRisk(
  input: ProcurementRiskInput,
  todayIso: string
): ProcurementRiskResult {
  const isPoOverdue =
    input.poDate !== null && input.leadTimeDays !== null
      ? addDaysIso(input.poDate, input.leadTimeDays) < todayIso
      : null;

  if (input.leadTimeDays === null || input.requiredOnSiteDate === null) {
    return {
      expectedDelivery: null,
      atRiskDelayDays: null,
      riskStatus: "incomplete_data",
      isPoOverdue,
    };
  }

  const baseDate = input.poDate ?? todayIso;
  const candidateDelivery = addDaysIso(baseDate, input.leadTimeDays);
  const expectedDelivery =
    candidateDelivery > todayIso ? candidateDelivery : todayIso;

  const rawDiff = diffDaysIso(expectedDelivery, input.requiredOnSiteDate);
  const atRiskDelayDays = rawDiff > 0 ? rawDiff : 0;

  return {
    expectedDelivery,
    atRiskDelayDays,
    riskStatus: atRiskDelayDays > 0 ? "at_risk" : "on_track",
    isPoOverdue,
  };
}
