import { describe, expect, it } from "vitest";
import {
  canRoleUploadEntityAttachments,
  getAttachmentLockMode,
} from "@/lib/attachment-types";
import {
  canRoleViewEntityAttachments,
  getMaxBytesForEntity,
} from "@/lib/attachments";
import {
  computeLineTotalHalalas,
  computePreconPricing,
  formatHalalas,
  isPreconStudyFrozen,
} from "@/lib/precon-pricing";

describe("Phase 11C-DB — Pre-Construction Studio Pricing Parity & Attachment Rules", () => {
  it("matches PostgreSQL compute_precon_pricing on exact .005 half-up boundaries (identical fixture to verify_preconstruction_studio.sql)", () => {
    const res = computePreconPricing({
      directCostSar: "1000.05",
      contingencyPct: 5,
      overheadPct: 10,
      profitPct: 10,
      vatPct: 15,
    });

    // D = 1000.05
    // C = round(1000.05 * 0.05, 2) = 50.0025 -> 50.00
    // O = round(1000.05 * 0.10, 2) = 100.005 -> 100.01 (half-up!)
    // P = round((1000.05 + 50.00 + 100.01) * 0.10, 2) = 115.006 -> 115.01
    // Sub = 1265.07
    // VAT = round(1265.07 * 0.15, 2) = 189.7605 -> 189.76
    // Total = 1454.83
    expect(res).toEqual({
      directCostSar: "1000.05",
      contingencySar: "50.00",
      overheadSar: "100.01",
      profitSar: "115.01",
      subtotalSar: "1265.07",
      vatSar: "189.76",
      totalSar: "1454.83",
    });
  });

  it("computes worked example from cost items with .005 line-item half-up rounding and zero float drift", () => {
    // Line 1: 1 * 0.005 = 0.005 -> 0.01
    expect(formatHalalas(computeLineTotalHalalas({ qty: "1", unitCostSar: "0.005" }))).toBe("0.01");
    // Line 2: 3 * 0.335 = 1.005 -> 1.01
    expect(formatHalalas(computeLineTotalHalalas({ qty: "3", unitCostSar: "0.335" }))).toBe("1.01");

    const worked = computePreconPricing({
      items: [
        { qty: "200", unitCostSar: "250.00" }, // 50,000.00
        { qty: "100", unitCostSar: "500.00" }, // 50,000.00
      ],
      contingencyPct: 5,
      overheadPct: 10,
      profitPct: 10,
      vatPct: 15,
    });

    // D = 100,000.00; C = 5,000.00; O = 10,000.00
    // P = (115,000.00) * 10% = 11,500.00
    // Sub = 126,500.00; VAT = 18,975.00; Total = 145,475.00
    expect(worked).toEqual({
      directCostSar: "100000.00",
      contingencySar: "5000.00",
      overheadSar: "10000.00",
      profitSar: "11500.00",
      subtotalSar: "126500.00",
      vatSar: "18975.00",
      totalSar: "145475.00",
    });
  });

  it("enforces precon_study 25 MB limit, freeze lock modes, and strict role isolation", () => {
    expect(getMaxBytesForEntity("precon_study")).toBe(25 * 1024 * 1024);

    // Writable only in intake / clarification / estimation; locked in frozen states
    expect(getAttachmentLockMode("precon_study", "intake")).toBe("writable");
    expect(getAttachmentLockMode("precon_study", "clarification")).toBe("writable");
    expect(getAttachmentLockMode("precon_study", "estimation")).toBe("writable");
    expect(getAttachmentLockMode("precon_study", "review")).toBe("locked");
    expect(getAttachmentLockMode("precon_study", "approved")).toBe("locked");
    expect(getAttachmentLockMode("precon_study", "converted")).toBe("locked");
    expect(getAttachmentLockMode("precon_study", "cancelled")).toBe("locked");

    expect(isPreconStudyFrozen("estimation")).toBe(false);
    expect(isPreconStudyFrozen("review")).toBe(true);
    expect(isPreconStudyFrozen("approved")).toBe(true);
    expect(isPreconStudyFrozen("converted")).toBe(true);
    expect(isPreconStudyFrozen("cancelled")).toBe(true);

    // Role isolation: admin, pm, tech_office ONLY
    for (const allowed of ["admin", "pm", "tech_office"] as const) {
      expect(canRoleViewEntityAttachments(allowed, "precon_study")).toBe(true);
      expect(canRoleUploadEntityAttachments(allowed, "precon_study")).toBe(true);
    }
    for (const denied of ["site_engineer", "finance", "procurement"] as const) {
      expect(canRoleViewEntityAttachments(denied, "precon_study")).toBe(false);
      expect(canRoleUploadEntityAttachments(denied, "precon_study")).toBe(false);
    }
  });
});
