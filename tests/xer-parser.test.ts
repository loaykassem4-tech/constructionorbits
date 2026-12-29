import { describe, expect, it } from "vitest";
import {
  computeBufferSha256Hex,
  parseXerBuffer,
  parseXerText,
  XER_LIMITS,
} from "@/lib/xer-parser";

function buildValidXer(): string {
  return [
    "ERMHDR\t20.12\t2026-12-01\tProject\tAdmin\tAdmin\tdbxDatabaseNoName\tProject Management\tSAR",
    "%T\tPROJECT",
    "%F\tproj_id\tproj_short_name\tplan_start_date\tplan_end_date\tscd_end_date\tlast_recalc_date",
    "%R\t100\tCOC-MEP\t2026-01-01 08:00\t2026-06-30 17:00\t2026-06-30 17:00\t2026-02-01 08:00",
    "%T\tCALENDAR",
    "%F\tclndr_id\tclndr_name\tday_hr_cnt",
    "%R\tC1\tSite 10h\t10",
    "%R\tC2\tOffice 8h\t8",
    "%T\tPROJWBS",
    "%F\twbs_id\tproj_id\tparent_wbs_id\tproj_node_flag\twbs_short_name\twbs_name",
    "%R\tW1\t100\t\tY\tCOC\tالمشروع الرئيسي",
    "%R\tW2\t100\tW1\tN\tHVAC\tأعمال التكييف",
    "%R\tW3\t100\tMISSING_PARENT\tN\tORPH\tOrphan Node",
    "%T\tTASK",
    "%F\ttask_id\tproj_id\twbs_id\tclndr_id\ttask_code\ttask_name\ttask_type\tstatus_code\ttarget_start_date\ttarget_end_date\tearly_start_date\tearly_end_date\tact_start_date\tact_end_date\ttarget_drtn_hr_cnt\tremain_drtn_hr_cnt\ttotal_float_hr_cnt\tfree_float_hr_cnt\tdriving_path_flag",
    // Critical by both float <= 0 and driving_path_flag = Y (10h calendar)
    "%R\tT1\t100\tW2\tC1\tA100\tتركيب الشيلر\tTT_Task\tTK_Active\t2026-01-01 08:00\t2026-01-11 18:00\t\t\t\t\t100\t50\t0\t0\tY",
    // Near critical: 30h on 10h calendar = 3 work days (<= 5)
    "%R\tT2\t100\tW2\tC1\tA110\tDuctwork\tTT_Task\tTK_NotStart\t2026-01-12 08:00\t2026-01-15 18:00\t\t\t\t\t40\t40\t30\t10\tN",
    // Milestone with empty float -> MUST stay null, not 0, not critical by float
    "%R\tT3\t100\tW2\tC2\tM100\tHandover\tTT_FinMile\tTK_NotStart\t2026-06-30 17:00\t2026-06-30 17:00\t\t\t\t\t0\t0\t\t\tN",
    // Completed task with 0 float & driving Y -> MUST NOT be critical
    "%R\tT4\t100\tW2\tC2\tA090\tMobilization\tTT_Task\tTK_Complete\t2026-01-01 08:00\t2026-01-05 17:00\t\t\t2026-01-01 08:00\t2026-01-05 17:00\t40\t0\t0\t0\tY",
    // LOE task with 0 float -> MUST NOT be critical
    "%R\tT5\t100\tW2\tC2\tL100\tSite Management\tTT_LOE\tTK_Active\t2026-01-01 08:00\t2026-06-30 17:00\t\t\t\t\t1000\t800\t0\t0\tY",
    // Missing calendar -> dayHrCnt null, work days null, hours preserved
    "%R\tT6\t100\tW2\tMISSING_CAL\tA120\tTesting\tTT_Task\tTK_NotStart\t2026-06-01 08:00\t2026-06-05 17:00\t\t\t\t\t40\t40\t-8\t0\tN",
    "%T\tTASKPRED",
    "%F\ttask_id\tpred_task_id\tpred_type\tlag_hr_cnt",
    "%R\tT2\tT1\tPR_FS\t-10",
    "%R\tT3\tT2\tPR_SS\t16",
    "%R\tT6\tT2\tPR_FF\t0",
    "%R\tT6\tT3\tPR_SF\t4",
    "%R\tT6\tGHOST_TASK\tPR_FS\t0",
    "%E",
  ].join("\r\n");
}

