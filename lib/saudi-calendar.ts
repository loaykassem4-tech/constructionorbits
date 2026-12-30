/**
 * Deterministic Saudi Arabia + Primavera P6 Calendar Engine.
 *
 * Rules:
 * - Pure deterministic TypeScript. No LLM/AI calls, no DB calls.
 * - All date arithmetic uses `YYYY-MM-DD` strings with UTC math (zero DST drift).
 * - `Asia/Riyadh` is used ONLY to resolve "today" via `getRiyadhTodayIso()`.
 * - An activity's imported P6 calendar (work week + working/non-working exceptions)
 *   ALWAYS wins over the Saudi fallback calendar.
 * - Every fallback or assumption emits `{ code, severity, activityId?, params }`.
 */

export type ScheduleWarningSeverity = "info" | "warning" | "error";

export interface ScheduleWarning {
  code: string;
  severity: ScheduleWarningSeverity;
  activityId?: string;
  params: Record<string, string | number | boolean | null>;
}

export type FridayCompensationPolicy = "thursday" | "saturday" | "none";

export interface SaudiHijriYearConfig {
  year: number;
  ramadanStart: string; // YYYY-MM-DD (inclusive)
  ramadanEnd: string; // YYYY-MM-DD (inclusive, 29th/30th Ramadan)
  eidAlFitrStart: string; // YYYY-MM-DD (inclusive, day after 29 Ramadan)
  eidAlFitrDays: number; // 4 days
  eidAlAdhaStart: string; // YYYY-MM-DD (inclusive, Day of Arafah)
  eidAlAdhaDays: number; // 4 days
  source: string;
  confirmed: boolean;
}

/**
 * Typed per-year Saudi Ramadan & Eid calendar config (2026–2029).
 * Dates are Umm al-Qura astronomical projections; `confirmed` is false until
 * official Saudi moonsighting / royal decree confirmation.
 */
export const DEFAULT_SAUDI_HIJRI_YEARS: Readonly<
  Record<number, Readonly<SaudiHijriYearConfig>>
> = {
  2026: {
    year: 2026,
    ramadanStart: "2026-02-18",
    ramadanEnd: "2026-03-19",
    eidAlFitrStart: "2026-03-20",
    eidAlFitrDays: 4,
    eidAlAdhaStart: "2026-05-26",
    eidAlAdhaDays: 4,
    source: "Umm al-Qura 1447 AH astronomical projection (moonsighting pending)",
    confirmed: false,
  },
  2027: {
    year: 2027,
    ramadanStart: "2027-02-08",
    ramadanEnd: "2027-03-08",
    eidAlFitrStart: "2027-03-09",
    eidAlFitrDays: 4,
    eidAlAdhaStart: "2027-05-16",
    eidAlAdhaDays: 4,
    source: "Umm al-Qura 1448 AH astronomical projection (moonsighting pending)",
    confirmed: false,
  },
  2028: {
    year: 2028,
    ramadanStart: "2028-01-28",
    ramadanEnd: "2028-02-25",
    eidAlFitrStart: "2028-02-26",
    eidAlFitrDays: 4,
    eidAlAdhaStart: "2028-05-04",
    eidAlAdhaDays: 4,
    source: "Umm al-Qura 1449 AH astronomical projection (moonsighting pending)",
    confirmed: false,
  },
  2029: {
    year: 2029,
    ramadanStart: "2029-01-16",
    ramadanEnd: "2029-02-13",
    eidAlFitrStart: "2029-02-14",
    eidAlFitrDays: 4,
    eidAlAdhaStart: "2029-04-23",
    eidAlAdhaDays: 4,
    source: "Umm al-Qura 1450 AH astronomical projection (moonsighting pending)",
    confirmed: false,
  },
};

export interface SaudiCalendarOptions {
  /** Working hours per day for Saudi fallback calendar (default 8). */
  dayHrCnt?: number;
  /** Compensation policy when Founding Day (02-22) or National Day (09-23) falls on Friday (outside Eid). Default: "saturday". */
  fridayCompensation?: FridayCompensationPolicy;
  /** Optional per-year override map (e.g. confirmed official dates or additional years). */
  yearConfigs?: Readonly<Record<number, Readonly<SaudiHijriYearConfig>>>;
}

