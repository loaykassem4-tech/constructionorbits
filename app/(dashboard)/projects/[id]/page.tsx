import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Calendar, Layers, MapPin } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorBanner } from "@/components/ErrorBanner";
import { EvmIndexBadge, ProjectStatusBadge } from "@/components/StatusBadge";
import { requirePermission } from "@/lib/auth";
import { getProjectControlDetail } from "@/lib/data";
import {
  formatNullableNumber,
  formatPercent,
  formatRiyadhDate,
  formatSAR,
  getMepSpecialtyLabel,
} from "@/lib/format";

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

  const result = await getProjectControlDetail(user, id);

  if (result.notFound) {
    notFound();
  }

  if (result.error || !result.project) {
    return (
      <div className="space-y-6">
        <Link
          href="/projects"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-sky-700 hover:text-sky-800"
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

  const cvNegative =
    project.cost_variance_cv !== null && project.cost_variance_cv < 0;
  const svNegative =
    project.schedule_variance_sv !== null && project.schedule_variance_sv < 0;

  const currencyKpis: Array<{
    label: string;
    value: string;
    isNegative?: boolean;
  }> = [
    {
      label: "قيمة العقد",
      value: formatSAR(project.total_contract_value, "—"),
    },
    {
      label: "الميزانية (BAC)",
      value: formatSAR(project.total_budget_bac, "—"),
    },
    {
      label: "القيمة المخططة (PV)",
      value: formatSAR(project.total_pv, "—"),
    },
    {
      label: "القيمة المكتسبة (EV)",
      value: formatSAR(project.total_ev, "—"),
    },
    {
      label: "التكلفة الفعلية (AC)",
      value: formatSAR(project.total_ac, "—"),
    },
    {
      label: "التكلفة المقدرة عند الإنجاز (EAC)",
      value: formatSAR(project.eac, "—"),
    },
    {
      label: "انحراف التكلفة (CV)",
      value: formatSAR(project.cost_variance_cv, "—"),
      isNegative: cvNegative,
    },
    {
      label: "انحراف الجدول (SV)",
      value: formatSAR(project.schedule_variance_sv, "—"),
      isNegative: svNegative,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/projects"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-sky-700 hover:text-sky-800"
        >
          <ArrowRight className="h-4 w-4" />
          <span>العودة إلى المشاريع والرقابة</span>
        </Link>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                {project.name}
              </h1>
              <ProjectStatusBadge status={project.status} />
            </div>
            <p className="mt-1 text-sm font-medium text-slate-500">
              كود المشروع: {project.project_code}
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-slate-100 pt-4 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <MapPin className="h-4 w-4 text-slate-400" />
            <span>الموقع: {project.location || "—"}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Calendar className="h-4 w-4 text-slate-400" />
            <span>
              تاريخ البداية الأساسي:{" "}
              {formatRiyadhDate(project.baseline_start_date, "—")}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Calendar className="h-4 w-4 text-slate-400" />
            <span>
              تاريخ النهاية الأساسي:{" "}
              {formatRiyadhDate(project.baseline_end_date, "—")}
            </span>
          </span>
        </div>
      </div>

      <section aria-label="مؤشرات القيمة المكتسبة">
        <h2 className="mb-3 text-base font-bold text-slate-900">
          مؤشرات الأداء والقيمة المكتسبة (EVM)
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {currencyKpis.slice(0, 6).map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
            >
              <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
              <p className="mt-2 text-lg font-bold tracking-tight text-slate-900 tabular-nums">
                {kpi.value}
              </p>
            </div>
          ))}

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <p className="text-xs font-medium text-slate-500">
              مؤشر أداء التكلفة (CPI)
            </p>
            <div className="mt-2.5">
              <EvmIndexBadge value={project.cpi} />
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <p className="text-xs font-medium text-slate-500">
              مؤشر أداء الجدول (SPI)
            </p>
            <div className="mt-2.5">
              <EvmIndexBadge value={project.spi} />
            </div>
          </div>

          {currencyKpis.slice(6).map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
            >
              <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
              <p
                className={`mt-2 text-lg font-bold tracking-tight tabular-nums ${
                  kpi.isNegative ? "text-red-600" : "text-slate-900"
                }`}
              >
                {kpi.value}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3" aria-label="رقابة جدول الكميات">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              جدول رقابة الكميات (BOQ Control)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              مقارنة الكميات المنفذة ومعتمد الاستشاري والمفوتر ونسبة الإنجاز لكل
              بند.
            </p>
          </div>

          {boqItems.length > 0 ? (
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-xs border border-amber-300 bg-amber-100" />
                <span>بانتظار اعتماد الاستشاري</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-xs border border-sky-300 bg-sky-100" />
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
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1120px] border-collapse text-right text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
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
                <tbody className="divide-y divide-slate-100">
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
                      ? "bg-amber-50/70 hover:bg-amber-50"
                      : awaitingBilling
                        ? "bg-sky-50/70 hover:bg-sky-50"
                        : "hover:bg-slate-50/60";

                    const clampedWidth =
                      item.progress_pct !== null
                        ? Math.min(100, Math.max(0, item.progress_pct))
                        : 0;

                    return (
                      <tr
                        key={item.boq_item_id}
                        className={`align-middle transition-colors ${rowHighlightClass}`}
                      >
                        <td className="whitespace-nowrap px-3.5 py-3.5 font-semibold text-slate-900">
                          {item.item_code}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5 text-xs font-medium text-slate-700">
                          {getMepSpecialtyLabel(item.specialty)}
                        </td>
                        <td className="px-3.5 py-3.5 text-slate-800">
                          {item.title}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5 text-slate-600">
                          {item.unit || "—"}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5 text-slate-800 tabular-nums">
                          {formatNullableNumber(item.contract_qty)}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5 font-medium text-slate-900 tabular-nums">
                          {formatNullableNumber(item.total_executed_qty)}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5 text-slate-800 tabular-nums">
                          {formatNullableNumber(
                            item.total_consultant_approved_qty
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5 text-slate-800 tabular-nums">
                          {formatNullableNumber(item.total_billed_qty)}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5">
                          {item.progress_pct !== null ? (
                            <div className="flex min-w-[110px] items-center gap-2">
                              <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200">
                                <div
                                  className="h-full rounded-full bg-sky-600 transition-all"
                                  style={{ width: `${clampedWidth}%` }}
                                />
                              </div>
                              <span className="w-12 text-left text-xs font-semibold text-slate-700 tabular-nums">
                                {formatPercent(item.progress_pct)}
                              </span>
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5 text-slate-800 tabular-nums">
                          {formatSAR(item.earned_value_ev, "—")}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3.5 text-slate-800 tabular-nums">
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
