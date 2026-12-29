import * as XLSX from "xlsx";
import type {
  ExpenseVatMode,
  FieldExpenseSubCategory,
  PaymentSource,
} from "./custodies";
import { roundHalfUp2 } from "./financial-calculations";

export const MAX_ACCOUNTS_WORKBOOK_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_ACCOUNTS_SHEET_ROWS = 5_000;

export type AccountsSheetKind = "expenses" | "payroll" | "custody" | "unknown";
export type ImportRowBadge =
  | "ready"
  | "warning"
  | "blocked"
  | "already_imported";

export interface ExistingWorkerRef {
  id: string;
  worker_code: string;
  full_name: string;
  default_daily_rate?: number;
}

export interface ExistingCustodyHolderRef {
  custody_holder_id: string;
  holder_code: string;
  full_name: string;
  current_balance: number;
}

export interface ParsedExpenseRow {
  rowKind: "field_expense";
  rowRef: string;
  sheetName: string;
  date: string | null;
  rawDate: string;
  subCategory: FieldExpenseSubCategory;
  amount: number;
  description: string;
  vatMode: ExpenseVatMode | null;
  vatPct: number;
  paymentSource: PaymentSource | null;
  holderName: string | null;
  projectId: string;
  badge: ImportRowBadge;
  flags: string[];
  idempotencyKey: string;
  occurrenceIndex: number;
  crossSheetDuplicateRef?: string;
  selected: boolean;
}

export interface ParsedPayrollRow {
  rowKind: "payroll_line";
  rowRef: string;
  sheetName: string;
  weekStart: string | null;
  weekEnd: string | null;
  workerRawName: string;
  normalizedWorkerName: string;
  matchedWorkerId: string | null;
  matchedWorkerName: string | null;
  workerMatchSource: "code" | "normalized_name_suggestion" | "none";
  attendance: Record<string, number>;
  daysWorked: number;
  baseSum: number;
  overtime: number;
  advance: number;
  deduction: number;
  fileNetPayable: number | null;
  systemGrossEarned: number;
  systemNetPayable: number;
  notes: string;
  projectId: string;
  badge: ImportRowBadge;
  flags: string[];
  idempotencyKey: string;
  occurrenceIndex: number;
  selected: boolean;
}

export interface ParsedCustodyRow {
  rowKind: "custody_tx";
  rowRef: string;
  sheetName: string;
  date: string | null;
  rawDate: string;
  holderRawName: string;
  txType: "advance_issued" | "return_to_company" | "reimbursement" | "worker_advance";
  amount: number;
  reference: string;
  projectId: string;
  badge: ImportRowBadge;
  flags: string[];
  idempotencyKey: string;
  occurrenceIndex: number;
  crossSheetDuplicateRef?: string;
  selected: boolean;
}

export interface SheetReconciliation {
  sheetName: string;
  kind: AccountsSheetKind;
  rowCount: number;
  parsedRowCount: number;
  fileTotal: number | null;
  parsedTotal: number;
  hasMismatch: boolean;
  warnings: string[];
}

export interface AccountsWorkbookParseResult {
  sheets: SheetReconciliation[];
  expenses: ParsedExpenseRow[];
  payrollRows: ParsedPayrollRow[];
  custodyRows: ParsedCustodyRow[];
  errors: string[];
}

const ARABIC_INDIC_MAP: Record<string, string> = {
  "٠": "0",
  "١": "1",
  "٢": "2",
  "٣": "3",
  "٤": "4",
  "٥": "5",
  "٦": "6",
  "٧": "7",
  "٨": "8",
  "٩": "9",
  "٫": ".",
  "٬": ",",
};

const EXCEL_ERROR_RE = /^#(REF!|VALUE!|N\/A|DIV\/0!|NAME\?|NUM!|NULL!)$/i;

/** Converts Arabic-Indic digits (٠-٩) and Arabic decimal/thousands marks to Latin. */
export function normalizeDigits(input: string): string {
  return input.replace(/[٠-٩٫٬]/g, (ch) => ARABIC_INDIC_MAP[ch] ?? ch);
}

