import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  Calendar,
  CalendarClock,
  CheckSquare,
  FileDiff,
  FileSpreadsheet,
  FolderTree,
  Layers,
  MapPin,
  Package,
  Printer,
  ReceiptText,
  Wallet,
} from "lucide-react";
import { BoqMarginRiskAlertsPanel } from "@/components/BoqMarginRiskAlertsPanel";
import { CreateProjectModal } from "@/components/CreateProjectModal";
import { EmptyState } from "@/components/EmptyState";
import { ErrorBanner } from "@/components/ErrorBanner";
import { ExecutiveBriefButton } from "@/components/ExecutiveBriefButton";
import { ProjectOptimizationPanel } from "@/components/ProjectOptimizationPanel";
import { EvmIndexBadge, ProjectStatusBadge } from "@/components/StatusBadge";
import { requirePermission } from "@/lib/auth";
import {
  getBoqMarginRiskAlerts,
  getClientOptions,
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
import { loadProjectOrBundle } from "@/lib/or-data";
import { hasPermission } from "@/lib/permissions";
import { getProjectP6Schedule } from "@/lib/p6-data";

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
  const canCreateProject = hasPermission(user.role, "projects:create");
  const canIncludeCashflow =
    user.role === "admin" || user.role === "pm" || user.role === "finance";

  const [
    result,
    financialsRes,
    marginAlertsRes,
    costingHistoryRes,
    catalogRes,
    clientOptionsRes,
    p6Res,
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
    canCreateProject ? getClientOptions(user) : Promise.resolve({ clients: [] }),
    getProjectP6Schedule(user, id),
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

  const { project, parentProject, subprojects, boqItems } = result;
  const canImportBoq = hasPermission(user.role, "boq:import");
  const isBudgeted = hasEstablishedBudget(project.total_budget_bac);
  const isParentWithChildren = !project.is_subproject && subprojects.length > 0;

  const orBundle = await loadProjectOrBundle({
    user,
    project,
    subprojectIds: subprojects.map((s) => s.id),
    marginAlerts: marginAlertsRes.alerts,
  });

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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/projects"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline dark:text-accent"
        >
          <ArrowRight className="h-4 w-4" />
          <span>العودة إلى المشاريع والرقابة</span>
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <ExecutiveBriefButton
            input={{
              projectName: project.name,
              projectCode: project.project_code,
              isParentRollup: isParentWithChildren,
              dataDate: p6Res.activeBatch?.data_date ?? null,
              contractValue: project.total_contract_value,
              actualCostAc: project.total_ac,
              cpi: project.cpi,
              spi: project.spi,
              unbudgetedBoqCount: marginAlertsRes.alerts.filter(
                (a) => a.is_unbudgeted
              ).length,
              hasActiveXer: Boolean(p6Res.activeBatch),
              criticalActivities: p6Res.activities
                .filter((a) => a.is_critical)
                .map((a) => ({
                  task_code: a.task_code,
                  task_name: a.task_name,
                  total_float_hr_cnt: a.total_float_hr_cnt,
                  total_float_work_days: a.total_float_work_days,
                  planned_start: a.target_start_date ?? a.early_start_date,
                })),
              whatIfSlot: orBundle.whatIfSlot10_20,
              includeCashflow: canIncludeCashflow,
              cashflowSlot: canIncludeCashflow
                ? orBundle.cashflowSlot60d
                : null,
            }}
          />
          <Link
            href={`/print/profitability/${project.id}`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground shadow-xs hover:bg-muted print:hidden"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>تقرير الربحية والمخاطر (A4)</span>
          </Link>
        </div>
        {parentProject ? (
          <Link
            href={`/projects/${parentProject.id}`}
            className="inline-flex items-center gap-2 rounded-xl border border-primary/25 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/15 dark:border-accent/30 dark:bg-accent/15 dark:text-accent"
          >
            <FolderTree className="h-3.5 w-3.5" />
            <span>
              مشروع فرعي تابع لـ: {parentProject.name} ({parentProject.project_code})
            </span>
          </Link>
        ) : null}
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
              href={`/projects/${project.id}/tasks`}
              className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-border bg-background px-4 py-2.5 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted"
            >
              <CheckSquare className="h-4 w-4 text-primary dark:text-accent" />
              <span>المهام</span>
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
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-foreground">
              {isParentWithChildren
                ? "الملخص التجميعي لمؤشرات الأداء والقيمة المكتسبة (Roll-up EVM)"
                : "مؤشرات الأداء والقيمة المكتسبة (EVM)"}
            </h2>
            {isParentWithChildren ? (
              <p className="mt-0.5 text-xs text-muted-foreground">
                يشمل تكاليف وعقود المشروع الرئيسي + مجموع {subprojects.length}{" "}
                مشاريع فرعية، مع حساب CPI وSPI من المجاميع الكلية.
              </p>
            ) : null}
          </div>
          {isParentWithChildren ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-lg border border-border bg-muted/50 px-2.5 py-1 text-muted-foreground tabular-nums">
                عقد الرئيسي: {formatSAR(project.own_contract_value, "0")}
              </span>
              <span className="rounded-lg border border-border bg-muted/50 px-2.5 py-1 text-muted-foreground tabular-nums">
                عقود الفرعية: {formatSAR(project.children_contract_value, "0")}
              </span>
              <span className="rounded-lg border border-border bg-muted/50 px-2.5 py-1 text-muted-foreground tabular-nums">
                AC الرئيسي: {formatSAR(project.own_ac, "0")} • AC الفرعية:{" "}
                {formatSAR(project.children_ac, "0")}
              </span>
            </div>
          ) : null}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {currencyKpis.slice(0, 6).map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-2xl border border-border bg-card p-4 shadow-xs"
            >
              <p className="text-xs font-medium text-muted-foreground">
                {kpi.label}
              </p>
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
              <p className="text-xs font-medium text-muted-foreground">
                {kpi.label}
              </p>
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

      {!project.is_subproject && (subprojects.length > 0 || canCreateProject) ? (
        <section className="space-y-3" aria-label="المشاريع الفرعية">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-foreground">
                <FolderTree className="h-4 w-4 text-primary dark:text-accent" />
                <span>المشاريع الفرعية التابعة ({subprojects.length})</span>
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                تُجمع مؤشرات هذه المشاريع تلقائياً ضمن الملخص التجميعي للمشروع
                الرئيسي أعلاه، ويمكن فتح كل مشروع فرعي لإدارته بشكل مستقل.
              </p>
            </div>
            {canCreateProject ? (
              <CreateProjectModal
                clients={clientOptionsRes.clients}
                parentProjects={[
                  {
                    id: project.id,
                    project_code: project.project_code,
                    name: project.name,
                  },
                ]}
                defaultParentProjectId={project.id}
                triggerLabel="إضافة مشروع فرعي"
              />
            ) : null}
          </div>

          {subprojects.length > 0 ? (
            <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] border-collapse text-right text-sm">
                  <thead>
                    <tr className="border-b border-border bg-muted/60 text-xs font-semibold text-muted-foreground">
                      <th className="px-4 py-3">المشروع الفرعي والكود</th>
                      <th className="whitespace-nowrap px-4 py-3">قيمة العقد</th>
                      <th className="whitespace-nowrap px-4 py-3">BAC</th>
                      <th className="whitespace-nowrap px-4 py-3">EV</th>
                      <th className="whitespace-nowrap px-4 py-3">AC</th>
                      <th className="whitespace-nowrap px-4 py-3">CPI</th>
                      <th className="whitespace-nowrap px-4 py-3">SPI</th>
                      <th className="whitespace-nowrap px-4 py-3">فتح</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {subprojects.map((sub) => {
                      const subBudgeted = hasEstablishedBudget(
                        sub.total_budget_bac
                      );
                      return (
                        <tr
                          key={sub.id}
                          className="transition-colors hover:bg-muted/40"
                        >
                          <td className="px-4 py-3.5">
                            <p className="font-semibold text-foreground">
                              {sub.name}
                            </p>
                            <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                              {sub.project_code}
                            </p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 font-medium text-foreground tabular-nums">
                            {formatSAR(sub.total_contract_value, "—")}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 text-foreground tabular-nums">
                            {subBudgeted
                              ? formatSAR(sub.total_budget_bac, "—")
                              : NOT_BUDGETED_SHORT_AR}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 text-foreground tabular-nums">
                            {formatBudgetDependentSAR(
                              sub.total_ev,
                              sub.total_budget_bac,
                              NOT_BUDGETED_SHORT_AR
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 text-foreground tabular-nums">
                            {formatSAR(sub.total_ac, "—")}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5">
                            <EvmIndexBadge
                              value={sub.cpi}
                              isBudgeted={subBudgeted}
                            />
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5">
                            <EvmIndexBadge
                              value={sub.spi}
                              isBudgeted={subBudgeted}
                            />
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5">
                            <Link
                              href={`/projects/${sub.id}`}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:border-primary/40 hover:bg-muted dark:text-accent dark:hover:border-accent/40"
                            >
                              <span>فتح المشروع</span>
                              <ArrowLeft className="h-3.5 w-3.5" />
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {canReadCosting ? (
        <ProjectOptimizationPanel
          whatIfInput={orBundle.whatIfInput}
          scheduleRisk={orBundle.scheduleRisk}
          cashflowInputs={orBundle.cashflowInputs}
        />
      ) : null}

      {canReadCosting ? (
        <BoqMarginRiskAlertsPanel
          projectId={project.id}
          projectCode={project.project_code}
          userRole={user.role}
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
