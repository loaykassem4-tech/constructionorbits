"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { roundHalfUp2 } from "@/lib/financial-calculations";
import { isValidUuid } from "@/lib/format";
import { parseNonNegativeNumber } from "@/lib/number-input";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const ALLOWED_PROJECT_STATUSES = new Set(["active", "planning", "on_hold"]);
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export type CreateProjectClientMode = "existing" | "new";

export interface CreateProjectActionInput {
  project_code: string;
  project_name: string;
  location?: string | null;
  baseline_start_date?: string | null;
  baseline_end_date?: string | null;
  status?: string | null;
  advance_payment_amount?: string | number | null;
  client_mode: CreateProjectClientMode;
  client_id?: string | null;
  client_name?: string | null;
  vat_number?: string | null;
  commercial_reg?: string | null;
  client_phone?: string | null;
  client_email?: string | null;
  client_address?: string | null;
  parent_project_id?: string | null;
}

export interface CreateProjectActionResult {
  ok: boolean;
  message: string;
  projectId?: string;
}

function cleanOptionalText(
  value: string | null | undefined,
  maxLength = 240
): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

function cleanOptionalDate(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed;
}

export async function createProjectWithClientAction(
  input: CreateProjectActionInput
): Promise<CreateProjectActionResult> {
  // 1) Server-side RBAC check (never trust client UI)
  const auth = await requireActionPermission("projects:create");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  // 2) Validate project core fields
  const projectCode = cleanOptionalText(input.project_code, 80);
  if (!projectCode) {
    return { ok: false, message: "يرجى إدخال كود المشروع." };
  }

  const projectName = cleanOptionalText(input.project_name, 200);
  if (!projectName) {
    return { ok: false, message: "يرجى إدخال اسم المشروع." };
  }

  const location = cleanOptionalText(input.location, 240);
  const startDate = cleanOptionalDate(input.baseline_start_date);
  const endDate = cleanOptionalDate(input.baseline_end_date);

  if (startDate && !ISO_DATE_REGEX.test(startDate)) {
    return { ok: false, message: "صيغة تاريخ البداية الأساسي غير صالحة." };
  }
  if (endDate && !ISO_DATE_REGEX.test(endDate)) {
    return { ok: false, message: "صيغة تاريخ النهاية الأساسي غير صالحة." };
  }
  if (startDate && endDate && endDate < startDate) {
    return {
      ok: false,
      message: "تاريخ النهاية الأساسي يجب أن يكون بعد أو مساوياً لتاريخ البداية.",
    };
  }

  const rawStatus =
    typeof input.status === "string" && input.status.trim()
      ? input.status.trim().toLowerCase()
      : "active";
  const status = ALLOWED_PROJECT_STATUSES.has(rawStatus) ? rawStatus : "active";

  // 3) Normalize Arabic-Indic digits & validate non-negative advance payment
  const parsedAdvance = parseNonNegativeNumber(input.advance_payment_amount, {
    fieldLabel: "الدفعة المقدمة",
    allowEmptyAsZero: true,
  });
  if (!parsedAdvance.ok) {
    return { ok: false, message: parsedAdvance.error };
  }
  const advanceAmount = roundHalfUp2(parsedAdvance.value);

  // 4) Strict XOR between existing client vs new client
  if (input.client_mode !== "existing" && input.client_mode !== "new") {
    return { ok: false, message: "يرجى تحديد طريقة اختيار العميل." };
  }

  let clientId: string | null = null;
  let clientName: string | null = null;
  let vatNumber: string | null = null;
  let commercialReg: string | null = null;
  let clientPhone: string | null = null;
  let clientEmail: string | null = null;
  let clientAddress: string | null = null;

  if (input.client_mode === "existing") {
    if (!isValidUuid(input.client_id)) {
      return { ok: false, message: "يرجى اختيار عميل حالي صالح." };
    }
    clientId = input.client_id.trim();
  } else {
    clientName = cleanOptionalText(input.client_name, 200);
    if (!clientName) {
      return { ok: false, message: "يرجى إدخال اسم العميل الجديد." };
    }
    vatNumber = cleanOptionalText(input.vat_number, 40);
    commercialReg = cleanOptionalText(input.commercial_reg, 40);
    clientPhone = cleanOptionalText(input.client_phone, 40);
    clientEmail = cleanOptionalText(input.client_email, 160);
    clientAddress = cleanOptionalText(input.client_address, 300);
  }

  // 4.5) Optional parent_project_id (single-level sub-project)
  let parentProjectId: string | null = null;
  if (
    typeof input.parent_project_id === "string" &&
    input.parent_project_id.trim().length > 0
  ) {
    if (!isValidUuid(input.parent_project_id)) {
      return { ok: false, message: "معرف المشروع الرئيسي غير صالح." };
    }
    parentProjectId = input.parent_project_id.trim();
  }

  // 5) Execute atomic DB RPC under authenticated user session
  try {
    const supabase = await createSupabaseServerClient();
    const rpcPayload: Record<string, unknown> = {
      p_project_code: projectCode,
      p_project_name: projectName,
      p_location: location,
      p_baseline_start_date: startDate,
      p_baseline_end_date: endDate,
      p_status: status,
      p_advance_payment_amount: advanceAmount,
      p_client_id: clientId,
      p_client_name: clientName,
      p_vat_number: vatNumber,
      p_commercial_reg: commercialReg,
      p_client_phone: clientPhone,
      p_client_email: clientEmail,
      p_client_address: clientAddress,
    };
    if (parentProjectId !== null) {
      rpcPayload.p_parent_project_id = parentProjectId;
    }

    const { data, error } = await supabase.rpc(
      "create_project_with_client",
      rpcPayload
    );

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(
          error,
          "تعذر إنشاء المشروع حالياً. يرجى مراجعة البيانات والمحاولة مرة أخرى."
        ),
      };
    }

    const projectId = typeof data === "string" ? data : undefined;

    revalidatePath("/projects");
    if (parentProjectId) {
      revalidatePath(`/projects/${parentProjectId}`);
    }
    revalidatePath("/daily-logs");

    return {
      ok: true,
      message: parentProjectId
        ? `تم إنشاء المشروع الفرعي "${projectName}" بنجاح.`
        : `تم إنشاء المشروع "${projectName}" بنجاح.`,
      projectId,
    };
  } catch {
    return {
      ok: false,
      message: "تعذر الاتصال بالخادم لإنشاء المشروع. يرجى المحاولة مرة أخرى.",
    };
  }
}
