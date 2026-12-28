import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { ErrorBanner } from "@/components/ErrorBanner";
import { IpcDetailClient } from "@/components/IpcDetailClient";
import { requirePermission } from "@/lib/auth";
import { getIpcCertificates, getProjectControlDetail } from "@/lib/data";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function ProjectIpcDetailPage({
  params,
}: {
  params: Promise<{ id: string; ipcId: string }>;
}) {
  const { id, ipcId } = await params;
  const user = await requirePermission("costing:read", {
    nextPath: `/projects/${id}/ipcs/${ipcId}`,
  });

  const [detailRes, ipcsRes] = await Promise.all([
    getProjectControlDetail(user, id),
    getIpcCertificates(user, id),
  ]);

  if (detailRes.notFound) {
    notFound();
  }

  if (detailRes.error || !detailRes.project || ipcsRes.error) {
    return (
      <div className="space-y-6">
        <Link
          href={`/projects/${id}/ipcs`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline dark:text-accent print:hidden"
        >
          <ArrowRight className="h-4 w-4" />
          <span>العودة إلى قائمة المستخلصات</span>
        </Link>
        <ErrorBanner
          message={
            detailRes.error ??
            ipcsRes.error ??
            "تعذر تحميل بيانات المستخلص حالياً."
          }
        />
      </div>
    );
  }

  const ipc = ipcsRes.certificates.find((c) => c.id === ipcId);
  if (!ipc) {
    notFound();
  }

  const boqLabelMap: Record<
    string,
    { item_code: string; title: string; unit: string | null }
  > = {};
  for (const b of detailRes.boqItems) {
    boqLabelMap[b.boq_item_id] = {
      item_code: b.item_code,
      title: b.title,
      unit: b.unit,
    };
  }

  return (
    <div className="space-y-5">
      <div className="print:hidden">
        <Link
          href={`/projects/${id}/ipcs`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline dark:text-accent"
        >
          <ArrowRight className="h-4 w-4" />
          <span>العودة إلى قائمة المستخلصات</span>
        </Link>
      </div>

      <IpcDetailClient
        projectId={detailRes.project.id}
        projectName={detailRes.project.name}
        projectCode={detailRes.project.project_code}
        projectLocation={detailRes.project.location}
        ipc={ipc}
        boqLabelMap={boqLabelMap}
        currentUserId={user.id}
        userRole={user.role}
        canCreate={hasPermission(user.role, "ipc:create")}
        canApprove={hasPermission(user.role, "ipc:approve")}
        canPay={hasPermission(user.role, "ipc:pay")}
      />
    </div>
  );
}
