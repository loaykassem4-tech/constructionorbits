import "server-only";
import type { AuthenticatedUserProfile } from "./auth";
import { isValidUuid } from "./format";
import { isUserRole, type UserRole } from "./permissions";
import { createSupabaseServerClient } from "./supabase/server";
import type { TaskPriority, TaskStatus } from "./team-kpis";

export interface TeamUserOption {
  id: string;
  full_name: string;
  role: UserRole;
  is_active: boolean;
}

export interface ReportingLineRow {
  user_id: string;
  manager_id: string;
  updated_at: string;
}

export interface ProjectAssignmentRow {
  id: string;
  user_id: string;
  project_id: string;
  assigned_from: string;
  assigned_to: string | null;
}

export interface TeamProjectOption {
  id: string;
  project_code: string;
  name: string;
}

export interface TeamBoqOption {
  id: string;
  project_id: string;
  item_code: string;
  title: string;
}

export interface ProjectTaskViewRow {
  id: string;
  title: string;
  description: string | null;
  project_id: string | null;
  project_name: string | null;
  project_code: string | null;
  boq_item_id: string | null;
  p6_task_code: string | null;
  p6_missing_warning: boolean;
  assignee_id: string;
  assignee_name: string;
  assigned_by: string;
  assigned_by_name: string;
  priority: TaskPriority;
  due_date: string | null;
  status: TaskStatus;
  blocked_reason: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TeamPageData {
  migrationPending: boolean;
  error?: string;
  users: TeamUserOption[];
  reportingLines: ReportingLineRow[];
  projectAssignments: ProjectAssignmentRow[];
  projects: TeamProjectOption[];
  boqItems: TeamBoqOption[];
  tasks: ProjectTaskViewRow[];
}

function isSchemaMissingError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "PGRST205") return true;
  return /user_reporting_lines|user_project_assignments|project_tasks|performance_reviews|does not exist|schema cache/i.test(
    err.message ?? ""
  );
}

/**
 * Loads Team Coordination & Task Board data strictly using the caller's own
 * RLS-enforced Supabase session (NEVER service_role).
 */
