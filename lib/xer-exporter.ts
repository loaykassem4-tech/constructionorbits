/**
 * Pure, Deterministic Primavera P6 `.xer` Exporter (Phase 10B-2).
 *
 * Rules:
 * - Zero AI calls, zero DB calls, zero `Date.now()`, zero random IDs.
 * - Export timestamp is passed explicitly by the caller for byte-identical determinism.
 * - Tab-delimited, CRLF (`\r\n`), `ERMHDR` first, single `%E` at EOF.
 * - NO cost tables (`PROJCOST`) or cost/SAR fields for ANY role.
 * - Supports `windows-1256` (default when Arabic characters are present) and `utf-8`,
 *   with zero new npm dependencies (pure deterministic Unicode -> Windows-1256 encoder).
 * - Reports any characters unrepresentable in the chosen encoding.
 */

import type { CpmPredType } from "./cpm-engine";
import {
  excelSerialToIso,
  isoToExcelSerial,
  type ScheduleWarning,
} from "./saudi-calendar";
import type { GeneratedActivity, GeneratedLink } from "./schedule-generator";
import { getTradeLabel, type ScheduleTradeKey } from "./trade-sequence";
import type { XerParseSuccess } from "./xer-parser";

export type XerExportEncoding = "windows-1256" | "utf-8";

export interface XerExportResult {
  /** Decoded text representation (UTF-16 JS string, CRLF line endings). */
  text: string;
  /** Raw encoded bytes ready for download/writing. */
  bytes: Uint8Array;
  encodingUsed: XerExportEncoding;
  warnings: ScheduleWarning[];
  /** Items that could not be preserved when re-exporting an imported P6 schedule. */
  unpreservedItems: string[];
}

// ============================================================================
// Pure Deterministic Text Sanitization & Windows-1256 Encoder
// ============================================================================

const ARABIC_CHAR_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

export function containsArabic(text: string): boolean {
  return ARABIC_CHAR_RE.test(text);
}