function encodeWindows1256Bytes(asciiPrefix: string, arabicBytes: number[], asciiSuffix: string): Uint8Array {
  const pre = new TextEncoder().encode(asciiPrefix);
  const suf = new TextEncoder().encode(asciiSuffix);
  const out = new Uint8Array(pre.length + arabicBytes.length + suf.length);
  out.set(pre, 0);
  out.set(arabicBytes, pre.length);
  out.set(suf, pre.length + arabicBytes.length);
  return out;
}

describe("lib/xer-parser", () => {
  it("parses valid XER with name-based mapping, WBS, calendars, criticality, and all 4 link types", () => {
    const res = parseXerText(buildValidXer(), { locale: "en" });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.selectedProject.p6ProjId).toBe("100");
    expect(res.selectedProject.dataDate).toBe("2026-02-01");
    expect(res.summary.taskCount).toBe(6);
    expect(res.summary.milestoneCount).toBe(1);
    expect(res.summary.criticalCount).toBe(2); // T1 (both) + T6 (float -8)
    expect(res.summary.nearCriticalCount).toBe(1); // T2 (30h / 10h = 3 wd)
    expect(res.summary.completedCount).toBe(1);
    expect(res.summary.calendarDaysDuration).toBe(180);

    const t1 = res.activities.find((a) => a.p6TaskId === "T1")!;
    expect(t1.isCritical).toBe(true);
    expect(t1.criticalReason).toBe("both");
    expect(t1.dayHrCnt).toBe(10);
    expect(t1.targetDurationWorkDays).toBe(10); // 100h / 10h
    expect(t1.remainDurationWorkDays).toBe(5); // 50h / 10h
    expect(t1.totalFloatWorkDays).toBe(0);

    const t3 = res.activities.find((a) => a.p6TaskId === "T3")!;
    expect(t3.isMilestone).toBe(true);
    expect(t3.totalFloatHrCnt).toBeNull(); // empty stays null!
    expect(t3.isCritical).toBe(false);

    const t4 = res.activities.find((a) => a.p6TaskId === "T4")!;
    expect(t4.isCritical).toBe(false); // completed excluded

    const t5 = res.activities.find((a) => a.p6TaskId === "T5")!;
    expect(t5.isCritical).toBe(false); // LOE excluded

    const t6 = res.activities.find((a) => a.p6TaskId === "T6")!;
    expect(t6.dayHrCnt).toBeNull();
    expect(t6.totalFloatWorkDays).toBeNull();
    expect(t6.totalFloatHrCnt).toBe(-8);
    expect(t6.isCritical).toBe(true);
    expect(t6.criticalReason).toBe("float");

    // Predecessors: 4 valid types + 1 dangling skipped
    expect(res.predecessors).toHaveLength(4);
    expect(res.predecessors.map((p) => p.predType)).toEqual([
      "PR_FS",
      "PR_SS",
      "PR_FF",
      "PR_SF",
    ]);
    expect(res.predecessors[0].lagHrCnt).toBe(-10); // negative lag preserved

    const warningCodes = new Set(res.warnings.map((w) => w.code));
    expect(warningCodes.has("ORPHAN_WBS")).toBe(true);
    expect(warningCodes.has("DANGLING_PREDECESSOR")).toBe(true);
    expect(warningCodes.has("MISSING_CALENDAR")).toBe(true);
    expect(warningCodes.has("MISSING_TOTAL_FLOAT")).toBe(true);
  });

  it("handles reordered columns purely by %F field name", () => {
    const xer = [
      "ERMHDR\t19.12",
      "%T\tPROJECT",
      "%F\tproj_short_name\tproj_id",
      "%R\tREORDERED\t77",
      "%T\tTASK",
      "%F\ttask_name\ttask_code\tproj_id\ttask_id\ttotal_float_hr_cnt",
      "%R\tCable Pulling\tE-01\t77\t1\t16",
      "%E",
    ].join("\n");
    const res = parseXerText(xer);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.selectedProject.p6ProjId).toBe("77");
    expect(res.activities[0].taskCode).toBe("E-01");
    expect(res.activities[0].taskName).toBe("Cable Pulling");
    expect(res.activities[0].totalFloatHrCnt).toBe(16);
  });

  it("detects cycles in TASKPRED", () => {
    const xer = [
      "ERMHDR\t20.12",
      "%T\tPROJECT",
      "%F\tproj_id\tproj_short_name",
      "%R\t1\tCYC",
      "%T\tTASK",
      "%F\ttask_id\tproj_id\ttask_code\ttask_name",
      "%R\tA\t1\tA\tTask A",
      "%R\tB\t1\tB\tTask B",
      "%T\tTASKPRED",
      "%F\ttask_id\tpred_task_id\tpred_type",
      "%R\tB\tA\tPR_FS",
      "%R\tA\tB\tPR_FS",
      "%E",
    ].join("\n");
    const res = parseXerText(xer);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const cycleWarn = res.warnings.find((w) => w.code === "CYCLE_DETECTED");
    expect(cycleWarn).toBeDefined();
    expect(cycleWarn!.count).toBe(1);
  });

  it("supports multiple projects and lets caller pick selectedProjId", () => {
    const xer = [
      "ERMHDR\t20.12",
      "%T\tPROJECT",
      "%F\tproj_id\tproj_short_name",
      "%R\t1\tP-ONE",
      "%R\t2\tP-TWO",
      "%T\tTASK",
      "%F\ttask_id\tproj_id\ttask_code\ttask_name",
      "%R\tT1\t1\tA1\tOne",
      "%R\tT2\t2\tB1\tTwo",
      "%E",
    ].join("\n");
    const res = parseXerText(xer, { selectedProjId: "2" });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.availableProjects).toHaveLength(2);
    expect(res.selectedProject.projShortName).toBe("P-TWO");
    expect(res.activities).toHaveLength(1);
    expect(res.activities[0].taskCode).toBe("B1");
  });

  it("decodes Arabic correctly in Windows-1256 and UTF-8", () => {
    // Windows-1256 bytes for "مشروع" -> 0xE3 0xD4 0xD1 0xE6 0xDA
    const win1256Bytes = encodeWindows1256Bytes(
      "ERMHDR\t20.12\n%T\tPROJECT\n%F\tproj_id\tproj_short_name\n%R\t1\tP1\n%T\tTASK\n%F\ttask_id\tproj_id\ttask_code\ttask_name\n%R\tT1\t1\tA1\t",
      [0xe3, 0xd4, 0xd1, 0xe6, 0xda],
      "\n%E"
    );
    const res1256 = parseXerBuffer(win1256Bytes, { encoding: "auto" });
    expect(res1256.ok).toBe(true);
    if (!res1256.ok) return;
    expect(res1256.encodingUsed).toBe("windows-1256");
    expect(res1256.activities[0].taskName).toBe("مشروع");

    const utf8Bytes = new TextEncoder().encode(buildValidXer());
    const resUtf8 = parseXerBuffer(utf8Bytes, { encoding: "utf-8" });
    expect(resUtf8.ok).toBe(true);
    if (!resUtf8.ok) return;
    expect(resUtf8.encodingUsed).toBe("utf-8");
    expect(resUtf8.activities[0].taskName).toBe("تركيب الشيلر");
  });

  it("rejects empty, non-XER, truncated, and oversized files", () => {
    expect(parseXerBuffer(new Uint8Array(0)).ok).toBe(false);

    const nonXer = parseXerText("hello,world\n1,2");
    expect(nonXer.ok).toBe(false);
    if (!nonXer.ok) expect(nonXer.code).toBe("err_not_xer");

    const truncated = parseXerText("ERMHDR\t20.12\n%T\tPROJECT\n%F\tproj_id\n%R\t1");
    expect(truncated.ok).toBe(false);
    if (!truncated.ok) expect(truncated.code).toBe("err_truncated");

    const fakeBig = new Uint8Array(1);
    Object.defineProperty(fakeBig, "byteLength", {
      value: XER_LIMITS.maxFileBytes + 1,
    });
    const oversized = parseXerBuffer(fakeBig);
    expect(oversized.ok).toBe(false);
    if (!oversized.ok) expect(oversized.code).toBe("err_oversized_file");
  });

  it("computes deterministic lowercase SHA-256 hex", async () => {
    const data = new TextEncoder().encode("construction-orbits");
    const hash1 = await computeBufferSha256Hex(data);
    const hash2 = await computeBufferSha256Hex(data);
    expect(hash1).toMatch(/^[0-9a-f]{64}$/);
    expect(hash1).toBe(hash2);
  });
});
