/**
 * Pure, deterministic Primavera P6 `.xer` parser.
 *
 * - Runs in both browser and Node/Vitest (no AI, no server-only imports).
 * - Maps every row by column name from `%F` (never by column position).
 * - Supports UTF-8, Windows-1256 (Arabic), and Windows-1252 with auto-detect & manual override.
 * - Never defaults empty float to 0 (empty stays null).
 * - Converts hours to working days using each task's own calendar `day_hr_cnt` (no hardcoded 8).
 */

import { DEFAULT_LOCALE, tXer, type Locale, type XerMessageKey } from "./i18n";

export const XER_LIMITS = {
  maxFileBytes: 50 * 1024 * 1024, // 50 MB
  maxTasks: 15_000,
  maxPredecessors: 30_000,
  maxWbsNodes: 3_000,
} as const;

export type XerEncoding = "utf-8" | "windows-1256" | "windows-1252";
export type XerEncodingChoice = "auto" | XerEncoding;

export type XerPredType = "PR_FS" | "PR_SS" | "PR_FF" | "PR_SF";
export type XerCriticalReason = "float" | "driving" | "both" | null;

export type XerWarningCode =
  | "ORPHAN_WBS"
  | "DANGLING_PREDECESSOR"
  | "CYCLE_DETECTED"
  | "DUPLICATE_TASK_ID"
  | "DUPLICATE_WBS_ID"
  | "DUPLICATE_CALENDAR_ID"
  | "MISSING_CALENDAR"
  | "MISSING_TOTAL_FLOAT"
  | "INVALID_PRED_TYPE";

export interface XerWarning {
  code: XerWarningCode;
  count: number;
  messageAr: string;
  messageEn: string;
  samples: string[];
}

export interface XerProjectMeta {
  p6ProjId: string;
  projShortName: string;
  planStartDate: string | null;
  planEndDate: string | null;
  scdEndDate: string | null;
  dataDate: string | null; // last_recalc_date
}

export interface XerCalendar {
  p6ClndrId: string;
  clndrName: string;
  dayHrCnt: number | null;
  clndrData: string | null;
}

export interface XerWbsNode {
  p6WbsId: string;
  p6ProjId: string;
  parentWbsId: string | null;
  projNodeFlag: boolean;
  wbsShortName: string;
  wbsName: string;
  depth: number;
  isOrphan: boolean;
  taskCount: number;
  criticalCount: number;
  milestoneCount: number;
}

export interface XerActivity {
  p6TaskId: string;
  p6ProjId: string;
  wbsId: string | null;
  clndrId: string | null;
  dayHrCnt: number | null;
  taskCode: string;
  taskName: string;
  taskType: string;
  statusCode: string;
  targetStartDate: string | null;
  targetEndDate: string | null;
  earlyStartDate: string | null;
  earlyEndDate: string | null;
  lateStartDate: string | null;
  lateEndDate: string | null;
  actStartDate: string | null;
  actEndDate: string | null;
  cstrType: string | null;
  cstrDate: string | null;
  cstrType2: string | null;
  cstrDate2: string | null;
  targetDrtnHrCnt: number | null;
  remainDrtnHrCnt: number | null;
  totalFloatHrCnt: number | null;
  freeFloatHrCnt: number | null;
  drivingPathFlag: boolean;
  isMilestone: boolean;
  isCritical: boolean;
  criticalReason: XerCriticalReason;
  totalFloatWorkDays: number | null;
  freeFloatWorkDays: number | null;
  targetDurationWorkDays: number | null;
  remainDurationWorkDays: number | null;
  isNearCritical: boolean;
}

export interface XerPredecessor {
  taskId: string;
  predTaskId: string;
  predType: XerPredType;
  lagHrCnt: number | null;
}

export interface XerParseSummary {
  taskCount: number;
  milestoneCount: number;
  criticalCount: number;
  nearCriticalCount: number;
  completedCount: number;
  missingFloatCount: number;
  missingCalendarCount: number;
  wbsCount: number;
  predecessorCount: number;
  calendarDaysDuration: number | null;
  earliestStart: string | null;
  latestFinish: string | null;
  dataDate: string | null;
}