export interface P6CalendarInput {
  id: string;
  name: string;
  dayHrCnt: number | null;
  clndrData?: string | null;
}

export interface ResolvedCalendar {
  id: string;
  name: string;
  source: "p6" | "saudi_fallback";
  dayHrCnt: number;
  /** Working weekdays in JS UTC day-of-week index: 0=Sun, 1=Mon, ..., 5=Fri, 6=Sat. */
  workingWeekdays: ReadonlySet<number>;
  /** Explicit non-working ISO dates (YYYY-MM-DD), e.g., P6 holiday exceptions. */
  nonWorkingExceptions: ReadonlySet<string>;
  /** Explicit working ISO dates (YYYY-MM-DD), e.g., P6 working-day overrides. */
  workingExceptions: ReadonlySet<string>;
  /** Present only when `source === "saudi_fallback"`. */
  saudiConfig?: {
    fridayCompensation: FridayCompensationPolicy;
    yearConfigs: Readonly<Record<number, Readonly<SaudiHijriYearConfig>>>;
  };
}

export class CalendarError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "CalendarError";
    this.code = code;
  }
}

// ============================================================================
// Pure UTC YYYY-MM-DD Date Arithmetic
// ============================================================================

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;
const EXCEL_EPOCH_UTC_MS = Date.UTC(1899, 11, 30);

export function isValidIsoDate(iso: string): boolean {
  const m = ISO_DATE_RE.exec(iso);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === mo &&
    dt.getUTCDate() === d
  );
}

const ISO_TO_MS_CACHE = new Map<string, number>();
const MS_TO_ISO_CACHE = new Map<number, string>();
const DATE_CACHE_LIMIT = 30_000;

export function isoToUtcMs(iso: string): number {
  const cached = ISO_TO_MS_CACHE.get(iso);
  if (cached !== undefined) return cached;

  const m = ISO_DATE_RE.exec(iso);
  if (!m) {
    throw new CalendarError("INVALID_ISO_DATE", `Invalid ISO date: "${iso}"`);
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const dt = new Date(ms);
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() + 1 !== mo ||
    dt.getUTCDate() !== d
  ) {
    throw new CalendarError("INVALID_ISO_DATE", `Invalid calendar date: "${iso}"`);
  }
  if (ISO_TO_MS_CACHE.size < DATE_CACHE_LIMIT) {
    ISO_TO_MS_CACHE.set(iso, ms);
    MS_TO_ISO_CACHE.set(ms, iso);
  }
  return ms;
}

export function utcMsToIso(ms: number): string {
  const cached = MS_TO_ISO_CACHE.get(ms);
  if (cached !== undefined) return cached;

  const dt = new Date(ms);
  const y = String(dt.getUTCFullYear()).padStart(4, "0");
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  const iso = `${y}-${m}-${d}`;
  if (MS_TO_ISO_CACHE.size < DATE_CACHE_LIMIT) {
    MS_TO_ISO_CACHE.set(ms, iso);
    ISO_TO_MS_CACHE.set(iso, ms);
  }
  return iso;
}

export function addCalendarDays(iso: string, days: number): string {
  return utcMsToIso(isoToUtcMs(iso) + days * MS_PER_DAY);
}

export function diffCalendarDays(a: string, b: string): number {
  return Math.round((isoToUtcMs(b) - isoToUtcMs(a)) / MS_PER_DAY);
}

export function getUtcDayOfWeek(iso: string): number {
  // 1970-01-01 (day 0) was Thursday (4)
  const dayIndex = Math.trunc(isoToUtcMs(iso) / MS_PER_DAY);
  return (((dayIndex + 4) % 7) + 7) % 7;
}

export function excelSerialToIso(serial: number): string {
  return utcMsToIso(EXCEL_EPOCH_UTC_MS + Math.trunc(serial) * MS_PER_DAY);
}

export function isoToExcelSerial(iso: string): number {
  return Math.round((isoToUtcMs(iso) - EXCEL_EPOCH_UTC_MS) / MS_PER_DAY);
}

/**
 * Resolves "today" strictly in Asia/Riyadh timezone (UTC+3).
 * Never used to silently default a missing schedule data date.
 */
