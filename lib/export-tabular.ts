import * as XLSX from "xlsx";
import type { Locale } from "./i18n";

export type TabularCellKind = "text" | "number" | "integer" | "date" | "boolean";

export interface TabularColumn<Row> {
  key: string;
  header: string;
  kind?: TabularCellKind;
  value: (row: Row) => string | number | boolean | null | undefined;
  /** Optional width hint in Excel characters. */
  width?: number;
}

export interface TabularSheet<Row = Record<string, unknown>> {
  name: string;
  columns: ReadonlyArray<TabularColumn<Row>>;
  rows: ReadonlyArray<Row>;
}

const FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/;
const INVALID_SHEET_CHARS_RE = /[\\/?*[\]:]/g;
const INVALID_FILENAME_CHARS_RE = /[^A-Za-z0-9_-]+/g;

/**
 * Returns today's Gregorian YYYY-MM-DD in Asia/Riyadh timezone with Latin digits.
 */
export function getRiyadhTodayIso(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const year = parts.find((p) => p.type === "year")?.value ?? "1970";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

/**
 * Normalizes a date value to Gregorian YYYY-MM-DD (or empty string if invalid/absent).
 */
export function formatExportDate(
  value: string | Date | null | undefined
): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const isoPrefix = trimmed.match(/^(\d{4}-\d{2}-\d{2})T/);
    if (isoPrefix) return isoPrefix[1];
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return trimmed;
    return getRiyadhTodayIso(parsed);
  }
  if (Number.isNaN(value.getTime())) return "";
  return getRiyadhTodayIso(value);
}

/**
 * Neutralizes spreadsheet formula injection in CSV text cells.
 * Prefix with a single quote if the text starts with =, +, -, @, \t, or \r.
 */
export function neutralizeCsvFormula(text: string): string {
  if (!text) return "";
  return FORMULA_TRIGGER_RE.test(text) ? `'${text}` : text;
}

/**
 * Sanitizes an Excel worksheet name:
 * - Strips forbidden characters: \ / ? * [ ] :
 * - Collapses whitespace & trims
 * - Strips leading/trailing single quotes (Excel restriction)
 * - Caps length to 31 characters
 */
export function sanitizeSheetName(raw: string, fallback = "Sheet1"): string {
  const cleaned = raw
    .replace(INVALID_SHEET_CHARS_RE, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^'+|'+$/g, "");

  if (!cleaned) return fallback;
  return cleaned.slice(0, 31).trim() || fallback;
}

/**
 * Builds a unique set of sanitized worksheet names (≤ 31 chars each).
 */
export function dedupeSheetNames(rawNames: ReadonlyArray<string>): string[] {
  const used = new Set<string>();
  return rawNames.map((raw, idx) => {
    const base = sanitizeSheetName(raw, `Sheet${idx + 1}`);
    if (!used.has(base)) {
      used.add(base);
      return base;
    }
    let counter = 2;
    while (counter < 1000) {
      const suffix = ` (${counter})`;
      const candidate = `${base.slice(0, Math.max(1, 31 - suffix.length))}${suffix}`;
      if (!used.has(candidate)) {
        used.add(candidate);
        return candidate;
      }
      counter += 1;
    }
    return `Sheet${idx + 1}`;
  });
}

function sanitizeFilenameSegment(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/\s+/g, "_")
    .replace(INVALID_FILENAME_CHARS_RE, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || fallback;
}

/**
 * Builds a consistent export filename:
 *   COC_<Report>_<ProjectCodeOrScope>_<YYYY-MM-DD>.<ext>
 */
export function buildExportFilename(
  report: string,
  scope: string,
  ext: "xlsx" | "csv",
  dateIso?: string
): string {
  const safeReport = sanitizeFilenameSegment(report, "Report");
  const safeScope = sanitizeFilenameSegment(scope, "All");
  const safeDate = formatExportDate(dateIso ?? new Date()) || getRiyadhTodayIso();
  return `COC_${safeReport}_${safeScope}_${safeDate}.${ext}`;
}

function roundTo2(value: number): number {
  if (value === 0) return 0;
  const sign = value < 0 ? -1 : 1;
  const shifted = Number(`${Math.abs(value)}e2`);
  return sign * Number(`${Math.round(shifted)}e-2`);
}