export interface XerParseError {
  ok: false;
  code: XerMessageKey;
  message: string;
  messageAr: string;
  messageEn: string;
}

export interface XerParseSuccess {
  ok: true;
  encodingUsed: XerEncoding;
  headerVersion: string | null;
  availableProjects: XerProjectMeta[];
  selectedProject: XerProjectMeta;
  calendars: XerCalendar[];
  wbsNodes: XerWbsNode[];
  activities: XerActivity[];
  predecessors: XerPredecessor[];
  warnings: XerWarning[];
  summary: XerParseSummary;
}

export type XerParseResult = XerParseSuccess | XerParseError;

function makeError(code: XerMessageKey, locale: Locale = DEFAULT_LOCALE): XerParseError {
  const messageAr = tXer(code, "ar");
  const messageEn = tXer(code, "en");
  return {
    ok: false,
    code,
    message: locale === "en" ? messageEn : messageAr,
    messageAr,
    messageEn,
  };
}

/**
 * Computes lowercase hex SHA-256 of raw file bytes using Web Crypto API
 * (available in all modern browsers and Node 20+).
 */
export async function computeBufferSha256Hex(buffer: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  const out = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < out.length; i += 1) {
    hex += out[i].toString(16).padStart(2, "0");
  }
  return hex;
}

function countArabicChars(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if ((code >= 0x0600 && code <= 0x06ff) || (code >= 0x0750 && code <= 0x077f)) {
      count += 1;
    }
  }
  return count;
}

function countReplacementChars(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 0xfffd) {
      count += 1;
    }
  }
  return count;
}

/**
 * Decodes XER bytes with either explicit encoding override or heuristic detection
 * covering UTF-8 (with/without BOM), Windows-1256 (Arabic), and Windows-1252.
 */
export function decodeXerBytes(
  input: ArrayBuffer | Uint8Array,
  choice: XerEncodingChoice = "auto"
): { text: string; encodingUsed: XerEncoding } {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);

  if (choice !== "auto") {
    const decoder = new TextDecoder(choice, { fatal: false });
    const decoded = decoder.decode(bytes);
    return { text: stripBom(decoded), encodingUsed: choice };
  }

  // UTF-8 BOM check
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      text: stripBom(new TextDecoder("utf-8", { fatal: false }).decode(bytes)),
      encodingUsed: "utf-8",
    };
  }

  // Try strict UTF-8 first
  try {
    const utf8Text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text: stripBom(utf8Text), encodingUsed: "utf-8" };
  } catch {
    // Non-UTF-8 bytes present: compare Windows-1256 vs Windows-1252 on a sample
    const sample = bytes.length > 262_144 ? bytes.subarray(0, 262_144) : bytes;
    let chosen: XerEncoding = "windows-1252";
    try {
      const sample1256 = new TextDecoder("windows-1256", { fatal: false }).decode(sample);
      const arabicCount = countArabicChars(sample1256);
      // Heuristic: typical Arabic XER bytes (0xC1-0xED) decode to Unicode Arabic letters
      if (arabicCount >= 3) {
        chosen = "windows-1256";
      }
    } catch {
      chosen = "windows-1252";
    }

    // Fallback check: if chosen decoding has excessive replacement chars, try UTF-8 non-fatal
    const decoded = new TextDecoder(chosen, { fatal: false }).decode(bytes);
    if (countReplacementChars(decoded) > 50) {
      const utf8Loose = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
      if (countReplacementChars(utf8Loose) < countReplacementChars(decoded)) {
        return { text: stripBom(utf8Loose), encodingUsed: "utf-8" };
      }
    }

    return { text: stripBom(decoded), encodingUsed: chosen };
  }
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function parseNullableNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const normalized = trimmed.replace(/,/g, "");
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

