import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { AuthenticatedUserProfile } from "@/lib/auth";
import {
  compareWithP6,
  CpmEngineError,
  runCpmSchedule,
  type CpmActivityInput,
  type CpmEngineInput,
  type CpmRelationshipInput,
} from "@/lib/cpm-engine";
import {
  loadProjectCpmInput,
  P6_CPM_SELECT_COLUMNS,
  type P6CpmSupabaseClientLike,
} from "@/lib/p6-cpm-loader";
import type { P6CalendarInput } from "@/lib/saudi-calendar";
import { parseXerText } from "@/lib/xer-parser";

// Reusable P6 calendar strings for deterministic in-code tests
const P6_CAL_SAT_THU_8H =
  "(0||CalendarData()(0||DaysOfWeek()" +
  "(0||1()(0||0(s|08:00|f|16:00)()))" +
  "(0||2()(0||0(s|08:00|f|16:00)()))" +
  "(0||3()(0||0(s|08:00|f|16:00)()))" +
  "(0||4()(0||0(s|08:00|f|16:00)()))" +
  "(0||5()(0||0(s|08:00|f|16:00)()))" +
  "(0||6())" +
  "(0||7()(0||0(s|08:00|f|16:00)()))" +
  ")(0||Exceptions()))";

const P6_CAL_SUN_THU_8H =
  "(0||CalendarData()(0||DaysOfWeek()" +
  "(0||1()(0||0(s|08:00|f|16:00)()))" +
  "(0||2()(0||0(s|08:00|f|16:00)()))" +
  "(0||3()(0||0(s|08:00|f|16:00)()))" +
  "(0||4()(0||0(s|08:00|f|16:00)()))" +
  "(0||5()(0||0(s|08:00|f|16:00)()))" +
  "(0||6())" +
  "(0||7())" +
  ")(0||Exceptions()))";

const BASE_CALENDARS: P6CalendarInput[] = [
  { id: "C6", name: "Sat-Thu 8h", dayHrCnt: 8, clndrData: P6_CAL_SAT_THU_8H },
  { id: "C5", name: "Sun-Thu 8h", dayHrCnt: 8, clndrData: P6_CAL_SUN_THU_8H },
];

function makeTask(
  id: string,
  durDays: number,
  overrides: Partial<CpmActivityInput> = {}
): CpmActivityInput {
  return {
    id,
    taskCode: id,
    taskName: `Task ${id}`,
    taskType: "TT_Task",
    statusCode: "TK_NotStart",
    calendarId: "C6",
    dayHrCnt: 8,
    remainingDurationHours: durDays * 8,
    targetDurationHours: durDays * 8,
    ...overrides,
  };
}

