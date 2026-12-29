import "server-only";
import type { AuthenticatedUserProfile } from "./auth";
import { isValidUuid } from "./format";
import { isUserRole, type UserRole } from "./permissions";
import { createSupabaseServerClient } from "./supabase/server";
import {
  computeEmployeeKpiSnapshot,
  type IndividualKpiSnapshot,
  type TaskPriority,
  type TaskStatus,
} from "./team-kpis";

export type ReviewPeriodType = "month" | "quarter";
export type ReviewStatus = "draft" | "published";

export interface PerformanceReviewRow {
  id: string;
  period_type: ReviewPeriodType;
  period_start: string;
  period_end: string;
  reviewee_id: string;
  reviewee_name: string;
  reviewee_role: UserRole;
  reviewer_id: string;
  reviewer_name: string;
  rating: number | null;
  kpi_snapshot: IndividualKpiSnapshot | Record<string, unknown>;
  strengths: string | null;
  improvement_notes: string | null;
  status: ReviewStatus;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReviewUserOption {
  id: string;
  full_name: string;
  role: UserRole;
  is_active: boolean;
}

export interface ReviewsPageData {
  migrationPending: boolean;
  error?: string;
  reviews: PerformanceReviewRow[];
  users: ReviewUserOption[];
  directReportIds: string[];
}

function isSchemaMissingError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "PGRST205") return true;
  return /performance_reviews|user_reporting_lines|project_tasks|does not exist|schema cache/i.test(
    err.message ?? ""
  );
}

/**
 * Computes an employee's zero-SAR KPI snapshot strictly on the server
 * under the caller's own RLS session (NEVER service_role).
 */
export async function computeServerKpiSnapshotForReview(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  params: {
    revieweeId: string;
    revieweeRole: string;
    periodStart: string;
    periodEnd: string;
    todayIso: string;
  }
): Promise<IndividualKpiSnapshot> {
  const { revieweeId, revieweeRole, periodStart, periodEnd, todayIso } = params;

  const isSiteEngineer = revieweeRole === "site_engineer";

  const [tasksRes, assignmentsRes, logsRes] = await Promise.all([
    supabase
      .from("project_tasks")
      .select("id, priority, status, due_date, completed_at")
      .eq("assignee_id", revieweeId)
      .limit(1000),
    isSiteEngineer
      ? supabase
          .from("user_project_assignments")
          .select("project_id, assigned_from, assigned_to")
          .eq("user_id", revieweeId)
      : Promise.resolve({ data: [] }),
    isSiteEngineer
      ? supabase
          .from("site_daily_logs")
          .select("project_id, log_date")
          .eq("created_by", revieweeId)
          .gte("log_date", periodStart)
          .lte("log_date", periodEnd)
          .limit(2000)
      : Promise.resolve({ data: [] }),
  ]);

  const tasks = ((tasksRes.data ?? []) as Array<Record<string, unknown>>).map(
    (t) => ({
      id: String(t.id),
      priority: String(t.priority ?? "medium") as TaskPriority,
      status: String(t.status ?? "todo") as TaskStatus,
      dueDate: typeof t.due_date === "string" ? t.due_date : null,
      completedAt: typeof t.completed_at === "string" ? t.completed_at : null,
    })
  );

  const assignments = (
    (assignmentsRes.data ?? []) as Array<Record<string, unknown>>
  ).map((a) => ({
    projectId: String(a.project_id),
    assignedFrom: String(a.assigned_from),
    assignedTo: typeof a.assigned_to === "string" ? a.assigned_to : null,
  }));

  const dailyLogs = ((logsRes.data ?? []) as Array<Record<string, unknown>>)
    .filter((l) => typeof l.project_id === "string" && typeof l.log_date === "string")
    .map((l) => ({
      projectId: String(l.project_id),
      logDate: String(l.log_date),
    }));

  return computeEmployeeKpiSnapshot({
    role: revieweeRole,
    tasks,
    assignments,
    dailyLogs,
    period: {
      periodStart,
      periodEnd,
      today: todayIso,
    },
  });
}