/**
 * Normalizes Primavera timestamps (e.g. "2026-01-15 08:00" or "2026-01-15 08:00:00")
 * into ISO date strings "YYYY-MM-DD" when valid, otherwise returns null.
 */
function parseXerDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/.exec(trimmed);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() + 1 !== m ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function diffCalendarDays(startIso: string, endIso: string): number {
  const [sy, sm, sd] = startIso.split("-").map(Number);
  const [ey, em, ed] = endIso.split("-").map(Number);
  const startMs = Date.UTC(sy, sm - 1, sd);
  const endMs = Date.UTC(ey, em - 1, ed);
  return Math.round((endMs - startMs) / 86_400_000);
}

function roundTo2(value: number): number {
  return Math.round(value * 100) / 100;
}

function normalizePredType(raw: string | undefined): XerPredType | null {
  const v = (raw ?? "").trim().toUpperCase();
  if (v === "PR_FS" || v === "PR_SS" || v === "PR_FF" || v === "PR_SF") {
    return v;
  }
  return null;
}

type XerRawTable = {
  fields: string[];
  rows: Record<string, string>[];
};

function addWarning(
  list: XerWarning[],
  code: XerWarningCode,
  count: number,
  messageAr: string,
  messageEn: string,
  samples: string[]
) {
  if (count <= 0) return;
  list.push({
    code,
    count,
    messageAr,
    messageEn,
    samples: samples.slice(0, 10),
  });
}

/**
 * Iterative DFS cycle detection on predecessor graph (safe for 15,000+ nodes).
 * Returns count of cycle-closing edges and sample task IDs.
 */
function detectCycles(
  taskIds: Set<string>,
  edges: ReadonlyArray<{ predTaskId: string; taskId: string }>
): { count: number; samples: string[] } {
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    if (!taskIds.has(e.predTaskId) || !taskIds.has(e.taskId)) continue;
    let list = adj.get(e.predTaskId);
    if (!list) {
      list = [];
      adj.set(e.predTaskId, list);
    }
    list.push(e.taskId);
  }

  // 0 = unvisited, 1 = visiting, 2 = done
  const state = new Map<string, number>();
  let cycleCount = 0;
  const samples: string[] = [];

  for (const startNode of taskIds) {
    if ((state.get(startNode) ?? 0) !== 0) continue;
    const stack: Array<{ node: string; idx: number }> = [{ node: startNode, idx: 0 }];
    state.set(startNode, 1);

    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const neighbors = adj.get(top.node) ?? [];
      if (top.idx >= neighbors.length) {
        state.set(top.node, 2);
        stack.pop();
        continue;
      }
      const next = neighbors[top.idx];
      top.idx += 1;
      const nextState = state.get(next) ?? 0;
      if (nextState === 1) {
        cycleCount += 1;
        if (samples.length < 10) {
          samples.push(`${top.node} -> ${next}`);
        }
      } else if (nextState === 0) {
        state.set(next, 1);
        stack.push({ node: next, idx: 0 });
      }
    }
  }

  return { count: cycleCount, samples };
}

/**
 * Parses a Primavera P6 `.xer` file from raw bytes or pre-decoded text.
 */
export function parseXerBuffer(
  buffer: ArrayBuffer | Uint8Array,
  options?: {
    encoding?: XerEncodingChoice;
    selectedProjId?: string | null;
    locale?: Locale;
  }
): XerParseResult {
  const locale = options?.locale ?? DEFAULT_LOCALE;
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);

  if (bytes.byteLength === 0) {
    return makeError("err_empty_file", locale);
  }

  if (bytes.byteLength > XER_LIMITS.maxFileBytes) {
    return makeError("err_oversized_file", locale);
  }

  const { text, encodingUsed } = decodeXerBytes(bytes, options?.encoding ?? "auto");
  return parseXerText(text, {
    encodingUsed,
    selectedProjId: options?.selectedProjId ?? null,
    locale,
  });
}

