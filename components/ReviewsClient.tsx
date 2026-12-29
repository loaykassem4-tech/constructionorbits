"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Award,
  Check,
  Edit3,
  Info,
  Languages,
  Plus,
  Printer,
  RefreshCw,
  Send,
  X,
} from "lucide-react";
import {
  adminCorrectPublishedReviewAction,
  publishReviewAction,
  refreshDraftKpiAction,
  upsertDraftReviewAction,
} from "@/app/(dashboard)/team/reviews/actions";
import { EmptyState } from "@/components/EmptyState";
import type { Locale } from "@/lib/i18n";
import { ROLE_LABELS_AR, type UserRole } from "@/lib/permissions";
import type {
  PerformanceReviewRow,
  ReviewPeriodType,
  ReviewsPageData,
} from "@/lib/reviews-data";

function formatPct(val: unknown): string {
  return typeof val === "number" && Number.isFinite(val) ? `${val}%` : "—";
}

function formatNum(val: unknown): string {
  return typeof val === "number" && Number.isFinite(val) ? String(val) : "—";
}

export function ReviewsClient({
  callerId,
  callerRole,
  data,
}: {
  callerId: string;
  callerRole: UserRole;
  data: ReviewsPageData;
}) {
  const isAdmin = callerRole === "admin";
  const isManager = callerRole === "admin" || callerRole === "pm";
  const [locale, setLocale] = useState<Locale>("ar");
  const isRtl = locale === "ar";
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  const directReportSet = new Set(data.directReportIds);
  const eligibleReviewees = data.users.filter((u) => {
    if (!u.is_active || u.id === callerId) return false;
    if (isAdmin) return true;
    if (callerRole === "pm") return directReportSet.has(u.id);
    return false;
  });

  // Draft form modal
  const [draftOpen, setDraftOpen] = useState(false);
  const [editingReviewId, setEditingReviewId] = useState<string | null>(null);
  const [revieweeId, setRevieweeId] = useState(eligibleReviewees[0]?.id ?? "");
  const [periodType, setPeriodType] = useState<ReviewPeriodType>("month");
  const [periodStart, setPeriodStart] = useState("2026-12-01");
  const [periodEnd, setPeriodEnd] = useState("2026-12-31");
  const [rating, setRating] = useState<string>("4");
  const [strengths, setStrengths] = useState("");
  const [improvementNotes, setImprovementNotes] = useState("");

  // Admin correction modal
  const [correctingReview, setCorrectingReview] =
    useState<PerformanceReviewRow | null>(null);
  const [corrRating, setCorrRating] = useState<number>(4);
  const [corrStrengths, setCorrStrengths] = useState("");
  const [corrImprovements, setCorrImprovements] = useState("");
  const [corrReason, setCorrReason] = useState("");

  const openNewDraft = () => {
    setEditingReviewId(null);
    setRevieweeId(eligibleReviewees[0]?.id ?? "");
    setPeriodType("month");
    setPeriodStart("2026-12-01");
    setPeriodEnd("2026-12-31");
    setRating("4");
    setStrengths("");
    setImprovementNotes("");
    setDraftOpen(true);
  };

  const openEditDraft = (r: PerformanceReviewRow) => {
    setEditingReviewId(r.id);
    setRevieweeId(r.reviewee_id);
    setPeriodType(r.period_type);
    setPeriodStart(r.period_start);
    setPeriodEnd(r.period_end);
    setRating(r.rating !== null ? String(r.rating) : "");
    setStrengths(r.strengths ?? "");
    setImprovementNotes(r.improvement_notes ?? "");
    setDraftOpen(true);
  };

  const handleSaveDraft = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    startTransition(async () => {
      const res = await upsertDraftReviewAction({
        reviewId: editingReviewId,
        revieweeId,
        periodType,
        periodStart,
        periodEnd,
        rating: rating ? Number(rating) : null,
        strengths: strengths || null,
        improvementNotes: improvementNotes || null,
      });
      if (!res.ok) {
        setFeedback({ kind: "error", text: res.error });
        return;
      }
      setFeedback({
        kind: "ok",
        text: isRtl
          ? "تم حفظ المسودة وحساب المؤشرات على الخادم."
          : "Draft saved with server-computed KPI snapshot.",
      });
      setDraftOpen(false);
    });
  };

  const handleRefreshKpi = (reviewId: string) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await refreshDraftKpiAction({ reviewId });
      setFeedback(
        res.ok
          ? {
              kind: "ok",
              text: isRtl
                ? "تم تحديث مؤشرات الأداء من الخادم."
                : "KPI snapshot refreshed from server.",
            }
          : { kind: "error", text: res.error }
      );
    });
  };

  const handlePublish = (reviewId: string) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await publishReviewAction({ reviewId });
      setFeedback(
        res.ok
          ? {
              kind: "ok",
              text: isRtl
                ? "تم نشر التقييم وتجميد مؤشرات الأداء."
                : "Review published and KPI snapshot frozen.",
            }
          : { kind: "error", text: res.error }
      );
    });
  };

  const openCorrection = (r: PerformanceReviewRow) => {
    setCorrectingReview(r);
    setCorrRating(r.rating ?? 3);
    setCorrStrengths(r.strengths ?? "");
    setCorrImprovements(r.improvement_notes ?? "");
    setCorrReason("");
  };

  const handleAdminCorrection = (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctingReview) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await adminCorrectPublishedReviewAction({
        reviewId: correctingReview.id,
        rating: corrRating,
        strengths: corrStrengths || null,
        improvementNotes: corrImprovements || null,
        reason: corrReason,
      });
      if (!res.ok) {
        setFeedback({ kind: "error", text: res.error });
        return;
      }
      setFeedback({
        kind: "ok",
        text: isRtl
          ? "تم تسجيل التصحيح الإداري في سجل التدقيق مع إبقاء المؤشرات مجمّدة."
          : "Audited correction saved; KPI snapshot remains frozen.",
      });
      setCorrectingReview(null);
    });
  };

  return (
    <div className="space-y-6" dir={isRtl ? "rtl" : "ltr"}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {isRtl ? "تقييمات الأداء" : "Performance Reviews"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isRtl
              ? "مؤشرات أداء تشغيلية فقط بدون أي أرقام مالية (SAR). التقييمات المنشورة مجمّدة وغير قابلة للتعديل."
              : "Operational KPIs only (zero SAR figures). Published reviews are immutable."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/team"
            className="rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted"
          >
            {isRtl ? "العودة للفريق والمهام" : "Back to Team"}
          </Link>
          <button
            type="button"
            onClick={() => setLocale((prev) => (prev === "ar" ? "en" : "ar"))}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted"
          >
            <Languages className="h-4 w-4 text-primary dark:text-accent" />
            <span>{isRtl ? "EN" : "AR"}</span>
          </button>
          {isManager && eligibleReviewees.length > 0 ? (
            <button
              type="button"
              onClick={openNewDraft}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
            >
              <Plus className="h-4 w-4" />
              <span>{isRtl ? "تقييم جديد (مسودة)" : "New Draft Review"}</span>
            </button>
          ) : null}
        </div>
      </div>

      {data.migrationPending ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-2xl border border-amber-300/70 bg-amber-50 px-4 py-3.5 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
        >
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
          <div>
            <p className="font-semibold">
              {isRtl
                ? "ترحيل قاعدة البيانات (Phase 6A) غير مطبّق بعد"
                : "Database migration (Phase 6A) is not applied yet"}
            </p>
            <p className="mt-0.5 text-xs opacity-90">
              {isRtl
                ? "يرجى تطبيق 20261229000012_team_tasks_and_kpis.sql لتفعيل تقييمات الأداء."
                : "Apply 20261229000012_team_tasks_and_kpis.sql to enable performance reviews."}
            </p>
          </div>
        </div>
      ) : null}

      {feedback ? (
        <div
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
            feedback.kind === "error"
              ? "border-red-300/60 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
              : "border-emerald-300/60 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
          }`}
        >
          {feedback.kind === "error" ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-danger" />
          ) : (
            <Check className="h-4 w-4 shrink-0 text-success" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      {data.reviews.length === 0 ? (
        <EmptyState
          icon={Award}
          title={isRtl ? "لا توجد تقييمات متاحة" : "No reviews available"}
          description={
            isRtl
              ? "يرى الموظفون تقييماتهم المنشورة فقط، بينما ينشئ مديرو المشاريع والإدارة المسودات."
              : "Employees see only their own published reviews. PMs and admins create drafts."
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {data.reviews.map((r) => {
            const kpi = (r.kpi_snapshot ?? {}) as Record<string, unknown>;
            const canEditDraft =
              r.status === "draft" &&
              (isAdmin || (callerRole === "pm" && r.reviewer_id === callerId));

            return (
              <article
                key={r.id}
                className="flex flex-col justify-between gap-4 rounded-2xl border border-border bg-card p-5 shadow-xs"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-foreground">
                        {r.reviewee_name}
                      </h2>
                      <p className="text-xs text-muted-foreground">
                        {isRtl
                          ? ROLE_LABELS_AR[r.reviewee_role]
                          : r.reviewee_role}{" "}
                        • {r.period_start} → {r.period_end} (
                        {r.period_type === "quarter"
                          ? isRtl
                            ? "ربع سنوي"
                            : "Quarter"
                          : isRtl
                            ? "شهري"
                            : "Month"}
                        )
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${
                        r.status === "published"
                          ? "bg-emerald-100 text-emerald-900 ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30"
                          : "bg-amber-100 text-amber-950 ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30"
                      }`}
                    >
                      {r.status === "published"
                        ? isRtl
                          ? "منشور ومجمّد"
                          : "Published"
                        : isRtl
                          ? "مسودة"
                          : "Draft"}
                    </span>
                  </div>

                  {/* Operational KPI Snapshot (ZERO SAR) */}
                  <div className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-background p-3 text-xs sm:grid-cols-4">
                    <div>
                      <p className="text-[10px] text-muted-foreground">
                        {isRtl ? "الإنجاز بالوقت" : "On-time %"}
                      </p>
                      <p className="mt-0.5 font-bold tabular-nums text-foreground">
                        {formatPct(kpi.onTimeCompletionPct)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground">
                        {isRtl ? "المتأخرة" : "Overdue"}
                      </p>
                      <p className="mt-0.5 font-bold tabular-nums text-foreground">
                        {formatNum(kpi.overdueCount)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground">
                        {isRtl ? "عالية الأولوية" : "Open High"}
                      </p>
                      <p className="mt-0.5 font-bold tabular-nums text-foreground">
                        {formatNum(kpi.openHighPriorityCount)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground">
                        {isRtl ? "التقييم" : "Rating"}
                      </p>
                      <p className="mt-0.5 font-bold tabular-nums text-foreground">
                        {r.rating !== null ? `${r.rating} / 5` : "—"}
                      </p>
                    </div>
                  </div>

                  {r.strengths ? (
                    <p className="text-xs text-muted-foreground">
                      <strong className="text-foreground">
                        {isRtl ? "نقاط القوة:" : "Strengths:"}
                      </strong>{" "}
                      {r.strengths}
                    </p>
                  ) : null}
                  {r.improvement_notes ? (
                    <p className="text-xs text-muted-foreground">
                      <strong className="text-foreground">
                        {isRtl ? "فرص التحسين:" : "Improvements:"}
                      </strong>{" "}
                      {r.improvement_notes}
                    </p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <Link
                    href={`/print/review/${r.id}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    <span>{isRtl ? "طباعة A4" : "Print A4"}</span>
                  </Link>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {canEditDraft ? (
                      <>
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleRefreshKpi(r.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span>{isRtl ? "تحديث KPI" : "Refresh KPI"}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => openEditDraft(r)}
                          className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>{isRtl ? "تعديل" : "Edit"}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isPending || r.rating === null}
                          onClick={() => handlePublish(r.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
                        >
                          <Send className="h-3.5 w-3.5" />
                          <span>{isRtl ? "نشر وتجميد" : "Publish"}</span>
                        </button>
                      </>
                    ) : null}

                    {isAdmin && r.status === "published" && r.reviewee_id !== callerId ? (
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => openCorrection(r)}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-300/70 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        <span>{isRtl ? "تصحيح إداري" : "Admin Correction"}</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Draft Modal */}
      {draftOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveDraft}
            className="w-full max-w-lg space-y-3 rounded-2xl border border-border bg-card p-5 text-foreground shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold">
                {editingReviewId
                  ? isRtl
                    ? "تعديل مسودة التقييم"
                    : "Edit Draft Review"
                  : isRtl
                    ? "إنشاء مسودة تقييم"
                    : "Create Draft Review"}
              </h3>
              <button
                type="button"
                onClick={() => setDraftOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {!editingReviewId ? (
              <select
                required
                value={revieweeId}
                onChange={(e) => setRevieweeId(e.target.value)}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
              >
                {eligibleReviewees.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name} ({isRtl ? ROLE_LABELS_AR[u.role] : u.role})
                  </option>
                ))}
              </select>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <select
                value={periodType}
                disabled={Boolean(editingReviewId)}
                onChange={(e) =>
                  setPeriodType(e.target.value as ReviewPeriodType)
                }
                className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
              >
                <option value="month">{isRtl ? "شهري" : "Monthly"}</option>
                <option value="quarter">{isRtl ? "ربع سنوي" : "Quarterly"}</option>
              </select>
              <input
                type="date"
                required
                disabled={Boolean(editingReviewId)}
                value={periodStart}
                onChange={(e) => setPeriodStart(e.target.value)}
                className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
              />
              <input
                type="date"
                required
                disabled={Boolean(editingReviewId)}
                value={periodEnd}
                onChange={(e) => setPeriodEnd(e.target.value)}
                className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
              />
            </div>

            <select
              value={rating}
              onChange={(e) => setRating(e.target.value)}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            >
              <option value="">
                {isRtl ? "بدون تقييم رقمي (مسودة)" : "No rating yet (draft)"}
              </option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={String(n)}>
                  {n} / 5
                </option>
              ))}
            </select>

            <textarea
              rows={2}
              value={strengths}
              onChange={(e) => setStrengths(e.target.value)}
              placeholder={isRtl ? "نقاط القوة" : "Strengths"}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            />
            <textarea
              rows={2}
              value={improvementNotes}
              onChange={(e) => setImprovementNotes(e.target.value)}
              placeholder={isRtl ? "فرص التحسين" : "Improvement notes"}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            />

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDraftOpen(false)}
                className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted"
              >
                {isRtl ? "إلغاء" : "Cancel"}
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
              >
                {isRtl ? "حفظ المسودة" : "Save Draft"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Admin Correction Modal */}
      {correctingReview ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleAdminCorrection}
            className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-card p-5 text-foreground shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold">
                {isRtl ? "تصحيح إداري موثّق" : "Audited Admin Correction"}
              </h3>
              <button
                type="button"
                onClick={() => setCorrectingReview(null)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              {isRtl
                ? "تبقى مؤشرات الأداء (KPI snapshot) مجمّدة كما هي عند النشر."
                : "The frozen KPI snapshot remains unchanged."}
            </p>
            <select
              value={corrRating}
              onChange={(e) => setCorrRating(Number(e.target.value))}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n} / 5
                </option>
              ))}
            </select>
            <textarea
              rows={2}
              value={corrStrengths}
              onChange={(e) => setCorrStrengths(e.target.value)}
              placeholder={isRtl ? "نقاط القوة" : "Strengths"}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            />
            <textarea
              rows={2}
              value={corrImprovements}
              onChange={(e) => setCorrImprovements(e.target.value)}
              placeholder={isRtl ? "فرص التحسين" : "Improvement notes"}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            />
            <input
              type="text"
              required
              value={corrReason}
              onChange={(e) => setCorrReason(e.target.value)}
              placeholder={
                isRtl
                  ? "سبب التصحيح (إلزامي لسجل التدقيق)"
                  : "Reason for correction (required for audit log)"
              }
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCorrectingReview(null)}
                className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted"
              >
                {isRtl ? "إلغاء" : "Cancel"}
              </button>
              <button
                type="submit"
                disabled={isPending || !corrReason.trim()}
                className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
              >
                {isRtl ? "حفظ التصحيح" : "Save Correction"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
