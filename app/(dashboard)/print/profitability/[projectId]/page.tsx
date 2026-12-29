import { notFound } from "next/navigation";
import { PrintReportShell } from "@/components/PrintReportShell";
import { requirePermission } from "@/lib/auth";
import { getProjectControlDetail } from "@/lib/data";
import { tPrint } from "@/lib/i18n";
import { getProjectP6Schedule } from "@/lib/p6-data";
import {
  formatPrintDate,
  formatPrintIndex,
  formatPrintNumber,
  formatPrintSAR,
  safeEacDisplay,
  type CashflowDeficitSlot,
  type WhatIfStressTestSlot,
} from "@/lib/print-format";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function ProfitabilityPrintPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;

  const user = await requirePermission("projects:read", {
    nextPath: `/print/profitability/${projectId}`,
  });
  await requirePermission("financial:read", {
    nextPath: `/print/profitability/${projectId}`,
  });

  // Strict privacy: cashflow data is ONLY permitted for admin, pm, finance (never fetched for tech_office)
  const canViewCashflow =
    user.role === "admin" || user.role === "pm" || user.role === "finance";

  const [detailRes, p6Res] = await Promise.all([
    getProjectControlDetail(user, projectId),
    getProjectP6Schedule(user, projectId),
  ]);

  if (detailRes.notFound || !detailRes.project) {
    notFound();
  }

  const { project, subprojects } = detailRes;
  const isParentRollup = !project.is_subproject && subprojects.length > 0;

  // Approved Variation Orders sum (read-only)
  const supabase = await createSupabaseServerClient();
  const { data: coRows } = await supabase
    .from("change_orders")
    .select("status, co_number, description, schedule_impact_days")
    .eq("project_id", projectId)
    .eq("status", "approved");

  const approvedVoCount = (coRows ?? []).length;

  const eac = project.eac ?? safeEacDisplay(project.total_budget_bac, project.cpi);

  // Clean typed slots awaiting future Optimization Engine (`lib/or-engine.ts`)
  const whatIfSlot: WhatIfStressTestSlot = {
    scenarioLabel: "+10% مواد / -20% إنتاجية",
    stressedProfitSar: null,
    stressedMarginPct: null,
    materialDeltaPct: 10,
    productivityDeltaPct: -20,
  };

  const cashflowSlot: CashflowDeficitSlot | null = canViewCashflow
    ? {
        peakDeficitSar: null,
        peakDeficitMonth: null,
        basisLabel: "إجمالي شامل الضريبة (Gross)",
      }
    : null;

  // Top critical activities when .xer active
  const topCriticalActivities = p6Res.activeBatch
    ? [...p6Res.activities]
        .filter((a) => a.is_critical)
        .sort((a, b) => {
          const tfA = a.total_float_hr_cnt ?? Number.POSITIVE_INFINITY;
          const tfB = b.total_float_hr_cnt ?? Number.POSITIVE_INFINITY;
          if (tfA !== tfB) return tfA - tfB;
          const startA = a.target_start_date ?? a.early_start_date ?? "9999-12-31";
          const startB = b.target_start_date ?? b.early_start_date ?? "9999-12-31";
          if (startA !== startB) return startA.localeCompare(startB);
          return a.task_code.localeCompare(b.task_code);
        })
        .slice(0, 5)
    : [];

  return (
    <PrintReportShell
      orientation="portrait"
      title={tPrint("print_profitability", "ar")}
      subtitle={`${project.name} (${project.project_code})`}
      backHref={`/projects/${projectId}`}
      generatedAtIso={new Date().toISOString()}
      meta={[
        {
          label: "نطاق التقرير",
          value: isParentRollup
            ? tPrint("scope_parent_rollup", "ar")
            : tPrint("scope_single_project", "ar"),
        },
        { label: "أساس الضريبة", value: tPrint("vat_basis_net", "ar") },
        { label: "أوامر التغيير المعتمدة", value: String(approvedVoCount) },
        {
          label: "تاريخ بيانات الجدول",
          value: p6Res.activeBatch?.data_date
            ? formatPrintDate(p6Res.activeBatch.data_date, "ar")
            : "—",
        },
      ]}
      signatures={[
        { roleLabel: "المكتب الفني / مراقبة التكاليف", nameHint: "Cost Control" },
        { roleLabel: "الإدارة المالية", nameHint: "Finance" },
        { roleLabel: "مدير المشروع", nameHint: "Project Manager" },
      ]}
    >
      {/* Core EVM Metrics */}
      <section className="print-avoid-break space-y-2">
        <h2 className="border-b border-slate-900 pb-1 text-xs font-extrabold">
          مؤشرات القيمة المكتسبة والتكاليف (EVM Summary)
        </h2>
        <div className="grid grid-cols-4 gap-2 text-center text-[11px]">
          <div className="rounded border border-slate-300 p-2">
            <p className="text-[10px] text-slate-500">قيمة العقد (شامل VOs)</p>
            <p className="mt-0.5 font-bold tabular-nums">
              {formatPrintSAR(project.total_contract_value, "ar")}
            </p>
          </div>
          <div className="rounded border border-slate-300 p-2">
            <p className="text-[10px] text-slate-500">الميزانية المعتمدة (BAC)</p>
            <p className="mt-0.5 font-bold tabular-nums">
              {formatPrintSAR(project.total_budget_bac, "ar")}
            </p>
          </div>
          <div className="rounded border border-slate-300 p-2">
            <p className="text-[10px] text-slate-500">القيمة المكتسبة (EV)</p>
            <p className="mt-0.5 font-bold tabular-nums">
              {formatPrintSAR(project.total_ev, "ar")}
            </p>
          </div>
          <div className="rounded border border-slate-300 p-2">
            <p className="text-[10px] text-slate-500">التكلفة الفعلية (AC)</p>
            <p className="mt-0.5 font-bold tabular-nums">
              {formatPrintSAR(project.total_ac, "ar")}
            </p>
          </div>
          <div className="rounded border border-slate-300 p-2">
            <p className="text-[10px] text-slate-500">مؤشر التكلفة (CPI)</p>
            <p className="mt-0.5 font-bold tabular-nums">
              {formatPrintIndex(project.cpi)}
            </p>
          </div>
          <div className="rounded border border-slate-300 p-2">
            <p className="text-[10px] text-slate-500">مؤشر الجدول (SPI)</p>
            <p className="mt-0.5 font-bold tabular-nums">
              {formatPrintIndex(project.spi)}
            </p>
          </div>
          <div className="rounded border border-slate-300 p-2 col-span-2">
            <p className="text-[10px] text-slate-500">التكلفة المتوقعة عند الإتمام (EAC = BAC ÷ CPI)</p>
            <p className="mt-0.5 font-bold tabular-nums">
              {formatPrintSAR(eac, "ar")}
            </p>
          </div>
        </div>
      </section>

      {/* What-If Stress Test Slot */}
      <section className="print-avoid-break space-y-2">
        <h2 className="border-b border-slate-900 pb-1 text-xs font-extrabold">
          اختبار الحساسية (What-If Stress Test)
        </h2>
        <div className="rounded border border-slate-300 bg-slate-50 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">
              السيناريو: {whatIfSlot.scenarioLabel}
            </span>
            <span className="font-bold tabular-nums">
              {whatIfSlot.stressedProfitSar !== null
                ? formatPrintSAR(whatIfSlot.stressedProfitSar, "ar")
                : "— / N/A"}
            </span>
          </div>
          {whatIfSlot.stressedProfitSar === null ? (
            <p className="mt-1 text-[10px] text-slate-600">
              {tPrint("pending_or_engine", "ar")}
            </p>
          ) : null}
        </div>
      </section>

      {/* Peak Cashflow Deficit Slot — OMITTED COMPLETELY for tech_office */}
      {cashflowSlot !== null ? (
        <section className="print-avoid-break space-y-2">
          <h2 className="border-b border-slate-900 pb-1 text-xs font-extrabold">
            ذروة العجز النقدي (Peak Cashflow Deficit)
          </h2>
          <div className="rounded border border-slate-300 bg-slate-50 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {cashflowSlot.basisLabel} — الشهر:{" "}
                {cashflowSlot.peakDeficitMonth ?? "—"}
              </span>
              <span className="font-bold tabular-nums">
                {cashflowSlot.peakDeficitSar !== null
                  ? formatPrintSAR(cashflowSlot.peakDeficitSar, "ar")
                  : "— / N/A"}
              </span>
            </div>
            {cashflowSlot.peakDeficitSar === null ? (
              <p className="mt-1 text-[10px] text-slate-600">
                {tPrint("pending_or_engine", "ar")}
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Top Critical Activities (if .xer active) */}
      <section className="print-avoid-break space-y-2">
        <h2 className="border-b border-slate-900 pb-1 text-xs font-extrabold">
          أبرز الأنشطة الحرجة (Top Critical Activities)
        </h2>
        {topCriticalActivities.length === 0 ? (
          <p className="rounded border border-slate-200 p-3 text-[11px] text-slate-500">
            لا توجد أنشطة حرجة من ملف Primavera P6 (.xer) نشط لهذا المشروع.
          </p>
        ) : (
          <table className="w-full border-collapse text-start text-[10px]">
            <thead>
              <tr className="border-y border-slate-900 bg-slate-100 font-bold">
                <th className="border border-slate-300 px-2 py-1">الكود</th>
                <th className="border border-slate-300 px-2 py-1">النشاط</th>
                <th className="border border-slate-300 px-2 py-1">البداية المخططة</th>
                <th className="border border-slate-300 px-2 py-1">النهاية المخططة</th>
                <th className="border border-slate-300 px-2 py-1">الفائض (يوم)</th>
              </tr>
            </thead>
            <tbody>
              {topCriticalActivities.map((act) => (
                <tr key={act.id} className="font-semibold">
                  <td className="border border-slate-300 px-2 py-1 tabular-nums">
                    {act.task_code}
                  </td>
                  <td className="border border-slate-300 px-2 py-1">
                    {act.task_name}
                  </td>
                  <td className="border border-slate-300 px-2 py-1 tabular-nums">
                    {formatPrintDate(act.target_start_date ?? act.early_start_date, "ar")}
                  </td>
                  <td className="border border-slate-300 px-2 py-1 tabular-nums">
                    {formatPrintDate(act.target_end_date ?? act.early_end_date, "ar")}
                  </td>
                  <td className="border border-slate-300 px-2 py-1 text-end tabular-nums">
                    {formatPrintNumber(act.total_float_work_days)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </PrintReportShell>
  );
}