/**
 * Pure Rule 3 visibility predicate (also unit-tested in tests/reviews-auth.test.ts).
 */
export function canUserReadReview(params: {
  callerId: string;
  callerRole: UserRole;
  revieweeId: string;
  reviewerId: string;
  status: ReviewStatus;
  directReportIds: ReadonlySet<string>;
}): boolean {
  const { callerId, callerRole, revieweeId, reviewerId, status, directReportIds } =
    params;

  if (callerRole === "admin") return true;
  if (revieweeId === callerId && status === "published") return true;
  if (callerRole === "pm") {
    if (status === "draft" && reviewerId === callerId) return true;
    if (status === "published" && directReportIds.has(revieweeId)) return true;
  }
  return false;
}

export async function getReviewsPageData(
  caller: AuthenticatedUserProfile
): Promise<ReviewsPageData> {
  try {
    const supabase = await createSupabaseServerClient();

    const [reviewsRes, profilesRes, reportingRes] = await Promise.all([
      supabase
        .from("performance_reviews")
        .select(
          "id, period_type, period_start, period_end, reviewee_id, reviewer_id, rating, kpi_snapshot, strengths, improvement_notes, status, published_at, created_at, updated_at"
        )
        .order("period_start", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(200),
      supabase
        .from("user_profiles")
        .select("id, full_name, role, is_active")
        .order("full_name", { ascending: true }),
      caller.role === "admin" || caller.role === "pm"
        ? supabase
            .from("user_reporting_lines")
            .select("user_id, manager_id")
            .eq("manager_id", caller.id)
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (
      isSchemaMissingError(reviewsRes.error) ||
      isSchemaMissingError(reportingRes.error)
    ) {
      return {
        migrationPending: true,
        reviews: [],
        users: [],
        directReportIds: [],
      };
    }

    if (reviewsRes.error) {
      throw new Error(reviewsRes.error.message);
    }

    const users: ReviewUserOption[] = (
      (profilesRes.data ?? []) as Array<Record<string, unknown>>
    )
      .filter((r) => isUserRole(r.role))
      .map((r) => ({
        id: String(r.id),
        full_name: String(r.full_name ?? "—"),
        role: r.role as UserRole,
        is_active: Boolean(r.is_active),
      }));

    const userMap = new Map<string, ReviewUserOption>();
    for (const u of users) userMap.set(u.id, u);

    const directReportIds = (
      (reportingRes.data ?? []) as Array<Record<string, unknown>>
    ).map((r) => String(r.user_id));
    const directReportSet = new Set(directReportIds);

    const rawReviews = (reviewsRes.data ?? []) as Array<Record<string, unknown>>;

    // Defense-in-depth application-layer check matching RLS Rule 3
    const reviews: PerformanceReviewRow[] = rawReviews
      .filter((r) =>
        canUserReadReview({
          callerId: caller.id,
          callerRole: caller.role,
          revieweeId: String(r.reviewee_id),
          reviewerId: String(r.reviewer_id),
          status: String(r.status) as ReviewStatus,
          directReportIds: directReportSet,
        })
      )
      .map((r) => {
        const reviewee = userMap.get(String(r.reviewee_id));
        const reviewer = userMap.get(String(r.reviewer_id));
        return {
          id: String(r.id),
          period_type: String(r.period_type) as ReviewPeriodType,
          period_start: String(r.period_start),
          period_end: String(r.period_end),
          reviewee_id: String(r.reviewee_id),
          reviewee_name: reviewee?.full_name ?? String(r.reviewee_id).slice(0, 8),
          reviewee_role: reviewee?.role ?? "site_engineer",
          reviewer_id: String(r.reviewer_id),
          reviewer_name: reviewer?.full_name ?? String(r.reviewer_id).slice(0, 8),
          rating:
            r.rating === null || r.rating === undefined ? null : Number(r.rating),
          kpi_snapshot:
            r.kpi_snapshot && typeof r.kpi_snapshot === "object"
              ? (r.kpi_snapshot as Record<string, unknown>)
              : {},
          strengths: typeof r.strengths === "string" ? r.strengths : null,
          improvement_notes:
            typeof r.improvement_notes === "string"
              ? r.improvement_notes
              : null,
          status: String(r.status) as ReviewStatus,
          published_at:
            typeof r.published_at === "string" ? r.published_at : null,
          created_at: String(r.created_at ?? ""),
          updated_at: String(r.updated_at ?? ""),
        };
      });

    return {
      migrationPending: false,
      reviews,
      users,
      directReportIds,
    };
  } catch (err) {
    return {
      migrationPending: false,
      error:
        err instanceof Error && err.message
          ? err.message
          : "تعذر تحميل بيانات تقييمات الأداء حالياً.",
      reviews: [],
      users: [],
      directReportIds: [],
    };
  }
}

/**
 * Loads a single review for A4 print under strict Rule 3 authorization.
 * Returns `{ notFound: true }` for BOTH missing and unauthorized IDs (anti-enumeration 404).
 */
export async function getReviewForPrint(
  caller: AuthenticatedUserProfile,
  reviewId: string
): Promise<
  | { notFound: true }
  | { notFound: false; review: PerformanceReviewRow }
> {
  if (!isValidUuid(reviewId)) {
    return { notFound: true };
  }

  const supabase = await createSupabaseServerClient();

  const { data: row, error } = await supabase
    .from("performance_reviews")
    .select(
      "id, period_type, period_start, period_end, reviewee_id, reviewer_id, rating, kpi_snapshot, strengths, improvement_notes, status, published_at, created_at, updated_at"
    )
    .eq("id", reviewId)
    .maybeSingle();

  if (error || !row) {
    return { notFound: true };
  }

  const revieweeId = String(row.reviewee_id);
  const reviewerId = String(row.reviewer_id);
  const status = String(row.status) as ReviewStatus;

  let directReportIds = new Set<string>();
  if (caller.role === "pm") {
    const { data: rl } = await supabase
      .from("user_reporting_lines")
      .select("user_id")
      .eq("manager_id", caller.id)
      .eq("user_id", revieweeId)
      .maybeSingle();
    if (rl) {
      directReportIds = new Set([revieweeId]);
    }
  }

  if (
    !canUserReadReview({
      callerId: caller.id,
      callerRole: caller.role,
      revieweeId,
      reviewerId,
      status,
      directReportIds,
    })
  ) {
    return { notFound: true };
  }

  const { data: profiles } = await supabase
    .from("user_profiles")
    .select("id, full_name, role")
    .in("id", [revieweeId, reviewerId]);

  const map = new Map<string, { full_name: string; role: UserRole }>();
  for (const p of (profiles ?? []) as Array<Record<string, unknown>>) {
    if (isUserRole(p.role)) {
      map.set(String(p.id), {
        full_name: String(p.full_name ?? "—"),
        role: p.role,
      });
    }
  }

  return {
    notFound: false,
    review: {
      id: String(row.id),
      period_type: String(row.period_type) as ReviewPeriodType,
      period_start: String(row.period_start),
      period_end: String(row.period_end),
      reviewee_id: revieweeId,
      reviewee_name: map.get(revieweeId)?.full_name ?? revieweeId.slice(0, 8),
      reviewee_role: map.get(revieweeId)?.role ?? "site_engineer",
      reviewer_id: reviewerId,
      reviewer_name: map.get(reviewerId)?.full_name ?? reviewerId.slice(0, 8),
      rating:
        row.rating === null || row.rating === undefined
          ? null
          : Number(row.rating),
      kpi_snapshot:
        row.kpi_snapshot && typeof row.kpi_snapshot === "object"
          ? (row.kpi_snapshot as Record<string, unknown>)
          : {},
      strengths: typeof row.strengths === "string" ? row.strengths : null,
      improvement_notes:
        typeof row.improvement_notes === "string"
          ? row.improvement_notes
          : null,
      status,
      published_at:
        typeof row.published_at === "string" ? row.published_at : null,
      created_at: String(row.created_at ?? ""),
      updated_at: String(row.updated_at ?? ""),
    },
  };
}
