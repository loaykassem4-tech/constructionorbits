import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  buildImportPayload,
  deriveBoqTitle,
  detectMeasurementType,
  mapDisciplineToSpecialty,
  normalizeBoqDescription,
  parseBoqNumber,
  parseBoqWorkbookBuffer,
} from "@/lib/boq-parser";
import {
  formatBudgetDependentSAR,
  getEvmIndexBadgeMeta,
  hasEstablishedBudget,
  NOT_BUDGETED_LABEL_AR,
  NOT_BUDGETED_SHORT_AR,
} from "@/lib/format";

function createWorkbookArrayBuffer(
  sheets: Record<string, unknown[][]>
): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  const arr = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return arr;
}

describe("Phase 0 discipline -> specialty mapping", () => {
  it("maps every approved discipline to its exact mep_specialty", () => {
    expect(mapDisciplineToSpecialty("electrical")).toBe("electrical");
    expect(mapDisciplineToSpecialty("mechanical")).toBe("mechanical");
    expect(mapDisciplineToSpecialty("plumbing")).toBe("mechanical");
    expect(mapDisciplineToSpecialty("fire_fighting")).toBe("mechanical");
    expect(mapDisciplineToSpecialty("low_current")).toBe("low_current");
    expect(mapDisciplineToSpecialty("civil")).toBe("other");
    expect(mapDisciplineToSpecialty("finishing")).toBe("other");
    expect(mapDisciplineToSpecialty("general")).toBe("other");
  });
});

describe("Description normalization & title derivation", () => {
  it("extracts the first non-empty line and truncates to 160 characters", () => {
    const longFirstLine = "A".repeat(210);
    const raw = `\r\n   ${longFirstLine}  \r\n   Second line detail  \n\n  Third line `;
    const normalized = normalizeBoqDescription(raw);
    expect(normalized).toBe(`${longFirstLine}\nSecond line detail\nThird line`);

    const title = deriveBoqTitle(normalized);
    expect(title.length).toBe(160);
    expect(title).toBe("A".repeat(160));
  });
});

describe("Numeric and unit parsing", () => {
  it("parses Arabic-Indic digits, currency suffixes, commas, and accounting negatives", () => {
    expect(parseBoqNumber("١٬٢٥٠٫٥٠ ر.س")).toBe(1250.5);
    expect(parseBoqNumber("1,500.25 SAR")).toBe(1500.25);
    expect(parseBoqNumber("(42.5)")).toBe(-42.5);
    expect(parseBoqNumber(0)).toBe(0);
    expect(parseBoqNumber("—")).toBeNull();
  });

  it("detects lump_sum vs quantity measurement types", () => {
    expect(detectMeasurementType("LS")).toBe("lump_sum");
    expect(detectMeasurementType("L.S.")).toBe("lump_sum");
    expect(detectMeasurementType("مقطوعية")).toBe("lump_sum");
    expect(detectMeasurementType("m2")).toBe("quantity");
    expect(detectMeasurementType("No")).toBe("quantity");
  });
});

