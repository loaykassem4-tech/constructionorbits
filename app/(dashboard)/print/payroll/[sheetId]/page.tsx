import { notFound } from "next/navigation";
import { PrintReportShell } from "@/components/PrintReportShell";
import { requirePermission } from "@/lib/auth";
import { tPrint } from "@/lib/i18n";
import {
  formatPrintDate,
  formatPrintNumber,
  formatPrintSAR,
} from "@/lib/print-format";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { PayrollSheetRow } from "@/lib/types";
import { WEEKDAYS_SAT_TO_FRI } from "@/lib/workforce";

export const dynamic = "force-dynamic";

interface PayrollLineJoined {
  id: string;
  worker_id: string;
  project_id: string | null;
  is_unallocated: boolean;
  attendance_days: Record<string, unknown> | null;
  days_worked: number;
  daily_rate_snapshot: number;
  overtime_amount: number;
  deduction_amount: number;
  advance_amount: number;
  gross_earned: number;
  net_payable: number;
  notes: string | null;
  workers: { worker_code: string; full_name: string; specialty: string } | null;
  projects: { name: string; project_code: string } | null;
}

export default async function PayrollPrintPage({
  params,
}: {
  params: Promise<{ sheetId: string }>;
}) {
  const { sheetId } = await params;

  // Strictly restricted to admin, pm, finance
  await requirePermission("workforce:read", {
    nextPath: `/print/payroll/${sheetId}`,
  });

  const supabase = await createSupabaseServerClient();

  const { data: sheetData, error: sheetErr } = await supabase
    .from("payroll_sheets")
    .select("*")
    .eq("id", sheetId)
    .maybeSingle();

  if (sheetErr || !sheetData) {
    notFound();
  }

  const sheet = sheetData as PayrollSheetRow;

  const { data: linesData } = await supabase
    .from("payroll_sheet_lines")
    .select(
      "id, worker_id, project_id, is_unallocated, attendance_days, days_worked, daily_rate_snapshot, overtime_amount, deduction_amount, advance_amount, gross_earned, net_payable, notes, workers(worker_code, full_name, specialty), projects(name, project_code)"
    )
    .eq("sheet_id", sheetId)
    .order("created_at", { ascending: true });

  const lines = (linesData ?? []) as unknown as PayrollLineJoined[];

  const projectTitle = sheet.project_id
    ? lines.find((l) => l.project_id === sheet.project_id)?.projects?.name ?? "—"
    : "متعدد المشاريع / غير محمّل";

  const statusLabel =
    sheet.status === "approved"
      ? "معتمد ومُرحّل"
      : sheet.status === "reversed"
        ? "معكوس"
        : "مسودة";

  const isTempWeekly = sheet.sheet_type === "temporary_weekly";

  return (
    <PrintReportShell
      orientation="landscape"
      title={
        isTempWeekly
          ? `${tPrint("print_payroll", "ar")} — أسبوعي عمالة مؤقتة`
          : `${tPrint("print_payroll", "ar")} — توزيع الموظفين الدائمين`
      }
      subtitle={`رقم الكشف: ${sheet.sheet_number} (${statusLabel})`}
      backHref="/workforce"
      generatedAtIso={new Date().toISOString()}
      meta={[
        { label: "رقم الكشف", value: sheet.sheet_number },
        { label: "المشروع", value: projectTitle },
        {
          label: "الفترة (السبت – الجمعة)",
          value: `${formatPrintDate(sheet.period_start, "ar")} ← ${formatPrintDate(sheet.period_end, "ar")}`,
        },
        { label: "عدد السطور", value: String(lines.length) },
      ]}
      signatures={[
        { roleLabel: "الموارد البشرية", nameHint: "HR" },
        { roleLabel: "الإدارة المالية", nameHint: "Finance" },
        { roleLabel: "مدير المشروع", nameHint: "Project Manager" },
      ]}
    >
      {isTempWeekly ? (
        <table className="w-full border-collapse text-start text-[10px]">
          <thead>
            <tr className="border-y-2 border-slate-900 bg-slate-100 font-bold text-slate-900">
              <th className="border border-slate-300 px-1.5 py-1">#</th>
              <th className="border border-slate-300 px-1.5 py-1">العامل</th>
              {WEEKDAYS_SAT_TO_FRI.map((d) => (
                <th
                  key={d.key}
                  className="border border-slate-300 px-1 py-1 text-center"
                >
                  {d.label}
                </th>
              ))}
              <th className="border border-slate-300 px-1.5 py-1 text-center">الأيام</th>
              <th className="border border-slate-300 px-1.5 py-1 text-end">اليومية</th>
              <th className="border border-slate-300 px-1.5 py-1 text-end">إضافي</th>
              <th className="border border-slate-300 px-1.5 py-1 text-end">خصم</th>
              <th className="border border-slate-300 px-1.5 py-1 text-end">الإجمالي (التكلفة)</th>
              <th className="border border-slate-300 px-1.5 py-1 text-end">سلفة</th>
              <th className="border border-slate-300 px-1.5 py-1 text-end">الصافي</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, idx) => {
              const att = line.attendance_days ?? {};
              return (
                <tr key={line.id}>
                  <td className="border border-slate-300 px-1.5 py-1 tabular-nums">
                    {idx + 1}
                  </td>
                  <td className="border border-slate-300 px-1.5 py-1 font-medium">
                    {line.workers?.full_name ?? "—"}
                    <span className="ms-1 text-[9px] text-slate-500">
                      ({line.workers?.worker_code ?? "—"})
                    </span>
                  </td>
                  {WEEKDAYS_SAT_TO_FRI.map((d) => {
                    const val = att[d.key];
                    const display =
                      val === true
                        ? "✓"
                        : val === false
                          ? "—"
                          : val !== undefined && val !== null && val !== ""
                            ? String(val)
                            : "—";
                    return (
                      <td
                        key={d.key}
                        className="border border-slate-300 px-1 py-1 text-center tabular-nums"
                      >
                        {display}
                      </td>
                    );
                  })}
                  <td className="border border-slate-300 px-1.5 py-1 text-center tabular-nums">
                    {formatPrintNumber(line.days_worked)}
                  </td>
                  <td className="border border-slate-300 px-1.5 py-1 text-end tabular-nums">
                    {formatPrintNumber(line.daily_rate_snapshot)}
                  </td>
                  <td className="border border-slate-300 px-1.5 py-1 text-end tabular-nums">
                    {formatPrintNumber(line.overtime_amount)}
                  </td>
                  <td className="border border-slate-300 px-1.5 py-1 text-end tabular-nums">
                    {formatPrintNumber(line.deduction_amount)}
                  </td>
                  <td className="border border-slate-300 px-1.5 py-1 text-end font-semibold tabular-nums">
                    {formatPrintSAR(line.gross_earned, "ar")}
                  </td>
                  <td className="border border-slate-300 px-1.5 py-1 text-end tabular-nums">
                    {formatPrintNumber(line.advance_amount)}
                  </td>
                  <td className="border border-slate-300 px-1.5 py-1 text-end font-bold tabular-nums">
                    {formatPrintSAR(line.net_payable, "ar")}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="print-avoid-break border-t-2 border-slate-900 bg-slate-100 font-bold">
              <td colSpan={13} className="border border-slate-300 px-2 py-1.5">
                الإجمالي
              </td>
              <td className="border border-slate-300 px-1.5 py-1.5 text-end tabular-nums">
                {formatPrintSAR(sheet.total_gross_earned, "ar")}
              </td>
              <td className="border border-slate-300 px-1.5 py-1.5 text-end tabular-nums">
                {formatPrintSAR(sheet.total_advances, "ar")}
              </td>
              <td className="border border-slate-300 px-1.5 py-1.5 text-end tabular-nums">
                {formatPrintSAR(sheet.total_net_payable, "ar")}
              </td>
            </tr>
          </tfoot>
        </table>
      ) : (
        <table className="w-full border-collapse text-start text-[10px]">
          <thead>
            <tr className="border-y-2 border-slate-900 bg-slate-100 font-bold text-slate-900">
              <th className="border border-slate-300 px-2 py-1">#</th>
              <th className="border border-slate-300 px-2 py-1">الموظف</th>
              <th className="border border-slate-300 px-2 py-1">التخصص</th>
              <th className="border border-slate-300 px-2 py-1">المشروع / غير محمّل</th>
              <th className="border border-slate-300 px-2 py-1 text-end">اليومية المحمّلة</th>
              <th className="border border-slate-300 px-2 py-1 text-center">الأيام الموزعة</th>
              <th className="border border-slate-300 px-2 py-1 text-end">تكلفة المشروع</th>
              <th className="border border-slate-300 px-2 py-1 text-end">تكلفة غير محمّلة</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, idx) => (
              <tr key={line.id}>
                <td className="border border-slate-300 px-2 py-1 tabular-nums">
                  {idx + 1}
                </td>
                <td className="border border-slate-300 px-2 py-1 font-medium">
                  {line.workers?.full_name ?? "—"}{" "}
                  <span className="text-[9px] text-slate-500">
                    ({line.workers?.worker_code ?? "—"})
                  </span>
                </td>
                <td className="border border-slate-300 px-2 py-1">
                  {line.workers?.specialty ?? "—"}
                </td>
                <td className="border border-slate-300 px-2 py-1">
                  {line.is_unallocated
                    ? "غير محمّل (إدارية / عامة)"
                    : line.projects?.name ?? "—"}
                </td>
                <td className="border border-slate-300 px-2 py-1 text-end tabular-nums">
                  {formatPrintSAR(line.daily_rate_snapshot, "ar")}
                </td>
                <td className="border border-slate-300 px-2 py-1 text-center tabular-nums">
                  {formatPrintNumber(line.days_worked)}
                </td>
                <td className="border border-slate-300 px-2 py-1 text-end font-semibold tabular-nums">
                  {line.is_unallocated
                    ? "—"
                    : formatPrintSAR(line.gross_earned, "ar")}
                </td>
                <td className="border border-slate-300 px-2 py-1 text-end font-semibold tabular-nums">
                  {line.is_unallocated
                    ? formatPrintSAR(line.gross_earned, "ar")
                    : "—"}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="print-avoid-break border-t-2 border-slate-900 bg-slate-100 font-bold">
              <td colSpan={6} className="border border-slate-300 px-2 py-1.5">
                الإجمالي
              </td>
              <td className="border border-slate-300 px-2 py-1.5 text-end tabular-nums">
                {formatPrintSAR(sheet.total_allocated_cost, "ar")}
              </td>
              <td className="border border-slate-300 px-2 py-1.5 text-end tabular-nums">
                {formatPrintSAR(sheet.total_unallocated_cost, "ar")}
              </td>
            </tr>
          </tfoot>
        </table>
      )}
    </PrintReportShell>
  );
}
