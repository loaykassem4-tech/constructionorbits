"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { parseNonNegativeNumber } from "@/lib/number-input";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  ExpenseVatMode,
  FieldExpenseSubCategory,
  PaymentSource,
} from "@/lib/custodies";

export interface CustodyActionResult {
  ok: boolean;
  message: string;
}

export async function upsertCustodyHolderAction(input: {
  holder_code: string;
  full_name: string;
  role_title?: string | null;
  phone?: string | null;
}): Promise<CustodyActionResult> {
  const auth = await requireActionPermission("custodies:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!input.holder_code?.trim() || !input.full_name?.trim()) {
    return { ok: false, message: "كود المشرف واسمه مطلوبان." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("upsert_custody_holder", {
      p_holder_code: input.holder_code.trim(),
      p_full_name: input.full_name.trim(),
      p_role_title: input.role_title?.trim() || null,
      p_phone: input.phone?.trim() || null,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر حفظ مشرف العهدة."),
      };
    }

    revalidatePath("/custodies");
    return { ok: true, message: "تم تسجيل مشرف العهدة بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم حالياً." };
  }
}

export async function issueCustodyTxAction(input: {
  custody_holder_id: string;
  tx_type:
    | "advance_issued"
    | "reimbursement"
    | "return_to_company"
    | "worker_advance";
  amount: string | number;
  tx_date?: string | null;
  reference_no?: string | null;
  notes?: string | null;
}): Promise<CustodyActionResult> {
  const auth = await requireActionPermission("custodies:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.custody_holder_id)) {
    return { ok: false, message: "يرجى اختيار مشرف العهدة." };
  }

  const amtCheck = parseNonNegativeNumber(input.amount, {
    fieldLabel: "مبلغ الحركة",
  });
  if (!amtCheck.ok || amtCheck.value <= 0) {
    return { ok: false, message: "مبلغ الحركة يجب أن يكون أكبر من صفر." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("issue_custody_tx", {
      p_custody_holder_id: input.custody_holder_id,
      p_tx_type: input.tx_type,
      p_amount: amtCheck.value,
      p_tx_date: input.tx_date || null,
      p_reference_no: input.reference_no?.trim() || null,
      p_notes: input.notes?.trim() || null,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر تسجيل حركة العهدة."),
      };
    }

    revalidatePath("/custodies");
    return { ok: true, message: "تم تسجيل حركة العهدة في الدفتر بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم حالياً." };
  }
}

export async function recordFieldExpenseAction(input: {
  project_id: string;
  cost_date: string;
  expense_sub_category: FieldExpenseSubCategory;
  amount_input: string | number;
  vat_mode: ExpenseVatMode;
  vat_pct?: string | number | null;
  payment_source: PaymentSource;
  custody_holder_id?: string | null;
  description?: string | null;
  reference_no?: string | null;
}): Promise<CustodyActionResult> {
  const auth = await requireActionPermission("custodies:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.project_id)) {
    return { ok: false, message: "يرجى اختيار المشروع." };
  }
  if (
    input.payment_source === "employee_custody" &&
    !isValidUuid(input.custody_holder_id)
  ) {
    return { ok: false, message: "يرجى اختيار مشرف العهدة." };
  }

  const amtCheck = parseNonNegativeNumber(input.amount_input, {
    fieldLabel: "مبلغ المصروف",
  });
  if (!amtCheck.ok || amtCheck.value <= 0) {
    return { ok: false, message: "مبلغ المصروف يجب أن يكون أكبر من صفر." };
  }

  const pctCheck = parseNonNegativeNumber(input.vat_pct, {
    fieldLabel: "نسبة الضريبة",
    allowEmptyAsZero: true,
  });
  if (!pctCheck.ok || pctCheck.value > 100) {
    return { ok: false, message: "نسبة الضريبة يجب أن تكون بين 0 و 100." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("record_field_expense", {
      p_project_id: input.project_id,
      p_cost_date: input.cost_date,
      p_expense_sub_category: input.expense_sub_category,
      p_amount_input: amtCheck.value,
      p_vat_mode: input.vat_mode,
      p_vat_pct: input.vat_mode === "exempt" ? 0 : pctCheck.value,
      p_payment_source: input.payment_source,
      p_custody_holder_id:
        input.payment_source === "employee_custody"
          ? input.custody_holder_id
          : null,
      p_description: input.description?.trim() || null,
      p_reference_no: input.reference_no?.trim() || null,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر تسجيل المصروف الميداني."),
      };
    }

    revalidatePath("/custodies");
    revalidatePath("/projects");
    revalidatePath(`/projects/${input.project_id}`);
    return {
      ok: true,
      message:
        "تم تسجيل المصروف الميداني: الصافي على تكلفة المشروع، والإجمالي شامل الضريبة على حركة العهدة.",
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم حالياً." };
  }
}

export async function recordPayrollPaymentAction(input: {
  sheet_id: string;
  amount: string | number;
  payment_source: PaymentSource;
  custody_holder_id?: string | null;
  reference_no?: string | null;
  notes?: string | null;
}): Promise<CustodyActionResult> {
  const auth = await requireActionPermission("custodies:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(input.sheet_id)) {
    return { ok: false, message: "يرجى اختيار كشف الأجور المعتمد." };
  }
  if (
    input.payment_source === "employee_custody" &&
    !isValidUuid(input.custody_holder_id)
  ) {
    return { ok: false, message: "يرجى اختيار مشرف العهدة." };
  }

  const amtCheck = parseNonNegativeNumber(input.amount, {
    fieldLabel: "مبلغ السداد",
  });
  if (!amtCheck.ok || amtCheck.value <= 0) {
    return { ok: false, message: "مبلغ السداد يجب أن يكون أكبر من صفر." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("record_payroll_payment", {
      p_sheet_id: input.sheet_id,
      p_amount: amtCheck.value,
      p_payment_source: input.payment_source,
      p_custody_holder_id:
        input.payment_source === "employee_custody"
          ? input.custody_holder_id
          : null,
      p_reference_no: input.reference_no?.trim() || null,
      p_notes: input.notes?.trim() || null,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر تسجيل سداد كشف الأجور."),
      };
    }

    revalidatePath("/custodies");
    revalidatePath("/workforce");
    return {
      ok: true,
      message:
        "تم تسجيل حركة السداد (كاش فقط) دون أي تكرار في تكاليف المشروع.",
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم حالياً." };
  }
}
