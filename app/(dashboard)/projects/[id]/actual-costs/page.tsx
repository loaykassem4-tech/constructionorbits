import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { ActualCostsClient } from "@/components/ActualCostsClient";
import { ErrorBanner } from "@/components/ErrorBanner";
import { Pagination } from "@/components/Pagination";
import { ProjectStatusBadge } from "@/components/StatusBadge";
import { requirePermission } from "@/lib/auth";
import { getProjectActualCosts, getProjectControlDetail } from "@/lib/data";
import {
  canRoleUploadEntityAttachments,
} from "@/lib/attachment-types";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function ProjectActualCostsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { id } = await params;
  const resolvedSearchParams = await searchParams;
  const rawPage = Number(resolvedSearchParams?.page ?? "1");
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const pageSize = 25;

  // Tightened RBAC matching DB RLS (admin, pm, tech_office, finance ONLY; blocks procurement & site_engineer)
  const user = await requirePermission("costing:read", {
    nextPath: `/projects/${id}/actual-costs`,
  });

  const canWrite = hasPermission(user.role, "actual_costs:write");
  const canImportBoq = hasPermission(user.role, "boq:import");
  const canUploadAttachments = canRoleUploadEntityAttachments(
    user.role,
    "actual_cost"
  );

  const [detailRes, costsRes] = await Promise.all([
    getProjectControlDetail(user, id),
    getProjectActualCosts(user, id, { page, pageSize }),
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
            التكاليف الفعلية (Actual Costs)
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

      {costsRes.error ? <ErrorBanner message={costsRes.error} /> : null}

      <ActualCostsClient
        projectId={id}
        actualCosts={costsRes.actualCosts}
        totalCount={costsRes.totalCount}
        boqItems={detailRes.boqItems}
        boqLoadError={detailRes.error ?? null}
        canWrite={canWrite}
        canImportBoq={canImportBoq}
        currentUserId={user.id}
        userRole={user.role}
        canUploadAttachments={canUploadAttachments}
      />

      <Pagination
        currentPage={costsRes.page}
        totalCount={costsRes.totalCount}
        pageSize={costsRes.pageSize}
        buildHref={(nextPage) =>
          `/projects/${id}/actual-costs?page=${nextPage}`
        }
      />
    </div>
  );
}
