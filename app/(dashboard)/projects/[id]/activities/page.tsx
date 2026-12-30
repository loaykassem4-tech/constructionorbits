import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { ErrorBanner } from "@/components/ErrorBanner";
import { P6CpmGanttPanel } from "@/components/P6CpmGanttPanel";
import { P6SchedulePanel } from "@/components/P6SchedulePanel";
import { ProjectActivitiesClient } from "@/components/ProjectActivitiesClient";
import { ScheduleGeneratorPanel } from "@/components/ScheduleGeneratorPanel";
import { ScheduleLookAheadAndBaselinePanel } from "@/components/ScheduleLookAheadAndBaselinePanel";
import { ProjectStatusBadge } from "@/components/StatusBadge";
import { requirePermission, requireUser } from "@/lib/auth";
import {
  getProductivityRates,
  getProjectActivities,
  getProjectControlDetail,
} from "@/lib/data";
import { getRiyadhTodayISO } from "@/lib/format";
import { loadProjectCpmGanttPayload } from "@/lib/p6-cpm-view";
import { getProjectP6Schedule } from "@/lib/p6-data";
import { hasPermission } from "@/lib/permissions";
import {
  extractP6ScheduleSnapshots,
  loadProjectScheduleBaselines,
} from "@/lib/schedule-baselines-data";
import { loadScheduleGeneratorContext } from "@/lib/schedule-generator-data";

export const dynamic = "force-dynamic";

export default async function ProjectActivitiesPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const currentUser = await requireUser({
    nextPath: `/projects/${id}/activities`,
  });

  // site_engineer: assigned projects ONLY, strictly zero cost/BOQ/financial queries or UI
  if (currentUser.role === "site_engineer") {
    const [cpmPayload, genContext, baselinesData] = await Promise.all([
      loadProjectCpmGanttPayload(currentUser, id),
      loadScheduleGeneratorContext(currentUser, id),
      loadProjectScheduleBaselines(currentUser, id),
    ]);
    if (cpmPayload.status === "forbidden" && !genContext) {
      redirect("/daily-logs");
    }

    const p6Snapshot = extractP6ScheduleSnapshots(cpmPayload);
    const todayIso = getRiyadhTodayISO();

    return (
      <div className="space-y-6">
        <div>
          <Link
            href="/daily-logs"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline dark:text-accent"
          >
            <ArrowRight className="h-4 w-4" />
            <span>العودة إلى يوميات الموقع</span>
          </Link>
        </div>

        <div className="rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            الجدول الزمني والمسار الحرج (CPM)
          </h1>
          {cpmPayload.projectName ? (
            <p className="mt-1 text-sm text-muted-foreground">
              المشروع:{" "}
              <span className="font-semibold text-foreground">
                {cpmPayload.projectName}
              </span>{" "}
              {cpmPayload.projectCode ? `(${cpmPayload.projectCode})` : null}
            </p>
          ) : null}
        </div>

        {p6Snapshot ? (
          <ScheduleLookAheadAndBaselinePanel
            projectId={id}
            todayIso={todayIso}
            sourceType="p6"
            sourceId={p6Snapshot.sourceId}
            dataDate={p6Snapshot.dataDate}
            currentActivities={p6Snapshot.activities}
            baselines={baselinesData.baselines}
            comparisonBaseline={baselinesData.comparisonBaseline}
            comparisonActivities={baselinesData.comparisonActivities}
            canManageBaselines={false}
            schemaMissing={baselinesData.schemaMissing}
          />
        ) : null}

        <P6CpmGanttPanel payload={cpmPayload} />
        {genContext ? (
          <ScheduleGeneratorPanel userId={currentUser.id} context={genContext} />
        ) : null}
      </div>
    );
  }

  // Other roles: enforce projects:read as before
  const user = await requirePermission("projects:read", {
    nextPath: `/projects/${id}/activities`,
  });

  const canReadFinancial = hasPermission(user.role, "financial:read");
  const canWrite = hasPermission(user.role, "projects:write");

  const [detailRes, activitiesRes, ratesRes, p6Res, cpmPayload, genContext, baselinesData] =
    await Promise.all([
      canReadFinancial
        ? getProjectControlDetail(user, id)
        : Promise.resolve({ project: null, boqItems: [], notFound: false }),
      getProjectActivities(user, id),
      getProductivityRates(user),
      getProjectP6Schedule(user, id),
      loadProjectCpmGanttPayload(user, id),
      loadScheduleGeneratorContext(user, id),
      loadProjectScheduleBaselines(user, id),
    ]);

  if (detailRes.notFound) {
    notFound();
  }

  const project = detailRes.project;
  const p6Snapshot = extractP6ScheduleSnapshots(cpmPayload);
  const todayIso = getRiyadhTodayISO();
  const canManageBaselines =
    user.role === "admin" || user.role === "pm" || user.role === "tech_office";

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

      {p6Snapshot ? (
        <ScheduleLookAheadAndBaselinePanel
          projectId={id}
          todayIso={todayIso}
          sourceType="p6"
          sourceId={p6Snapshot.sourceId}
          dataDate={p6Snapshot.dataDate}
          currentActivities={p6Snapshot.activities}
          baselines={baselinesData.baselines}
          comparisonBaseline={baselinesData.comparisonBaseline}
          comparisonActivities={baselinesData.comparisonActivities}
          canManageBaselines={canManageBaselines}
          schemaMissing={baselinesData.schemaMissing}
        />
      ) : null}

      <P6CpmGanttPanel payload={cpmPayload} />

      {genContext ? (
        <ScheduleGeneratorPanel userId={user.id} context={genContext} />
      ) : null}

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
