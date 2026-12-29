import { describe, expect, it } from "vitest";
import {
  buildExecutiveBrief,
  selectTopCriticalActivities,
  type ExecutiveBriefInput,
} from "@/lib/executive-brief";

const baseInput: ExecutiveBriefInput = {
  projectName: "Makkah Substation MEP",
  projectCode: "MK-01",
  isParentRollup: true,
  dataDate: "2026-12-28",
  contractValue: 2500000,
  actualCostAc: 900000,
  cpi: 1.05,
  spi: 0.94,
  unbudgetedBoqCount: 0,
  hasActiveXer: true,
  criticalActivities: [
    {
      task_code: "A-300",
      task_name: "Testing",
      total_float_hr_cnt: 0,
      total_float_work_days: 0,
      planned_start: "2027-02-01",
    },
    {
      task_code: "A-100",
      task_name: "Cable Pulling",
      total_float_hr_cnt: -16,
      total_float_work_days: -2,
      planned_start: "2027-01-10",
    },
    {
      task_code: "A-200",
      task_name: "Switchgear Install",
      total_float_hr_cnt: 0,
      total_float_work_days: 0,
      planned_start: "2027-01-15",
    },
    {
      task_code: "A-050",
      task_name: "Earthing",
      total_float_hr_cnt: -16,
      total_float_work_days: -2,
      planned_start: "2027-01-05",
    },
  ],
  whatIfSlot: {
    stressedProfitSar: null,
    stressedMarginPct: null,
    materialDeltaPct: 10,
    productivityDeltaPct: -20,
  },
  cashflowSlot: {
    peakDeficitSar: -350000,
    peakDeficitMonth: "2027-03",
  },
  includeCashflow: true,
};

describe("lib/executive-brief", () => {
  it("orders top 3 critical activities by lowest float, earliest start, then task_code", () => {
    const top3 = selectTopCriticalActivities(baseInput.criticalActivities, 3);
    expect(top3.map((a) => a.task_code)).toEqual(["A-050", "A-100", "A-200"]);
  });

  it("generates AR and EN executive briefs with scope, data date, metrics, and top 3 critical activities", () => {
    const ar = buildExecutiveBrief(baseInput, "ar");
    expect(ar).toContain("ملخص تنفيذي");
    expect(ar).toContain("Parent Roll-up");
    expect(ar).toContain("MK-01");
    expect(ar).toContain("1.05");
    expect(ar).toContain("0.94");
    expect(ar).toContain("A-050");
    expect(ar).toContain("ذروة العجز النقدي");
    expect(ar).toContain("2027-03");

    const en = buildExecutiveBrief(baseInput, "en");
    expect(en).toContain("Executive Brief");
    expect(en).toContain("Parent Roll-up");
    expect(en).toContain("Top 3 Critical Activities");
    expect(en).toContain("Peak Cashflow Deficit");
    expect(en).toContain("2027-03");
  });

  it("warns explicitly and shows N/A when any BOQ line has budget_unit_cost = 0", () => {
    const text = buildExecutiveBrief(
      { ...baseInput, unbudgetedBoqCount: 4 },
      "en"
    );
    expect(text).toContain("Incomplete Budget Warning");
    expect(text).toContain("4 BOQ line(s)");
    expect(text).toContain("CPI: N/A | SPI: N/A");
    expect(text).not.toContain("1.05");

    const ar = buildExecutiveBrief(
      { ...baseInput, unbudgetedBoqCount: 2 },
      "ar"
    );
    expect(ar).toContain("تحذير عدم اكتمال الميزانية");
    expect(ar).toContain("N/A");
  });

  it("completely omits cashflow for tech_office (zero leakage)", () => {
    const techOfficeBrief = buildExecutiveBrief(
      { ...baseInput, includeCashflow: false, cashflowSlot: null },
      "en"
    );
    expect(techOfficeBrief).not.toContain("Cashflow");
    expect(techOfficeBrief).not.toContain("Deficit");
    expect(techOfficeBrief).not.toContain("350,000");

    const techOfficeAr = buildExecutiveBrief(
      { ...baseInput, includeCashflow: false, cashflowSlot: baseInput.cashflowSlot },
      "ar"
    );
    expect(techOfficeAr).not.toContain("العجز النقدي");
    expect(techOfficeAr).not.toContain("350,000");
  });

  it("omits critical activities section when no .xer batch is active", () => {
    const text = buildExecutiveBrief(
      { ...baseInput, hasActiveXer: false },
      "en"
    );
    expect(text).not.toContain("Top 3 Critical Activities");
    expect(text).not.toContain("A-050");
  });
});
