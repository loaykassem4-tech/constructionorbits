import type { TabularColumn } from "./export-tabular";
import type { Locale } from "./i18n";
import type { P6ActivityRow } from "./p6-data";
import { hasPermission, type UserRole } from "./permissions";
import type {
  BoqMarginRiskAlert,
  CustodyHolderBalanceRow,
  CustodyLedgerRow,
  PayrollSheetRow,
  UnallocatedPermanentCostRow,
} from "./types";

/**
 * Role-scoped BOQ & Margin export columns.
 * Cost, budget, and margin columns are ONLY included when the role has `costing:read`
 * (admin, pm, finance, tech_office).
 */
export function getBoqMarginExportColumns(
  role: UserRole,
  locale: Locale = "ar"
): TabularColumn<BoqMarginRiskAlert>[] {
  const canReadCosting = hasPermission(role, "costing:read");
  const isEn = locale === "en";

  const base: TabularColumn<BoqMarginRiskAlert>[] = [
    {
      key: "item_code",
      header: isEn ? "Item Code" : "كود البند",
      kind: "text",
      width: 14,
      value: (r) => r.item_code,
    },
    {
      key: "title",
      header: isEn ? "Description" : "وصف البند",
      kind: "text",
      width: 34,
      value: (r) => r.title,
    },
  ];

  if (!canReadCosting) {
    return base;
  }

  return [
    ...base,
    {
      key: "contract_unit_price",
      header: isEn ? "Contract Unit Price (SAR)" : "سعر العقد (ر.س)",
      kind: "number",
      width: 16,
      value: (r) => r.contract_unit_price,
    },
    {
      key: "budget_unit_cost",
      header: isEn ? "Budget Unit Cost (SAR)" : "تكلفة الميزانية (ر.س)",
      kind: "number",
      width: 16,
      value: (r) => (r.is_unbudgeted ? null : r.budget_unit_cost),
    },
    {
      key: "projected_margin_sar",
      header: isEn ? "Projected Margin (SAR)" : "الهامش المتوقع (ر.س)",
      kind: "number",
      width: 16,
      value: (r) => r.projected_margin_sar,
    },
    {
      key: "projected_margin_pct",
      header: isEn ? "Margin (%)" : "نسبة الهامش (%)",
      kind: "number",
      width: 12,
      value: (r) => r.projected_margin_pct,
    },
    {
      key: "is_unbudgeted",
      header: isEn ? "Unbudgeted" : "بدون ميزانية",
      kind: "boolean",
      width: 12,
      value: (r) => r.is_unbudgeted,
    },
    {
      key: "is_loss_item",
      header: isEn ? "Loss Item" : "بند خاسر",
      kind: "boolean",
      width: 11,
      value: (r) => r.is_loss_item,
    },
    {
      key: "is_qty_overrun",
      header: isEn ? "Qty Overrun" : "تجاوز كمية",
      kind: "boolean",
      width: 12,
      value: (r) => r.is_qty_overrun,
    },
    {
      key: "is_cost_overrun",
      header: isEn ? "Cost Overrun" : "تجاوز تكلفة",
      kind: "boolean",
      width: 12,
      value: (r) => r.is_cost_overrun,
    },
    {
      key: "is_price_drift",
      header: isEn ? "Price Drift" : "تغير سعر مادة",
      kind: "boolean",
      width: 12,
      value: (r) => r.is_price_drift,
    },
  ];
}

