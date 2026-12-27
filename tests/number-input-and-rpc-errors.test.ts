import { describe, expect, it } from "vitest";
import {
  normalizeNumericString,
  parseNonNegativeNumber,
} from "../lib/number-input";
import { mapRpcErrorToArabic } from "../lib/rpc-errors";

describe("normalizeNumericString", () => {
  it("normalizes Arabic-Indic digits (٠-٩) and Arabic decimal separator (٫)", () => {
    expect(normalizeNumericString("١٢٣٤٥٫٦٧")).toBe("12345.67");
    expect(normalizeNumericString("٠")).toBe("0");
    expect(normalizeNumericString("٩٨٧٬٦٥٤٫٣٢")).toBe("987654.32");
  });

  it("normalizes Eastern Arabic-Indic digits (۰-۹)", () => {
    expect(normalizeNumericString("۱۲۳۴۵.۶۷")).toBe("12345.67");
  });

  it("strips ASCII commas, spaces, and underscores", () => {
    expect(normalizeNumericString(" 1,250,000.50 ")).toBe("1250000.50");
    expect(normalizeNumericString("1_000")).toBe("1000");
  });

  it("normalizes Unicode minus to ASCII hyphen", () => {
    expect(normalizeNumericString("−٥٠")).toBe("-50");
  });
});

describe("parseNonNegativeNumber", () => {
  it("parses valid Arabic-Indic and ASCII numbers", () => {
    expect(
      parseNonNegativeNumber("٢٥٠٠٠٠٫٥٠", { fieldLabel: "الدفعة المقدمة" })
    ).toEqual({ ok: true, value: 250000.5 });

    expect(
      parseNonNegativeNumber("0", { fieldLabel: "الدفعة المقدمة" })
    ).toEqual({ ok: true, value: 0 });
  });

  it("handles empty string according to allowEmptyAsZero", () => {
    expect(
      parseNonNegativeNumber("", {
        fieldLabel: "الدفعة المقدمة",
        allowEmptyAsZero: true,
      })
    ).toEqual({ ok: true, value: 0 });

    const res = parseNonNegativeNumber("", {
      fieldLabel: "الدفعة المقدمة",
      allowEmptyAsZero: false,
    });
    expect(res.ok).toBe(false);
  });

  it("rejects negative numbers (ASCII and Arabic-Indic)", () => {
    const asciiNeg = parseNonNegativeNumber("-100", {
      fieldLabel: "الدفعة المقدمة",
    });
    expect(asciiNeg.ok).toBe(false);
    if (!asciiNeg.ok) {
      expect(asciiNeg.error).toContain("سالبة");
    }

    const arabicNeg = parseNonNegativeNumber("-٥٠", {
      fieldLabel: "الدفعة المقدمة",
    });
    expect(arabicNeg.ok).toBe(false);
  });

  it("rejects non-numeric strings, NaN, and Infinity", () => {
    expect(
      parseNonNegativeNumber("abc", { fieldLabel: "المبلغ" }).ok
    ).toBe(false);
    expect(
      parseNonNegativeNumber("12.34.56", { fieldLabel: "المبلغ" }).ok
    ).toBe(false);
    expect(
      parseNonNegativeNumber(Number.NaN, { fieldLabel: "المبلغ" }).ok
    ).toBe(false);
    expect(
      parseNonNegativeNumber(Number.POSITIVE_INFINITY, {
        fieldLabel: "المبلغ",
      }).ok
    ).toBe(false);
  });

  it("enforces max, integer, and strictlyPositive constraints", () => {
    expect(
      parseNonNegativeNumber("105", { fieldLabel: "النسبة", max: 100 }).ok
    ).toBe(false);
    expect(
      parseNonNegativeNumber("12.5", { fieldLabel: "الأيام", integer: true }).ok
    ).toBe(false);
    expect(
      parseNonNegativeNumber("0", {
        fieldLabel: "الكمية",
        strictlyPositive: true,
      }).ok
    ).toBe(false);
  });
});

describe("mapRpcErrorToArabic", () => {
  it("extracts structured Arabic messages for known RPC error codes", () => {
    expect(
      mapRpcErrorToArabic({
        message:
          "DUPLICATE_CLIENT_VAT: الرقم الضريبي (300000000000003) مسجل لعميل موجود؛ استخدم معرف العميل الموجود بدلاً من ذلك",
        code: "23505",
      })
    ).toBe(
      "الرقم الضريبي (300000000000003) مسجل لعميل موجود؛ استخدم معرف العميل الموجود بدلاً من ذلك"
    );

    expect(
      mapRpcErrorToArabic({
        message: "FORBIDDEN: غير مصرح لك بتنفيذ هذا الإجراء",
        code: "42501",
      })
    ).toBe("غير مصرح لك بتنفيذ هذا الإجراء");
  });

  it("maps duplicate project_code constraint cleanly", () => {
    expect(
      mapRpcErrorToArabic({
        message:
          'duplicate key value violates unique constraint "projects_project_code_key"',
        code: "23505",
      })
    ).toContain("كود المشروع مستخدم بالفعل");
  });

  it("maps 42501 permission denied without leaking raw SQL", () => {
    expect(
      mapRpcErrorToArabic({
        message: "permission denied for function create_project_with_client",
        code: "42501",
      })
    ).toBe("غير مصرح لك بتنفيذ هذا الإجراء.");
  });

  it("returns safe fallback for unknown errors", () => {
    expect(mapRpcErrorToArabic({ message: "unexpected internal error" })).toBe(
      "تعذر إتمام العملية حالياً. يرجى مراجعة البيانات والمحاولة مرة أخرى."
    );
  });
});
