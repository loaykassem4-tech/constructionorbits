"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface SaveGeneratedDraftActivityPayload {
  activityCode: string;
  boqLineUid: string | null;
  boqItemId: string | null;
  boqVersion: number | null;
  wbsTrade: string;
  wbsCategory: string;
  taskType: "TT_Task" | "TT_Mile" | "TT_FinMile";
  taskName: string;
  plannedQty: number | null;
  unit: string | null;
  productivityRate: number | null;
  rateSource: string;
  crews: number;
  durationDays: number | null;
  manualReason: string | null;
  assumptions: string[];
  warnings: unknown[];
  sortOrder: number;
}

export interface SaveGeneratedDraftLinkPayload {
  predecessorCode: string;
  successorCode: string;
  predType: "PR_FS" | "PR_SS" | "PR_FF" | "PR_SF";
  lagDays: number;
  linkSource: string;
  isAssumed: boolean;
}

export interface SaveGeneratedScheduleDraftInput {
  projectId: string;
  boqVersion: number;
  dataDate: string;
  projectStartDate: string;
  calendarConfig: Record<string, unknown>;
  tradeSequence: string[];
  tradeLinks: unknown[];
  warnings: unknown[];
  activities: SaveGeneratedDraftActivityPayload[];
  links: SaveGeneratedDraftLinkPayload[];
}

export interface ScheduleDraftActionResult {
  ok: boolean;
  message: string;
  draftId?: string;
}

/**
 * Atomic draft save RPC wrapper.
 * Strictly restricted to `admin`, `pm`, `tech_office` (`projects:write`).
 * Blocks saving while ANY `TT_Task` activity has missing duration.
 */
export async function saveGeneratedScheduleDraftAction(
  input: SaveGeneratedScheduleDraftInput
): Promise<ScheduleDraftActionResult> {
  const auth = await requireActionPermission("projects:write");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (
    auth.profile.role !== "admin" &&
    auth.profile.role !== "pm" &&
    auth.profile.role !== "tech_office"
  ) {
    return { ok: false, message: "غير مصرح لك بحفظ مسودة الجدول الزمني." };
  }

  if (!isValidUuid(input.projectId)) {
    return { ok: false, message: "معرف المشروع غير صالح." };
  }

  const missingCount = input.activities.filter(
    (a) =>
      a.taskType === "TT_Task" &&
      (a.durationDays === null ||
        !Number.isFinite(a.durationDays) ||
        a.durationDays < 1)
  ).length;

  if (missingCount > 0) {
    return {
      ok: false,
      message: `لا يمكن الحفظ بينما يوجد ${missingCount} نشاط بدون مدة زمنية.`,
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("save_generated_schedule_draft", {
      p_project_id: input.projectId,
      p_boq_version: input.boqVersion,
      p_data_date: input.dataDate,
      p_project_start_date: input.projectStartDate,
      p_calendar_config: input.calendarConfig ?? {},
      p_trade_sequence: input.tradeSequence ?? [],
      p_trade_links: input.tradeLinks ?? [],
      p_warnings: input.warnings ?? [],
      p_activities: input.activities,
      p_links: input.links,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر حفظ مسودة الجدول الزمني."),
      };
    }

    const row = data as { draft_id?: string } | null;
    revalidatePath(`/projects/${input.projectId}/activities`);

    return {
      ok: true,
      message: "تم حفظ مسودة الجدول الزمني بنجاح.",
      draftId: row?.draft_id,
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم لحفظ المسودة." };
  }
}

/**
 * Separate confirmed action to promote a saved draft to 'active'.
 * Never modifies imported P6 schedules or `project_activities`.
 */
export async function activateGeneratedScheduleDraftAction(input: {
  projectId: string;
  draftId: string;
}): Promise<ScheduleDraftActionResult> {
  const auth = await requireActionPermission("projects:write");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  if (
    auth.profile.role !== "admin" &&
    auth.profile.role !== "pm" &&
    auth.profile.role !== "tech_office"
  ) {
    return { ok: false, message: "غير مصرح لك بتفعيل مسودة الجدول الزمني." };
  }

  if (!isValidUuid(input.projectId) || !isValidUuid(input.draftId)) {
    return { ok: false, message: "معرف المشروع أو المسودة غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("activate_generated_schedule_draft", {
      p_draft_id: input.draftId,
    });

    if (error) {
      return {
        ok: false,
        message: mapRpcErrorToArabic(error, "تعذر تفعيل مسودة الجدول الزمني."),
      };
    }

    revalidatePath(`/projects/${input.projectId}/activities`);

    return {
      ok: true,
      message: "تم تفعيل الجدول الزمني بنجاح.",
      draftId: input.draftId,
    };
  } catch {
    return { ok: false, message: "تعذر الاتصال بالخادم لتفعيل الجدول." };
  }
}
