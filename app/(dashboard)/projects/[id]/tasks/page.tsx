import Link from "next/link";
import { ArrowRight, Info } from "lucide-react";
import { ErrorBanner } from "@/components/ErrorBanner";
import { TaskBoardClient } from "@/components/TaskBoardClient";
import { requirePermission } from "@/lib/auth";
import { getRiyadhTodayISO } from "@/lib/format";
import { getTeamPageData } from "@/lib/team-data";

export const dynamic = "force-dynamic";

export default async function ProjectTasksPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requirePermission("projects:read", {
    nextPath: `/projects/${id}/tasks`,
  });
  const todayIso = getRiyadhTodayISO();
  const data = await getTeamPageData(user, { projectId: id });
  const project = data.projects.find((p) => p.id === id);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href={`/projects/${id}`}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline dark:text-accent"
          >
            <ArrowRight className="h-3.5 w-3.5" />
            <span>العودة إلى المشروع</span>
          </Link>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-foreground">
            مهام المشروع {project ? `— ${project.name}` : ""}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            متابعة المهام المسندة وربطها ببنود BOQ وأنشطة Primavera P6.
          </p>
        </div>
      </div>

      {data.migrationPending ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-2xl border border-amber-300/70 bg-amber-50 px-4 py-3.5 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
        >
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
          <div>
            <p className="font-semibold">
              ترحيل قاعدة البيانات (Phase 6A) غير مطبّق بعد
            </p>
            <p className="mt-0.5 text-xs opacity-90">
              يرجى تطبيق 20261229000012_team_tasks_and_kpis.sql على بيئة
              الاختبار لتفعيل مهام المشروع.
            </p>
          </div>
        </div>
      ) : null}

      {data.error ? (
        <ErrorBanner message={data.error} />
      ) : (
        <TaskBoardClient
          locale="ar"
          callerId={user.id}
          callerRole={user.role}
          todayIso={todayIso}
          fixedProjectId={id}
          tasks={data.tasks}
          users={data.users}
          projects={data.projects}
          boqItems={data.boqItems}
        />
      )}
    </div>
  );
}
