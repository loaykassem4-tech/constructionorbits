import { describe, expect, it } from "vitest";
import {
  computeDailyLogRegularity,
  computeEmployeeKpiSnapshot,
  computeTaskKpis,
  computeTeamProcurementFollowUp,
  toRiyadhDateISO,
} from "@/lib/team-kpis";

describe("Team KPI Engine (lib/team-kpis.ts)", () => {
  it("returns null (never 0% or 100%) on zero denominator", () => {
    const taskRes = computeTaskKpis([], {
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      today: "2026-12-15",
    });
    expect(taskRes.onTimeCompletionPct).toBeNull();
    expect(taskRes.onTimeDenominator).toBe(0);
    expect(taskRes.overdueCount).toBe(0);
    expect(taskRes.openHighPriorityCount).toBe(0);

    const logRes = computeDailyLogRegularity({
      assignments: [],
      logs: [],
      period: {
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
        today: "2026-12-15",
      },
    });
    expect(logRes.dailyLogRegularityPct).toBeNull();

    const procRes = computeTeamProcurementFollowUp([], {
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      today: "2026-12-15",
    });
    expect(procRes.followUpPct).toBeNull();
    expect(procRes.isTeamOnly).toBe(true);
  });

  it("handles 100% on-time, late completion, overdue, and excludes cancelled tasks", () => {
    const res = computeTaskKpis(
      [
        {
          id: "t1",
          priority: "high",
          status: "done",
          dueDate: "2026-12-10",
          completedAt: "2026-12-10T18:00:00Z", // 21:00 Riyadh, same day -> on time
        },
        {
          id: "t2",
          priority: "medium",
          status: "done",
          dueDate: "2026-12-05",
          completedAt: "2026-12-04T09:00:00Z", // early -> on time
        },
        {
          id: "t3",
          priority: "critical",
          status: "cancelled",
          dueDate: "2026-12-02",
          completedAt: null, // must be excluded from everything
        },
      ],
      {
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
        today: "2026-12-15",
      }
    );

    expect(res.onTimeCompletionPct).toBe(100);
    expect(res.onTimeNumerator).toBe(2);
    expect(res.onTimeDenominator).toBe(2);
    expect(res.overdueCount).toBe(0);
    expect(res.openHighPriorityCount).toBe(0);
  });

  it("does NOT count an open task due today in denominator, and enforces Asia/Riyadh midnight boundary", () => {
    // 2026-12-10T21:30:00Z is 2026-12-11T00:30:00+03:00 in Asia/Riyadh -> LATE for dueDate 2026-12-10!
    expect(toRiyadhDateISO("2026-12-10T21:30:00Z")).toBe("2026-12-11");
    expect(toRiyadhDateISO("2026-12-10T20:59:59Z")).toBe("2026-12-10");

    const res = computeTaskKpis(
      [
        {
          id: "late-midnight",
          priority: "medium",
          status: "done",
          dueDate: "2026-12-10",
          completedAt: "2026-12-10T21:30:00Z", // 2026-12-11 Riyadh -> late!
        },
        {
          id: "due-today-open",
          priority: "high",
          status: "in_progress",
          dueDate: "2026-12-15",
          completedAt: null, // not counted yet, not overdue
        },
        {
          id: "overdue-open",
          priority: "critical",
          status: "blocked",
          dueDate: "2026-12-14",
          completedAt: null, // overdue + counted in denominator + open high-priority
        },
      ],
      {
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
        today: "2026-12-15",
      }
    );

    expect(res.onTimeNumerator).toBe(0);
    expect(res.onTimeDenominator).toBe(2); // late-midnight + overdue-open (NOT due-today-open)
    expect(res.onTimeCompletionPct).toBe(0);
    expect(res.overdueCount).toBe(1);
    expect(res.openHighPriorityCount).toBe(2); // due-today-open + overdue-open
  });

  it("handles month boundaries, Friday off default, holidays, partial assignments, and caps at 100%", () => {
    // 2026-12-01 (Tue), 02 (Wed), 03 (Thu), 04 (Fri - OFF), 05 (Sat), 06 (Sun)
    // Partial assignment: 2026-12-02 to 2026-12-06 => Wed, Thu, Sat, Sun = 4 working days
    // With holiday on 2026-12-06 => 3 expected working days
    const res = computeDailyLogRegularity({
      assignments: [
        {
          projectId: "p1",
          assignedFrom: "2026-12-02",
          assignedTo: "2026-12-06",
        },
      ],
      logs: [
        { projectId: "p1", logDate: "2026-12-02" },
        { projectId: "p1", logDate: "2026-12-02" }, // duplicate same project-day counted once
        { projectId: "p1", logDate: "2026-12-03" },
        { projectId: "p1", logDate: "2026-12-04" }, // logged on Friday -> pushes raw > 100% if all days logged
        { projectId: "p1", logDate: "2026-12-05" },
      ],
      period: {
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
        today: "2026-12-10",
      },
      calendar: {
        offWeekdays: [5],
        holidays: ["2026-12-06"],
      },
    });

    expect(res.expectedProjectDays).toBe(3);
    expect(res.distinctProjectDays).toBe(4);
    expect(res.dailyLogRegularityPct).toBe(100); // capped at 100%
  });

  it("computes team-only procurement follow-up % correctly", () => {
    const res = computeTeamProcurementFollowUp(
      [
        {
          id: "pr1",
          isLongLead: true,
          requiredOnSiteDate: "2026-12-10",
          actualDeliveryDate: "2026-12-09",
          status: "delivered",
        },
        {
          id: "pr2",
          isLongLead: true,
          requiredOnSiteDate: "2026-12-12",
          actualDeliveryDate: "2026-12-14",
          status: "delivered",
        },
        {
          id: "pr3",
          isLongLead: false, // non-long-lead ignored
          requiredOnSiteDate: "2026-12-10",
          actualDeliveryDate: null,
          status: "ordered",
        },
        {
          id: "pr4",
          isLongLead: true,
          requiredOnSiteDate: "2026-12-25", // future relative to today
          actualDeliveryDate: null,
          status: "ordered",
        },
      ],
      {
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
        today: "2026-12-15",
      }
    );

    expect(res.isTeamOnly).toBe(true);
    expect(res.dueCount).toBe(2);
    expect(res.onTimeCount).toBe(1);
    expect(res.followUpPct).toBe(50);
  });

  it("never includes SAR, cost, salary, revenue, or procurement owner fields in individual snapshot", () => {
    const snapshot = computeEmployeeKpiSnapshot({
      role: "site_engineer",
      tasks: [],
      assignments: [],
      dailyLogs: [],
      period: {
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
        today: "2026-12-15",
      },
    });

    expect(snapshot.staffUtilizationPct).toBeNull();
    expect(snapshot.staffUtilizationReason).toBe("NO_WORKER_USER_LINK");

    const serialized = JSON.stringify(snapshot).toLowerCase();
    for (const forbidden of [
      "sar",
      "salary",
      "payroll",
      "cost",
      "amount",
      "revenue",
      "custody",
      "cashflow",
      "procurement",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });
});
