import * as XLSX from "xlsx";
import type {
  BoqDiscipline,
  BoqImportItemPayload,
  BoqMeasurementType,
  MepSpecialty,
} from "./types";

export const BOQ_DISCIPLINES: readonly BoqDiscipline[] = [
  "electrical",
  "mechanical",
  "plumbing",
  "fire_fighting",
  "low_current",
  "civil",
  "finishing",
  "general",
] as const;

export const BOQ_DISCIPLINE_LABELS_AR: Record<BoqDiscipline, string> = {
  electrical: "كهرباء",
  mechanical: "ميكانيكا / تكييف",
  plumbing: "سباكة وصرف",
  fire_fighting: "مكافحة حريق",
  low_current: "تيار خفيف",
  civil: "مدني وإنشائي",
  finishing: "تشطيبات ومعماري",
  general: "عام",
};

/**
 * Phase 0 approved discipline -> specialty mapping:
 * - electrical -> electrical
 * - mechanical, plumbing, fire_fighting -> mechanical
 * - low_current -> low_current
 * - civil, finishing, general -> other
 */
export function mapDisciplineToSpecialty(
  discipline: BoqDiscipline
): MepSpecialty {
  switch (discipline) {
    case "electrical":
      return "electrical";
    case "mechanical":
    case "plumbing":
    case "fire_fighting":
      return "mechanical";
    case "low_current":
      return "low_current";
    case "civil":
    case "finishing":
    case "general":
      return "other";
  }
}

export function isBoqDiscipline(value: unknown): value is BoqDiscipline {
  return (
    typeof value === "string" &&
    (BOQ_DISCIPLINES as readonly string[]).includes(value)
  );
}

/**
 * Normalizes multi-line BOQ description text while preserving meaningful line breaks.
 */
export function normalizeBoqDescription(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t\u00A0]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n")
    .trim();
}

/**
 * Phase 0 rule: title = first line of normalized description, max 160 characters.
 */
export function deriveBoqTitle(description: string): string {
  const normalized = normalizeBoqDescription(description);
  if (!normalized) return "";
  const firstLine = normalized.split("\n")[0] ?? "";
  return firstLine.slice(0, 160).trim();
}

const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const EASTERN_ARABIC_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

export function normalizeNumericText(raw: string): string {
  let out = "";
  for (const ch of raw) {
    const idx1 = ARABIC_INDIC_DIGITS.indexOf(ch);
    if (idx1 !== -1) {
      out += String(idx1);
      continue;
    }
    const idx2 = EASTERN_ARABIC_DIGITS.indexOf(ch);
    if (idx2 !== -1) {
      out += String(idx2);
      continue;
    }
    if (ch === "٬") {
      continue;
    }
    if (ch === "٫") {
      out += ".";
      continue;
    }
    out += ch;
  }
  return out;
}

export function parseBoqNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string") {
    return null;
  }
  const normalized = normalizeNumericText(value)
    .replace(/SAR|SR|USD|AED|ر\.?\s*س\.?|ريال/gi, "")
    .replace(/,/g, "")
    .replace(/\s+/g, "")
    .trim();

  if (!normalized || normalized === "-" || normalized === "—") {
    return null;
  }

  // Handle accounting negatives like (125.50)
  const accountingMatch = /^\(([\d.]+)\)$/.exec(normalized);
  const candidate = accountingMatch ? `-${accountingMatch[1]}` : normalized;

  if (!/^-?\d+(\.\d+)?$/.test(candidate)) {
    return null;
  }

  const num = Number(candidate);
  return Number.isFinite(num) ? num : null;
}

export function detectMeasurementType(unit: string): BoqMeasurementType {
  const clean = unit.trim().toLowerCase().replace(/\./g, "");
  if (
    clean === "ls" ||
    clean === "lump sum" ||
    clean === "lumpsum" ||
    clean === "l/s" ||
    clean === "مقطوعية" ||
    clean === "مقطوع" ||
    clean === "جملة"
  ) {
    return "lump_sum";
  }
  return "quantity";
}

