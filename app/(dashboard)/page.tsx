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
import { AlertRadar } from "@/components/AlertRadar";
import { EmptyState } from "@/components/EmptyState";
import { ErrorBanner } from "@/components/ErrorBanner";
import { SiteDailyLogModal } from "@/components/SiteDailyLogModal";
import { LogStatusBadge } from "@/components/StatusBadge";
import { TestLogModal } from "@/components/TestLogModal";
import { requirePermission } from "@/lib/auth";
import { COMPANY_BRAND } from "@/lib/company-brand";
import {
  getAlertRadarData,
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
    <section className="rounded-2xl border border-border bg-card shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div>
          <h2 className="text-base font-bold text-foreground">
            أحدث 5 يوميات للموقع
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            مرتبة حسب تاريخ اليومية ثم وقت التسجيل (الأحدث أولاً)
          </p>
        </div>
        <Link
          href="/daily-logs"
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-semibold text-primary transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent dark:text-accent"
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
        <div className="divide-y divide-border">
          {latestLogs.map((log) => (
            <div
              key={log.id}
              className="flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-muted/40 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-foreground">
                    {log.project_name || "مشروع غير محدد"}
                  </p>
                  <LogStatusBadge status={log.status} />
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span>التاريخ: {formatRiyadhDate(log.log_date)}</span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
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
                  <p className="line-clamp-2 whitespace-pre-line text-sm text-muted-foreground">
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
                className="shrink-0 self-start rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:border-primary/40 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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

  // Separate query branch: site_engineer NEVER queries financial, BOQ, or procurement tables
  if (!hasPermission(user.role, "overview:full")) {
    const [siteOverview, projectOptionsRes, boqOptionsRes, radarData] =
      await Promise.all([
        getSiteEngineerOverviewData(user),
        getDailyLogProjectOptions(user),
        getBoqItemsForDailyLogs(user),
        getAlertRadarData(user),
      ]);

    const { metrics, latestLogs, error } = siteOverview;
    const siteKpis = [
      {
        label: "مسوداتي قيد الإعداد",
        value: formatNullableNumber(metrics.ownDraftLogs, "0"),
        icon: FileEdit,
        accent:
          "bg-muted text-foreground ring-border",
        href: "/daily-logs?status=draft",
        subtitle: "مسودات قابلة للتعديل والتقديم",
      },
      {
        label: "يوميات مقدّمة للاعتماد",
        value: formatNullableNumber(metrics.submittedLogs, "0"),
        icon: Send,
        accent:
          "bg-amber-50 text-amber-800 ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30",
        href: "/daily-logs?status=submitted",
        subtitle: "بانتظار مراجعة مدير المشروع أو المكتب الفني",
      },
      {
        label: "اليوميات المعتمدة",
        value: formatNullableNumber(metrics.approvedLogs, "0"),
        icon: CheckCircle2,
        accent:
          "bg-emerald-50 text-emerald-800 ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30",
        href: "/daily-logs?status=approved",
        subtitle: "تقارير معتمدة نهائياً",
      },
      {
        label: "عمالة آخر 7 أيام (عامل/يوم)",
        value: formatNullableNumber(metrics.laborLast7Days, "0"),
        icon: HardHat,
        accent:
          "bg-sky-50 text-sky-800 ring-sky-300 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30",
        href: "/daily-logs?status=approved",
        subtitle: `${formatRiyadhDate(metrics.dateRange.startDate)} — ${formatRiyadhDate(metrics.dateRange.endDate)}`,
      },
    ];

    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-semibold text-primary dark:text-accent">
              {COMPANY_BRAND.shortNameAr} • {todayLabel}
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-foreground">
              مؤشرات الموقع الميدانية
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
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

        <AlertRadar data={radarData} />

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
                className="group rounded-2xl border border-border bg-card p-5 shadow-xs transition-all hover:border-primary/40 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent dark:hover:border-accent/40"
              >
                <div className="flex items-start justify-between gap-3">
                  <p className="text-3xl font-bold tracking-tight text-foreground tabular-nums">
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
              </Link>
            );
          })}
        </section>

        <LatestLogsSection latestLogs={latestLogs} />
      </div>
    );
  }

  const [{ metrics, latestLogs, error }, radarData] = await Promise.all([
    getExecutiveOverviewData(user),
    getAlertRadarData(user),
  ]);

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
      accent:
        "bg-sky-50 text-sky-800 ring-sky-300 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30",
      href: "/quotes",
      subtitle: "تقارير تدقيق عروض الأسعار",
    },
    {
      label: "يوميات بانتظار المراجعة والاعتماد",
      value: formatNullableNumber(metrics.pendingReviewLogs, "0"),
      icon: Clock,
      accent:
        "bg-amber-50 text-amber-800 ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30",
      href: "/daily-logs?status=submitted",
      subtitle: "بحاجة إلى مراجعة واعتماد",
    },
    {
      label: "اليوميات المعتمدة",
      value: formatNullableNumber(metrics.approvedLogs, "0"),
      icon: CheckCircle2,
      accent:
        "bg-emerald-50 text-emerald-800 ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30",
      href: "/daily-logs?status=approved",
      subtitle: "تقارير معتمدة نهائياً",
    },
    {
      label: "عمالة آخر 7 أيام (عامل/يوم)",
      value: formatNullableNumber(metrics.laborLast7Days, "0"),
      icon: HardHat,
      accent: "bg-muted text-foreground ring-border",
      href: "/daily-logs?status=approved",
      subtitle: `${formatRiyadhDate(metrics.dateRange.startDate)} — ${formatRiyadhDate(metrics.dateRange.endDate)}`,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold text-primary dark:text-accent">
            {COMPANY_BRAND.shortNameAr} • {todayLabel}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-foreground">
            نظرة عامة على العمليات
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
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
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <FileSpreadsheet className="h-4 w-4 text-primary dark:text-accent" />
              <span>مراجعة عروض الأسعار</span>
            </Link>
          ) : null}
        </div>
      </div>

      <AlertRadar data={radarData} />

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
              className="group rounded-2xl border border-border bg-card p-5 shadow-xs transition-all hover:border-primary/40 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent dark:hover:border-accent/40"
            >
              <div className="flex items-start justify-between gap-3">
                <p className="text-3xl font-bold tracking-tight text-foreground tabular-nums">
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
            </Link>
          );
        })}
      </section>

      <LatestLogsSection latestLogs={latestLogs} />
    </div>
  );
}
