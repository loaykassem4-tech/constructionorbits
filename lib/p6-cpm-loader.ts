import "server-only";
import type { AuthenticatedUserProfile } from "./auth";
import type {
  CpmActivityInput,
  CpmEngineInput,
  CpmRelationshipInput,
} from "./cpm-engine";
import type {
  P6ActivityRow,
  P6BatchSummary,
  P6CalendarRow,
  P6PredecessorRow,
} from "./p6-data";
import { isUserRole, type UserRole } from "./permissions";
import type { P6CalendarInput, SaudiCalendarOptions } from "./saudi-calendar";
import { createSupabaseServerClient } from "./supabase/server";

/**
 * Explicit column allowlists for P6 CPM loading.
 * Strictly schedule-only — ZERO cost, SAR, budget, rate, or amount columns.
 */
export const P6_CPM_SELECT_COLUMNS = {
  batches:
    "id, project_id, p6_proj_id, proj_short_name, file_name, file_sha256, encoding_used, header_version, plan_start_date, plan_end_date, scd_end_date, data_date, status, is_active, task_count, milestone_count, critical_count, near_critical_count, wbs_count, predecessor_count, calendar_days_duration, warnings, imported_at, activated_at",
  calendars: "p6_clndr_id, clndr_name, day_hr_cnt, clndr_data",
  activities:
    "id, p6_task_id, wbs_id, wbs_short_name, wbs_name, clndr_id, day_hr_cnt, task_code, task_name, task_type, status_code, target_start_date, target_end_date, early_start_date, early_end_date, late_start_date, late_end_date, act_start_date, act_end_date, target_drtn_hr_cnt, remain_drtn_hr_cnt, total_float_hr_cnt, free_float_hr_cnt, total_float_work_days, target_duration_work_days, remain_duration_work_days, driving_path_flag, is_milestone, is_critical, critical_reason, is_near_critical, cstr_type, cstr_date, cstr_type2, cstr_date2",
  predecessors: "task_id, pred_task_id, pred_type, lag_hr_cnt",
} as const;

const ALLOWED_CPM_ROLES: ReadonlySet<UserRole> = new Set([
  "admin",
  "pm",
  "tech_office",
  "finance",
  "procurement",
  "site_engineer",
]);

export type LoadProjectCpmInputResult =
  | {
      ok: true;
      batch: P6BatchSummary;
      engineInput: CpmEngineInput;
    }
  | {
      ok: false;
      reason:
        | "forbidden"
        | "no_active_batch"
        | "missing_data_date"
        | "schema_missing"
        | "error";
      message: string;
    };

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * Pure mapper from persisted `p6_*` rows to `CpmEngineInput`.
 * Never mutates imported P6 values and never silently defaults `data_date`.
 */
export function mapP6RowsToCpmInput(params: {
  batch: P6BatchSummary;
  calendars: ReadonlyArray<P6CalendarRow>;
  activities: ReadonlyArray<P6ActivityRow>;
  predecessors: ReadonlyArray<P6PredecessorRow>;
  nearCriticalDays?: number;
  saudiCalendarOptions?: SaudiCalendarOptions;
}): CpmEngineInput {
  const { batch, calendars, activities, predecessors } = params;
  if (!batch.data_date) {
    throw new Error("MISSING_DATA_DATE: Active P6 batch has no data_date.");
  }

  const mappedCalendars: P6CalendarInput[] = calendars.map((c) => ({
    id: c.p6_clndr_id,
    name: c.clndr_name,
    dayHrCnt: toNullableNumber(c.day_hr_cnt),
    clndrData: c.clndr_data ?? null,
  }));

  const mappedActivities: CpmActivityInput[] = activities.map((a) => ({
    id: a.p6_task_id,
    taskCode: a.task_code,
    taskName: a.task_name,
    taskType: a.task_type,
    statusCode: a.status_code,
    wbsId: a.wbs_id,
    calendarId: a.clndr_id,
    dayHrCnt: toNullableNumber(a.day_hr_cnt),
    targetDurationHours: toNullableNumber(a.target_drtn_hr_cnt),
    remainingDurationHours: toNullableNumber(a.remain_drtn_hr_cnt),
    actualStart: a.act_start_date,
    actualFinish: a.act_end_date,
    constraintType: a.cstr_type ?? null,
    constraintDate: a.cstr_date ?? null,
    constraintType2: a.cstr_type2 ?? null,
    constraintDate2: a.cstr_date2 ?? null,
    p6EarlyStart: a.early_start_date ?? a.target_start_date,
    p6EarlyFinish: a.early_end_date ?? a.target_end_date,
    p6LateStart: a.late_start_date ?? null,
    p6LateFinish: a.late_end_date ?? null,
    p6TotalFloatHours: toNullableNumber(a.total_float_hr_cnt),
    p6FreeFloatHours: toNullableNumber(a.free_float_hr_cnt),
  }));

  const mappedRelationships: CpmRelationshipInput[] = predecessors.map((p) => ({
    predecessorId: p.pred_task_id,
    successorId: p.task_id,
    type: p.pred_type,
    lagHours: toNullableNumber(p.lag_hr_cnt),
  }));

  return {
    dataDate: batch.data_date,
    projectStart: batch.plan_start_date,
    mustFinishBy: batch.plan_end_date,
    activities: mappedActivities,
    relationships: mappedRelationships,
    calendars: mappedCalendars,
    nearCriticalDays: params.nearCriticalDays ?? 5,
    saudiCalendarOptions: params.saudiCalendarOptions,
  };
}