export function parseXerText(
  text: string,
  options?: {
    encodingUsed?: XerEncoding;
    selectedProjId?: string | null;
    locale?: Locale;
  }
): XerParseResult {
  const locale = options?.locale ?? DEFAULT_LOCALE;
  const encodingUsed: XerEncoding = options?.encodingUsed ?? "utf-8";

  if (!text || text.trim().length === 0) {
    return makeError("err_empty_file", locale);
  }

  const rawLines = text.split(/\r\n|\n|\r/);

  // Header check: first non-empty line must start with ERMHDR
  let firstNonEmptyIndex = -1;
  for (let i = 0; i < rawLines.length; i += 1) {
    if (rawLines[i].trim().length > 0) {
      firstNonEmptyIndex = i;
      break;
    }
  }

  if (firstNonEmptyIndex === -1) {
    return makeError("err_empty_file", locale);
  }

  const headerParts = rawLines[firstNonEmptyIndex].split("\t");
  if (headerParts[0].trim() !== "ERMHDR") {
    return makeError("err_not_xer", locale);
  }
  const headerVersion = headerParts[1]?.trim() || null;

  const WANTED_TABLES = new Set(["PROJECT", "CALENDAR", "PROJWBS", "TASK", "TASKPRED"]);
  const tables = new Map<string, XerRawTable>();

  let currentTableName: string | null = null;
  let currentFields: string[] | null = null;
  let sawEndMarker = false;

  for (let i = firstNonEmptyIndex + 1; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    if (line.length === 0) continue;

    const cols = line.split("\t");
    const marker = cols[0].trim();

    if (marker === "%E") {
      sawEndMarker = true;
      break;
    }

    if (marker === "%T") {
      const name = (cols[1] ?? "").trim().toUpperCase();
      currentTableName = name || null;
      currentFields = null;
      if (currentTableName && WANTED_TABLES.has(currentTableName) && !tables.has(currentTableName)) {
        tables.set(currentTableName, { fields: [], rows: [] });
      }
      continue;
    }

    if (marker === "%F") {
      if (!currentTableName) {
        return makeError("err_truncated", locale);
      }
      currentFields = cols.slice(1).map((f) => f.trim());
      if (WANTED_TABLES.has(currentTableName)) {
        const entry = tables.get(currentTableName);
        if (entry) {
          entry.fields = currentFields;
        }
      }
      continue;
    }

    if (marker === "%R") {
      if (!currentTableName || !currentFields) {
        return makeError("err_truncated", locale);
      }
      if (!WANTED_TABLES.has(currentTableName)) {
        continue;
      }
      const entry = tables.get(currentTableName);
      if (!entry) continue;

      const row: Record<string, string> = {};
      const values = cols.slice(1);
      for (let c = 0; c < currentFields.length; c += 1) {
        const fieldName = currentFields[c];
        if (!fieldName) continue;
        row[fieldName] = values[c] ?? "";
      }
      entry.rows.push(row);
    }
  }

  if (!sawEndMarker) {
    return makeError("err_truncated", locale);
  }

  const projectRows = tables.get("PROJECT")?.rows ?? [];
  if (projectRows.length === 0) {
    return makeError("err_no_projects", locale);
  }

  const availableProjects: XerProjectMeta[] = projectRows
    .map((r) => ({
      p6ProjId: (r.proj_id ?? "").trim(),
      projShortName: (r.proj_short_name ?? "").trim() || (r.proj_id ?? "").trim(),
      planStartDate: parseXerDate(r.plan_start_date),
      planEndDate: parseXerDate(r.plan_end_date),
      scdEndDate: parseXerDate(r.scd_end_date),
      dataDate: parseXerDate(r.last_recalc_date),
    }))
    .filter((p) => p.p6ProjId.length > 0);

  if (availableProjects.length === 0) {
    return makeError("err_no_projects", locale);
  }

  const requestedProjId = options?.selectedProjId?.trim() || null;
  const selectedProject = requestedProjId
    ? availableProjects.find((p) => p.p6ProjId === requestedProjId)
    : availableProjects[0];

  if (!selectedProject) {
    return makeError("err_invalid_project_selection", locale);
  }

  const warnings: XerWarning[] = [];

  // 1. Parse Calendars (deduplicated by clndr_id)
  const calendarMap = new Map<string, XerCalendar>();
  const dupCalIds: string[] = [];
  for (const r of tables.get("CALENDAR")?.rows ?? []) {
    const id = (r.clndr_id ?? "").trim();
    if (!id) continue;
    if (calendarMap.has(id)) {
      dupCalIds.push(id);
      continue;
    }
    const dayHr = parseNullableNumber(r.day_hr_cnt);
    const clndrDataRaw = r.clndr_data ?? "";
    calendarMap.set(id, {
      p6ClndrId: id,
      clndrName: (r.clndr_name ?? "").trim() || id,
      dayHrCnt: dayHr !== null && dayHr > 0 ? dayHr : null,
      clndrData: clndrDataRaw.length > 0 ? clndrDataRaw : null,
    });
  }
  addWarning(
    warnings,
    "DUPLICATE_CALENDAR_ID",
    dupCalIds.length,
    `تم تجاهل ${dupCalIds.length} تقويم مكرر.`,
    `Ignored ${dupCalIds.length} duplicate calendar ID(s).`,
    dupCalIds
  );

  // 2. Parse PROJWBS for selected project
  const wbsMap = new Map<string, XerWbsNode>();
  const dupWbsIds: string[] = [];
  for (const r of tables.get("PROJWBS")?.rows ?? []) {
    const projId = (r.proj_id ?? "").trim();
    if (projId !== selectedProject.p6ProjId) continue;

    const wbsId = (r.wbs_id ?? "").trim();
    if (!wbsId) continue;
    if (wbsMap.has(wbsId)) {
      dupWbsIds.push(wbsId);
      continue;
    }
    const parentRaw = (r.parent_wbs_id ?? "").trim();
    const projNodeFlag = (r.proj_node_flag ?? "").trim().toUpperCase() === "Y";
    wbsMap.set(wbsId, {
      p6WbsId: wbsId,
      p6ProjId: projId,
      parentWbsId: parentRaw && parentRaw !== wbsId ? parentRaw : null,
      projNodeFlag,
      wbsShortName: (r.wbs_short_name ?? "").trim(),
      wbsName: (r.wbs_name ?? "").trim() || (r.wbs_short_name ?? "").trim() || wbsId,
      depth: 0,
      isOrphan: false,
      taskCount: 0,
      criticalCount: 0,
      milestoneCount: 0,
    });
  }
  if (wbsMap.size > XER_LIMITS.maxWbsNodes) {
    return makeError("err_limit_wbs", locale);
  }
  addWarning(
    warnings,
    "DUPLICATE_WBS_ID",
    dupWbsIds.length,
    `تم العثور على ${dupWbsIds.length} معرف WBS مكرر.`,
    `Found ${dupWbsIds.length} duplicate WBS ID(s).`,
    dupWbsIds
  );

  // Compute WBS depth and orphan nodes
  const orphanWbsIds: string[] = [];
  for (const node of wbsMap.values()) {
    if (node.parentWbsId && !wbsMap.has(node.parentWbsId)) {
      node.isOrphan = true;
      orphanWbsIds.push(node.p6WbsId);
    }
  }
  for (const node of wbsMap.values()) {
    let depth = 0;
    let cur = node.parentWbsId;
    const seen = new Set<string>([node.p6WbsId]);
    while (cur && wbsMap.has(cur) && !seen.has(cur) && depth < 50) {
      seen.add(cur);
      depth += 1;
      cur = wbsMap.get(cur)?.parentWbsId ?? null;
    }
    node.depth = depth;
  }
  addWarning(
    warnings,
    "ORPHAN_WBS",
    orphanWbsIds.length,
    `يوجد ${orphanWbsIds.length} عنصر WBS بدون أب موجود داخل المشروع.`,
    `Found ${orphanWbsIds.length} orphan WBS node(s) whose parent is missing.`,
    orphanWbsIds
  );

  // 3. Parse TASK for selected project
  const activities: XerActivity[] = [];
  const taskIds = new Set<string>();
  const dupTaskIds: string[] = [];
  const missingCalendarTasks: string[] = [];
  const missingFloatTasks: string[] = [];

  let milestoneCount = 0;
  let criticalCount = 0;
  let nearCriticalCount = 0;
  let completedCount = 0;
  let earliestStart: string | null = null;
  let latestFinish: string | null = null;

  for (const r of tables.get("TASK")?.rows ?? []) {
    const projId = (r.proj_id ?? "").trim();
    if (projId !== selectedProject.p6ProjId) continue;

    const taskId = (r.task_id ?? "").trim();
    if (!taskId) continue;

    if (taskIds.has(taskId)) {
      dupTaskIds.push(taskId);
      continue;
    }
    taskIds.add(taskId);

    const taskCode = (r.task_code ?? "").trim() || taskId;
    const taskName = (r.task_name ?? "").trim() || taskCode;
    const taskType = (r.task_type ?? "").trim();
    const statusCode = (r.status_code ?? "").trim();
    const wbsId = (r.wbs_id ?? "").trim() || null;
    const clndrId = (r.clndr_id ?? "").trim() || null;
    const calendar = clndrId ? calendarMap.get(clndrId) : undefined;
    const dayHrCnt = calendar?.dayHrCnt ?? null;

    if (dayHrCnt === null) {
      missingCalendarTasks.push(taskCode);
    }

    const targetStartDate = parseXerDate(r.target_start_date);
    const targetEndDate = parseXerDate(r.target_end_date);
    const earlyStartDate = parseXerDate(r.early_start_date);
    const earlyEndDate = parseXerDate(r.early_end_date);
    const lateStartDate = parseXerDate(r.late_start_date);
    const lateEndDate = parseXerDate(r.late_end_date);
    const actStartDate = parseXerDate(r.act_start_date);
    const actEndDate = parseXerDate(r.act_end_date);
    const cstrType = (r.cstr_type ?? "").trim() || null;
    const cstrDate = parseXerDate(r.cstr_date);
    const cstrType2 = (r.cstr_type2 ?? "").trim() || null;
    const cstrDate2 = parseXerDate(r.cstr_date2);

    const targetDrtnHrCnt = parseNullableNumber(r.target_drtn_hr_cnt);
    const remainDrtnHrCnt = parseNullableNumber(r.remain_drtn_hr_cnt);
    // CRITICAL RULE: empty float stays null, NEVER becomes 0
    const totalFloatHrCnt = parseNullableNumber(r.total_float_hr_cnt);
    const freeFloatHrCnt = parseNullableNumber(r.free_float_hr_cnt);

    const drivingPathFlag = (r.driving_path_flag ?? "").trim().toUpperCase() === "Y";
    const isMilestone = taskType === "TT_Mile" || taskType === "TT_FinMile";
    const isComplete = statusCode === "TK_Complete";
    const isSummaryOrLoe = taskType === "TT_LOE" || taskType === "TT_WBS";

    if (!isComplete && !isSummaryOrLoe && totalFloatHrCnt === null) {
      missingFloatTasks.push(taskCode);
    }

    const critByFloat = totalFloatHrCnt !== null && totalFloatHrCnt <= 0;
    const critByDriving = drivingPathFlag;
    const isCritical = !isComplete && !isSummaryOrLoe && (critByFloat || critByDriving);

    let criticalReason: XerCriticalReason = null;
    if (isCritical) {
      criticalReason = critByFloat && critByDriving ? "both" : critByFloat ? "float" : "driving";
    }

    const totalFloatWorkDays =
      totalFloatHrCnt !== null && dayHrCnt !== null && dayHrCnt > 0
        ? roundTo2(totalFloatHrCnt / dayHrCnt)
        : null;
    const freeFloatWorkDays =
      freeFloatHrCnt !== null && dayHrCnt !== null && dayHrCnt > 0
        ? roundTo2(freeFloatHrCnt / dayHrCnt)
        : null;
    const targetDurationWorkDays =
      targetDrtnHrCnt !== null && dayHrCnt !== null && dayHrCnt > 0
        ? roundTo2(targetDrtnHrCnt / dayHrCnt)
        : null;
    const remainDurationWorkDays =
      remainDrtnHrCnt !== null && dayHrCnt !== null && dayHrCnt > 0
        ? roundTo2(remainDrtnHrCnt / dayHrCnt)
        : null;

    const isNearCritical =
      !isComplete &&
      !isSummaryOrLoe &&
      !isCritical &&
      totalFloatWorkDays !== null &&
      totalFloatWorkDays > 0 &&
      totalFloatWorkDays <= 5;

    if (isMilestone) milestoneCount += 1;
    if (isCritical) criticalCount += 1;
    if (isNearCritical) nearCriticalCount += 1;
    if (isComplete) completedCount += 1;

    const startCandidate = targetStartDate ?? earlyStartDate ?? actStartDate;
    const finishCandidate = targetEndDate ?? earlyEndDate ?? actEndDate;
    if (startCandidate && (!earliestStart || startCandidate < earliestStart)) {
      earliestStart = startCandidate;
    }
    if (finishCandidate && (!latestFinish || finishCandidate > latestFinish)) {
      latestFinish = finishCandidate;
    }

    if (wbsId && wbsMap.has(wbsId)) {
      const wbsNode = wbsMap.get(wbsId)!;
      wbsNode.taskCount += 1;
      if (isCritical) wbsNode.criticalCount += 1;
      if (isMilestone) wbsNode.milestoneCount += 1;
    }

    activities.push({
      p6TaskId: taskId,
      p6ProjId: projId,
      wbsId,
      clndrId,
      dayHrCnt,
      taskCode,
      taskName,
      taskType,
      statusCode,
      targetStartDate,
      targetEndDate,
      earlyStartDate,
      earlyEndDate,
      lateStartDate,
      lateEndDate,
      actStartDate,
      actEndDate,
      cstrType,
      cstrDate,
      cstrType2,
      cstrDate2,
      targetDrtnHrCnt,
      remainDrtnHrCnt,
      totalFloatHrCnt,
      freeFloatHrCnt,
      drivingPathFlag,
      isMilestone,
      isCritical,
      criticalReason,
      totalFloatWorkDays,
      freeFloatWorkDays,
      targetDurationWorkDays,
      remainDurationWorkDays,
      isNearCritical,
    });
  }

  if (activities.length === 0) {
    return makeError("err_no_tasks", locale);
  }
  if (activities.length > XER_LIMITS.maxTasks) {
    return makeError("err_limit_tasks", locale);
  }

  addWarning(
    warnings,
    "DUPLICATE_TASK_ID",
    dupTaskIds.length,
    `تم تجاهل ${dupTaskIds.length} نشاط مكرر بنفس task_id.`,
    `Ignored ${dupTaskIds.length} duplicate task_id row(s).`,
    dupTaskIds
  );
  addWarning(
    warnings,
    "MISSING_CALENDAR",
    missingCalendarTasks.length,
    `يوجد ${missingCalendarTasks.length} نشاط بدون تقويم صالح (سيتم عرض الساعات بدلاً من الأيام).`,
    `${missingCalendarTasks.length} task(s) lack a valid calendar day_hr_cnt (hours will be shown instead of days).`,
    missingCalendarTasks
  );
  addWarning(
    warnings,
    "MISSING_TOTAL_FLOAT",
    missingFloatTasks.length,
    `يوجد ${missingFloatTasks.length} نشاط غير مكتمل بدون قيمة Total Float (تم إبقاؤها فارغة).`,
    `${missingFloatTasks.length} incomplete task(s) have empty Total Float (preserved as N/A).`,
    missingFloatTasks
  );

  // 4. Parse TASKPRED (only links belonging to tasks in selected project)
  const predecessors: XerPredecessor[] = [];
  const danglingLinks: string[] = [];
  const invalidPredTypes: string[] = [];

  for (const r of tables.get("TASKPRED")?.rows ?? []) {
    const taskId = (r.task_id ?? "").trim();
    const predTaskId = (r.pred_task_id ?? "").trim();
    if (!taskId || !predTaskId) continue;

    const taskInProj = taskIds.has(taskId);
    const predInProj = taskIds.has(predTaskId);

    // Ignore links completely outside the selected project (common in multi-project XERs)
    if (!taskInProj && !predInProj) continue;

    if (!taskInProj || !predInProj) {
      danglingLinks.push(`${predTaskId}->${taskId}`);
      continue;
    }

    const predType = normalizePredType(r.pred_type);
    if (!predType) {
      invalidPredTypes.push(`${predTaskId}->${taskId}:${r.pred_type ?? ""}`);
      continue;
    }

    predecessors.push({
      taskId,
      predTaskId,
      predType,
      lagHrCnt: parseNullableNumber(r.lag_hr_cnt),
    });
  }

  if (predecessors.length > XER_LIMITS.maxPredecessors) {
    return makeError("err_limit_preds", locale);
  }

  addWarning(
    warnings,
    "DANGLING_PREDECESSOR",
    danglingLinks.length,
    `تم استبعاد ${danglingLinks.length} علاقة تشير إلى نشاط غير موجود بالمشروع.`,
    `Skipped ${danglingLinks.length} dangling predecessor link(s) pointing outside the project.`,
    danglingLinks
  );
  addWarning(
    warnings,
    "INVALID_PRED_TYPE",
    invalidPredTypes.length,
    `تم استبعاد ${invalidPredTypes.length} علاقة بنوع غير مدعوم.`,
    `Skipped ${invalidPredTypes.length} link(s) with unsupported predecessor type.`,
    invalidPredTypes
  );

  // 5. Cycle detection
  const cycles = detectCycles(taskIds, predecessors);
  addWarning(
    warnings,
    "CYCLE_DETECTED",
    cycles.count,
    `تم رصد ${cycles.count} حلقة منطقية (Cycle) في العلاقات السابقة.`,
    `Detected ${cycles.count} circular dependency link(s) in TASKPRED.`,
    cycles.samples
  );

  // Order WBS tree in natural traversal order
  const wbsNodes = Array.from(wbsMap.values()).sort((a, b) => {
    if (a.depth !== b.depth) return a.depth - b.depth;
    return a.wbsShortName.localeCompare(b.wbsShortName);
  });

  const usedCalendars = Array.from(calendarMap.values());

  const rangeStart = selectedProject.planStartDate ?? earliestStart;
  const rangeEnd = selectedProject.planEndDate ?? selectedProject.scdEndDate ?? latestFinish;
  const calendarDaysDuration =
    rangeStart && rangeEnd && rangeEnd >= rangeStart
      ? diffCalendarDays(rangeStart, rangeEnd)
      : null;

  return {
    ok: true,
    encodingUsed,
    headerVersion,
    availableProjects,
    selectedProject,
    calendars: usedCalendars,
    wbsNodes,
    activities,
    predecessors,
    warnings,
    summary: {
      taskCount: activities.length,
      milestoneCount,
      criticalCount,
      nearCriticalCount,
      completedCount,
      missingFloatCount: missingFloatTasks.length,
      missingCalendarCount: missingCalendarTasks.length,
      wbsCount: wbsNodes.length,
      predecessorCount: predecessors.length,
      calendarDaysDuration,
      earliestStart: rangeStart,
      latestFinish: rangeEnd,
      dataDate: selectedProject.dataDate,
    },
  };
}
