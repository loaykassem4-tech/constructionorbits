import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { ErrorBanner } from "@/components/ErrorBanner";
import { P6SchedulePanel } from "@/components/P6SchedulePanel";
import { ProjectActivitiesClient } from "@/components/ProjectActivitiesClient";
import { ProjectStatusBadge } from "@/components/StatusBadge";
import { requirePermission } from "@/lib/auth";
import {
  getProductivityRates,
  getProjectActivities,
  getProjectControlDetail,
} from "@/lib/data";
import { getProjectP6Schedule } from "@/lib/p6-data";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function ProjectActivitiesPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requirePermission("projects:read", {
    nextPath: `/projects/${id}/activities`,
  });

  const canReadFinancial = hasPermission(user.role, "financial:read");
  const canWrite = hasPermission(user.role, "projects:write");

  const [detailRes, activitiesRes, ratesRes, p6Res] = await Promise.all([
    canReadFinancial
      ? getProjectControlDetail(user, id)
      : Promise.resolve({ project: null, boqItems: [], notFound: false }),
    getProjectActivities(user, id),
    getProductivityRates(user),
    getProjectP6Schedule(user, id),
  ]);

  if (detailRes.notFound) {
    notFound();
  }

  const project = detailRes.project;

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={`/projects/${id}`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline dark:text-accent"
        >
          <ArrowRight className="h-4 w-4" />
          <span>العودة إلى تفاصيل المشروع</span>
        </Link>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            الأنشطة والجدول الزمني (Activities)
          </h1>
          {project ? <ProjectStatusBadge status={project.status} /> : null}
        </div>
        {project ? (
          <p className="mt-1 text-sm text-muted-foreground">
            المشروع:{" "}
            <span className="font-semibold text-foreground">{project.name}</span>{" "}
            ({project.project_code})
          </p>
        ) : null}
      </div>

      <P6SchedulePanel
        projectId={id}
        batches={p6Res.batches}
        activeBatch={p6Res.activeBatch}
        wbsNodes={p6Res.wbsNodes}
        activities={p6Res.activities}
        predecessors={p6Res.predecessors}
        canWrite={canWrite}
        schemaMissing={p6Res.schemaMissing}
        loadError={p6Res.error}
      />

      {activitiesRes.error ? <ErrorBanner message={activitiesRes.error} /> : null}
      {ratesRes.error ? <ErrorBanner message={ratesRes.error} /> : null}

      <ProjectActivitiesClient
        projectId={id}
        activities={activitiesRes.activities}
        boqItems={detailRes.boqItems}
        productivityRates={ratesRes.rates}
        canWrite={canWrite}
      />
    </div>
  );
}
