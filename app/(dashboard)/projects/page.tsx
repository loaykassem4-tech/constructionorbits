import Link from "next/link";
import {
  ArrowLeft,
  Briefcase,
  FolderKanban,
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
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

function sumNullable(values: Array<number | null>): number | null {
  let hasValue = false;
  let total = 0;
  for (const val of values) {
    if (typeof val === "number" && Number.isFinite(val)) {
      hasValue = true;
      total += val;
    }
  }
  return hasValue ? total : null;
}

export default async function ProjectsPage() {
  const user = await requirePermission("projects:read", {
    nextPath: "/projects",
  });
  await requirePermission("financial:read", { nextPath: "/projects" });

  const canCreateProject = hasPermission(user.role, "projects:create");

  const [{ projects, error }, clientOptionsRes, radarData] = await Promise.all([
    getProjectsEvmList(user),
    canCreateProject ? getClientOptions(user) : Promise.resolve({ clients: [] }),
    getAlertRadarData(user),
  ]);

  const totalContractValue = sumNullable(
    projects.map((p) => p.total_contract_value)
  );
  const totalBudgetBac = sumNullable(projects.map((p) => p.total_budget_bac));
  const totalEv = sumNullable(projects.map((p) => p.total_ev));
  const totalAc = sumNullable(projects.map((p) => p.total_ac));
  const portfolioHasBudget = hasEstablishedBudget(totalBudgetBac);

  const kpis = [
    {
      label: "إجمالي قيمة العقود",
      value: formatSAR(totalContractValue, "—"),
      icon: Briefcase,
      accent:
        "bg-sky-50 text-sky-800 ring-sky-300 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30",
      subtitle: "مجموع العقود للمشاريع المدرجة",
    },
    {
      label: "الميزانية (BAC)",
      value: portfolioHasBudget
        ? formatSAR(totalBudgetBac, "—")
        : NOT_BUDGETED_LABEL_AR,
      icon: Wallet,
      accent:
        "bg-indigo-50 text-indigo-800 ring-indigo-300 dark:bg-indigo-500/15 dark:text-indigo-200 dark:ring-indigo-400/30",
      subtitle: portfolioHasBudget
        ? "إجمالي الميزانية المعتمدة عند الإنجاز"
        : "لم يتم تسعير تكلفة الميزانية بعد",
    },
    {
      label: "القيمة المكتسبة (EV)",
      value: formatBudgetDependentSAR(totalEv, totalBudgetBac),
      icon: TrendingUp,
      accent:
        "bg-emerald-50 text-emerald-800 ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30",
      subtitle: portfolioHasBudget
        ? "قيمة الأعمال المنجزة والمعتمدة"
        : "تعتمد على الميزانية التقديرية (BAC)",
    },
    {
      label: "التكلفة الفعلية (AC)",
      value: formatSAR(totalAc, "—"),
      icon: Receipt,
      accent:
        "bg-amber-50 text-amber-800 ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30",
      subtitle: "إجمالي التكاليف الفعلية المصروفة",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            المشاريع والرقابة
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            متابعة الأداء المالي والزمني للمشاريع عبر مؤشرات القيمة المكتسبة (EVM)
            وضبط بنود جدول الكميات (BOQ).
          </p>
        </div>
        {canCreateProject ? (
          <CreateProjectModal clients={clientOptionsRes.clients} />
        ) : null}
      </div>

      <AlertRadar data={radarData} />

      {error ? (
        <ErrorBanner message={error} />
      ) : (
        <>
          <section
            aria-label="ملخص مؤشرات المشاريع"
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

          {projects.length === 0 ? (
            <EmptyState
              icon={FolderKanban}
              title="لا توجد مشاريع مسجلة حالياً"
              description="ستظهر هنا قائمة المشاريع ومؤشرات القيمة المكتسبة فور إضافتها في النظام."
            />
          ) : (
            <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[880px] border-collapse text-right text-sm">
                  <thead>
                    <tr className="border-b border-border bg-muted/60 text-xs font-semibold text-muted-foreground">
                      <th className="px-4 py-3.5">المشروع والكود</th>
                      <th className="whitespace-nowrap px-4 py-3.5">
                        قيمة العقد
                      </th>
                      <th className="whitespace-nowrap px-4 py-3.5">BAC</th>
                      <th className="whitespace-nowrap px-4 py-3.5">CPI</th>
                      <th className="whitespace-nowrap px-4 py-3.5">SPI</th>
                      <th className="whitespace-nowrap px-4 py-3.5">CV</th>
                      <th className="whitespace-nowrap px-4 py-3.5">SV</th>
                      <th className="whitespace-nowrap px-4 py-3.5">
                        التفاصيل
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {projects.map((project) => {
                      const isBudgeted = hasEstablishedBudget(
                        project.total_budget_bac
                      );
                      const cvNegative =
                        isBudgeted &&
                        project.cost_variance_cv !== null &&
                        project.cost_variance_cv < 0;
                      const svNegative =
                        isBudgeted &&
                        project.schedule_variance_sv !== null &&
                        project.schedule_variance_sv < 0;

                      return (
                        <tr
                          key={project.id}
                          className="transition-colors hover:bg-muted/40"
                        >
                          <td className="px-4 py-4">
                            <p className="font-semibold text-foreground">
                              {project.name}
                            </p>
                            <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                              {project.project_code}
                            </p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-4 font-medium text-foreground tabular-nums">
                            {formatSAR(project.total_contract_value, "—")}
                          </td>
                          <td className="whitespace-nowrap px-4 py-4 font-medium text-foreground tabular-nums">
                            {isBudgeted ? (
                              formatSAR(project.total_budget_bac, "—")
                            ) : (
                              <span
                                className="text-xs font-medium text-muted-foreground"
                                title={NOT_BUDGETED_LABEL_AR}
                              >
                                {NOT_BUDGETED_SHORT_AR}
                              </span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-4">
                            <EvmIndexBadge
                              value={project.cpi}
                              isBudgeted={isBudgeted}
                            />
                          </td>
                          <td className="whitespace-nowrap px-4 py-4">
                            <EvmIndexBadge
                              value={project.spi}
                              isBudgeted={isBudgeted}
                            />
                          </td>
                          <td
                            className={`whitespace-nowrap px-4 py-4 font-semibold tabular-nums ${
                              cvNegative ? "text-danger" : "text-foreground"
                            }`}
                          >
                            {formatBudgetDependentSAR(
                              project.cost_variance_cv,
                              project.total_budget_bac,
                              NOT_BUDGETED_SHORT_AR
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
                              NOT_BUDGETED_SHORT_AR
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-4">
                            <Link
                              href={`/projects/${project.id}`}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:border-primary/40 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent dark:text-accent dark:hover:border-accent/40"
                            >
                              <span>التفاصيل</span>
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
          )}
        </>
      )}
    </div>
  );
}
