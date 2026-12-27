"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import {
  deriveBoqTitle,
  isBoqDiscipline,
  mapDisciplineToSpecialty,
  normalizeBoqDescription,
} from "@/lib/boq-parser";
import { isValidUuid } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  BoqImportItemPayload,
  BoqImportMode,
  BoqImportRpcResult,
} from "@/lib/types";

export interface ImportProjectBoqInput {
  projectId: string;
  mode: BoqImportMode;
  filename: string;
  fileSha256: string;
  sheets: string[];
  excludedCount: number;
  items: BoqImportItemPayload[];
}

export interface ImportProjectBoqActionResult {
  ok: boolean;
  message: string;
  data?: BoqImportRpcResult;
}

const SHA256_REGEX = /^[0-9a-f]{64}$/i;
const MAX_ITEMS_PER_IMPORT = 10_000;

function mapImportRpcErrorToArabic(errorMessage: string | undefined): string {
  const msg = errorMessage ?? "";

  // If the database already returned our structured Arabic message ("CODE: رسالة عربية"),
  // strip the internal code prefix and present the Arabic message cleanly.
  const structuredMatch = /^([A-Z0-9_]+):\s*(.+)$/.exec(msg.trim());
  if (structuredMatch) {
    const [, code, detail] = structuredMatch;
    switch (code) {
      case "UNAUTHENTICATED":
      case "FORBIDDEN":
      case "INVALID_IMPORT_ID":
      case "INVALID_PROJECT_ID":
      case "INVALID_EXCLUDED_COUNT":
      case "INVALID_MODE":
      case "INVALID_FILENAME":
      case "INVALID_FILE_HASH":
      case "EMPTY_ITEMS":
      case "PROJECT_NOT_FOUND":
      case "BOQ_ALREADY_EXISTS":
      case "NO_EXISTING_BOQ":
      case "NEW_VERSION_BLOCKED":
      case "INVALID_ITEM_ROW":
      case "MISSING_ITEM_CODE":
      case "DUPLICATE_ITEM_CODE":
      case "MISSING_TITLE":
      case "MISSING_UNIT":
      case "MISSING_QTY":
      case "INVALID_QTY":
      case "ZERO_QTY_NOT_FLAGGED":
      case "MISSING_UNIT_PRICE":
      case "INVALID_UNIT_PRICE":
      case "INVALID_DISCIPLINE":
      case "INVALID_MEASUREMENT_TYPE":
        return detail.trim();
      default:
        break;
    }
  }

  if (msg.includes("boq_items_project_id_item_code_version_number_key")) {
    return "يوجد كود بند مكرر داخل نفس الإصدار. تم التراجع عن عملية الاستيراد بالكامل.";
  }
  if (msg.includes("boq_items_contract_qty_check")) {
    return "توجد كمية غير صالحة (صفر بدون تمييز بند صفري أو قيمة سالبة). تم التراجع عن عملية الاستيراد بالكامل.";
  }
  if (msg.includes("Could not find the function public.import_project_boq_items")) {
    return "دالة الاستيراد في قاعدة البيانات غير مفعّلة بعد. يرجى تطبيق ترحيل قاعدة البيانات أولاً.";
  }

  return "تعذر إتمام عملية استيراد جدول الكميات حالياً. لم يتم حفظ أي بنود، يرجى المحاولة مرة أخرى.";
}

