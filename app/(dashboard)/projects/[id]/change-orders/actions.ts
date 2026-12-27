"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import {
  normalizeNumericString,
  parseNonNegativeNumber,
} from "@/lib/number-input";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { ApproveChangeOrderItemInput, BoqDiscipline } from "@/lib/types";

export interface ChangeOrderActionResult {
  ok: boolean;
  message: string;
  id?: string;
  affectedBoqItems?: number;
}

const VALID_BOQ_DISCIPLINES = new Set<string>([
  "electrical",
  "mechanical",
  "plumbing",
  "fire_fighting",
  "low_current",
  "civil",
  "finishing",
  "general",
]);

const SIGNED_NUMERIC_REGEX = /^-?(?:\d+\.?\d*|\.\d+)$/;

function parseSignedNumber(
  raw: string | number | null | undefined,
  fieldLabel: string
): { ok: true; value: number } | { ok: false; error: string } {
  if (raw === null || raw === undefined) {
    return { ok: false, error: `يرجى إدخال قيمة صالحة لحقل ${fieldLabel}.` };
  }
  let num: number;
  if (typeof raw === "number") {
    num = raw;
  } else {
    const normalized = normalizeNumericString(raw);
    if (!normalized || !SIGNED_NUMERIC_REGEX.test(normalized)) {
      return {
        ok: false,
        error: `قيمة ${fieldLabel} يجب أن تكون رقماً صالحاً.`,
      };
    }
    num = Number(normalized);
  }
  if (!Number.isFinite(num)) {
    return {
      ok: false,
      error: `قيمة ${fieldLabel} يجب أن تكون رقماً صالحاً.`,
    };
  }
  return { ok: true, value: num };
}

