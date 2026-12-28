import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, ReceiptText } from "lucide-react";
import {
  CreateIpcModal,
  type IpcBoqOption,
} from "@/components/CreateIpcModal";
import { EmptyState } from "@/components/EmptyState";
import { ErrorBanner } from "@/components/ErrorBanner";
import { IpcStatusBadge } from "@/components/IpcDetailClient";
import { ProjectStatusBadge } from "@/components/StatusBadge";
import { requirePermission } from "@/lib/auth";
import {
  getBoqMarginRiskAlerts,
  getIpcCertificates,
  getProjectControlDetail,
  getProjectFinancials,
} from "@/lib/data";
import { formatRiyadhDate, formatSAR } from "@/lib/format";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function ProjectIpcsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requirePermission("costing:read", {
    nextPath: `/projects/${id}/ipcs`,
  });

  const canCreate = hasPermission(user.role, "ipc:create");

  const [detailRes, ipcsRes, marginAlertsRes, financialsRes] =
    await Promise.all([
      getProjectControlDetail(user, id),
      getIpcCertificates(user, id),
      getBoqMarginRiskAlerts(user, id),
      getProjectFinancials(user, id),
    ]);

  if (detailRes.notFound) {
    notFound();
  }

  if (detailRes.error || !detailRes.project) {
    return (
      <div className="space-y-6">
        <Link
          href={`/projects/${id}`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline dark:text-accent"
        >
          <ArrowRight className="h-4 w-4" />
          <span>العودة إلى تفاصيل المشروع</span>
        </Link>
        <ErrorBanner
          message={
            detailRes.error ??
            "تعذر تحميل بيانات المشروع حالياً. يرجى المحاولة مرة أخرى لاحقاً."
          }
        />
      </div>
    );
  }

  const { project, boqItems } = detailRes;
  const certificates = ipcsRes.certificates;
  const hasOpenIpc = certificates.some(
    (c) => c.status === "draft" || c.status === "submitted"
  );

  // Build BOQ option prices from v_boq_margin_and_risk_alerts (authoritative contract_unit_price)
  const priceByBoqId = new Map(
    marginAlertsRes.alerts.map((a) => [a.boq_item_id, a.contract_unit_price])
  );

  const boqOptions: IpcBoqOption[] = boqItems.map((b) => ({
    boq_item_id: b.boq_item_id,
    item_code: b.item_code,
    title: b.title,
    unit: b.unit,
    contract_qty: b.contract_qty,
    contract_unit_price: priceByBoqId.get(b.boq_item_id) ?? 0,
    total_consultant_approved_qty: b.total_consultant_approved_qty,
    total_billed_qty: b.total_billed_qty,
  }));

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

      <div className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-xs sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              المستخلصات (IPCs)
            </h1>
            <ProjectStatusBadge status={project.status} />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            المشروع:{" "}
            <span className="font-semibold text-foreground">{project.name}</span>{" "}
            ({project.project_code})
          </p>
        </div>

        {canCreate ? (
          <CreateIpcModal
            projectId={project.id}
            boqOptions={boqOptions}
            advancePaymentAmount={
              financialsRes.financials?.advance_payment_amount ?? 0
            }
            hasOpenIpc={hasOpenIpc}
          />
        ) : null}
      </div>

      {hasOpenIpc ? (
        <div className="rounded-xl border border-amber-300/70 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          يوجد مستخلص مفتوح (مسودة أو مقدم للاعتماد) لهذا المشروع حالياً. لا
          يمكن إنشاء مستخلص جديد حتى يتم اعتماد أو رفض المستخلص المفتوح.
        </div>
      ) : null}

      {ipcsRes.error ? <ErrorBanner message={ipcsRes.error} /> : null}

      {certificates.length === 0 ? (
        <EmptyState
          icon={ReceiptText}
          title="لا توجد مستخلصات لهذا المشروع"
          description={
            canCreate
              ? "ابدأ بإنشاء مسودة مستخلص جديدة لحساب الأعمال المعتمدة والضريبة والضمان."
              : "لم يتم إصدار أي مستخلصات لهذا المشروع حتى الآن."
          }
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] border-collapse text-right text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/60 text-xs font-semibold text-muted-foreground">
                  <th className="whitespace-nowrap px-4 py-3.5">رقم المستخلص</th>
                  <th className="whitespace-nowrap px-4 py-3.5">النوع</th>
                  <th className="whitespace-nowrap px-4 py-3.5">الفترة</th>
                  <th className="whitespace-nowrap px-4 py-3.5">الحالة</th>
                  <th className="whitespace-nowrap px-4 py-3.5">الإجمالي</th>
                  <th className="whitespace-nowrap px-4 py-3.5">الضريبة</th>
                  <th className="whitespace-nowrap px-4 py-3.5">الضمان</th>
                  <th className="whitespace-nowrap px-4 py-3.5">
                    صافي المستحق
                  </th>
                  <th className="whitespace-nowrap px-4 py-3.5">التفاصيل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {certificates.map((cert) => (
                  <tr
                    key={cert.id}
                    className="align-middle transition-colors hover:bg-muted/40"
                  >
                    <td className="whitespace-nowrap px-4 py-3.5 font-semibold text-foreground tabular-nums">
                      IPC-{String(cert.ipc_number).padStart(3, "0")}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-xs text-foreground">
                      {cert.certificate_type === "final" ? "ختامي" : "جاري"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-xs text-muted-foreground">
                      {formatRiyadhDate(cert.period_from)} —{" "}
                      {formatRiyadhDate(cert.period_to)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <IpcStatusBadge status={cert.status} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 tabular-nums text-foreground">
                      {formatSAR(cert.gross_amount)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 tabular-nums text-muted-foreground">
                      {formatSAR(cert.vat_amount)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 tabular-nums text-muted-foreground">
                      {formatSAR(cert.retention_amount)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 font-bold tabular-nums text-foreground">
                      {formatSAR(cert.net_payable)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <Link
                        href={`/projects/${project.id}/ipcs/${cert.id}`}
                        className="inline-flex items-center rounded-lg border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/20 dark:border-accent/30 dark:bg-accent/15 dark:text-accent"
                      >
                        عرض / طباعة
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
