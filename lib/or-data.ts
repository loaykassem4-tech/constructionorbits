import "server-only";
import type { AuthenticatedUserProfile } from "./auth";
import { getRiyadhTodayISO } from "./format";
import {
  analyzeScheduleRisk,
  computeCashflowStressTest,
  computeWhatIfAnalysis,
  type CashflowCostInput,
  type CashflowIpcInput,
  type ScheduleRiskResult,
  type WhatIfAnalysisInput,
  type WhatIfAnalysisResult,
} from "./or-engine";
import { getProjectP6Schedule } from "./p6-data";
import { hasPermission } from "./permissions";
import type {
  CashflowDeficitSlot,
  WhatIfStressTestSlot,
} from "./print-format";
import { createSupabaseServerClient } from "./supabase/server";
import type { BoqMarginRiskAlert, ProjectEvmRollupItem } from "./types";

export interface ProjectOrBundle {
  canViewCashflow: boolean;
  whatIfInput: WhatIfAnalysisInput;
  whatIfDefault10_20: WhatIfAnalysisResult;
  whatIfSlot10_20: WhatIfStressTestSlot;
  scheduleRisk: ScheduleRiskResult;
  /** Strictly null for tech_office (never fetched from DB). */
  cashflowInputs: {
    ipcs: CashflowIpcInput[];
    actualCosts: CashflowCostInput[];
  } | null;
  cashflowSlot60d: CashflowDeficitSlot | null;
}