function revalidateChangeOrderPaths(projectId: string) {
  revalidatePath("/projects");
  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/change-orders`);
  revalidatePath(`/projects/${projectId}/ipcs`);
}

export interface CreateChangeOrderActionInput {
  projectId: string;
  coNumber: string;
  description: string;
  scheduleImpactDays: string | number;
  submit: boolean;
}

export async function createChangeOrderAction(
  input: CreateChangeOrderActionInput
): Promise<ChangeOrderActionResult> {
  const auth = await requireActionPermission("change_orders:create");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(input.projectId)) {
    return { ok: false, message: "معرف المشروع غير صالح." };
  }

  const coNumber = typeof input.coNumber === "string" ? input.coNumber.trim() : "";
  if (!coNumber || coNumber.length > 80) {
    return {
      ok: false,
      message: "رقم أمر التغيير مطلوب ويجب ألا يتجاوز 80 حرفاً.",
    };
  }

  const description =
    typeof input.description === "string" ? input.description.trim() : "";
  if (!description || description.length > 2000) {
    return {
      ok: false,
      message: "وصف أمر التغيير مطلوب ويجب ألا يتجاوز 2000 حرف.",
    };
  }

  const parsedDays = parseNonNegativeNumber(input.scheduleImpactDays, {
    fieldLabel: "الأثر الزمني (بالأيام)",
    allowEmptyAsZero: true,
    integer: true,
  });
  if (!parsedDays.ok) {
    return { ok: false, message: parsedDays.error };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("create_change_order", {
      p_project_id: input.projectId,
      p_co_number: coNumber,
      p_description: description,
      p_schedule_impact_days: parsedDays.value,
      p_submit: Boolean(input.submit),
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(
          error,
          "تعذر إنشاء أمر التغيير حالياً. يرجى مراجعة البيانات والمحاولة مرة أخرى."
        ),
      };
    }

    revalidateChangeOrderPaths(input.projectId);

    return {
      ok: true,
      message: input.submit
        ? "تم إنشاء أمر التغيير وإرساله للاعتماد بنجاح."
        : "تم حفظ أمر التغيير كمسودة بنجاح.",
      id: typeof data === "string" ? data : undefined,
    };
  } catch {
    return {
      ok: false,
      message: "تعذر الاتصال بالخادم لإنشاء أمر التغيير.",
    };
  }
}

export async function submitChangeOrderAction(input: {
  projectId: string;
  changeOrderId: string;
}): Promise<ChangeOrderActionResult> {
  const auth = await requireActionPermission("change_orders:create");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (
    !isValidUuid(input.projectId) ||
    !isValidUuid(input.changeOrderId)
  ) {
    return { ok: false, message: "معرف المشروع أو أمر التغيير غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("submit_change_order", {
      p_change_order_id: input.changeOrderId,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(
          error,
          "تعذر إرسال أمر التغيير للاعتماد حالياً."
        ),
      };
    }

    revalidateChangeOrderPaths(input.projectId);

    return {
      ok: true,
      message: "تم إرسال أمر التغيير للاعتماد بنجاح.",
      id: typeof data === "string" ? data : undefined,
    };
  } catch {
    return {
      ok: false,
      message: "تعذر الاتصال بالخادم لإرسال أمر التغيير.",
    };
  }
}

export interface RejectChangeOrderActionInput {
  projectId: string;
  changeOrderId: string;
  reason: string;
}

export async function rejectChangeOrderAction(
  input: RejectChangeOrderActionInput
): Promise<ChangeOrderActionResult> {
  const auth = await requireActionPermission("change_orders:approve");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (
    !isValidUuid(input.projectId) ||
    !isValidUuid(input.changeOrderId)
  ) {
    return { ok: false, message: "معرف المشروع أو أمر التغيير غير صالح." };
  }

  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!reason || reason.length > 1000) {
    return {
      ok: false,
      message: "سبب رفض أمر التغيير مطلوب ويجب ألا يتجاوز 1000 حرف.",
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("reject_change_order", {
      p_change_order_id: input.changeOrderId,
      p_reason: reason,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(
          error,
          "تعذر رفض أمر التغيير حالياً."
        ),
      };
    }

    revalidateChangeOrderPaths(input.projectId);

    return {
      ok: true,
      message: "تم رفض أمر التغيير وتسجيل سبب الرفض بنجاح.",
      id: typeof data === "string" ? data : undefined,
    };
  } catch {
    return {
      ok: false,
      message: "تعذر الاتصال بالخادم لرفض أمر التغيير.",
    };
  }
}

export interface ApproveChangeOrderDraftItem {
  mode: "existing" | "new";
  boqItemId?: string;
  qtyDelta?: string | number;
  contractUnitPrice?: string | number;
  itemCode?: string;
  title?: string;
  description?: string;
  unit?: string;
  contractQty?: string | number;
  discipline?: string;
}

export interface ApproveChangeOrderActionInput {
  projectId: string;
  changeOrderId: string;
  includeItems: boolean;
  items?: ApproveChangeOrderDraftItem[];
}

export async function approveChangeOrderAction(
  input: ApproveChangeOrderActionInput
): Promise<ChangeOrderActionResult> {
  const auth = await requireActionPermission("change_orders:approve");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (
    !isValidUuid(input.projectId) ||
    !isValidUuid(input.changeOrderId)
  ) {
    return { ok: false, message: "معرف المشروع أو أمر التغيير غير صالح." };
  }

  let payloadItems: ApproveChangeOrderItemInput[] | null = null;

  if (input.includeItems) {
    const rawItems = Array.isArray(input.items) ? input.items : [];
    if (rawItems.length === 0) {
      return {
        ok: false,
        message:
          "يرجى إضافة بند واحد على الأقل أو إلغاء خيار تعديل بنود جدول الكميات.",
      };
    }

    const validated: ApproveChangeOrderItemInput[] = [];
    const seenExistingIds = new Set<string>();
    const seenNewCodes = new Set<string>();

    for (let i = 0; i < rawItems.length; i++) {
      const row = rawItems[i];
      const rowNum = i + 1;

      if (row.mode === "existing") {
        if (!row.boqItemId || !isValidUuid(row.boqItemId)) {
          return {
            ok: false,
            message: `يرجى اختيار بند جدول كميات صالح في الصف رقم ${rowNum}.`,
          };
        }
        if (seenExistingIds.has(row.boqItemId)) {
          return {
            ok: false,
            message: `البند في الصف رقم ${rowNum} مكرر.`,
          };
        }
        seenExistingIds.add(row.boqItemId);

        const itemPayload: ApproveChangeOrderItemInput = {
          boq_item_id: row.boqItemId,
        };

        const rawDelta =
          row.qtyDelta !== undefined && row.qtyDelta !== null
            ? String(row.qtyDelta).trim()
            : "";
        if (rawDelta !== "") {
          const parsedDelta = parseSignedNumber(
            row.qtyDelta,
            `فرق الكمية (صف ${rowNum})`
          );
          if (!parsedDelta.ok) {
            return { ok: false, message: parsedDelta.error };
          }
          itemPayload.qty_delta = parsedDelta.value;
        }

        const rawPrice =
          row.contractUnitPrice !== undefined && row.contractUnitPrice !== null
            ? String(row.contractUnitPrice).trim()
            : "";
        if (rawPrice !== "") {
          const parsedPrice = parseNonNegativeNumber(row.contractUnitPrice, {
            fieldLabel: `سعر الوحدة (صف ${rowNum})`,
          });
          if (!parsedPrice.ok) {
            return { ok: false, message: parsedPrice.error };
          }
          itemPayload.contract_unit_price = parsedPrice.value;
        }

        if (
          itemPayload.qty_delta === undefined &&
          itemPayload.contract_unit_price === undefined
        ) {
          return {
            ok: false,
            message: `يرجى إدخال فرق الكمية أو سعر الوحدة الجديد في الصف رقم ${rowNum}.`,
          };
        }

        validated.push(itemPayload);
      } else {
        const itemCode =
          typeof row.itemCode === "string" ? row.itemCode.trim() : "";
        const title = typeof row.title === "string" ? row.title.trim() : "";
        const unit = typeof row.unit === "string" ? row.unit.trim() : "";
        const description =
          typeof row.description === "string" ? row.description.trim() : "";

        if (!itemCode) {
          return {
            ok: false,
            message: `كود البند الجديد مطلوب في الصف رقم ${rowNum}.`,
          };
        }
        const normalizedCode = itemCode.toLowerCase();
        if (seenNewCodes.has(normalizedCode)) {
          return {
            ok: false,
            message: `كود البند الجديد في الصف رقم ${rowNum} مكرر.`,
          };
        }
        seenNewCodes.add(normalizedCode);

        if (!title) {
          return {
            ok: false,
            message: `عنوان البند الجديد مطلوب في الصف رقم ${rowNum}.`,
          };
        }
        if (!unit) {
          return {
            ok: false,
            message: `وحدة البند الجديد مطلوبة في الصف رقم ${rowNum}.`,
          };
        }

        const parsedQty = parseNonNegativeNumber(row.contractQty, {
          fieldLabel: `كمية البند الجديد (صف ${rowNum})`,
        });
        if (!parsedQty.ok) {
          return { ok: false, message: parsedQty.error };
        }

        const parsedPrice = parseNonNegativeNumber(row.contractUnitPrice, {
          fieldLabel: `سعر وحدة البند الجديد (صف ${rowNum})`,
        });
        if (!parsedPrice.ok) {
          return { ok: false, message: parsedPrice.error };
        }

        const discipline: BoqDiscipline =
          row.discipline && VALID_BOQ_DISCIPLINES.has(row.discipline)
            ? (row.discipline as BoqDiscipline)
            : "general";

        validated.push({
          item_code: itemCode,
          title,
          description: description || title,
          unit,
          contract_qty: parsedQty.value,
          contract_unit_price: parsedPrice.value,
          discipline,
        });
      }
    }

    payloadItems = validated;
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("approve_change_order", {
      p_change_order_id: input.changeOrderId,
      p_items: payloadItems,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(
          error,
          "تعذر اعتماد أمر التغيير حالياً."
        ),
      };
    }

    const result = data as {
      id?: string;
      affected_boq_items?: number;
    } | null;

    revalidateChangeOrderPaths(input.projectId);

    const affected =
      typeof result?.affected_boq_items === "number"
        ? result.affected_boq_items
        : 0;

    return {
      ok: true,
      message:
        affected > 0
          ? `تم اعتماد أمر التغيير وتحديث ${affected} بند في جدول الكميات بنجاح.`
          : "تم اعتماد أمر التغيير بنجاح.",
      id: typeof result?.id === "string" ? result.id : undefined,
      affectedBoqItems: affected,
    };
  } catch {
    return {
      ok: false,
      message: "تعذر الاتصال بالخادم لاعتماد أمر التغيير.",
    };
  }
}
