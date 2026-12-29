import { notFound } from "next/navigation";
import { PrintReportShell } from "@/components/PrintReportShell";
import { requirePermission } from "@/lib/auth";
import { ROLE_LABELS_AR } from "@/lib/permissions";
import { getReviewForPrint } from "@/lib/reviews-data";

export const dynamic = "force-dynamic";

function fmtPct(val: unknown): string {
  return typeof val === "number" && Number.isFinite(val) ? `${val}%` : "—";
}

function fmtNum(val: unknown): string {
  return typeof val === "number" && Number.isFinite(val) ? String(val) : "—";
}

export default async function PrintPerformanceReviewPage({
  params,
}: {
  params: Promise<{ reviewId: string }>;
}) {
  const { reviewId } = await params;
  const user = await requirePermission("overview:view", {
    nextPath: `/print/review/${reviewId}`,
  });

  const result = await getReviewForPrint(user, reviewId);
  // Unauthorized OR unknown IDs BOTH return HTTP 404 (anti-enumeration)
  if (result.notFound) {
    notFound();
  }

  const { review } = result;
  const kpi = (review.kpi_snapshot ?? {}) as Record<string, unknown>;
  const isDraft = review.status === "draft";

  return (
    <PrintReportShell
      orientation="portrait"
      title="تقرير تقييم الأداء الدوري"
      subtitle={`${review.reviewee_name} — ${ROLE_LABELS_AR[review.reviewee_role]}`}
      backHref="/team/reviews"
      generatedAtIso={new Date().toISOString()}
      meta={[
        {
          label: "نوع الفترة",
          value: review.period_type === "quarter" ? "ربع سنوي" : "شهري",
        },
        {
          label: "الفترة",
          value: `${review.period_start} — ${review.period_end}`,
        },
        { label: "المُقيّم", value: review.reviewer_name },
        {
          label: "الحالة",
          value: isDraft ? "مسودة (DRAFT)" : "منشور ومجمّد",
        },
      ]}
      signatures={[
        { roleLabel: "الموظف", nameHint: review.reviewee_name },
        { roleLabel: "المُقيّم / المدير المباشر", nameHint: review.reviewer_name },
        { roleLabel: "الموارد البشرية (HR)" },
      ]}
    >
      <div className="relative space-y-6 text-slate-900">
        {isDraft ? (
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center opacity-15 print:fixed"
          >
            <span className="rotate-[-30deg] text-8xl font-black tracking-widest text-slate-700">
              DRAFT
            </span>
          </div>
        ) : null}

        {/* Zero-SAR Operational KPIs */}
        <section className="print-avoid-break">
          <h2 className="mb-2 border-b border-slate-300 pb-1 text-sm font-bold text-slate-900">
            مؤشرات الأداء التشغيلية (KPI Snapshot — بدون بيانات مالية)
          </h2>
          <table className="w-full border-collapse border border-slate-300 text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-900">
                <th className="border border-slate-300 px-3 py-2 text-start font-semibold">
                  المؤشر
                </th>
                <th className="border border-slate-300 px-3 py-2 text-center font-semibold">
                  القيمة
                </th>
                <th className="border border-slate-300 px-3 py-2 text-start font-semibold">
                  ملاحظات
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="border border-slate-300 px-3 py-2 font-medium">
                  نسبة الإنجاز في الوقت المحدد
                </td>
                <td className="border border-slate-300 px-3 py-2 text-center font-bold tabular-nums">
                  {fmtPct(kpi.onTimeCompletionPct)}
                </td>
                <td className="border border-slate-300 px-3 py-2 tabular-nums">
                  {fmtNum(kpi.onTimeNumerator)} / {fmtNum(kpi.onTimeDenominator)}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-300 px-3 py-2 font-medium">
                  عدد المهام المتأخرة
                </td>
                <td className="border border-slate-300 px-3 py-2 text-center font-bold tabular-nums">
                  {fmtNum(kpi.overdueCount)}
                </td>
                <td className="border border-slate-300 px-3 py-2">—</td>
              </tr>
              <tr>
                <td className="border border-slate-300 px-3 py-2 font-medium">
                  المهام المفتوحة عالية/حرجة الأولوية
                </td>
                <td className="border border-slate-300 px-3 py-2 text-center font-bold tabular-nums">
                  {fmtNum(kpi.openHighPriorityCount)}
                </td>
                <td className="border border-slate-300 px-3 py-2">—</td>
              </tr>
              <tr>
                <td className="border border-slate-300 px-3 py-2 font-medium">
                  انتظام رفع يوميات الموقع
                </td>
                <td className="border border-slate-300 px-3 py-2 text-center font-bold tabular-nums">
                  {fmtPct(kpi.dailyLogRegularityPct)}
                </td>
                <td className="border border-slate-300 px-3 py-2 text-slate-600">
                  مهندسو الموقع فقط
                </td>
              </tr>
              <tr>
                <td className="border border-slate-300 px-3 py-2 font-medium">
                  استغلال العمالة الدائمة (Staff Utilization)
                </td>
                <td className="border border-slate-300 px-3 py-2 text-center font-bold">
                  —
                </td>
                <td className="border border-slate-300 px-3 py-2 text-slate-600">
                  N/A (لا يوجد ربط بين workers و user_profiles)
                </td>
              </tr>
            </tbody>
          </table>
        </section>

        {/* Rating */}
        <section className="print-avoid-break rounded-lg border border-slate-300 bg-slate-50 p-4">
          <p className="text-xs font-semibold text-slate-600">
            التقييم العام (من 5)
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
            {review.rating !== null ? `${review.rating} / 5` : "—"}
          </p>
        </section>

        {/* Qualitative Notes */}
        <section className="print-avoid-break space-y-4">
          <div>
            <h3 className="mb-1 text-xs font-bold text-slate-900">
              نقاط القوة والإنجازات
            </h3>
            <div className="min-h-[64px] whitespace-pre-wrap rounded-lg border border-slate-300 p-3 text-xs leading-relaxed text-slate-800">
              {review.strengths || "—"}
            </div>
          </div>
          <div>
            <h3 className="mb-1 text-xs font-bold text-slate-900">
              فرص التحسين والتطوير
            </h3>
            <div className="min-h-[64px] whitespace-pre-wrap rounded-lg border border-slate-300 p-3 text-xs leading-relaxed text-slate-800">
              {review.improvement_notes || "—"}
            </div>
          </div>
        </section>
      </div>
    </PrintReportShell>
  );
}
