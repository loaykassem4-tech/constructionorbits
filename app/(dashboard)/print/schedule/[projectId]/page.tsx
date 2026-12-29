import { notFound } from "next/navigation";
import { PrintReportShell } from "@/components/PrintReportShell";
import { requirePermission } from "@/lib/auth";
import { getProjectControlDetail } from "@/lib/data";
import { tPrint } from "@/lib/i18n";
import { getProjectP6Schedule } from "@/lib/p6-data";
import { formatPrintDate, formatPrintNumber } from "@/lib/print-format";

export const dynamic = "force-dynamic";

export default async function SchedulePrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ filter?: string; wbs?: string; q?: string }>;
}) {
  const { projectId } = await params;
  const sp = await searchParams;
  const filter = sp.filter ?? "all";
  const wbsFilter = sp.wbs ?? "all";
  const query = (sp.q ?? "").trim();

  // Matches /projects/[id]/activities access (site_engineer excluded)
  const user = await requirePermission("projects:read", {
    nextPath: `/print/schedule/${projectId}`,
  });

  const [detailRes, p6Res] = await Promise.all([
    getProjectControlDetail(user, projectId),
    getProjectP6Schedule(user, projectId),
  ]);

  if (detailRes.notFound) {
    notFound();
  }

  const projectName = detailRes.project?.name ?? p6Res.activeBatch?.proj_short_name ?? "—";
  const qLower = query.toLowerCase();

  const filteredActivities = p6Res.activities.filter((act) => {
    if (filter === "critical" && !act.is_critical) return false;
    if (filter === "near_critical" && !act.is_near_critical) return false;
    if (filter === "milestones" && !act.is_milestone) return false;
    if (wbsFilter !== "all" && act.wbs_id !== wbsFilter) return false;
    if (qLower) {
      const hay = `${act.task_code} ${act.task_name} ${act.wbs_name ?? ""}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });

  const wbsLabel =
    wbsFilter === "all"
      ? "الكل"
      : p6Res.wbsNodes.find((w) => w.p6_wbs_id === wbsFilter)?.wbs_name ?? wbsFilter;

  const filterLabel =
    filter === "critical"
      ? "الأنشطة الحرجة فقط"
      : filter === "near_critical"
        ? "شبه الحرجة فقط"
        : filter === "milestones"
          ? "المعالم (Milestones) فقط"
          : "جميع الأنشطة";

  return (
    <PrintReportShell
      orientation="landscape"
      title={tPrint("print_schedule", "ar")}
      subtitle={`${projectName} — ${p6Res.activeBatch?.proj_short_name ?? "No Active Batch"}`}
      backHref={`/projects/${projectId}/activities`}
      generatedAtIso={new Date().toISOString()}
      meta={[
        {
          label: "الدفعة النشطة",
          value: p6Res.activeBatch?.file_name ?? "—",
        },
        {
          label: "تاريخ البيانات (Data Date)",
          value: p6Res.activeBatch?.data_date
            ? formatPrintDate(p6Res.activeBatch.data_date, "ar")
            : "—",
        },
        {
          label: "الفلاتر النشطة",
          value: `${filterLabel} | WBS: ${wbsLabel}${query ? ` | بحث: "${query}"` : ""}`,
        },
        {
          label: "الأنشطة المعروضة",
          value: String(filteredActivities.length),
        },
      ]}
    >
      <div className="print-avoid-break flex flex-wrap items-center gap-4 text-[10px] text-slate-700">
        <span className="inline-flex items-center gap-1.5 font-bold">
          <span className="inline-block h-3 w-3 border-2 border-slate-900 bg-slate-200" />
          <span>نشاط حرج (Critical — مميز بحدّ سميك ووسم [حرج] للطباعة بالأبيض والأسود)</span>
        </span>
      </div>

      <table className="w-full border-collapse text-start text-[10px]">
        <thead>
          <tr className="border-y-2 border-slate-900 bg-slate-100 font-bold text-slate-900">
            <th className="border border-slate-300 px-1.5 py-1">WBS</th>
            <th className="border border-slate-300 px-1.5 py-1">الكود</th>
            <th className="border border-slate-300 px-1.5 py-1">اسم النشاط</th>
            <th className="border border-slate-300 px-1.5 py-1">الحالة</th>
            <th className="border border-slate-300 px-1.5 py-1">البداية المخططة</th>
            <th className="border border-slate-300 px-1.5 py-1">النهاية المخططة</th>
            <th className="border border-slate-300 px-1.5 py-1">البداية الفعلية</th>
            <th className="border border-slate-300 px-1.5 py-1">النهاية الفعلية</th>
            <th className="border border-slate-300 px-1.5 py-1 text-end">المدة (يوم)</th>
            <th className="border border-slate-300 px-1.5 py-1 text-end">الفائض TF (يوم)</th>
          </tr>
        </thead>
        <tbody>
          {filteredActivities.length === 0 ? (
            <tr>
              <td
                colSpan={10}
                className="border border-slate-300 px-3 py-6 text-center text-slate-500"
              >
                لا توجد أنشطة مطابقة للفلاتر الحالية.
              </td>
            </tr>
          ) : (
            filteredActivities.map((act) => (
              <tr
                key={act.id}
                className={
                  act.is_critical
                    ? "border-s-4 border-s-slate-900 bg-slate-100 font-bold"
                    : ""
                }
              >
                <td className="border border-slate-300 px-1.5 py-1 text-[9px] text-slate-600">
                  {act.wbs_short_name || act.wbs_name || "—"}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 tabular-nums">
                  {act.task_code}
                  {act.is_critical ? (
                    <span className="ms-1 inline-block border border-slate-900 px-1 text-[8px] font-extrabold">
                      حرج
                    </span>
                  ) : null}
                </td>
                <td className="border border-slate-300 px-1.5 py-1">
                  {act.task_name}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1">
                  {act.status_code || "—"}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 tabular-nums">
                  {formatPrintDate(act.target_start_date ?? act.early_start_date, "ar")}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 tabular-nums">
                  {formatPrintDate(act.target_end_date ?? act.early_end_date, "ar")}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 tabular-nums">
                  {formatPrintDate(act.act_start_date, "ar")}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 tabular-nums">
                  {formatPrintDate(act.act_end_date, "ar")}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 text-end tabular-nums">
                  {formatPrintNumber(act.target_duration_work_days)}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 text-end tabular-nums">
                  {formatPrintNumber(act.total_float_work_days)}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </PrintReportShell>
  );
}
