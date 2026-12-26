"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { getRiyadhTodayISO, isValidUuid } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface LogActionResult {
  ok: boolean;
  alreadyChanged?: boolean;
  message: string;
}

export interface SaveSiteDailyLogDraftInput {
  id?: string | null;
  project_id: string | null;
  boq_item_id: string | null;
  log_date: string;
  executed_qty: number;
  labor_count: number;
  notes: string;
  submitImmediately: boolean;
}

export interface ApproveSiteDailyLogInput {
  id: string;
  boq_item_id: string | null;
  executed_qty: number;
  consultant_approved_qty: number;
  billed_qty: number;
}

export interface RejectSiteDailyLogInput {
  id: string;
  reason: string;
}

function parseNonNegativeNumber(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return value;
}

function parseNonNegativeInteger(value: unknown): number | null {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value < 0
  ) {
    return null;
  }
  return value;
}

function normalizeOptionalUuid(value: unknown): string | null | "invalid" {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  if (typeof value !== "string") {
    return "invalid";
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  return isValidUuid(trimmed) ? trimmed : "invalid";
}

function mapRpcErrorToArabic(errorMessage: string | undefined): {
  alreadyChanged?: boolean;
  message: string;
} {
  const msg = errorMessage ?? "";
  if (msg.includes("INVALID_STATUS")) {
    return {
      alreadyChanged: true,
      message:
        "لا يمكن تنفيذ هذا الإجراء لأن حالة التقرير تغيرت بالفعل أو لم يُقدّم للاعتماد بعد.",
    };
  }
  if (msg.includes("SELF_APPROVAL_FORBIDDEN")) {
    return {
      message: "لا يمكنك اعتماد أو مراجعة تقرير قمت بإنشائه بنفسك.",
    };
  }
  if (msg.includes("REASON_REQUIRED")) {
    return {
      message: "يجب إدخال سبب الرفض قبل تأكيد رفض التقرير.",
    };
  }
  if (msg.includes("BOQ_REQUIRED")) {
    return {
      message: "يجب اختيار بند جدول الكميات (BOQ) قبل اعتماد التقرير.",
    };
  }
  if (msg.includes("INVALID_BOQ_PROJECT")) {
    return {
      message: "بند جدول الكميات المحدد لا ينتمي إلى هذا المشروع.",
    };
  }
  if (msg.includes("INVALID_QUANTITIES")) {
    return {
      message:
        "الكميات المدخلة غير صالحة؛ تحقق من أن المفوتر ≤ معتمد الاستشاري ≤ المنفذ.",
    };
  }
  if (msg.includes("NOT_FOUND")) {
    return {
      alreadyChanged: true,
      message: "تعذر العثور على التقرير اليومي المطلوب.",
    };
  }
  if (msg.includes("FORBIDDEN") || msg.includes("UNAUTHENTICATED")) {
    return {
      message: "ليس لديك صلاحية لتنفيذ هذا الإجراء.",
    };
  }
  return {
    message: "تعذر تنفيذ الإجراء حالياً. يرجى المحاولة مرة أخرى.",
  };
}

function revalidateDailyLogPaths(projectId?: string | null) {
  revalidatePath("/daily-logs");
  revalidatePath("/");
  revalidatePath("/projects");
  if (projectId && isValidUuid(projectId)) {
    revalidatePath(`/projects/${projectId}`);
  }
}

/**
 * Creates a new site daily log draft (or submits immediately) for site_engineer.
 * Enforces created_by = auth.profile.id on the server and via RLS.
 */
export async function createSiteDailyLogAction(
  input: SaveSiteDailyLogDraftInput
): Promise<LogActionResult> {
  const auth = await requireActionPermission("daily_logs:create_own");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (input.submitImmediately) {
    const submitAuth = await requireActionPermission("daily_logs:submit_own");
    if (!submitAuth.ok) {
      return { ok: false, message: submitAuth.error };
    }
  }

  const projectId = normalizeOptionalUuid(input?.project_id);
  const boqItemId = normalizeOptionalUuid(input?.boq_item_id);
  if (projectId === "invalid" || !projectId) {
    return { ok: false, message: "يرجى اختيار المشروع المرتبط باليومية." };
  }
  if (boqItemId === "invalid") {
    return { ok: false, message: "بند جدول الكميات المحدد غير صالح." };
  }

  const logDate =
    typeof input?.log_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.log_date)
      ? input.log_date
      : getRiyadhTodayISO();

  const executedQty = parseNonNegativeNumber(input?.executed_qty);
  const laborCount = parseNonNegativeInteger(input?.labor_count);
  if (executedQty === null || laborCount === null) {
    return {
      ok: false,
      message: "يرجى إدخال أرقام صحيحة للكمية المنفذة وعدد العمالة (0 أو أكثر).",
    };
  }

  const notes = typeof input?.notes === "string" ? input.notes.trim() : "";
  if (!notes) {
    return { ok: false, message: "يرجى كتابة ملخص الأعمال والملاحظات الميدانية." };
  }
  if (notes.length > 4000) {
    return { ok: false, message: "نص الملاحظات طويل جداً (الحد الأقصى 4000 حرف)." };
  }

  const targetStatus = input.submitImmediately ? "submitted" : "draft";

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.from("site_daily_logs").insert({
      project_id: projectId,
      boq_item_id: boqItemId,
      log_date: logDate,
      executed_qty: executedQty,
      labor_count: laborCount,
      notes,
      source_channel: "web",
      status: targetStatus,
      created_by: auth.profile.id,
    });

    if (error) {
      return {
        ok: false,
        message: "تعذر حفظ يومية الموقع. تحقق من صلاحيات المشروع وحاول مرة أخرى.",
      };
    }

    revalidateDailyLogPaths(projectId);

    return {
      ok: true,
      message: input.submitImmediately
        ? "تم إنشاء اليومية وتقديمها للاعتماد بنجاح."
        : "تم حفظ يومية الموقع كمسودة بنجاح.",
    };
  } catch {
    return {
      ok: false,
      message: "حدث خطأ غير متوقع أثناء حفظ يومية الموقع.",
    };
  }
}

