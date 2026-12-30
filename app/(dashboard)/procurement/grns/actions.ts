"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { isStaleStateRpcError } from "@/lib/procurement-3way";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface GrnLineInput {
  po_line_id: string;
  received_qty: number;
  accepted_qty: number;
  rejected_qty: number;
  rejection_reason?: string | null;
}

export interface GrnActionResult {
  ok: boolean;
  message: string;
  code?: "STALE_STATE";
  id?: string;
}

export async function createGrnAction(input: {
  projectId: string;
  poId: string;
  receivedDate: string;
  deliveryNoteRef?: string | null;
  notes?: string | null;
  lines: GrnLineInput[];
}): Promise<GrnActionResult> {
  const auth = await requireActionPermission("grn:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.projectId) || !isValidUuid(input.poId)) {
    return { ok: false, message: "معرف المشروع أو أمر الشراء غير صالح." };
  }
  if (!input.receivedDate.trim()) {
    return { ok: false, message: "تاريخ الاستلام مطلوب." };
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    return { ok: false, message: "يجب إدخال بند واحد على الأقل للاستلام." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("create_grn", {
      p_project_id: input.projectId,
      p_po_id: input.poId,
      p_received_date: input.receivedDate.trim(),
      p_lines: input.lines,
      p_delivery_note_ref: input.deliveryNoteRef?.trim() || null,
      p_notes: input.notes?.trim() || null,
    });

    if (error) {
      return {
        ok: false,
        code: isStaleStateRpcError(error) ? "STALE_STATE" : undefined,
        message: mapRpcErrorToArabic(error),
      };
    }

    const row = data as { id?: string } | null;
    revalidatePath("/procurement/grns");
    return {
      ok: true,
      message: "تم إنشاء مسودة إذن الاستلام بنجاح.",
      id: typeof row?.id === "string" ? row.id : undefined,
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم لإنشاء إذن الاستلام." };
  }
}

export async function confirmGrnAction(input: {
  grnId: string;
  expectedStatus: string;
}): Promise<GrnActionResult> {
  const auth = await requireActionPermission("grn:write");
  if (!auth.ok) return { ok: false, message: auth.error };
  if (!isValidUuid(input.grnId)) {
    return { ok: false, message: "معرف إذن الاستلام غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("confirm_grn", {
      p_grn_id: input.grnId,
      p_expected_status: input.expectedStatus,
    });
    if (error) {
      return {
        ok: false,
        code: isStaleStateRpcError(error) ? "STALE_STATE" : undefined,
        message: mapRpcErrorToArabic(error),
      };
    }

    revalidatePath("/procurement/grns");
    revalidatePath(`/procurement/grns/${input.grnId}`);
    revalidatePath("/procurement/purchase-orders");
    return { ok: true, message: "تم اعتماد إذن الاستلام وتحديث حالة أمر الشراء." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}

export async function cancelGrnAction(input: {
  grnId: string;
  expectedStatus: string;
  reason: string;
}): Promise<GrnActionResult> {
  const auth = await requireActionPermission("grn:write");
  if (!auth.ok) return { ok: false, message: auth.error };
  if (!isValidUuid(input.grnId)) {
    return { ok: false, message: "معرف إذن الاستلام غير صالح." };
  }
  if (!input.reason.trim()) {
    return { ok: false, message: "سبب إلغاء إذن الاستلام مطلوب." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("cancel_grn", {
      p_grn_id: input.grnId,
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

    revalidatePath("/procurement/grns");
    revalidatePath(`/procurement/grns/${input.grnId}`);
    revalidatePath("/procurement/purchase-orders");
    return { ok: true, message: "تم إلغاء إذن الاستلام بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم." };
  }
}
