import Link from "next/link";
import { DailyLogsTable } from "@/components/DailyLogsTable";
import { ErrorBanner } from "@/components/ErrorBanner";
import { Pagination } from "@/components/Pagination";
import { SiteDailyLogModal } from "@/components/SiteDailyLogModal";
import { TestLogModal } from "@/components/TestLogModal";
import { requirePermission } from "@/lib/auth";
import {
  getBoqItemsForDailyLogs,
  getDailyLogProjectOptions,
  getDailyLogsPage,
} from "@/lib/data";
import { getRiyadhTodayISO } from "@/lib/format";
import { canRoleUploadEntityAttachments } from "@/lib/attachment-types";
import { getServerLocale } from "@/lib/i18n-server";
import { hasPermission } from "@/lib/permissions";
import type { SiteDailyLogStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

type FilterValue = "all" | "draft" | "submitted" | "approved" | "rejected";

function parseStatus(value: string | string[] | undefined): FilterValue {
  if (
    value === "draft" ||
    value === "submitted" ||
    value === "approved" ||
    value === "rejected"
  ) {
    return value;
  }
  return "all";
}

function parsePage(value: string | string[] | undefined): number {
  const str = Array.isArray(value) ? value[0] : value;
  const num = Number(str);
  return Number.isInteger(num) && num > 0 ? num : 1;
}

export default async function DailyLogsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [user, locale] = await Promise.all([
    requirePermission("daily_logs:read", {
      nextPath: "/daily-logs",
    }),
    getServerLocale(),
  ]);
  const isEn = locale === "en";
  const params = await searchParams;
  const activeStatus = parseStatus(params.status);
  const page = parsePage(params.page);
  const todayISO = getRiyadhTodayISO();

  const [dailyLogsResult, boqResult, projectsResult] = await Promise.all([
    getDailyLogsPage(user, {
      status: activeStatus as SiteDailyLogStatus | "all",
      page,
      pageSize: 20,
    }),
    getBoqItemsForDailyLogs(user),
    getDailyLogProjectOptions(user),
  ]);

  const { logs, totalCount, counts, pageSize } = dailyLogsResult;
  const error =
    dailyLogsResult.error ?? boqResult.error ?? projectsResult.error;
  const boqItems = boqResult.items;
  const projects = projectsResult.projects;

  const canApprove = hasPermission(user.role, "daily_logs:approve");
  const canCreateOwn = hasPermission(user.role, "daily_logs:create_own");
  const canSubmitOwn = hasPermission(user.role, "daily_logs:submit_own");
  const canSubmitUnowned = hasPermission(
    user.role,
    "daily_logs:submit_unowned"
  );
  const canSimulateWebhook = hasPermission(
    user.role,
    "daily_logs:simulate_webhook"
  );

  const tabs: Array<{ key: FilterValue; label: string; count: number }> = [
    { key: "all", label: isEn ? "All" : "الكل", count: counts.all },
    { key: "draft", label: isEn ? "Draft" : "مسودة", count: counts.draft },
    {
      key: "submitted",
      label: isEn ? "Pending Approval" : "مقدّم للاعتماد",
      count: counts.submitted,
    },
    {
      key: "approved",
      label: isEn ? "Approved" : "معتمد",
      count: counts.approved,
    },
    {
      key: "rejected",
      label: isEn ? "Rejected" : "مرفوض",
      count: counts.rejected,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {isEn ? "Daily Site Logs" : "يوميات الموقع"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {canCreateOwn
              ? isEn
                ? "Create and submit daily site work and labor reports and track their approval."
                : "إنشاء وتقديم تقارير العمل اليومية والعمالة للموقع ومتابعة حالة اعتمادها."
              : canApprove
                ? isEn
                  ? "Review, approve, or reject submitted daily site logs."
                  : "مراجعة واعتماد أو رفض تقارير العمل اليومية المقدّمة من المواقع."
                : isEn
                  ? "Browse daily work and labor reports submitted from projects (read-only)."
                  : "استعراض تقارير العمل اليومية والعمالة الواردة من المشاريع (قراءة فقط)."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {canCreateOwn ? (
            <SiteDailyLogModal
              projects={projects}
              boqItems={boqItems}
              defaultDate={todayISO}
              triggerLabel={isEn ? "New Daily Log" : "تسجيل يومية موقع جديدة"}
              triggerVariant="primary"
            />
          ) : null}
          {canSimulateWebhook ? (
            <TestLogModal
              triggerLabel={isEn ? "Send Test Log" : "إرسال يومية تجريبية"}
            />
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        {tabs.map((tab) => {
          const isActive = activeStatus === tab.key;
          const href =
            tab.key === "all"
              ? "/daily-logs"
              : `/daily-logs?status=${tab.key}`;
          return (
            <Link
              key={tab.key}
              href={href}
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                isActive
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "bg-card text-muted-foreground ring-1 ring-inset ring-border hover:bg-muted hover:text-foreground"
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-xs tabular-nums ${
                  isActive
                    ? "bg-white/20 text-primary-foreground"
                    : "bg-muted text-foreground"
                }`}
              >
                {tab.count}
              </span>
            </Link>
          );
        })}
      </div>

      {error ? (
        <ErrorBanner message={error} />
      ) : user.role === "site_engineer" && projects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card px-6 py-12 text-center shadow-xs">
          <h2 className="text-base font-bold text-foreground">
            لا توجد مشاريع مسندة إليك حالياً
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            لم يتم إسناد أي مشروع نشط إلى حسابك بعد. يرجى التواصل مع مدير النظام لإسنادك إلى مشاريعك قبل تسجيل أو عرض يوميات الموقع.
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            No active project is currently assigned to your account. Please contact your system administrator.
          </p>
        </div>
      ) : (
        <>
          <DailyLogsTable
            logs={logs}
            boqItems={boqItems}
            projects={projects}
            defaultDate={todayISO}
            capabilities={{
              currentUserId: user.id,
              userRole: user.role,
              canApprove,
              canCreateOwn,
              canSubmitOwn,
              canSubmitUnowned,
              canUploadAttachments: canRoleUploadEntityAttachments(
                user.role,
                "site_daily_log"
              ),
            }}
          />
          <Pagination
            currentPage={page}
            totalCount={totalCount}
            pageSize={pageSize}
            buildHref={(nextPage) => {
              const query = new URLSearchParams();
              if (activeStatus !== "all") query.set("status", activeStatus);
              if (nextPage > 1) query.set("page", String(nextPage));
              const qs = query.toString();
              return qs ? `/daily-logs?${qs}` : "/daily-logs";
            }}
          />
        </>
      )}
    </div>
  );
}
