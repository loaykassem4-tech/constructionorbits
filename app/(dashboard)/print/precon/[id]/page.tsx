import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { PrintReportShell } from "@/components/PrintReportShell";
import { requirePermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import {
  getPreconAssumptionTypeLabel,
  getPreconCostTypeLabel,
  getPreconFinishTierLabel,
  getPreconPrintWatermark,
  getPreconStatusLabel,
  type PreconAssumptionRow,
  type PreconCostItemRow,
  type PreconMethodStatementRow,
  type PreconStudyRow,
} from "@/lib/precon-types";
import { formatPrintDate, formatPrintSAR } from "@/lib/print-format";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function PrintPreconStudyPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  await requirePermission("precon:read", { nextPath: `/print/precon/${id}` });
  if (!isValidUuid(id)) notFound();

  const cookieStore = await cookies();
  const uiLocale: Locale =
    cookieStore.get("coc-locale")?.value === "en" ? "en" : "ar";

  const supabase = await createSupabaseServerClient();
  const { data: studyData, error } = await supabase
    .from("precon_studies")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error || !studyData) notFound();
  const study = studyData as PreconStudyRow;

  const locale: Locale =
    study.output_language === "en"
      ? "en"
      : study.output_language === "ar"
        ? "ar"
        : uiLocale;
  const isEn = locale === "en";
  const isBilingual = study.output_language === "bilingual";

  const [assumpRes, costRes, msRes] = await Promise.all([
    supabase
      .from("precon_assumptions_log")
      .select("*")
      .eq("study_id", id)
      .order("created_at", { ascending: true }),
    supabase
      .from("precon_cost_items")
      .select("*")
      .eq("study_id", id)
      .order("sort_order", { ascending: true }),
    supabase
      .from("precon_method_statements")
      .select("*")
      .eq("study_id", id)
      .order("created_at", { ascending: true }),
  ]);

  const assumptions = (assumpRes.data ?? []) as PreconAssumptionRow[];
  const costItems = (costRes.data ?? []) as PreconCostItemRow[];
  const methodStatements = (msRes.data ?? []) as PreconMethodStatementRow[];
  const watermark = getPreconPrintWatermark(study.status, locale);

  return (
    <PrintReportShell
      orientation="portrait"
      title={
        isBilingual
          ? "دراسة ما قبل التنفيذ / Pre-Construction Study"
          : isEn
            ? "Pre-Construction Study"
            : "دراسة ما قبل التنفيذ"
      }
      subtitle={`${study.study_code} — ${study.project_name}`}
      backHref={`/precon/${study.id}`}
      generatedAtIso={new Date().toISOString()}
      locale={locale}
      watermark={watermark}
      meta={[
        { label: isEn ? "Status" : "الحالة", value: getPreconStatusLabel(study.status, locale) },
        { label: isEn ? "Client" : "العميل", value: study.client_name ?? "—" },
        { label: isEn ? "Location" : "الموقع", value: study.location ?? "—" },
        { label: isEn ? "Valid Until" : "صلاحية العرض", value: formatPrintDate(study.valid_until, locale) },
        { label: isEn ? "Floors" : "الطوابق", value: study.floors !== null ? String(study.floors) : "—" },
        { label: isEn ? "Area (sqm)" : "المساحة (م²)", value: study.approx_area_sqm !== null ? String(study.approx_area_sqm) : "—" },
        { label: isEn ? "Finish Tier" : "التشطيب", value: getPreconFinishTierLabel(study.finish_tier, locale) },
        { label: isEn ? "Revision" : "الإصدار", value: `Rev.${study.revision_no}` },
      ]}
      signatures={[
        { roleLabel: isEn ? "Technical Office" : "المكتب الفني" },
        { roleLabel: isEn ? "Project Manager" : "مدير المشروع" },
        { roleLabel: isEn ? "Client / Executive" : "العميل / الإدارة العليا" },
      ]}
    >
      {/* Pricing Summary */}
      <section className="print-avoid-break">
        <h2 className="mb-2 border-b border-slate-300 pb-1 text-sm font-bold text-slate-900">
          {isEn ? "Executive Pricing Summary (SAR)" : "الملخص المالي للتسعير (ر.س)"}
        </h2>
        <table className="w-full border-collapse border border-slate-300 text-xs">
          <tbody>
            <tr><td className="border border-slate-300 px-3 py-1.5">{isEn ? "Direct Cost (D)" : "التكلفة المباشرة (D)"}</td><td className="border border-slate-300 px-3 py-1.5 text-end font-semibold tabular-nums">{formatPrintSAR(study.direct_cost_sar, locale)}</td></tr>
            <tr><td className="border border-slate-300 px-3 py-1.5">{isEn ? `Contingency (${study.contingency_pct}%)` : `الاحتياطي (${study.contingency_pct}%)`}</td><td className="border border-slate-300 px-3 py-1.5 text-end tabular-nums">{formatPrintSAR(study.contingency_sar, locale)}</td></tr>
            <tr><td className="border border-slate-300 px-3 py-1.5">{isEn ? `Overhead (${study.overhead_pct}%)` : `المصاريف غير المباشرة (${study.overhead_pct}%)`}</td><td className="border border-slate-300 px-3 py-1.5 text-end tabular-nums">{formatPrintSAR(study.overhead_sar, locale)}</td></tr>
            <tr><td className="border border-slate-300 px-3 py-1.5">{isEn ? `Profit (${study.profit_pct}%)` : `هامش الربح (${study.profit_pct}%)`}</td><td className="border border-slate-300 px-3 py-1.5 text-end tabular-nums">{formatPrintSAR(study.profit_sar, locale)}</td></tr>
            <tr className="bg-slate-50 font-bold"><td className="border border-slate-300 px-3 py-1.5">{isEn ? "Subtotal (Excl. VAT)" : "الإجمالي قبل الضريبة"}</td><td className="border border-slate-300 px-3 py-1.5 text-end tabular-nums">{formatPrintSAR(study.subtotal_sar, locale)}</td></tr>
            <tr><td className="border border-slate-300 px-3 py-1.5">{isEn ? `VAT (${study.vat_pct}%)` : `ضريبة القيمة المضافة (${study.vat_pct}%)`}</td><td className="border border-slate-300 px-3 py-1.5 text-end tabular-nums">{formatPrintSAR(study.vat_sar, locale)}</td></tr>
            <tr className="bg-slate-100 text-sm font-extrabold"><td className="border border-slate-300 px-3 py-2">{isEn ? "Total (Incl. VAT)" : "الإجمالي شامل الضريبة"}</td><td className="border border-slate-300 px-3 py-2 text-end tabular-nums">{formatPrintSAR(study.total_sar, locale)}</td></tr>
          </tbody>
        </table>
      </section>

      {/* Cost Breakdown */}
      {costItems.length > 0 ? (
        <section>
          <h2 className="mb-2 border-b border-slate-300 pb-1 text-sm font-bold text-slate-900">
            {isEn ? "Cost Breakdown" : "تفاصيل بنود التكلفة"}
          </h2>
          <table className="w-full border-collapse border border-slate-300 text-[11px]">
            <thead>
              <tr className="bg-slate-100">
                <th className="border border-slate-300 px-2 py-1 text-start">{isEn ? "Type" : "النوع"}</th>
                <th className="border border-slate-300 px-2 py-1 text-start">{isEn ? "Description" : "الوصف"}</th>
                <th className="border border-slate-300 px-2 py-1 text-end">{isEn ? "Qty" : "الكمية"}</th>
                <th className="border border-slate-300 px-2 py-1 text-end">{isEn ? "Unit Cost" : "تكلفة الوحدة"}</th>
                <th className="border border-slate-300 px-2 py-1 text-end">{isEn ? "Total" : "الإجمالي"}</th>
              </tr>
            </thead>
            <tbody>
              {costItems.map((ci) => (
                <tr key={ci.id}>
                  <td className="border border-slate-300 px-2 py-1">{getPreconCostTypeLabel(ci.cost_type, locale)}</td>
                  <td className="border border-slate-300 px-2 py-1">{ci.description}</td>
                  <td className="border border-slate-300 px-2 py-1 text-end tabular-nums">{ci.qty} {ci.unit}</td>
                  <td className="border border-slate-300 px-2 py-1 text-end tabular-nums">{formatPrintSAR(ci.unit_cost_sar, locale)}</td>
                  <td className="border border-slate-300 px-2 py-1 text-end font-semibold tabular-nums">{formatPrintSAR(ci.line_total_sar, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {/* Assumptions & Risks */}
      {assumptions.length > 0 ? (
        <section className="print-avoid-break">
          <h2 className="mb-2 border-b border-slate-300 pb-1 text-sm font-bold text-slate-900">
            {isEn ? "Assumptions, Limitations & Risks" : "الافتراضات والقيود والمخاطر"}
          </h2>
          <ul className="space-y-1.5 text-xs">
            {assumptions.map((a) => (
              <li key={a.id} className="rounded border border-slate-200 px-3 py-1.5">
                <strong className="me-1">[{getPreconAssumptionTypeLabel(a.entry_type, locale)}]</strong>
                {a.description}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Method Statements */}
      {methodStatements.length > 0 ? (
        <section className="space-y-3">
          <h2 className="border-b border-slate-300 pb-1 text-sm font-bold text-slate-900">
            {isEn ? "Method Statements" : "طرق تنفيذ الأعمال"}
          </h2>
          {methodStatements.map((ms) => (
            <div key={ms.id} className="print-avoid-break rounded border border-slate-300 p-3 text-xs">
              <p className="font-bold text-slate-900">
                {ms.trade} — {isEn && ms.title_en ? ms.title_en : ms.title_ar} ({ms.status.toUpperCase()})
              </p>
              {(isBilingual || !isEn) ? (
                <p className="mt-1 whitespace-pre-wrap text-slate-800">{ms.content_ar}</p>
              ) : null}
              {(isBilingual || isEn) && ms.content_en ? (
                <p className="mt-1 whitespace-pre-wrap text-slate-700" dir="ltr">{ms.content_en}</p>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}
    </PrintReportShell>
  );
}