export function getRiyadhTodayIso(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

// ============================================================================
// Primavera P6 `clndr_data` S-Expression Parser
// ============================================================================

interface SExprNode {
  header: string;
  children: SExprNode[];
}

function parseSExpr(input: string): SExprNode[] {
  const roots: SExprNode[] = [];
  const stack: SExprNode[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];
    if (ch === "(") {
      i += 1;
      const start = i;
      while (i < len && input[i] !== "(" && input[i] !== ")") {
        i += 1;
      }
      const header = input.slice(start, i).trim();
      const node: SExprNode = { header, children: [] };
      if (stack.length > 0) {
        stack[stack.length - 1].children.push(node);
      } else {
        roots.push(node);
      }
      stack.push(node);
    } else if (ch === ")") {
      stack.pop();
      i += 1;
    } else {
      i += 1;
    }
  }
  return roots;
}

function findNodeByToken(nodes: SExprNode[], token: string): SExprNode | null {
  const queue: SExprNode[] = [...nodes];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.header.includes(`||${token}`) || cur.header === token) {
      return cur;
    }
    for (const child of cur.children) {
      queue.push(child);
    }
  }
  return null;
}

function nodeHasWorkInterval(node: SExprNode): boolean {
  const queue: SExprNode[] = [node];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    // P6 shift interval format: `s|08:00|f|12:00` or `f|17:00|s|08:00`
    if (/\bs\|\d{1,2}:\d{2}\b/.test(cur.header) && /\bf\|\d{1,2}:\d{2}\b/.test(cur.header)) {
      return true;
    }
    for (const child of cur.children) {
      queue.push(child);
    }
  }
  return false;
}

function extractExcelSerialFromNode(node: SExprNode): number | null {
  const queue: SExprNode[] = [node];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const match = /\bd\|(\d+)\b/.exec(cur.header);
    if (match) {
      const serial = Number(match[1]);
      if (Number.isFinite(serial) && serial > 0) {
        return serial;
      }
    }
    for (const child of cur.children) {
      queue.push(child);
    }
  }
  return null;
}

export interface ParsedP6CalendarData {
  workingWeekdays: Set<number>;
  nonWorkingExceptions: Set<string>;
  workingExceptions: Set<string>;
}

/**
 * Parses Primavera P6 `CALENDAR.clndr_data` s-expression for:
 * - `DaysOfWeek` (P6 1=Sun..7=Sat -> JS 0=Sun..6=Sat)
 * - `Exceptions` (Excel serial date `d|NNNNN`; with shift intervals = working override, without = non-working)
 *
 * Returns `null` if `clndr_data` is empty or does not contain a `DaysOfWeek` section.
 */
export function parseP6CalendarData(clndrData: string | null | undefined): ParsedP6CalendarData | null {
  if (!clndrData || clndrData.trim().length === 0) {
    return null;
  }

  const roots = parseSExpr(clndrData);
  const daysOfWeekNode = findNodeByToken(roots, "DaysOfWeek");
  if (!daysOfWeekNode || daysOfWeekNode.children.length === 0) {
    return null;
  }

  const workingWeekdays = new Set<number>();
  let parsedAnyWeekday = false;

  for (const dayNode of daysOfWeekNode.children) {
    // Expected header like `0||1` .. `0||7` (1=Sun .. 7=Sat)
    const parts = dayNode.header.split("||");
    const dayToken = parts[parts.length - 1]?.trim();
    const p6DayNum = Number(dayToken);
    if (!Number.isInteger(p6DayNum) || p6DayNum < 1 || p6DayNum > 7) {
      continue;
    }
    parsedAnyWeekday = true;
    if (nodeHasWorkInterval(dayNode)) {
      // P6: 1=Sun -> JS 0, 2=Mon -> 1, ..., 7=Sat -> 6
      workingWeekdays.add(p6DayNum - 1);
    }
  }

  if (!parsedAnyWeekday) {
    return null;
  }

  const nonWorkingExceptions = new Set<string>();
  const workingExceptions = new Set<string>();

  const exceptionsNode = findNodeByToken(roots, "Exceptions");
  if (exceptionsNode) {
    for (const excNode of exceptionsNode.children) {
      const serial = extractExcelSerialFromNode(excNode);
      if (serial === null) continue;
      const iso = excelSerialToIso(serial);
      if (nodeHasWorkInterval(excNode)) {
        workingExceptions.add(iso);
        nonWorkingExceptions.delete(iso);
      } else {
        nonWorkingExceptions.add(iso);
        workingExceptions.delete(iso);
      }
    }
  }

  return {
    workingWeekdays,
    nonWorkingExceptions,
    workingExceptions,
  };
}

