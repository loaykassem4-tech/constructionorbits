"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { roundHalfUp2 } from "@/lib/financial-calculations";
import { parseNonNegativeNumber } from "@/lib/number-input";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const ALLOWED_CATALOG_WRITE_ROLES = new Set([
  "admin",
  "procurement",
  "tech_office",
]);
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export interface AddMaterialCatalogPriceActionInput {
  item_code: string;
  name_ar: string;
  name_en?: string | null;
  discipline: string;
  unit: string;
  unit_price: string | number;
  supplier_name?: string | null;
  effective_date?: string | null;
  deactivate_previous?: boolean;
}

export interface AddMaterialCatalogPriceActionResult {
  ok: boolean;
  message: string;
}

function cleanOptionalText(
  value: string | null | undefined,
  maxLength = 200
): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

export async function addMaterialCatalogPriceAction(
  input: AddMaterialCatalogPriceActionInput
): Promise<AddMaterialCatalogPriceActionResult> {
  // 1) Authenticate & enforce exact DB RPC role list (admin, procurement, tech_office)
  const auth = await requireActionPermission("projects:read");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!ALLOWED_CATALOG_WRITE_ROLES.has(auth.profile.role)) {
    return {
      ok: false,
      message:
        "غير مصرح لك بإضافة أو تحديث أسعار كتالوج المواد. هذه الصلاحية متاحة فقط لمدير النظام، المشتريات، والمكتب الفني.",
    };
  }

  // 2) Validate inputs
  const itemCode = cleanOptionalText(input.item_code, 80);
  if (!itemCode) {
    return { ok: false, message: "يرجى إدخال كود المادة." };
  }

  const nameAr = cleanOptionalText(input.name_ar, 200);
  if (!nameAr) {
    return { ok: false, message: "يرجى إدخال اسم المادة بالعربية." };
  }

  const discipline = cleanOptionalText(input.discipline, 60);
  if (!discipline) {
    return { ok: false, message: "يرجى اختيار التخصص." };
  }

  const unit = cleanOptionalText(input.unit, 40);
  if (!unit) {
    return { ok: false, message: "يرجى إدخال وحدة القياس." };
  }

  const parsedPrice = parseNonNegativeNumber(input.unit_price, {
    fieldLabel: "سعر الوحدة",
  });
  if (!parsedPrice.ok) {
    return { ok: false, message: parsedPrice.error };
  }
  const unitPrice = roundHalfUp2(parsedPrice.value);

  const effectiveDate = cleanOptionalText(input.effective_date, 20);
  if (effectiveDate && !ISO_DATE_REGEX.test(effectiveDate)) {
    return { ok: false, message: "صيغة تاريخ السريان غير صالحة." };
  }

  const nameEn = cleanOptionalText(input.name_en, 200);
  const supplierName = cleanOptionalText(input.supplier_name, 200);
  const deactivatePrevious = input.deactivate_previous !== false;

  // 3) Call RPC under authenticated user session
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("add_material_catalog_price", {
      p_item_code: itemCode,
      p_name_ar: nameAr,
      p_discipline: discipline,
      p_unit: unit,
      p_unit_price: unitPrice,
      p_name_en: nameEn,
      p_supplier_name: supplierName,
      p_effective_date: effectiveDate,
      p_deactivate_previous: deactivatePrevious,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(
          error,
          "تعذر إضافة السعر إلى كتالوج المواد حالياً."
        ),
      };
    }

    revalidatePath("/materials");
    revalidatePath("/projects");

    return {
      ok: true,
      message: `تم إضافة السعر الجديد للمادة "${nameAr}" (${itemCode}) بنجاح.`,
    };
  } catch {
    return {
      ok: false,
      message: "تعذر الاتصال بالخادم لإضافة السعر. يرجى المحاولة مرة أخرى.",
    };
  }
}
