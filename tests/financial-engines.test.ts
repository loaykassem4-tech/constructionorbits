import { describe, expect, it } from "vitest";
import {
  calculateBudgetUnitCost,
  calculateIpcTotals,
  calculatePlannedManHours,
  evaluateProcurementRisk,
  roundHalfUp2,
} from "@/lib/financial-calculations";

describe("Financial Engines Preview Helpers (SQL is authoritative)", () => {
  describe("roundHalfUp2 (PostgreSQL numeric rounding)", () => {
    it("rounds half away from zero including 1.005 -> 1.01", () => {
      expect(roundHalfUp2(1.005)).toBe(1.01);
      expect(roundHalfUp2(1.004)).toBe(1);
      expect(roundHalfUp2(-1.005)).toBe(-1.01);
      expect(roundHalfUp2(0)).toBe(0);
    });
  });

  describe("Engine 1: calculateBudgetUnitCost", () => {
    it("applies waste to materials only and additive overhead + contingency", () => {
      // Vector: materials 1000, waste 5% -> 1050; + other direct 500 = 1550;
      // overhead 10% + contingency 5% = 15% -> 1550 * 1.15 = 1782.50
      const res = calculateBudgetUnitCost({
        materialUnitCost: 1000,
        laborUnitCost: 300,
        equipmentUnitCost: 150,
        subcontractorUnitCost: 50,
        wastePct: 5,
        overheadPct: 10,
        contingencyPct: 5,
      });

      expect(res.directCost).toBe(1550);
      expect(res.budgetUnitCost).toBe(1782.5);
    });

    it("rejects negative unit costs and out-of-range percentages", () => {
      expect(() =>
        calculateBudgetUnitCost({ materialUnitCost: -1 })
      ).toThrow();
      expect(() =>
        calculateBudgetUnitCost({ materialUnitCost: 100, wastePct: -0.1 })
      ).toThrow();
      expect(() =>
        calculateBudgetUnitCost({ materialUnitCost: 100, overheadPct: 101 })
      ).toThrow();
    });
  });

  describe("Engine 2: calculateIpcTotals (ZATCA contracting VAT)", () => {
    it("matches the project test vector: gross 100,000 -> taxable 90,000, VAT 13,500, net 93,500", () => {
      const res = calculateIpcTotals({
        lines: [
          { currentQty: 2, contractUnitPrice: 30000 },
          { currentQty: 1, contractUnitPrice: 40000 },
        ],
        retentionPct: 10,
        advanceRecoveryPct: 10,
        vatPct: 15,
      });

      expect(res.grossAmount).toBe(100000);
      expect(res.retentionAmount).toBe(10000);
      expect(res.advanceRecoveryAmount).toBe(10000);
      expect(res.taxableAmount).toBe(90000);
      expect(res.vatAmount).toBe(13500);
      expect(res.netPayable).toBe(93500);
    });

    it("rounds each line before summing", () => {
      const res = calculateIpcTotals({
        lines: [
          { currentQty: 1, contractUnitPrice: 10.005 },
          { currentQty: 1, contractUnitPrice: 10.005 },
        ],
        retentionPct: 0,
        advanceRecoveryPct: 0,
        vatPct: 0,
      });
      expect(res.lineAmounts).toEqual([10.01, 10.01]);
      expect(res.grossAmount).toBe(20.02);
    });

    it("rejects negative amounts, out-of-range percentages, and negative net payable", () => {
      expect(() =>
        calculateIpcTotals({
          lines: [{ currentQty: -1, contractUnitPrice: 100 }],
        })
      ).toThrow();

      expect(() =>
        calculateIpcTotals({
          lines: [{ currentQty: 1, contractUnitPrice: 100 }],
          retentionPct: 25,
        })
      ).toThrow();

      expect(() =>
        calculateIpcTotals({
          lines: [{ currentQty: 1, contractUnitPrice: 100 }],
          advanceRecoveryPct: 60,
        })
      ).toThrow();

      expect(() =>
        calculateIpcTotals({
          lines: [{ currentQty: 1, contractUnitPrice: 100 }],
          vatPct: 105,
        })
      ).toThrow();

      expect(() =>
        calculateIpcTotals({
          lines: [{ currentQty: 1, contractUnitPrice: 100 }],
          otherWithholdings: 200,
        })
      ).toThrow();
    });
  });

  describe("Engine 3: calculatePlannedManHours (8-hour day)", () => {
    it("computes (plannedQty / dailyRatePerWorker) * 8 rounded to 2 decimals", () => {
      expect(calculatePlannedManHours(100, 40)).toBe(20);
      expect(calculatePlannedManHours(10, 3)).toBe(26.67);
    });

    it("returns null when dailyRatePerWorker or plannedQty is null (never 0)", () => {
      expect(calculatePlannedManHours(100, null)).toBeNull();
      expect(calculatePlannedManHours(null, 40)).toBeNull();
    });

    it("rejects zero or negative dailyRatePerWorker and negative plannedQty", () => {
      expect(() => calculatePlannedManHours(100, 0)).toThrow();
      expect(() => calculatePlannedManHours(100, -5)).toThrow();
      expect(() => calculatePlannedManHours(-1, 10)).toThrow();
    });
  });

  describe("Engine 3: evaluateProcurementRisk", () => {
    const today = "2026-12-27";

    it("returns incomplete_data when leadTimeDays or requiredOnSiteDate is null", () => {
      const res = evaluateProcurementRisk(
        { poDate: "2026-12-01", leadTimeDays: 10, requiredOnSiteDate: null },
        today
      );
      expect(res.riskStatus).toBe("incomplete_data");
      expect(res.expectedDelivery).toBeNull();
      expect(res.atRiskDelayDays).toBeNull();
      expect(res.isPoOverdue).toBe(true);
    });

    it("returns at_risk and isPoOverdue when PO is overdue and delivery passes required date", () => {
      const res = evaluateProcurementRisk(
        {
          poDate: "2026-12-07",
          leadTimeDays: 10,
          requiredOnSiteDate: "2026-12-26",
        },
        today
      );
      expect(res.expectedDelivery).toBe("2026-12-27");
      expect(res.atRiskDelayDays).toBe(1);
      expect(res.riskStatus).toBe("at_risk");
      expect(res.isPoOverdue).toBe(true);
    });

    it("returns on_track on boundary where expectedDelivery === requiredOnSiteDate", () => {
      const res = evaluateProcurementRisk(
        {
          poDate: "2026-12-27",
          leadTimeDays: 10,
          requiredOnSiteDate: "2027-01-06",
        },
        today
      );
      expect(res.expectedDelivery).toBe("2027-01-06");
      expect(res.atRiskDelayDays).toBe(0);
      expect(res.riskStatus).toBe("on_track");
      expect(res.isPoOverdue).toBe(false);
    });
  });
});
