"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface SubcontractorActionResult {
  ok: boolean;
  message: string;
}

export async function createSubcontractorAction(input: {
  nameAr: string;
  nameEn?: string | null;
  crNumber?: string | null;
  vatNumber?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  notes?: string | null;
}): Promise<SubcontractorActionResult> {
  const auth = await requireActionPermission("subcontractors:manage");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  const nameAr = (input.nameAr ?? "").trim();
  if (!nameAr) {
    return { ok: false, message: "اسم المقاول بالعربية مطلوب." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("create_subcontractor", {
    p_name_ar: nameAr,
    p_name_en: input.nameEn?.trim() || null,
    p_cr_number: input.crNumber?.trim() || null,
    p_vat_number: input.vatNumber?.trim() || null,
    p_contact_name: input.contactName?.trim() || null,
    p_contact_phone: input.contactPhone?.trim() || null,
    p_contact_email: input.contactEmail?.trim() || null,
    p_notes: input.notes?.trim() || null,
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath("/subcontractors");
  revalidatePath("/subcontracts");
  return { ok: true, message: "تمت إضافة مقاول الباطن بنجاح." };
}

export async function updateSubcontractorAction(input: {
  subcontractorId: string;
  nameAr: string;
  nameEn?: string | null;
  crNumber?: string | null;
  vatNumber?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  notes?: string | null;
  isActive: boolean;
}): Promise<SubcontractorActionResult> {
  const auth = await requireActionPermission("subcontractors:manage");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(input.subcontractorId)) {
    return { ok: false, message: "معرف المقاول غير صالح." };
  }

  const nameAr = (input.nameAr ?? "").trim();
  if (!nameAr) {
    return { ok: false, message: "اسم المقاول بالعربية مطلوب." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("update_subcontractor", {
    p_subcontractor_id: input.subcontractorId,
    p_name_ar: nameAr,
    p_name_en: input.nameEn?.trim() || null,
    p_cr_number: input.crNumber?.trim() || null,
    p_vat_number: input.vatNumber?.trim() || null,
    p_contact_name: input.contactName?.trim() || null,
    p_contact_phone: input.contactPhone?.trim() || null,
    p_contact_email: input.contactEmail?.trim() || null,
    p_notes: input.notes?.trim() || null,
    p_is_active: input.isActive,
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath("/subcontractors");
  revalidatePath("/subcontracts");
  return { ok: true, message: "تم تحديث بيانات مقاول الباطن بنجاح." };
}

export async function linkSubcontractorContractAction(input: {
  contractId: string;
  subcontractorId: string | null;
  reason?: string | null;
}): Promise<SubcontractorActionResult> {
  const auth = await requireActionPermission("subcontractors:manage");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (!isValidUuid(input.contractId)) {
    return { ok: false, message: "معرف عقد الباطن غير صالح." };
  }
  if (input.subcontractorId !== null && !isValidUuid(input.subcontractorId)) {
    return { ok: false, message: "معرف المقاول غير صالح." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("link_subcontractor_contract", {
    p_contract_id: input.contractId,
    p_subcontractor_id: input.subcontractorId,
    p_reason: input.reason?.trim() || null,
  });

  if (error) {
    return { ok: false, message: mapRpcErrorToArabic(error.message) };
  }

  revalidatePath("/subcontractors");
  revalidatePath("/subcontracts");
  revalidatePath(`/subcontracts/${input.contractId}`);
  return {
    ok: true,
    message: input.subcontractorId
      ? "تم ربط العقد بالمقاول يدوياً وتوثيقه في سجل التدقيق."
      : "تم فك ربط العقد وتوثيقه في سجل التدقيق.",
  };
}
