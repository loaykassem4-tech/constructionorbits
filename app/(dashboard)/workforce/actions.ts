"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { parseNonNegativeNumber } from "@/lib/number-input";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  sumAllowancesBreakdown,
  type PermanentAllowancesBreakdown,
} from "@/lib/workforce";

export interface ActionResult {
  ok: boolean;
  message: string;
}

export interface UpsertWorkerInput {
  id?: string | null;
  worker_code: string;
  full_name: string;
  specialty: string;
  phone?: string | null;
  worker_type: "temporary" | "permanent";
  is_active?: boolean;
  default_daily_rate?: string | number | null;
  base_monthly_salary?: string | number | null;
  monthly_gov_fees?: string | number | null;
  monthly_other_allowances?: string | number | null;
  allowances_breakdown?: PermanentAllowancesBreakdown | null;
  use_breakdown?: boolean;
  paid_months_per_year?: string | number | null;
  effective_work_months_per_year?: string | number | null;
  work_days_per_month?: string | number | null;
  notes?: string | null;
}

export async function upsertWorkerAction(
  input: UpsertWorkerInput
): Promise<ActionResult> {
  const auth = await requireActionPermission("workforce:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!input.worker_code?.trim() || !input.full_name?.trim() || !input.specialty?.trim()) {
    return { ok: false, message: "كود العامل والاسم والتخصص حقول مطلوبة." };
  }

  let govFees = 0;
  let otherAllowances = 0;
  let breakdown: PermanentAllowancesBreakdown = {};

  if (input.worker_type === "permanent") {
    if (input.use_breakdown && input.allowances_breakdown) {
      breakdown = input.allowances_breakdown;
      const sums = sumAllowancesBreakdown(breakdown);
      govFees = sums.govFees;
      otherAllowances = sums.otherAllowances;
    } else {
      const govCheck = parseNonNegativeNumber(input.monthly_gov_fees, {
        fieldLabel: "المصاريف الحكومية الشهرية",
        allowEmptyAsZero: true,
      });
      const otherCheck = parseNonNegativeNumber(input.monthly_other_allowances, {
        fieldLabel: "المخصصات الشهرية الأخرى",
        allowEmptyAsZero: true,
      });
      if (!govCheck.ok) return { ok: false, message: govCheck.error };
      if (!otherCheck.ok) return { ok: false, message: otherCheck.error };
      govFees = govCheck.value;
      otherAllowances = otherCheck.value;
      breakdown = input.allowances_breakdown ?? {};
    }
  }

  const baseCheck = parseNonNegativeNumber(input.base_monthly_salary, {
    fieldLabel: "الراتب الشهري الأساسي",
    allowEmptyAsZero: true,
  });
  const dailyCheck = parseNonNegativeNumber(input.default_daily_rate, {
    fieldLabel: "الأجر اليومي الافتراضي",
    allowEmptyAsZero: true,
  });
  const paidMonthsCheck = parseNonNegativeNumber(input.paid_months_per_year, {
    fieldLabel: "الأشهر المدفوعة سنوياً",
    allowEmptyAsZero: true,
  });
  const effMonthsCheck = parseNonNegativeNumber(
    input.effective_work_months_per_year,
    {
      fieldLabel: "أشهر العمل الفعلية سنوياً",
      allowEmptyAsZero: true,
    }
  );
  const workDaysCheck = parseNonNegativeNumber(input.work_days_per_month, {
    fieldLabel: "أيام العمل الشهرية",
    allowEmptyAsZero: true,
  });

  if (
    !baseCheck.ok ||
    !dailyCheck.ok ||
    !paidMonthsCheck.ok ||
    !effMonthsCheck.ok ||
    !workDaysCheck.ok
  ) {
    return {
      ok: false,
      message: "يرجى التأكد من إدخال قيم رقمية صالحة وغير سالبة.",
    };
  }

  const paidMonths = paidMonthsCheck.value > 0 ? paidMonthsCheck.value : 12;
  const effMonths = effMonthsCheck.value > 0 ? effMonthsCheck.value : 11;
  const workDays = workDaysCheck.value > 0 ? workDaysCheck.value : 26;

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("upsert_worker", {
      p_id: input.id && isValidUuid(input.id) ? input.id : null,
      p_worker_code: input.worker_code.trim(),
      p_full_name: input.full_name.trim(),
      p_specialty: input.specialty.trim(),
      p_worker_type: input.worker_type,
      p_phone: input.phone?.trim() || null,
      p_is_active: input.is_active ?? true,
      p_default_daily_rate: dailyCheck.value,
      p_base_monthly_salary: baseCheck.value,
      p_monthly_gov_fees: govFees,
      p_monthly_other_allowances: otherAllowances,
      p_allowances_breakdown: breakdown,
      p_paid_months_per_year: paidMonths,
      p_effective_work_months_per_year: effMonths,
      p_work_days_per_month: workDays,
      p_notes: input.notes?.trim() || null,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر حفظ بيانات العامل حالياً."),
      };
    }

    revalidatePath("/workforce");
    return { ok: true, message: "تم حفظ بيانات العامل وحساب التكلفة المحمّلة بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم حالياً." };
  }
}