// ============================================================================
// Saudi Fallback Calendar & Holiday Resolution
// ============================================================================

const SAUDI_WORKING_WEEKDAYS: ReadonlySet<number> = new Set([0, 1, 2, 3, 4, 6]); // Sat-Thu (Fri=5 off)

function computeSaudiHolidaysForYear(
  year: number,
  config: NonNullable<ResolvedCalendar["saudiConfig"]>,
  warnings?: ScheduleWarning[],
  warnedYears?: Set<string>
): ReadonlySet<string> {
  const holidays = new Set<string>();
  const eidDates = new Set<string>();
  const yearCfg = config.yearConfigs[year];

  if (!yearCfg) {
    const key = `MISSING:${year}`;
    if (warnings && (!warnedYears || !warnedYears.has(key))) {
      warnedYears?.add(key);
      warnings.push({
        code: "SAUDI_CALENDAR_YEAR_MISSING",
        severity: "warning",
        params: { year },
      });
    }
  } else {
    if (!yearCfg.confirmed) {
      const key = `UNCONFIRMED:${year}`;
      if (warnings && (!warnedYears || !warnedYears.has(key))) {
        warnedYears?.add(key);
        warnings.push({
          code: "SAUDI_CALENDAR_YEAR_UNCONFIRMED",
          severity: "warning",
          params: { year, source: yearCfg.source },
        });
      }
    }
    for (let i = 0; i < yearCfg.eidAlFitrDays; i += 1) {
      const d = addCalendarDays(yearCfg.eidAlFitrStart, i);
      holidays.add(d);
      eidDates.add(d);
    }
    for (let i = 0; i < yearCfg.eidAlAdhaDays; i += 1) {
      const d = addCalendarDays(yearCfg.eidAlAdhaStart, i);
      holidays.add(d);
      eidDates.add(d);
    }
  }

  // Fixed national holidays: Founding Day (02-22) and National Day (09-23)
  const fixedHolidays = [
    { name: "founding_day", iso: `${String(year).padStart(4, "0")}-02-22` },
    { name: "national_day", iso: `${String(year).padStart(4, "0")}-09-23` },
  ];

  for (const h of fixedHolidays) {
    holidays.add(h.iso);

    // Inside an Eid -> NO compensation
    if (eidDates.has(h.iso)) {
      continue;
    }

    // On Friday -> explicit configurable compensation day
    if (getUtcDayOfWeek(h.iso) === 5 && config.fridayCompensation !== "none") {
      const compOffset = config.fridayCompensation === "thursday" ? -1 : 1;
      const compDate = addCalendarDays(h.iso, compOffset);
      if (!eidDates.has(compDate)) {
        holidays.add(compDate);
      }
    }
  }

  return holidays;
}

export function createSaudiFallbackCalendar(
  options?: SaudiCalendarOptions
): ResolvedCalendar {
  const dayHrCnt =
    options?.dayHrCnt !== undefined && options.dayHrCnt > 0
      ? options.dayHrCnt
      : 8;

  return {
    id: "SAUDI_FALLBACK",
    name: "Saudi Standard Fallback (Sat-Thu, 8h/day)",
    source: "saudi_fallback",
    dayHrCnt,
    workingWeekdays: SAUDI_WORKING_WEEKDAYS,
    nonWorkingExceptions: new Set<string>(),
    workingExceptions: new Set<string>(),
    saudiConfig: {
      fridayCompensation: options?.fridayCompensation ?? "saturday",
      yearConfigs: options?.yearConfigs ?? DEFAULT_SAUDI_HIJRI_YEARS,
    },
  };
}

/**
 * Resolves a P6 calendar into a `ResolvedCalendar`.
 * - If P6 `clndrData` parses cleanly, it ALWAYS wins (work week + exceptions).
 * - If `clndrData` is missing or unparseable, falls back to the Saudi calendar
 *   and emits a structured warning.
 * - Throws `CalendarError("CALENDAR_NO_WORKING_DAYS", ...)` if the resulting
 *   calendar has zero working days.
 */
