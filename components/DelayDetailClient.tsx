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
  Send,
} from "lucide-react";
import { transitionProjectDelayAction } from "@/app/(dashboard)/delays/actions";
import { EntityAttachmentsPanel } from "@/components/EntityAttachmentsPanel";
import { canRoleUploadEntityAttachments } from "@/lib/attachment-types";
import {
  DELAY_CAUSE_LABELS,
  DELAY_RECORD_TYPE_LABELS,
  DELAY_STATUS_LABELS,
  canRoleCreateDelay,
  canRoleManageEot,
  getDelayNoticeUrgency,
  type DelayStatus,
  type ProjectDelayRow,
} from "@/lib/field-qa-types";
import { formatRiyadhDate } from "@/lib/format";
import { tFieldQa } from "@/lib/i18n";
import type { UserRole } from "@/lib/permissions";

export function DelayDetailClient({
  row,
  projectLabel,
  linkedChangeOrderLabel,
  currentUserId,
  userRole,
  riyadhToday,
}: {
  row: ProjectDelayRow;
  projectLabel: string;
  linkedChangeOrderLabel: string | null;
  currentUserId: string;
  userRole: UserRole;
  riyadhToday: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [reason, setReason] = useState("");
  const [approvedDays, setApprovedDays] = useState(
    String(Math.max(1, row.claimed_eot_days))
  );

  const statusMeta = DELAY_STATUS_LABELS[row.status];
  const urgency = getDelayNoticeUrgency(row, riyadhToday);
  const isManager = canRoleManageEot(userRole);
  const canSendReview = canRoleCreateDelay(userRole) && row.status === "open";

  const runTransition = (
    nextStatus: DelayStatus,
    extra?: { approvedEotDays?: number; reason?: string }
  ) => {
    setNotice(null);
    startTransition(async () => {
      const res = await transitionProjectDelayAction({
        id: row.id,
        expectedStatus: row.status,
        nextStatus,
        reason: extra?.reason ?? (reason.trim() || null),
        approvedEotDays: extra?.approvedEotDays ?? null,
      });
      setNotice({ tone: res.ok ? "success" : "error", message: res.message });
      if (res.ok) setReason("");
      router.refresh();
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/delays"
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowRight className="h-3.5 w-3.5" />
            <span>العودة إلى سجل التأخيرات والتمديد</span>
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-xl font-bold text-foreground">
              {row.reference_no}
            </h1>
            <span
              className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusMeta.badgeClass}`}
            >
              {statusMeta.ar}
            </span>
            {urgency === "overdue" ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700 ring-1 ring-inset ring-red-200 dark:bg-red-500/15 dark:text-red-200">
                <AlertTriangle className="h-3.5 w-3.5" />
                {tFieldQa("notice_overdue_badge")}
              </span>
            ) : urgency === "due_soon" ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5" />
                {tFieldQa("notice_due_soon_badge")}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-sm font-semibold text-foreground">{row.title}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canSendReview ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => runTransition("under_review")}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              <span>إرسال للمراجعة الداخلية</span>
            </button>
          ) : null}
        </div>
      </div>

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

      {/* Details */}
      <div className="grid grid-cols-1 gap-4 rounded-2xl border border-border bg-card p-5 text-xs sm:grid-cols-3">
        <div>
          <p className="text-muted-foreground">المشروع</p>
          <p className="mt-1 font-semibold text-foreground">{projectLabel}</p>
        </div>
        <div>
          <p className="text-muted-foreground">النوع / السبب</p>
          <p className="mt-1 font-semibold text-foreground">
            {DELAY_RECORD_TYPE_LABELS[row.record_type].ar} —{" "}
            {DELAY_CAUSE_LABELS[row.cause_category].ar}
          </p>
        </div>
        <div>
          <p className="text-muted-foreground">بداية / نهاية الحدث</p>
          <p className="mt-1 font-semibold tabular-nums text-foreground">
            {formatRiyadhDate(row.start_date)} —{" "}
            {row.end_date ? formatRiyadhDate(row.end_date) : "مستمر"}
          </p>
        </div>
        <div>
          <p className="text-muted-foreground">تاريخ العلم / مهلة الإشعار</p>
          <p className="mt-1 font-semibold tabular-nums text-foreground">
            {formatRiyadhDate(row.awareness_date)} ({row.notice_period_days} يوم) →{" "}
            {formatRiyadhDate(row.notice_due_date)}
          </p>
        </div>
        <div>
          <p className="text-muted-foreground">التمديد (مطالب / معتمد)</p>
          <p className="mt-1 font-semibold tabular-nums text-foreground">
            {row.claimed_eot_days} /{" "}
            {row.approved_eot_days === null ? "—" : row.approved_eot_days} يوم
          </p>
        </div>
        {userRole !== "site_engineer" && linkedChangeOrderLabel ? (
          <div>
            <p className="text-muted-foreground">أمر التغيير المرتبط</p>
            <p className="mt-1 font-semibold text-foreground">
              {linkedChangeOrderLabel}
            </p>
          </div>
        ) : null}
        <div className="sm:col-span-3">
          <p className="text-muted-foreground">الوصف</p>
          <p className="mt-1 whitespace-pre-wrap rounded-xl bg-muted/50 p-3 text-foreground">
            {row.description}
          </p>
        </div>
        {row.decision_remarks ? (
          <div className="sm:col-span-3">
            <p className="text-muted-foreground">ملاحظات القرار / المراجعة</p>
            <p className="mt-1 whitespace-pre-wrap rounded-xl bg-muted/50 p-3 text-foreground">
              {row.decision_remarks}
            </p>
          </div>
        ) : null}
      </div>

      {/* Management EOT Workflow Panel */}
      {isManager && row.status !== "closed" ? (
        <div className="space-y-3 rounded-2xl border border-border bg-card p-5 text-xs">
          <h2 className="text-sm font-bold text-foreground">
            إجراءات مطالبة التمديد (EOT)
          </h2>

          <textarea
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="سبب الإرجاع أو الإغلاق أو ملاحظات القرار..."
            className="w-full rounded-xl border border-border bg-background px-3 py-2"
          />

          <div className="flex flex-wrap items-center gap-2">
            {row.status === "open" ? (
              <button
                type="button"
                disabled={isPending}
                onClick={() => runTransition("closed")}
                className="rounded-xl border border-border px-3.5 py-2 font-semibold hover:bg-muted disabled:opacity-50"
              >
                إغلاق بدون مطالبة تمديد
              </button>
            ) : null}

            {row.status === "under_review" ? (
              <>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => runTransition("submitted_eot")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-700 px-3.5 py-2 font-semibold text-white hover:bg-indigo-800 disabled:opacity-50"
                >
                  {isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : null}
                  <span>تقديم مطالبة التمديد (EOT)</span>
                </button>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => runTransition("open")}
                  className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                >
                  إرجاع للموقع
                </button>
              </>
            ) : null}

            {row.status === "submitted_eot" ? (
              <>
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, row.claimed_eot_days)}
                  value={approvedDays}
                  onChange={(e) => setApprovedDays(e.target.value)}
                  className="w-24 rounded-xl border border-border bg-background px-3 py-2 tabular-nums"
                  aria-label="الأيام المعتمدة"
                />
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() =>
                    runTransition("approved", {
                      approvedEotDays: Number.parseInt(approvedDays, 10) || 0,
                    })
                  }
                  className="rounded-xl bg-emerald-700 px-3.5 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  اعتماد التمديد
                </button>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => runTransition("rejected")}
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 font-semibold text-red-800 hover:bg-red-100 disabled:opacity-50"
                >
                  رفض المطالبة
                </button>
              </>
            ) : null}

            {row.status === "approved" || row.status === "rejected" ? (
              <button
                type="button"
                disabled={isPending}
                onClick={() => runTransition("closed")}
                className="rounded-xl border border-border px-3.5 py-2 font-semibold hover:bg-muted disabled:opacity-50"
              >
                إغلاق السجل
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Attachments */}
      <EntityAttachmentsPanel
        entityType="project_delay"
        entityId={row.id}
        entityStatus={row.status}
        enableCameraCapture
        defaultCategory="general"
        currentUserId={currentUserId}
        userRole={userRole}
        canUpload={canRoleUploadEntityAttachments(userRole, "project_delay")}
        title={`مرفقات ${row.reference_no}`}
      />
    </div>
  );
}
