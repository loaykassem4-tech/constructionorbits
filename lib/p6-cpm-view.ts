import "server-only";
import type { AuthenticatedUserProfile } from "./auth";
import { compareWithP6, runCpmSchedule } from "./cpm-engine";
import type {
  P6CpmGanttPayload,
  P6CpmGanttRelationLink,
  P6CpmGanttRow,
  P6CpmWbsOption,
} from "./gantt-utils";
import {
  loadProjectCpmInput,
  type P6CpmSupabaseClientLike,
} from "./p6-cpm-loader";
import type { P6WbsRow } from "./p6-data";
import { getRiyadhTodayIso } from "./saudi-calendar";
import { createSupabaseServerClient } from "./supabase/server";

/**
 * Explicit schedule-only WBS columns (zero cost/SAR fields).
 */
export const P6_WBS_SELECT_COLUMNS =
  "p6_wbs_id, parent_wbs_id, proj_node_flag, wbs_short_name, wbs_name, depth, is_orphan";

/**
 * Explicit non-financial project label columns for site_engineer safe header.
 */
export const P6_PROJECT_HEADER_SELECT_COLUMNS = "id, project_code, name";

/**
 * Runs the 10A-1 CPM engine and P6 parity comparator strictly server-side
 * and returns a zero-cost, read-only payload for the Gantt & Critical Path view.
 *
 * Security & Privacy:
 * - Delegates access control & scoping to `loadProjectCpmInput` (user-scoped RLS,
 *   never service-role, fail-closed `can_read_project` for `site_engineer`).
 * - Never queries or returns any cost, SAR, budget, rate, or financial field.
 */
