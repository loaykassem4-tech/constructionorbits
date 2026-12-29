import { notFound } from "next/navigation";
import { PrintReportShell } from "@/components/PrintReportShell";
import { requirePermission } from "@/lib/auth";
import { tPrint } from "@/lib/i18n";
import {
  formatPrintDate,
  formatPrintSAR,
} from "@/lib/print-format";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { CustodyHolderBalanceRow, CustodyLedgerRow } from "@/lib/types";

export const dynamic = "force-dynamic";

const TX_TYPE_LABELS: Record<CustodyLedgerRow["tx_type"], string> = {
  advance_issued: "صرف عهدة",
  field_expense: "مصروف ميداني",
  payroll_settlement: "سداد كشف أجور (كاش)",
  worker_advance: "صرف سلفة عامل",
  return_to_company: "رد فائض للشركة",
  reimbursement: "تعويض للمشرف",
  reversal: "قيد عكسي",
};

export default async function CustodySettlementPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ holderId: string }>;
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const { holderId } = await params;
  const sp = await searchParams;
  const fromDate = sp.from && /^\d{4}-\d{2}-\d{2}$/.test(sp.from) ? sp.from : null;
  const toDate = sp.to && /^\d{4}-\d{2}-\d{2}$/.test(sp.to) ? sp.to : null;

  // Strictly restricted to admin, pm, finance
  await requirePermission("custodies:read", {
    nextPath: `/print/custody/${holderId}`,
  });

  const supabase = await createSupabaseServerClient();

  const { data: holderData, error: holderError } = await supabase
    .from("v_custody_holder_balances")
    .select("*")
    .eq("custody_holder_id", holderId)
    .maybeSingle();

  if (holderError || !holderData) {
    notFound();
  }

  const holder = holderData as CustodyHolderBalanceRow;

  const { data: ledgerRows } = await supabase
    .from("custody_ledger")
    .select("*")
    .eq("custody_holder_id", holderId)
    .order("tx_date", { ascending: true })
    .order("created_at", { ascending: true });

  const allEntries = (ledgerRows ?? []) as CustodyLedgerRow[];

  // Fetch linked actual_costs net_amount for field expenses (to note net cost vs gross deducted)
  const actualCostIds = Array.from(
    new Set(
      allEntries
        .map((e) => e.actual_cost_id)
        .filter((id): id is string => Boolean(id))
    )
  );

  const costNetMap = new Map<string, { net: number; vat: number }>();
  if (actualCostIds.length > 0) {
    const { data: costs } = await supabase
      .from("actual_costs")
      .select("id, amount, vat_amount")
      .in("id", actualCostIds);
    for (const c of costs ?? []) {
      costNetMap.set(String(c.id), {
        net: Number(c.amount ?? 0),
        vat: Number(c.vat_amount ?? 0),
      });
    }
  }

  let openingBalance = 0;
  const periodEntries: CustodyLedgerRow[] = [];

  for (const entry of allEntries) {
    const signed = entry.direction === "in" ? Number(entry.amount) : -Number(entry.amount);
    if (fromDate && entry.tx_date < fromDate) {
      openingBalance += signed;
      continue;
    }
    if (toDate && entry.tx_date > toDate) {
      continue;
    }
    periodEntries.push(entry);
  }

  let totalIssued = 0;
  let totalSpent = 0;
  let totalReturned = 0;
  let totalReimbursed = 0;
  let runningDelta = 0;

  for (const e of periodEntries) {
    const amt = Number(e.amount);
    if (e.direction === "in") {
      runningDelta += amt;
      if (e.tx_type === "advance_issued") totalIssued += amt;
      if (e.tx_type === "reimbursement") totalReimbursed += amt;
    } else {
      runningDelta -= amt;
      if (
        e.tx_type === "field_expense" ||
        e.tx_type === "payroll_settlement" ||
        e.tx_type === "worker_advance"
      ) {
        totalSpent += amt;
      }
      if (e.tx_type === "return_to_company") totalReturned += amt;
    }
  }

  const closingBalance = openingBalance + runningDelta;
  const isNegative = closingBalance < 0;

  const periodLabel =
    fromDate || toDate
      ? `${fromDate ? formatPrintDate(fromDate, "ar") : "البداية"} ← ${toDate ? formatPrintDate(toDate, "ar") : "اليوم"}`
      : "كامل الفترة";

  return (
    <PrintReportShell
      orientation="portrait"
      title={tPrint("print_custody_settlement", "ar")}
      subtitle={`${holder.full_name} (${holder.holder_code})`}
      backHref="/custodies"
      generatedAtIso={new Date().toISOString()}
      meta={[
        { label: "المشرف / الحامل", value: holder.full_name },
        { label: "كود المشرف", value: holder.holder_code },
        { label: "الفترة", value: periodLabel },
        { label: "المسمى", value: holder.role_title || "—" },
      ]}
      signatures={[
        { roleLabel: "المحاسب", nameHint: "Accountant" },
        { roleLabel: "مدير المشروع", nameHint: "Project Manager" },
        { roleLabel: "حامل العهدة", nameHint: holder.full_name },
      ]}
    >
      {/* Summary Strip */}
      <div className="print-avoid-break grid grid-cols-5 gap-2 text-center text-[11px]">
        <div className="rounded border border-slate-300 p-2">
          <p className="text-[10px] text-slate-500">رصيد افتتاحي</p>
          <p className="mt-0.5 font-bold tabular-nums">
            {formatPrintSAR(openingBalance, "ar")}
          </p>
        </div>
        <div className="rounded border border-slate-300 p-2">
          <p className="text-[10px] text-slate-500">إجمالي المصروف له</p>
          <p className="mt-0.5 font-bold tabular-nums">
            {formatPrintSAR(totalIssued, "ar")}
          </p>
        </div>
        <div className="rounded border border-slate-300 p-2">
          <p className="text-[10px] text-slate-500">المصروفات والتسويات</p>
          <p className="mt-0.5 font-bold tabular-nums">
            {formatPrintSAR(totalSpent, "ar")}
          </p>
        </div>
        <div className="rounded border border-slate-300 p-2">
          <p className="text-[10px] text-slate-500">المردود / التعويضات</p>
          <p className="mt-0.5 font-bold tabular-nums">
            {formatPrintSAR(totalReimbursed - totalReturned, "ar")}
          </p>
        </div>
        <div
          className={`rounded border-2 p-2 ${
            isNegative ? "border-slate-900 bg-slate-100" : "border-slate-400"
          }`}
        >
          <p className="text-[10px] font-semibold text-slate-700">
            الرصيد الختامي
          </p>
          <p className="mt-0.5 font-extrabold tabular-nums">
            {formatPrintSAR(closingBalance, "ar")}
          </p>
          {isNegative ? (
            <p className="mt-0.5 text-[9px] font-bold text-slate-900">
              {tPrint("due_to_supervisor", "ar")}
            </p>
          ) : null}
        </div>
      </div>

      {/* Itemized Ledger Table */}
      <table className="w-full border-collapse text-start text-[11px]">
        <thead>
          <tr className="border-y-2 border-slate-900 bg-slate-100 text-[10px] font-bold text-slate-900">
            <th className="border border-slate-300 px-2 py-1.5">التاريخ</th>
            <th className="border border-slate-300 px-2 py-1.5">نوع الحركة</th>
            <th className="border border-slate-300 px-2 py-1.5">المرجع / البيان</th>
            <th className="border border-slate-300 px-2 py-1.5">وارد (+)</th>
            <th className="border border-slate-300 px-2 py-1.5">منصرف (-)</th>
            <th className="border border-slate-300 px-2 py-1.5">صافي تكلفة المشروع</th>
          </tr>
        </thead>
        <tbody>
          {periodEntries.length === 0 ? (
            <tr>
              <td
                colSpan={6}
                className="border border-slate-300 px-3 py-6 text-center text-slate-500"
              >
                لا توجد حركات خلال الفترة المحددة.
              </td>
            </tr>
          ) : (
            periodEntries.map((entry) => {
              const costMeta = entry.actual_cost_id
                ? costNetMap.get(entry.actual_cost_id)
                : undefined;
              return (
                <tr key={entry.id}>
                  <td className="whitespace-nowrap border border-slate-300 px-2 py-1 tabular-nums">
                    {formatPrintDate(entry.tx_date, "ar")}
                  </td>
                  <td className="whitespace-nowrap border border-slate-300 px-2 py-1 font-medium">
                    {TX_TYPE_LABELS[entry.tx_type] ?? entry.tx_type}
                  </td>
                  <td className="border border-slate-300 px-2 py-1">
                    {entry.reference_no ? (
                      <span className="font-semibold">[{entry.reference_no}] </span>
                    ) : null}
                    {entry.notes || "—"}
                  </td>
                  <td className="whitespace-nowrap border border-slate-300 px-2 py-1 text-end tabular-nums">
                    {entry.direction === "in"
                      ? formatPrintSAR(entry.amount, "ar")
                      : "—"}
                  </td>
                  <td className="whitespace-nowrap border border-slate-300 px-2 py-1 text-end tabular-nums">
                    {entry.direction === "out"
                      ? formatPrintSAR(entry.amount, "ar")
                      : "—"}
                  </td>
                  <td className="whitespace-nowrap border border-slate-300 px-2 py-1 text-end text-[10px] tabular-nums">
                    {costMeta ? (
                      <span>
                        {formatPrintSAR(costMeta.net, "ar")}
                        {costMeta.vat > 0 ? " (صافي)" : ""}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
        <tfoot>
          <tr className="print-avoid-break border-t-2 border-slate-900 bg-slate-100 font-bold">
            <td colSpan={3} className="border border-slate-300 px-2 py-1.5">
              إجمالي الحركات خلال الفترة / الرصيد الختامي
            </td>
            <td className="border border-slate-300 px-2 py-1.5 text-end tabular-nums">
              {formatPrintSAR(totalIssued + totalReimbursed, "ar")}
            </td>
            <td className="border border-slate-300 px-2 py-1.5 text-end tabular-nums">
              {formatPrintSAR(totalSpent + totalReturned, "ar")}
            </td>
            <td className="border border-slate-300 px-2 py-1.5 text-end tabular-nums">
              {formatPrintSAR(closingBalance, "ar")}
            </td>
          </tr>
        </tfoot>
      </table>

      <p className="print-avoid-break text-[10px] text-slate-600">
        ملاحظة محاسبية: يُخصم إجمالي الفاتورة (شامل الضريبة إن وُجدت) من رصيد العهدة
        النقدية، بينما يُسجَّل صافي التكلفة قبل الضريبة في التكاليف الفعلية للمشروع.
      </p>
    </PrintReportShell>
  );
}