export function resolveCalendar(
  p6Calendar: P6CalendarInput | null | undefined,
  options?: {
    activityId?: string;
    saudiOptions?: SaudiCalendarOptions;
    warnings?: ScheduleWarning[];
  }
): ResolvedCalendar {
  const warnings = options?.warnings;

  if (!p6Calendar) {
    warnings?.push({
      code: "CALENDAR_FALLBACK_SAUDI",
      severity: "warning",
      activityId: options?.activityId,
      params: { reason: "missing_calendar" },
    });
    return createSaudiFallbackCalendar(options?.saudiOptions);
  }

  const parsed = parseP6CalendarData(p6Calendar.clndrData);
  if (!parsed) {
    const reason = p6Calendar.clndrData ? "unparseable_clndr_data" : "missing_clndr_data";
    warnings?.push({
      code: "CALENDAR_FALLBACK_SAUDI",
      severity: "warning",
      activityId: options?.activityId,
      params: {
        calendarId: p6Calendar.id,
        calendarName: p6Calendar.name,
        reason,
      },
    });
    const fallbackDayHr =
      p6Calendar.dayHrCnt !== null && p6Calendar.dayHrCnt > 0
        ? p6Calendar.dayHrCnt
        : options?.saudiOptions?.dayHrCnt ?? 8;
    return createSaudiFallbackCalendar({
      ...options?.saudiOptions,
      dayHrCnt: fallbackDayHr,
    });
  }

  if (parsed.workingWeekdays.size === 0 && parsed.workingExceptions.size === 0) {
    throw new CalendarError(
      "CALENDAR_NO_WORKING_DAYS",
      `Calendar "${p6Calendar.id}" (${p6Calendar.name}) has no working days.`
    );
  }

  let dayHrCnt = p6Calendar.dayHrCnt;
  if (dayHrCnt === null || !Number.isFinite(dayHrCnt) || dayHrCnt <= 0) {
    dayHrCnt = 8;
    warnings?.push({
      code: "CALENDAR_DEFAULT_DAY_HOURS",
      severity: "warning",
      activityId: options?.activityId,
      params: { calendarId: p6Calendar.id, assumedDayHrCnt: 8 },
    });
  }

  return {
    id: p6Calendar.id,
    name: p6Calendar.name,
    source: "p6",
    dayHrCnt,
    workingWeekdays: parsed.workingWeekdays,
    nonWorkingExceptions: parsed.nonWorkingExceptions,
    workingExceptions: parsed.workingExceptions,
  };
}

// ============================================================================
// Calendar Helpers (Validation, Working Day Checks & Stepping)
// ============================================================================

const MAX_SEARCH_DAYS = 3650; // 10-year safety cap against pathological calendars

function assertCalendarHasWorkingDays(calendar: ResolvedCalendar): void {
  if (calendar.workingWeekdays.size === 0 && calendar.workingExceptions.size === 0) {
    throw new CalendarError(
      "CALENDAR_NO_WORKING_DAYS",
      `Calendar "${calendar.id}" has no working days.`
    );
  }
}

export interface CalendarEvalContext {
  warnings?: ScheduleWarning[];
  warnedYears?: Set<string>;
  holidayCache?: Map<number, ReadonlySet<string>>;
}

export function isWorkingDay(
  dateIso: string,
  calendar: ResolvedCalendar,
  ctx?: CalendarEvalContext
): boolean {
  assertCalendarHasWorkingDays(calendar);
  // Validate ISO format
  const dow = getUtcDayOfWeek(dateIso);

  // Explicit exceptions always take precedence over weekday & Saudi rules
  if (calendar.workingExceptions.has(dateIso)) {
    return true;
  }
  if (calendar.nonWorkingExceptions.has(dateIso)) {
    return false;
  }

  if (!calendar.workingWeekdays.has(dow)) {
    return false;
  }

  if (calendar.source === "saudi_fallback" && calendar.saudiConfig) {
    const year = Number(dateIso.slice(0, 4));
    let yearHolidays = ctx?.holidayCache?.get(year);
    if (!yearHolidays) {
      yearHolidays = computeSaudiHolidaysForYear(
        year,
        calendar.saudiConfig,
        ctx?.warnings,
        ctx?.warnedYears
      );
      ctx?.holidayCache?.set(year, yearHolidays);
    }
    if (yearHolidays.has(dateIso)) {
      return false;
    }
  }

  return true;
}

