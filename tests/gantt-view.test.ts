import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { AuthenticatedUserProfile } from "@/lib/auth";
import {
  buildTimelineTicks,
  computeInProgressSegments,
  computeTimeDomain,
  dateToX,
  filterGanttRows,
  spanToBarGeometry,
  translateScheduleWarning,
  translateVarianceCause,
  ZOOM_PX_PER_DAY,
  type P6CpmGanttRow,
} from "@/lib/gantt-utils";
import {
  loadProjectCpmGanttPayload,
  P6_PROJECT_HEADER_SELECT_COLUMNS,
  P6_WBS_SELECT_COLUMNS,
} from "@/lib/p6-cpm-view";
import type { P6CpmSupabaseClientLike } from "@/lib/p6-cpm-loader";

function makeRow(
  id: string,
  overrides: Partial<P6CpmGanttRow> = {}
): P6CpmGanttRow {
  return {
    id,
    taskCode: `A-${id}`,
    taskName: `Activity ${id}`,
    taskType: "TT_Task",
    statusCode: "TK_NotStart",
    wbsId: "W1",
    wbsName: "W1 — Substructure",
    calendarId: "C1",
    calendarName: "Site 6d",
    calendarSource: "p6",
    dayHrCnt: 8,
    remainingDurationDays: 4,
    remainingDurationHours: 32,
    actualStart: null,
    actualFinish: null,
    earlyStart: "2026-01-10",
    earlyFinish: "2026-01-13",
    lateStart: "2026-01-10",
    lateFinish: "2026-01-13",
    totalFloatDays: 0,
    freeFloatDays: 0,
    isCritical: true,
    isNearCritical: false,
    isCycleAffected: false,
    isMilestone: false,
    isSummaryOrLoe: false,
    constraintType: null,
    constraintDate: null,
    constraintType2: null,
    constraintDate2: null,
    comparison: {
      activityId: id,
      taskCode: `A-${id}`,
      taskName: `Activity ${id}`,
      computed: {
        earlyStart: "2026-01-10",
        earlyFinish: "2026-01-13",
        lateStart: "2026-01-10",
        lateFinish: "2026-01-13",
        totalFloatDays: 0,
        freeFloatDays: 0,
      },
      imported: {
        earlyStart: "2026-01-10",
        earlyFinish: "2026-01-13",
        lateStart: "2026-01-10",
        lateFinish: "2026-01-13",
        totalFloatDays: 0,
        freeFloatDays: 0,
      },
      variance: {
        earlyStartDays: 0,
        earlyFinishDays: 0,
        lateStartDays: 0,
        lateFinishDays: 0,
        totalFloatDays: 0,
        freeFloatDays: 0,
      },
      hasVariance: false,
      causes: [],
    },
    predecessors: [],
    successors: [],
    ...overrides,
  };
}

