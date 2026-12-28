import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Banknote, Calendar, CalendarClock, FileDiff, FileSpreadsheet, Layers, MapPin, Package, ReceiptText, Wallet } from "lucide-react";
import { BoqMarginRiskAlertsPanel } from "@/components/BoqMarginRiskAlertsPanel";
import { EmptyState } from "@/components/EmptyState";
import { ErrorBanner } from "@/components/ErrorBanner";
import { EvmIndexBadge, ProjectStatusBadge } from "@/components/StatusBadge";
import { requirePermission } from "@/lib/auth";
import {
  getBoqMarginRiskAlerts,
  getMaterialPriceCatalog,
  getProjectBoqCostBreakdowns,
  getProjectControlDetail,
  getProjectCostingHasHistory,
  getProjectFinancials,
} from "@/lib/data";
import {
  formatBudgetDependentSAR,
  formatNullableNumber,
  formatPercent,
  formatRiyadhDate,
  formatSAR,
  getMepSpecialtyLabel,
  hasEstablishedBudget,
  NOT_BUDGETED_LABEL_AR,
  NOT_BUDGETED_SHORT_AR,
} from "@/lib/format";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function ProjectDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requirePermission("projects:read", {
    nextPath: `/projects/${id}`,
  });
  await requirePermission("financial:read", {
    nextPath: `/projects/${id}`,
  });

  const canReadCosting = hasPermission(user.role, "costing:read");
  const canWriteCosting = hasPermission(user.role, "costing:write");

  const [
    result,
    financialsRes,
    marginAlertsRes,
    costingHistoryRes,
    catalogRes,
  ] = await Promise.all([
    getProjectControlDetail(user, id),
    canReadCosting
      ? getProjectFinancials(user, id)
      : Promise.resolve({ financials: null }),
    canReadCosting
      ? getBoqMarginRiskAlerts(user, id)
      : Promise.resolve({ alerts: [] }),
    canReadCosting
      ? getProjectCostingHasHistory(user, id)
      : Promise.resolve({ hasHistory: false }),
    canWriteCosting
      ? getMaterialPriceCatalog(user, { activeOnly: true })
      : Promise.resolve({ items: [] }),
  ]);

  if (result.notFound) {
    notFound();
  }

  if (result.error || !result.project) {
    return (
      <div className="space-y-6">
        <Link
          href="/projects"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline dark:text-accent"
        >
          <ArrowRight className="h-4 w-4" />
          <span>العودة إلى المشاريع والرقابة</span>
        </Link>
        <ErrorBanner
          message={
            result.error ??
            "تعذر تحميل تفاصيل المشروع حالياً. يرجى المحاولة مرة أخرى لاحقاً."
          }
        />
      </div>
    );
  }

  const { project, boqItems } = result;
  const canImportBoq = hasPermission(user.role, "boq:import");
  const isBudgeted = hasEstablishedBudget(project.total_budget_bac);

  const breakdownsRes =
    canReadCosting && boqItems.length > 0
      ? await getProjectBoqCostBreakdowns(
          user,
          boqItems.map((b) => b.boq_item_id)
        )
      : { breakdowns: {} };

  const cvNegative =
    isBudgeted &&
    project.cost_variance_cv !== null &&
    project.cost_variance_cv < 0;
  const svNegative =
    isBudgeted &&
    project.schedule_variance_sv !== null &&
    project.schedule_variance_sv < 0;

  const currencyKpis: Array<{
    label: string;
    value: string;
    isNegative?: boolean;
    isMuted?: boolean;
  }> = [
    {
      label: "قيمة العقد",
      value: formatSAR(project.total_contract_value, "—"),
    },
    {
      label: "الميزانية (BAC)",
      value: isBudgeted
        ? formatSAR(project.total_budget_bac, "—")
        : NOT_BUDGETED_LABEL_AR,
      isMuted: !isBudgeted,
    },
    {
      label: "القيمة المخططة (PV)",
      value: formatBudgetDependentSAR(
        project.total_pv,
        project.total_budget_bac
      ),
      isMuted: !isBudgeted,
    },
    {
      label: "القيمة المكتسبة (EV)",
      value: formatBudgetDependentSAR(
        project.total_ev,
        project.total_budget_bac
      ),
      isMuted: !isBudgeted,
    },
    {
      label: "التكلفة الفعلية (AC)",
      value: formatSAR(project.total_ac, "—"),
    },
    {
      label: "التكلفة المقدرة عند الإنجاز (EAC)",
      value: formatBudgetDependentSAR(project.eac, project.total_budget_bac),
      isMuted: !isBudgeted,
    },
    {
      label: "انحراف التكلفة (CV)",
      value: formatBudgetDependentSAR(
        project.cost_variance_cv,
        project.total_budget_bac
      ),
      isNegative: cvNegative,
      isMuted: !isBudgeted,
    },
    {
      label: "انحراف الجدول (SV)",
      value: formatBudgetDependentSAR(
        project.schedule_variance_sv,
        project.total_budget_bac
      ),
      isNegative: svNegative,
      isMuted: !isBudgeted,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/projects"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline dark:text-accent"
        >
          <ArrowRight className="h-4 w-4" />
          <span>العودة إلى المشاريع والرقابة</span>
        </Link>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-foreground">
                {project.name}
              </h1>
              <ProjectStatusBadge status={project.status} />
            </div>
            <p className="mt-1 text-sm font-medium text-muted-foreground">
              كود المشروع: {project.project_code}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/projects/${project.id}/change-orders`}
              className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-border bg-background px-4 py-2.5 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted"
            >
              <FileDiff className="h-4 w-4 text-primary dark:text-accent" />
              <span>أوامر التغيير</span>
            </Link>
            {canReadCosting ? (
              <Link
                href={`/projects/${project.id}/ipcs`}
                className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-border bg-background px-4 py-2.5 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted"
              >
                <ReceiptText className="h-4 w-4 text-success" />
                <span>المستخلصات</span>
              </Link>
            ) : null}
            <Link
              href={`/projects/${project.id}/activities`}
              className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-border bg-background px-4 py-2.5 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted"
            >
              <CalendarClock className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <span>الأنشطة</span>
            </Link>
            <Link
              href={`/projects/${project.id}/procurement`}
              className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-border bg-background px-4 py-2.5 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted"
            >
              <Package className="h-4 w-4 text-warning" />
              <span>المشتريات</span>
            </Link>
            {canReadCosting ? (
              <Link
                href={`/projects/${project.id}/actual-costs`}
                className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-border bg-background px-4 py-2.5 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted"
              >
                <Wallet className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                <span>التكاليف الفعلية</span>
              </Link>
            ) : null}
            {canImportBoq ? (
              <Link
                href={`/projects/${project.id}/import-boq`}
                className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary-hover"
              >
                <FileSpreadsheet className="h-4 w-4" />
                <span>استيراد جدول الكميات (BOQ)</span>
              </Link>
            ) : null}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-border pt-4 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <MapPin className="h-4 w-4 text-muted-foreground" />
            <span>الموقع: {project.location || "—"}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Calendar className="h-4 w-4 text-muted-foreground" />
            <span>
              تاريخ البداية الأساسي:{" "}
              {formatRiyadhDate(project.baseline_start_date, "—")}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Calendar className="h-4 w-4 text-muted-foreground" />
            <span>
              تاريخ النهاية الأساسي:{" "}
              {formatRiyadhDate(project.baseline_end_date, "—")}
            </span>
          </span>
          {canReadCosting ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <Banknote className="h-4 w-4 text-success" />
              <span>
                الدفعة المقدمة:{" "}
                <span className="tabular-nums">
                  {formatSAR(
                    financialsRes.financials?.advance_payment_amount ?? 0
                  )}
                </span>
              </span>
            </span>
          ) : null}
        </div>
      </div>

      <section aria-label="مؤشرات القيمة المكتسبة">
        <h2 className="mb-3 text-base font-bold text-foreground">
          مؤشرات الأداء والقيمة المكتسبة (EVM)
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {currencyKpis.slice(0, 6).map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-2xl border border-border bg-card p-4 shadow-xs"
            >
              <p className="text-xs font-medium text-muted-foreground">{kpi.label}</p>
              <p
                className={`mt-2 tracking-tight tabular-nums ${
                  kpi.isMuted
                    ? "text-sm font-semibold text-muted-foreground"
                    : "text-lg font-bold text-foreground"
                }`}
              >
                {kpi.value}
              </p>
            </div>
          ))}

          <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
            <p className="text-xs font-medium text-muted-foreground">
              مؤشر أداء التكلفة (CPI)
            </p>
            <div className="mt-2.5">
              <EvmIndexBadge value={project.cpi} isBudgeted={isBudgeted} />
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
            <p className="text-xs font-medium text-muted-foreground">
              مؤشر أداء الجدول (SPI)
            </p>
            <div className="mt-2.5">
              <EvmIndexBadge value={project.spi} isBudgeted={isBudgeted} />
            </div>
          </div>

          {currencyKpis.slice(6).map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-2xl border border-border bg-card p-4 shadow-xs"
            >
              <p className="text-xs font-medium text-muted-foreground">{kpi.label}</p>
              <p
                className={`mt-2 tracking-tight tabular-nums ${
                  kpi.isMuted
                    ? "text-sm font-semibold text-muted-foreground"
                    : kpi.isNegative
                      ? "text-lg font-bold text-danger"
                      : "text-lg font-bold text-foreground"
                }`}
              >
                {kpi.value}
              </p>
            </div>
          ))}
        </div>
      </section>

      {canReadCosting ? (
        <BoqMarginRiskAlertsPanel
          projectId={project.id}
          alerts={marginAlertsRes.alerts}
          breakdowns={breakdownsRes.breakdowns}
          catalogItems={catalogRes.items}
          hasFinancialHistory={costingHistoryRes.hasHistory}
          canWriteCosting={canWriteCosting}
        />
      ) : null}

      <section className="space-y-3" aria-label="رقابة جدول الكميات">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-bold text-foreground">
              جدول رقابة الكميات (BOQ Control)
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              مقارنة الكميات المنفذة ومعتمد الاستشاري والمفوتر ونسبة الإنجاز لكل
              بند.
            </p>
          </div>

          {boqItems.length > 0 ? (
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-xs border border-amber-300 bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/20" />
                <span>بانتظار اعتماد الاستشاري</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-xs border border-sky-300 bg-sky-100 dark:border-sky-500/40 dark:bg-sky-500/20" />
                <span>بانتظار الفوترة</span>
              </span>
            </div>
          ) : null}
        </div>

        {boqItems.length === 0 ? (
          <EmptyState
            icon={Layers}
            title="لا توجد بنود جدول كميات لهذا المشروع"
            description="لم يتم تسجيل بنود BOQ لهذا المشروع حتى الآن."
          />
        ) : (
          <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1120px] border-collapse text-right text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/60 text-xs font-semibold text-muted-foreground">
                    <th className="whitespace-nowrap px-3.5 py-3.5">
                      كود البند
                    </th>
                    <th className="whitespace-nowrap px-3.5 py-3.5">التخصص</th>
                    <th className="min-w-[200px] px-3.5 py-3.5">الوصف</th>
                    <th className="whitespace-nowrap px-3.5 py-3.5">الوحدة</th>
                    <th className="whitespace-nowrap px-3.5 py-3.5">
                      كمية العقد
                    </th>
                    <th className="whitespace-nowrap px-3.5 py-3.5">المنفذ</th>
                    <th className="whitespace-nowrap px-3.5 py-3.5">
                      معتمد الاستشاري
                    </th>
                    <th className="whitespace-nowrap px-3.5 py-3.5">المفوتر</th>
                    <th className="whitespace-nowrap px-3.5 py-3.5">
                      نسبة الإنجاز
                    </th>
                    <th className="whitespace-nowrap px-3.5 py-3.5">EV</th>
                    <th className="whitespace-nowrap px-3.5 py-3.5">AC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {boqItems.map((item) => {
                    const awaitingConsultant =
                      item.total_executed_qty !== null &&
                      item.total_consultant_approved_qty !== null &&
                      item.total_executed_qty >
                        item.total_consultant_approved_qty;
                    const awaitingBilling =
                      !awaitingConsultant &&
                      item.total_consultant_approved_qty !== null &&
                      item.total_billed_qty !== null &&
                      item.total_consultant_approved_qty >
                        item.total_billed_qty;

                    const rowHighlightClass = awaitingConsultant
                      ? "bg-amber-50/70 hover:bg-amber-50 dark:bg-amber-500/10 dark:hover:bg-amber-500/15"
                      : awaitingBilling
                        ? "bg-sky-50/70 hover:bg-sky-50 dark:bg-sky-500/10 dark:hover:bg-sky-500/15"
                        : "hover:bg-muted/40";

                    const clampedWidth =
                      item.progress_pct !== null
                        ? Math.min(100, Math.max(0, item.progress_pct))
                        : 0;

                    return (
                      <tr
                        key={item.boq_item_id}
                        className={`align-middle transition-colors ${rowHighlightClass}`}
                      >
                        <td className="whitespace-nowrap px-3.5 py-3.5 font-semibold text-foreground">
                          {item.item_code}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5 text-xs font-medium text-foreground">
                          {getMepSpecialtyLabel(item.specialty)}
                        </td>
                        <td className="px-3.5 py-3.5 text-foreground">
                          {item.title}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5 text-muted-foreground">
                          {item.unit || "—"}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5 text-foreground tabular-nums">
                          {formatNullableNumber(item.contract_qty)}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5 font-medium text-foreground tabular-nums">
                          {formatNullableNumber(item.total_executed_qty)}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5 text-foreground tabular-nums">
                          {formatNullableNumber(
                            item.total_consultant_approved_qty
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5 text-foreground tabular-nums">
                          {formatNullableNumber(item.total_billed_qty)}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5">
                          {item.progress_pct !== null ? (
                            <div className="flex min-w-[110px] items-center gap-2">
                              <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                                <div
                                  className="h-full rounded-full bg-primary transition-all dark:bg-accent"
                                  style={{ width: `${clampedWidth}%` }}
                                />
                              </div>
                              <span className="w-12 text-left text-xs font-semibold text-foreground tabular-nums">
                                {formatPercent(item.progress_pct)}
                              </span>
                            </div>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5 text-foreground tabular-nums">
                          {hasEstablishedBudget(item.bac) ? (
                            formatSAR(item.earned_value_ev, "—")
                          ) : (
                            <span
                              className="text-xs font-medium text-muted-foreground"
                              title={NOT_BUDGETED_LABEL_AR}
                            >
                              {NOT_BUDGETED_SHORT_AR}
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5 text-foreground tabular-nums">
                          {formatSAR(item.actual_cost_ac, "—")}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
