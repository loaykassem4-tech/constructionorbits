import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { hasPermission, USER_ROLES } from "../lib/permissions";
import {
  buildAggregatedPayrollPostings,
  calculatePayrollLineAmounts,
  calculatePermanentLoadedRate,
  sumAllowancesBreakdown,
} from "../lib/workforce";

describe("Phase 2 — Permanent Employee Loaded Cost (12/11/26 & Saudi Allowances)", () => {
  it("sums Saudi-market monthly allowances breakdown into gov fees and other allowances", () => {
    const sums = sumAllowancesBreakdown({
      housing_transport: 1500,
      medical_insurance: 350,
      gosi: 400,
      expatriate_levy: 800,
      iqama_license: 200,
      end_of_service: 250,
    });
    expect(sums.govFees).toBe(1400);
    expect(sums.otherAllowances).toBe(2100);
    expect(sums.total).toBe(3500);
  });

  it("computes loaded monthly & daily cost using 12 / 11 / 26 defaults", () => {
    // (10,000 + 1,000 + 0) * 12 / 11 = 12,000.00 / month
    // 12,000 / 26 = 461.54 / day
    const result = calculatePermanentLoadedRate({
      baseMonthlySalary: 10000,
      monthlyGovFees: 1000,
      monthlyOtherAllowances: 0,
    });
    expect(result.monthlyGrossPackage).toBe(11000);
    expect(result.loadedMonthlyCost).toBe(12000);
    expect(result.loadedDailyRate).toBe(461.54);
  });

  it("supports accountant-edited loading factors", () => {
    const result = calculatePermanentLoadedRate({
      baseMonthlySalary: 6000,
      monthlyGovFees: 800,
      monthlyOtherAllowances: 1200,
      paidMonthsPerYear: 12,
      effectiveWorkMonthsPerYear: 10,
      workDaysPerMonth: 24,
    });
    // 8000 * 12 / 10 = 9600; 9600 / 24 = 400
    expect(result.loadedMonthlyCost).toBe(9600);
    expect(result.loadedDailyRate).toBe(400);
  });
});

describe("Phase 2 — Gross vs Net vs Advance Equation", () => {
  it("computes project cost as grossEarned and deducts advance from netPayable ONLY", () => {
    // 6 days * 200 = 1200 + 150 overtime - 50 deduction = 1300 gross (project cost)
    // advance = 400 -> netPayable = 900
    const line = calculatePayrollLineAmounts({
      daysWorked: 6,
      dailyRateSnapshot: 200,
      overtimeAmount: 150,
      deductionAmount: 50,
      advanceAmount: 400,
    });
    expect(line.baseEarned).toBe(1200);
    expect(line.grossEarned).toBe(1300);
    expect(line.netPayable).toBe(900);

    // Changing advance must NOT alter grossEarned (project cost)
    const lineHigherAdvance = calculatePayrollLineAmounts({
      daysWorked: 6,
      dailyRateSnapshot: 200,
      overtimeAmount: 150,
      deductionAmount: 50,
      advanceAmount: 1000,
    });
    expect(lineHigherAdvance.grossEarned).toBe(1300);
    expect(lineHigherAdvance.netPayable).toBe(300);
  });
});

describe("Phase 2 — Aggregated Privacy-Safe Postings & Unallocated Overhead", () => {
  it("posts ONE aggregated row per (sheet, project) with ZERO worker names and separates unallocated days", () => {
    const { projectPostings, totalUnallocatedOverhead } =
      buildAggregatedPayrollPostings("PAY-2026-W52", "2026-12-19", "2026-12-25", [
        { projectId: "proj-a", isUnallocated: false, grossEarned: 1200 },
        { projectId: "proj-a", isUnallocated: false, grossEarned: 800 },
        { projectId: "proj-b", isUnallocated: false, grossEarned: 1500 },
        { projectId: null, isUnallocated: true, grossEarned: 923.08 },
      ]);

    expect(projectPostings).toHaveLength(2);
    expect(projectPostings.find((p) => p.projectId === "proj-a")?.amount).toBe(
      2000
    );
    expect(projectPostings.find((p) => p.projectId === "proj-b")?.amount).toBe(
      1500
    );
    expect(projectPostings[0].description).toContain("PAY-2026-W52");
    expect(projectPostings[0].description).toContain("بدون تفاصيل فردية");
    expect(totalUnallocatedOverhead).toBe(923.08);
  });
});

describe("Phase 2 — Strict Salary Privacy RBAC & Migration Security Contract", () => {
  it("allows workforce:read/write ONLY for admin, pm, finance and blocks tech_office, procurement, site_engineer", () => {
    const allowed = new Set(["admin", "pm", "finance"]);
    for (const role of USER_ROLES) {
      expect(hasPermission(role, "workforce:read")).toBe(allowed.has(role));
      expect(hasPermission(role, "workforce:write")).toBe(allowed.has(role));
    }
  });

  it("verifies migration enforces security_invoker, idempotency indexes, and private RLS", () => {
    const sql = readFileSync(
      resolve(
        process.cwd(),
        "supabase/migrations/20261228000008_workforce_payroll.sql"
      ),
      "utf8"
    );
    expect(sql).toContain("security_invoker = true");
    expect(sql).toContain("uq_actual_costs_payroll_sheet_project_orig");
    expect(sql).toContain("uq_actual_costs_payroll_sheet_project_rev");
    expect(sql).toContain("app_private.require_actor_role");
    expect(sql).toContain("daily_rate_snapshot");
    expect(sql).toContain("v_permanent_unallocated_costs");
  });
});
