"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  RefreshCcw,
  Send,
  XCircle,
} from "lucide-react";
import {
  closeInspectionCommentsAction,
  createInspectionResubmissionAction,
  linkWirDrawingRevisionAction,
  recordInspectionDecisionAction,
  transitionInspectionRequestAction,
} from "@/app/(dashboard)/inspections/actions";
import { EntityAttachmentsPanel } from "@/components/EntityAttachmentsPanel";
import { useLanguage } from "@/components/LanguageProvider";
import { canRoleUploadEntityAttachments } from "@/lib/attachment-types";
import {
  INSPECTION_DISCIPLINE_LABELS,
  INSPECTION_STATUS_LABELS,
  canRoleCancelInspectionDraft,
  canRoleCreateInspection,
  canRoleDecideInspection,
  hasOpenInspectionComments,
  isInspectionOverdue,
  type InspectionRequestRow,
} from "@/lib/field-qa-types";
import { formatRiyadhDate } from "@/lib/format";
import { tFieldQa } from "@/lib/i18n";
import type { UserRole } from "@/lib/permissions";

export function InspectionDetailClient({
  row,
  projectLabel,
  currentUserId,
  userRole,
  riyadhToday,
  hasSuccessor,
  drawingOptions = [],
  linkedDrawing = null,
}: {
  row: InspectionRequestRow;
  projectLabel: string;
  currentUserId: string;
  userRole: UserRole;
  riyadhToday: string;
  hasSuccessor: boolean;
  drawingOptions?: Array<{
    revisionId: string;
    submittalId: string;
    label: string;
    status: string;
  }>;
  linkedDrawing?: {
    revisionId: string;
    submittalId: string;
    submittalNo: string;
    revisionCode: string;
    status: string;
  } | null;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [isPending, startTransition] = useTransition();
  const [selectedDrawingRevId, setSelectedDrawingRevId] = useState(
    row.drawing_revision_id ?? ""
  );
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  const [decision, setDecision] = useState<
    "approved" | "approved_with_comments" | "rejected"
  >("approved");
  const [consultantName, setConsultantName] = useState("");
  const [inspectedDate, setInspectedDate] = useState(riyadhToday);
  const [remarks, setRemarks] = useState("");
  const [closeRemarks, setCloseRemarks] = useState("");

  const statusMeta = INSPECTION_STATUS_LABELS[row.status];
  const overdue = isInspectionOverdue(row, riyadhToday);
  const openComments = hasOpenInspectionComments(row);

  const canSubmit = canRoleCreateInspection(userRole) && row.status === "draft";
  const canCancel =
    row.status === "draft" &&
    canRoleCancelInspectionDraft(userRole, row.requested_by, currentUserId);
  const canDecide =
    canRoleDecideInspection(userRole) && row.status === "submitted";
  const canCloseComments =
    canRoleDecideInspection(userRole) && openComments;
  const canResubmit =
    canRoleCreateInspection(userRole) &&
    row.status === "rejected" &&
    !hasSuccessor;

  const handleTransition = (nextStatus: "submitted" | "cancelled") => {
    setNotice(null);
    startTransition(async () => {
      const res = await transitionInspectionRequestAction({
        id: row.id,
        expectedStatus: row.status,
        nextStatus,
      });
      setNotice({ tone: res.ok ? "success" : "error", message: res.message });
      router.refresh();
    });
  };

  const handleDecision = (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    startTransition(async () => {
      const res = await recordInspectionDecisionAction({
        id: row.id,
        expectedStatus: row.status,
        decision,
        consultantName,
        inspectedDate,
        consultantRemarks: remarks || null,
      });
      setNotice({ tone: res.ok ? "success" : "error", message: res.message });
      router.refresh();
    });
  };

  const handleCloseComments = () => {
    setNotice(null);
    startTransition(async () => {
      const res = await closeInspectionCommentsAction({
        id: row.id,
        expectedStatus: row.status,
        remarks: closeRemarks || null,
      });
      setNotice({ tone: res.ok ? "success" : "error", message: res.message });
      router.refresh();
    });
  };

  const handleResubmit = () => {
    setNotice(null);
    startTransition(async () => {
      const res = await createInspectionResubmissionAction({
        previousId: row.id,
      });
      if (!res.ok) {
        setNotice({ tone: "error", message: res.message });
        return;
      }
      if (res.id) router.push(`/inspections/${res.id}`);
      else router.refresh();
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/inspections"
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowRight className="h-3.5 w-3.5" />
            <span>العودة إلى سجل طلبات الفحص</span>
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-xl font-bold text-foreground">
              {row.reference_no}
              {row.revision_no > 0 ? ` (Rev.${row.revision_no})` : ""}
            </h1>
            <span
              className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusMeta.badgeClass}`}
            >
              {statusMeta.ar}
            </span>
            {overdue ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700 ring-1 ring-inset ring-red-200 dark:bg-red-500/15 dark:text-red-200">
                <AlertTriangle className="h-3.5 w-3.5" />
                {tFieldQa("overdue_inspection")}
              </span>
            ) : null}
            {openComments ? (
              <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200">
                {tFieldQa("open_comments_badge")}
              </span>
            ) : row.status === "approved_with_comments" ? (
              <span className="inline-flex rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200">
                {tFieldQa("comments_closed_badge")}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-sm font-semibold text-foreground">{row.title}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canSubmit ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => handleTransition("submitted")}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              <span>تقديم للاستشاري</span>
            </button>
          ) : null}

          {canCancel ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => handleTransition("cancelled")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:opacity-50"
            >
              <XCircle className="h-3.5 w-3.5" />
              <span>إلغاء المسودة</span>
            </button>
          ) : null}

          {canResubmit ? (
            <button
              type="button"
              disabled={isPending}
              onClick={handleResubmit}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground hover:opacity-95 disabled:opacity-50"
            >
              <RefreshCcw className="h-3.5 w-3.5" />
              <span>إعادة تقديم (مراجعة جديدة)</span>
            </button>
          ) : null}
        </div>
      </div>

      {linkedDrawing?.status === "superseded" ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
            <span>
              {isEn
                ? `Warning (non-blocking): The linked drawing ${linkedDrawing.submittalNo} (${linkedDrawing.revisionCode}) has been SUPERSEDED by a newer approved revision.`
                : `تحذير (غير مانع): المخطط التنفيذي المرتبط ${linkedDrawing.submittalNo} (${linkedDrawing.revisionCode}) تم استبداله بإصدار أحدث معتمد (SUPERSEDED).`}
            </span>
          </div>
          <Link
            href={`/submittals/${linkedDrawing.submittalId}`}
            className="font-bold underline hover:opacity-80"
          >
            {isEn ? "View latest revision" : "عرض أحدث إصدار"}
          </Link>
        </div>
      ) : null}

      {notice ? (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-xs ${
            notice.tone === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
              : "border-red-200 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
          }`}
        >
          {notice.tone === "success" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{notice.message}</span>
        </div>
      ) : null}

      {/* Details Card */}
      <div className="grid grid-cols-1 gap-4 rounded-2xl border border-border bg-card p-5 text-xs sm:grid-cols-3">
        <div>
          <p className="text-muted-foreground">المشروع</p>
          <p className="mt-1 font-semibold text-foreground">{projectLabel}</p>
        </div>
        <div>
          <p className="text-muted-foreground">الموقع / المنطقة</p>
          <p className="mt-1 font-semibold text-foreground">{row.location_area}</p>
        </div>
        <div>
          <p className="text-muted-foreground">التخصص</p>
          <p className="mt-1 font-semibold text-foreground">
            {INSPECTION_DISCIPLINE_LABELS[row.discipline].ar}
          </p>
        </div>
        <div>
          <p className="text-muted-foreground">تاريخ الطلب</p>
          <p className="mt-1 font-semibold tabular-nums text-foreground">
            {formatRiyadhDate(row.requested_date)}
          </p>
        </div>
        <div>
          <p className="text-muted-foreground">موعد الفحص المطلوب</p>
          <p className="mt-1 font-semibold tabular-nums text-foreground">
            {formatRiyadhDate(row.required_inspection_date)}
          </p>
        </div>
        <div>
          <p className="text-muted-foreground">الاستشاري / تاريخ الفحص</p>
          <p className="mt-1 font-semibold text-foreground">
            {row.consultant_name
              ? `${row.consultant_name} (${row.inspected_date ? formatRiyadhDate(row.inspected_date) : "—"})`
              : "—"}
          </p>
        </div>
        {row.consultant_remarks ? (
          <div className="sm:col-span-3">
            <p className="text-muted-foreground">ملاحظات الاستشاري</p>
            <p className="mt-1 whitespace-pre-wrap rounded-xl bg-muted/50 p-3 text-foreground">
              {row.consultant_remarks}
            </p>
          </div>
        ) : null}
      </div>

      {/* Optional WIR -> Shop Drawing Revision Link */}
      {row.request_type === "WIR" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4 text-xs">
          <div className="space-y-0.5">
            <p className="font-bold text-foreground">
              {isEn
                ? "Linked Shop Drawing Revision (Optional)"
                : "المخطط التنفيذي المرتبط (اختياري)"}
            </p>
            <p className="text-[11px] text-muted-foreground">
              {linkedDrawing ? (
                <Link
                  href={`/submittals/${linkedDrawing.submittalId}`}
                  className="font-semibold text-primary hover:underline dark:text-accent"
                >
                  {linkedDrawing.submittalNo} ({linkedDrawing.revisionCode})
                </Link>
              ) : isEn ? (
                "No drawing revision linked."
              ) : (
                "لا يوجد مخطط مرتبط."
              )}
            </p>
          </div>
          {canRoleCreateInspection(userRole) &&
          (row.status === "draft" || row.status === "submitted") &&
          drawingOptions.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedDrawingRevId}
                onChange={(e) => setSelectedDrawingRevId(e.target.value)}
                className="max-w-xs rounded-xl border border-border bg-background px-3 py-1.5 text-xs text-foreground"
              >
                <option value="">
                  {isEn ? "— None —" : "— بدون ربط —"}
                </option>
                {drawingOptions.map((opt) => (
                  <option key={opt.revisionId} value={opt.revisionId}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={isPending}
                onClick={() => {
                  setNotice(null);
                  startTransition(async () => {
                    const res = await linkWirDrawingRevisionAction({
                      inspectionId: row.id,
                      drawingRevisionId: selectedDrawingRevId || null,
                    });
                    setNotice({
                      tone: res.ok ? "success" : "error",
                      message: res.message,
                    });
                    router.refresh();
                  });
                }}
                className="rounded-xl border border-border bg-background px-3 py-1.5 font-semibold text-foreground hover:bg-muted disabled:opacity-60"
              >
                {isEn ? "Save Link" : "حفظ الربط"}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Consultant Decision Form */}
      {canDecide ? (
        <form
          onSubmit={handleDecision}
          className="space-y-3 rounded-2xl border border-border bg-card p-5 text-xs"
        >
          <h2 className="text-sm font-bold text-foreground">
            تسجيل قرار الاستشاري
          </h2>
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            {tFieldQa("signed_form_required_hint")}
          </p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block font-semibold">القرار *</label>
              <select
                value={decision}
                onChange={(e) =>
                  setDecision(
                    e.target.value as
                      | "approved"
                      | "approved_with_comments"
                      | "rejected"
                  )
                }
                className="w-full rounded-xl border border-border bg-background px-3 py-2"
              >
                <option value="approved">معتمد</option>
                <option value="approved_with_comments">معتمد بملاحظات</option>
                <option value="rejected">مرفوض</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold">اسم الاستشاري *</label>
              <input
                required
                value={consultantName}
                onChange={(e) => setConsultantName(e.target.value)}
                className="w-full rounded-xl border border-border bg-background px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold">تاريخ الفحص *</label>
              <input
                type="date"
                required
                min={row.requested_date}
                max={riyadhToday}
                value={inspectedDate}
                onChange={(e) => setInspectedDate(e.target.value)}
                className="w-full rounded-xl border border-border bg-background px-3 py-2"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block font-semibold">
              ملاحظات الاستشاري{" "}
              {decision !== "approved" ? <span className="text-red-500">*</span> : null}
            </label>
            <textarea
              rows={3}
              required={decision !== "approved"}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              className="w-full rounded-xl border border-border bg-background px-3 py-2"
            />
          </div>

          <button
            type="submit"
            disabled={isPending}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>حفظ قرار الاستشاري</span>
          </button>
        </form>
      ) : null}

      {/* Close Comments Form */}
      {canCloseComments ? (
        <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/40 p-5 text-xs dark:border-amber-500/30 dark:bg-amber-500/5">
          <h2 className="text-sm font-bold text-foreground">إغلاق الملاحظات</h2>
          <textarea
            rows={2}
            value={closeRemarks}
            onChange={(e) => setCloseRemarks(e.target.value)}
            placeholder="ملخص إغلاق ملاحظات الاستشاري..."
            className="w-full rounded-xl border border-border bg-background px-3 py-2"
          />
          <button
            type="button"
            disabled={isPending}
            onClick={handleCloseComments}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 px-4 py-2 font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
          >
            {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>إغلاق الملاحظات وقفل المرفقات</span>
          </button>
        </div>
      ) : null}

      {/* Attachments */}
      <EntityAttachmentsPanel
        entityType="inspection_request"
        entityId={row.id}
        entityStatus={row.status}
        commentsClosed={row.comments_closed_at !== null}
        enableCameraCapture
        defaultCategory={
          canRoleDecideInspection(userRole) && row.status === "submitted"
            ? "signed_consultant_form"
            : "site_photo_after"
        }
        currentUserId={currentUserId}
        userRole={userRole}
        canUpload={canRoleUploadEntityAttachments(userRole, "inspection_request")}
        title={`مرفقات ${row.reference_no}`}
      />
    </div>
  );
}