export function getPayrollSheetExportColumns(
  locale: Locale,
  getProjectName: (projectId: string | null) => string
): TabularColumn<PayrollSheetRow>[] {
  const isEn = locale === "en";
  return [
    {
      key: "sheet_number",
      header: isEn ? "Sheet Number" : "رقم الكشف",
      kind: "text",
      width: 16,
      value: (r) => r.sheet_number,
    },
    {
      key: "sheet_type",
      header: isEn ? "Sheet Type" : "نوع الكشف",
      kind: "text",
      width: 18,
      value: (r) =>
        r.sheet_type === "permanent_allocation"
          ? isEn
            ? "Permanent Allocation"
            : "توزيع دائمين"
          : isEn
            ? "Temporary Weekly"
            : "أسبوعي مؤقت",
    },
    {
      key: "period_start",
      header: isEn ? "Period Start" : "بداية الفترة",
      kind: "date",
      width: 13,
      value: (r) => r.period_start,
    },
    {
      key: "period_end",
      header: isEn ? "Period End" : "نهاية الفترة",
      kind: "date",
      width: 13,
      value: (r) => r.period_end,
    },
    {
      key: "project",
      header: isEn ? "Project" : "المشروع",
      kind: "text",
      width: 24,
      value: (r) => getProjectName(r.project_id),
    },
    {
      key: "total_gross_earned",
      header: isEn ? "Gross Earned (SAR)" : "الإجمالي المستحق (التكلفة)",
      kind: "number",
      width: 18,
      value: (r) => r.total_gross_earned,
    },
    {
      key: "total_advances",
      header: isEn ? "Advances (SAR)" : "السلف (ر.س)",
      kind: "number",
      width: 14,
      value: (r) => r.total_advances,
    },
    {
      key: "total_net_payable",
      header: isEn ? "Net Payable (SAR)" : "الصافي المدفوع (ر.س)",
      kind: "number",
      width: 18,
      value: (r) => r.total_net_payable,
    },
    {
      key: "total_unallocated_cost",
      header: isEn ? "Unallocated Overhead (SAR)" : "التكلفة غير المحمّلة (ر.س)",
      kind: "number",
      width: 18,
      value: (r) => r.total_unallocated_cost,
    },
    {
      key: "status",
      header: isEn ? "Status" : "الحالة",
      kind: "text",
      width: 14,
      value: (r) =>
        r.status === "approved"
          ? isEn
            ? "Approved"
            : "معتمد ومُرحّل"
          : r.status === "reversed"
            ? isEn
              ? "Reversed"
              : "معكوس"
            : isEn
              ? "Draft"
              : "مسودة",
    },
    {
      key: "payment_status",
      header: isEn ? "Payment Status" : "حالة السداد",
      kind: "text",
      width: 14,
      value: (r) =>
        r.payment_status === "paid"
          ? isEn
            ? "Paid"
            : "مدفوع"
          : r.payment_status === "partial"
            ? isEn
              ? "Partial"
              : "جزئي"
            : isEn
              ? "Unpaid"
              : "غير مدفوع",
    },
  ];
}

export function getUnallocatedCostExportColumns(
  locale: Locale = "ar"
): TabularColumn<UnallocatedPermanentCostRow>[] {
  const isEn = locale === "en";
  return [
    {
      key: "sheet_number",
      header: isEn ? "Sheet Number" : "رقم الكشف",
      kind: "text",
      width: 16,
      value: (r) => r.sheet_number,
    },
    {
      key: "worker_code",
      header: isEn ? "Worker Code" : "كود الموظف",
      kind: "text",
      width: 14,
      value: (r) => r.worker_code,
    },
    {
      key: "full_name",
      header: isEn ? "Employee Name" : "اسم الموظف",
      kind: "text",
      width: 24,
      value: (r) => r.full_name,
    },
    {
      key: "specialty",
      header: isEn ? "Specialty" : "التخصص",
      kind: "text",
      width: 18,
      value: (r) => r.specialty,
    },
    {
      key: "period_start",
      header: isEn ? "Period Start" : "بداية الفترة",
      kind: "date",
      width: 13,
      value: (r) => r.period_start,
    },
    {
      key: "period_end",
      header: isEn ? "Period End" : "نهاية الفترة",
      kind: "date",
      width: 13,
      value: (r) => r.period_end,
    },
    {
      key: "unallocated_days",
      header: isEn ? "Unallocated Days" : "الأيام غير الموزعة",
      kind: "number",
      width: 14,
      value: (r) => r.unallocated_days,
    },
    {
      key: "daily_rate_snapshot",
      header: isEn ? "Locked Daily Rate (SAR)" : "السعر المثبّت (ر.س)",
      kind: "number",
      width: 16,
      value: (r) => r.daily_rate_snapshot,
    },
    {
      key: "unallocated_cost",
      header: isEn ? "Unallocated Cost (SAR)" : "التكلفة غير المحمّلة (ر.س)",
      kind: "number",
      width: 18,
      value: (r) => r.unallocated_cost,
    },
  ];
}

