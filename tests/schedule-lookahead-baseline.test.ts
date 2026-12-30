import { describe, expect, it } from "vitest";
import {
  compareScheduleWithBaseline,
  computeThreeWeekLookAhead,
  type ScheduleActivitySnapshot,
  type ScheduleBaselineActivityRecord,
} from "@/lib/schedule-lookahead-baseline";

describe("Phase 11A-2 — 3-Week Look-Ahead & Schedule Baseline Variance", () => {
  it("computes the exact 21-day look-ahead window (today..today+20) and flags unfinished overdue separately", () => {
    const today = "2026-12-30"; // windowEnd = 2027-01-19
    const activities: ScheduleActivitySnapshot[] = [
      // Completed overdue -> excluded
      {
        activityCode: "A01",
        taskName: "Done Task",
        wbsLabel: "Civil",
        statusCode: "TK_Complete",
        startDate: "2026-12-01",
        finishDate: "2026-12-20",
        durationDays: 20,
        isMilestone: false,
        isCritical: false,
      },
      // Unfinished overdue -> overdueActivities with overdueDays = 5
      {
        activityCode: "A02",
        taskName: "Late Foundation",
        wbsLabel: "Civil",
        statusCode: "TK_Active",
        startDate: "2026-12-10",
        finishDate: "2026-12-25",
        durationDays: 15,
        isMilestone: false,
        isCritical: true,
      },
      // Ongoing overlapping today -> windowActivities
      {
        activityCode: "A03",
        taskName: "Ongoing Columns",
        wbsLabel: "Structure",
        statusCode: "TK_Active",
        startDate: "2026-12-20",
        finishDate: "2027-01-05",
        durationDays: 16,
        isMilestone: false,
        isCritical: true,
      },
      // Starts on exact last day of window (today+20 = 2027-01-19) -> included
      {
        activityCode: "A04",
        taskName: "Boundary Start",
        wbsLabel: "MEP",
        statusCode: "TK_NotStart",
        startDate: "2027-01-19",
        finishDate: "2027-01-25",
        durationDays: 6,
        isMilestone: false,
        isCritical: false,
      },
      // Starts on today+21 (2027-01-20) -> excluded
      {
        activityCode: "A05",
        taskName: "Future Task",
        wbsLabel: "Finishes",
        statusCode: "TK_NotStart",
        startDate: "2027-01-20",
        finishDate: "2027-01-30",
        durationDays: 10,
        isMilestone: false,
        isCritical: false,
      },
    ];

    const res = computeThreeWeekLookAhead(activities, today);
    expect(res.windowStartIso).toBe("2026-12-30");
    expect(res.windowEndIso).toBe("2027-01-19");

    expect(res.overdueActivities.map((a) => a.activityCode)).toEqual(["A02"]);
    expect(res.overdueActivities[0].overdueDays).toBe(5);
    expect(res.overdueActivities[0].isOverdue).toBe(true);

    expect(res.windowActivities.map((a) => a.activityCode)).toEqual([
      "A03",
      "A04",
    ]);
    expect(res.totalActionableCount).toBe(3);
  });

  it("matches by normalized code, computes finish variance (current - baseline), lists added/removed, and flags duplicates", () => {
    const baseline: ScheduleBaselineActivityRecord[] = [
      {
        id: "b1",
        baseline_id: "bl1",
        activity_code: "A100",
        normalized_code: "A100",
        task_name: "Excavation",
        wbs_label: "Civil",
        start_date: "2026-12-01",
        finish_date: "2026-12-10",
        duration_days: 10,
        is_milestone: false,
        is_critical: true,
        sort_order: 1,
      },
      {
        id: "b2",
        baseline_id: "bl1",
        activity_code: "A200",
        normalized_code: "A200",
        task_name: "Footings",
        wbs_label: "Civil",
        start_date: "2026-12-11",
        finish_date: "2026-12-20",
        duration_days: 10,
        is_milestone: false,
        is_critical: false,
        sort_order: 2,
      },
      {
        id: "b3",
        baseline_id: "bl1",
        activity_code: "A300",
        normalized_code: "A300",
        task_name: "Removed Scope",
        wbs_label: "Civil",
        start_date: "2026-12-21",
        finish_date: "2026-12-25",
        duration_days: 5,
        is_milestone: false,
        is_critical: false,
        sort_order: 3,
      },
    ];

    const current: ScheduleActivitySnapshot[] = [
      // Delayed by +5 calendar days (case/whitespace normalized match)
      {
        activityCode: " a100 ",
        taskName: "Excavation",
        wbsLabel: "Civil",
        statusCode: "TK_Active",
        startDate: "2026-12-01",
        finishDate: "2026-12-15",
        durationDays: 15,
        isMilestone: false,
        isCritical: true,
      },
      // Duplicate A100 in active schedule -> flagged in duplicateCurrentCodes
      {
        activityCode: "A100",
        taskName: "Excavation Duplicate",
        wbsLabel: "Civil",
        statusCode: "TK_NotStart",
        startDate: "2026-12-02",
        finishDate: "2026-12-16",
        durationDays: 14,
        isMilestone: false,
        isCritical: false,
      },
      // Ahead by -3 calendar days
      {
        activityCode: "A200",
        taskName: "Footings",
        wbsLabel: "Civil",
        statusCode: "TK_Complete",
        startDate: "2026-12-10",
        finishDate: "2026-12-17",
        durationDays: 8,
        isMilestone: false,
        isCritical: false,
      },
      // Added activity not in baseline
      {
        activityCode: "A400",
        taskName: "New Utility Diversion",
        wbsLabel: "MEP",
        statusCode: "TK_NotStart",
        startDate: "2026-12-22",
        finishDate: "2026-12-28",
        durationDays: 7,
        isMilestone: false,
        isCritical: true,
      },
    ];

    const cmp = compareScheduleWithBaseline(current, baseline);

    expect(cmp.duplicateCurrentCodes).toEqual(["A100"]);
    expect(cmp.summary.matchedCount).toBe(2);
    expect(cmp.summary.delayedCount).toBe(1);
    expect(cmp.summary.aheadCount).toBe(1);
    expect(cmp.summary.onTimeCount).toBe(0);
    expect(cmp.summary.addedCount).toBe(1);
    expect(cmp.summary.removedCount).toBe(1);
    expect(cmp.summary.maxDelayDays).toBe(5);

    const a100 = cmp.matched.find((m) => m.normalizedCode === "A100");
    const a200 = cmp.matched.find((m) => m.normalizedCode === "A200");
    expect(a100?.finishVarianceDays).toBe(5);
    expect(a200?.finishVarianceDays).toBe(-3);

    expect(cmp.addedActivities.map((a) => a.activityCode)).toEqual(["A400"]);
    expect(cmp.removedActivities.map((r) => r.activity_code)).toEqual(["A300"]);
  });
});