export function sanitizeXerText(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/[\t\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function sanitizeXerProjectName(raw: string | null | undefined): string {
  return sanitizeXerText(raw).replace(/[|<>]/g, "-");
}

function formatXerTimestamp(dateIso: string | null | undefined, time = "08:00"): string {
  if (!dateIso || !/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return "";
  return `${dateIso} ${time}`;
}

/**
 * Lazily constructs a deterministic Unicode -> Windows-1256 byte lookup map
 * using the standard runtime `TextDecoder("windows-1256")` (built into Node & browsers).
 */
let cachedWin1256Map: Map<string, number> | null = null;

function getWindows1256EncodeMap(): Map<string, number> {
  if (cachedWin1256Map) return cachedWin1256Map;
  const map = new Map<string, number>();
  // ASCII 0x00..0x7F maps identically
  for (let b = 0; b < 0x80; b += 1) {
    map.set(String.fromCharCode(b), b);
  }
  const decoder = new TextDecoder("windows-1256", { fatal: false });
  const highBytes = new Uint8Array(128);
  for (let i = 0; i < 128; i += 1) {
    highBytes[i] = 0x80 + i;
  }
  const decoded = decoder.decode(highBytes);
  for (let i = 0; i < 128; i += 1) {
    const ch = decoded[i];
    if (ch && ch !== "\uFFFD" && !map.has(ch)) {
      map.set(ch, 0x80 + i);
    }
  }
  cachedWin1256Map = map;
  return map;
}

export function encodeXerText(
  text: string,
  encoding: XerExportEncoding
): { bytes: Uint8Array; unrepresentableChars: string[] } {
  if (encoding === "utf-8") {
    return {
      bytes: new TextEncoder().encode(text),
      unrepresentableChars: [],
    };
  }

  const map = getWindows1256EncodeMap();
  const out = new Uint8Array(text.length);
  const badSet = new Set<string>();
  let written = 0;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const b = map.get(ch);
    if (b !== undefined) {
      out[written++] = b;
    } else {
      badSet.add(ch);
      out[written++] = 0x3f; // '?'
    }
  }

  return {
    bytes: out.subarray(0, written),
    unrepresentableChars: Array.from(badSet),
  };
}

// ============================================================================
// Calendar `clndr_data` Builder (Sat-Thu / Sun-Thu + Holidays/Exceptions)
// ============================================================================

/**
 * Generates a valid Primavera P6 `CALENDAR.clndr_data` s-expression from
 * working weekdays (JS 0=Sun..6=Sat), shift hours, and explicit date exceptions.
 */
export function buildP6ClndrData(params: {
  workingWeekdays: ReadonlySet<number>;
  dayHrCnt: number;
  nonWorkingExceptions?: ReadonlyArray<string>;
  workingExceptions?: ReadonlyArray<string>;
}): string {
  const hrs = Math.max(1, Math.min(24, Math.round(params.dayHrCnt)));
  const finishHour = String(Math.min(23, 8 + hrs)).padStart(2, "0");

  // P6 DaysOfWeek: 1=Sun .. 7=Sat
  const dayParts: string[] = [];
  for (let p6Day = 1; p6Day <= 7; p6Day += 1) {
    const jsDay = p6Day - 1;
    if (params.workingWeekdays.has(jsDay)) {
      dayParts.push(`(0||${p6Day}()(0||0(s|08:00|f|${finishHour}:00)()))`);
    } else {
      dayParts.push(`(0||${p6Day}())`);
    }
  }

  const excParts: string[] = [];
  let excIdx = 0;
  for (const iso of [...(params.nonWorkingExceptions ?? [])].sort()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
    excParts.push(`(0||${excIdx++}(d|${isoToExcelSerial(iso)})())`);
  }
  for (const iso of [...(params.workingExceptions ?? [])].sort()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
    excParts.push(
      `(0||${excIdx++}(d|${isoToExcelSerial(iso)})(0||0(s|08:00|f|${finishHour}:00)()))`
    );
  }

  return `(0||CalendarData()(0||DaysOfWeek()${dayParts.join("")})(0||Exceptions()${excParts.join("")}))`;
}

// Sanity helper for tests
export { excelSerialToIso };

// ============================================================================
// Helper to Format XER Tables
// ============================================================================

function formatTable(
  tableName: string,
  fields: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>
): string[] {
  const lines: string[] = [];
  lines.push(`%T\t${tableName}`);
  lines.push(`%F\t${fields.join("\t")}`);
  for (const row of rows) {
    const cells = row.map((v) =>
      v === null || v === undefined ? "" : sanitizeXerText(String(v))
    );
    lines.push(`%R\t${cells.join("\t")}`);
  }
  return lines;
}

// ============================================================================
// 1. Export Generated Schedule to Primavera `.xer`
// ============================================================================

export interface ExportGeneratedXerInput {
  projectShortName: string;
  projectName: string;
  dataDate: string; // YYYY-MM-DD
  projectStartDate: string; // YYYY-MM-DD
  /** Explicit export date (`YYYY-MM-DD`) — never uses `Date.now()`. */
  exportDate: string;
  dayHrCnt: number;
  workingWeekdays?: ReadonlySet<number>;
  holidayExceptions?: ReadonlyArray<string>;
  activities: ReadonlyArray<GeneratedActivity>;
  links: ReadonlyArray<GeneratedLink>;
  /** Override encoding; defaults to `windows-1256` if Arabic chars exist, else `utf-8`. */
  encoding?: XerExportEncoding;
  locale?: "ar" | "en";
}

export function exportGeneratedScheduleToXer(
  input: ExportGeneratedXerInput
): XerExportResult {
  const locale = input.locale ?? "en";
  const allTextSample = [
    input.projectName,
    input.projectShortName,
    ...input.activities.map((a) => a.taskName),
  ].join(" ");
  const encodingUsed: XerExportEncoding =
    input.encoding ?? (containsArabic(allTextSample) ? "windows-1256" : "utf-8");

  const warnings: ScheduleWarning[] = [];
  const projId = 1001;
  const calId = 1;
  const dayHrCnt = input.dayHrCnt > 0 ? input.dayHrCnt : 8;
  const workingWeekdays =
    input.workingWeekdays ?? new Set<number>([0, 1, 2, 3, 4, 6]); // Sat-Thu default
  const clndrData = buildP6ClndrData({
    workingWeekdays,
    dayHrCnt,
    nonWorkingExceptions: input.holidayExceptions ?? [],
  });

  // Assign deterministic numeric WBS IDs (root + trade + trade/category)
  let nextWbsId = 1;
  const rootWbsId = nextWbsId++;
  const tradeWbsIdMap = new Map<string, number>();
  const catWbsIdMap = new Map<string, number>();
  const wbsRows: Array<Array<string | number>> = [
    [
      rootWbsId,
      projId,
      "",
      "Y",
      sanitizeXerProjectName(input.projectShortName),
      sanitizeXerProjectName(input.projectName),
    ],
  ];

  // Collect unique trades deterministically
  const seenTrades = new Set<ScheduleTradeKey>();
  for (const a of input.activities) {
    if (!seenTrades.has(a.wbsTrade)) {
      seenTrades.add(a.wbsTrade);
      const tId = nextWbsId++;
      tradeWbsIdMap.set(a.wbsTrade, tId);
      wbsRows.push([
        tId,
        projId,
        rootWbsId,
        "N",
        a.wbsTrade.toUpperCase().slice(0, 10),
        getTradeLabel(a.wbsTrade, locale),
      ]);
    }
    const cat = a.wbsCategory.trim();
    if (cat && a.taskType === "TT_Task") {
      const catKey = `${a.wbsTrade}::${cat}`;
      if (!catWbsIdMap.has(catKey)) {
        const cId = nextWbsId++;
        catWbsIdMap.set(catKey, cId);
        wbsRows.push([
          cId,
          projId,
          tradeWbsIdMap.get(a.wbsTrade)!,
          "N",
          cat.replace(/\s+/g, "_").toUpperCase().slice(0, 12),
          cat,
        ]);
      }
    }
  }

  // Assign deterministic numeric TASK IDs
  const taskIdByCode = new Map<string, number>();
  let nextTaskId = 1;
  for (const a of input.activities) {
    taskIdByCode.set(a.activityCode, nextTaskId++);
  }

  // Find latest computed finish date for PROJECT.plan_end_date
  let planEndDate = input.projectStartDate;
  for (const a of input.activities) {
    if (a.earlyFinish && a.earlyFinish > planEndDate) {
      planEndDate = a.earlyFinish;
    }
  }

  const lines: string[] = [];
  lines.push(
    `ERMHDR\t20.12\t${input.exportDate}\tProject\tCOC\tCOC\tdbxDatabaseNoName\tProject Management\tSAR`
  );

  lines.push(
    ...formatTable(
      "CURRTYPE",
      ["curr_id", "decimal_digit_cnt", "curr_symbol", "curr_short_name", "curr_type"],
      [[1, 2, "SAR", "SAR", "Saudi Riyal"]]
    )
  );

  lines.push(
    ...formatTable(
      "CALENDAR",
      ["clndr_id", "clndr_name", "day_hr_cnt", "clndr_data"],
      [[calId, `Saudi ${dayHrCnt}h/day`, dayHrCnt, clndrData]]
    )
  );

  lines.push(
    ...formatTable(
      "PROJECT",
      [
        "proj_id",
        "proj_short_name",
        "plan_start_date",
        "plan_end_date",
        "scd_end_date",
        "last_recalc_date",
      ],
      [
        [
          projId,
          sanitizeXerProjectName(input.projectShortName),
          formatXerTimestamp(input.projectStartDate, "08:00"),
          formatXerTimestamp(planEndDate, "17:00"),
          formatXerTimestamp(planEndDate, "17:00"),
          formatXerTimestamp(input.dataDate, "08:00"),
        ],
      ]
    )
  );

  lines.push(
    ...formatTable(
      "PROJWBS",
      ["wbs_id", "proj_id", "parent_wbs_id", "proj_node_flag", "wbs_short_name", "wbs_name"],
      wbsRows
    )
  );

  // Field order aligned with tests/fixtures/sample-p6-update.xer (zero cost fields)
  const taskRows = input.activities.map((a) => {
    const taskId = taskIdByCode.get(a.activityCode)!;
    const cat = a.wbsCategory.trim();
    const wbsId =
      cat && a.taskType === "TT_Task"
        ? catWbsIdMap.get(`${a.wbsTrade}::${cat}`) ?? tradeWbsIdMap.get(a.wbsTrade) ?? rootWbsId
        : tradeWbsIdMap.get(a.wbsTrade) ?? rootWbsId;
    const durHrs = Math.max(0, (a.durationDays ?? 0) * dayHrCnt);
    const tfHrs =
      a.totalFloatDays !== null ? a.totalFloatDays * dayHrCnt : "";
    const ffHrs =
      a.freeFloatDays !== null ? a.freeFloatDays * dayHrCnt : "";

    return [
      taskId,
      projId,
      wbsId,
      calId,
      a.activityCode,
      a.taskName,
      a.taskType,
      "TK_NotStart",
      formatXerTimestamp(a.earlyStart, "08:00"),
      formatXerTimestamp(a.earlyFinish, "17:00"),
      formatXerTimestamp(a.earlyStart, "08:00"),
      formatXerTimestamp(a.earlyFinish, "17:00"),
      formatXerTimestamp(a.lateStart, "08:00"),
      formatXerTimestamp(a.lateFinish, "17:00"),
      "",
      "",
      durHrs,
      durHrs,
      tfHrs,
      ffHrs,
      a.isCritical ? "Y" : "N",
      "",
      "",
      "",
      "",
    ];
  });

  lines.push(
    ...formatTable(
      "TASK",
      [
        "task_id",
        "proj_id",
        "wbs_id",
        "clndr_id",
        "task_code",
        "task_name",
        "task_type",
        "status_code",
        "target_start_date",
        "target_end_date",
        "early_start_date",
        "early_end_date",
        "late_start_date",
        "late_end_date",
        "act_start_date",
        "act_end_date",
        "target_drtn_hr_cnt",
        "remain_drtn_hr_cnt",
        "total_float_hr_cnt",
        "free_float_hr_cnt",
        "driving_path_flag",
        "cstr_type",
        "cstr_date",
        "cstr_type2",
        "cstr_date2",
      ],
      taskRows
    )
  );

  const predRows = input.links
    .filter(
      (l) =>
        taskIdByCode.has(l.predecessorCode) &&
        taskIdByCode.has(l.successorCode)
    )
    .map((l) => [
      taskIdByCode.get(l.successorCode)!,
      taskIdByCode.get(l.predecessorCode)!,
      l.predType as CpmPredType,
      l.lagDays * dayHrCnt,
    ]);

  lines.push(
    ...formatTable(
      "TASKPRED",
      ["task_id", "pred_task_id", "pred_type", "lag_hr_cnt"],
      predRows
    )
  );

  lines.push("%E");
  const text = `${lines.join("\r\n")}\r\n`;
  const { bytes, unrepresentableChars } = encodeXerText(text, encodingUsed);

  if (unrepresentableChars.length > 0) {
    warnings.push({
      code: "XER_UNREPRESENTABLE_CHARS",
      severity: "warning",
      params: {
        encoding: encodingUsed,
        count: unrepresentableChars.length,
        samples: unrepresentableChars.slice(0, 10).join(""),
      },
    });
  }

  return {
    text,
    bytes,
    encodingUsed,
    warnings,
    unpreservedItems: [],
  };
}

// ============================================================================
// 2. Re-Export an Imported P6 Schedule (Preserving IDs, Actuals, Constraints, Calendars)
// ============================================================================

export function exportImportedP6ToXer(params: {
  parsed: XerParseSuccess;
  exportDate: string;
  encoding?: XerExportEncoding;
}): XerExportResult {
  const { parsed } = params;
  const proj = parsed.selectedProject;
  const allTextSample = [
    proj.projShortName,
    ...parsed.wbsNodes.map((w) => w.wbsName),
    ...parsed.activities.map((a) => a.taskName),
  ].join(" ");
  const encodingUsed: XerExportEncoding =
    params.encoding ?? (containsArabic(allTextSample) ? "windows-1256" : "utf-8");

  const warnings: ScheduleWarning[] = [];
  const unpreservedItems: string[] = [
    "Resource assignments, roles, and cost/budget tables (excluded by Phase 10B schedule-only policy).",
  ];

  // Build deterministic numeric ID mappings if source IDs are non-numeric (e.g. T1, W1, C1)
  const ensureNumId = (raw: string, map: Map<string, string>, counter: { next: number }) => {
    const existing = map.get(raw);
    if (existing) return existing;
    const assigned = /^\d+$/.test(raw) ? raw : String(counter.next++);
    map.set(raw, assigned);
    return assigned;
  };

  const projCounter = { next: 1001 };
  const projIdMap = new Map<string, string>();
  const projId = ensureNumId(proj.p6ProjId, projIdMap, projCounter);

  const calCounter = { next: 1 };
  const calIdMap = new Map<string, string>();
  for (const c of parsed.calendars) {
    ensureNumId(c.p6ClndrId, calIdMap, calCounter);
  }

  const wbsCounter = { next: 1 };
  const wbsIdMap = new Map<string, string>();
  for (const w of parsed.wbsNodes) {
    ensureNumId(w.p6WbsId, wbsIdMap, wbsCounter);
  }

  const taskCounter = { next: 1 };
  const taskIdMap = new Map<string, string>();
  for (const a of parsed.activities) {
    ensureNumId(a.p6TaskId, taskIdMap, taskCounter);
  }

  const lines: string[] = [];
  lines.push(
    `ERMHDR\t${parsed.headerVersion ?? "20.12"}\t${params.exportDate}\tProject\tCOC\tCOC\tdbxDatabaseNoName\tProject Management\tSAR`
  );

  lines.push(
    ...formatTable(
      "CURRTYPE",
      ["curr_id", "decimal_digit_cnt", "curr_symbol", "curr_short_name", "curr_type"],
      [[1, 2, "SAR", "SAR", "Saudi Riyal"]]
    )
  );

  lines.push(
    ...formatTable(
      "CALENDAR",
      ["clndr_id", "clndr_name", "day_hr_cnt", "clndr_data"],
      parsed.calendars.map((c) => [
        calIdMap.get(c.p6ClndrId)!,
        c.clndrName,
        c.dayHrCnt ?? 8,
        c.clndrData ?? "",
      ])
    )
  );

  lines.push(
    ...formatTable(
      "PROJECT",
      [
        "proj_id",
        "proj_short_name",
        "plan_start_date",
        "plan_end_date",
        "scd_end_date",
        "last_recalc_date",
      ],
      [
        [
          projId,
          sanitizeXerProjectName(proj.projShortName),
          formatXerTimestamp(proj.planStartDate, "08:00"),
          formatXerTimestamp(proj.planEndDate, "17:00"),
          formatXerTimestamp(proj.scdEndDate, "17:00"),
          formatXerTimestamp(proj.dataDate, "08:00"),
        ],
      ]
    )
  );

  lines.push(
    ...formatTable(
      "PROJWBS",
      ["wbs_id", "proj_id", "parent_wbs_id", "proj_node_flag", "wbs_short_name", "wbs_name"],
      parsed.wbsNodes.map((w) => [
        wbsIdMap.get(w.p6WbsId)!,
        projId,
        w.parentWbsId ? wbsIdMap.get(w.parentWbsId) ?? "" : "",
        w.projNodeFlag ? "Y" : "N",
        w.wbsShortName,
        w.wbsName,
      ])
    )
  );

  lines.push(
    ...formatTable(
      "TASK",
      [
        "task_id",
        "proj_id",
        "wbs_id",
        "clndr_id",
        "task_code",
        "task_name",
        "task_type",
        "status_code",
        "target_start_date",
        "target_end_date",
        "early_start_date",
        "early_end_date",
        "late_start_date",
        "late_end_date",
        "act_start_date",
        "act_end_date",
        "target_drtn_hr_cnt",
        "remain_drtn_hr_cnt",
        "total_float_hr_cnt",
        "free_float_hr_cnt",
        "driving_path_flag",
        "cstr_type",
        "cstr_date",
        "cstr_type2",
        "cstr_date2",
      ],
      parsed.activities.map((a) => [
        taskIdMap.get(a.p6TaskId)!,
        projId,
        a.wbsId ? wbsIdMap.get(a.wbsId) ?? "" : "",
        a.clndrId ? calIdMap.get(a.clndrId) ?? "" : "",
        a.taskCode,
        a.taskName,
        a.taskType,
        a.statusCode,
        formatXerTimestamp(a.targetStartDate, "08:00"),
        formatXerTimestamp(a.targetEndDate, "17:00"),
        formatXerTimestamp(a.earlyStartDate, "08:00"),
        formatXerTimestamp(a.earlyEndDate, "17:00"),
        formatXerTimestamp(a.lateStartDate, "08:00"),
        formatXerTimestamp(a.lateEndDate, "17:00"),
        formatXerTimestamp(a.actStartDate, "08:00"),
        formatXerTimestamp(a.actEndDate, "17:00"),
        a.targetDrtnHrCnt ?? "",
        a.remainDrtnHrCnt ?? "",
        a.totalFloatHrCnt ?? "",
        a.freeFloatHrCnt ?? "",
        a.drivingPathFlag ? "Y" : "N",
        a.cstrType ?? "",
        formatXerTimestamp(a.cstrDate, "08:00"),
        a.cstrType2 ?? "",
        formatXerTimestamp(a.cstrDate2, "08:00"),
      ])
    )
  );

  lines.push(
    ...formatTable(
      "TASKPRED",
      ["task_id", "pred_task_id", "pred_type", "lag_hr_cnt"],
      parsed.predecessors.map((p) => [
        taskIdMap.get(p.taskId) ?? p.taskId,
        taskIdMap.get(p.predTaskId) ?? p.predTaskId,
        p.predType,
        p.lagHrCnt ?? 0,
      ])
    )
  );

  lines.push("%E");
  const text = `${lines.join("\r\n")}\r\n`;
  const { bytes, unrepresentableChars } = encodeXerText(text, encodingUsed);

  if (unrepresentableChars.length > 0) {
    warnings.push({
      code: "XER_UNREPRESENTABLE_CHARS",
      severity: "warning",
      params: {
        encoding: encodingUsed,
        count: unrepresentableChars.length,
        samples: unrepresentableChars.slice(0, 10).join(""),
      },
    });
  }

  return {
    text,
    bytes,
    encodingUsed,
    warnings,
    unpreservedItems,
  };
}
