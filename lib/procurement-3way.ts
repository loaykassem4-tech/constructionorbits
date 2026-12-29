import type { Locale } from "./i18n";

export type ProcurementVatMode = "exempt_0" | "inclusive_15" | "exclusive_15";
export type PoCostCategory = "material" | "equipment" | "direct_expense";

export type PurchaseOrderStatus =
  | "draft"
  | "pending_approval"
  | "issued"
  | "partially_received"
  | "received"
  | "closed"
  | "cancelled";

export type GrnStatus = "draft" | "confirmed" | "cancelled";

export type SupplierInvoiceStatus =
  | "draft"
  | "submitted"
  | "approved"
  | "paid"
  | "rejected"
  | "voided";

export type InvoiceMatchStatus =
  | "pending"
  | "matched"
  | "variance_blocked"
  | "override_approved";

export interface PurchaseOrderRow {
  id: string;
  project_id: string;
  po_number: string;
  supplier_name: string;
  supplier_vat_no: string | null;
  procurement_item_id: string | null;
  status: PurchaseOrderStatus;
  currency: "SAR";
  vat_mode: ProcurementVatMode;
  subtotal_sar: number;
  vat_sar: number;
  total_sar: number;
  notes: string | null;
  created_by: string;
  approved_by: string | null;
  approved_at: string | null;
  closed_reason: string | null;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface PurchaseOrderLineRow {
  id: string;
  po_id: string;
  boq_item_id: string | null;
  boq_line_uid: string | null;
  cost_category: PoCostCategory;
  description: string;
  unit: string;
  ordered_qty: number;
  unit_price_sar: number;
  net_unit_price: number;
  line_total_sar: number;
  created_at: string;
}

export interface GrnRow {
  id: string;
  project_id: string;
  po_id: string;
  grn_number: string;
  received_date: string;
  delivery_note_ref: string | null;
  received_by: string;
  confirmed_by: string | null;
  confirmed_at: string | null;
  status: GrnStatus;
  cancel_reason: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface GrnLineRow {
  id: string;
  grn_id: string;
  po_line_id: string;
  received_qty: number;
  accepted_qty: number;
  rejected_qty: number;
  rejection_reason: string | null;
  created_at: string;
}

/**
 * Price-free PO line option returned by get_assigned_po_lines_for_grn.
 * Strictly zero SAR columns — safe for site_engineer.
 */
export interface AssignedPoLineForGrn {
  po_id: string;
  po_line_id: string;
  project_id: string;
  po_number: string;
  supplier_name: string;
  description: string;
  unit: string;
  ordered_qty: number;
  already_received_qty: number;
}

export interface SupplierInvoiceRow {
  id: string;
  project_id: string;
  po_id: string;
  invoice_number: string;
  supplier_dedup_key: string;
  invoice_date: string;
  due_date: string;
  vat_mode: ProcurementVatMode;
  subtotal_sar: number;
  vat_sar: number;
  total_sar: number;
  match_status: InvoiceMatchStatus;
  match_variance_notes: string | null;
  has_qty_variance: boolean;
  has_price_variance: boolean;
  has_vat_mode_warning: boolean;
  override_reason: string | null;
  override_by: string | null;
  override_at: string | null;
  duplicate_ack_reason: string | null;
  duplicate_ack_by: string | null;
  status: SupplierInvoiceStatus;
  created_by: string;
  approved_by: string | null;
  approved_at: string | null;
  paid_by: string | null;
  paid_at: string | null;
  payment_ref: string | null;
  rejection_reason: string | null;
  void_reason: string | null;
  voided_by: string | null;
  voided_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupplierInvoiceLineRow {
  id: string;
  invoice_id: string;
  po_line_id: string;
  invoiced_qty: number;
  invoiced_unit_price_sar: number;
  net_unit_price: number;
  line_total_sar: number;
  created_at: string;
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function round6(value: number): number {
  return Math.round((value + Number.EPSILON) * 1_000_000) / 1_000_000;
}

export function computeNetUnitPrice(
  unitPrice: number,
  vatMode: ProcurementVatMode
): number {
  if (!Number.isFinite(unitPrice) || unitPrice < 0) return 0;
  if (vatMode === "inclusive_15") {
    return round6(unitPrice / 1.15);
  }
  return round6(unitPrice);
}

/**
 * Mirrors server-side VAT and line-total computation in 20261229000015_procurement_3way.sql.
 * Server remains the authoritative source of truth.
 */
export function computeDocumentTotals(
  lines: ReadonlyArray<{ qty: number; unitPrice: number }>,
  vatMode: ProcurementVatMode
): {
  subtotalSar: number;
  vatSar: number;
  totalSar: number;
  lineNetTotals: number[];
} {
  let subtotal = 0;
  let grossTotal = 0;
  const lineNetTotals: number[] = [];

  for (const line of lines) {
    const qty = Number.isFinite(line.qty) && line.qty > 0 ? line.qty : 0;
    const price =
      Number.isFinite(line.unitPrice) && line.unitPrice >= 0
        ? line.unitPrice
        : 0;
    if (vatMode === "inclusive_15") {
      const grossLine = round2(qty * price);
      const netLine = round2(grossLine / 1.15);
      grossTotal = round2(grossTotal + grossLine);
      subtotal = round2(subtotal + netLine);
      lineNetTotals.push(netLine);
    } else {
      const netLine = round2(qty * price);
      subtotal = round2(subtotal + netLine);
      lineNetTotals.push(netLine);
    }
  }

  if (vatMode === "exempt_0") {
    return { subtotalSar: subtotal, vatSar: 0, totalSar: subtotal, lineNetTotals };
  }
  if (vatMode === "exclusive_15") {
    const vat = round2(subtotal * 0.15);
    return {
      subtotalSar: subtotal,
      vatSar: vat,
      totalSar: round2(subtotal + vat),
      lineNetTotals,
    };
  }
  const vat = round2(grossTotal - subtotal);
  return {
    subtotalSar: subtotal,
    vatSar: vat,
    totalSar: grossTotal,
    lineNetTotals,
  };
}

export function isManualDuplicateRpcError(rawMessage: string | null | undefined): boolean {
  if (!rawMessage) return false;
  return rawMessage.includes("MANUAL_DUPLICATE_SUSPECTED");
}

export function isStaleStateRpcError(
  error: { message?: string | null; code?: string | null } | string | null | undefined
): boolean {
  if (!error) return false;
  if (typeof error === "string") return error.includes("STALE_STATE");
  return (
    error.code === "40001" ||
    Boolean(error.message && error.message.includes("STALE_STATE"))
  );
}

export function getVatModeLabel(mode: ProcurementVatMode, locale: Locale): string {
  const isEn = locale === "en";
  switch (mode) {
    case "exempt_0":
      return isEn ? "VAT Exempt (0%)" : "معفى من الضريبة (0%)";
    case "inclusive_15":
      return isEn ? "VAT Inclusive (15%)" : "شامل الضريبة (15%)";
    case "exclusive_15":
      return isEn ? "VAT Exclusive (15%)" : "غير شامل الضريبة (15%)";
  }
}

export function getCostCategoryLabel(cat: PoCostCategory, locale: Locale): string {
  const isEn = locale === "en";
  switch (cat) {
    case "material":
      return isEn ? "Material" : "مواد";
    case "equipment":
      return isEn ? "Equipment" : "معدات";
    case "direct_expense":
      return isEn ? "Direct Expense" : "مصروف مباشر";
  }
}

export function getPoStatusLabel(status: PurchaseOrderStatus, locale: Locale): string {
  const isEn = locale === "en";
  const map: Record<PurchaseOrderStatus, { ar: string; en: string }> = {
    draft: { ar: "مسودة", en: "Draft" },
    pending_approval: { ar: "بانتظار الاعتماد", en: "Pending Approval" },
    issued: { ar: "صادر", en: "Issued" },
    partially_received: { ar: "مستلم جزئياً", en: "Partially Received" },
    received: { ar: "مستلم بالكامل", en: "Received" },
    closed: { ar: "مغلق", en: "Closed" },
    cancelled: { ar: "ملغي", en: "Cancelled" },
  };
  return isEn ? map[status].en : map[status].ar;
}

export function getPoStatusBadgeClass(status: PurchaseOrderStatus): string {
  switch (status) {
    case "draft":
      return "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200 dark:bg-slate-500/20 dark:text-slate-200 dark:ring-slate-400/30";
    case "pending_approval":
      return "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30";
    case "issued":
      return "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30";
    case "partially_received":
      return "bg-indigo-50 text-indigo-800 ring-1 ring-inset ring-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-200 dark:ring-indigo-400/30";
    case "received":
      return "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30";
    case "closed":
      return "bg-slate-200 text-slate-800 ring-1 ring-inset ring-slate-300 dark:bg-slate-600/30 dark:text-slate-200 dark:ring-slate-500/40";
    case "cancelled":
      return "bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-200 dark:bg-rose-500/15 dark:text-rose-200 dark:ring-rose-400/30";
  }
}

export function getGrnStatusLabel(status: GrnStatus, locale: Locale): string {
  const isEn = locale === "en";
  switch (status) {
    case "draft":
      return isEn ? "Draft" : "مسودة";
    case "confirmed":
      return isEn ? "Confirmed" : "معتمد";
    case "cancelled":
      return isEn ? "Cancelled" : "ملغي";
  }
}

export function getGrnStatusBadgeClass(status: GrnStatus): string {
  switch (status) {
    case "draft":
      return "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200 dark:bg-slate-500/20 dark:text-slate-200 dark:ring-slate-400/30";
    case "confirmed":
      return "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30";
    case "cancelled":
      return "bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-200 dark:bg-rose-500/15 dark:text-rose-200 dark:ring-rose-400/30";
  }
}

export function getInvoiceStatusLabel(
  status: SupplierInvoiceStatus,
  locale: Locale
): string {
  const isEn = locale === "en";
  const map: Record<SupplierInvoiceStatus, { ar: string; en: string }> = {
    draft: { ar: "مسودة", en: "Draft" },
    submitted: { ar: "مقدّمة للمطابقة", en: "Submitted" },
    approved: { ar: "معتمدة", en: "Approved" },
    paid: { ar: "مسددة", en: "Paid" },
    rejected: { ar: "مرفوضة", en: "Rejected" },
    voided: { ar: "ملغاة (عكسي)", en: "Voided" },
  };
  return isEn ? map[status].en : map[status].ar;
}

export function getInvoiceStatusBadgeClass(status: SupplierInvoiceStatus): string {
  switch (status) {
    case "draft":
      return "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200 dark:bg-slate-500/20 dark:text-slate-200 dark:ring-slate-400/30";
    case "submitted":
      return "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30";
    case "approved":
      return "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30";
    case "paid":
      return "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30";
    case "rejected":
    case "voided":
      return "bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-200 dark:bg-rose-500/15 dark:text-rose-200 dark:ring-rose-400/30";
  }
}

export function getMatchStatusLabel(
  status: InvoiceMatchStatus,
  locale: Locale
): string {
  const isEn = locale === "en";
  switch (status) {
    case "pending":
      return isEn ? "Pending Match" : "بانتظار المطابقة";
    case "matched":
      return isEn ? "3-Way Matched" : "مطابقة ثلاثية ناجحة";
    case "variance_blocked":
      return isEn ? "Variance Blocked" : "محجوزة لوجود فروقات";
    case "override_approved":
      return isEn ? "Override Approved" : "تجاوز معتمد";
  }
}

export function getMatchStatusBadgeClass(status: InvoiceMatchStatus): string {
  switch (status) {
    case "pending":
      return "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200 dark:bg-slate-500/20 dark:text-slate-200 dark:ring-slate-400/30";
    case "matched":
      return "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30";
    case "variance_blocked":
      return "bg-red-50 text-red-900 ring-1 ring-inset ring-red-300 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30";
    case "override_approved":
      return "bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30";
  }
}