export async function loadProjectCpmGanttPayload(
  user: AuthenticatedUserProfile,
  projectId: string,
  options?: {
    supabaseClient?: P6CpmSupabaseClientLike;
    todayIso?: string;
    projectName?: string | null;
    projectCode?: string | null;
  }
): Promise<P6CpmGanttPayload> {
  const todayIso = options?.todayIso ?? getRiyadhTodayIso();
  const supabase =
    options?.supabaseClient ??
    ((await createSupabaseServerClient()) as unknown as P6CpmSupabaseClientLike);

  const loaded = await loadProjectCpmInput(user, projectId, {
    supabaseClient: supabase,
  });

  if (!loaded.ok) {
    const messages: Record<
      typeof loaded.reason,
      { ar: string; en: string }
    > = {
      forbidden: {
        ar: "غير مصرح لك بعرض الجدول الزمني لهذا المشروع.",
        en: "You are not authorized to view the schedule for this project.",
      },
      no_active_batch: {
        ar: "لا يوجد جدول Primavera P6 نشط لهذا المشروع بعد.",
        en: "No active Primavera P6 schedule batch found for this project yet.",
      },
      missing_data_date: {
        ar: "لا يمكن تشغيل محرك المسار الحرج (CPM) لأن الدفعة النشطة لا تحتوي على تاريخ بيانات (Data Date).",
        en: "Cannot run the CPM engine because the active batch has no Data Date.",
      },
      schema_missing: {
        ar: "أعمدة محرك CPM (الترحيل 000019) غير متوفرة بعد في قاعدة البيانات.",
        en: "CPM schema columns (migration 000019) are not yet applied in the database.",
      },
      error: {
        ar: "تعذر تحميل بيانات الجدول الزمني وحساب المسار الحرج حالياً.",
        en: "Failed to load schedule data and run CPM calculation.",
      },
    };
    return {
      status: loaded.reason,
      projectName: options?.projectName ?? null,
      projectCode: options?.projectCode ?? null,
      todayIso,
      messageAr: messages[loaded.reason].ar,
      messageEn: messages[loaded.reason].en,
    };
  }

  const { batch, engineInput } = loaded;

  // Load WBS nodes (schedule-only columns, RLS-enforced)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any;
  let wbsRows: P6WbsRow[] = [];
  let projectName = options?.projectName ?? null;
  let projectCode = options?.projectCode ?? null;

  try {
    const queries: Promise<unknown>[] = [
      sb
        .from("p6_wbs_nodes")
        .select(P6_WBS_SELECT_COLUMNS)
        .eq("batch_id", batch.id)
        .order("depth", { ascending: true })
        .order("wbs_short_name", { ascending: true }),
    ];

    if (!projectName) {
      queries.push(
        sb
          .from("projects")
          .select(P6_PROJECT_HEADER_SELECT_COLUMNS)
          .eq("id", projectId)
          .limit(1)
      );
    }

    const [wbsRes, projRes] = (await Promise.all(queries)) as [
      { data?: P6WbsRow[] | null },
      { data?: Array<{ name?: string; project_code?: string }> | null } | undefined,
    ];
    wbsRows = (wbsRes?.data ?? []) as P6WbsRow[];
    if (projRes?.data?.[0]) {
      projectName = projRes.data[0].name ?? projectName;
      projectCode = projRes.data[0].project_code ?? projectCode;
    }
  } catch {
    // Non-fatal: WBS filter simply falls back to empty list
    wbsRows = [];
  }

  // Run deterministic CPM engine & P6 parity comparison server-side
  const cpmResult = runCpmSchedule(engineInput);
  const comparisonReport = compareWithP6(cpmResult, engineInput.activities);

  const wbsNameMap = new Map<string, string>();
  const wbsOptions: P6CpmWbsOption[] = wbsRows.map((w) => {
    const label = w.wbs_short_name
      ? `${w.wbs_short_name} — ${w.wbs_name}`
      : w.wbs_name;
    wbsNameMap.set(w.p6_wbs_id, label);
    return {
      id: w.p6_wbs_id,
      shortName: w.wbs_short_name,
      name: w.wbs_name,
      depth: w.depth,
    };
  });

  const calNameMap = new Map<string, string>();
  for (const c of engineInput.calendars) {
    calNameMap.set(c.id, c.name);
  }

  const rawActMap = new Map(engineInput.activities.map((a) => [a.id, a]));
  const compRowMap = new Map(
    comparisonReport.rows.map((r) => [r.activityId, r])
  );

  // Build predecessor & successor lookup lists for detail drawer
  const predsByTask = new Map<string, P6CpmGanttRelationLink[]>();
  const succsByTask = new Map<string, P6CpmGanttRelationLink[]>();

  for (const rel of engineInput.relationships) {
    const predAct = rawActMap.get(rel.predecessorId);
    const succAct = rawActMap.get(rel.successorId);
    if (!predAct || !succAct) continue;

    let pList = predsByTask.get(rel.successorId);
    if (!pList) {
      pList = [];
      predsByTask.set(rel.successorId, pList);
    }
    pList.push({
      activityId: predAct.id,
      taskCode: predAct.taskCode,
      taskName: predAct.taskName,
      type: rel.type,
      lagHours: rel.lagHours,
    });

    let sList = succsByTask.get(rel.predecessorId);
    if (!sList) {
      sList = [];
      succsByTask.set(rel.predecessorId, sList);
    }
    sList.push({
      activityId: succAct.id,
      taskCode: succAct.taskCode,
      taskName: succAct.taskName,
      type: rel.type,
      lagHours: rel.lagHours,
    });
  }

  let completed = 0;
  let inProgress = 0;
  let notStarted = 0;
  let milestones = 0;

  const rows: P6CpmGanttRow[] = cpmResult.activities.map((res) => {
    const raw = rawActMap.get(res.id)!;
    const comp = compRowMap.get(res.id)!;

    if (res.statusCode === "TK_Complete") completed += 1;
    else if (res.statusCode === "TK_Active") inProgress += 1;
    else notStarted += 1;
    if (res.isMilestone) milestones += 1;

    return {
      id: res.id,
      taskCode: res.taskCode,
      taskName: res.taskName,
      taskType: res.taskType,
      statusCode: res.statusCode,
      wbsId: raw.wbsId ?? null,
      wbsName: raw.wbsId ? wbsNameMap.get(raw.wbsId) ?? null : null,
      calendarId: res.calendarId,
      calendarName:
        calNameMap.get(res.calendarId) ??
        (res.calendarSource === "saudi_fallback"
          ? "Saudi Fallback (Sat–Thu, 8h)"
          : res.calendarId),
      calendarSource: res.calendarSource,
      dayHrCnt: res.dayHrCnt,
      remainingDurationDays: res.remainingDurationDays,
      remainingDurationHours: raw.remainingDurationHours,
      actualStart: raw.actualStart ?? null,
      actualFinish: raw.actualFinish ?? null,
      earlyStart: res.earlyStart,
      earlyFinish: res.earlyFinish,
      lateStart: res.lateStart,
      lateFinish: res.lateFinish,
      totalFloatDays: res.totalFloatDays,
      freeFloatDays: res.freeFloatDays,
      isCritical: res.isCritical,
      isNearCritical: res.isNearCritical,
      isCycleAffected: res.isCycleAffected,
      isMilestone: res.isMilestone,
      isSummaryOrLoe: res.isSummaryOrLoe,
      constraintType: raw.constraintType ?? null,
      constraintDate: raw.constraintDate ?? null,
      constraintType2: raw.constraintType2 ?? null,
      constraintDate2: raw.constraintDate2 ?? null,
      comparison: comp,
      predecessors: predsByTask.get(res.id) ?? [],
      successors: succsByTask.get(res.id) ?? [],
    };
  });

  return {
    status: "ready",
    projectName,
    projectCode,
    batch: {
      id: batch.id,
      fileName: batch.file_name,
      projShortName: batch.proj_short_name,
      dataDate: batch.data_date,
      planStartDate: batch.plan_start_date,
      planEndDate: batch.plan_end_date,
      importedAt: batch.imported_at,
      taskCount: batch.task_count,
    },
    todayIso,
    dataDate: cpmResult.dataDate,
    projectEarlyStart: cpmResult.projectEarlyStart,
    projectEarlyFinish: cpmResult.projectEarlyFinish,
    projectLateFinish: cpmResult.projectLateFinish,
    mustFinishBy: cpmResult.mustFinishBy,
    nearCriticalDays: cpmResult.nearCriticalDays,
    // P6 schema has no discipline column; omit discipline filter unless populated
    hasDiscipline: false,
    disciplines: [],
    wbsOptions,
    rows,
    diagnostics: cpmResult.diagnostics,
    warnings: cpmResult.warnings,
    summary: {
      total: rows.length,
      critical: cpmResult.criticalPathIds.length,
      nearCritical: cpmResult.nearCriticalIds.length,
      completed,
      inProgress,
      notStarted,
      milestones,
      cycleAffected: cpmResult.diagnostics.cycleAffectedIds.length,
      varianceCount: comparisonReport.varianceCount,
      unexplainedVariances: comparisonReport.unexplainedCount,
    },
  };
}
