"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/auth";
import { getRiyadhTodayISO, isValidUuid } from "@/lib/format";
import {
  computeServerKpiSnapshotForReview,
  type ReviewPeriodType,
} from "@/lib/reviews-data";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type ReviewActionResult =
  | { ok: true }
  | { ok: false; error: string };

function cleanErr(err: { message?: string } | null | undefined, fallback: string): string {
  const msg = err?.message?.trim();
  return msg && msg.length > 0 ? msg : fallback;
}

/**
 * Creates or updates a DRAFT performance review.
 * Security invariants:
 * - kpi_snapshot is NEVER accepted from the browser; it is computed strictly on the server
 *   via lib/team-kpis.ts under the caller's RLS session (zero SAR, zero service_role).
 * - Self-review is blocked.
 * - pm may review direct reports ONLY (enforced both here and in RPC).
 */
export async function upsertDraftReviewAction(input: {
  reviewId?: string | null;
  revieweeId: string;
  periodType: ReviewPeriodType;
  periodStart: string;
  periodEnd: string;
  rating: number | null;
  strengths?: string | null;
  improvementNotes?: string | null;
}): Promise<ReviewActionResult> {
  const auth = await requireActionPermission("overview:view");
  if (!auth.ok) return { ok: false, error: auth.error };

  if (auth.profile.role !== "admin" && auth.profile.role !== "pm") {
    return {
      ok: false,
      error: "إنشاء أو تعديل التقييمات مقتصر على الإدارة ومدير المشروع.",
    };
  }

  if (!isValidUuid(input.revieweeId)) {
    return { ok: false, error: "معرف الموظف غير صالح." };
  }

  if (input.revieweeId === auth.profile.id) {
    return { ok: false, error: "لا يمكن تقييم نفسك." };
  }

  if (
    input.rating !== null &&
    (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5)
  ) {
    return { ok: false, error: "التقييم الرقمي يجب أن يكون بين 1 و 5." };
  }

  const supabase = await createSupabaseServerClient();

  if (auth.profile.role === "pm") {
    const { data: rl } = await supabase
      .from("user_reporting_lines")
      .select("user_id")
      .eq("user_id", input.revieweeId)
      .eq("manager_id", auth.profile.id)
      .maybeSingle();

    if (!rl) {
      return {
        ok: false,
        error: "مدير المشروع يقيّم مرؤوسيه المباشرين فقط.",
      };
    }
  }

  const { data: revieweeProfile } = await supabase
    .from("user_profiles")
    .select("role")
    .eq("id", input.revieweeId)
    .maybeSingle();

  const kpiSnapshot = await computeServerKpiSnapshotForReview(supabase, {
    revieweeId: input.revieweeId,
    revieweeRole: String(revieweeProfile?.role ?? "site_engineer"),
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    todayIso: getRiyadhTodayISO(),
  });

  const { error } = await supabase.rpc("upsert_draft_performance_review", {
    p_review_id: input.reviewId || null,
    p_reviewee_id: input.revieweeId,
    p_period_type: input.periodType,
    p_period_start: input.periodStart,
    p_period_end: input.periodEnd,
    p_rating: input.rating,
    p_kpi_snapshot: kpiSnapshot,
    p_strengths: input.strengths?.trim() || null,
    p_improvement_notes: input.improvementNotes?.trim() || null,
  });

  if (error) {
    return { ok: false, error: cleanErr(error, "تعذر حفظ مسودة التقييم.") };
  }

  revalidatePath("/team/reviews");
  return { ok: true };
}

/**
 * Refreshes the KPI snapshot for an existing DRAFT review purely on the server.
 */
