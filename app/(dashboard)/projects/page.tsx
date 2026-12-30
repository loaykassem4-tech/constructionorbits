import Link from "next/link";
import {
  ArrowLeft,
  Briefcase,
  CornerDownLeft,
  FolderKanban,
  FolderTree,
  Receipt,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { AlertRadar } from "@/components/AlertRadar";
import { CreateProjectModal } from "@/components/CreateProjectModal";
import { EmptyState } from "@/components/EmptyState";
import { ErrorBanner } from "@/components/ErrorBanner";
import { EvmIndexBadge } from "@/components/StatusBadge";
import { requirePermission } from "@/lib/auth";
import {
  getAlertRadarData,
  getClientOptions,
  getProjectsEvmList,
} from "@/lib/data";
import {
  formatBudgetDependentSAR,
  formatSAR,
  hasEstablishedBudget,
  NOT_BUDGETED_LABEL_AR,
  NOT_BUDGETED_SHORT_AR,
} from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import { getServerLocale } from "@/lib/i18n-server";
import { hasPermission } from "@/lib/permissions";
import {
  buildProjectHierarchyGroups,
  computePortfolioTotalsWithoutDoubleCounting,
} from "@/lib/subprojects";
import type { ParentProjectOption, ProjectEvmRollupItem } from "@/lib/types";

export const dynamic = "force-dynamic";

function ProjectRow({
  project,
  isSubRow = false,
  locale = "ar",
}: {
  project: ProjectEvmRollupItem;
  isSubRow?: boolean;
  locale?: Locale;
}) {
  const isEn = locale === "en";
  const isBudgeted = hasEstablishedBudget(project.total_budget_bac);
  const cvNegative =
    isBudgeted &&
    project.cost_variance_cv !== null &&
    project.cost_variance_cv < 0;
  const svNegative =
    isBudgeted &&
    project.schedule_variance_sv !== null &&
    project.schedule_variance_sv < 0;
  const hasChildren = !isSubRow && project.subprojects_count > 0;

  return (
    <tr
      className={`transition-colors ${
        isSubRow
          ? "bg-muted/25 hover:bg-muted/50"
          : "hover:bg-muted/40"
      }`}
    >
      <td className={`px-4 py-4 ${isSubRow ? "ps-9" : ""}`}>
        <div className="flex items-start gap-2">
          {isSubRow ? (
            <CornerDownLeft
              className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          ) : hasChildren ? (
            <FolderTree
              className="mt-0.5 h-4 w-4 shrink-0 text-primary dark:text-accent"
              aria-hidden="true"
            />
          ) : null}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p
                className={`${
                  isSubRow
                    ? "font-medium text-foreground"
                    : "font-semibold text-foreground"
                }`}
              >
                {project.name}
              </p>
              {hasChildren ? (
                <span className="inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary ring-1 ring-inset ring-primary/25 dark:bg-accent/15 dark:text-accent dark:ring-accent/30">
                  {isEn
                    ? `Parent • ${project.subprojects_count} sub`
                    : `رئيسي • ${project.subprojects_count} فرعي`}
                </span>
              ) : null}
              {isSubRow ? (
                <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-inset ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700">
                  {isEn ? "Sub-project" : "مشروع فرعي"}
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
              {project.project_code}
              {hasChildren
                ? isEn
                  ? " • Roll-up includes sub-projects"
                  : " • المؤشرات تجميعية شاملة المشاريع الفرعية"
                : ""}
            </p>
          </div>
        </div>
      </td>
      <td className="whitespace-nowrap px-4 py-4 font-medium text-foreground tabular-nums">
        {formatSAR(project.total_contract_value, "—", locale)}
      </td>
      <td className="whitespace-nowrap px-4 py-4 font-medium text-foreground tabular-nums">
        {isBudgeted ? (
          formatSAR(project.total_budget_bac, "—", locale)
        ) : (
          <span
            className="text-xs font-medium text-muted-foreground"
            title={isEn ? "Not Budgeted (N/A)" : NOT_BUDGETED_LABEL_AR}
          >
            {NOT_BUDGETED_SHORT_AR}
          </span>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-4">
        <EvmIndexBadge value={project.cpi} isBudgeted={isBudgeted} />
      </td>
      <td className="whitespace-nowrap px-4 py-4">
        <EvmIndexBadge value={project.spi} isBudgeted={isBudgeted} />
      </td>
      <td
        className={`whitespace-nowrap px-4 py-4 font-semibold tabular-nums ${
          cvNegative ? "text-danger" : "text-foreground"
        }`}
      >
        {formatBudgetDependentSAR(
          project.cost_variance_cv,
          project.total_budget_bac,
          NOT_BUDGETED_SHORT_AR,
          locale
        )}
      </td>
      <td
        className={`whitespace-nowrap px-4 py-4 font-semibold tabular-nums ${
          svNegative ? "text-danger" : "text-foreground"
        }`}
      >
        {formatBudgetDependentSAR(
          project.schedule_variance_sv,
          project.total_budget_bac,
          NOT_BUDGETED_SHORT_AR,
          locale
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-4">
        <Link
          href={`/projects/${project.id}`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:border-primary/40 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent dark:text-accent dark:hover:border-accent/40"
        >
          <span>{isEn ? "Details" : "التفاصيل"}</span>
          <ArrowLeft className={`h-3.5 w-3.5 ${isEn ? "rotate-180" : ""}`} />
        </Link>
      </td>
    </tr>
  );
}

export default async function ProjectsPage() {
  const [user, locale] = await Promise.all([
    requirePermission("projects:read", {
      nextPath: "/projects",
    }),
    getServerLocale(),
  ]);
  const isEn = locale === "en";
  await requirePermission("financial:read", { nextPath: "/projects" });

  const canCreateProject = hasPermission(user.role, "projects:create");

  const [{ projects, error }, clientOptionsRes, radarData] = await Promise.all([
    getProjectsEvmList(user),
    canCreateProject ? getClientOptions(user) : Promise.resolve({ clients: [] }),
    getAlertRadarData(user, { includeCompanyGuarantees: false }),
  ]);

  // Sum ONLY root projects (whose roll-up already includes sub-projects) -> zero double counting
  const portfolio = computePortfolioTotalsWithoutDoubleCounting(projects);
  const hierarchyGroups = buildProjectHierarchyGroups(projects);
  const parentProjects: ParentProjectOption[] = projects
    .filter((p) => !p.parent_project_id)
    .map((p) => ({
      id: p.id,
      project_code: p.project_code,
      name: p.name,
    }));

  const portfolioHasBudget = hasEstablishedBudget(portfolio.totalBudgetBac);

  const kpis = [
    {
      label: isEn ? "Total Contract Value" : "إجمالي قيمة العقود",
      value: formatSAR(portfolio.totalContractValue, "—", locale),
      icon: Briefcase,
      accent:
        "bg-sky-50 text-sky-800 ring-sky-300 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30",
      subtitle: isEn
        ? "No double counting (parents include sub-projects)"
        : "مجموع العقود بدون ازدواجية (الرئيسية شاملة الفرعية)",
    },
    {
      label: isEn ? "Budget (BAC)" : "الميزانية (BAC)",
      value: portfolioHasBudget
        ? formatSAR(portfolio.totalBudgetBac, "—", locale)
        : isEn
          ? "Not Budgeted (N/A)"
          : NOT_BUDGETED_LABEL_AR,
      icon: Wallet,
      accent:
        "bg-indigo-50 text-indigo-800 ring-indigo-300 dark:bg-indigo-500/15 dark:text-indigo-200 dark:ring-indigo-400/30",
      subtitle: portfolioHasBudget
        ? isEn
          ? "Total approved budget at completion"
          : "إجمالي الميزانية المعتمدة عند الإنجاز"
        : isEn
          ? "Budget cost has not been priced yet"
          : "لم يتم تسعير تكلفة الميزانية بعد",
    },
    {
      label: isEn ? "Earned Value (EV)" : "القيمة المكتسبة (EV)",
      value: formatBudgetDependentSAR(
        portfolio.totalEv,
        portfolio.totalBudgetBac,
        undefined,
        locale
      ),
      icon: TrendingUp,
      accent:
        "bg-emerald-50 text-emerald-800 ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30",
      subtitle: portfolioHasBudget
        ? isEn
          ? "Value of approved completed work"
          : "قيمة الأعمال المنجزة والمعتمدة"
        : isEn
          ? "Depends on baseline budget (BAC)"
          : "تعتمد على الميزانية التقديرية (BAC)",
    },
    {
      label: isEn ? "Actual Cost (AC)" : "التكلفة الفعلية (AC)",
      value: formatSAR(portfolio.totalAc, "—", locale),
      icon: Receipt,
      accent:
        "bg-amber-50 text-amber-800 ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30",
      subtitle: isEn
        ? "Total actual costs incurred"
        : "إجمالي التكاليف الفعلية المصروفة",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {isEn ? "Projects & Controls" : "المشاريع والرقابة"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isEn
              ? "Track financial and schedule performance for parent and sub-projects via EVM and BOQ controls."
              : "متابعة الأداء المالي والزمني للمشاريع الرئيسية والفرعية عبر مؤشرات القيمة المكتسبة (EVM) وضبط بنود جدول الكميات (BOQ)."}
          </p>
        </div>
        {canCreateProject ? (
          <CreateProjectModal
            clients={clientOptionsRes.clients}
            parentProjects={parentProjects}
          />
        ) : null}
      </div>

      <AlertRadar data={radarData} locale={locale} />

      {error ? (
        <ErrorBanner message={error} />
      ) : (
        <>
          <section
            aria-label={isEn ? "Portfolio EVM Summary" : "ملخص مؤشرات المشاريع"}
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
          >
            {kpis.map((kpi) => {
              const Icon = kpi.icon;
              return (
                <div
                  key={kpi.label}
                  className="rounded-2xl border border-border bg-card p-5 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-xl font-bold tracking-tight text-foreground tabular-nums">
                      {kpi.value}
                    </p>
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ${kpi.accent}`}
                    >
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                  </div>
                  <p className="mt-3 text-sm font-semibold text-foreground">
                    {kpi.label}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {kpi.subtitle}
                  </p>
                </div>
              );
            })}
          </section>

          {hierarchyGroups.length === 0 ? (
            <EmptyState
              icon={FolderKanban}
              title={
                isEn
                  ? "No projects registered yet"
                  : "لا توجد مشاريع مسجلة حالياً"
              }
              description={
                isEn
                  ? "Projects and EVM metrics will appear here once added."
                  : "ستظهر هنا قائمة المشاريع ومؤشرات القيمة المكتسبة فور إضافتها في النظام."
              }
            />
          ) : (
            <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
              <div className="overflow-x-auto">
                <table
                  className={`w-full min-w-[880px] border-collapse text-sm ${
                    isEn ? "text-left" : "text-right"
                  }`}
                >
                  <thead>
                    <tr className="border-b border-border bg-muted/60 text-xs font-semibold text-muted-foreground">
                      <th className="px-4 py-3.5">
                        {isEn ? "Project & Code" : "المشروع والكود"}
                      </th>
                      <th className="whitespace-nowrap px-4 py-3.5">
                        {isEn ? "Contract Value" : "قيمة العقد"}
                      </th>
                      <th className="whitespace-nowrap px-4 py-3.5">BAC</th>
                      <th className="whitespace-nowrap px-4 py-3.5">CPI</th>
                      <th className="whitespace-nowrap px-4 py-3.5">SPI</th>
                      <th className="whitespace-nowrap px-4 py-3.5">CV</th>
                      <th className="whitespace-nowrap px-4 py-3.5">SV</th>
                      <th className="whitespace-nowrap px-4 py-3.5">
                        {isEn ? "Details" : "التفاصيل"}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {hierarchyGroups.flatMap((group) => [
                      <ProjectRow
                        key={group.root.id}
                        project={group.root}
                        locale={locale}
                      />,
                      ...group.subprojects.map((sub) => (
                        <ProjectRow
                          key={sub.id}
                          project={sub}
                          isSubRow
                          locale={locale}
                        />
                      )),
                    ])}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