describe("lib/cpm-engine (hand-calculated in-code tests)", () => {
  it("refuses to silently default a missing or invalid dataDate", () => {
    expect(() =>
      runCpmSchedule({
        dataDate: "",
        activities: [makeTask("A", 2)],
        relationships: [],
        calendars: BASE_CALENDARS,
      })
    ).toThrowError(CpmEngineError);
  });

  it("computes all four link types (FS, SS, FF, SF) with positive and negative lags", () => {
    // Data date: Sat 2026-01-03 (Sat-Thu working, Fri 2026-01-09 off)
    // A: 4d -> Sat 03, Sun 04, Mon 05, Tue 06 (ES=01-03, EF=01-06)
    // B (FS +1d from A): skips Wed 07 -> starts Thu 08, 2d (Thu 08, Fri off, Sat 10) -> ES=01-08, EF=01-10
    // C (FS -1d from A): overlaps Tue 06 -> starts Tue 06, 2d (Tue 06, Wed 07) -> ES=01-06, EF=01-07
    // D (SS +2d from A): starts Mon 05, 3d (Mon 05, Tue 06, Wed 07) -> ES=01-05, EF=01-07
    // E (FF +1d from A): finishes >= Wed 07, 2d -> ES=01-06, EF=01-07
    // F (SF +2d from A): F_F >= S_A + 2d (Mon 05) -> display EF=Sun 04, 2d -> ES=01-03, EF=01-04
    const res = runCpmSchedule({
      dataDate: "2026-01-03",
      activities: [
        makeTask("A", 4),
        makeTask("B", 2),
        makeTask("C", 2),
        makeTask("D", 3),
        makeTask("E", 2),
        makeTask("F", 2),
      ],
      relationships: [
        { predecessorId: "A", successorId: "B", type: "PR_FS", lagHours: 8 },
        { predecessorId: "A", successorId: "C", type: "PR_FS", lagHours: -8 },
        { predecessorId: "A", successorId: "D", type: "PR_SS", lagHours: 16 },
        { predecessorId: "A", successorId: "E", type: "PR_FF", lagHours: 8 },
        { predecessorId: "A", successorId: "F", type: "PR_SF", lagHours: 16 },
      ],
      calendars: BASE_CALENDARS,
      includeSaudiRegulatoryWarnings: false,
    });

    expect(res.activityById.A.earlyStart).toBe("2026-01-03");
    expect(res.activityById.A.earlyFinish).toBe("2026-01-06");
    expect(res.activityById.B.earlyStart).toBe("2026-01-08");
    expect(res.activityById.B.earlyFinish).toBe("2026-01-10");
    expect(res.activityById.B.totalFloatDays).toBe(0);
    expect(res.activityById.A.totalFloatDays).toBe(0);

    expect(res.activityById.C.earlyStart).toBe("2026-01-06");
    expect(res.activityById.C.earlyFinish).toBe("2026-01-07");
    expect(res.activityById.C.totalFloatDays).toBe(2); // Thu 08, Sat 10

    expect(res.activityById.D.earlyStart).toBe("2026-01-05");
    expect(res.activityById.D.earlyFinish).toBe("2026-01-07");

    expect(res.activityById.E.earlyStart).toBe("2026-01-06");
    expect(res.activityById.E.earlyFinish).toBe("2026-01-07");

    expect(res.activityById.F.earlyStart).toBe("2026-01-03");
    expect(res.activityById.F.earlyFinish).toBe("2026-01-04");
  });

  it("handles mixed calendars (Sat-Thu pred -> Sun-Thu succ) with lag on predecessor calendar", () => {
    // A on C6 (Sat-Thu): 1d starting Thu 2026-01-08 -> finishes Thu 08 (F = Fri 09)
    // B on C5 (Sun-Thu): FS lag 0 from A -> Fri 09 off, Sat 10 off on C5 -> starts Sun 2026-01-11, 2d -> Mon 12
    const res = runCpmSchedule({
      dataDate: "2026-01-08",
      activities: [
        makeTask("A", 1, { calendarId: "C6" }),
        makeTask("B", 2, { calendarId: "C5" }),
      ],
      relationships: [{ predecessorId: "A", successorId: "B", type: "PR_FS", lagHours: 0 }],
      calendars: BASE_CALENDARS,
      includeSaudiRegulatoryWarnings: false,
    });

    expect(res.activityById.A.earlyFinish).toBe("2026-01-08");
    expect(res.activityById.B.earlyStart).toBe("2026-01-11");
    expect(res.activityById.B.earlyFinish).toBe("2026-01-12");
    // Backward pass: B LS=Sun 11 -> A LF can be Sat 10 on C6! So A has 1d TF (Sat 10)
    expect(res.activityById.A.lateFinish).toBe("2026-01-10");
    expect(res.activityById.A.totalFloatDays).toBe(1);
    expect(res.activityById.B.totalFloatDays).toBe(0);
  });

  it("enforces Retained Logic for completed, in-progress, out-of-sequence, and inconsistent actuals", () => {
    // Data date: Sat 2026-01-10
    // A (Completed): actual 01-03 .. 01-06 -> fixed, excluded from float & critical path
    // B (NotStart, 2d): FS(0) from A -> starts Sat 10 (dataDate, NOT 01-07!), finishes Sun 11
    // C (Active, started 01-08, rem 2d): FS(0) from B (out-of-sequence!)
    //   Under Retained Logic, C's remaining work waits for B (finishes Sun 11) -> rem starts Mon 12, finishes Tue 13!
    const res = runCpmSchedule({
      dataDate: "2026-01-10",
      activities: [
        makeTask("A", 0, {
          statusCode: "TK_Complete",
          actualStart: "2026-01-03",
          actualFinish: "2026-01-06",
          remainingDurationHours: 0,
        }),
        makeTask("B", 2, { statusCode: "TK_NotStart" }),
        makeTask("C", 2, { statusCode: "TK_Active", actualStart: "2026-01-08" }),
      ],
      relationships: [
        { predecessorId: "A", successorId: "B", type: "PR_FS", lagHours: 0 },
        { predecessorId: "B", successorId: "C", type: "PR_FS", lagHours: 0 },
      ],
      calendars: BASE_CALENDARS,
      includeSaudiRegulatoryWarnings: false,
    });

    expect(res.activityById.A.totalFloatDays).toBeNull();
    expect(res.activityById.A.isCritical).toBe(false);
    expect(res.activityById.B.earlyStart).toBe("2026-01-10");
    expect(res.activityById.B.earlyFinish).toBe("2026-01-11");
    expect(res.activityById.C.earlyStart).toBe("2026-01-08"); // actual start preserved
    expect(res.activityById.C.earlyFinish).toBe("2026-01-13"); // retained logic waits for B
    expect(res.warnings.some((w) => w.code === "OUT_OF_SEQUENCE_PROGRESS" && w.activityId === "C")).toBe(true);
  });

  it("handles start/finish milestones, LOE/WBS non-driving behavior, and TT_Rsrc warning", () => {
    const res = runCpmSchedule({
      dataDate: "2026-01-03",
      activities: [
        makeTask("MS", 0, { taskType: "TT_Mile", remainingDurationHours: 0 }),
        makeTask("T1", 3, { taskType: "TT_Rsrc" }),
        makeTask("MF", 0, { taskType: "TT_FinMile", remainingDurationHours: 0 }),
        makeTask("LOE1", 10, { taskType: "TT_LOE" }),
      ],
      relationships: [
        { predecessorId: "MS", successorId: "T1", type: "PR_FS", lagHours: 0 },
        { predecessorId: "T1", successorId: "MF", type: "PR_FS", lagHours: 0 },
        { predecessorId: "MS", successorId: "LOE1", type: "PR_SS", lagHours: 0 },
        { predecessorId: "LOE1", successorId: "MF", type: "PR_FF", lagHours: 0 },
      ],
      calendars: BASE_CALENDARS,
      includeSaudiRegulatoryWarnings: false,
    });

    expect(res.activityById.MS.earlyStart).toBe("2026-01-03");
    expect(res.activityById.MS.earlyFinish).toBe("2026-01-03");
    expect(res.activityById.T1.earlyStart).toBe("2026-01-03");
    expect(res.activityById.T1.earlyFinish).toBe("2026-01-05");
    expect(res.activityById.MF.earlyStart).toBe("2026-01-05");
    expect(res.activityById.MF.earlyFinish).toBe("2026-01-05");
    // LOE spans MS..MF (01-03..01-05) and does NOT push MF out by 10 days!
    expect(res.activityById.LOE1.earlyStart).toBe("2026-01-03");
    expect(res.activityById.LOE1.earlyFinish).toBe("2026-01-05");
    expect(res.activityById.LOE1.totalFloatDays).toBeNull();
    expect(res.warnings.some((w) => w.code === "RESOURCE_CALENDAR_UNSUPPORTED" && w.activityId === "T1")).toBe(true);
  });

  it("supports all 8 P6 constraints, negative float, broken-logic warnings, and CS_ALAP warning", () => {
    // 1. Negative float via mustFinishBy earlier than early finish
    const negRes = runCpmSchedule({
      dataDate: "2026-01-03",
      mustFinishBy: "2026-01-05", // 3 working days available, task needs 5
      activities: [makeTask("A", 5)],
      relationships: [],
      calendars: BASE_CALENDARS,
      includeSaudiRegulatoryWarnings: false,
    });
    expect(negRes.activityById.A.earlyFinish).toBe("2026-01-07");
    expect(negRes.activityById.A.lateFinish).toBe("2026-01-05");
    expect(negRes.activityById.A.totalFloatDays).toBe(-2);
    expect(negRes.activityById.A.isCritical).toBe(true);

    // 2. Individual constraints check
    const cRes = runCpmSchedule({
      dataDate: "2026-01-03",
      activities: [
        makeTask("MSOA", 2, { constraintType: "CS_MSOA", constraintDate: "2026-01-06" }),
        makeTask("MSOB", 2, { constraintType: "CS_MSOB", constraintDate: "2026-01-04" }),
        makeTask("MEOA", 2, { constraintType: "CS_MEOA", constraintDate: "2026-01-07" }),
        makeTask("MEOB", 2, { constraintType: "CS_MEOB", constraintDate: "2026-01-05" }),
        makeTask("MSO", 2, { constraintType: "CS_MSO", constraintDate: "2026-01-05" }),
        makeTask("MEO", 2, { constraintType: "CS_MEO", constraintDate: "2026-01-06" }),
        makeTask("PRED", 5),
        makeTask("MANDS", 2, { constraintType: "CS_MANDSTART", constraintDate: "2026-01-04" }),
        makeTask("MANDF", 2, { constraintType: "CS_MANDFIN", constraintDate: "2026-01-05" }),
        makeTask("ALAP", 2, { constraintType: "CS_ALAP" }),
      ],
      relationships: [
        { predecessorId: "PRED", successorId: "MANDS", type: "PR_FS", lagHours: 0 },
        { predecessorId: "PRED", successorId: "MANDF", type: "PR_FS", lagHours: 0 },
      ],
      calendars: BASE_CALENDARS,
      includeSaudiRegulatoryWarnings: false,
    });

    expect(cRes.activityById.MSOA.earlyStart).toBe("2026-01-06");
    expect(cRes.activityById.MSOB.lateStart).toBe("2026-01-04");
    expect(cRes.activityById.MEOA.earlyFinish).toBe("2026-01-07");
    expect(cRes.activityById.MEOB.lateFinish).toBe("2026-01-05");
    expect(cRes.activityById.MSO.earlyStart).toBe("2026-01-05");
    expect(cRes.activityById.MSO.lateStart).toBe("2026-01-05");
    expect(cRes.activityById.MEO.earlyFinish).toBe("2026-01-06");
    expect(cRes.activityById.MEO.lateFinish).toBe("2026-01-06");
    // Mandatory constraints force dates despite PRED finishing later -> warn broken logic
    expect(cRes.activityById.MANDS.earlyStart).toBe("2026-01-04");
    expect(cRes.activityById.MANDF.earlyFinish).toBe("2026-01-05");
    expect(cRes.warnings.some((w) => w.code === "CONSTRAINT_BROKEN_LOGIC" && w.activityId === "MANDS")).toBe(true);
    expect(cRes.warnings.some((w) => w.code === "CONSTRAINT_BROKEN_LOGIC" && w.activityId === "MANDF")).toBe(true);
    expect(cRes.warnings.some((w) => w.code === "UNSUPPORTED_CONSTRAINT" && w.activityId === "ALAP")).toBe(true);
  });

  it("detects cycles (with path, null dates for affected), self, duplicate, dangling, and external links", () => {
    const res = runCpmSchedule({
      dataDate: "2026-01-03",
      activities: [
        makeTask("OK", 2),
        makeTask("C1", 2),
        makeTask("C2", 2),
      ],
      relationships: [
        { predecessorId: "C1", successorId: "C2", type: "PR_FS", lagHours: 0 },
        { predecessorId: "C2", successorId: "C1", type: "PR_FS", lagHours: 0 },
        { predecessorId: "OK", successorId: "OK", type: "PR_FS", lagHours: 0 },
        { predecessorId: "C1", successorId: "C2", type: "PR_FS", lagHours: 0 }, // duplicate
        { predecessorId: "GHOST", successorId: "OK", type: "PR_FS", lagHours: 0 }, // dangling
        { predecessorId: "EXT", successorId: "OK", type: "PR_FS", lagHours: 0, isExternal: true },
      ],
      calendars: BASE_CALENDARS,
      includeSaudiRegulatoryWarnings: false,
    });

    expect(res.diagnostics.hasCycles).toBe(true);
    expect(res.diagnostics.cyclePaths.length).toBeGreaterThan(0);
    expect(res.diagnostics.cycleAffectedIds).toEqual(expect.arrayContaining(["C1", "C2"]));
    expect(res.activityById.C1.earlyStart).toBeNull();
    expect(res.activityById.C2.earlyFinish).toBeNull();
    // Non-cycle task still schedules cleanly
    expect(res.activityById.OK.earlyStart).toBe("2026-01-03");
    expect(res.activityById.OK.earlyFinish).toBe("2026-01-04");
    expect(res.diagnostics.selfLinks).toHaveLength(1);
    expect(res.diagnostics.duplicateLinks).toHaveLength(1);
    expect(res.diagnostics.danglingLinks).toHaveLength(1);
    expect(res.diagnostics.externalLinks).toHaveLength(1);
  });

  it("schedules 5,000 activities and 10,000 links in under 2 seconds", () => {
    const activities: CpmActivityInput[] = [];
    const relationships: CpmRelationshipInput[] = [];
    for (let i = 0; i < 5000; i += 1) {
      activities.push(makeTask(`T${i}`, (i % 5) + 1));
    }
    for (let i = 0; i < 4999; i += 1) {
      relationships.push({
        predecessorId: `T${i}`,
        successorId: `T${i + 1}`,
        type: "PR_FS",
        lagHours: 0,
      });
    }
    for (let i = 0; i < 5001; i += 1) {
      const predIdx = i % 4990;
      relationships.push({
        predecessorId: `T${predIdx}`,
        successorId: `T${predIdx + 5}`,
        type: "PR_SS",
        lagHours: 8,
      });
    }

    const t0 = performance.now();
    const res = runCpmSchedule({
      dataDate: "2026-01-03",
      activities,
      relationships,
      calendars: BASE_CALENDARS,
      includeSaudiRegulatoryWarnings: false,
    });
    const elapsedMs = performance.now() - t0;

    expect(res.activities).toHaveLength(5000);
    expect(res.diagnostics.hasCycles).toBe(false);
    expect(elapsedMs).toBeLessThan(2000);
  });
});

