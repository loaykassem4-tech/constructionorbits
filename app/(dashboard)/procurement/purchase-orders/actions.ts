"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import {
  isStaleStateRpcError,
  type PoCostCategory,
  type ProcurementVatMode,
} from "@/lib/procurement-3way";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface PoLineInput {
  boq_item_id: string | null;
  cost_category: PoCostCategory;
  description: string;
  unit: string;
  ordered_qty: number;
  unit_price_sar: number;
}

export interface PoActionResult {
  ok: boolean;
  message: string;
  code?: "STALE_STATE";
  id?: string;
}

export async function createPurchaseOrderAction(input: {
  projectId: string;
  supplierName: string;
  supplierVatNo?: string | null;
  vatMode: ProcurementVatMode;
  procurementItemId?: string | null;
  notes?: string | null;
  lines: PoLineInput[];
}): Promise<PoActionResult> {
  const auth = await requireActionPermission("po:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.projectId)) {
    return { ok: false, message: "معرف المشروع غير صالح." };
  }
  if (!input.supplierName.trim()) {
    return { ok: false, message: "اسم المورد مطلوب." };
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    return { ok: false, message: "يجب إضافة بند واحد على الأقل لأمر الشراء." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("create_purchase_order", {
      p_project_id: input.projectId,
      p_supplier_name: input.supplierName.trim(),
      p_supplier_vat_no: input.supplierVatNo?.trim() || null,
      p_vat_mode: input.vatMode,
      p_lines: input.lines,
      p_procurement_item_id: input.procurementItemId || null,
      p_notes: input.notes?.trim() || null,
    });

    if (error) {
      return { ok: false, message: mapRpcErrorToArabic(error) };
    }

    const row = data as { id?: string } | null;
    revalidatePath("/procurement/purchase-orders");
    return {
      ok: true,
      message: "تم إنشاء أمر الشراء بنجاح.",
      id: typeof row?.id === "string" ? row.id : undefined,
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم لإنشاء أمر الشراء." };
  }
}

export async function submitPurchaseOrderAction(input: {
  poId: string;
  expectedStatus: string;
}): Promise<PoActionResult> {
  const auth = await requireActionPermission("po:write");
  if (!auth.ok) return { ok: false, message: auth.error };
  if (!isValidUuid(input.poId)) return { ok: false, message: "معرف أمر الشراء غير صالح." };

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("submit_purchase_order", {
      p_po_id: input.poId,
      p_expected_status: input.expectedStatus,
    });
    if (error) {
      return {
        ok: false,
        code: isStaleStateRpcError(error) ? "STALE_STATE" : undefined,
        message: mapRpcErrorToArabic(error),
      };
    }

    revalidatePath("/procurement/purchase-orders");
    revalidatePath(`/procurement/purchase-orders/${input.poId}`);
    return { ok: true, message: "تم إرسال أمر الشراء للاعتماد بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function approvePurchaseOrderAction(input: {
  poId: string;
  expectedStatus: string;
}): Promise<PoActionResult> {
  const auth = await requireActionPermission("po:approve");
  if (!auth.ok) return { ok: false, message: auth.error };
  if (!isValidUuid(input.poId)) return { ok: false, message: "معرف أمر الشراء غير صالح." };

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("approve_purchase_order", {
      p_po_id: input.poId,
      p_expected_status: input.expectedStatus,
    });
    if (error) {
      return {
        ok: false,
        code: isStaleStateRpcError(error) ? "STALE_STATE" : undefined,
        message: mapRpcErrorToArabic(error),
      };
    }

    revalidatePath("/procurement/purchase-orders");
    revalidatePath(`/procurement/purchase-orders/${input.poId}`);
    revalidatePath("/procurement/grns");
    return { ok: true, message: "تم اعتماد وإصدار أمر الشراء بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function closeOrCancelPurchaseOrderAction(input: {
  poId: string;
  expectedStatus: string;
  action: "close" | "cancel";
  reason: string;
}): Promise<PoActionResult> {
  const auth = await requireActionPermission("po:approve");
  if (!auth.ok) return { ok: false, message: auth.error };
  if (!isValidUuid(input.poId)) return { ok: false, message: "معرف أمر الشراء غير صالح." };
  if (!input.reason.trim()) return { ok: false, message: "السبب مطلوب." };

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("close_or_cancel_purchase_order", {
      p_po_id: input.poId,
      p_expected_status: input.expectedStatus,
      p_action: input.action,
      p_reason: input.reason.trim(),
    });
    if (error) {
      return {
        ok: false,
        code: isStaleStateRpcError(error) ? "STALE_STATE" : undefined,
        message: mapRpcErrorToArabic(error),
      };
    }

    revalidatePath("/procurement/purchase-orders");
    revalidatePath(`/procurement/purchase-orders/${input.poId}`);
    return {
      ok: true,
      message:
        input.action === "close"
          ? "تم إغلاق أمر الشراء بنجاح."
          : "تم إلغاء أمر الشراء بنجاح.",
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}
