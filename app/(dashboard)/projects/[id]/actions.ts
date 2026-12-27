"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { parseNonNegativeNumber } from "@/lib/number-input";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface BoqCostMaterialLinkInput {
  material_price_id: string;
  qty_per_unit: string | number;
}

export interface UpsertBoqCostBreakdownActionInput {
  projectId: string;
  boqItemId: string;
  materialMode: "manual" | "catalog";
  materialUnitCost: string | number;
  laborUnitCost: string | number;
  equipmentUnitCost: string | number;
  subcontractorUnitCost: string | number;
  wastePct: string | number;
  overheadPct: string | number;
  contingencyPct: string | number;
  notes?: string | null;
  reason?: string | null;
  materials?: BoqCostMaterialLinkInput[];
}

export interface UpsertBoqCostBreakdownActionResult {
  ok: boolean;
  message: string;
  budgetUnitCost?: number;
}

export async function upsertBoqCostBreakdownAction(
  input: UpsertBoqCostBreakdownActionInput
): Promise<UpsertBoqCostBreakdownActionResult> {
  // 1) Server-side RBAC check
  const auth = await requireActionPermission("costing:write");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  // 2) Validate IDs
  if (!isValidUuid(input.projectId) || !isValidUuid(input.boqItemId)) {
    return { ok: false, message: "معرف المشروع أو بند جدول الكميات غير صالح." };
  }

  // 3) Normalize & validate numeric fields (Arabic-Indic supported, negatives rejected)
  const parsedLabor = parseNonNegativeNumber(input.laborUnitCost, {
    fieldLabel: "تكلفة العمالة للوحدة",
    allowEmptyAsZero: true,
  });
  if (!parsedLabor.ok) return { ok: false, message: parsedLabor.error };

  const parsedEquip = parseNonNegativeNumber(input.equipmentUnitCost, {
    fieldLabel: "تكلفة المعدات للوحدة",
    allowEmptyAsZero: true,
  });
  if (!parsedEquip.ok) return { ok: false, message: parsedEquip.error };

  const parsedSub = parseNonNegativeNumber(input.subcontractorUnitCost, {
    fieldLabel: "تكلفة مقاول الباطن للوحدة",
    allowEmptyAsZero: true,
  });
  if (!parsedSub.ok) return { ok: false, message: parsedSub.error };

  const parsedWaste = parseNonNegativeNumber(input.wastePct, {
    fieldLabel: "نسبة الهالك",
    allowEmptyAsZero: true,
    max: 100,
  });
  if (!parsedWaste.ok) return { ok: false, message: parsedWaste.error };

  const parsedOverhead = parseNonNegativeNumber(input.overheadPct, {
    fieldLabel: "نسبة المصاريف غير المباشرة",
    allowEmptyAsZero: true,
    max: 100,
  });
  if (!parsedOverhead.ok) return { ok: false, message: parsedOverhead.error };

  const parsedContingency = parseNonNegativeNumber(input.contingencyPct, {
    fieldLabel: "نسبة الاحتياطي",
    allowEmptyAsZero: true,
    max: 100,
  });
  if (!parsedContingency.ok) {
    return { ok: false, message: parsedContingency.error };
  }

  let manualMaterialCost = 0;
  let materialsPayload: Array<{
    material_price_id: string;
    qty_per_unit: number;
  }> | null = null;

  if (input.materialMode === "catalog") {
    const rawLinks = Array.isArray(input.materials) ? input.materials : [];
    if (rawLinks.length === 0) {
      return {
        ok: false,
        message: "يرجى إضافة مادة واحدة على الأقل من الكتالوج أو اختيار الإدخال اليدوي.",
      };
    }

    const seen = new Set<string>();
    const validated: Array<{ material_price_id: string; qty_per_unit: number }> =
      [];

    for (let i = 0; i < rawLinks.length; i++) {
      const link = rawLinks[i];
      if (!isValidUuid(link.material_price_id)) {
        return {
          ok: false,
          message: `يرجى اختيار مادة صالحة في الصف رقم ${i + 1}.`,
        };
      }
      if (seen.has(link.material_price_id)) {
        return {
          ok: false,
          message: "لا يمكن تكرار نفس المادة من الكتالوج داخل نفس البند.",
        };
      }
      seen.add(link.material_price_id);

      const parsedQty = parseNonNegativeNumber(link.qty_per_unit, {
        fieldLabel: `الكمية لكل وحدة (صف ${i + 1})`,
        strictlyPositive: true,
      });
      if (!parsedQty.ok) return { ok: false, message: parsedQty.error };

      validated.push({
        material_price_id: link.material_price_id,
        qty_per_unit: parsedQty.value,
      });
    }

    materialsPayload = validated;
  } else {
    const parsedMaterial = parseNonNegativeNumber(input.materialUnitCost, {
      fieldLabel: "تكلفة المواد للوحدة",
      allowEmptyAsZero: true,
    });
    if (!parsedMaterial.ok) return { ok: false, message: parsedMaterial.error };
    manualMaterialCost = parsedMaterial.value;
  }

  const notes =
    typeof input.notes === "string" && input.notes.trim()
      ? input.notes.trim().slice(0, 1000)
      : null;
  const reason =
    typeof input.reason === "string" && input.reason.trim()
      ? input.reason.trim().slice(0, 1000)
      : null;

  // 4) Execute RPC under authenticated user session
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("upsert_boq_cost_breakdown", {
      p_boq_item_id: input.boqItemId,
      p_material_unit_cost: manualMaterialCost,
      p_labor_unit_cost: parsedLabor.value,
      p_equipment_unit_cost: parsedEquip.value,
      p_subcontractor_unit_cost: parsedSub.value,
      p_waste_pct: parsedWaste.value,
      p_overhead_pct: parsedOverhead.value,
      p_contingency_pct: parsedContingency.value,
      p_productivity_rate_id: null,
      p_notes: notes,
      p_materials: materialsPayload,
      p_reason: reason,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(
          error,
          "تعذر حفظ تحليل التكلفة حالياً. يرجى مراجعة البيانات والمحاولة مرة أخرى."
        ),
      };
    }

    const result = data as { budget_unit_cost?: number } | null;

    revalidatePath("/projects");
    revalidatePath(`/projects/${input.projectId}`);

    return {
      ok: true,
      message: "تم حفظ تحليل تكلفة البند وتحديث الميزانية بنجاح.",
      budgetUnitCost:
        typeof result?.budget_unit_cost === "number"
          ? result.budget_unit_cost
          : undefined,
    };
  } catch {
    return {
      ok: false,
      message: "تعذر الاتصال بالخادم لحفظ تحليل التكلفة.",
    };
  }
}
