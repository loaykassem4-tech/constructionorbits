import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { getBoqMarginExportColumns } from "@/lib/export-schemas";
import {
  asWorkbookSheet,
  buildCsvContent,
  buildExportFilename,
  buildXlsxWorkbook,
  dedupeSheetNames,
  formatExportDate,
  neutralizeCsvFormula,
  sanitizeSheetName,
  type TabularColumn,
} from "@/lib/export-tabular";
import type { BoqMarginRiskAlert } from "@/lib/types";

describe("lib/export-tabular", () => {
  it("prepends UTF-8 BOM to CSV for Excel Arabic safety", () => {
    const cols: TabularColumn<{ name: string; amount: number }>[] = [
      { key: "name", header: "الاسم", kind: "text", value: (r) => r.name },
      { key: "amount", header: "المبلغ", kind: "number", value: (r) => r.amount },
    ];
    const csv = buildCsvContent(cols, [{ name: "محمد حيدر", amount: 1234.5 }], "ar");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("الاسم,المبلغ");
    expect(csv).toContain("محمد حيدر,1234.50");
  });

  it("neutralizes CSV formula injection triggers in text cells while keeping negative numbers numeric", () => {
    expect(neutralizeCsvFormula("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(neutralizeCsvFormula("+123")).toBe("'+123");
    expect(neutralizeCsvFormula("-500")).toBe("'-500");
    expect(neutralizeCsvFormula("@cmd")).toBe("'@cmd");
    expect(neutralizeCsvFormula("\tcmd")).toBe("'\tcmd");
    expect(neutralizeCsvFormula("\rcmd")).toBe("'\rcmd");
    expect(neutralizeCsvFormula("Normal text")).toBe("Normal text");

    const cols: TabularColumn<{ text: string; num: number; code: string }>[] = [
      { key: "text", header: "Text", kind: "text", value: (r) => r.text },
      { key: "num", header: "Num", kind: "number", value: (r) => r.num },
      { key: "code", header: "Code", kind: "text", value: (r) => r.code },
    ];
    const csv = buildCsvContent(
      cols,
      [{ text: "=HYPERLINK(\"http://evil\")", num: -250.456, code: "00123" }],
      "en"
    );
    const dataLine = csv.slice(1).split("\r\n")[1];
    expect(dataLine).toBe("\"'=HYPERLINK(\"\"http://evil\"\")\",-250.46,00123");
  });

  it("forces explicit string type (t:'s') for text/code/date cells and numeric type (t:'n') for numbers in .xlsx", () => {
    const cols: TabularColumn<{
      note: string;
      phone: string;
      date: string;
      balance: number;
    }>[] = [
      { key: "note", header: "Note", kind: "text", value: (r) => r.note },
      { key: "phone", header: "Phone", kind: "text", value: (r) => r.phone },
      { key: "date", header: "Date", kind: "date", value: (r) => r.date },
      { key: "balance", header: "Balance", kind: "number", value: (r) => r.balance },
    ];

    const wb = buildXlsxWorkbook(
      [
        asWorkbookSheet({
          name: "Test/Sheet:Name*With?Invalid[Chars]ExceedingLength",
          columns: cols,
          rows: [
            {
              note: "=1+1",
              phone: "0501234567",
              date: "2026-12-28T10:30:00Z",
              balance: -145.678,
            },
          ],
        }),
      ],
      "ar"
    );

    expect(wb.Workbook?.Views?.[0]?.RTL).toBe(true);
    expect(wb.SheetNames).toHaveLength(1);
    const sheetName = wb.SheetNames[0];
    expect(sheetName.length).toBeLessThanOrEqual(31);
    expect(sheetName).not.toMatch(/[\\/?*[\]:]/);

    const ws = wb.Sheets[sheetName];
    expect(ws["!views"]?.[0]?.rightToLeft).toBe(true);
    expect(ws["A2"]).toMatchObject({ t: "s", v: "=1+1", z: "@" });
    expect(ws["B2"]).toMatchObject({ t: "s", v: "0501234567", z: "@" });
    expect(ws["C2"]).toMatchObject({ t: "s", v: "2026-12-28", z: "@" });
    expect(ws["D2"]).toMatchObject({ t: "n", v: -145.68, z: "0.00" });

    // Round-trip through XLSX.write/read to confirm no formula object exists
    const buf = XLSX.write(wb, { bookType: "xlsx", type: "buffer" });
    const parsed = XLSX.read(buf, { type: "buffer" });
    const parsedWs = parsed.Sheets[parsed.SheetNames[0]];
    expect(parsedWs["A2"]?.f).toBeUndefined();
    expect(parsedWs["A2"]?.t).toBe("s");
    expect(parsedWs["A2"]?.v).toBe("=1+1");
  });

  it("sanitizes and deduplicates sheet names within 31 chars", () => {
    expect(sanitizeSheetName("  BOQ\\Margin:2026?*[1]  ")).toBe("BOQ Margin 2026 1");
    const deduped = dedupeSheetNames([
      "A".repeat(35),
      "A".repeat(35),
      "///",
    ]);
    expect(deduped[0].length).toBeLessThanOrEqual(31);
    expect(deduped[1].length).toBeLessThanOrEqual(31);
    expect(deduped[0]).not.toBe(deduped[1]);
    expect(deduped[2]).toBe("Sheet3");
  });

  it("formats Gregorian dates and consistent filenames", () => {
    expect(formatExportDate("2026-12-28")).toBe("2026-12-28");
    expect(formatExportDate("2026-12-28T23:45:00.000Z")).toBe("2026-12-28");
    expect(buildExportFilename("BOQ Margin", "MEP-01", "xlsx", "2026-12-28")).toBe(
      "COC_BOQ_Margin_MEP-01_2026-12-28.xlsx"
    );
    expect(buildExportFilename("Custody", "All", "csv", "2026-12-28")).toBe(
      "COC_Custody_All_2026-12-28.csv"
    );
  });

  it("excludes costing and margin columns for unauthorized roles", () => {
    const sampleAlert: BoqMarginRiskAlert = {
      boq_item_id: "b1",
      project_id: "p1",
      line_uid: "l1",
      item_code: "EL-01",
      title: "Main Cable",
      unit: "m",
      contract_qty: 100,
      contract_unit_price: 200,
      contract_total: 20000,
      budget_unit_cost: 150,
      bac: 15000,
      total_executed_qty: 50,
      earned_value_ev: 7500,
      actual_cost_ac: 7000,
      is_unbudgeted: false,
      is_loss_item: false,
      projected_margin_sar: 50,
      projected_margin_pct: 25,
      is_qty_overrun: false,
      is_cost_overrun: false,
      is_price_drift: false,
    };

    const financeCols = getBoqMarginExportColumns("finance", "en");
    expect(financeCols.map((c) => c.key)).toContain("budget_unit_cost");
    expect(financeCols.map((c) => c.key)).toContain("projected_margin_sar");

    const siteCols = getBoqMarginExportColumns("site_engineer", "en");
    expect(siteCols.map((c) => c.key)).toEqual(["item_code", "title"]);
    const csv = buildCsvContent(siteCols, [sampleAlert], "en");
    expect(csv).not.toContain("150.00");
    expect(csv).not.toContain("projected_margin");

    const procurementCols = getBoqMarginExportColumns("procurement", "en");
    expect(procurementCols.map((c) => c.key)).toEqual(["item_code", "title"]);
  });
});