describe("lib/p6-cpm-loader privacy & scoping", () => {
  it("never selects cost, SAR, budget, rate, or amount columns", () => {
    const allCols = Object.values(P6_CPM_SELECT_COLUMNS).join(" ").toLowerCase();
    for (const forbidden of ["cost", "sar", "budget", "price", "amount", "rate", "salary", "payroll", "ipc"]) {
      expect(allCols).not.toContain(forbidden);
    }
  });

  it("blocks unassigned site_engineer via can_read_project without touching p6_* tables", async () => {
    let fromCalled = false;
    const mockSupabase: P6CpmSupabaseClientLike = {
      rpc: async () => ({ data: false, error: null }),
      from: () => {
        fromCalled = true;
        throw new Error("Should not query p6_* tables for unassigned site_engineer");
      },
    };

    const siteEngineer: AuthenticatedUserProfile = {
      id: "user-se-1",
      email: "se@example.com",
      full_name: "Site Eng",
      role: "site_engineer",
      phone: null,
      assigned_project_ids: [],
      is_active: true,
    };

    const res = await loadProjectCpmInput(siteEngineer, "proj-unassigned", {
      supabaseClient: mockSupabase,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("forbidden");
    expect(fromCalled).toBe(false);
  });
});

describe("P6 parity comparison on tests/fixtures/sample-p6-update.xer", () => {
  it("parses the XER fixture, runs CPM, and achieves zero unexplained variances against P6 dates/floats", () => {
    const fixturePath = resolve(process.cwd(), "tests/fixtures/sample-p6-update.xer");
    const xerText = readFileSync(fixturePath, "utf-8");
    const parsed = parseXerText(xerText, { locale: "en" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const engineInput: CpmEngineInput = {
      dataDate: parsed.selectedProject.dataDate!,
      projectStart: parsed.selectedProject.planStartDate,
      mustFinishBy: parsed.selectedProject.planEndDate,
      calendars: parsed.calendars.map((c) => ({
        id: c.p6ClndrId,
        name: c.clndrName,
        dayHrCnt: c.dayHrCnt,
        clndrData: c.clndrData,
      })),
      activities: parsed.activities.map((a) => ({
        id: a.p6TaskId,
        taskCode: a.taskCode,
        taskName: a.taskName,
        taskType: a.taskType,
        statusCode: a.statusCode,
        wbsId: a.wbsId,
        calendarId: a.clndrId,
        dayHrCnt: a.dayHrCnt,
        targetDurationHours: a.targetDrtnHrCnt,
        remainingDurationHours: a.remainDrtnHrCnt,
        actualStart: a.actStartDate,
        actualFinish: a.actEndDate,
        constraintType: a.cstrType,
        constraintDate: a.cstrDate,
        constraintType2: a.cstrType2,
        constraintDate2: a.cstrDate2,
        p6EarlyStart: a.earlyStartDate,
        p6EarlyFinish: a.earlyEndDate,
        p6LateStart: a.lateStartDate,
        p6LateFinish: a.lateEndDate,
        p6TotalFloatHours: a.totalFloatHrCnt,
        p6FreeFloatHours: a.freeFloatHrCnt,
      })),
      relationships: parsed.predecessors.map((p) => ({
        predecessorId: p.predTaskId,
        successorId: p.taskId,
        type: p.predType,
        lagHours: p.lagHrCnt,
      })),
      nearCriticalDays: 5,
      includeSaudiRegulatoryWarnings: true,
    };

    const cpm = runCpmSchedule(engineInput);
    const report = compareWithP6(cpm, engineInput.activities);

    expect(report.totalCompared).toBe(10);
    expect(report.varianceCount).toBe(0);
    expect(report.unexplainedCount).toBe(0);
    expect(report.exactMatchCount).toBe(10);
  });
});