describe("lib/gantt-utils (filters, date-to-position geometry, LTR axis, translations)", () => {
  it("filters by WBS, search (ID/code/name), discipline, and Critical Path Only", () => {
    const rows = [
      makeRow("1", {
        taskCode: "A100",
        taskName: "Excavation",
        wbsId: "W1",
        discipline: "civil",
        isCritical: true,
      }),
      makeRow("2", {
        taskCode: "M200",
        taskName: "Chiller Installation",
        wbsId: "W2",
        discipline: "mep",
        isCritical: false,
        totalFloatDays: 6,
      }),
      makeRow("3", {
        taskCode: "A110",
        taskName: "Raft Concrete",
        wbsId: "W1",
        discipline: "civil",
        isCritical: false,
        totalFloatDays: 2,
      }),
    ];

    expect(
      filterGanttRows(rows, {
        wbsId: "W1",
        search: "",
        discipline: "all",
        criticalOnly: false,
      }).map((r) => r.id)
    ).toEqual(["1", "3"]);

    expect(
      filterGanttRows(rows, {
        wbsId: "all",
        search: "chiller",
        discipline: "all",
        criticalOnly: false,
      }).map((r) => r.id)
    ).toEqual(["2"]);

    expect(
      filterGanttRows(rows, {
        wbsId: "all",
        search: "A110",
        discipline: "all",
        criticalOnly: false,
      }).map((r) => r.id)
    ).toEqual(["3"]);

    expect(
      filterGanttRows(rows, {
        wbsId: "all",
        search: "",
        discipline: "all",
        criticalOnly: true,
      }).map((r) => r.id)
    ).toEqual(["1"]);

    expect(
      filterGanttRows(rows, {
        wbsId: "all",
        search: "",
        discipline: "mep",
        criticalOnly: false,
      }).map((r) => r.id)
    ).toEqual(["2"]);
  });

  it("maps dates to monotonic LTR X positions at week, month, and quarter zoom", () => {
    const domainStart = "2026-01-01";
    for (const zoom of ["week", "month", "quarter"] as const) {
      const x1 = dateToX("2026-01-01", domainStart, zoom);
      const x2 = dateToX("2026-01-11", domainStart, zoom);
      const x3 = dateToX("2026-02-01", domainStart, zoom);

      expect(x1).toBe(0);
      expect(x2).toBe(10 * ZOOM_PX_PER_DAY[zoom]);
      expect(x3).toBe(31 * ZOOM_PX_PER_DAY[zoom]);
      // Strictly LTR monotonic: earlier date < later date
      expect(x1).toBeLessThan(x2);
      expect(x2).toBeLessThan(x3);

      const bar = spanToBarGeometry("2026-01-10", "2026-01-14", domainStart, zoom);
      expect(bar.leftPx).toBe(9 * ZOOM_PX_PER_DAY[zoom]);
      expect(bar.widthPx).toBe(5 * ZOOM_PX_PER_DAY[zoom]); // 5 inclusive days
    }
  });

  it("keeps timeline ticks strictly LTR under both English and Arabic locales", () => {
    const rows = [
      makeRow("1", { earlyStart: "2026-01-05", earlyFinish: "2026-03-20" }),
    ];
    for (const zoom of ["week", "month", "quarter"] as const) {
      const domain = computeTimeDomain({
        rows,
        dataDate: "2026-01-10",
        todayIso: "2026-01-12",
        zoom,
      });
      const arTicks = buildTimelineTicks(domain, zoom, "ar");
      const enTicks = buildTimelineTicks(domain, zoom, "en");

      expect(arTicks.major.length).toBe(enTicks.major.length);
      expect(arTicks.minor.length).toBe(enTicks.minor.length);

      // Identical LTR pixel coordinates in Arabic and English!
      for (let i = 0; i < arTicks.major.length; i += 1) {
        expect(arTicks.major[i].leftPx).toBe(enTicks.major[i].leftPx);
        expect(arTicks.major[i].widthPx).toBe(enTicks.major[i].widthPx);
        if (i > 0) {
          expect(arTicks.major[i].leftPx).toBeGreaterThan(
            arTicks.major[i - 1].leftPx
          );
        }
      }
    }

    // Verify the Gantt component enforces dir="ltr" on the time axis container
    const componentSrc = readFileSync(
      resolve(process.cwd(), "components/P6CpmGanttPanel.tsx"),
      "utf-8"
    );
    expect(componentSrc).toContain('dir="ltr"');
    expect(componentSrc).toContain('data-testid="gantt-time-axis"');
  });

  it("splits in-progress activities into actual and remaining bar segments at dataDate", () => {
    const activeRow = makeRow("ACT", {
      statusCode: "TK_Active",
      actualStart: "2026-01-07",
      earlyStart: "2026-01-07",
      earlyFinish: "2026-01-13",
    });

    const segs = computeInProgressSegments(
      activeRow,
      "2026-01-10",
      "2026-01-01",
      "month"
    );
    expect(segs.actual).not.toBeNull();
    expect(segs.remaining).not.toBeNull();
    // Actual: 01-07 .. 01-09 (3 days) -> left=60, width=30
    expect(segs.actual!.leftPx).toBe(6 * ZOOM_PX_PER_DAY.month);
    expect(segs.actual!.widthPx).toBe(3 * ZOOM_PX_PER_DAY.month);
    // Remaining: 01-10 .. 01-13 (4 days) -> left=90, width=40
    expect(segs.remaining!.leftPx).toBe(9 * ZOOM_PX_PER_DAY.month);
    expect(segs.remaining!.widthPx).toBe(4 * ZOOM_PX_PER_DAY.month);
  });

  it("translates schedule warnings and variance causes in both AR and EN", () => {
    const w = {
      code: "CYCLE_DETECTED",
      severity: "error" as const,
      params: { path: "A -> B -> A" },
    };
    expect(translateScheduleWarning(w, "ar")).toContain("حلقة منطقية");
    expect(translateScheduleWarning(w, "en")).toContain("Circular dependency");
    expect(translateVarianceCause("calendar_fallback_saudi", "ar")).toContain("السعودي");
    expect(translateVarianceCause("unexplained", "en")).toContain("Unexplained");
  });
});