/**
 * Returns the first working day ON OR AFTER `dateIso`.
 */
export function nextWorkingDay(
  dateIso: string,
  calendar: ResolvedCalendar,
  ctx?: CalendarEvalContext
): string {
  assertCalendarHasWorkingDays(calendar);
  let ms = isoToUtcMs(dateIso);
  for (let i = 0; i <= MAX_SEARCH_DAYS; i += 1) {
    const candidate = utcMsToIso(ms);
    if (isWorkingDay(candidate, calendar, ctx)) {
      return candidate;
    }
    ms += MS_PER_DAY;
  }
  throw new CalendarError(
    "CALENDAR_NO_WORKING_DAYS",
    `No working day found within ${MAX_SEARCH_DAYS} days on or after ${dateIso} in calendar "${calendar.id}".`
  );
}

/**
 * Returns the last working day ON OR BEFORE `dateIso`.
 */
export function previousWorkingDay(
  dateIso: string,
  calendar: ResolvedCalendar,
  ctx?: CalendarEvalContext
): string {
  assertCalendarHasWorkingDays(calendar);
  let ms = isoToUtcMs(dateIso);
  for (let i = 0; i <= MAX_SEARCH_DAYS; i += 1) {
    const candidate = utcMsToIso(ms);
    if (isWorkingDay(candidate, calendar, ctx)) {
      return candidate;
    }
    ms -= MS_PER_DAY;
  }
  throw new CalendarError(
    "CALENDAR_NO_WORKING_DAYS",
    `No working day found within ${MAX_SEARCH_DAYS} days on or before ${dateIso} in calendar "${calendar.id}".`
  );
}

/**
 * Steps by working days:
 * - `n === 0`: returns `dateIso` unchanged.
 * - `n > 0`: returns the `n`th working day STRICTLY AFTER `dateIso`.
 * - `n < 0`: returns the `|n|`th working day STRICTLY BEFORE `dateIso`.
 */
export function addWorkingDays(
  dateIso: string,
  n: number,
  calendar: ResolvedCalendar,
  ctx?: CalendarEvalContext
): string {
  assertCalendarHasWorkingDays(calendar);
  let ms = isoToUtcMs(dateIso);
  if (n === 0) {
    return dateIso;
  }

  let remaining = Math.abs(Math.trunc(n));
  const dir = n > 0 ? 1 : -1;

  // O(1) full-week jump fast-path for P6 calendars without date exceptions
  if (
    calendar.source === "p6" &&
    calendar.nonWorkingExceptions.size === 0 &&
    calendar.workingExceptions.size === 0 &&
    calendar.workingWeekdays.size > 0
  ) {
    const perWeek = calendar.workingWeekdays.size;
    if (remaining > perWeek) {
      const fullWeeks = Math.floor((remaining - 1) / perWeek);
      ms += dir * fullWeeks * 7 * MS_PER_DAY;
      remaining -= fullWeeks * perWeek;
    }
    const step = dir * MS_PER_DAY;
    while (remaining > 0) {
      ms += step;
      const dow = new Date(ms).getUTCDay();
      if (calendar.workingWeekdays.has(dow)) {
        remaining -= 1;
      }
    }
    return utcMsToIso(ms);
  }

  const step = dir * MS_PER_DAY;
  let guard = 0;
  const maxGuard = Math.max(MAX_SEARCH_DAYS, remaining * 10 + MAX_SEARCH_DAYS);

  while (remaining > 0) {
    ms += step;
    guard += 1;
    if (guard > maxGuard) {
      throw new CalendarError(
        "CALENDAR_NO_WORKING_DAYS",
        `Unable to step ${n} working days from ${dateIso} in calendar "${calendar.id}".`
      );
    }
    const candidate = utcMsToIso(ms);
    if (isWorkingDay(candidate, calendar, ctx)) {
      remaining -= 1;
      if (remaining === 0) {
        return candidate;
      }
    }
  }

  return utcMsToIso(ms);
}

/**
 * Inverse of `addWorkingDays`: subtracts `n` working days from `dateIso`.
 */
export function subtractWorkingDays(
  dateIso: string,
  n: number,
  calendar: ResolvedCalendar,
  ctx?: CalendarEvalContext
): string {
  return addWorkingDays(dateIso, -n, calendar, ctx);
}