export async function loadProjectOrBundle(params: {
  user: AuthenticatedUserProfile;
  project: ProjectEvmRollupItem;
  subprojectIds: string[];
  marginAlerts: ReadonlyArray<BoqMarginRiskAlert>;
}): Promise<ProjectOrBundle> {
  const { user, project, subprojectIds, marginAlerts } = params;

  // Strict privacy: cashflow & IPC inflows ONLY for admin, pm, finance
  const canViewCashflow =
    user.role === "admin" || user.role === "pm" || user.role === "finance";

  const scopedProjectIds =
    !project.is_subproject && subprojectIds.length > 0
      ? [project.id, ...subprojectIds]
      : [project.id];

  const supabase = await createSupabaseServerClient();

  const canReadCosting = hasPermission(user.role, "costing:read");

  // Run strictly role-scoped queries in parallel.
  // tech_office NEVER queries ipc_certificates, workers, payroll_sheets, custody_ledger, or unallocated staff.
  const [costsRes, p6Res, ipcsRes] = await Promise.all([
    canReadCosting
      ? supabase
          .from("actual_costs")
          .select("boq_item_id, cost_date, amount, gross_amount")
          .in("project_id", scopedProjectIds)
      : Promise.resolve({ data: [] }),
    getProjectP6Schedule(user, project.id),
    canViewCashflow
      ? supabase
          .from("ipc_certificates")
          .select("status, net_payable, paid_at, approved_at")
          .in("project_id", scopedProjectIds)
      : Promise.resolve({ data: null }),
  ]);

  let linkedAc = 0;
  let unlinkedAc = 0;
  const cashflowCosts: CashflowCostInput[] = [];

  for (const row of (costsRes.data ?? []) as Array<{
    boq_item_id: string | null;
    cost_date: string | null;
    amount: number | string | null;
    gross_amount: number | string | null;
  }>) {
    const netAmt = Number(row.amount ?? 0);
    if (!Number.isFinite(netAmt)) continue;
    if (row.boq_item_id) {
      linkedAc += netAmt;
    } else {
      unlinkedAc += netAmt;
    }
    if (canViewCashflow && row.cost_date) {
      cashflowCosts.push({
        costDate: String(row.cost_date),
        amount: netAmt,
        grossAmount:
          row.gross_amount === null || row.gross_amount === undefined
            ? null
            : Number(row.gross_amount),
      });
    }
  }

  // Fallback if caller lacks costing:read or actual_costs returned empty while rollup has AC
  if (linkedAc === 0 && unlinkedAc === 0 && (project.total_ac ?? 0) > 0) {
    linkedAc = project.total_ac ?? 0;
  }

  const unbudgetedAlerts = marginAlerts.filter((a) => a.is_unbudgeted);
  const totalAlertContract = marginAlerts.reduce(
    (s, a) => s + Number(a.contract_total ?? 0),
    0
  );
  const unbudgetedContract = unbudgetedAlerts.reduce(
    (s, a) => s + Number(a.contract_total ?? 0),
    0
  );
  const unbudgetedContractShare =
    totalAlertContract > 0
      ? unbudgetedContract / totalAlertContract
      : unbudgetedAlerts.length > 0
        ? 1
        : 0;

  const whatIfInput: WhatIfAnalysisInput = {
    dataDate: p6Res.activeBatch?.data_date ?? null,
    revenue: project.total_contract_value ?? 0,
    bac: project.total_budget_bac,
    earnedValueEv: project.total_ev,
    linkedActualCostAc: linkedAc,
    unlinkedActualCostAc: unlinkedAc,
    // remainingByCategory omitted -> uses safe max(BAC - AC, 0) fallback with confidence: "low"
    materialInflationPct: 10,
    productivityDropPct: 20,
    overheadPct: 0,
    contingencyPct: 0,
    targetMarginPct: 12,
    unbudgetedBoqLinesCount: unbudgetedAlerts.length,
    unbudgetedContractShare,
  };

  const whatIfDefault10_20 = computeWhatIfAnalysis(whatIfInput);

  const whatIfSlot10_20: WhatIfStressTestSlot = {
    scenarioLabel: "+10% مواد / -20% إنتاجية",
    stressedProfitSar:
      unbudgetedAlerts.length > 0 ? null : whatIfDefault10_20.scenario.profit,
    stressedMarginPct:
      unbudgetedAlerts.length > 0 ? null : whatIfDefault10_20.scenario.marginPct,
    materialDeltaPct: 10,
    productivityDeltaPct: 20,
  };

  // Build successor counts for P6 risk advisor
  const successorCounts = new Map<string, number>();
  for (const pred of p6Res.predecessors) {
    successorCounts.set(
      pred.pred_task_id,
      (successorCounts.get(pred.pred_task_id) ?? 0) + 1
    );
  }

  const scheduleRisk = analyzeScheduleRisk({
    dataDate: p6Res.activeBatch?.data_date ?? null,
    referenceDateIso: getRiyadhTodayISO(),
    activities: p6Res.activities.map((a) => ({
      p6TaskId: a.p6_task_id,
      taskCode: a.task_code,
      taskName: a.task_name,
      statusCode: a.status_code,
      dayHrCnt: a.day_hr_cnt,
      totalFloatHrCnt: a.total_float_hr_cnt,
      remainDrtnHrCnt: a.remain_drtn_hr_cnt,
      plannedFinish: a.target_end_date ?? a.early_end_date,
      isCritical: a.is_critical,
      successorCount: successorCounts.get(a.p6_task_id) ?? 0,
    })),
    topN: 10,
  });

  let cashflowInputs: ProjectOrBundle["cashflowInputs"] = null;
  let cashflowSlot60d: CashflowDeficitSlot | null = null;

  if (canViewCashflow && ipcsRes.data) {
    const ipcs: CashflowIpcInput[] = (
      ipcsRes.data as Array<{
        status: string;
        net_payable: number | string | null;
        paid_at: string | null;
        approved_at: string | null;
      }>
    ).map((r) => ({
      status: String(r.status),
      netPayable: Number(r.net_payable ?? 0),
      paidAt: r.paid_at,
      approvedAt: r.approved_at,
    }));

    cashflowInputs = { ipcs, actualCosts: cashflowCosts };
    const cf = computeCashflowStressTest({
      dataDate: getRiyadhTodayISO(),
      openingBalance: 0,
      collectionDelayDays: 60,
      safetyBufferPct: 10,
      ipcs,
      actualCosts: cashflowCosts,
    });

    cashflowSlot60d = {
      peakDeficitSar: cf.peakDeficit > 0 ? -cf.peakDeficit : 0,
      peakDeficitMonth: cf.peakDeficitMonth,
      basisLabel: "إجمالي شامل الضريبة (Gross، تأخير تحصيل 60 يوماً)",
    };
  }

  return {
    canViewCashflow,
    whatIfInput,
    whatIfDefault10_20,
    whatIfSlot10_20,
    scheduleRisk,
    cashflowInputs,
    cashflowSlot60d,
  };
}
