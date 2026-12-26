import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileEdit,
  FileSpreadsheet,
  HardHat,
  Send,
  Users,
} from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorBanner } from "@/components/ErrorBanner";
import { SiteDailyLogModal } from "@/components/SiteDailyLogModal";
import { LogStatusBadge } from "@/components/StatusBadge";
import { TestLogModal } from "@/components/TestLogModal";
import { requirePermission } from "@/lib/auth";
import {
  getBoqItemsForDailyLogs,
  getDailyLogProjectOptions,
  getExecutiveOverviewData,
  getSiteEngineerOverviewData,
} from "@/lib/data";
import {
  formatNullableNumber,
  formatRiyadhDate,
  getRiyadhTodayISO,
  getSourceChannelLabel,
} from "@/lib/format";
import { hasPermission } from "@/lib/permissions";
import type { SiteDailyLogWithProject } from "@/lib/types";

export const dynamic = "force-dynamic";

function LatestLogsSection({
  latestLogs,
}: {
  latestLogs: SiteDailyLogWithProject[];
}) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            أحدث 5 يوميات للموقع
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            مرتبة حسب تاريخ اليومية ثم وقت التسجيل (الأحدث أولاً)
          </p>
        </div>
        <Link
          href="/daily-logs"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-sky-700 hover:text-sky-800"
        >
          <span>عرض جميع اليوميات</span>
          <ArrowLeft className="h-4 w-4" />
        </Link>
      </div>

      {latestLogs.length === 0 ? (
        <div className="p-5">
          <EmptyState
            icon={ClipboardList}
            title="لا توجد يوميات موقع مسجلة بعد"
            description="ستظهر هنا أحدث 5 تقارير يومية فور تسجيلها."
          />
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {latestLogs.map((log) => (
            <div
              key={log.id}
              className="flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-slate-50/60 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-slate-900">
                    {log.project_name || "مشروع غير محدد"}
                  </p>
                  <LogStatusBadge status={log.status} />
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                  <span>التاريخ: {formatRiyadhDate(log.log_date)}</span>
                  <span className="inline-flex items-center gap-1">
                    <Users className="h-3.5 w-3.5" />
                    العمالة:{" "}
                    {log.labor_count !== null && log.labor_count !== undefined
                      ? formatNullableNumber(log.labor_count)
                      : "—"}
                  </span>
                  <span>
                    المصدر: {getSourceChannelLabel(log.source_channel)}
                  </span>
                </div>
                {log.notes ? (
                  <p className="line-clamp-2 whitespace-pre-line text-sm text-slate-600">
                    {log.notes}
                  </p>
                ) : null}
              </div>
              <Link
                href={
                  log.status === "submitted"
                    ? "/daily-logs?status=submitted"
                    : log.status === "draft"
                      ? "/daily-logs?status=draft"
                      : "/daily-logs"
                }
                className="shrink-0 self-start rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                التفاصيل
              </Link>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export default async function OverviewPage() {
  const user = await requirePermission("overview:view", { nextPath: "/" });
  const todayISO = getRiyadhTodayISO();
  const todayLabel = formatRiyadhDate(todayISO);

  // Separate query branch: site_engineer NEVER queries financial or quote tables
  if (!hasPermission(user.role, "overview:full")) {
    const [siteOverview, projectOptionsRes, boqOptionsRes] = await Promise.all([
      getSiteEngineerOverviewData(user),
      getDailyLogProjectOptions(user),
      getBoqItemsForDailyLogs(user),
    ]);

    const { metrics, latestLogs, error } = siteOverview;
    const siteKpis = [
      {
        label: "مسوداتي قيد الإعداد",
        value: formatNullableNumber(metrics.ownDraftLogs, "0"),
        icon: FileEdit,
        accent: "bg-slate-100 text-slate-800 ring-slate-200/70",
        href: "/daily-logs?status=draft",
        subtitle: "مسودات قابلة للتعديل والتقديم",
      },
      {
        label: "يوميات مقدّمة للاعتماد",
        value: formatNullableNumber(metrics.submittedLogs, "0"),
        icon: Send,
        accent: "bg-amber-50 text-amber-700 ring-amber-200/70",
        href: "/daily-logs?status=submitted",
        subtitle: "بانتظار مراجعة مدير المشروع أو المكتب الفني",
      },
      {
        label: "اليوميات المعتمدة",
        value: formatNullableNumber(metrics.approvedLogs, "0"),
        icon: CheckCircle2,
        accent: "bg-emerald-50 text-emerald-700 ring-emerald-200/70",
        href: "/daily-logs?status=approved",
        subtitle: "تقارير معتمدة نهائياً",
      },
      {
        label: "عمالة آخر 7 أيام (عامل/يوم)",
        value: formatNullableNumber(metrics.laborLast7Days, "0"),
        icon: HardHat,
        accent: "bg-sky-50 text-sky-700 ring-sky-200/70",
        href: "/daily-logs?status=approved",
        subtitle: `${formatRiyadhDate(metrics.dateRange.startDate)} — ${formatRiyadhDate(metrics.dateRange.endDate)}`,
      },
    ];

    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-sky-700">
              كونستراكشن أوربتس • {todayLabel}
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
              مؤشرات الموقع الميدانية
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              متابعة التقارير اليومية الميدانية وأعداد العمالة للموقع.
            </p>
          </div>

          {hasPermission(user.role, "daily_logs:create_own") ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <SiteDailyLogModal
                projects={projectOptionsRes.projects}
                boqItems={boqOptionsRes.items}
                defaultDate={todayISO}
                triggerLabel="تسجيل يومية موقع"
                triggerVariant="primary"
              />
            </div>
          ) : null}
        </div>

        {error ? <ErrorBanner message={error} /> : null}

        <section
          aria-label="مؤشرات الموقع"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
        >
          {siteKpis.map((kpi) => {
            const Icon = kpi.icon;
            return (
              <Link
                key={kpi.label}
                href={kpi.href}
                className="group rounded-2xl border border-slate-200 bg-white p-5 shadow-xs transition-all hover:border-slate-300 hover:shadow-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <p className="text-sm font-medium text-slate-600">
                    {kpi.label}
                  </p>
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ${kpi.accent}`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                </div>
                <p className="mt-4 text-3xl font-bold tracking-tight text-slate-900">
                  {kpi.value}
                </p>
                <p className="mt-1.5 text-xs text-slate-500">{kpi.subtitle}</p>
              </Link>
            );
          })}
        </section>

        <LatestLogsSection latestLogs={latestLogs} />
      </div>
    );
  }

  const { metrics, latestLogs, error } = await getExecutiveOverviewData(user);
  const canSimulateWebhook = hasPermission(
    user.role,
    "daily_logs:simulate_webhook"
  );
  const canReadQuotes = hasPermission(user.role, "quotes:read");

  const kpis = [
    {
      label: "إجمالي عروض الأسعار المراجعة",
      value: formatNullableNumber(metrics.totalQuoteAudits, "0"),
      icon: FileSpreadsheet,
      accent: "bg-sky-50 text-sky-700 ring-sky-200/70",
      href: "/quotes",
      subtitle: "تقارير تدقيق عروض الأسعار",
    },
    {
      label: "يوميات بانتظار المراجعة والاعتماد",
      value: formatNullableNumber(metrics.pendingReviewLogs, "0"),
      icon: Clock,
      accent: "bg-amber-50 text-amber-700 ring-amber-200/70",
      href: "/daily-logs?status=submitted",
      subtitle: "بحاجة إلى مراجعة واعتماد",
    },
    {
      label: "اليوميات المعتمدة",
      value: formatNullableNumber(metrics.approvedLogs, "0"),
      icon: CheckCircle2,
      accent: "bg-emerald-50 text-emerald-700 ring-emerald-200/70",
      href: "/daily-logs?status=approved",
      subtitle: "تقارير معتمدة نهائياً",
    },
    {
      label: "عمالة آخر 7 أيام (عامل/يوم)",
      value: formatNullableNumber(metrics.laborLast7Days, "0"),
      icon: HardHat,
      accent: "bg-slate-100 text-slate-800 ring-slate-200/70",
      href: "/daily-logs?status=approved",
      subtitle: `${formatRiyadhDate(metrics.dateRange.startDate)} — ${formatRiyadhDate(metrics.dateRange.endDate)}`,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-sky-700">
            كونستراكشن أوربتس • {todayLabel}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            نظرة عامة على العمليات
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            مؤشرات الأداء اليومية للمواقع والأعمال الكهروميكانيكية ومراجعة عروض
            الأسعار.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {canSimulateWebhook ? (
            <TestLogModal
              triggerLabel="إرسال يومية تجريبية"
              triggerVariant="primary"
            />
          ) : null}
          {canReadQuotes ? (
            <Link
              href="/quotes"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 shadow-xs transition-colors hover:bg-slate-50"
            >
              <FileSpreadsheet className="h-4 w-4 text-slate-600" />
              <span>مراجعة عروض الأسعار</span>
            </Link>
          ) : null}
        </div>
      </div>

      {error ? <ErrorBanner message={error} /> : null}

      <section
        aria-label="مؤشرات الأداء الرئيسية"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Link
              key={kpi.label}
              href={kpi.href}
              className="group rounded-2xl border border-slate-200 bg-white p-5 shadow-xs transition-all hover:border-slate-300 hover:shadow-sm"
            >
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm font-medium text-slate-600">
                  {kpi.label}
                </p>
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ${kpi.accent}`}
                >
                  <Icon className="h-5 w-5" />
                </div>
              </div>
              <p className="mt-4 text-3xl font-bold tracking-tight text-slate-900">
                {kpi.value}
              </p>
              <p className="mt-1.5 text-xs text-slate-500">{kpi.subtitle}</p>
            </Link>
          );
        })}
      </section>

      <LatestLogsSection latestLogs={latestLogs} />
    </div>
  );
}
