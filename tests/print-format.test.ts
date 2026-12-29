import { describe, expect, it } from "vitest";
import {
  formatPrintDate,
  formatPrintIndex,
  formatPrintNumber,
  formatPrintSAR,
  safeEacDisplay,
} from "@/lib/print-format";

describe("lib/print-format", () => {
  it("never outputs 0, NaN, or Infinity for missing or invalid values", () => {
    expect(formatPrintSAR(null)).toBe("—");
    expect(formatPrintSAR(undefined)).toBe("—");
    expect(formatPrintSAR(Number.NaN)).toBe("—");
    expect(formatPrintSAR(Number.POSITIVE_INFINITY)).toBe("—");

    expect(formatPrintNumber(null)).toBe("—");
    expect(formatPrintNumber(Number.NaN)).toBe("—");

    expect(formatPrintIndex(null)).toBe("—");
    expect(formatPrintIndex(Number.NEGATIVE_INFINITY)).toBe("—");
    expect(formatPrintIndex(1.056)).toBe("1.06");

    expect(formatPrintDate(null)).toBe("—");
    expect(formatPrintDate("not-a-date")).toBe("—");
  });

  it("formats Gregorian dates with Latin numerals in Asia/Riyadh", () => {
    const ar = formatPrintDate("2026-12-28", "ar");
    expect(ar).toMatch(/2026/);
    expect(ar).toMatch(/12/);
    expect(ar).toMatch(/28/);
    // Ensure Latin digits, never Arabic-Indic digits
    expect(ar).not.toMatch(/[٠-٩]/);
  });

  it("computes EAC safely without division by zero", () => {
    expect(safeEacDisplay(100000, 0)).toBeNull();
    expect(safeEacDisplay(100000, null)).toBeNull();
    expect(safeEacDisplay(0, 0.9)).toBeNull();
    expect(safeEacDisplay(100000, -0.5)).toBeNull();
    expect(safeEacDisplay(100000, 0.8)).toBe(125000);
  });
});