/**
 * Signed count of working days in the half-open interval `[a, b)`:
 * - `a === b` -> 0
 * - `a < b` -> positive count of working days `d` with `a <= d < b`
 * - `a > b` -> negative of `workingDaysBetween(b, a)`
 */
export function workingDaysBetween(
  a: string,
  b: string,
  calendar: ResolvedCalendar,
  ctx?: CalendarEvalContext
): number {
  assertCalendarHasWorkingDays(calendar);
  const aMs = isoToUtcMs(a);
  const bMs = isoToUtcMs(b);
  if (aMs === bMs) return 0;

  const sign = aMs < bMs ? 1 : -1;
  let startMs = Math.min(aMs, bMs);
  const endMs = Math.max(aMs, bMs);

  // O(1) full-week jump fast-path for P6 calendars without date exceptions
  if (
    calendar.source === "p6" &&
    calendar.nonWorkingExceptions.size === 0 &&
    calendar.workingExceptions.size === 0
  ) {
    const totalDays = Math.round((endMs - startMs) / MS_PER_DAY);
    const fullWeeks = Math.floor(totalDays / 7);
    let count = fullWeeks * calendar.workingWeekdays.size;
    startMs += fullWeeks * 7 * MS_PER_DAY;
    for (let ms = startMs; ms < endMs; ms += MS_PER_DAY) {
      if (calendar.workingWeekdays.has(new Date(ms).getUTCDay())) {
        count += 1;
      }
    }
    return sign * count;
  }

  let count = 0;
  for (let ms = startMs; ms < endMs; ms += MS_PER_DAY) {
    if (isWorkingDay(utcMsToIso(ms), calendar, ctx)) {
      count += 1;
    }
  }

  return sign * count;
}

// ============================================================================
// Saudi Labor Regulatory Warnings (No Effect on Dates)
// ============================================================================

/**
 * Evaluates Saudi-specific non-date-altering regulatory warnings for an
 * inclusive date span `[startIso, endIso]`:
 * - Ramadan overlap (6 h/day, 36 h/week for Muslim workers)
 * - Summer midday outdoor work ban (15 Jun – 15 Sep, 12:00–15:00, "if outdoor")
 */
export function getSaudiRegulatoryWarnings(params: {
  startIso: string;
  endIso: string;
  activityId?: string;
  yearConfigs?: Readonly<Record<number, Readonly<SaudiHijriYearConfig>>>;
}): ScheduleWarning[] {
  const { startIso, endIso, activityId } = params;
  const yearConfigs = params.yearConfigs ?? DEFAULT_SAUDI_HIJRI_YEARS;
  if (!isValidIsoDate(startIso) || !isValidIsoDate(endIso) || endIso < startIso) {
    return [];
  }

  const startYear = Number(startIso.slice(0, 4));
  const endYear = Number(endIso.slice(0, 4));
  const warnings: ScheduleWarning[] = [];

  for (let year = startYear; year <= endYear; year += 1) {
    // 1. Ramadan overlap (6 h/day, 36 h/week for Muslim workers)
    const cfg = yearConfigs[year];
    if (cfg) {
      if (startIso <= cfg.ramadanEnd && endIso >= cfg.ramadanStart) {
        warnings.push({
          code: "SAUDI_RAMADAN_OVERLAP",
          severity: "info",
          activityId,
          params: {
            year,
            ramadanStart: cfg.ramadanStart,
            ramadanEnd: cfg.ramadanEnd,
            maxHoursPerDay: 6,
            maxHoursPerWeek: 36,
            scope: "muslim_workers",
            confirmed: cfg.confirmed,
          },
        });
      }
    }

    // 2. Summer midday outdoor work ban (15 Jun – 15 Sep, 12:00–15:00, if outdoor)
    const banStart = `${String(year).padStart(4, "0")}-06-15`;
    const banEnd = `${String(year).padStart(4, "0")}-09-15`;
    if (startIso <= banEnd && endIso >= banStart) {
      warnings.push({
        code: "SAUDI_MIDDAY_OUTDOOR_BAN",
        severity: "info",
        activityId,
        params: {
          year,
          banStart,
          banEnd,
          bannedWindow: "12:00-15:00",
          condition: "if outdoor",
        },
      });
    }
  }

  return warnings;
}