describe("lib/p6-cpm-view site_engineer scoping & zero-cost payload", () => {
  const siteEngineer: AuthenticatedUserProfile = {
    id: "se-1",
    email: "se@example.com",
    full_name: "Site Engineer",
    role: "site_engineer",
    phone: null,
    assigned_project_ids: ["proj-assigned"],
    is_active: true,
  };

  it("blocks unassigned site_engineer from loading Gantt payload", async () => {
    const mockSupabase: P6CpmSupabaseClientLike = {
      rpc: async () => ({ data: false, error: null }),
      from: () => {
        throw new Error("Should never query tables for unassigned site_engineer");
      },
    };

    const res = await loadProjectCpmGanttPayload(siteEngineer, "proj-other", {
      supabaseClient: mockSupabase,
      todayIso: "2026-01-10",
    });

    expect(res.status).toBe("forbidden");
  });

  it("returns zero cost/SAR fields in SQL allowlists and serialized payload for assigned site_engineer", async () => {
    const sqlCols = `${P6_WBS_SELECT_COLUMNS} ${P6_PROJECT_HEADER_SELECT_COLUMNS}`.toLowerCase();
    for (const forbidden of ["cost", "sar", "budget", "price", "amount", "rate", "salary", "ipc"]) {
      expect(sqlCols).not.toContain(forbidden);
    }

    const tablesData: Record<string, unknown[]> = {
      p6_import_batches: [
        {
          id: "batch-1",
          project_id: "proj-assigned",
          p6_proj_id: "1001",
          proj_short_name: "RUH-01",
          file_name: "update.xer",
          file_sha256: "a".repeat(64),
          encoding_used: "utf-8",
          header_version: "20.12",
          plan_start_date: "2026-01-03",
          plan_end_date: "2026-01-20",
          scd_end_date: "2026-01-15",
          data_date: "2026-01-10",
          status: "ready",
          is_active: true,
          task_count: 1,
          milestone_count: 0,
          critical_count: 1,
          near_critical_count: 0,
          wbs_count: 1,
          predecessor_count: 0,
          calendar_days_duration: 12,
          warnings: [],
          imported_at: "2026-01-10T08:00:00Z",
          activated_at: "2026-01-10T08:00:00Z",
        },
      ],
      p6_calendars: [
        {
          p6_clndr_id: "C1",
          clndr_name: "Site 6d",
          day_hr_cnt: 8,
          clndr_data: null,
        },
      ],
      v_p6_active_activities: [
        {
          id: "row-1",
          p6_task_id: "T1",
          wbs_id: "W1",
          wbs_short_name: "SUB",
          wbs_name: "Substructure",
          clndr_id: "C1",
          day_hr_cnt: 8,
          task_code: "A100",
          task_name: "Excavation",
          task_type: "TT_Task",
          status_code: "TK_NotStart",
          target_start_date: "2026-01-10",
          target_end_date: "2026-01-13",
          early_start_date: "2026-01-10",
          early_end_date: "2026-01-13",
          late_start_date: "2026-01-17",
          late_end_date: "2026-01-20",
          act_start_date: null,
          act_end_date: null,
          target_drtn_hr_cnt: 32,
          remain_drtn_hr_cnt: 32,
          total_float_hr_cnt: 48,
          free_float_hr_cnt: 48,
          total_float_work_days: 6,
          target_duration_work_days: 4,
          remain_duration_work_days: 4,
          driving_path_flag: false,
          is_milestone: false,
          is_critical: false,
          critical_reason: null,
          is_near_critical: false,
          cstr_type: null,
          cstr_date: null,
          cstr_type2: null,
          cstr_date2: null,
        },
      ],
      p6_activity_predecessors: [],
      p6_wbs_nodes: [
        {
          p6_wbs_id: "W1",
          parent_wbs_id: null,
          proj_node_flag: true,
          wbs_short_name: "SUB",
          wbs_name: "Substructure",
          depth: 0,
          is_orphan: false,
        },
      ],
      projects: [{ id: "proj-assigned", project_code: "P-01", name: "Riyadh Tower" }],
    };

    const makeBuilder = (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: () => Promise.resolve({ data: tablesData[table] ?? [], error: null }),
        then: (resolveFn: (v: { data: unknown[]; error: null }) => unknown) =>
          Promise.resolve({ data: tablesData[table] ?? [], error: null }).then(resolveFn),
      };
      return chain;
    };

    const mockSupabase = {
      rpc: async () => ({ data: true, error: null }),
      from: (table: string) => makeBuilder(table),
    } as unknown as P6CpmSupabaseClientLike;

    const payload = await loadProjectCpmGanttPayload(siteEngineer, "proj-assigned", {
      supabaseClient: mockSupabase,
      todayIso: "2026-01-10",
    });

    expect(payload.status).toBe("ready");
    if (payload.status !== "ready") return;
    expect(payload.rows).toHaveLength(1);
    expect(payload.hasDiscipline).toBe(false);

    // Ensure serialized payload contains ZERO cost/SAR/financial keys
    const serializedKeys = JSON.stringify(payload).toLowerCase();
    for (const forbidden of ['"cost', '"planned_cost', '"budget', '"sar', '"amount', '"price', '"salary', '"ipc']) {
      expect(serializedKeys).not.toContain(forbidden);
    }
  });
});
