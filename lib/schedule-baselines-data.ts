import "server-only";
import type { AuthenticatedUserProfile } from "./auth";
import type { P6CpmGanttPayload } from "./gantt-utils";
import type {
  ScheduleActivitySnapshot,
  ScheduleBaselineActivityRecord,
  ScheduleBaselineRecord,
} from "./schedule-lookahead-baseline";
import { createSupabaseServerClient } from "./supabase/server";

export interface ProjectScheduleBaselinesData {
  baselines: ScheduleBaselineRecord[];
  comparisonBaseline: ScheduleBaselineRecord | null;
  comparisonActivities: ScheduleBaselineActivityRecord[];
  schemaMissing: boolean;
  error: string | null;
}

function isSchemaMissing(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "PGRST205" || err.code === "42703") {
    return true;
  }
  return /schedule_baselines|schedule_baseline_activities/i.test(
    err.message ?? ""
  );
}

/**
 * Extracts authoritative inclusive display start/finish dates from an active
 * P6 CPM Gantt payload (strictly zero cost/SAR fields).
 */
export function extractP6ScheduleSnapshots(
  payload: P6CpmGanttPayload
): {
  sourceId: string;
  dataDate: string | null;
  activities: ScheduleActivitySnapshot[];
} | null {
  if (payload.status !== "ready") {
    return null;
  }

  const activities: ScheduleActivitySnapshot[] = payload.rows
    .filter((r) => !r.isSummaryOrLoe)
    .map((r) => {
      const startDate =
        r.statusCode === "TK_Complete" || r.statusCode === "TK_Active"
          ? r.actualStart ?? r.earlyStart
          : r.earlyStart;
      const finishDate =
        r.statusCode === "TK_Complete"
          ? r.actualFinish ?? r.earlyFinish
          : r.earlyFinish;

      return {
        activityCode: r.taskCode,
        taskName: r.taskName,
        wbsLabel: r.wbsName,
        statusCode: r.statusCode,
        startDate,
        finishDate,
        durationDays: r.remainingDurationDays,
        totalFloatDays: r.totalFloatDays,
        isMilestone: r.isMilestone,
        isCritical: r.isCritical,
      };
    });

  return {
    sourceId: payload.batch.id,
    dataDate: payload.batch.dataDate,
    activities,
  };
}

/**
 * Loads saved schedule baselines and the active comparison baseline's activities
 * for a project using the caller's own RLS-enforced Supabase session (zero cost columns).
 */
export async function loadProjectScheduleBaselines(
  _user: AuthenticatedUserProfile,
  projectId: string
): Promise<ProjectScheduleBaselinesData> {
  const supabase = await createSupabaseServerClient();

  const { data: baselinesData, error: blErr } = await supabase
    .from("schedule_baselines")
    .select(
      "id, project_id, baseline_name, source_type, source_id, data_date, is_comparison_baseline, activity_count, notes, created_by, created_at"
    )
    .eq("project_id", projectId)
    .order("created_at", { ascending: false });

  if (blErr) {
    if (isSchemaMissing(blErr)) {
      return {
        baselines: [],
        comparisonBaseline: null,
        comparisonActivities: [],
        schemaMissing: true,
        error: null,
      };
    }
    return {
      baselines: [],
      comparisonBaseline: null,
      comparisonActivities: [],
      schemaMissing: false,
      error: "تعذر تحميل خطوط الأساس للجدول الزمني حالياً.",
    };
  }

  const baselines = (baselinesData ?? []) as ScheduleBaselineRecord[];
  const comparisonBaseline =
    baselines.find((b) => b.is_comparison_baseline) ?? null;

  if (!comparisonBaseline) {
    return {
      baselines,
      comparisonBaseline: null,
      comparisonActivities: [],
      schemaMissing: false,
      error: null,
    };
  }

  const { data: actData, error: actErr } = await supabase
    .from("schedule_baseline_activities")
    .select(
      "id, baseline_id, activity_code, normalized_code, task_name, wbs_label, start_date, finish_date, duration_days, is_milestone, is_critical, sort_order"
    )
    .eq("baseline_id", comparisonBaseline.id)
    .order("sort_order", { ascending: true });

  if (actErr) {
    return {
      baselines,
      comparisonBaseline,
      comparisonActivities: [],
      schemaMissing: isSchemaMissing(actErr),
      error: isSchemaMissing(actErr)
        ? null
        : "تعذر تحميل أنشطة خط الأساس للمقارنة.",
    };
  }

  return {
    baselines,
    comparisonBaseline,
    comparisonActivities: (actData ?? []) as ScheduleBaselineActivityRecord[],
    schemaMissing: false,
    error: null,
  };
}