/**
 * Minimal Supabase client shape needed by the loader (supports dependency injection in tests).
 */
export interface P6CpmSupabaseClientLike {
  rpc: (
    fn: string,
    args?: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: unknown) => unknown;
    };
  };
}

function isSchemaMissingError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "PGRST205" || err.code === "42703") {
    return true;
  }
  return /p6_import_batches|v_p6_active_activities|clndr_data|cstr_type|late_start_date/i.test(
    err.message ?? ""
  );
}

/**
 * Loads the active Primavera P6 schedule for a project and maps it to `CpmEngineInput`.
 *
 * Security & Privacy:
 * - Always uses user-scoped Supabase client (RLS enforced, NEVER service-role).
 * - `site_engineer` is fail-closed scoped via `public.can_read_project(project_id)` + RLS
 *   (`app_private.is_assigned_to_project(project_id)`).
 * - Never selects cost/SAR columns.
 */
export async function loadProjectCpmInput(
  user: AuthenticatedUserProfile,
  projectId: string,
  options?: {
    nearCriticalDays?: number;
    saudiCalendarOptions?: SaudiCalendarOptions;
    supabaseClient?: P6CpmSupabaseClientLike;
  }
): Promise<LoadProjectCpmInputResult> {
  if (!isUserRole(user.role) || !ALLOWED_CPM_ROLES.has(user.role)) {
    return {
      ok: false,
      reason: "forbidden",
      message: "Role is not authorized to load P6 schedule data.",
    };
  }

  try {
    const supabase =
      options?.supabaseClient ??
      ((await createSupabaseServerClient()) as unknown as P6CpmSupabaseClientLike);

    // Fail-closed project scoping for site_engineer (matches existing RLS & Phase 7A helper)
    if (user.role === "site_engineer") {
      const { data: canRead, error: scopeError } = await supabase.rpc(
        "can_read_project",
        { p_project_id: projectId }
      );
      if (scopeError || canRead !== true) {
        return {
          ok: false,
          reason: "forbidden",
          message: "Site engineer is not actively assigned to this project.",
        };
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase as any;

    const { data: batchRows, error: batchError } = await sb
      .from("p6_import_batches")
      .select(P6_CPM_SELECT_COLUMNS.batches)
      .eq("project_id", projectId)
      .eq("status", "ready")
      .eq("is_active", true)
      .limit(1);

    if (batchError) {
      if (isSchemaMissingError(batchError)) {
        return {
          ok: false,
          reason: "schema_missing",
          message: "P6 CPM schema or migration 000019 is not applied.",
        };
      }
      return {
        ok: false,
        reason: "error",
        message: "Failed to load active P6 import batch.",
      };
    }

    const activeBatch = ((batchRows ?? []) as P6BatchSummary[])[0] ?? null;
    if (!activeBatch) {
      return {
        ok: false,
        reason: "no_active_batch",
        message: "No active P6 schedule batch found for this project.",
      };
    }

    if (!activeBatch.data_date) {
      return {
        ok: false,
        reason: "missing_data_date",
        message:
          "Active P6 schedule batch has no data_date; CPM engine will not silently default it.",
      };
    }

    const [calRes, actRes, predRes] = await Promise.all([
      sb
        .from("p6_calendars")
        .select(P6_CPM_SELECT_COLUMNS.calendars)
        .eq("batch_id", activeBatch.id)
        .limit(500),
      sb
        .from("v_p6_active_activities")
        .select(P6_CPM_SELECT_COLUMNS.activities)
        .eq("batch_id", activeBatch.id)
        .order("task_code", { ascending: true })
        .limit(15000),
      sb
        .from("p6_activity_predecessors")
        .select(P6_CPM_SELECT_COLUMNS.predecessors)
        .eq("batch_id", activeBatch.id)
        .limit(30000),
    ]);

    const queryErr = calRes.error ?? actRes.error ?? predRes.error;
    if (queryErr) {
      if (isSchemaMissingError(queryErr)) {
        return {
          ok: false,
          reason: "schema_missing",
          message: "P6 CPM columns from migration 000019 are not yet available.",
        };
      }
      return {
        ok: false,
        reason: "error",
        message: "Failed to load P6 schedule details.",
      };
    }

    const engineInput = mapP6RowsToCpmInput({
      batch: activeBatch,
      calendars: (calRes.data ?? []) as P6CalendarRow[],
      activities: (actRes.data ?? []) as P6ActivityRow[],
      predecessors: (predRes.data ?? []) as P6PredecessorRow[],
      nearCriticalDays: options?.nearCriticalDays,
      saudiCalendarOptions: options?.saudiCalendarOptions,
    });

    return {
      ok: true,
      batch: activeBatch,
      engineInput,
    };
  } catch {
    return {
      ok: false,
      reason: "error",
      message: "Unexpected error loading P6 CPM schedule.",
    };
  }
}