/** Normalizes Arabic names & headers: أ/إ/آ -> ا, ة -> ه, ى -> ي, collapses spaces. */
export function normalizeArabicText(input: string): string {
  return normalizeDigits(input)
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Deterministic pure-JS hex hash for cross-browser & Node idempotency keys (no filename/row number). */
export function deterministicHashHex(input: string): string {
  // Two independent 32-bit FNV-1a lanes mixed into a stable 32-char hex digest
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const p2 = (h2 >>> 0).toString(16).padStart(8, "0");
  let h3 = (h1 ^ h2) >>> 0;
  h3 = Math.imul(h3 ^ (h3 >>> 16), 0x45d9f3b) >>> 0;
  const p3 = h3.toString(16).padStart(8, "0");
  let h4 = (h1 + h2 + input.length) >>> 0;
  h4 = Math.imul(h4 ^ (h4 >>> 13), 0xc2b2ae35) >>> 0;
  const p4 = h4.toString(16).padStart(8, "0");
  return `${p1}${p2}${p3}${p4}`;
}

export function buildRowIdempotencyKey(
  projectId: string,
  rowKind: string,
  fields: ReadonlyArray<string | number | null | undefined>,
  occurrenceIndex: number
): string {
  const canonical = [
    projectId.trim(),
    rowKind,
    ...fields.map((f) =>
      f === null || f === undefined ? "" : normalizeArabicText(String(f))
    ),
    `occ:${occurrenceIndex}`,
  ].join("|");
  return `coc_imp_${deterministicHashHex(canonical)}`;
}

export function detectSheetKind(rawName: string): AccountsSheetKind {
  const norm = normalizeArabicText(rawName);
  if (norm.includes("مصروف") || norm.includes("expense")) return "expenses";
  // Tolerates Week 8 typo "احور" alongside "اجور"
  if (
    norm.includes("اجور") ||
    norm.includes("احور") ||
    norm.includes("رواتب") ||
    norm.includes("payroll") ||
    norm.includes("wage")
  ) {
    return "payroll";
  }
  if (
    norm.includes("عهده") ||
    norm.includes("عهد") ||
    norm.includes("ميزانيه") ||
    norm.includes("custody")
  ) {
    return "custody";
  }
  return "unknown";
}

function parseNumericCell(raw: unknown): {
  value: number | null;
  hadTextNote: string | null;
  isExcelError: boolean;
} {
  if (raw === null || raw === undefined || raw === "") {
    return { value: null, hadTextNote: null, isExcelError: false };
  }
  if (typeof raw === "number") {
    return {
      value: Number.isFinite(raw) ? raw : null,
      hadTextNote: null,
      isExcelError: false,
    };
  }
  const str = normalizeDigits(String(raw)).trim();
  if (!str) return { value: null, hadTextNote: null, isExcelError: false };
  if (EXCEL_ERROR_RE.test(str)) {
    return { value: null, hadTextNote: str, isExcelError: true };
  }
  // Handle "غ" (absent in Arabic attendance sheets)
  if (normalizeArabicText(str) === "غ") {
    return { value: 0, hadTextNote: "غ", isExcelError: false };
  }
  const cleanDirect = str.replace(/,/g, "");
  if (/^-?\d+(\.\d+)?$/.test(cleanDirect)) {
    return { value: Number(cleanDirect), hadTextNote: null, isExcelError: false };
  }
  // Handle free text containing leading number (e.g. "96.25خصم 3 ساعات...")
  const leadNum = str.match(/^(-?\d+(?:\.\d+)?)\s*(.+)$/);
  if (leadNum) {
    return {
      value: Number(leadNum[1]),
      hadTextNote: leadNum[2].trim(),
      isExcelError: false,
    };
  }
  return { value: null, hadTextNote: str, isExcelError: false };
}

export function parseAccountsDate(raw: unknown): {
  iso: string | null;
  rawText: string;
  flags: string[];
} {
  if (raw === null || raw === undefined || raw === "") {
    return { iso: null, rawText: "", flags: ["MISSING_DATE"] };
  }

  // Excel serial date
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (!parsed) return { iso: null, rawText: String(raw), flags: ["INVALID_DATE"] };
    const iso = `${String(parsed.y).padStart(4, "0")}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
    const flags: string[] = [];
    if (parsed.y > 2027 || parsed.y < 2020) flags.push("SUSPICIOUS_YEAR");
    return { iso, rawText: iso, flags };
  }

  const rawText = normalizeDigits(String(raw)).trim();
  if (!rawText) return { iso: null, rawText: "", flags: ["MISSING_DATE"] };

  if (EXCEL_ERROR_RE.test(rawText)) {
    return { iso: null, rawText, flags: ["FORMULA_ERROR"] };
  }

  const isoMatch = rawText.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (y >= 1300 && y <= 1500) {
      return { iso: null, rawText, flags: ["HIJRI_DATE_FLAG"] };
    }
    const iso = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const flags: string[] = [];
    if (y > 2027 || y < 2020) flags.push("SUSPICIOUS_YEAR");
    return { iso, rawText, flags };
  }

  const slashMatch = rawText.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    const y = Number(slashMatch[3]);
    if (y >= 1300 && y <= 1500) {
      return { iso: null, rawText, flags: ["HIJRI_DATE_FLAG"] };
    }

    const flags: string[] = [];
    if (y > 2027 || y < 2020) flags.push("SUSPICIOUS_YEAR");

    // Clearly D/M/YYYY when first > 12
    if (a > 12 && b >= 1 && b <= 12) {
      const iso = `${y}-${String(b).padStart(2, "0")}-${String(a).padStart(2, "0")}`;
      return { iso, rawText, flags };
    }
    // Clearly M/D/YYYY when second > 12
    if (b > 12 && a >= 1 && a <= 12) {
      const iso = `${y}-${String(a).padStart(2, "0")}-${String(b).padStart(2, "0")}`;
      return { iso, rawText, flags };
    }
    // Ambiguous (both <= 12 and different) -> FLAG, never assume!
    if (a <= 12 && b <= 12 && a !== b) {
      return { iso: null, rawText, flags: [...flags, "AMBIGUOUS_DATE"] };
    }
    // Same day & month (e.g. 12/12/2026) -> unambiguous
    if (a === b && a >= 1 && a <= 12) {
      const iso = `${y}-${String(a).padStart(2, "0")}-${String(b).padStart(2, "0")}`;
      return { iso, rawText, flags };
    }
  }

  return { iso: null, rawText, flags: ["INVALID_DATE"] };
}

function sheetToMatrix(ws: XLSX.WorkSheet): unknown[][] {
  return XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    raw: true,
    defval: "",
    blankrows: false,
  });
}

function matchWorker(
  rawName: string,
  workers: ReadonlyArray<ExistingWorkerRef>
): {
  id: string | null;
  name: string | null;
  source: "code" | "normalized_name_suggestion" | "none";
} {
  const norm = normalizeArabicText(rawName);
  if (!norm) return { id: null, name: null, source: "none" };

  const byCode = workers.find(
    (w) => normalizeArabicText(w.worker_code) === norm
  );
  if (byCode) {
    return { id: byCode.id, name: byCode.full_name, source: "code" };
  }

  const byName = workers.find(
    (w) => normalizeArabicText(w.full_name) === norm
  );
  if (byName) {
    return {
      id: byName.id,
      name: byName.full_name,
      source: "normalized_name_suggestion",
    };
  }

  return { id: null, name: null, source: "none" };
}

function isTotalRowText(text: string): boolean {
  const norm = normalizeArabicText(text);
  return norm.includes("اجمالي") || norm.includes("مجموع") || norm === "total";
}

function assignOccurrences<T extends { idempotencyKey: string; occurrenceIndex: number; flags: string[] }>(
  items: T[],
  keyBaseFn: (item: T) => string
): void {
  const counts = new Map<string, number>();
  for (const item of items) {
    const base = keyBaseFn(item);
    const idx = counts.get(base) ?? 0;
    counts.set(base, idx + 1);
    item.occurrenceIndex = idx;
    item.idempotencyKey = `coc_imp_${deterministicHashHex(`${base}|occ:${idx}`)}`;
    if (idx > 0 && !item.flags.includes("IDENTICAL_ROW_OCCURRENCE")) {
      item.flags.push("IDENTICAL_ROW_OCCURRENCE");
    }
  }
}

export function computeProjectedCustodyBalances(
  holders: ReadonlyArray<ExistingCustodyHolderRef>,
  custodyRows: ReadonlyArray<ParsedCustodyRow>,
  expenseRows: ReadonlyArray<ParsedExpenseRow>
): Array<{
  holderName: string;
  holderId: string | null;
  currentBalance: number;
  projectedDelta: number;
  projectedClosing: number;
  isNegative: boolean;
}> {
  const map = new Map<
    string,
    {
      holderName: string;
      holderId: string | null;
      currentBalance: number;
      projectedDelta: number;
    }
  >();

  for (const h of holders) {
    const key = normalizeArabicText(h.full_name);
    map.set(key, {
      holderName: h.full_name,
      holderId: h.custody_holder_id,
      currentBalance: h.current_balance,
      projectedDelta: 0,
    });
  }

  for (const row of custodyRows) {
    if (!row.selected || row.badge === "blocked") continue;
    const key = normalizeArabicText(row.holderRawName);
    if (!key) continue;
    const existing = map.get(key) ?? {
      holderName: row.holderRawName,
      holderId: null,
      currentBalance: 0,
      projectedDelta: 0,
    };
    const signed =
      row.txType === "advance_issued" || row.txType === "reimbursement"
        ? row.amount
        : -row.amount;
    existing.projectedDelta += signed;
    map.set(key, existing);
  }

  for (const row of expenseRows) {
    if (
      !row.selected ||
      row.badge === "blocked" ||
      row.paymentSource !== "employee_custody" ||
      !row.holderName
    ) {
      continue;
    }
    const key = normalizeArabicText(row.holderName);
    const existing = map.get(key) ?? {
      holderName: row.holderName,
      holderId: null,
      currentBalance: 0,
      projectedDelta: 0,
    };
    existing.projectedDelta -= row.amount;
    map.set(key, existing);
  }

  return Array.from(map.values()).map((entry) => {
    const projectedClosing = roundHalfUp2(
      entry.currentBalance + entry.projectedDelta
    );
    return {
      ...entry,
      projectedDelta: roundHalfUp2(entry.projectedDelta),
      projectedClosing,
      isNegative: projectedClosing < 0,
    };
  });
}

/**
 * Pure parser for site accounts `.xlsx` workbooks (`حسابات مكه.xlsx` pattern).
 * Zero AI calls, zero server-only dependencies.
 */
export function parseAccountsWorkbookBuffer(
  buffer: ArrayBuffer | Uint8Array,
  options: {
    defaultProjectId: string;
    fileSizeBytes?: number;
    existingWorkers?: ReadonlyArray<ExistingWorkerRef>;
    alreadyImportedKeys?: ReadonlySet<string>;
  }
): AccountsWorkbookParseResult {
  const byteLength =
    options.fileSizeBytes ??
    (buffer instanceof Uint8Array ? buffer.byteLength : buffer.byteLength);

  if (byteLength > MAX_ACCOUNTS_WORKBOOK_BYTES) {
    return {
      sheets: [],
      expenses: [],
      payrollRows: [],
      custodyRows: [],
      errors: ["FILE_TOO_LARGE"],
    };
  }

  const wb = XLSX.read(buffer, { type: "array", cellFormula: false });
  const workers = options.existingWorkers ?? [];
  const existingKeys = options.alreadyImportedKeys ?? new Set<string>();
  const projectId = options.defaultProjectId;

  const sheets: SheetReconciliation[] = [];
  const expenses: ParsedExpenseRow[] = [];
  const payrollRows: ParsedPayrollRow[] = [];
  const custodyRows: ParsedCustodyRow[] = [];
  const errors: string[] = [];

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const matrix = sheetToMatrix(ws);
    if (matrix.length > MAX_ACCOUNTS_SHEET_ROWS) {
      errors.push(`SHEET_ROW_LIMIT:${sheetName}`);
      continue;
    }

    const kind = detectSheetKind(sheetName);
    const warnings: string[] = [];
    let fileTotal: number | null = null;
    let parsedTotal = 0;
    let parsedRowCount = 0;

    if (kind === "expenses") {
      // Find header row matching التاريخ / مشتريات
      let headerIdx = matrix.findIndex((row) =>
        row.some((c) => {
          const n = normalizeArabicText(String(c ?? ""));
          return n.includes("تاريخ") || n.includes("مشتريات");
        })
      );
      if (headerIdx < 0) headerIdx = 0;
      const header = matrix[headerIdx] ?? [];
      const findCol = (matcher: (norm: string) => boolean) =>
        header.findIndex((c) => matcher(normalizeArabicText(String(c ?? ""))));

      const dateCol = Math.max(0, findCol((n) => n.includes("تاريخ")));
      const purchCol = findCol((n) => n.includes("مشتريات"));
      const transCol = findCol((n) => n.includes("تنقلات") || n.includes("مواصلات"));
      const fuelCol = findCol((n) => n.includes("محروقات") || n.includes("وقود"));
      const houseCol = findCol((n) => n.includes("سكن"));
      const totalCol = findCol((n) => n.includes("اجمالي"));
      const descCol = findCol((n) => n.includes("column8") || n.includes("بيان") || n.includes("ملاحظ"));

      const catCols: Array<{ col: number; cat: FieldExpenseSubCategory }> = [];
      if (purchCol >= 0) catCols.push({ col: purchCol, cat: "purchases" });
      if (transCol >= 0) catCols.push({ col: transCol, cat: "transport" });
      if (fuelCol >= 0) catCols.push({ col: fuelCol, cat: "fuel" });
      if (houseCol >= 0) catCols.push({ col: houseCol, cat: "housing" });

      for (let r = headerIdx + 1; r < matrix.length; r += 1) {
        const row = matrix[r] ?? [];
        const rawDateCell = row[dateCol];
        const descText = descCol >= 0 ? String(row[descCol] ?? "").trim() : "";

        // Detect subtotal / grand total row
        const rowJoined = row.map((c) => String(c ?? "")).join(" ");
        if (!String(rawDateCell ?? "").trim() && totalCol >= 0) {
          const tot = parseNumericCell(row[totalCol]);
          if (tot.value !== null && tot.value > 0) {
            fileTotal = roundHalfUp2(tot.value);
          }
          continue;
        }
        if (isTotalRowText(rowJoined)) {
          if (totalCol >= 0) {
            const tot = parseNumericCell(row[totalCol]);
            if (tot.value !== null && tot.value > 0) fileTotal = roundHalfUp2(tot.value);
          }
          continue;
        }

        const dateRes = parseAccountsDate(rawDateCell);

        for (const { col, cat } of catCols) {
          const num = parseNumericCell(row[col]);
          if (num.value === null && !num.isExcelError) continue;
          if (num.value === 0) continue;

          const flags = [...dateRes.flags, "MISSING_VAT_MODE", "MISSING_PAYMENT_SOURCE"];
          if (num.isExcelError) flags.push("FORMULA_ERROR");
          if (num.value !== null && num.value < 0) flags.push("NEGATIVE_AMOUNT");
          if (num.hadTextNote) flags.push("TEXT_IN_NUMERIC_CELL");

          const amount = num.value !== null ? roundHalfUp2(num.value) : 0;
          parsedTotal += amount;
          parsedRowCount += 1;

          const badge: ImportRowBadge = flags.some((f) =>
            ["FORMULA_ERROR", "NEGATIVE_AMOUNT", "INVALID_DATE", "HIJRI_DATE_FLAG"].includes(f)
          )
            ? "blocked"
            : "warning";

          expenses.push({
            rowKind: "field_expense",
            rowRef: `R${r + 1}:${cat}`,
            sheetName,
            date: dateRes.iso,
            rawDate: dateRes.rawText,
            subCategory: cat,
            amount,
            description: descText || `${cat} (${dateRes.rawText})`,
            vatMode: null,
            vatPct: 0,
            paymentSource: null,
            holderName: null,
            projectId,
            badge,
            flags,
            idempotencyKey: "",
            occurrenceIndex: 0,
            selected: badge !== "blocked",
          });
        }
      }
    } else if (kind === "payroll") {
      // Detect left-hand header row containing saturday / saturay
      const headerIdx = matrix.findIndex((row) =>
        row.some((c) => {
          const n = normalizeArabicText(String(c ?? ""));
          return n.includes("satur") || n.includes("friday") || n.includes("الاسم") || n.includes("الاسماء");
        })
      );
      if (headerIdx < 0) {
        warnings.push("PAYROLL_HEADER_NOT_FOUND");
      } else {
        const header = matrix[headerIdx] ?? [];
        const dateRow = matrix[headerIdx + 1] ?? [];
        // Left-hand block ends at the first "الباقي" / "الاجمالي" column
        let blockEnd = header.length;
        const nameCol = 0;
        let grossCol = -1;
        let otCol = -1;
        let advCol = -1;
        let dedCol = -1;
        let netCol = -1;
        const dayCols: Array<{ col: number; key: string }> = [];

        for (let c = 1; c < header.length; c += 1) {
          const h1 = normalizeArabicText(String(header[c] ?? ""));
          const h2 = normalizeArabicText(String(dateRow[c] ?? ""));
          const h = `${h1} ${h2}`;
          // Stop before the duplicated right-hand mirror table
          if (c > 4 && (h1.includes("الاسم") || h1.includes("الاسماء") || h1 === "column1")) {
            blockEnd = c;
            break;
          }
          if (h1.includes("satur")) dayCols.push({ col: c, key: "sat" });
          else if (h1.includes("sunday")) dayCols.push({ col: c, key: "sun" });
          else if (h1.includes("monday")) dayCols.push({ col: c, key: "mon" });
          else if (h1.includes("tuesday")) dayCols.push({ col: c, key: "tue" });
          else if (h1.includes("wednesday")) dayCols.push({ col: c, key: "wed" });
          else if (h1.includes("thursday")) dayCols.push({ col: c, key: "thu" });
          else if (h1.includes("friday")) dayCols.push({ col: c, key: "fri" });
          else if (h.includes("اجمالي الاسبوع")) grossCol = c;
          else if (h.includes("الاضافي") || h.includes("اضافي")) otCol = c;
          else if (h.includes("سلفه") || h.includes("سلف")) advCol = c;
          else if (h.includes("خصم")) dedCol = c;
          else if (h.includes("الباقي") || (grossCol >= 0 && h.includes("الاجمالي"))) netCol = c;
        }

        // Parse week start/end from date row
        const headerDates = dayCols
          .map((d) => parseAccountsDate(dateRow[d.col]))
          .filter((d) => d.rawText !== "");
        const headerSuspicious = headerDates.some((d) =>
          d.flags.includes("SUSPICIOUS_YEAR")
        );
        if (headerSuspicious) warnings.push("SUSPICIOUS_WEEK_HEADER_YEAR");

        const weekStart = headerDates.find((d) => d.iso)?.iso ?? null;
        const weekEnd =
          [...headerDates].reverse().find((d) => d.iso)?.iso ?? null;

        for (let r = headerIdx + 2; r < Math.min(matrix.length, matrix.length); r += 1) {
          const row = matrix[r] ?? [];
          const rawName = String(row[nameCol] ?? "").trim();
          const rowLabel = row
            .slice(0, blockEnd)
            .map((c) => String(c ?? ""))
            .join(" ");

          if (!rawName) {
            if (netCol >= 0) {
              const tot = parseNumericCell(row[netCol]);
              if (tot.value !== null && tot.value > 0 && isTotalRowText(rowLabel)) {
                fileTotal = roundHalfUp2(tot.value);
              }
            }
            continue;
          }
          if (isTotalRowText(rawName)) {
            if (netCol >= 0) {
              const tot = parseNumericCell(row[netCol]);
              if (tot.value !== null && tot.value > 0) fileTotal = roundHalfUp2(tot.value);
            }
            continue;
          }

          const attendance: Record<string, number> = {};
          let daysWorked = 0;
          let baseSum = 0;
          const flags: string[] = [];
          if (headerSuspicious) flags.push("SUSPICIOUS_YEAR");

          for (const dc of dayCols) {
            const parsed = parseNumericCell(row[dc.col]);
            if (parsed.isExcelError) {
              flags.push("FORMULA_ERROR");
            } else if (parsed.value !== null && parsed.value > 0) {
              attendance[dc.key] = roundHalfUp2(parsed.value);
              baseSum += parsed.value;
              daysWorked += 1;
            }
          }

          const ot = otCol >= 0 ? parseNumericCell(row[otCol]) : { value: 0, hadTextNote: null, isExcelError: false };
          const adv = advCol >= 0 ? parseNumericCell(row[advCol]) : { value: 0, hadTextNote: null, isExcelError: false };
          const ded = dedCol >= 0 ? parseNumericCell(row[dedCol]) : { value: 0, hadTextNote: null, isExcelError: false };
          const netCell = netCol >= 0 ? parseNumericCell(row[netCol]) : { value: null, hadTextNote: null, isExcelError: false };

          if (ot.isExcelError || adv.isExcelError || ded.isExcelError || netCell.isExcelError) {
            flags.push("FORMULA_ERROR");
          }
          if (ded.hadTextNote) flags.push("TEXT_IN_NUMERIC_CELL");

          const overtime = roundHalfUp2(Math.max(0, ot.value ?? 0));
          const advance = roundHalfUp2(Math.max(0, adv.value ?? 0));
          const deduction = roundHalfUp2(Math.max(0, ded.value ?? 0));
          baseSum = roundHalfUp2(baseSum);

          if (baseSum === 0 && overtime === 0 && advance === 0 && deduction === 0) {
            continue; // Skip completely empty/inactive worker rows
          }

          const systemGrossEarned = roundHalfUp2(baseSum + overtime - deduction);
          const systemNetPayable = roundHalfUp2(systemGrossEarned - advance);

          if (advance > systemGrossEarned) flags.push("ADVANCE_EXCEEDS_GROSS");
          if (systemGrossEarned < 0) flags.push("NEGATIVE_GROSS");

          const fileNetPayable =
            netCell.value !== null ? roundHalfUp2(netCell.value) : null;
          if (
            fileNetPayable !== null &&
            Math.abs(fileNetPayable - systemNetPayable) > 1.0
          ) {
            flags.push("NET_PAYABLE_MISMATCH");
          }

          const match = matchWorker(rawName, workers);
          if (match.source === "normalized_name_suggestion") {
            flags.push("WORKER_MATCH_NEEDS_CONFIRMATION");
          } else if (match.source === "none") {
            flags.push("UNMATCHED_WORKER");
          }

          parsedTotal += systemNetPayable;
          parsedRowCount += 1;

          const badge: ImportRowBadge = flags.some((f) =>
            ["FORMULA_ERROR", "NEGATIVE_GROSS"].includes(f)
          )
            ? "blocked"
            : flags.length > 0
              ? "warning"
              : "ready";

          payrollRows.push({
            rowKind: "payroll_line",
            rowRef: `R${r + 1}`,
            sheetName,
            weekStart,
            weekEnd,
            workerRawName: rawName,
            normalizedWorkerName: normalizeArabicText(rawName),
            matchedWorkerId: match.id,
            matchedWorkerName: match.name,
            workerMatchSource: match.source,
            attendance,
            daysWorked,
            baseSum,
            overtime,
            advance,
            deduction,
            fileNetPayable,
            systemGrossEarned,
            systemNetPayable,
            notes: ded.hadTextNote ?? "",
            projectId,
            badge,
            flags,
            idempotencyKey: "",
            occurrenceIndex: 0,
            selected: badge !== "blocked",
          });
        }
      }
    } else if (kind === "custody") {
      // Parse side block A:C (worker advances) and L:N (custody transfers)
      for (let r = 1; r < matrix.length; r += 1) {
        const row = matrix[r] ?? [];
        const holder = String(row[0] ?? "").trim();
        const advAmt = parseNumericCell(row[1]);
        const advDate = parseAccountsDate(row[2]);

        if (holder && advAmt.value !== null && advAmt.value > 0 && !isTotalRowText(holder)) {
          const flags = [...advDate.flags];
          if (advAmt.isExcelError) flags.push("FORMULA_ERROR");
          parsedTotal += roundHalfUp2(advAmt.value);
          parsedRowCount += 1;
          custodyRows.push({
            rowKind: "custody_tx",
            rowRef: `R${r + 1}:A-C`,
            sheetName,
            date: advDate.iso,
            rawDate: advDate.rawText,
            holderRawName: holder,
            txType: "worker_advance",
            amount: roundHalfUp2(advAmt.value),
            reference: "",
            projectId,
            badge: flags.some((f) => ["FORMULA_ERROR", "INVALID_DATE"].includes(f))
              ? "blocked"
              : flags.length > 0
                ? "warning"
                : "ready",
            flags,
            idempotencyKey: "",
            occurrenceIndex: 0,
            selected: !flags.some((f) => ["FORMULA_ERROR", "INVALID_DATE"].includes(f)),
          });
        }

        // Right block: column L (11) amount, M (12) date, N (13) note
        if (row.length >= 12) {
          const txAmt = parseNumericCell(row[11]);
          const txDate = parseAccountsDate(row[12]);
          const txRef = String(row[13] ?? "").trim();
          const labelCol = String(row[9] ?? "").trim();

          if (txAmt.value !== null && txAmt.value > 0 && !isTotalRowText(labelCol)) {
            const flags = [...txDate.flags];
            if (txAmt.isExcelError) flags.push("FORMULA_ERROR");
            parsedTotal += roundHalfUp2(txAmt.value);
            parsedRowCount += 1;
            custodyRows.push({
              rowKind: "custody_tx",
              rowRef: `R${r + 1}:L-N`,
              sheetName,
              date: txDate.iso,
              rawDate: txDate.rawText,
              holderRawName: txRef || "عهده عامه",
              txType: "advance_issued",
              amount: roundHalfUp2(txAmt.value),
              reference: txRef,
              projectId,
              badge: flags.some((f) => ["FORMULA_ERROR", "INVALID_DATE"].includes(f))
                ? "blocked"
                : flags.length > 0
                  ? "warning"
                  : "ready",
              flags,
              idempotencyKey: "",
              occurrenceIndex: 0,
              selected: !flags.some((f) => ["FORMULA_ERROR", "INVALID_DATE"].includes(f)),
            });
          }
        }
      }
    }

    parsedTotal = roundHalfUp2(parsedTotal);
    const hasMismatch =
      fileTotal !== null && Math.abs(fileTotal - parsedTotal) > 1.0;

    sheets.push({
      sheetName,
      kind,
      rowCount: matrix.length,
      parsedRowCount,
      fileTotal,
      parsedTotal,
      hasMismatch,
      warnings,
    });
  }

  // Assign deterministic occurrence-aware idempotency keys (never filename or row number)
  assignOccurrences(
    expenses,
    (e) =>
      `${e.projectId}|field_expense|${e.date ?? e.rawDate}|${e.subCategory}|${e.amount.toFixed(2)}|${normalizeArabicText(e.description)}`
  );
  assignOccurrences(
    payrollRows,
    (p) =>
      `${p.projectId}|payroll_line|${p.weekStart ?? ""}|${p.normalizedWorkerName}|${p.systemNetPayable.toFixed(2)}`
  );
  assignOccurrences(
    custodyRows,
    (c) =>
      `${c.projectId}|custody_tx|${c.date ?? c.rawDate}|${c.txType}|${normalizeArabicText(c.holderRawName)}|${c.amount.toFixed(2)}|${normalizeArabicText(c.reference)}`
  );

  // Mark already-imported rows
  for (const r of [...expenses, ...payrollRows, ...custodyRows]) {
    if (existingKeys.has(r.idempotencyKey)) {
      r.badge = "already_imported";
      r.selected = false;
    }
  }

  // Cross-sheet duplicate detection: custody transfers overlapping expenses (amount + date)
  for (const c of custodyRows) {
    const expMatch = expenses.find(
      (e) =>
        Math.abs(e.amount - c.amount) < 0.05 &&
        ((e.date && c.date && e.date === c.date) ||
          (e.description && c.reference && e.description.includes(c.reference.slice(0, 10))))
    );
    if (expMatch) {
      const ref = `${expMatch.sheetName}:${expMatch.rowRef}`;
      c.crossSheetDuplicateRef = ref;
      if (!c.flags.includes("CROSS_SHEET_DUPLICATE")) {
        c.flags.push("CROSS_SHEET_DUPLICATE");
      }
      if (c.badge === "ready") c.badge = "warning";
    }
  }

  return { sheets, expenses, payrollRows, custodyRows, errors };
}