/**
 * Updates an existing own 'draft' daily log (and optionally submits it).
 */
export async function updateOwnDraftDailyLogAction(
  input: SaveSiteDailyLogDraftInput
): Promise<LogActionResult> {
  const auth = await requireActionPermission("daily_logs:create_own");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (input.submitImmediately) {
    const submitAuth = await requireActionPermission("daily_logs:submit_own");
    if (!submitAuth.ok) {
      return { ok: false, message: submitAuth.error };
    }
  }

  const logId = typeof input?.id === "string" ? input.id.trim() : "";
  if (!isValidUuid(logId)) {
    return { ok: false, message: "معرف التقرير غير صالح." };
  }

  const projectId = normalizeOptionalUuid(input?.project_id);
  const boqItemId = normalizeOptionalUuid(input?.boq_item_id);
  if (projectId === "invalid" || !projectId) {
    return { ok: false, message: "يرجى اختيار المشروع المرتبط باليومية." };
  }
  if (boqItemId === "invalid") {
    return { ok: false, message: "بند جدول الكميات المحدد غير صالح." };
  }

  const logDate =
    typeof input?.log_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.log_date)
      ? input.log_date
      : getRiyadhTodayISO();

  const executedQty = parseNonNegativeNumber(input?.executed_qty);
  const laborCount = parseNonNegativeInteger(input?.labor_count);
  if (executedQty === null || laborCount === null) {
    return {
      ok: false,
      message: "يرجى إدخال أرقام صحيحة للكمية المنفذة وعدد العمالة (0 أو أكثر).",
    };
  }

  const notes = typeof input?.notes === "string" ? input.notes.trim() : "";
  if (!notes) {
    return { ok: false, message: "يرجى كتابة ملخص الأعمال والملاحظات الميدانية." };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const { data, error } = await supabase
      .from("site_daily_logs")
      .update({
        project_id: projectId,
        boq_item_id: boqItemId,
        log_date: logDate,
        executed_qty: executedQty,
        labor_count: laborCount,
        notes,
      })
      .eq("id", logId)
      .eq("created_by", auth.profile.id)
      .eq("status", "draft")
      .select("id");

    if (error) {
      return {
        ok: false,
        message: "تعذر تحديث المسودة حالياً. يرجى المحاولة مرة أخرى.",
      };
    }

    if (!data || data.length === 0) {
      return {
        ok: false,
        alreadyChanged: true,
        message: "لا يمكن تعديل هذه اليومية (إما أنها ليست مسودتك أو تم تقديمها بالفعل).",
      };
    }

    if (input.submitImmediately) {
      const { error: submitError } = await supabase.rpc("submit_daily_log", {
        log_id: logId,
      });
      if (submitError) {
        const mapped = mapRpcErrorToArabic(submitError.message);
        return { ok: false, ...mapped };
      }
    }

    revalidateDailyLogPaths(projectId);

    return {
      ok: true,
      message: input.submitImmediately
        ? "تم تحديث المسودة وتقديمها للاعتماد بنجاح."
        : "تم حفظ تعديلات المسودة بنجاح.",
    };
  } catch {
    return {
      ok: false,
      message: "حدث خطأ غير متوقع أثناء تحديث المسودة.",
    };
  }
}

/**
 * Submits the caller's own draft daily log (draft -> submitted).
 */
export async function submitOwnDailyLogAction(
  logId: string
): Promise<LogActionResult> {
  const auth = await requireActionPermission("daily_logs:submit_own");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(logId)) {
    return { ok: false, message: "معرف التقرير غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("submit_daily_log", {
      log_id: logId,
    });

    if (error) {
      const mapped = mapRpcErrorToArabic(error.message);
      return { ok: false, ...mapped };
    }

    revalidateDailyLogPaths();
    return {
      ok: true,
      message: "تم تقديم اليومية للمراجعة والاعتماد بنجاح.",
    };
  } catch {
    return {
      ok: false,
      message: "حدث خطأ غير متوقع أثناء تقديم اليومية.",
    };
  }
}

