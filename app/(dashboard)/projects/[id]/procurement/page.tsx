import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { ErrorBanner } from "@/components/ErrorBanner";
import { ProcurementTrackerClient } from "@/components/ProcurementTrackerClient";
import { ProjectStatusBadge } from "@/components/StatusBadge";
import { requirePermission } from "@/lib/auth";
import {
  getProcurementRiskAlerts,
  getProjectActivities,
  getProjectControlDetail,
  getProjectProcurementItems,
} from "@/lib/data";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function ProjectProcurementPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requirePermission("projects:read", {
    nextPath: `/projects/${id}/procurement`,
  });

  const canReadFinancial = hasPermission(user.role, "financial:read");
  const canWrite = hasPermission(user.role, "procurement:write");

  const [detailRes, itemsRes, alertsRes, activitiesRes] = await Promise.all([
    canReadFinancial
      ? getProjectControlDetail(user, id)
      : Promise.resolve({ project: null, boqItems: [], notFound: false }),
    getProjectProcurementItems(user, id),
    getProcurementRiskAlerts(user, id),
    getProjectActivities(user, id),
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
            المشتريات والتوريدات (Procurement &amp; Long-Lead)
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

      {itemsRes.error ? <ErrorBanner message={itemsRes.error} /> : null}
      {alertsRes.error ? <ErrorBanner message={alertsRes.error} /> : null}

      <ProcurementTrackerClient
        projectId={id}
        items={itemsRes.items}
        riskAlerts={alertsRes.alerts}
        activities={activitiesRes.activities}
        canWrite={canWrite}
      />
    </div>
  );
}