export async function refreshDraftKpiAction(input: {
  reviewId: string;
}): Promise<ReviewActionResult> {
  const auth = await requireActionPermission("overview:view");
  if (!auth.ok) return { ok: false, error: auth.error };

  if (auth.profile.role !== "admin" && auth.profile.role !== "pm") {
    return { ok: false, error: "غير مصرح لك بتحديث مؤشرات التقييم." };
  }

  if (!isValidUuid(input.reviewId)) {
    return { ok: false, error: "معرف التقييم غير صالح." };
  }

  const supabase = await createSupabaseServerClient();
  const { data: existing } = await supabase
    .from("performance_reviews")
    .select(
      "id, reviewee_id, period_type, period_start, period_end, rating, strengths, improvement_notes, status"
    )
    .eq("id", input.reviewId)
    .maybeSingle();

  if (!existing || existing.status !== "draft") {
    return { ok: false, error: "يمكن تحديث مؤشرات المسودات فقط." };
  }

  const { data: revieweeProfile } = await supabase
    .from("user_profiles")
    .select("role")
    .eq("id", existing.reviewee_id)
    .maybeSingle();

  const kpiSnapshot = await computeServerKpiSnapshotForReview(supabase, {
    revieweeId: String(existing.reviewee_id),
    revieweeRole: String(revieweeProfile?.role ?? "site_engineer"),
    periodStart: String(existing.period_start),
    periodEnd: String(existing.period_end),
    todayIso: getRiyadhTodayISO(),
  });

  const { error } = await supabase.rpc("upsert_draft_performance_review", {
    p_review_id: existing.id,
    p_reviewee_id: existing.reviewee_id,
    p_period_type: existing.period_type,
    p_period_start: existing.period_start,
    p_period_end: existing.period_end,
    p_rating: existing.rating,
    p_kpi_snapshot: kpiSnapshot,
    p_strengths: existing.strengths,
    p_improvement_notes: existing.improvement_notes,
  });

  if (error) {
    return { ok: false, error: cleanErr(error, "تعذر تحديث مؤشرات المسودة.") };
  }

  revalidatePath("/team/reviews");
  revalidatePath(`/print/review/${input.reviewId}`);
  return { ok: true };
}

/**
 * Publishes a DRAFT review and freezes the server-computed KPI snapshot.
 * Never accepts kpi_snapshot from the browser.
 */
export async function publishReviewAction(input: {
  reviewId: string;
}): Promise<ReviewActionResult> {
  const auth = await requireActionPermission("overview:view");
  if (!auth.ok) return { ok: false, error: auth.error };

  if (auth.profile.role !== "admin" && auth.profile.role !== "pm") {
    return { ok: false, error: "غير مصرح لك بنشر التقييمات." };
  }

  if (!isValidUuid(input.reviewId)) {
    return { ok: false, error: "معرف التقييم غير صالح." };
  }

  const supabase = await createSupabaseServerClient();
  const { data: existing } = await supabase
    .from("performance_reviews")
    .select("id, reviewee_id, period_start, period_end, status")
    .eq("id", input.reviewId)
    .maybeSingle();

  if (!existing) {
    return { ok: false, error: "التقييم غير موجود." };
  }

  if (existing.reviewee_id === auth.profile.id) {
    return { ok: false, error: "لا يمكن نشر تقييمك الشخصي." };
  }

  if (existing.status === "published") {
    return { ok: false, error: "التقييم منشور مسبقاً ومجمّد." };
  }

  const { data: revieweeProfile } = await supabase
    .from("user_profiles")
    .select("role")
    .eq("id", existing.reviewee_id)
    .maybeSingle();

  const finalSnapshot = await computeServerKpiSnapshotForReview(supabase, {
    revieweeId: String(existing.reviewee_id),
    revieweeRole: String(revieweeProfile?.role ?? "site_engineer"),
    periodStart: String(existing.period_start),
    periodEnd: String(existing.period_end),
    todayIso: getRiyadhTodayISO(),
  });

  const { error } = await supabase.rpc("publish_performance_review", {
    p_review_id: input.reviewId,
    p_final_kpi_snapshot: finalSnapshot,
  });

  if (error) {
    return { ok: false, error: cleanErr(error, "تعذر نشر التقييم.") };
  }

  revalidatePath("/team/reviews");
  revalidatePath(`/print/review/${input.reviewId}`);
  return { ok: true };
}

/**
 * Admin-only audited correction on a published review (keeps frozen KPI snapshot intact).
 */
export async function adminCorrectPublishedReviewAction(input: {
  reviewId: string;
  rating: number;
  strengths?: string | null;
  improvementNotes?: string | null;
  reason: string;
}): Promise<ReviewActionResult> {
  const auth = await requireActionPermission("users:manage");
  if (!auth.ok) return { ok: false, error: auth.error };

  if (!isValidUuid(input.reviewId)) {
    return { ok: false, error: "معرف التقييم غير صالح." };
  }

  if (!input.reason.trim()) {
    return { ok: false, error: "يجب إدخال سبب التصحيح لتوثيقه في سجل التدقيق." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_correct_published_review", {
    p_review_id: input.reviewId,
    p_rating: input.rating,
    p_strengths: input.strengths?.trim() || null,
    p_improvement_notes: input.improvementNotes?.trim() || null,
    p_reason: input.reason.trim(),
  });

  if (error) {
    return { ok: false, error: cleanErr(error, "تعذر تصحيح التقييم المنشور.") };
  }

  revalidatePath("/team/reviews");
  revalidatePath(`/print/review/${input.reviewId}`);
  return { ok: true };
}
