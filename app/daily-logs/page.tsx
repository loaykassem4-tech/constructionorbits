import Link from "next/link";
import { DailyLogsTable } from "@/components/DailyLogsTable";
import { ErrorBanner } from "@/components/ErrorBanner";
import { Pagination } from "@/components/Pagination";
import { TestLogModal } from "@/components/TestLogModal";
import { getBoqItemsForDailyLogs, getDailyLogsPage } from "@/lib/data";
import type { SiteDailyLogStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

type FilterValue = "all" | SiteDailyLogStatus;

function parseStatus(value: string | string[] | undefined): FilterValue {
  if (value === "draft" || value === "approved" || value === "rejected") {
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
  const params = await searchParams;
  const activeStatus = parseStatus(params.status);
  const page = parsePage(params.page);

  const [dailyLogsResult, boqResult] = await Promise.all([
    getDailyLogsPage({
      status: activeStatus,
      page,
      pageSize: 20,
    }),
    getBoqItemsForDailyLogs(),
  ]);

  const { logs, totalCount, counts, pageSize } = dailyLogsResult;
  const error = dailyLogsResult.error ?? boqResult.error;
  const boqItems = boqResult.items;

  const tabs: Array<{ key: FilterValue; label: string; count: number }> = [
    { key: "all", label: "الكل", count: counts.all },
    {
      key: "draft",
      label: "مسودة (بانتظار الاعتماد)",
      count: counts.draft,
    },
    { key: "approved", label: "معتمد", count: counts.approved },
    { key: "rejected", label: "مرفوض", count: counts.rejected },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            يوميات الموقع
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            مراجعة واعتماد تقارير العمل اليومية والعمالة الواردة من المشاريع.
          </p>
        </div>
        <TestLogModal triggerLabel="إرسال يومية تجريبية" />
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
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
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium transition-colors ${
                isActive
                  ? "bg-slate-900 text-white shadow-xs"
                  : "bg-white text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50 hover:text-slate-900"
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-xs ${
                  isActive
                    ? "bg-white/15 text-white"
                    : "bg-slate-100 text-slate-700"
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
      ) : (
        <>
          <DailyLogsTable logs={logs} boqItems={boqItems} />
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