export async function getTeamPageData(
  caller: AuthenticatedUserProfile,
  options?: { projectId?: string }
): Promise<TeamPageData> {
  const isManager = caller.role === "admin" || caller.role === "pm";
  const filterProjectId =
    options?.projectId && isValidUuid(options.projectId)
      ? options.projectId
      : null;

  try {
    const supabase = await createSupabaseServerClient();

    let tasksQuery = supabase
      .from("project_tasks")
      .select(
        "id, title, description, project_id, boq_item_id, p6_task_code, assignee_id, assigned_by, priority, due_date, status, blocked_reason, completed_at, created_at, updated_at"
      )
      .order("due_date", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(500);

    if (filterProjectId) {
      tasksQuery = tasksQuery.eq("project_id", filterProjectId);
    }

    const [
      tasksRes,
      profilesRes,
      projectsRes,
      reportingRes,
      assignmentsRes,
      boqRes,
    ] = await Promise.all([
      tasksQuery,
      supabase
        .from("user_profiles")
        .select("id, full_name, role, is_active")
        .order("full_name", { ascending: true }),
      supabase
        .from("projects")
        .select("id, project_code, name")
        .order("project_code", { ascending: true }),
      isManager
        ? supabase
            .from("user_reporting_lines")
            .select("user_id, manager_id, updated_at")
        : Promise.resolve({ data: [], error: null }),
      isManager
        ? supabase
            .from("user_project_assignments")
            .select("id, user_id, project_id, assigned_from, assigned_to")
            .order("assigned_from", { ascending: false })
        : Promise.resolve({ data: [], error: null }),
      isManager
        ? (() => {
            let q = supabase
              .from("boq_items")
              .select("id, project_id, item_code, title")
              .order("item_code", { ascending: true })
              .limit(1000);
            if (filterProjectId) {
              q = q.eq("project_id", filterProjectId);
            }
            return q;
          })()
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (
      isSchemaMissingError(tasksRes.error) ||
      isSchemaMissingError(reportingRes.error) ||
      isSchemaMissingError(assignmentsRes.error)
    ) {
      return {
        migrationPending: true,
        users: [],
        reportingLines: [],
        projectAssignments: [],
        projects: [],
        boqItems: [],
        tasks: [],
      };
    }

    if (tasksRes.error) {
      throw new Error(tasksRes.error.message);
    }

    const users: TeamUserOption[] = (
      (profilesRes.data ?? []) as Array<Record<string, unknown>>
    )
      .filter((r) => isUserRole(r.role))
      .map((r) => ({
        id: String(r.id),
        full_name: String(r.full_name ?? "—"),
        role: r.role as UserRole,
        is_active: Boolean(r.is_active),
      }));

    const userNameMap = new Map<string, string>();
    for (const u of users) userNameMap.set(u.id, u.full_name);

    const projects: TeamProjectOption[] = (
      (projectsRes.data ?? []) as Array<Record<string, unknown>>
    ).map((r) => ({
      id: String(r.id),
      project_code: String(r.project_code ?? ""),
      name: String(r.name ?? ""),
    }));

    const projectMap = new Map<string, TeamProjectOption>();
    for (const p of projects) projectMap.set(p.id, p);

    const rawTasks = (tasksRes.data ?? []) as Array<Record<string, unknown>>;

    // Resolve P6 task codes against active revision per project (only if any task has p6_task_code)
    const p6ProjectIds = Array.from(
      new Set(
        rawTasks
          .filter(
            (t) =>
              typeof t.project_id === "string" &&
              typeof t.p6_task_code === "string" &&
              t.p6_task_code.trim().length > 0
          )
          .map((t) => String(t.project_id))
      )
    );

    const activeP6Keys = new Set<string>();
    if (p6ProjectIds.length > 0) {
      const { data: p6Rows } = await supabase
        .from("v_p6_active_activities")
        .select("project_id, task_code")
        .in("project_id", p6ProjectIds);

      for (const row of (p6Rows ?? []) as Array<Record<string, unknown>>) {
        activeP6Keys.add(`${String(row.project_id)}:${String(row.task_code)}`);
      }
    }

    const tasks: ProjectTaskViewRow[] = rawTasks.map((t) => {
      const projId = typeof t.project_id === "string" ? t.project_id : null;
      const proj = projId ? projectMap.get(projId) : undefined;
      const p6Code =
        typeof t.p6_task_code === "string" && t.p6_task_code.trim()
          ? t.p6_task_code.trim()
          : null;
      const p6Missing =
        projId !== null &&
        p6Code !== null &&
        !activeP6Keys.has(`${projId}:${p6Code}`);

      const assigneeId = String(t.assignee_id);
      const assignedById = String(t.assigned_by);

      return {
        id: String(t.id),
        title: String(t.title ?? ""),
        description: typeof t.description === "string" ? t.description : null,
        project_id: projId,
        project_name: proj?.name ?? null,
        project_code: proj?.project_code ?? null,
        boq_item_id: typeof t.boq_item_id === "string" ? t.boq_item_id : null,
        p6_task_code: p6Code,
        p6_missing_warning: p6Missing,
        assignee_id: assigneeId,
        assignee_name: userNameMap.get(assigneeId) ?? assigneeId.slice(0, 8),
        assigned_by: assignedById,
        assigned_by_name:
          userNameMap.get(assignedById) ?? assignedById.slice(0, 8),
        priority: String(t.priority ?? "medium") as TaskPriority,
        due_date: typeof t.due_date === "string" ? t.due_date : null,
        status: String(t.status ?? "todo") as TaskStatus,
        blocked_reason:
          typeof t.blocked_reason === "string" ? t.blocked_reason : null,
        completed_at:
          typeof t.completed_at === "string" ? t.completed_at : null,
        created_at: String(t.created_at ?? ""),
        updated_at: String(t.updated_at ?? ""),
      };
    });

    return {
      migrationPending: false,
      users,
      reportingLines: (
        (reportingRes.data ?? []) as Array<Record<string, unknown>>
      ).map((r) => ({
        user_id: String(r.user_id),
        manager_id: String(r.manager_id),
        updated_at: String(r.updated_at ?? ""),
      })),
      projectAssignments: (
        (assignmentsRes.data ?? []) as Array<Record<string, unknown>>
      ).map((r) => ({
        id: String(r.id),
        user_id: String(r.user_id),
        project_id: String(r.project_id),
        assigned_from: String(r.assigned_from),
        assigned_to: typeof r.assigned_to === "string" ? r.assigned_to : null,
      })),
      projects,
      boqItems: ((boqRes.data ?? []) as Array<Record<string, unknown>>).map(
        (r) => ({
          id: String(r.id),
          project_id: String(r.project_id),
          item_code: String(r.item_code ?? ""),
          title: String(r.title ?? ""),
        })
      ),
      tasks,
    };
  } catch (err) {
    return {
      migrationPending: false,
      error:
        err instanceof Error && err.message
          ? err.message
          : "تعذر تحميل بيانات الفريق والمهام حالياً.",
      users: [],
      reportingLines: [],
      projectAssignments: [],
      projects: [],
      boqItems: [],
      tasks: [],
    };
  }
}
