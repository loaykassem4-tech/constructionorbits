import "server-only";
import type { AuthenticatedUserProfile } from "./auth";
import { hasPermission } from "./permissions";
import { createSupabaseServerClient } from "./supabase/server";

export interface P6BatchSummary {
  id: string;
  project_id: string;
  p6_proj_id: string;
  proj_short_name: string;
  file_name: string;
  file_sha256: string;
  encoding_used: string;
  header_version: string | null;
  plan_start_date: string | null;
  plan_end_date: string | null;
  scd_end_date: string | null;
  data_date: string | null;
  status: string;
  is_active: boolean;
  task_count: number;
  milestone_count: number;
  critical_count: number;
  near_critical_count: number;
  wbs_count: number;
  predecessor_count: number;
  calendar_days_duration: number | null;
  warnings: Array<{
    code: string;
    count: number;
    messageAr: string;
    messageEn: string;
    samples?: string[];
  }>;
  imported_at: string;
  activated_at: string | null;
}

export interface P6CalendarRow {
  p6_clndr_id: string;
  clndr_name: string;
  day_hr_cnt: number | null;
  clndr_data?: string | null;
}

export interface P6WbsRow {
  p6_wbs_id: string;
  parent_wbs_id: string | null;
  proj_node_flag: boolean;
  wbs_short_name: string;
  wbs_name: string;
  depth: number;
  is_orphan: boolean;
}

export interface P6ActivityRow {
  id: string;
  p6_task_id: string;
  wbs_id: string | null;
  wbs_short_name: string | null;
  wbs_name: string | null;
  clndr_id: string | null;
  day_hr_cnt: number | null;
  task_code: string;
  task_name: string;
  task_type: string;
  status_code: string;
  target_start_date: string | null;
  target_end_date: string | null;
  early_start_date: string | null;
  early_end_date: string | null;
  act_start_date: string | null;
  act_end_date: string | null;
  target_drtn_hr_cnt: number | null;
  remain_drtn_hr_cnt: number | null;
  total_float_hr_cnt: number | null;
  free_float_hr_cnt: number | null;
  total_float_work_days: number | null;
  target_duration_work_days: number | null;
  remain_duration_work_days: number | null;
  driving_path_flag: boolean;
  is_milestone: boolean;
  is_critical: boolean;
  critical_reason: "float" | "driving" | "both" | null;
  is_near_critical: boolean;
  cstr_type?: string | null;
  cstr_date?: string | null;
  cstr_type2?: string | null;
  cstr_date2?: string | null;
  late_start_date?: string | null;
  late_end_date?: string | null;
}

export interface P6PredecessorRow {
  task_id: string;
  pred_task_id: string;
  pred_type: "PR_FS" | "PR_SS" | "PR_FF" | "PR_SF";
  lag_hr_cnt: number | null;
}

export interface ProjectP6SchedulePayload {
  batches: P6BatchSummary[];
  activeBatch: P6BatchSummary | null;
  wbsNodes: P6WbsRow[];
  activities: P6ActivityRow[];
  predecessors: P6PredecessorRow[];
  schemaMissing?: boolean;
  error?: string;
}

function isSchemaMissingError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "PGRST205") return true;
  return /p6_import_batches|v_p6_active_activities/i.test(err.message ?? "");
}

export async function getProjectP6Schedule(
  user: AuthenticatedUserProfile,
  projectId: string
): Promise<ProjectP6SchedulePayload> {
  // Decision #2: site_engineer is strictly excluded from P6 schedule views.
  if (!hasPermission(user.role, "projects:read")) {
    return {
      batches: [],
      activeBatch: null,
      wbsNodes: [],
      activities: [],
      predecessors: [],
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data: batchData, error: batchError } = await supabase
      .from("p6_import_batches")
      .select(
        "id, project_id, p6_proj_id, proj_short_name, file_name, file_sha256, encoding_used, header_version, plan_start_date, plan_end_date, scd_end_date, data_date, status, is_active, task_count, milestone_count, critical_count, near_critical_count, wbs_count, predecessor_count, calendar_days_duration, warnings, imported_at, activated_at"
      )
      .eq("project_id", projectId)
      .eq("status", "ready")
      .order("is_active", { ascending: false })
      .order("imported_at", { ascending: false });

    if (batchError) {
      if (isSchemaMissingError(batchError)) {
        return {
          batches: [],
          activeBatch: null,
          wbsNodes: [],
          activities: [],
          predecessors: [],
          schemaMissing: true,
        };
      }
      return {
        batches: [],
        activeBatch: null,
        wbsNodes: [],
        activities: [],
        predecessors: [],
        error: "تعذر تحميل إصدارات جدول Primavera P6 حالياً.",
      };
    }

    const batches = (batchData ?? []) as P6BatchSummary[];
    const activeBatch = batches.find((b) => b.is_active) ?? null;

    if (!activeBatch) {
      return {
        batches,
        activeBatch: null,
        wbsNodes: [],
        activities: [],
        predecessors: [],
      };
    }

    const [wbsRes, actRes, predRes] = await Promise.all([
      supabase
        .from("p6_wbs_nodes")
        .select(
          "p6_wbs_id, parent_wbs_id, proj_node_flag, wbs_short_name, wbs_name, depth, is_orphan"
        )
        .eq("batch_id", activeBatch.id)
        .order("depth", { ascending: true })
        .order("wbs_short_name", { ascending: true }),
      supabase
        .from("v_p6_active_activities")
        .select(
          "id, p6_task_id, wbs_id, wbs_short_name, wbs_name, clndr_id, day_hr_cnt, task_code, task_name, task_type, status_code, target_start_date, target_end_date, early_start_date, early_end_date, act_start_date, act_end_date, target_drtn_hr_cnt, remain_drtn_hr_cnt, total_float_hr_cnt, free_float_hr_cnt, total_float_work_days, target_duration_work_days, remain_duration_work_days, driving_path_flag, is_milestone, is_critical, critical_reason, is_near_critical"
        )
        .eq("batch_id", activeBatch.id)
        .order("is_critical", { ascending: false })
        .order("total_float_hr_cnt", { ascending: true, nullsFirst: false })
        .order("task_code", { ascending: true })
        .limit(5000),
      supabase
        .from("p6_activity_predecessors")
        .select("task_id, pred_task_id, pred_type, lag_hr_cnt")
        .eq("batch_id", activeBatch.id)
        .limit(10000),
    ]);

    return {
      batches,
      activeBatch,
      wbsNodes: (wbsRes.data ?? []) as P6WbsRow[],
      activities: (actRes.data ?? []) as P6ActivityRow[],
      predecessors: (predRes.data ?? []) as P6PredecessorRow[],
    };
  } catch {
    return {
      batches: [],
      activeBatch: null,
      wbsNodes: [],
      activities: [],
      predecessors: [],
      error: "تعذر الاتصال بالخادم لتحميل جدول Primavera P6.",
    };
  }
}