describe("Smart BOQ Excel workbook parser", () => {
  it("parses valid Arabic & English sheets, flags zero-qty items, and excludes section/subtotal rows", () => {
    const buffer = createWorkbookArrayBuffer({
      Summary: [
        ["Grand Summary", "Amount"],
        ["Electrical", 100000],
      ],
      Electrical: [
        ["Project BOQ - Electrical Works"],
        ["Item Code", "Description", "Unit", "Qty", "Unit Rate", "Total"],
        ["SEC-01", "Switchgear & Panels", null, null, null, null],
        [
          "E-101",
          "Supply & install MDB 4000A\nIncludes busbars and testing",
          "No",
          2,
          50000,
          100000,
        ],
        [
          "E-102",
          "Optional spare breaker",
          "No",
          0,
          1500,
          0,
        ],
        [null, "Sub-Total Electrical", null, null, null, 100000],
      ],
      "سباكة وحريق": [
        ["كود البند", "بيان الأعمال", "الوحدة", "الكمية", "سعر الوحدة"],
        ["P-201", "توريد وتركيب مضخات مكافحة حريق", "مقطوعية", "١", "٧٥٬٠٠٠"],
      ],
    });

    const parsed = parseBoqWorkbookBuffer(buffer);
    expect(parsed.sheets).toEqual(["Electrical", "سباكة وحريق"]);
    expect(parsed.skippedSheets).toEqual(["Summary"]);
    expect(parsed.rows).toHaveLength(3);
    // Excluded: Summary sheet + SEC-01 section header + Sub-Total row
    expect(parsed.autoExcludedCount).toBe(3);

    const payload = buildImportPayload(parsed.rows, parsed.autoExcludedCount);
    expect(payload.blockingErrorCount).toBe(0);
    expect(payload.items).toHaveLength(3);
    expect(payload.zeroQtyCount).toBe(1);
    expect(payload.excludedCount).toBe(3);
    expect(payload.totalContractValue).toBe(175000);

    const e101 = payload.items.find((i) => i.item_code === "E-101")!;
    expect(e101.title).toBe("Supply & install MDB 4000A");
    expect(e101.description).toBe(
      "Supply & install MDB 4000A\nIncludes busbars and testing"
    );
    expect(e101.discipline).toBe("electrical");
    expect(e101.specialty).toBe("electrical");
    expect(e101.section_code).toBe("SEC-01");
    expect(e101.is_zero_qty).toBe(false);

    const e102 = payload.items.find((i) => i.item_code === "E-102")!;
    expect(e102.contract_qty).toBe(0);
    expect(e102.is_zero_qty).toBe(true);

    const p201 = payload.items.find((i) => i.item_code === "P-201")!;
    expect(p201.discipline).toBe("fire_fighting");
    expect(p201.specialty).toBe("mechanical");
    expect(p201.measurement_type).toBe("lump_sum");
    expect(p201.contract_qty).toBe(1);
    expect(p201.contract_unit_price).toBe(75000);
  });

  it("flags duplicate item codes and negative quantities as blocking errors", () => {
    const buffer = createWorkbookArrayBuffer({
      BOQ: [
        ["Item Code", "Description", "Unit", "Qty", "Rate"],
        ["DUP-1", "First item", "No", 5, 100],
        ["DUP-1", "Second duplicate item", "No", 3, 200],
        ["NEG-1", "Negative qty item", "m", -10, 50],
      ],
    });

    const parsed = parseBoqWorkbookBuffer(buffer);
    const payload = buildImportPayload(parsed.rows, parsed.autoExcludedCount);
    expect(payload.blockingErrorCount).toBe(3);

    // If user excludes the duplicate and the negative row, remaining row is valid and excludedCount increments
    parsed.rows[1].excludedByUser = true;
    parsed.rows[2].excludedByUser = true;
    const resolved = buildImportPayload(parsed.rows, parsed.autoExcludedCount);
    expect(resolved.blockingErrorCount).toBe(0);
    expect(resolved.items).toHaveLength(1);
    expect(resolved.items[0].item_code).toBe("DUP-1");
    expect(resolved.excludedCount).toBe(parsed.autoExcludedCount + 2);
  });
});

describe("Zero-budget N/A display guards (Scenario 10 UI)", () => {
  it("shows not-budgeted N/A labels when BAC is 0 or null instead of misleading 0% or green CPI", () => {
    expect(hasEstablishedBudget(0)).toBe(false);
    expect(hasEstablishedBudget(null)).toBe(false);
    expect(hasEstablishedBudget(250000)).toBe(true);

    expect(formatBudgetDependentSAR(0, 0)).toBe(NOT_BUDGETED_LABEL_AR);
    expect(formatBudgetDependentSAR(1200, 0, NOT_BUDGETED_SHORT_AR)).toBe("N/A");
    expect(formatBudgetDependentSAR(1200, 50000)).toContain("1,200.00");

    const unbudgetedCpi = getEvmIndexBadgeMeta(1.0, { isBudgeted: false });
    expect(unbudgetedCpi.label).toBe("N/A");
    expect(unbudgetedCpi.badgeClass).not.toContain("emerald");

    const budgetedCpi = getEvmIndexBadgeMeta(1.05, { isBudgeted: true });
    expect(budgetedCpi.label).toBe("1.05");
    expect(budgetedCpi.badgeClass).toContain("emerald");
  });
});
