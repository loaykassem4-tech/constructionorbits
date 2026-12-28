import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { ChangeOrdersClient } from "@/components/ChangeOrdersClient";
import { ErrorBanner } from "@/components/ErrorBanner";
import { Pagination } from "@/components/Pagination";
import { ProjectStatusBadge } from "@/components/StatusBadge";
import { requirePermission } from "@/lib/auth";
import { getProjectChangeOrders, getProjectControlDetail } from "@/lib/data";
import { canRoleUploadEntityAttachments } from "@/lib/attachment-types";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function ProjectChangeOrdersPage({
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

  const user = await requirePermission("projects:read", {
    nextPath: `/projects/${id}/change-orders`,
  });

  const canReadFinancial = hasPermission(user.role, "financial:read");
  const canCreate = hasPermission(user.role, "change_orders:create");
  const canApprove = hasPermission(user.role, "change_orders:approve");
  const canUploadAttachments = canRoleUploadEntityAttachments(
    user.role,
    "change_order"
  );

  const [detailRes, coRes] = await Promise.all([
    canReadFinancial
      ? getProjectControlDetail(user, id)
      : Promise.resolve({ project: null, boqItems: [], notFound: false }),
    getProjectChangeOrders(user, id, { page, pageSize }),
  ]);

  if (detailRes.notFound) {
    notFound();
  }

  if (coRes.error && coRes.changeOrders.length === 0) {
    return (
      <div className="space-y-6">
        <Link
          href={`/projects/${id}`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline dark:text-accent"
        >
          <ArrowRight className="h-4 w-4" />
          <span>العودة إلى تفاصيل المشروع</span>
        </Link>
        <ErrorBanner message={coRes.error} />
      </div>
    );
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
            أوامر التغيير (Variation Orders)
          </h1>
          {project ? <ProjectStatusBadge status={project.status} /> : null}
        </div>
        {project ? (
          <p className="mt-1 text-sm text-muted-foreground">
            المشروع: <span className="font-semibold text-foreground">{project.name}</span>{" "}
            ({project.project_code})
          </p>
        ) : null}
      </div>

      {coRes.error ? <ErrorBanner message={coRes.error} /> : null}

      <ChangeOrdersClient
        projectId={id}
        projectStatus={project?.status ?? null}
        changeOrders={coRes.changeOrders}
        boqItems={detailRes.boqItems}
        totalCount={coRes.totalCount}
        currentUserId={user.id}
        userRole={user.role}
        canCreate={canCreate}
        canApprove={canApprove}
        canUploadAttachments={canUploadAttachments}
      />

      <Pagination
        currentPage={coRes.page}
        totalCount={coRes.totalCount}
        pageSize={coRes.pageSize}
        buildHref={(nextPage) =>
          `/projects/${id}/change-orders?page=${nextPage}`
        }
      />
    </div>
  );
}
