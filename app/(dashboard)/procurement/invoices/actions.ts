"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import {
  isManualDuplicateRpcError,
  isStaleStateRpcError,
  type ProcurementVatMode,
} from "@/lib/procurement-3way";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface SupplierInvoiceLineInput {
  po_line_id: string;
  invoiced_qty: number;
  invoiced_unit_price_sar: number;
}

export interface SupplierInvoiceActionResult {
  ok: boolean;
  message: string;
  code?: "MANUAL_DUPLICATE_SUSPECTED" | "STALE_STATE";
  id?: string;
}

export async function createSupplierInvoiceAction(input: {
  projectId: string;
  poId: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  vatMode: ProcurementVatMode;
  lines: SupplierInvoiceLineInput[];
}): Promise<SupplierInvoiceActionResult> {
  const auth = await requireActionPermission("supplier_invoice:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.projectId) || !isValidUuid(input.poId)) {
    return { ok: false, message: "معرف المشروع أو أمر الشراء غير صالح." };
  }
  if (!input.invoiceNumber.trim()) {
    return { ok: false, message: "رقم فاتورة المورد مطلوب." };
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    return { ok: false, message: "يجب إضافة بند واحد على الأقل للفاتورة." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("create_supplier_invoice", {
      p_project_id: input.projectId,
      p_po_id: input.poId,
      p_invoice_number: input.invoiceNumber.trim(),
      p_invoice_date: input.invoiceDate,
      p_due_date: input.dueDate,
      p_vat_mode: input.vatMode,
      p_lines: input.lines,
    });

    if (error) {
      return {
        ok: false,
        code: isStaleStateRpcError(error) ? "STALE_STATE" : undefined,
        message: mapRpcErrorToArabic(error),
      };
    }

    const row = data as { id?: string } | null;
    revalidatePath("/procurement/invoices");
    return {
      ok: true,
      message: "تم إنشاء مسودة فاتورة المورد بنجاح.",
      id: typeof row?.id === "string" ? row.id : undefined,
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function submitSupplierInvoiceAction(input: {
  invoiceId: string;
  expectedStatus: string;
}): Promise<SupplierInvoiceActionResult> {
  const auth = await requireActionPermission("supplier_invoice:write");
  if (!auth.ok) return { ok: false, message: auth.error };
  if (!isValidUuid(input.invoiceId)) {
    return { ok: false, message: "معرف الفاتورة غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("submit_supplier_invoice", {
      p_invoice_id: input.invoiceId,
      p_expected_status: input.expectedStatus,
    });
    if (error) {
      return {
        ok: false,
        code: isStaleStateRpcError(error) ? "STALE_STATE" : undefined,
        message: mapRpcErrorToArabic(error),
      };
    }

    revalidatePath("/procurement/invoices");
    revalidatePath(`/procurement/invoices/${input.invoiceId}`);
    return { ok: true, message: "تم تقديم الفاتورة وإجراء المطابقة الثلاثية." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function overrideSupplierInvoiceVarianceAction(input: {
  invoiceId: string;
  expectedStatus: string;
  reason: string;
}): Promise<SupplierInvoiceActionResult> {
  const auth = await requireActionPermission("supplier_invoice:approve");
  if (!auth.ok) return { ok: false, message: auth.error };
  if (!isValidUuid(input.invoiceId)) {
    return { ok: false, message: "معرف الفاتورة غير صالح." };
  }
  if (!input.reason.trim()) {
    return { ok: false, message: "سبب التجاوز إلزامي." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("override_supplier_invoice_variance", {
      p_invoice_id: input.invoiceId,
      p_expected_status: input.expectedStatus,
      p_reason: input.reason.trim(),
    });
    if (error) {
      return {
        ok: false,
        code: isStaleStateRpcError(error) ? "STALE_STATE" : undefined,
        message: mapRpcErrorToArabic(error),
      };
    }

    revalidatePath("/procurement/invoices");
    revalidatePath(`/procurement/invoices/${input.invoiceId}`);
    return { ok: true, message: "تم اعتماد تجاوز فرق المطابقة بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function approveSupplierInvoiceAction(input: {
  invoiceId: string;
  expectedStatus: string;
  duplicateAckReason?: string | null;
}): Promise<SupplierInvoiceActionResult> {
  const auth = await requireActionPermission("supplier_invoice:approve");
  if (!auth.ok) return { ok: false, message: auth.error };
  if (!isValidUuid(input.invoiceId)) {
    return { ok: false, message: "معرف الفاتورة غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("approve_supplier_invoice", {
      p_invoice_id: input.invoiceId,
      p_expected_status: input.expectedStatus,
      p_duplicate_ack_reason: input.duplicateAckReason?.trim() || null,
    });
    if (error) {
      if (isManualDuplicateRpcError(error.message)) {
        return {
          ok: false,
          code: "MANUAL_DUPLICATE_SUSPECTED",
          message: mapRpcErrorToArabic(error),
        };
      }
      return {
        ok: false,
        code: isStaleStateRpcError(error) ? "STALE_STATE" : undefined,
        message: mapRpcErrorToArabic(error),
      };
    }

    revalidatePath("/procurement/invoices");
    revalidatePath(`/procurement/invoices/${input.invoiceId}`);
    revalidatePath("/projects");
    return {
      ok: true,
      message: "تم اعتماد فاتورة المورد وترحيل التكاليف الفعلية تلقائياً.",
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function rejectSupplierInvoiceAction(input: {
  invoiceId: string;
  expectedStatus: string;
  reason: string;
}): Promise<SupplierInvoiceActionResult> {
  const auth = await requireActionPermission("supplier_invoice:approve");
  if (!auth.ok) return { ok: false, message: auth.error };
  if (!isValidUuid(input.invoiceId)) {
    return { ok: false, message: "معرف الفاتورة غير صالح." };
  }
  if (!input.reason.trim()) {
    return { ok: false, message: "سبب الرفض مطلوب." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("reject_supplier_invoice", {
      p_invoice_id: input.invoiceId,
      p_expected_status: input.expectedStatus,
      p_reason: input.reason.trim(),
    });
    if (error) {
      return {
        ok: false,
        code: isStaleStateRpcError(error) ? "STALE_STATE" : undefined,
        message: mapRpcErrorToArabic(error),
      };
    }

    revalidatePath("/procurement/invoices");
    revalidatePath(`/procurement/invoices/${input.invoiceId}`);
    return { ok: true, message: "تم رفض فاتورة المورد." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function markSupplierInvoicePaidAction(input: {
  invoiceId: string;
  expectedStatus: string;
  paymentRef: string;
}): Promise<SupplierInvoiceActionResult> {
  const auth = await requireActionPermission("supplier_invoice:pay");
  if (!auth.ok) return { ok: false, message: auth.error };
  if (!isValidUuid(input.invoiceId)) {
    return { ok: false, message: "معرف الفاتورة غير صالح." };
  }
  if (!input.paymentRef.trim()) {
    return { ok: false, message: "مرجع السداد مطلوب." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("mark_supplier_invoice_paid", {
      p_invoice_id: input.invoiceId,
      p_expected_status: input.expectedStatus,
      p_payment_ref: input.paymentRef.trim(),
    });
    if (error) {
      return {
        ok: false,
        code: isStaleStateRpcError(error) ? "STALE_STATE" : undefined,
        message: mapRpcErrorToArabic(error),
      };
    }

    revalidatePath("/procurement/invoices");
    revalidatePath(`/procurement/invoices/${input.invoiceId}`);
    return { ok: true, message: "تم تسجيل سداد فاتورة المورد بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function voidSupplierInvoiceAction(input: {
  invoiceId: string;
  expectedStatus: string;
  reason: string;
}): Promise<SupplierInvoiceActionResult> {
  const auth = await requireActionPermission("supplier_invoice:void");
  if (!auth.ok) return { ok: false, message: auth.error };
  if (!isValidUuid(input.invoiceId)) {
    return { ok: false, message: "معرف الفاتورة غير صالح." };
  }
  if (!input.reason.trim()) {
    return { ok: false, message: "سبب الإلغاء العكسي مطلوب." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("void_supplier_invoice", {
      p_invoice_id: input.invoiceId,
      p_expected_status: input.expectedStatus,
      p_reason: input.reason.trim(),
    });
    if (error) {
      return {
        ok: false,
        code: isStaleStateRpcError(error) ? "STALE_STATE" : undefined,
        message: mapRpcErrorToArabic(error),
      };
    }

    revalidatePath("/procurement/invoices");
    revalidatePath(`/procurement/invoices/${input.invoiceId}`);
    revalidatePath("/projects");
    return {
      ok: true,
      message: "تم إلغاء الفاتورة وعكس قيود التكاليف الفعلية بنجاح.",
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}
