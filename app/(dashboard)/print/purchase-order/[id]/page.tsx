import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { PrintReportShell } from "@/components/PrintReportShell";
import { requirePermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import {
  formatPrintDate,
  formatPrintNumber,
  formatPrintSAR,
} from "@/lib/print-format";
import {
  getCostCategoryLabel,
  getPoStatusLabel,
  getVatModeLabel,
  type PurchaseOrderLineRow,
  type PurchaseOrderRow,
} from "@/lib/procurement-3way";
import { getPurchaseOrderPrintWatermark } from "@/lib/subcontractor-ledger";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function PrintPurchaseOrderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  await requirePermission("print:purchase_order", {
    nextPath: `/print/purchase-order/${id}`,
  });

  if (!isValidUuid(id)) {
    notFound();
  }

  const cookieStore = await cookies();
  const locale: Locale =
    cookieStore.get("coc-locale")?.value === "en" ? "en" : "ar";
  const isEn = locale === "en";
  const supabase = await createSupabaseServerClient();

  const [poRes, linesRes] = await Promise.all([
    supabase.from("purchase_orders").select("*").eq("id", id).maybeSingle(),
    supabase
      .from("purchase_order_lines")
      .select("*")
      .eq("po_id", id)
      .order("created_at", { ascending: true }),
  ]);

  if (poRes.error || !poRes.data) {
    notFound();
  }

  const po = poRes.data as PurchaseOrderRow;
  const lines = (linesRes.data ?? []) as PurchaseOrderLineRow[];

  const { data: proj } = await supabase
    .from("projects")
    .select("project_code, name")
    .eq("id", po.project_id)
    .maybeSingle();

  const projectLabel = proj
    ? `${proj.project_code} — ${proj.name}`
    : po.project_id;

  const watermark = getPurchaseOrderPrintWatermark(po.status, locale);

  return (
    <PrintReportShell
      orientation="portrait"
      title={isEn ? "Purchase Order" : "أمر شراء رسمي"}
      subtitle={`${po.po_number} — ${projectLabel}`}
      backHref={`/procurement/purchase-orders/${po.id}`}
      generatedAtIso={new Date().toISOString()}
      locale={locale}
      watermark={watermark}
      meta={[
        {
          label: isEn ? "PO Number" : "رقم أمر الشراء",
          value: po.po_number,
        },
        {
          label: isEn ? "Status" : "الحالة",
          value: getPoStatusLabel(po.status, locale),
        },
        {
          label: isEn ? "Supplier" : "المورّد",
          value: po.supplier_name,
        },
        {
          label: isEn ? "Supplier VAT No." : "الرقم الضريبي للمورّد",
          value: po.supplier_vat_no ?? "—",
        },
        {
          label: isEn ? "Project" : "المشروع",
          value: projectLabel,
        },
        {
          label: isEn ? "VAT Mode" : "وضع الضريبة",
          value: getVatModeLabel(po.vat_mode, locale),
        },
        {
          label: isEn ? "Created Date" : "تاريخ الإنشاء",
          value: formatPrintDate(po.created_at, locale),
        },
        {
          label: isEn ? "Approved Date" : "تاريخ الاعتماد",
          value: formatPrintDate(po.approved_at, locale),
        },
      ]}
      signatures={[
        { roleLabel: isEn ? "Procurement Officer" : "مسؤول المشتريات" },
        { roleLabel: isEn ? "Project Manager" : "مدير المشروع" },
        { roleLabel: isEn ? "Finance / Approval" : "المالية / الاعتماد" },
      ]}
    >
      {/* Stored PO Lines (reads values stored at approval verbatim; never recalculates) */}
      <section>
        <h2 className="mb-2 border-b border-slate-300 pb-1 text-sm font-bold text-slate-900">
          {isEn ? "Order Line Items" : "بنود أمر الشراء"}
        </h2>
        <table className="w-full border-collapse border border-slate-300 text-xs">
          <thead>
            <tr className="bg-slate-100 text-slate-900">
              <th className="border border-slate-300 px-2.5 py-2 text-center font-semibold">
                #
              </th>
              <th className="border border-slate-300 px-2.5 py-2 text-start font-semibold">
                {isEn ? "Description" : "الوصف"}
              </th>
              <th className="border border-slate-300 px-2.5 py-2 text-start font-semibold">
                {isEn ? "Category" : "التصنيف"}
              </th>
              <th className="border border-slate-300 px-2.5 py-2 text-center font-semibold">
                {isEn ? "Unit" : "الوحدة"}
              </th>
              <th className="border border-slate-300 px-2.5 py-2 text-end font-semibold">
                {isEn ? "Qty" : "الكمية"}
              </th>
              <th className="border border-slate-300 px-2.5 py-2 text-end font-semibold">
                {isEn ? "Unit Price" : "سعر الوحدة"}
              </th>
              <th className="border border-slate-300 px-2.5 py-2 text-end font-semibold">
                {isEn ? "Line Total (SAR)" : "الإجمالي (ر.س)"}
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => (
              <tr key={line.id}>
                <td className="border border-slate-300 px-2.5 py-2 text-center tabular-nums">
                  {index + 1}
                </td>
                <td className="border border-slate-300 px-2.5 py-2">
                  {line.description}
                </td>
                <td className="border border-slate-300 px-2.5 py-2">
                  {getCostCategoryLabel(line.cost_category, locale)}
                </td>
                <td className="border border-slate-300 px-2.5 py-2 text-center">
                  {line.unit}
                </td>
                <td className="border border-slate-300 px-2.5 py-2 text-end tabular-nums">
                  {formatPrintNumber(line.ordered_qty, 4)}
                </td>
                <td className="border border-slate-300 px-2.5 py-2 text-end tabular-nums">
                  {formatPrintSAR(line.unit_price_sar, locale)}
                </td>
                <td className="border border-slate-300 px-2.5 py-2 text-end font-semibold tabular-nums">
                  {formatPrintSAR(line.line_total_sar, locale)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* Stored Financial Summary (verbatim from purchase_orders) */}
      <section className="print-avoid-break flex justify-end">
        <div className="w-full max-w-xs rounded-lg border border-slate-300 bg-slate-50 p-3 text-xs">
          <div className="flex items-center justify-between py-1">
            <span className="text-slate-600">
              {isEn ? "Subtotal (Excl. VAT)" : "المجموع قبل الضريبة"}
            </span>
            <span className="font-semibold tabular-nums">
              {formatPrintSAR(po.subtotal_sar, locale)}
            </span>
          </div>
          <div className="flex items-center justify-between border-t border-slate-200 py-1">
            <span className="text-slate-600">
              {isEn ? "VAT" : "ضريبة القيمة المضافة"}
            </span>
            <span className="font-semibold tabular-nums">
              {formatPrintSAR(po.vat_sar, locale)}
            </span>
          </div>
          <div className="flex items-center justify-between border-t-2 border-slate-900 pt-2 text-sm font-extrabold">
            <span>{isEn ? "Total (SAR)" : "الإجمالي النهائي"}</span>
            <span className="tabular-nums">
              {formatPrintSAR(po.total_sar, locale)}
            </span>
          </div>
        </div>
      </section>

      {po.notes ? (
        <section className="print-avoid-break rounded-lg border border-slate-300 p-3 text-xs">
          <p className="font-bold text-slate-800">
            {isEn ? "Notes & Terms" : "ملاحظات وشروط"}
          </p>
          <p className="mt-1 whitespace-pre-wrap text-slate-700">{po.notes}</p>
        </section>
      ) : null}
    </PrintReportShell>
  );
}