export function getCustodyHolderExportColumns(
  locale: Locale = "ar"
): TabularColumn<CustodyHolderBalanceRow>[] {
  const isEn = locale === "en";
  return [
    {
      key: "holder_code",
      header: isEn ? "Holder Code" : "كود المشرف",
      kind: "text",
      width: 14,
      value: (r) => r.holder_code,
    },
    {
      key: "full_name",
      header: isEn ? "Holder Name" : "اسم المشرف",
      kind: "text",
      width: 24,
      value: (r) => r.full_name,
    },
    {
      key: "role_title",
      header: isEn ? "Role Title" : "المسمى",
      kind: "text",
      width: 18,
      value: (r) => r.role_title ?? "",
    },
    {
      key: "phone",
      header: isEn ? "Phone" : "الجوال",
      kind: "text",
      width: 16,
      value: (r) => r.phone ?? "",
    },
    {
      key: "total_issued",
      header: isEn ? "Total Issued (SAR)" : "إجمالي العُهَد (ر.س)",
      kind: "number",
      width: 16,
      value: (r) => r.total_issued,
    },
    {
      key: "total_spent_and_settled",
      header: isEn ? "Spent & Settled (SAR)" : "المصروف والمسدّد (ر.س)",
      kind: "number",
      width: 16,
      value: (r) => r.total_spent_and_settled,
    },
    {
      key: "total_returned",
      header: isEn ? "Returned (SAR)" : "الرد للشركة (ر.س)",
      kind: "number",
      width: 14,
      value: (r) => r.total_returned,
    },
    {
      key: "total_reimbursed",
      header: isEn ? "Reimbursed (SAR)" : "التعويضات (ر.س)",
      kind: "number",
      width: 14,
      value: (r) => r.total_reimbursed,
    },
    {
      key: "current_balance",
      header: isEn ? "Current Balance (SAR)" : "الرصيد المتبقي (ر.س)",
      kind: "number",
      width: 16,
      value: (r) => r.current_balance,
    },
    {
      key: "is_negative_balance",
      header: isEn ? "Due to Supervisor" : "مستحق للمشرف للتعويض",
      kind: "boolean",
      width: 16,
      value: (r) => r.is_negative_balance,
    },
  ];
}

export function getCustodyLedgerExportColumns(
  locale: Locale,
  getHolderName: (holderId: string) => string,
  getTxTypeLabel: (txType: CustodyLedgerRow["tx_type"]) => string
): TabularColumn<CustodyLedgerRow>[] {
  const isEn = locale === "en";
  return [
    {
      key: "tx_date",
      header: isEn ? "Date" : "التاريخ",
      kind: "date",
      width: 13,
      value: (r) => r.tx_date,
    },
    {
      key: "holder",
      header: isEn ? "Holder" : "المشرف",
      kind: "text",
      width: 24,
      value: (r) => getHolderName(r.custody_holder_id),
    },
    {
      key: "tx_type",
      header: isEn ? "Transaction Type" : "نوع الحركة",
      kind: "text",
      width: 20,
      value: (r) => getTxTypeLabel(r.tx_type),
    },
    {
      key: "direction",
      header: isEn ? "Direction" : "الاتجاه",
      kind: "text",
      width: 10,
      value: (r) =>
        r.direction === "in"
          ? isEn
            ? "IN"
            : "وارد (+)"
          : isEn
            ? "OUT"
            : "منصرف (-)",
    },
    {
      key: "signed_amount",
      header: isEn ? "Signed Amount (SAR)" : "المبلغ الصافي (ر.س)",
      kind: "number",
      width: 16,
      value: (r) => (r.direction === "in" ? r.amount : -r.amount),
    },
    {
      key: "reference_no",
      header: isEn ? "Reference" : "المرجع",
      kind: "text",
      width: 18,
      value: (r) => r.reference_no ?? "",
    },
    {
      key: "notes",
      header: isEn ? "Notes" : "البيان",
      kind: "text",
      width: 32,
      value: (r) => r.notes ?? "",
    },
  ];
}