function escapeCsvField(raw: string): string {
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

/**
 * Serializes a single table to UTF-8 CSV with BOM (\uFEFF) and formula injection protection.
 * Numeric cells (including negative numbers) stay plain numbers with 2 decimals.
 */
export function buildCsvContent<Row>(
  columns: ReadonlyArray<TabularColumn<Row>>,
  rows: ReadonlyArray<Row>,
  locale: Locale = "ar"
): string {
  const headerLine = columns
    .map((col) => escapeCsvField(neutralizeCsvFormula(col.header)))
    .join(",");

  const dataLines = rows.map((row) =>
    columns
      .map((col) => {
        const raw = col.value(row);
        if (raw === null || raw === undefined || raw === "") {
          return "";
        }

        const kind = col.kind ?? (typeof raw === "number" ? "number" : "text");

        if (kind === "number") {
          const num = typeof raw === "number" ? raw : Number(raw);
          if (!Number.isFinite(num)) return "";
          return roundTo2(num).toFixed(2);
        }

        if (kind === "integer") {
          const num = typeof raw === "number" ? raw : Number(raw);
          if (!Number.isFinite(num)) return "";
          return String(Math.round(num));
        }

        if (kind === "date") {
          const d = formatExportDate(String(raw));
          return escapeCsvField(neutralizeCsvFormula(d));
        }

        if (kind === "boolean") {
          const label =
            locale === "ar"
              ? raw
                ? "نعم"
                : "لا"
              : raw
                ? "Yes"
                : "No";
          return escapeCsvField(label);
        }

        return escapeCsvField(neutralizeCsvFormula(String(raw)));
      })
      .join(",")
  );

  return `\uFEFF${[headerLine, ...dataLines].join("\r\n")}`;
}

/**
 * Builds a SheetJS Workbook with:
 * - RTL view when locale === "ar"
 * - Sanitized, deduplicated worksheet names (≤ 31 chars)
 * - Explicit string type (`t: "s"`, `z: "@"`) on all text/code/date cells so Excel
 *   never evaluates user text as formulas and preserves leading zeros
 * - Real numeric cells (`t: "n"`, `z: "0.00"` or `"0"`) including negatives
 */
export function buildXlsxWorkbook(
  sheets: ReadonlyArray<TabularSheet<unknown>>,
  locale: Locale = "ar"
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const safeNames = dedupeSheetNames(sheets.map((s) => s.name));

  if (locale === "ar") {
    wb.Workbook = { Views: [{ RTL: true }] };
  }

  sheets.forEach((sheet, sheetIdx) => {
    const ws: XLSX.WorkSheet = {};
    const colWidths = sheet.columns.map((col) =>
      Math.max(col.width ?? 12, Math.min(40, col.header.length + 4))
    );

    // Header row (explicit strings)
    sheet.columns.forEach((col, cIdx) => {
      const addr = XLSX.utils.encode_cell({ r: 0, c: cIdx });
      ws[addr] = {
        t: "s",
        v: col.header,
        z: "@",
      };
    });

    // Data rows
    sheet.rows.forEach((row, rIdx) => {
      const excelRow = rIdx + 1;
      sheet.columns.forEach((col, cIdx) => {
        const raw = col.value(row);
        if (raw === null || raw === undefined || raw === "") {
          return;
        }

        const addr = XLSX.utils.encode_cell({ r: excelRow, c: cIdx });
        const kind = col.kind ?? (typeof raw === "number" ? "number" : "text");

        if (kind === "number") {
          const num = typeof raw === "number" ? raw : Number(raw);
          if (!Number.isFinite(num)) return;
          ws[addr] = {
            t: "n",
            v: roundTo2(num),
            z: "0.00",
          };
          return;
        }

        if (kind === "integer") {
          const num = typeof raw === "number" ? raw : Number(raw);
          if (!Number.isFinite(num)) return;
          ws[addr] = {
            t: "n",
            v: Math.round(num),
            z: "0",
          };
          return;
        }

        if (kind === "date") {
          const dateStr = formatExportDate(String(raw));
          if (!dateStr) return;
          ws[addr] = {
            t: "s",
            v: dateStr,
            z: "@",
          };
          colWidths[cIdx] = Math.max(colWidths[cIdx], 12);
          return;
        }

        if (kind === "boolean") {
          const label =
            locale === "ar"
              ? raw
                ? "نعم"
                : "لا"
              : raw
                ? "Yes"
                : "No";
          ws[addr] = {
            t: "s",
            v: label,
            z: "@",
          };
          return;
        }

        const text = String(raw);
        ws[addr] = {
          t: "s",
          v: text,
          z: "@",
        };
        if (text.length + 2 > colWidths[cIdx]) {
          colWidths[cIdx] = Math.min(45, text.length + 2);
        }
      });
    });

    const lastCol = Math.max(0, sheet.columns.length - 1);
    const lastRow = Math.max(0, sheet.rows.length);
    ws["!ref"] = XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: lastRow, c: lastCol },
    });
    ws["!cols"] = colWidths.map((wch) => ({ wch }));
    if (locale === "ar") {
      ws["!views"] = [{ rightToLeft: true }];
    }

    XLSX.utils.book_append_sheet(wb, ws, safeNames[sheetIdx]);
  });

  return wb;
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Triggers a browser download of a UTF-8 BOM CSV file.
 */
export function downloadCsv<Row>(
  options: {
    report: string;
    scope: string;
    columns: ReadonlyArray<TabularColumn<Row>>;
    rows: ReadonlyArray<Row>;
    locale?: Locale;
    dateIso?: string;
  }
): string {
  const locale = options.locale ?? "ar";
  const filename = buildExportFilename(
    options.report,
    options.scope,
    "csv",
    options.dateIso
  );
  const csv = buildCsvContent(options.columns, options.rows, locale);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  triggerBrowserDownload(blob, filename);
  return filename;
}

/**
 * Triggers a browser download of a formatted .xlsx workbook.
 */
export function downloadXlsx(options: {
  report: string;
  scope: string;
  sheets: ReadonlyArray<TabularSheet<unknown>>;
  locale?: Locale;
  dateIso?: string;
}): string {
  const locale = options.locale ?? "ar";
  const filename = buildExportFilename(
    options.report,
    options.scope,
    "xlsx",
    options.dateIso
  );
  const wb = buildXlsxWorkbook(options.sheets, locale);
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  const blob = new Blob([out], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  triggerBrowserDownload(blob, filename);
  return filename;
}

/**
 * Helper to type-erase a typed TabularSheet<Row> when combining heterogeneous sheets in downloadXlsx.
 */
export function asWorkbookSheet<Row>(
  sheet: TabularSheet<Row>
): TabularSheet<unknown> {
  return sheet as TabularSheet<unknown>;
}
