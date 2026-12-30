import { describe, expect, it } from "vitest";
import {
  addWorkingDays,
  CalendarError,
  createSaudiFallbackCalendar,
  DEFAULT_SAUDI_HIJRI_YEARS,
  excelSerialToIso,
  getRiyadhTodayIso,
  getSaudiRegulatoryWarnings,
  isoToExcelSerial,
  isWorkingDay,
  nextWorkingDay,
  parseP6CalendarData,
  previousWorkingDay,
  resolveCalendar,
  subtractWorkingDays,
  workingDaysBetween,
  type ScheduleWarning,
} from "@/lib/saudi-calendar";

describe("lib/saudi-calendar", () => {
  it("treats Friday as off and Saturday-Thursday as working in Saudi fallback", () => {
    const cal = createSaudiFallbackCalendar();
    // 2026-01-03 is Saturday .. 2026-01-09 is Friday
    expect(isWorkingDay("2026-01-03", cal)).toBe(true); // Sat
    expect(isWorkingDay("2026-01-04", cal)).toBe(true); // Sun
    expect(isWorkingDay("2026-01-05", cal)).toBe(true); // Mon
    expect(isWorkingDay("2026-01-06", cal)).toBe(true); // Tue
    expect(isWorkingDay("2026-01-07", cal)).toBe(true); // Wed
    expect(isWorkingDay("2026-01-08", cal)).toBe(true); // Thu
    expect(isWorkingDay("2026-01-09", cal)).toBe(false); // Fri
  });

  it("observes fixed Saudi national holidays (Founding Day 02-22 & National Day 09-23)", () => {
    const cal = createSaudiFallbackCalendar();
    // 2026-02-22 is Sunday; 2026-09-23 is Wednesday
    expect(isWorkingDay("2026-02-22", cal)).toBe(false);
    expect(isWorkingDay("2026-09-23", cal)).toBe(false);
    expect(isWorkingDay("2026-02-23", cal)).toBe(true);
    expect(isWorkingDay("2026-09-24", cal)).toBe(true);
  });

  it("observes Eid al-Fitr (4 days) and Eid al-Adha (4 days) from typed year config", () => {
    const warnings: ScheduleWarning[] = [];
    const ctx = { warnings, warnedYears: new Set<string>(), holidayCache: new Map() };
    const cal = createSaudiFallbackCalendar();

    // 2026 Eid al-Fitr: 2026-03-20 .. 2026-03-23 (4 days)
    expect(isWorkingDay("2026-03-19", cal, ctx)).toBe(true);
    expect(isWorkingDay("2026-03-20", cal, ctx)).toBe(false);
    expect(isWorkingDay("2026-03-21", cal, ctx)).toBe(false);
    expect(isWorkingDay("2026-03-22", cal, ctx)).toBe(false);
    expect(isWorkingDay("2026-03-23", cal, ctx)).toBe(false);
    expect(isWorkingDay("2026-03-24", cal, ctx)).toBe(true);

    // 2026 Eid al-Adha: 2026-05-26 .. 2026-05-29 (4 days from Arafah)
    expect(isWorkingDay("2026-05-25", cal, ctx)).toBe(true);
    expect(isWorkingDay("2026-05-26", cal, ctx)).toBe(false);
    expect(isWorkingDay("2026-05-27", cal, ctx)).toBe(false);
    expect(isWorkingDay("2026-05-28", cal, ctx)).toBe(false);
    expect(isWorkingDay("2026-05-29", cal, ctx)).toBe(false);
    expect(isWorkingDay("2026-05-30", cal, ctx)).toBe(true);

    // Unconfirmed year emits structured warning once
    expect(warnings.some((w) => w.code === "SAUDI_CALENDAR_YEAR_UNCONFIRMED")).toBe(true);
  });

  it("handles Friday compensation for fixed holidays and suppresses compensation inside Eid", () => {
    // 2030-02-22 is Friday; 2028-09-23 is Saturday; 2029-09-23 is Sunday.
    // Let's use 2030 with explicit year config where 2030-02-22 (Fri) is NOT inside Eid:
    const customYearsNoOverlap = {
      ...DEFAULT_SAUDI_HIJRI_YEARS,
      2030: {
        year: 2030,
        ramadanStart: "2030-01-05",
        ramadanEnd: "2030-02-02",
        eidAlFitrStart: "2030-02-03",
        eidAlFitrDays: 4,
        eidAlAdhaStart: "2030-04-12",
        eidAlAdhaDays: 4,
        source: "test-confirmed",
        confirmed: true,
      },
    };

    // Compensation = saturday -> 2030-02-23 (Sat) becomes off
    const calSatComp = createSaudiFallbackCalendar({
      fridayCompensation: "saturday",
      yearConfigs: customYearsNoOverlap,
    });
    expect(isWorkingDay("2030-02-21", calSatComp)).toBe(true); // Thu
    expect(isWorkingDay("2030-02-22", calSatComp)).toBe(false); // Fri (Founding Day)
    expect(isWorkingDay("2030-02-23", calSatComp)).toBe(false); // Sat (Compensated)

    // Compensation = thursday -> 2030-02-21 (Thu) becomes off, Sat stays working
    const calThuComp = createSaudiFallbackCalendar({
      fridayCompensation: "thursday",
      yearConfigs: customYearsNoOverlap,
    });
    expect(isWorkingDay("2030-02-21", calThuComp)).toBe(false); // Thu (Compensated)
    expect(isWorkingDay("2030-02-22", calThuComp)).toBe(false); // Fri
    expect(isWorkingDay("2030-02-23", calThuComp)).toBe(true); // Sat

    // Compensation = none -> neither Thu nor Sat compensated
    const calNoComp = createSaudiFallbackCalendar({
      fridayCompensation: "none",
      yearConfigs: customYearsNoOverlap,
    });
    expect(isWorkingDay("2030-02-21", calNoComp)).toBe(true);
    expect(isWorkingDay("2030-02-23", calNoComp)).toBe(true);

    // Founding Day (2030-02-22 Fri) INSIDE an Eid window -> NO compensation even when policy is saturday
    const customYearsInsideEid = {
      2030: {
        ...customYearsNoOverlap[2030],
        eidAlFitrStart: "2030-02-20",
        eidAlFitrDays: 4, // 20, 21, 22, 23? Wait: put 19..22 so 23 is outside Eid!
      },
    };
    customYearsInsideEid[2030].eidAlFitrStart = "2030-02-19"; // 19, 20, 21, 22 (Founding Day is inside Eid)
    const calInsideEid = createSaudiFallbackCalendar({
      fridayCompensation: "saturday",
      yearConfigs: customYearsInsideEid,
    });
    expect(isWorkingDay("2030-02-22", calInsideEid)).toBe(false); // Inside Eid
    expect(isWorkingDay("2030-02-23", calInsideEid)).toBe(true); // NO compensation!
  });

  it("prioritizes P6 calendar work week and both working & non-working exceptions over Saudi fallback", () => {
    const friSerial = isoToExcelSerial("2026-01-09"); // Friday -> override to WORKING
    const sunSerial = isoToExcelSerial("2026-01-11"); // Sunday -> override to NON-WORKING
    expect(excelSerialToIso(friSerial)).toBe("2026-01-09");
    expect(excelSerialToIso(sunSerial)).toBe("2026-01-11");

    const clndrData =
      "(0||CalendarData()" +
      "(0||DaysOfWeek()" +
      "(0||1()(0||0(s|08:00|f|16:00)()))" + // Sun
      "(0||2()(0||0(s|08:00|f|16:00)()))" + // Mon
      "(0||3()(0||0(s|08:00|f|16:00)()))" + // Tue
      "(0||4()(0||0(s|08:00|f|16:00)()))" + // Wed
      "(0||5()(0||0(s|08:00|f|16:00)()))" + // Thu
      "(0||6())" + // Fri off
      "(0||7())" + // Sat off
      ")" +
      `(0||Exceptions()(0||0(d|${friSerial})(0||0(s|08:00|f|14:00)()))(0||1(d|${sunSerial})())))`;

    const parsed = parseP6CalendarData(clndrData);
    expect(parsed).not.toBeNull();
    expect(parsed!.workingExceptions.has("2026-01-09")).toBe(true);
    expect(parsed!.nonWorkingExceptions.has("2026-01-11")).toBe(true);

    const warnings: ScheduleWarning[] = [];
    const cal = resolveCalendar(
      { id: "C-P6", name: "P6 5-Day", dayHrCnt: 8, clndrData },
      { warnings }
    );
    expect(cal.source).toBe("p6");
    expect(warnings).toHaveLength(0);

    // P6 wins: Saturday is off (even though Saudi works Saturday), Founding Day 02-22 is working unless P6 marks it off
    expect(isWorkingDay("2026-01-03", cal)).toBe(false); // Sat off in P6
    expect(isWorkingDay("2026-01-09", cal)).toBe(true); // Fri working override!
    expect(isWorkingDay("2026-01-11", cal)).toBe(false); // Sun non-working exception!
    expect(isWorkingDay("2026-02-22", cal)).toBe(true); // P6 calendar controls holidays
  });

  it("enforces addWorkingDays / subtractWorkingDays symmetry and signed workingDaysBetween [a, b)", () => {
    const cal = createSaudiFallbackCalendar();

    // n = 0 returns unchanged even on a non-working day
    expect(addWorkingDays("2026-01-09", 0, cal)).toBe("2026-01-09");
    expect(nextWorkingDay("2026-01-09", cal)).toBe("2026-01-10");
    expect(previousWorkingDay("2026-01-09", cal)).toBe("2026-01-08");

    // Stepping forward and back across Friday and Founding Day (2026-02-22)
    const start = "2026-02-18"; // Wed
    const plus10 = addWorkingDays(start, 10, cal);
    const back10 = subtractWorkingDays(plus10, 10, cal);
    expect(back10).toBe(start);

    // Signed [a, b)
    expect(workingDaysBetween(start, plus10, cal)).toBe(10);
    expect(workingDaysBetween(plus10, start, cal)).toBe(-10);
    expect(workingDaysBetween(start, start, cal)).toBe(0);
  });

  it("emits missing-year warning and errors on a calendar with zero working days", () => {
    const warnings: ScheduleWarning[] = [];
    const ctx = { warnings, warnedYears: new Set<string>(), holidayCache: new Map() };
    const cal = createSaudiFallbackCalendar();

    // Year 2035 is missing from 2026-2029 config
    expect(isWorkingDay("2035-06-02", cal, ctx)).toBe(true);
    expect(warnings.some((w) => w.code === "SAUDI_CALENDAR_YEAR_MISSING" && w.params.year === 2035)).toBe(true);

    // Calendar with no working days throws CalendarError
    const emptyP6 =
      "(0||CalendarData()(0||DaysOfWeek()(0||1())(0||2())(0||3())(0||4())(0||5())(0||6())(0||7()))(0||Exceptions()))";
    expect(() =>
      resolveCalendar({ id: "EMPTY", name: "No Work", dayHrCnt: 8, clndrData: emptyP6 })
    ).toThrowError(CalendarError);
  });

  it("emits Ramadan and summer midday outdoor ban warnings without altering dates", () => {
    const warns = getSaudiRegulatoryWarnings({
      startIso: "2026-02-25",
      endIso: "2026-07-01",
      activityId: "A1",
    });
    const codes = warns.map((w) => w.code);
    expect(codes).toContain("SAUDI_RAMADAN_OVERLAP");
    expect(codes).toContain("SAUDI_MIDDAY_OUTDOOR_BAN");

    const riyadhToday = getRiyadhTodayIso(new Date("2026-06-15T22:30:00Z"));
    // 22:30 UTC is 01:30 next day in Asia/Riyadh (UTC+3)
    expect(riyadhToday).toBe("2026-06-16");
  });
});