export interface CreatePayrollSheetActionInput {
  sheet_number: string;
  sheet_type: "temporary_weekly" | "permanent_allocation";
  project_id?: string | null;
  period_start: string;
  period_end: string;
  notes?: string | null;
  lines: Array<{
    worker_id: string;
    project_id: string | null;
    is_unallocated: boolean;
    attendance_days?: Record<string, boolean>;
    days_worked: number;
    daily_rate_snapshot?: number;
    overtime_amount?: number;
    deduction_amount?: number;
    advance_amount?: number;
  }>;
}

export async function createPayrollSheetAction(
  input: CreatePayrollSheetActionInput
): Promise<ActionResult> {
  const auth = await requireActionPermission("workforce:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!input.sheet_number?.trim()) {
    return { ok: false, message: "يرجى إدخال رقم الكشف." };
  }
  if (!input.period_start || !input.period_end || input.period_end < input.period_start) {
    return { ok: false, message: "فترة الكشف غير صالحة." };
  }
  if (input.sheet_type === "temporary_weekly" && !isValidUuid(input.project_id)) {
    return { ok: false, message: "يرجى اختيار المشروع لكشف العمالة المؤقتة." };
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    return { ok: false, message: "يرجى إضافة سطر واحد على الأقل للكشف." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("create_or_update_payroll_sheet", {
      p_sheet_number: input.sheet_number.trim(),
      p_sheet_type: input.sheet_type,
      p_project_id:
        input.sheet_type === "temporary_weekly" ? input.project_id : null,
      p_period_start: input.period_start,
      p_period_end: input.period_end,
      p_lines: input.lines,
      p_notes: input.notes?.trim() || null,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر إنشاء كشف الأجور حالياً."),
      };
    }

    revalidatePath("/workforce");
    return { ok: true, message: "تم حفظ مسودة كشف الأجور بنجاح." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم حالياً." };
  }
}

export async function approvePayrollSheetAction(
  sheetId: string,
  idempotencyKey: string
): Promise<ActionResult> {
  const auth = await requireActionPermission("workforce:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(sheetId)) {
    return { ok: false, message: "معرف الكشف غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("approve_payroll_sheet", {
      p_sheet_id: sheetId,
      p_idempotency_key: isValidUuid(idempotencyKey) ? idempotencyKey : null,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر اعتماد كشف الأجور حالياً."),
      };
    }

    revalidatePath("/workforce");
    revalidatePath("/projects");
    return {
      ok: true,
      message:
        "تم اعتماد الكشف وتثبيت الأسعار اليومية وترحيل إجمالي التكلفة لكل مشروع بدون أسماء فردية.",
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم حالياً." };
  }
}

export async function reversePayrollSheetAction(
  sheetId: string,
  reason: string
): Promise<ActionResult> {
  const auth = await requireActionPermission("workforce:write");
  if (!auth.ok) return { ok: false, message: auth.error };

  if (!isValidUuid(sheetId)) {
    return { ok: false, message: "معرف الكشف غير صالح." };
  }
  if (!reason?.trim()) {
    return { ok: false, message: "يرجى إدخال سبب القيد العكسي." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("reverse_payroll_sheet", {
      p_sheet_id: sheetId,
      p_reason: reason.trim(),
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر إنشاء القيد العكسي حالياً."),
      };
    }

    revalidatePath("/workforce");
    revalidatePath("/projects");
    return { ok: true, message: "تم عكس الكشف وإنشاء قيد عكسي سالب في التكاليف الفعلية." };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم حالياً." };
  }
}
