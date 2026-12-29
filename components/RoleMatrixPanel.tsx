"use client";

import { useState, useTransition } from "react";
import {
  AlertTriangle,
  Check,
  GitBranch,
  Minus,
  Plus,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  adminSetUserRoleAction,
  removeProjectAssignmentAction,
  setUserReportingLineAction,
  upsertProjectAssignmentAction,
} from "@/app/(dashboard)/team/actions";
import { tTeam, type Locale } from "@/lib/i18n";
import {
  hasPermission,
  PERMISSIONS,
  ROLE_BADGE_CLASSES,
  ROLE_LABELS_AR,
  USER_ROLES,
  type UserRole,
} from "@/lib/permissions";
import type {
  ProjectAssignmentRow,
  ReportingLineRow,
  TeamProjectOption,
  TeamUserOption,
} from "@/lib/team-data";

export function RoleMatrixPanel({
  locale,
  callerRole,
  users,
  reportingLines,
  projectAssignments,
  projects,
}: {
  locale: Locale;
  callerRole: UserRole;
  users: TeamUserOption[];
  reportingLines: ReportingLineRow[];
  projectAssignments: ProjectAssignmentRow[];
  projects: TeamProjectOption[];
}) {
  const isAdmin = callerRole === "admin";
  const isRtl = locale === "ar";
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  // Add project assignment form state (admin only)
  const [assignUserId, setAssignUserId] = useState(users[0]?.id ?? "");
  const [assignProjectId, setAssignProjectId] = useState(projects[0]?.id ?? "");
  const [assignFrom, setAssignFrom] = useState(
    () => new Date().toISOString().slice(0, 10)
  );
  const [assignTo, setAssignTo] = useState("");

  const reportingMap = new Map<string, string>();
  for (const rl of reportingLines) {
    reportingMap.set(rl.user_id, rl.manager_id);
  }

  const userNameMap = new Map<string, string>();
  for (const u of users) userNameMap.set(u.id, u.full_name);

  const projectLabelMap = new Map<string, string>();
  for (const p of projects) {
    projectLabelMap.set(p.id, `${p.project_code} — ${p.name}`);
  }

  const todayIso = new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Riyadh",
  });

  const getAssignmentStatus = (a: ProjectAssignmentRow): "active" | "future" | "expired" => {
    if (a.assigned_from > todayIso) return "future";
    if (a.assigned_to && a.assigned_to < todayIso) return "expired";
    return "active";
  };

  const activeAssignedUserIds = new Set(
    projectAssignments
      .filter((a) => getAssignmentStatus(a) === "active")
      .map((a) => a.user_id)
  );

  const unassignedSiteEngineers = users.filter(
    (u) =>
      u.role === "site_engineer" &&
      u.is_active &&
      !activeAssignedUserIds.has(u.id)
  );

  const handleRoleChange = (
    targetUserId: string,
    nextRole: UserRole,
    isActive: boolean
  ) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await adminSetUserRoleAction({
        targetUserId,
        role: nextRole,
        isActive,
      });
      if (res.ok) {
        setFeedback({
          kind: "ok",
          text: isRtl ? "تم تحديث صلاحية المستخدم بنجاح." : "User role updated.",
        });
      } else {
        setFeedback({ kind: "error", text: res.error });
      }
    });
  };

  const handleManagerChange = (userId: string, managerId: string) => {
    if (!managerId) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await setUserReportingLineAction({ userId, managerId });
      if (res.ok) {
        setFeedback({
          kind: "ok",
          text: isRtl ? "تم تحديث الخط الإداري بنجاح." : "Reporting line updated.",
        });
      } else {
        setFeedback({ kind: "error", text: res.error });
      }
    });
  };

  const handleAddAssignment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignUserId || !assignProjectId || !assignFrom) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await upsertProjectAssignmentAction({
        userId: assignUserId,
        projectId: assignProjectId,
        assignedFrom: assignFrom,
        assignedTo: assignTo || null,
      });
      if (res.ok) {
        setFeedback({
          kind: "ok",
          text: isRtl
            ? "تم حفظ تعيين المشروع التنظيمي."
            : "Organizational assignment saved.",
        });
        setAssignTo("");
      } else {
        setFeedback({ kind: "error", text: res.error });
      }
    });
  };

  const handleRemoveAssignment = (assignmentId: string) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await removeProjectAssignmentAction({ assignmentId });
      if (res.ok) {
        setFeedback({
          kind: "ok",
          text: isRtl ? "تمت إزالة التعيين." : "Assignment removed.",
        });
      } else {
        setFeedback({ kind: "error", text: res.error });
      }
    });
  };

  return (
    <div className="space-y-6" dir={isRtl ? "rtl" : "ltr"}>
      {feedback ? (
        <div
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
            feedback.kind === "error"
              ? "border-red-300/60 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
              : "border-emerald-300/60 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
          }`}
        >
          {feedback.kind === "error" ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-danger" />
          ) : (
            <Check className="h-4 w-4 shrink-0 text-success" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      {/* 1. Dynamic RBAC Matrix from lib/permissions.ts */}
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-primary dark:text-accent" />
            <div>
              <h2 className="text-base font-bold text-foreground">
                {tTeam("matrix_title", locale)}
              </h2>
              <p className="text-xs text-muted-foreground">
                {tTeam("matrix_subtitle", locale)}
              </p>
            </div>
          </div>
          <span className="rounded-full bg-muted px-3 py-1 text-xs font-semibold text-foreground ring-1 ring-border">
            {isAdmin
              ? tTeam("admin_editable_badge", locale)
              : tTeam("read_only_badge", locale)}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-start text-xs">
            <thead className="border-b border-border bg-muted/50 text-muted-foreground">
              <tr>
                <th className="sticky start-0 z-10 bg-muted/95 px-4 py-3 text-start font-semibold">
                  {isRtl ? "الصلاحية" : "Permission"}
                </th>
                {USER_ROLES.map((role) => (
                  <th key={role} className="px-3 py-3 text-center font-semibold">
                    <span
                      className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${ROLE_BADGE_CLASSES[role]}`}
                    >
                      {isRtl ? ROLE_LABELS_AR[role] : role}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {PERMISSIONS.map((perm) => (
                <tr key={perm} className="hover:bg-muted/30">
                  <td
                    className="sticky start-0 z-10 bg-card px-4 py-2 font-mono text-[11px] text-foreground"
                    dir="ltr"
                  >
                    {perm}
                  </td>
                  {USER_ROLES.map((role) => {
                    const allowed = hasPermission(role, perm);
                    return (
                      <td key={role} className="px-3 py-2 text-center">
                        {allowed ? (
                          <Check
                            className="mx-auto h-4 w-4 text-success"
                            aria-label="allowed"
                          />
                        ) : (
                          <Minus
                            className="mx-auto h-4 w-4 text-muted-foreground/40"
                            aria-label="denied"
                          />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 2. Role & Reporting Line Management */}
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        <div className="flex items-center gap-2.5 border-b border-border px-5 py-4">
          <GitBranch className="h-5 w-5 text-primary dark:text-accent" />
          <div>
            <h2 className="text-base font-bold text-foreground">
              {tTeam("org_title", locale)}
            </h2>
            <p className="text-xs text-muted-foreground">
              {isAdmin
                ? isRtl
                  ? "تعديل الدور أو الحالة أو المدير المباشر (يمنع الحلقات وحذف آخر مدير)."
                  : "Manage roles, active state, and reporting manager (cycles and removing the last admin are blocked)."
                : isRtl
                  ? "عرض للقراءة فقط حسب صلاحيات مدير المشروع."
                  : "Read-only view for PM role."}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-start text-xs">
            <thead className="border-b border-border bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-4 py-3 text-start font-semibold">
                  {isRtl ? "الموظف" : "User"}
                </th>
                <th className="px-4 py-3 text-start font-semibold">
                  {isRtl ? "الدور" : "Role"}
                </th>
                <th className="px-4 py-3 text-start font-semibold">
                  {isRtl ? "الحالة" : "Status"}
                </th>
                <th className="px-4 py-3 text-start font-semibold">
                  {isRtl ? "المدير المباشر" : "Direct Manager"}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {users.map((u) => {
                const currentManagerId = reportingMap.get(u.id) ?? "";
                return (
                  <tr key={u.id} className="hover:bg-muted/30">
                    <td className="px-4 py-2.5 font-semibold text-foreground">
                      {u.full_name}
                    </td>
                    <td className="px-4 py-2.5">
                      {isAdmin ? (
                        <select
                          value={u.role}
                          disabled={isPending}
                          onChange={(e) =>
                            handleRoleChange(
                              u.id,
                              e.target.value as UserRole,
                              u.is_active
                            )
                          }
                          className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground focus:border-accent focus:outline-none"
                        >
                          {USER_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {isRtl ? ROLE_LABELS_AR[r] : r}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span
                          className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${ROLE_BADGE_CLASSES[u.role]}`}
                        >
                          {isRtl ? ROLE_LABELS_AR[u.role] : u.role}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      {isAdmin ? (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() =>
                            handleRoleChange(u.id, u.role, !u.is_active)
                          }
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 transition-opacity hover:opacity-80 disabled:opacity-50 ${
                            u.is_active
                              ? "bg-emerald-100 text-emerald-900 ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30"
                              : "bg-muted text-muted-foreground ring-border"
                          }`}
                        >
                          {u.is_active
                            ? isRtl
                              ? "نشط"
                              : "Active"
                            : isRtl
                              ? "موقوف"
                              : "Inactive"}
                        </button>
                      ) : (
                        <span className="text-muted-foreground">
                          {u.is_active
                            ? isRtl
                              ? "نشط"
                              : "Active"
                            : isRtl
                              ? "موقوف"
                              : "Inactive"}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      {isAdmin ? (
                        <select
                          value={currentManagerId}
                          disabled={isPending}
                          onChange={(e) =>
                            handleManagerChange(u.id, e.target.value)
                          }
                          className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground focus:border-accent focus:outline-none"
                        >
                          <option value="">
                            {isRtl ? "— غير محدد —" : "— Unassigned —"}
                          </option>
                          {users
                            .filter((cand) => cand.id !== u.id && cand.is_active)
                            .map((cand) => (
                              <option key={cand.id} value={cand.id}>
                                {cand.full_name}
                              </option>
                            ))}
                        </select>
                      ) : (
                        <span className="text-muted-foreground">
                          {currentManagerId
                            ? userNameMap.get(currentManagerId) ?? "—"
                            : "—"}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. Organizational Project Assignments (RLS Scope for site_engineer) */}
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        <div className="border-b border-border px-5 py-4">
          <h2 className="text-base font-bold text-foreground">
            {tTeam("assignments_title", locale)}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {isRtl
              ? "يتحكم هذا الجدول بصلاحيات الوصول الفعلية لمهندسي الموقع (Fail-Closed RLS). التعديل مقتصر على مدير النظام."
              : "Controls active project RLS access for site engineers (fail-closed). Admin-only writes."}
          </p>
        </div>

        {unassignedSiteEngineers.length > 0 ? (
          <div
            role="status"
            className="flex items-start gap-2.5 border-b border-amber-300/70 bg-amber-50 px-5 py-3 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <div>
              <p className="font-semibold">
                {isRtl
                  ? `تنبيه: ${unassignedSiteEngineers.length} مهندس موقع نشط بدون تعيين مشروع نشط`
                  : `Warning: ${unassignedSiteEngineers.length} active site engineer(s) have no active project assignment`}
              </p>
              <p className="mt-0.5 opacity-90">
                {unassignedSiteEngineers.map((u) => u.full_name).join("، ")}
              </p>
            </div>
          </div>
        ) : null}

        {isAdmin && users.length > 0 && projects.length > 0 ? (
          <form
            onSubmit={handleAddAssignment}
            className="grid grid-cols-1 gap-3 border-b border-border bg-muted/30 p-4 sm:grid-cols-2 lg:grid-cols-5"
          >
            <select
              value={assignUserId}
              onChange={(e) => setAssignUserId(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name}
                </option>
              ))}
            </select>
            <select
              value={assignProjectId}
              onChange={(e) => setAssignProjectId(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.project_code} — {p.name}
                </option>
              ))}
            </select>
            <input
              type="date"
              required
              value={assignFrom}
              onChange={(e) => setAssignFrom(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
              aria-label={isRtl ? "من تاريخ" : "Assigned from"}
            />
            <input
              type="date"
              value={assignTo}
              onChange={(e) => setAssignTo(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
              aria-label={isRtl ? "إلى تاريخ" : "Assigned to"}
            />
            <button
              type="submit"
              disabled={isPending}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{tTeam("save", locale)}</span>
            </button>
          </form>
        ) : null}

        <div className="overflow-x-auto">
          <table className="w-full text-start text-xs">
            <thead className="border-b border-border bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-4 py-3 text-start font-semibold">
                  {isRtl ? "الموظف" : "User"}
                </th>
                <th className="px-4 py-3 text-start font-semibold">
                  {isRtl ? "المشروع" : "Project"}
                </th>
                <th className="px-4 py-3 text-start font-semibold">
                  {isRtl ? "من" : "From"}
                </th>
                <th className="px-4 py-3 text-start font-semibold">
                  {isRtl ? "إلى" : "To"}
                </th>
                <th className="px-4 py-3 text-start font-semibold">
                  {isRtl ? "الحالة" : "Status"}
                </th>
                {isAdmin ? (
                  <th className="px-4 py-3 text-center font-semibold">
                    {isRtl ? "إجراء" : "Action"}
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {projectAssignments.length === 0 ? (
                <tr>
                  <td
                    colSpan={isAdmin ? 6 : 5}
                    className="px-4 py-6 text-center text-muted-foreground"
                  >
                    {isRtl
                      ? "لا توجد تعيينات مشاريع تنظيمية مسجلة بعد."
                      : "No organizational project assignments recorded yet."}
                  </td>
                </tr>
              ) : (
                projectAssignments.map((a) => {
                  const status = getAssignmentStatus(a);
                  const statusBadge =
                    status === "active"
                      ? {
                          label: isRtl ? "نشط" : "Active",
                          cls: "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-200",
                        }
                      : status === "future"
                        ? {
                            label: isRtl ? "مستقبلي" : "Future",
                            cls: "bg-sky-100 text-sky-900 dark:bg-sky-500/15 dark:text-sky-200",
                          }
                        : {
                            label: isRtl ? "منتهي" : "Expired",
                            cls: "bg-slate-200 text-slate-800 dark:bg-slate-500/20 dark:text-slate-300",
                          };

                  return (
                    <tr key={a.id} className="hover:bg-muted/30">
                      <td className="px-4 py-2.5 font-semibold text-foreground">
                        {userNameMap.get(a.user_id) ?? "—"}
                      </td>
                      <td className="px-4 py-2.5 text-foreground">
                        {projectLabelMap.get(a.project_id) ?? "—"}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                        {a.assigned_from}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                        {a.assigned_to ?? "—"}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusBadge.cls}`}
                        >
                          {statusBadge.label}
                        </span>
                      </td>
                      {isAdmin ? (
                        <td className="px-4 py-2.5 text-center">
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => handleRemoveAssignment(a.id)}
                            aria-label={tTeam("remove", locale)}
                            className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-medium text-danger transition-colors hover:bg-danger/10 disabled:opacity-50"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>{tTeam("remove", locale)}</span>
                          </button>
                        </td>
                      ) : null}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
