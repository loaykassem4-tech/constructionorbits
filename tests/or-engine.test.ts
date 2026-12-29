import { describe, expect, it } from "vitest";
import {
  analyzeScheduleRisk,
  analyzeStaffUtilization,
  computeCashflowStressTest,
  computeWhatIfAnalysis,
} from "@/lib/or-engine";

describe("lib/or-engine", () => {
  it("computes What-If shocks on remaining ETC only with labor/(1-p) and additive overhead/contingency", () => {
    const res = computeWhatIfAnalysis({
      revenue: 1000,
      bac: 800,
      earnedValueEv: 300,
      linkedActualCostAc: 250,
      unlinkedActualCostAc: 50, // payroll row -> AC = 300
      remainingByCategory: {
        material: 300,
        labor: 160,
        equipment: 40,
        subcontractor: 0,
        other: 0,
      },
      materialInflationPct: 10, // 300 * 1.1 = 330
      productivityDropPct: 20, // 160 / 0.8 = 200 (NOT 160 * 1.2 = 192!)
      overheadPct: 10,
      contingencyPct: 5, // additive = 15% on direct EAC
      targetMarginPct: 12,
    });

    // AC = 300, adjustedETC = 330 + 200 + 40 = 570, directEAC = 870
    // totalCost = 870 * 1.15 = 1000.50, profit = -0.50
    expect(res.inputs.actualCostAc).toBe(300);
    expect(res.committedCost).toBeNull();
    expect(res.committedCostReason).toBe("NO_PO_AMOUNT_SCHEMA");
    expect(res.cpi).toBe(1);
    expect(res.performanceStatus).toBe("green");
    expect(res.scenario.adjustedMaterialEtc).toBe(330);
    expect(res.scenario.adjustedLaborEtc).toBe(200);
    expect(res.scenario.directEac).toBe(870);
    expect(res.scenario.totalCost).toBe(1000.5);
    expect(res.scenario.profit).toBe(-0.5);
    expect(res.scenario.scenarioStatus).toBe("red");
    expect(res.stressMatrix).toHaveLength(9);
  });

  it("handles edge cases: AC=0, revenue=0, p>0.9, incomplete budget blocking green, and fallback ETC", () => {
    const zeroAc = computeWhatIfAnalysis({
      revenue: 0,
      bac: 500,
      earnedValueEv: 0,
      linkedActualCostAc: 0,
      unlinkedActualCostAc: 0,
      materialInflationPct: 0,
      productivityDropPct: 95,
      unbudgetedBoqLinesCount: 2,
    });
    expect(zeroAc.performanceStatus).toBe("na");
    expect(zeroAc.scenario.scenarioStatus).toBe("na");
    expect(zeroAc.scenario.productivityDropPct).toBe(90);
    expect(zeroAc.confidence).toBe("low");
    expect(zeroAc.warnings).toContain("ETC_FALLBACK_BUDGET_MINUS_ACTUAL");
    expect(zeroAc.warnings).toContain("INCOMPLETE_BUDGET_CAPS_STATUS");
    expect(zeroAc.warnings).toContain("PRODUCTIVITY_DROP_CAPPED_AT_90");

    // Profitable scenario with unbudgeted BOQ line must be capped at amber (never green)
    const capped = computeWhatIfAnalysis({
      revenue: 1000,
      bac: 500,
      earnedValueEv: 200,
      linkedActualCostAc: 150,
      unlinkedActualCostAc: 0,
      materialInflationPct: 0,
      productivityDropPct: 0,
      targetMarginPct: 10,
      unbudgetedBoqLinesCount: 1,
    });
    expect(capped.scenario.profit).toBeGreaterThan(0);
    expect(capped.scenario.scenarioStatus).toBe("amber");
  });

  it("analyzes P6 schedule risk using per-task day_hr_cnt and flags stale data dates > 30 days", () => {
    const res = analyzeScheduleRisk({
      dataDate: "2026-10-01",
      referenceDateIso: "2026-12-29",
      activities: [
        {
          p6TaskId: "t1",
          taskCode: "A1",
          taskName: "Task 1",
          statusCode: "TK_Active",
          dayHrCnt: 10, // 5 * 10 = 50h near-critical threshold
          totalFloatHrCnt: 45,
          remainDrtnHrCnt: 20,
          plannedFinish: "2026-11-01",
          isCritical: false,
          successorCount: 1,
        },
        {
          p6TaskId: "t2",
          taskCode: "A2",
          taskName: "Task 2 Delayed",
          statusCode: "TK_Active",
          dayHrCnt: 8,
          totalFloatHrCnt: 0,
          remainDrtnHrCnt: 16,
          plannedFinish: "2026-09-20",
          isCritical: true,
          successorCount: 3,
        },
      ],
    });

    expect(res.isDataDateStale).toBe(true);
    expect(res.warnings).toContain("STALE_DATA_DATE");
    expect(res.nearCriticalCount).toBe(1);
    expect(res.delayedCount).toBe(1);
    expect(res.topPriorityActivities[0].taskCode).toBe("A2");
  });

  it("handles zero tasks cleanly", () => {
    const res = analyzeScheduleRisk({
      dataDate: null,
      referenceDateIso: "2026-12-29",
      activities: [],
    });
    expect(res.totalActivities).toBe(0);
    expect(res.warnings).toContain("MISSING_DATA_DATE");
    expect(res.warnings).toContain("NO_ACTIVE_SCHEDULE_TASKS");
  });

  it("computes cashflow stress test with year-end rollover, gross fallback warning, and never-negative case", () => {
    const deficit = computeCashflowStressTest({
      openingBalance: 100,
      collectionDelayDays: 60,
      safetyBufferPct: 10,
      ipcs: [
        {
          status: "approved",
          netPayable: 500,
          paidAt: null,
          approvedAt: "2026-11-15", // +60d -> 2027-01-14 (year-end rollover)
        },
      ],
      actualCosts: [
        { costDate: "2026-12-01", amount: 300, grossAmount: null }, // legacy fallback
      ],
    });

    expect(deficit.legacyMissingGrossCount).toBe(1);
    expect(deficit.warnings).toContain("LEGACY_MISSING_GROSS_AMOUNT");
    expect(deficit.peakDeficit).toBe(200); // 100 - 300 = -200
    expect(deficit.peakDeficitMonth).toBe("2026-12");
    expect(deficit.requiredBuffer).toBe(220); // 200 * 1.1
    expect(deficit.monthlyLedger.find((m) => m.month === "2027-01")?.inflow).toBe(500);

    const healthy = computeCashflowStressTest({
      openingBalance: 1000,
      ipcs: [{ status: "paid", netPayable: 200, paidAt: "2026-12-05", approvedAt: null }],
      actualCosts: [{ costDate: "2026-12-10", amount: 100, grossAmount: 115 }],
    });
    expect(healthy.peakDeficit).toBe(0);
    expect(healthy.peakDeficitMonth).toBeNull();
    expect(healthy.requiredBuffer).toBe(0);
  });

  it("summarizes unallocated permanent staff utilization with reallocation warning note", () => {
    const res = analyzeStaffUtilization([
      {
        workerId: "w1",
        workerCode: "E01",
        fullName: "Eng A",
        unallocatedDays: 3,
        unallocatedCost: 1500,
      },
      {
        workerId: "w1",
        workerCode: "E01",
        fullName: "Eng A",
        unallocatedDays: 2,
        unallocatedCost: 1000,
      },
    ]);
    expect(res.totalUnallocatedDays).toBe(5);
    expect(res.totalUnallocatedCost).toBe(2500);
    expect(res.workerCount).toBe(1);
    expect(res.reallocationNote).toContain("does not reduce total company cost");
  });
});