/**
 * Moves an unowned incoming WhatsApp/webhook draft (created_by IS NULL) into 'submitted'
 * so reviewers (admin, pm, tech_office) can approve or reject it via approve_or_reject_daily_log.
 */
export async function submitWhatsappDraftLogAction(
  logId: string
): Promise<LogActionResult> {
  const auth = await requireActionPermission("daily_logs:submit_unowned");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(logId)) {
    return { ok: false, message: "معرف التقرير غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("submit_daily_log", {
      log_id: logId,
    });

    if (error) {
      const mapped = mapRpcErrorToArabic(error.message);
      return { ok: false, ...mapped };
    }

    revalidateDailyLogPaths();
    return {
      ok: true,
      message: "تم تحويل يومية الواتساب إلى «مقدّم للاعتماد» للمراجعة.",
    };
  } catch {
    return {
      ok: false,
      message: "حدث خطأ غير متوقع أثناء تحويل اليومية للمراجعة.",
    };
  }
}

/**
 * Approves a submitted daily log exclusively through the atomic approve_or_reject_daily_log RPC.
 */
export async function approveSiteDailyLog(
  input: ApproveSiteDailyLogInput
): Promise<LogActionResult> {
  const auth = await requireActionPermission("daily_logs:approve");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!input || typeof input !== "object" || !isValidUuid(input.id)) {
    return { ok: false, message: "بيانات اعتماد التقرير غير صالحة." };
  }

  const executedQty = parseNonNegativeNumber(input.executed_qty);
  const consultantApprovedQty = parseNonNegativeNumber(
    input.consultant_approved_qty
  );
  const billedQty = parseNonNegativeNumber(input.billed_qty);

  if (
    executedQty === null ||
    consultantApprovedQty === null ||
    billedQty === null
  ) {
    return {
      ok: false,
      message: "يجب إدخال كميات رقمية صالحة أكبر من أو تساوي صفر.",
    };
  }

  if (consultantApprovedQty > executedQty) {
    return {
      ok: false,
      message:
        "الكمية المعتمدة من الاستشاري يجب أن تكون أقل من أو تساوي الكمية المنفذة.",
    };
  }

  if (billedQty > consultantApprovedQty) {
    return {
      ok: false,
      message:
        "الكمية المفوترة يجب أن تكون أقل من أو تساوي الكمية المعتمدة من الاستشاري.",
    };
  }

  const normalizedBoqItemId = normalizeOptionalUuid(input.boq_item_id);
  if (normalizedBoqItemId === "invalid") {
    return {
      ok: false,
      message: "معرف بند جدول الكميات غير صالح.",
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("approve_or_reject_daily_log", {
      log_id: input.id,
      decision: "approved",
      reason: null,
      p_boq_item_id: normalizedBoqItemId,
      p_executed_qty: executedQty,
      p_consultant_approved_qty: consultantApprovedQty,
      p_billed_qty: billedQty,
    });

    if (error) {
      const mapped = mapRpcErrorToArabic(error.message);
      return { ok: false, ...mapped };
    }

    revalidateDailyLogPaths();
    return {
      ok: true,
      message: "تم اعتماد التقرير وتسجيله في سجل التدقيق بنجاح.",
    };
  } catch {
    return {
      ok: false,
      message: "حدث خطأ غير متوقع أثناء اعتماد التقرير.",
    };
  }
}

/**
 * Rejects a submitted daily log exclusively through the atomic approve_or_reject_daily_log RPC.
 * Requires a non-empty rejection reason.
 */
export async function rejectSiteDailyLog(
  input: RejectSiteDailyLogInput
): Promise<LogActionResult> {
  const auth = await requireActionPermission("daily_logs:approve");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  const id = typeof input?.id === "string" ? input.id.trim() : "";
  if (!isValidUuid(id)) {
    return { ok: false, message: "معرف التقرير غير صالح." };
  }

  const reason = typeof input?.reason === "string" ? input.reason.trim() : "";
  if (!reason) {
    return {
      ok: false,
      message: "يجب إدخال سبب الرفض قبل تأكيد رفض التقرير.",
    };
  }
  if (reason.length > 1000) {
    return {
      ok: false,
      message: "سبب الرفض طويل جداً (الحد الأقصى 1000 حرف).",
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("approve_or_reject_daily_log", {
      log_id: id,
      decision: "rejected",
      reason,
    });

    if (error) {
      const mapped = mapRpcErrorToArabic(error.message);
      return { ok: false, ...mapped };
    }

    revalidateDailyLogPaths();
    return {
      ok: true,
      message: "تم رفض التقرير وتسجيل سبب الرفض في سجل التدقيق.",
    };
  } catch {
    return {
      ok: false,
      message: "حدث خطأ غير متوقع أثناء رفض التقرير.",
    };
  }
}
