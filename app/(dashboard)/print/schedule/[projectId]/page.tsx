import { forbidden, notFound, redirect } from "next/navigation";
import { PrintReportShell } from "@/components/PrintReportShell";
import { requireUser } from "@/lib/auth";
import { tPrint } from "@/lib/i18n";
import { loadProjectCpmGanttPayload } from "@/lib/p6-cpm-view";
import { formatPrintDate, formatPrintNumber } from "@/lib/print-format";
import { loadScheduleGeneratorContext } from "@/lib/schedule-generator-data";

export const dynamic = "force-dynamic";

export default async function SchedulePrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{
    filter?: string;
    wbs?: string;
    q?: string;
    source?: string;
  }>;
}) {
  const { projectId } = await params;
  const sp = await searchParams;
  const filter = sp.filter ?? "all";
  const wbsFilter = sp.wbs ?? "all";
  const query = (sp.q ?? "").trim();
  const source = sp.source ?? "p6";

  const user = await requireUser({
    nextPath: `/print/schedule/${projectId}`,
  });

  // Phase 10B permissions: admin, pm, tech_office, and site_engineer (assigned only, zero cost).
  // finance and procurement have NO access to 10B schedule prints.
  if (
    user.role !== "admin" &&
    user.role !== "pm" &&
    user.role !== "tech_office" &&
    user.role !== "site_engineer"
  ) {
    forbidden();
  }

  if (source === "generated") {
    const genCtx = await loadScheduleGeneratorContext(user, projectId);
    if (!genCtx) {
      if (user.role === "site_engineer") redirect("/daily-logs");
      forbidden();
    }
    const saved = genCtx.existingDraft ?? genCtx.existingActive;
    if (!saved) {
      notFound();
    }
    const isDraft = saved.status === "draft";

    return (
      <PrintReportShell
        orientation="landscape"
        title={isDraft ? "جدول زمني مولّد — مسودة (DRAFT)" : "جدول زمني مولّد (BOQ Schedule)"}
        subtitle={`${genCtx.projectName || genCtx.projectCode || projectId} — BOQ v${saved.boqVersion}`}
        backHref={`/projects/${projectId}/activities`}
        generatedAtIso={new Date().toISOString()}
        meta={[
          {
            label: "الحالة",
            value: isDraft ? "DRAFT / مسودة (غير معتمد)" : "ACTIVE / معتمد",
          },
          {
            label: "تاريخ البيانات (Data Date)",
            value: formatPrintDate(saved.dataDate, "ar"),
          },
          {
            label: "تاريخ البداية",
            value: formatPrintDate(saved.projectStartDate, "ar"),
          },
          {
            label: "عدد الأنشطة",
            value: String(saved.activities.length),
          },
        ]}
      >
        {isDraft ? (
          <div className="print-avoid-break mb-3 border-2 border-dashed border-slate-900 bg-slate-100 px-3 py-2 text-center text-xs font-extrabold tracking-widest text-slate-900">
            DRAFT — مسودة جدول زمني غير معتمدة
          </div>
        ) : null}

        <table className="w-full border-collapse text-start text-[10px]">
          <thead className="table-header-group">
            <tr className="border-y-2 border-slate-900 bg-slate-100 font-bold text-slate-900">
              <th className="border border-slate-400 px-1.5 py-1">الرمز</th>
              <th className="border border-slate-400 px-1.5 py-1">اسم النشاط</th>
              <th className="border border-slate-400 px-1.5 py-1">التخصص / WBS</th>
              <th className="border border-slate-400 px-1.5 py-1">النوع</th>
              <th className="border border-slate-400 px-1.5 py-1 text-end">الكمية</th>
              <th className="border border-slate-400 px-1.5 py-1">الوحدة</th>
              <th className="border border-slate-400 px-1.5 py-1 text-end">المعدل/اليوم</th>
              <th className="border border-slate-400 px-1.5 py-1 text-end">الفرق</th>
              <th className="border border-slate-400 px-1.5 py-1 text-end">المدة (يوم)</th>
              <th className="border border-slate-400 px-1.5 py-1">المصدر</th>
            </tr>
          </thead>
          <tbody>
            {saved.activities.map((a) => (
              <tr key={a.activity_code} className="break-inside-avoid">
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 font-mono font-semibold">
                  {a.activity_code}
                </td>
                <td className="border border-slate-300 px-1.5 py-1">{a.task_name}</td>
                <td className="border border-slate-300 px-1.5 py-1">
                  {[a.wbs_trade, a.wbs_category].filter(Boolean).join(" / ")}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1">
                  {a.task_type}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 text-end tabular-nums">
                  {formatPrintNumber(a.planned_qty)}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1">
                  {a.unit ?? "—"}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 text-end tabular-nums">
                  {formatPrintNumber(a.productivity_rate)}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 text-end tabular-nums">
                  {formatPrintNumber(a.crews)}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 text-end font-semibold tabular-nums">
                  {formatPrintNumber(a.duration_days)}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 font-mono text-[9px]">
                  {a.rate_source}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </PrintReportShell>
    );
  }

  // Default: P6 schedule print via zero-cost CPM payload (safe for site_engineer on assigned projects)
  const cpmPayload = await loadProjectCpmGanttPayload(user, projectId);
  if (cpmPayload.status === "forbidden") {
    if (user.role === "site_engineer") redirect("/daily-logs");
    forbidden();
  }

  const projectName = cpmPayload.projectName ?? cpmPayload.batch?.projShortName ?? "—";
  const qLower = query.toLowerCase();
  const rows = cpmPayload.status === "ready" ? cpmPayload.rows : [];

  const filteredActivities = rows.filter((act) => {
    if (filter === "critical" && !act.isCritical) return false;
    if (filter === "near_critical" && !act.isNearCritical) return false;
    if (filter === "milestones" && !act.isMilestone) return false;
    if (wbsFilter !== "all" && act.wbsId !== wbsFilter) return false;
    if (qLower) {
      const hay = `${act.taskCode} ${act.taskName} ${act.wbsName ?? ""}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });

  const wbsLabel =
    wbsFilter === "all"
      ? "الكل"
      : (cpmPayload.status === "ready"
          ? cpmPayload.wbsOptions.find((w) => w.id === wbsFilter)?.name
          : null) ?? wbsFilter;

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
      subtitle={`${projectName} — ${cpmPayload.batch?.projShortName ?? "No Active Batch"}`}
      backHref={`/projects/${projectId}/activities`}
      generatedAtIso={new Date().toISOString()}
      meta={[
        {
          label: "الدفعة النشطة",
          value: cpmPayload.batch?.fileName ?? "—",
        },
        {
          label: "تاريخ البيانات (Data Date)",
          value: cpmPayload.batch?.dataDate
            ? formatPrintDate(cpmPayload.batch.dataDate, "ar")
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
        <thead className="table-header-group">
          <tr className="border-y-2 border-slate-900 bg-slate-100 font-bold text-slate-900">
            <th className="border border-slate-300 px-1.5 py-1">WBS</th>
            <th className="border border-slate-300 px-1.5 py-1">الكود</th>
            <th className="border border-slate-300 px-1.5 py-1">اسم النشاط</th>
            <th className="border border-slate-300 px-1.5 py-1">الحالة</th>
            <th className="border border-slate-300 px-1.5 py-1">ES</th>
            <th className="border border-slate-300 px-1.5 py-1">EF</th>
            <th className="border border-slate-300 px-1.5 py-1">البداية الفعلية</th>
            <th className="border border-slate-300 px-1.5 py-1">النهاية الفعلية</th>
            <th className="border border-slate-300 px-1.5 py-1 text-end">المتبقي (يوم)</th>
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
                className={`break-inside-avoid ${
                  act.isCritical
                    ? "border-s-4 border-s-slate-900 bg-slate-100 font-bold"
                    : ""
                }`}
              >
                <td className="border border-slate-300 px-1.5 py-1 text-[9px] text-slate-600">
                  {act.wbsName || "—"}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 tabular-nums">
                  {act.taskCode}
                  {act.isCritical ? (
                    <span className="ms-1 inline-block border border-slate-900 px-1 text-[8px] font-extrabold">
                      حرج
                    </span>
                  ) : null}
                </td>
                <td className="border border-slate-300 px-1.5 py-1">
                  {act.taskName}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1">
                  {act.statusCode || "—"}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 tabular-nums">
                  {formatPrintDate(act.earlyStart, "ar")}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 tabular-nums">
                  {formatPrintDate(act.earlyFinish, "ar")}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 tabular-nums">
                  {formatPrintDate(act.actualStart, "ar")}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 tabular-nums">
                  {formatPrintDate(act.actualFinish, "ar")}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 text-end tabular-nums">
                  {formatPrintNumber(act.remainingDurationDays)}
                </td>
                <td className="whitespace-nowrap border border-slate-300 px-1.5 py-1 text-end tabular-nums">
                  {formatPrintNumber(act.totalFloatDays)}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </PrintReportShell>
  );
}
