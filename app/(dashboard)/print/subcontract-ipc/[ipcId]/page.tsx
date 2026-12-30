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
import { getSubcontractIpcPrintWatermark } from "@/lib/subcontractor-ledger";
import {
  getDeductionTypeLabel,
  getSubcontractIpcStatusLabel,
  type SubcontractorContractLineRow,
  type SubcontractorContractRow,
  type SubcontractorIpcDeductionRow,
  type SubcontractorIpcLineRow,
  type SubcontractorIpcRow,
} from "@/lib/subcontracts";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function PrintSubcontractIpcPage({
  params,
}: {
  params: Promise<{ ipcId: string }>;
}) {
  const { ipcId } = await params;
  await requirePermission("print:subcontract_ipc", {
    nextPath: `/print/subcontract-ipc/${ipcId}`,
  });

  if (!isValidUuid(ipcId)) {
    notFound();
  }

  const cookieStore = await cookies();
  const locale: Locale =
    cookieStore.get("coc-locale")?.value === "en" ? "en" : "ar";
  const isEn = locale === "en";
  const supabase = await createSupabaseServerClient();

  const { data: ipcData, error: ipcErr } = await supabase
    .from("subcontractor_ipcs")
    .select("*")
    .eq("id", ipcId)
    .maybeSingle();

  if (ipcErr || !ipcData) {
    notFound();
  }

  const ipc = ipcData as SubcontractorIpcRow;

  const [contractRes, ipcLinesRes, contractLinesRes, dedRes, voRes, projRes] =
    await Promise.all([
      supabase
        .from("subcontractor_contracts")
        .select("*")
        .eq("id", ipc.contract_id)
        .maybeSingle(),
      supabase
        .from("subcontractor_ipc_lines")
        .select("*")
        .eq("ipc_id", ipc.id)
        .order("created_at", { ascending: true }),
      supabase
        .from("subcontractor_contract_lines")
        .select("*")
        .eq("contract_id", ipc.contract_id),
      supabase
        .from("subcontractor_ipc_deductions")
        .select("*")
        .eq("ipc_id", ipc.id)
        .order("created_at", { ascending: true }),
      supabase
        .from("subcontract_variations")
        .select("amount_sar")
        .eq("contract_id", ipc.contract_id)
        .eq("status", "approved"),
      supabase
        .from("projects")
        .select("project_code, name")
        .eq("id", ipc.project_id)
        .maybeSingle(),
    ]);

  if (contractRes.error || !contractRes.data) {
    notFound();
  }

  const contract = contractRes.data as SubcontractorContractRow;
  const ipcLines = (ipcLinesRes.data ?? []) as SubcontractorIpcLineRow[];
  const contractLines = (contractLinesRes.data ??
    []) as SubcontractorContractLineRow[];
  const deductions = (dedRes.data ?? []) as SubcontractorIpcDeductionRow[];
  const approvedVosSar = (
    (voRes.data ?? []) as Array<{ amount_sar: number }>
  ).reduce((sum, v) => sum + Number(v.amount_sar ?? 0), 0);

  const clMap = new Map(contractLines.map((l) => [l.id, l]));
  const projectLabel = projRes.data
    ? `${projRes.data.project_code} — ${projRes.data.name}`
    : ipc.project_id;

  const watermark = getSubcontractIpcPrintWatermark(ipc.status, locale);
  const revisedContractValue =
    Number(contract.contract_value_sar) + approvedVosSar;

  return (
    <PrintReportShell
      orientation="portrait"
      title={
        isEn
          ? `Subcontractor Interim Payment Certificate #${ipc.ipc_number}`
          : `مستخلص مقاول باطن رقم #${ipc.ipc_number}`
      }
      subtitle={`${contract.contract_no} — ${contract.subcontractor_name}`}
      backHref={`/subcontracts/${contract.id}/ipcs/${ipc.id}`}
      generatedAtIso={new Date().toISOString()}
      locale={locale}
      watermark={watermark}
      meta={[
        {
          label: isEn ? "Project" : "المشروع",
          value: projectLabel,
        },
        {
          label: isEn ? "Contract No." : "رقم العقد",
          value: contract.contract_no,
        },
        {
          label: isEn ? "Subcontractor" : "مقاول الباطن",
          value: contract.subcontractor_name,
        },
        {
          label: isEn ? "VAT Number" : "الرقم الضريبي",
          value: contract.subcontractor_vat_no ?? "—",
        },
        {
          label: isEn ? "Period" : "الفترة",
          value: `${formatPrintDate(ipc.period_from, locale)} — ${formatPrintDate(ipc.period_to, locale)}`,
        },
        {
          label: isEn ? "Status" : "الحالة",
          value: getSubcontractIpcStatusLabel(ipc.status, locale),
        },
        {
          label: isEn ? "Tax Invoice No." : "رقم الفاتورة الضريبية",
          value: ipc.vendor_tax_invoice_no ?? "—",
        },
        {
          label: isEn ? "Approved Date" : "تاريخ الاعتماد",
          value: formatPrintDate(ipc.approved_at, locale),
        },
      ]}
      signatures={[
        { roleLabel: isEn ? "Technical Office" : "المكتب الفني" },
        { roleLabel: isEn ? "Project Manager" : "مدير المشروع" },
        { roleLabel: isEn ? "Finance" : "الإدارة المالية" },
      ]}
    >
      {/* Contract & Approved VOs Summary */}
      <section className="print-avoid-break grid grid-cols-3 gap-3 rounded-lg border border-slate-300 bg-slate-50 p-3 text-xs">
        <div>
          <p className="text-[10px] font-semibold text-slate-500">
            {isEn ? "Original Contract Value" : "قيمة العقد الأساسية"}
          </p>
          <p className="mt-0.5 text-sm font-bold tabular-nums">
            {formatPrintSAR(contract.contract_value_sar, locale)}
          </p>
        </div>
        <div>
          <p className="text-[10px] font-semibold text-slate-500">
            {isEn ? "Approved Variations (VOs)" : "أوامر التغيير المعتمدة"}
          </p>
          <p className="mt-0.5 text-sm font-bold tabular-nums">
            {formatPrintSAR(approvedVosSar, locale)}
          </p>
        </div>
        <div>
          <p className="text-[10px] font-semibold text-slate-500">
            {isEn ? "Revised Contract Value" : "قيمة العقد المعدّلة"}
          </p>
          <p className="mt-0.5 text-sm font-bold tabular-nums">
            {formatPrintSAR(revisedContractValue, locale)}
          </p>
        </div>
      </section>

      {/* IPC Lines Breakdown (stored verbatim) */}
      <section>
        <h2 className="mb-2 border-b border-slate-300 pb-1 text-sm font-bold text-slate-900">
          {isEn ? "Certified Work Breakdown" : "تفصيل الأعمال المعتمدة"}
        </h2>
        <table className="w-full border-collapse border border-slate-300 text-[11px]">
          <thead>
            <tr className="bg-slate-100 text-slate-900">
              <th className="border border-slate-300 px-2 py-1.5 text-start font-semibold">
                {isEn ? "Item" : "البند"}
              </th>
              <th className="border border-slate-300 px-2 py-1.5 text-center font-semibold">
                {isEn ? "Unit" : "الوحدة"}
              </th>
              <th className="border border-slate-300 px-2 py-1.5 text-end font-semibold">
                {isEn ? "Rate" : "السعر"}
              </th>
              <th className="border border-slate-300 px-2 py-1.5 text-end font-semibold">
                {isEn ? "Prev. Qty" : "كمية سابقة"}
              </th>
              <th className="border border-slate-300 px-2 py-1.5 text-end font-semibold">
                {isEn ? "Curr. Qty" : "كمية حالية"}
              </th>
              <th className="border border-slate-300 px-2 py-1.5 text-end font-semibold">
                {isEn ? "Cum. Qty" : "كمية تراكمية"}
              </th>
              <th className="border border-slate-300 px-2 py-1.5 text-end font-semibold">
                {isEn ? "Current Gross" : "قيمة الحالي"}
              </th>
            </tr>
          </thead>
          <tbody>
            {ipcLines.map((line) => {
              const cl = clMap.get(line.contract_line_id);
              return (
                <tr key={line.id}>
                  <td className="border border-slate-300 px-2 py-1.5">
                    {cl?.description ?? line.contract_line_id}
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5 text-center">
                    {cl?.unit ?? "—"}
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5 text-end tabular-nums">
                    {formatPrintNumber(line.unit_rate_sar, 2)}
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5 text-end tabular-nums">
                    {formatPrintNumber(line.previous_qty, 4)}
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5 text-end tabular-nums">
                    {formatPrintNumber(line.current_qty, 4)}
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5 text-end tabular-nums">
                    {formatPrintNumber(line.cumulative_qty, 4)}
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5 text-end font-semibold tabular-nums">
                    {formatPrintSAR(line.current_gross_sar, locale)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {/* Deductions (if any) */}
      {deductions.length > 0 ? (
        <section className="print-avoid-break">
          <h2 className="mb-2 border-b border-slate-300 pb-1 text-sm font-bold text-slate-900">
            {isEn ? "Deductions" : "الحسومات والخصومات"}
          </h2>
          <table className="w-full border-collapse border border-slate-300 text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-900">
                <th className="border border-slate-300 px-2.5 py-1.5 text-start font-semibold">
                  {isEn ? "Type" : "النوع"}
                </th>
                <th className="border border-slate-300 px-2.5 py-1.5 text-start font-semibold">
                  {isEn ? "Reason" : "السبب"}
                </th>
                <th className="border border-slate-300 px-2.5 py-1.5 text-end font-semibold">
                  {isEn ? "Amount (SAR)" : "المبلغ (ر.س)"}
                </th>
              </tr>
            </thead>
            <tbody>
              {deductions.map((d) => (
                <tr key={d.id}>
                  <td className="border border-slate-300 px-2.5 py-1.5">
                    {getDeductionTypeLabel(d.deduction_type, locale)}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5">
                    {d.reason}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5 text-end font-semibold tabular-nums">
                    {formatPrintSAR(d.amount_sar, locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {/* Stored Financial Summary (verbatim from subcontractor_ipcs; NEVER recalculated) */}
      <section className="print-avoid-break flex justify-end">
        <div className="w-full max-w-sm rounded-lg border border-slate-300 bg-slate-50 p-3 text-xs">
          <div className="flex items-center justify-between py-1">
            <span className="text-slate-600">
              {isEn ? "Previous Certified (Gross)" : "إجمالي المعتمد السابق"}
            </span>
            <span className="font-semibold tabular-nums">
              {formatPrintSAR(ipc.previous_gross_sar, locale)}
            </span>
          </div>
          <div className="flex items-center justify-between border-t border-slate-200 py-1">
            <span className="text-slate-600">
              {isEn ? "Current Certified (Gross)" : "إجمالي الأعمال الحالية"}
            </span>
            <span className="font-semibold tabular-nums">
              {formatPrintSAR(ipc.current_gross_sar, locale)}
            </span>
          </div>
          <div className="flex items-center justify-between border-t border-slate-200 py-1">
            <span className="text-slate-600">
              {isEn ? "Cumulative Certified (Gross)" : "الإجمالي التراكمي للأعمال"}
            </span>
            <span className="font-semibold tabular-nums">
              {formatPrintSAR(ipc.gross_cumulative_sar, locale)}
            </span>
          </div>
          <div className="flex items-center justify-between border-t border-slate-200 py-1 text-red-700">
            <span>
              {isEn
                ? `Advance Recovery (${contract.advance_pct}%)`
                : `استرداد الدفعة المقدمة (${contract.advance_pct}%)`}
            </span>
            <span className="font-semibold tabular-nums">
              -{formatPrintSAR(ipc.advance_recovery_sar, locale)}
            </span>
          </div>
          <div className="flex items-center justify-between border-t border-slate-200 py-1 text-red-700">
            <span>
              {isEn
                ? `Retention Held (${contract.retention_pct}%)`
                : `ضمان الأعمال المحتجز (${contract.retention_pct}%)`}
            </span>
            <span className="font-semibold tabular-nums">
              -{formatPrintSAR(ipc.retention_deduction_sar, locale)}
            </span>
          </div>
          {Number(ipc.price_reductions_sar) > 0 ? (
            <div className="flex items-center justify-between border-t border-slate-200 py-1 text-red-700">
              <span>{isEn ? "Price Reductions" : "تخفيضات الأسعار"}</span>
              <span className="font-semibold tabular-nums">
                -{formatPrintSAR(ipc.price_reductions_sar, locale)}
              </span>
            </div>
          ) : null}
          {Number(ipc.other_deductions_sar) > 0 ? (
            <div className="flex items-center justify-between border-t border-slate-200 py-1 text-red-700">
              <span>{isEn ? "Other Deductions" : "خصومات أخرى"}</span>
              <span className="font-semibold tabular-nums">
                -{formatPrintSAR(ipc.other_deductions_sar, locale)}
              </span>
            </div>
          ) : null}
          <div className="flex items-center justify-between border-t border-slate-200 py-1">
            <span className="text-slate-600">
              {isEn
                ? `VAT (${contract.vat_pct}%)`
                : `ضريبة القيمة المضافة (${contract.vat_pct}%)`}
            </span>
            <span className="font-semibold tabular-nums">
              {formatPrintSAR(ipc.vat_sar, locale)}
            </span>
          </div>
          <div className="flex items-center justify-between border-t-2 border-slate-900 pt-2 text-sm font-extrabold">
            <span>{isEn ? "Net Payable" : "صافي المستحق للصرف"}</span>
            <span className="tabular-nums">
              {formatPrintSAR(ipc.net_payable_sar, locale)}
            </span>
          </div>
        </div>
      </section>
    </PrintReportShell>
  );
}