export function inferDisciplineFromText(
  explicitValue: string | null | undefined,
  sheetName: string,
  sectionContext: string | null,
  description: string
): BoqDiscipline {
  const candidates = [
    explicitValue ?? "",
    sheetName,
    sectionContext ?? "",
    description.slice(0, 240),
  ];

  for (const raw of candidates) {
    const text = raw.trim().toLowerCase();
    if (!text) continue;

    if (isBoqDiscipline(text)) {
      return text;
    }

    if (
      /fire[\s_-]*fight|firefighting|sprinkler|hydrant|fm200|مكافحة\s*حريق|إطفاء|اطفاء|حريق/i.test(
        text
      )
    ) {
      return "fire_fighting";
    }
    if (
      /low[\s_-]*current|cctv|bms|data|telecom|ict|access\s*control|fire\s*alarm|public\s*address|تيار\s*خفيف|كاميرات|شبكات|إنذار|انذار/i.test(
        text
      )
    ) {
      return "low_current";
    }
    if (
      /plumb|sanitary|drainage|water\s*supply|sewage|سباكة|صرف|تغذية\s*مياه|صحي/i.test(
        text
      )
    ) {
      return "plumbing";
    }
    if (
      /elec|power|lighting|switchgear|panel|cable|transformer|generator|كهرب|إنارة|انارة|لوح|كابل|مولد/i.test(
        text
      )
    ) {
      return "electrical";
    }
    if (
      /mech|hvac|chiller|duct|ahu|fcu|ventilation|air\s*conditioning|ميكانيك|تكييف|تهوية|تبريد/i.test(
        text
      )
    ) {
      return "mechanical";
    }
    if (
      /finish|arch|paint|tile|gypsum|door|window|facade|تشطيب|معماري|دهان|بلاط|جبس|أبواب/i.test(
        text
      )
    ) {
      return "finishing";
    }
    if (
      /civil|struct|concrete|excavat|steel|rebar|foundation|مدني|إنشائي|انشائي|خرسان|حفر|حديد/i.test(
        text
      )
    ) {
      return "civil";
    }
  }

  return "general";
}

export type BoqExcludedReason =
  | "blank"
  | "section_header"
  | "summary_row"
  | "repeated_header"
  | "summary_sheet";

export interface BoqExcludedRowInfo {
  sheetName: string;
  rowNumber: number;
  reason: BoqExcludedReason;
  preview: string;
}

export interface ParsedBoqRow {
  rowKey: string;
  sheetName: string;
  rowNumber: number;
  item_code: string;
  title: string;
  description: string;
  unit: string;
  contract_qty: number | null;
  contract_unit_price: number | null;
  discipline: BoqDiscipline;
  specialty: MepSpecialty;
  measurement_type: BoqMeasurementType;
  is_zero_qty: boolean;
  section_code: string | null;
  approved_manufacturers: string | null;
  computedTotal: number | null;
  errors: string[];
  warnings: string[];
  excludedByUser: boolean;
}

export interface BoqWorkbookParseResult {
  sheets: string[];
  skippedSheets: string[];
  rows: ParsedBoqRow[];
  excludedRows: BoqExcludedRowInfo[];
  autoExcludedCount: number;
}

interface ColumnMap {
  itemCode: number;
  description: number;
  unit: number;
  qty: number;
  unitPrice: number;
  total: number;
  discipline: number;
  sectionCode: number;
  manufacturers: number;
}

const SUMMARY_SHEET_PATTERN =
  /^(summary|grand\s*summary|cover|index|contents|notes|ملخص|الإجمالي|غلاف|فهرس|ملاحظات)$/i;

const SUMMARY_ROW_PATTERN =
  /\b(sub[\s-]*total|grand\s*total|total\s*carried|carried\s*forward|brought\s*forward|page\s*total|section\s*total|total\s*amount|total\s*cost|total\s*price|^total$)\b|(إجمالي|اجمالي|المجموع|مجموع|ما\s*قبله|ما\s*بعده|ترحيل)/i;

function normalizeHeaderCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/\r?\n/g, " ")
    .replace(/[_\-/\\()[\]:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function matchHeaderColumns(row: unknown[]): ColumnMap | null {
  const map: ColumnMap = {
    itemCode: -1,
    description: -1,
    unit: -1,
    qty: -1,
    unitPrice: -1,
    total: -1,
    discipline: -1,
    sectionCode: -1,
    manufacturers: -1,
  };

  for (let col = 0; col < row.length; col++) {
    const cell = normalizeHeaderCell(row[col]);
    if (!cell) continue;

    if (
      map.itemCode === -1 &&
      /^(item|item\s*no|item\s*code|item\s*#|code|ref|boq\s*code|sr\s*no|no|رقم\s*البند|كود\s*البند|رمز\s*البند|البند|الرقم|م)$/.test(
        cell
      )
    ) {
      map.itemCode = col;
      continue;
    }

    if (
      map.description === -1 &&
      /(description|item\s*title|scope|specification|work\s*item|الوصف|وصف\s*البند|بيان\s*الأعمال|بيان\s*الاعمال|البيان|التفاصيل)/.test(
        cell
      )
    ) {
      map.description = col;
      continue;
    }

    if (
      map.unit === -1 &&
      /^(unit|uom|units|الوحدة|وحدة\s*القياس|وحدة)$/.test(cell)
    ) {
      map.unit = col;
      continue;
    }

    if (
      map.qty === -1 &&
      /(^qty$|^quantity$|contract\s*qty|contract\s*quantity|est\s*qty|الكمية|كمية\s*العقد|الكميه|كمية)/.test(
        cell
      )
    ) {
      map.qty = col;
      continue;
    }

    if (
      map.unitPrice === -1 &&
      /(unit\s*price|unit\s*rate|^rate$|^price$|contract\s*rate|contract\s*unit\s*price|سعر\s*الوحدة|السعر\s*الإفرادي|السعر\s*الافرادي|الفئة|الفئه|^السعر$)/.test(
        cell
      )
    ) {
      map.unitPrice = col;
      continue;
    }

    if (
      map.total === -1 &&
      /(^total$|total\s*price|total\s*amount|^amount$|contract\s*total|الإجمالي|الاجمالي|المجموع|القيمة\s*الإجمالية)/.test(
        cell
      )
    ) {
      map.total = col;
      continue;
    }

    if (
      map.discipline === -1 &&
      /(discipline|specialty|trade|system|التخصص|النظام)/.test(cell)
    ) {
      map.discipline = col;
      continue;
    }

    if (
      map.sectionCode === -1 &&
      /(section|section\s*code|division|القسم|رمز\s*القسم)/.test(cell)
    ) {
      map.sectionCode = col;
      continue;
    }

    if (
      map.manufacturers === -1 &&
      /(manufacturer|brand|vendor|supplier|المصنع|المصنعين|الماركة|المورد)/.test(
        cell
      )
    ) {
      map.manufacturers = col;
      continue;
    }
  }

  // Require at least description + (qty or unitPrice) + (itemCode or unit) to be a valid BOQ table header
  const hasCore =
    map.description !== -1 &&
    (map.qty !== -1 || map.unitPrice !== -1) &&
    (map.itemCode !== -1 || map.unit !== -1);

  return hasCore ? map : null;
}

function cellToString(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

/**
 * Parses an Excel (.xlsx/.xls) ArrayBuffer or Uint8Array into structured BOQ rows
 * with automatic header detection, normalization, Phase 0 discipline mapping,
 * zero-qty detection, and exclusion tracking.
 */
export function parseBoqWorkbookBuffer(
  buffer: ArrayBuffer | Uint8Array
): BoqWorkbookParseResult {
  const workbook = XLSX.read(buffer, {
    type: "array",
    cellDates: false,
    cellNF: false,
    cellText: false,
  });

  const parsedSheets: string[] = [];
  const skippedSheets: string[] = [];
  const rows: ParsedBoqRow[] = [];
  const excludedRows: BoqExcludedRowInfo[] = [];

  for (const sheetName of workbook.SheetNames) {
    const trimmedSheetName = sheetName.trim();
    const worksheet = workbook.Sheets[sheetName];
    if (!worksheet) continue;

    const matrix = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      raw: true,
      defval: null,
      blankrows: true,
    });

    if (matrix.length === 0) {
      skippedSheets.push(trimmedSheetName);
      continue;
    }

    // Locate header row within the first 30 rows
    let headerRowIdx = -1;
    let colMap: ColumnMap | null = null;
    const maxScan = Math.min(matrix.length, 30);

    for (let r = 0; r < maxScan; r++) {
      const candidate = matchHeaderColumns(matrix[r] ?? []);
      if (candidate) {
        headerRowIdx = r;
        colMap = candidate;
        break;
      }
    }

    if (headerRowIdx === -1 || !colMap) {
      skippedSheets.push(trimmedSheetName);
      if (SUMMARY_SHEET_PATTERN.test(trimmedSheetName)) {
        excludedRows.push({
          sheetName: trimmedSheetName,
          rowNumber: 1,
          reason: "summary_sheet",
          preview: `تم تجاوز ورقة الملخص: ${trimmedSheetName}`,
        });
      }
      continue;
    }

    // Skip explicitly named summary sheets if they have no unit column (typically summary totals)
    if (SUMMARY_SHEET_PATTERN.test(trimmedSheetName) && colMap.unit === -1) {
      skippedSheets.push(trimmedSheetName);
      excludedRows.push({
        sheetName: trimmedSheetName,
        rowNumber: 1,
        reason: "summary_sheet",
        preview: `تم تجاوز ورقة الملخص: ${trimmedSheetName}`,
      });
      continue;
    }

    parsedSheets.push(trimmedSheetName);
    let activeSection: string | null = null;

    for (let r = headerRowIdx + 1; r < matrix.length; r++) {
      const excelRowNum = r + 1;
      const rawRow = matrix[r] ?? [];

      const nonEmptyCells = rawRow
        .map(cellToString)
        .filter((v) => v.length > 0);

      if (nonEmptyCells.length === 0) {
        continue;
      }

      // Detect repeated header row inside multi-page Excel exports
      if (matchHeaderColumns(rawRow) !== null) {
        excludedRows.push({
          sheetName: trimmedSheetName,
          rowNumber: excelRowNum,
          reason: "repeated_header",
          preview: nonEmptyCells.slice(0, 4).join(" | ").slice(0, 120),
        });
        continue;
      }

      const rawCode =
        colMap.itemCode !== -1 ? cellToString(rawRow[colMap.itemCode]) : "";
      const rawDesc =
        colMap.description !== -1
          ? cellToString(rawRow[colMap.description])
          : "";
      const rawUnit =
        colMap.unit !== -1 ? cellToString(rawRow[colMap.unit]) : "";
      const rawQtyCell = colMap.qty !== -1 ? rawRow[colMap.qty] : null;
      const rawPriceCell =
        colMap.unitPrice !== -1 ? rawRow[colMap.unitPrice] : null;
      const rawDiscipline =
        colMap.discipline !== -1 ? cellToString(rawRow[colMap.discipline]) : "";
      const rawSection =
        colMap.sectionCode !== -1
          ? cellToString(rawRow[colMap.sectionCode])
          : "";
      const rawMfr =
        colMap.manufacturers !== -1
          ? cellToString(rawRow[colMap.manufacturers])
          : "";

      const qtyVal = parseBoqNumber(rawQtyCell);
      const priceVal = parseBoqNumber(rawPriceCell);

      const combinedLabel = `${rawCode} ${rawDesc}`.trim();

      // Detect summary/subtotal/total rows
      if (
        SUMMARY_ROW_PATTERN.test(combinedLabel) &&
        !rawUnit &&
        qtyVal === null
      ) {
        excludedRows.push({
          sheetName: trimmedSheetName,
          rowNumber: excelRowNum,
          reason: "summary_row",
          preview: combinedLabel.slice(0, 120),
        });
        continue;
      }

      // Detect section heading row: has text in code or description, but no unit, no qty, no price
      if (
        (rawDesc || rawCode) &&
        !rawUnit &&
        qtyVal === null &&
        priceVal === null
      ) {
        activeSection = (rawCode || rawDesc).slice(0, 80);
        excludedRows.push({
          sheetName: trimmedSheetName,
          rowNumber: excelRowNum,
          reason: "section_header",
          preview: combinedLabel.slice(0, 120),
        });
        continue;
      }

      const description = normalizeBoqDescription(rawDesc);
      const title = deriveBoqTitle(description);
      const discipline = inferDisciplineFromText(
        rawDiscipline,
        trimmedSheetName,
        rawSection || activeSection,
        description
      );
      const specialty = mapDisciplineToSpecialty(discipline);
      const measurement_type = detectMeasurementType(rawUnit);
      const is_zero_qty = qtyVal === 0;

      const rowErrors: string[] = [];
      const rowWarnings: string[] = [];

      if (!rawCode) {
        rowErrors.push("كود البند مفقود");
      }
      if (!title) {
        rowErrors.push("وصف البند مفقود");
      }
      if (!rawUnit) {
        rowErrors.push("وحدة القياس مفقودة");
      }
      if (qtyVal === null) {
        rowErrors.push("الكمية مفقودة أو غير رقمية");
      } else if (qtyVal < 0) {
        rowErrors.push("الكمية لا يمكن أن تكون سالبة");
      } else if (qtyVal === 0) {
        rowWarnings.push("بند بكمية صفر (سيُحفظ مع تفعيل is_zero_qty)");
      }

      if (priceVal === null) {
        rowErrors.push("سعر الوحدة مفقود أو غير رقمي");
      } else if (priceVal < 0) {
        rowErrors.push("سعر الوحدة لا يمكن أن يكون سالباً");
      }

      const computedTotal =
        qtyVal !== null && priceVal !== null
          ? Math.round(qtyVal * priceVal * 100) / 100
          : null;

      rows.push({
        rowKey: `${trimmedSheetName}::${excelRowNum}`,
        sheetName: trimmedSheetName,
        rowNumber: excelRowNum,
        item_code: rawCode,
        title,
        description,
        unit: rawUnit,
        contract_qty: qtyVal,
        contract_unit_price: priceVal,
        discipline,
        specialty,
        measurement_type,
        is_zero_qty,
        section_code: rawSection || activeSection || null,
        approved_manufacturers: rawMfr || null,
        computedTotal,
        errors: rowErrors,
        warnings: rowWarnings,
        excludedByUser: false,
      });
    }
  }

  // Validate duplicate item_codes across included rows
  applyDuplicateCodeValidation(rows);

  return {
    sheets: parsedSheets,
    skippedSheets,
    rows,
    excludedRows,
    autoExcludedCount: excludedRows.length,
  };
}

/**
 * Re-validates duplicate item codes across all non-excluded rows.
 * Mutates errors on rows cleanly by replacing any prior duplicate error.
 */
export function applyDuplicateCodeValidation(rows: ParsedBoqRow[]): void {
  const DUP_PREFIX = "كود البند مكرر داخل الملف";
  const counts = new Map<string, number>();

  for (const row of rows) {
    row.errors = row.errors.filter((e) => !e.startsWith(DUP_PREFIX));
    if (row.excludedByUser) continue;
    const code = row.item_code.trim();
    if (!code) continue;
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }

  for (const row of rows) {
    if (row.excludedByUser) continue;
    const code = row.item_code.trim();
    if (code && (counts.get(code) ?? 0) > 1) {
      row.errors.push(`${DUP_PREFIX}: ${code}`);
    }
  }
}

/**
 * Builds the validated RPC payload for active (non-excluded) rows.
 */
export function buildImportPayload(
  rows: ParsedBoqRow[],
  autoExcludedCount: number
): {
  items: BoqImportItemPayload[];
  excludedCount: number;
  blockingErrorCount: number;
  zeroQtyCount: number;
  totalContractValue: number;
} {
  applyDuplicateCodeValidation(rows);

  const activeRows = rows.filter((r) => !r.excludedByUser);
  const userExcludedCount = rows.length - activeRows.length;
  const excludedCount = Math.max(0, autoExcludedCount + userExcludedCount);

  let blockingErrorCount = 0;
  let zeroQtyCount = 0;
  let totalContractValue = 0;
  const items: BoqImportItemPayload[] = [];

  for (const row of activeRows) {
    if (
      row.errors.length > 0 ||
      row.contract_qty === null ||
      row.contract_unit_price === null
    ) {
      blockingErrorCount++;
      continue;
    }

    const isZero = row.contract_qty === 0 ? row.is_zero_qty : false;
    if (row.contract_qty === 0 && !isZero) {
      blockingErrorCount++;
      continue;
    }

    if (isZero) {
      zeroQtyCount++;
    }

    const rowTotal =
      Math.round(row.contract_qty * row.contract_unit_price * 100) / 100;
    totalContractValue += rowTotal;

    items.push({
      item_code: row.item_code.trim(),
      title: deriveBoqTitle(row.description || row.title),
      description: normalizeBoqDescription(row.description || row.title),
      unit: row.unit.trim(),
      contract_qty: row.contract_qty,
      contract_unit_price: row.contract_unit_price,
      discipline: row.discipline,
      specialty: mapDisciplineToSpecialty(row.discipline),
      measurement_type: row.measurement_type,
      is_zero_qty: isZero,
      section_code: row.section_code ? row.section_code.trim() : null,
      approved_manufacturers: row.approved_manufacturers
        ? row.approved_manufacturers.trim()
        : null,
    });
  }

  return {
    items,
    excludedCount,
    blockingErrorCount,
    zeroQtyCount,
    totalContractValue: Math.round(totalContractValue * 100) / 100,
  };
}