export function getP6ActivityExportColumns(
  locale: Locale,
  getPredecessorsText: (taskId: string) => string
): TabularColumn<P6ActivityRow>[] {
  const isEn = locale === "en";
  return [
    {
      key: "task_code",
      header: isEn ? "Activity Code" : "كود النشاط",
      kind: "text",
      width: 16,
      value: (r) => r.task_code,
    },
    {
      key: "task_name",
      header: isEn ? "Activity Name" : "اسم النشاط",
      kind: "text",
      width: 34,
      value: (r) => r.task_name,
    },
    {
      key: "wbs",
      header: isEn ? "WBS" : "هيكل العمل WBS",
      kind: "text",
      width: 24,
      value: (r) =>
        [r.wbs_short_name, r.wbs_name].filter(Boolean).join(" — "),
    },
    {
      key: "status_code",
      header: isEn ? "Status" : "الحالة",
      kind: "text",
      width: 14,
      value: (r) => r.status_code,
    },
    {
      key: "target_start_date",
      header: isEn ? "Planned Start" : "البداية المخططة",
      kind: "date",
      width: 13,
      value: (r) => r.target_start_date ?? r.early_start_date,
    },
    {
      key: "target_end_date",
      header: isEn ? "Planned Finish" : "النهاية المخططة",
      kind: "date",
      width: 13,
      value: (r) => r.target_end_date ?? r.early_end_date,
    },
    {
      key: "act_start_date",
      header: isEn ? "Actual Start" : "البداية الفعلية",
      kind: "date",
      width: 13,
      value: (r) => r.act_start_date,
    },
    {
      key: "act_end_date",
      header: isEn ? "Actual Finish" : "النهاية الفعلية",
      kind: "date",
      width: 13,
      value: (r) => r.act_end_date,
    },
    {
      key: "target_duration_work_days",
      header: isEn ? "Duration (Days)" : "المدة (يوم)",
      kind: "number",
      width: 13,
      value: (r) => r.target_duration_work_days,
    },
    {
      key: "remain_duration_work_days",
      header: isEn ? "Remaining (Days)" : "المتبقي (يوم)",
      kind: "number",
      width: 13,
      value: (r) => r.remain_duration_work_days,
    },
    {
      key: "total_float_work_days",
      header: isEn ? "Total Float (Days)" : "الفائض الكلي (يوم)",
      kind: "number",
      width: 14,
      value: (r) => r.total_float_work_days,
    },
    {
      key: "is_critical",
      header: isEn ? "Critical" : "حرج",
      kind: "boolean",
      width: 9,
      value: (r) => r.is_critical,
    },
    {
      key: "is_milestone",
      header: isEn ? "Milestone" : "معلم",
      kind: "boolean",
      width: 10,
      value: (r) => r.is_milestone,
    },
    {
      key: "predecessors",
      header: isEn ? "Predecessors" : "العلاقات السابقة",
      kind: "text",
      width: 26,
      value: (r) => getPredecessorsText(r.p6_task_id),
    },
  ];
}
