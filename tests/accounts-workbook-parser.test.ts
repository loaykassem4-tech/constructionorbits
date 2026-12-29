import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  computeProjectedCustodyBalances,
  detectSheetKind,
  normalizeArabicText,
  normalizeDigits,
  parseAccountsDate,
  parseAccountsWorkbookBuffer,
} from "@/lib/accounts-workbook-parser";

function buildTestWorkbookBuffer(sheets: Record<string, unknown[][]>): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  return out as ArrayBuffer;
}

describe("lib/accounts-workbook-parser", () => {
  it("normalizes Arabic-Indic digits and Arabic header/name variants", () => {
    expect(normalizeDigits("١٢٣٤٫٥٠")).toBe("1234.50");
    expect(normalizeArabicText("أحمد إسلام آمنة")).toBe("احمد اسلام امنه");
    expect(detectSheetKind(" اجور الاسبوع الثانى ")).toBe("payroll");
    expect(detectSheetKind("احور الاسبوع الثامن")).toBe("payroll"); // real typo from sample
    expect(detectSheetKind("المصروفات")).toBe("expenses");
    expect(detectSheetKind("العهده والميزانيه ")).toBe("custody");
  });

  it("flags ambiguous dates, Hijri years, and suspicious years without assuming", () => {
    expect(parseAccountsDate("11/12/2026").flags).toContain("AMBIGUOUS_DATE");
    expect(parseAccountsDate("11/12/2026").iso).toBeNull();
    expect(parseAccountsDate("29/11/2026").iso).toBe("2026-11-29");
    expect(parseAccountsDate("11/29/2026").iso).toBe("2026-11-29");
    expect(parseAccountsDate("1448/05/12").flags).toContain("HIJRI_DATE_FLAG");
    expect(parseAccountsDate("20/12/2031").flags).toContain("SUSPICIOUS_YEAR");
  });

  it("parses all 3 sheets with real حسابات مكه.xlsx quirks (typos, mirror table, sign anomaly, missing VAT, cross-sheet duplicate)", () => {
    const buf = buildTestWorkbookBuffer({
      المصروفات: [
        ["التاريخ", "اليوم", "مشتريات", "تنقلات", "محروقات", "سكن", "الاجمالى", "Column8"],
        ["29/11/2026", "الاحد", "١٥٠٠", "", "", "", 1500, "شركه ابداع الغربيه"],
        ["29/11/2026", "الاحد", 200, "", "", "", 200, "شراء كابل"],
        ["29/11/2026", "الاحد", 200, "", "", "", 200, "شراء كابل"], // legitimate identical row #2
        ["", "", "", "", "", "", 1900, ""], // subtotal
      ],
      "احور الاسبوع الثامن": [
        ["الاسم", "saturay", "sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "اجمالى الاسبوع", "الاضافى", "سلفه", "خصم", "الباقى", "", "الاسم"],
        ["", "26/12/2026", "27/12/2026", "28/12/2026", "29/12/2026", "30/12/2026", "31/12/2026", "1/1/2027", "", "", "", "", "", "", ""],
        ["أحمد عادل", 200, "غ", 200, 200, 200, 200, "", 1000, 0, 100, "50خصم ساعتين", 950, "", "أحمد عادل"], // Excel +خصم bug!
      ],
      "العهده والميزانيه ": [
        ["الاسم", "السلفه", "التاريخ", "", "", "", "", "", "", "", "", "عهده", "التاريخ", "Column2"],
        ["كمال جاد", 500, "28/11/2026", "", "", "", "", "", "", "", "", 1500, "29/11/2026", "فاتوره شركه ابداع الغربيه"],
      ],
    });

    const result = parseAccountsWorkbookBuffer(buf, {
      defaultProjectId: "proj-1",
      existingWorkers: [
        { id: "w-1", worker_code: "W001", full_name: "احمد عادل" },
      ],
    });

    expect(result.errors).toEqual([]);
    expect(result.expenses).toHaveLength(3);
    expect(result.expenses[0].amount).toBe(1500);
    expect(result.expenses[0].flags).toContain("MISSING_VAT_MODE");
    expect(result.expenses[0].flags).toContain("MISSING_PAYMENT_SOURCE");

    // Identical legitimate rows get distinct deterministic keys & warning
    expect(result.expenses[1].idempotencyKey).not.toBe(
      result.expenses[2].idempotencyKey
    );
    expect(result.expenses[2].flags).toContain("IDENTICAL_ROW_OCCURRENCE");

    // Payroll row catches mirror table exclusion, "غ" absence, text deduction, net mismatch, and normalized worker match suggestion
    expect(result.payrollRows).toHaveLength(1);
    const pr = result.payrollRows[0];
    expect(pr.daysWorked).toBe(5);
    expect(pr.deduction).toBe(50);
    expect(pr.systemGrossEarned).toBe(950);
    expect(pr.systemNetPayable).toBe(850);
    expect(pr.flags).toContain("TEXT_IN_NUMERIC_CELL");
    expect(pr.flags).toContain("NET_PAYABLE_MISMATCH");
    expect(pr.flags).toContain("WORKER_MATCH_NEEDS_CONFIRMATION");
    expect(pr.matchedWorkerId).toBe("w-1");

    // Cross-sheet duplicate detected between Custody L-N (1500 on 29/11/2026) and Expenses
    const transfer = result.custodyRows.find((c) => c.amount === 1500);
    expect(transfer?.flags).toContain("CROSS_SHEET_DUPLICATE");
  });

  it("computes projected negative custody balances before confirmation", () => {
    const projected = computeProjectedCustodyBalances(
      [
        {
          custody_holder_id: "h-1",
          holder_code: "H01",
          full_name: "كمال جاد",
          current_balance: 300,
        },
      ],
      [
        {
          rowKind: "custody_tx",
          rowRef: "R2:A-C",
          sheetName: "العهده",
          date: "2026-11-28",
          rawDate: "28/11/2026",
          holderRawName: "كمال جاد",
          txType: "worker_advance",
          amount: 500,
          reference: "",
          projectId: "proj-1",
          badge: "ready",
          flags: [],
          idempotencyKey: "k1",
          occurrenceIndex: 0,
          selected: true,
        },
      ],
      []
    );

    expect(projected[0].projectedClosing).toBe(-200);
    expect(projected[0].isNegative).toBe(true);
  });
});