export async function importProjectBoqAction(
  input: ImportProjectBoqInput
): Promise<ImportProjectBoqActionResult> {
  // 1) Server-side RBAC check (never trusts client role or user ID)
  const auth = await requireActionPermission("boq:import");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  // 2) Validate envelope parameters
  if (!isValidUuid(input.projectId)) {
    return { ok: false, message: "معرف المشروع غير صالح." };
  }

  if (input.mode !== "initial" && input.mode !== "new_version") {
    return {
      ok: false,
      message: "وضع الاستيراد يجب أن يكون استيراد أولي أو إصدار جديد.",
    };
  }

  const filename =
    typeof input.filename === "string" ? input.filename.trim() : "";
  if (!filename || filename.length > 260) {
    return { ok: false, message: "اسم ملف الإكسل غير صالح." };
  }

  const fileSha256 =
    typeof input.fileSha256 === "string"
      ? input.fileSha256.trim().toLowerCase()
      : "";
  if (!SHA256_REGEX.test(fileSha256)) {
    return { ok: false, message: "بصمة الملف (SHA-256) غير صالحة." };
  }

  if (
    typeof input.excludedCount !== "number" ||
    !Number.isInteger(input.excludedCount) ||
    input.excludedCount < 0
  ) {
    return {
      ok: false,
      message: "عدد الصفوف المستبعدة يجب أن يكون عدداً صحيحاً غير سالب.",
    };
  }

  if (!Array.isArray(input.items) || input.items.length === 0) {
    return {
      ok: false,
      message: "يجب وجود بند واحد صالح على الأقل للاستيراد.",
    };
  }

  if (input.items.length > MAX_ITEMS_PER_IMPORT) {
    return {
      ok: false,
      message: `تجاوز عدد البنود الحد الأقصى المسموح به في عملية واحدة (${MAX_ITEMS_PER_IMPORT} بند).`,
    };
  }

  const sheets = Array.isArray(input.sheets)
    ? input.sheets
        .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        .map((s) => s.trim().slice(0, 120))
    : [];

  // 3) Normalize & validate items on the server before invoking the atomic DB RPC
  const seenCodes = new Set<string>();
  const sanitizedItems: Array<Record<string, unknown>> = [];

  for (let i = 0; i < input.items.length; i++) {
    const raw = input.items[i];
    const rowNum = i + 1;

    const itemCode =
      typeof raw?.item_code === "string" ? raw.item_code.trim() : "";
    if (!itemCode) {
      return { ok: false, message: `كود البند مفقود في الصف رقم ${rowNum}.` };
    }
    if (seenCodes.has(itemCode)) {
      return {
        ok: false,
        message: `كود البند مكرر داخل ملف الاستيراد: ${itemCode}.`,
      };
    }
    seenCodes.add(itemCode);

    const description = normalizeBoqDescription(
      typeof raw?.description === "string" && raw.description.trim()
        ? raw.description
        : typeof raw?.title === "string"
          ? raw.title
          : ""
    );
    const title = deriveBoqTitle(description);
    if (!title) {
      return {
        ok: false,
        message: `وصف البند مفقود للبند ${itemCode}.`,
      };
    }

    const unit = typeof raw?.unit === "string" ? raw.unit.trim() : "";
    if (!unit) {
      return {
        ok: false,
        message: `وحدة القياس مفقودة للبند ${itemCode}.`,
      };
    }

    const qty = raw?.contract_qty;
    if (typeof qty !== "number" || !Number.isFinite(qty) || qty < 0) {
      return {
        ok: false,
        message: `كمية العقد غير صالحة للبند ${itemCode}.`,
      };
    }

    const isZeroQty = raw?.is_zero_qty === true;
    if (qty === 0 && !isZeroQty) {
      return {
        ok: false,
        message: `البند ${itemCode} له كمية تساوي صفراً بدون تفعيل علامة بند صفري (is_zero_qty).`,
      };
    }

    const unitPrice = raw?.contract_unit_price;
    if (
      typeof unitPrice !== "number" ||
      !Number.isFinite(unitPrice) ||
      unitPrice < 0
    ) {
      return {
        ok: false,
        message: `سعر الوحدة التعاقدي غير صالح للبند ${itemCode}.`,
      };
    }

    const discipline = isBoqDiscipline(raw?.discipline)
      ? raw.discipline
      : "general";
    const specialty = mapDisciplineToSpecialty(discipline);
    const measurementType =
      raw?.measurement_type === "lump_sum" ? "lump_sum" : "quantity";

    sanitizedItems.push({
      item_code: itemCode,
      title,
      description,
      unit,
      contract_qty: qty,
      contract_unit_price: unitPrice,
      discipline,
      specialty,
      measurement_type: measurementType,
      is_zero_qty: qty === 0 ? true : false,
      section_code:
        typeof raw?.section_code === "string" && raw.section_code.trim()
          ? raw.section_code.trim()
          : null,
      approved_manufacturers:
        typeof raw?.approved_manufacturers === "string" &&
        raw.approved_manufacturers.trim()
          ? raw.approved_manufacturers.trim()
          : null,
    });
  }

  // 4) Execute single atomic transaction via DB RPC under caller's authenticated session
  try {
    const supabase = await createSupabaseServerClient();
    const importId = randomUUID();

    const { data, error } = await supabase.rpc("import_project_boq_items", {
      p_import_id: importId,
      p_project_id: input.projectId,
      p_mode: input.mode,
      p_filename: filename,
      p_file_sha256: fileSha256,
      p_sheets: sheets,
      p_items: sanitizedItems,
      p_excluded_count: input.excludedCount,
    });

    if (error) {
      return {
        ok: false,
        message: mapImportRpcErrorToArabic(error.message),
      };
    }

    const result = data as BoqImportRpcResult;

    revalidatePath("/projects");
    revalidatePath(`/projects/${input.projectId}`);
    revalidatePath(`/projects/${input.projectId}/import-boq`);
    revalidatePath("/daily-logs");

    return {
      ok: true,
      message: `تم استيراد ${result.inserted_count} بند بنجاح في الإصدار رقم ${result.version_number}.`,
      data: result,
    };
  } catch {
    return {
      ok: false,
      message:
        "تعذر الاتصال بقاعدة البيانات لإتمام الاستيراد. لم يتم حفظ أي بيانات.",
    };
  }
}
