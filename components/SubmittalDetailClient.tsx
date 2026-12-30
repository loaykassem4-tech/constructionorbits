"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Info,
  Loader2,
  Plus,
  Send,
  ShieldAlert,
  X,
} from "lucide-react";
import {
  createSubmittalRevisionAction,
  recordSubmittalDecisionAction,
  submitSubmittalRevisionAction,
} from "@/app/(dashboard)/submittals/actions";
import { useLanguage } from "@/components/LanguageProvider";
import { SubmittalRevisionAttachmentsPanel } from "@/components/SubmittalRevisionAttachmentsPanel";
import type { AttachmentRecord } from "@/lib/attachment-types";
import { formatRiyadhDate } from "@/lib/format";
import type { UserRole } from "@/lib/permissions";
import { addCalendarDays } from "@/lib/saudi-calendar";
import {
  getSubmittalDisciplineLabel,
  getSubmittalStatusBadgeClass,
  getSubmittalStatusLabel,
  getSubmittalTypeLabel,
  isSubmittalRevisionOverdue,
  type SubmittalDecision,
  type SubmittalRevisionRow,
  type SubmittalRow,
} from "@/lib/submittals";

export function SubmittalDetailClient({
  submittal,
  revisions,
  attachmentsByRevision,
  projectLabel,
  userRole,
  canWrite,
  canDecide,
  hasNewerUnderReview,
  riyadhToday,
}: {
  submittal: SubmittalRow;
  revisions: SubmittalRevisionRow[];
  attachmentsByRevision: Record<string, AttachmentRecord[]>;
  projectLabel: string;
  userRole: UserRole;
  canWrite: boolean;
  canDecide: boolean;
  hasNewerUnderReview: boolean;
  riyadhToday: string;
}) {
  const router = useRouter();
  const { locale, isRtl } = useLanguage();
  const isEn = locale === "en";
  const [isPending, startTransition] = useTransition();

  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  const [submitModalRev, setSubmitModalRev] =
    useState<SubmittalRevisionRow | null>(null);
  const [submittedDate, setSubmittedDate] = useState(riyadhToday);
  const [requiredResponseDate, setRequiredResponseDate] = useState(
    addCalendarDays(riyadhToday, 14)
  );

  const [decideModalRev, setDecideModalRev] =
    useState<SubmittalRevisionRow | null>(null);
  const [decision, setDecision] = useState<SubmittalDecision>("approved");
  const [consultantName, setConsultantName] = useState("");
  const [decisionDate, setDecisionDate] = useState(riyadhToday);
  const [comments, setComments] = useState("");

  const hasOpenRevision = revisions.some(
    (r) => r.status === "draft" || r.status === "submitted"
  );

  const handleNewRevision = () => {
    setNotice(null);
    startTransition(async () => {
      const res = await createSubmittalRevisionAction({
        submittalId: submittal.id,
      });
      setNotice({ tone: res.ok ? "success" : "error", message: res.message });
      router.refresh();
    });
  };

  const handleSubmitRevision = (e: React.FormEvent) => {
    e.preventDefault();
    if (!submitModalRev) return;
    setNotice(null);
    startTransition(async () => {
      const res = await submitSubmittalRevisionAction({
        submittalId: submittal.id,
        revisionId: submitModalRev.id,
        submittedDate,
        requiredResponseDate,
      });
      setNotice({ tone: res.ok ? "success" : "error", message: res.message });
      if (res.ok) setSubmitModalRev(null);
      router.refresh();
    });
  };

  const handleRecordDecision = (e: React.FormEvent) => {
    e.preventDefault();
    if (!decideModalRev) return;
    setNotice(null);
    startTransition(async () => {
      const res = await recordSubmittalDecisionAction({
        submittalId: submittal.id,
        revisionId: decideModalRev.id,
        expectedStatus: decideModalRev.status,
        decision,
        consultantName,
        decisionDate,
        comments: comments || null,
      });
      setNotice({ tone: res.ok ? "success" : "error", message: res.message });
      if (res.ok) {
        setDecideModalRev(null);
        setConsultantName("");
        setComments("");
      }
      router.refresh();
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link
            href="/submittals"
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowRight className={`h-3.5 w-3.5 ${isEn ? "rotate-180" : ""}`} />
            <span>
              {isEn
                ? "Back to Submittals Register"
                : "العودة إلى سجل المخططات والاعتمادات"}
            </span>
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-xl font-bold text-foreground">
              {submittal.submittal_no}
            </h1>
            <span className="inline-flex rounded-full bg-muted px-2.5 py-0.5 text-xs font-bold text-foreground">
              {getSubmittalTypeLabel(submittal.submittal_type, locale)}
            </span>
          </div>
          <p className="mt-1 text-sm font-semibold text-foreground">
            {submittal.title}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {projectLabel} •{" "}
            {getSubmittalDisciplineLabel(submittal.discipline, locale)}
          </p>
        </div>

        {canWrite && !hasOpenRevision ? (
          <button
            type="button"
            disabled={isPending}
            onClick={handleNewRevision}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-95 disabled:opacity-60"
          >
            {isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            <span>{isEn ? "New Revision" : "إصدار جديد"}</span>
          </button>
        ) : null}
      </div>

      {userRole === "site_engineer" && hasNewerUnderReview ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {isEn
              ? "A newer revision of this submittal is currently under review. Do not execute changes until the new revision is approved."
              : "يوجد إصدار أحدث لهذا المخطط/الاعتماد قيد المراجعة حالياً. لا تُنفذ أي تعديلات قبل اعتماد الإصدار الجديد."}
          </span>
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

      {/* Revision History */}
      <div className="space-y-4">
        <h2 className="text-sm font-bold text-foreground">
          {isEn
            ? `Revision History (${revisions.length})`
            : `سجل الإصدارات (${revisions.length})`}
        </h2>

        {revisions.map((rev) => {
          const overdue = isSubmittalRevisionOverdue(rev, riyadhToday);
          const isSuperseded = rev.status === "superseded";
          const revAtts = attachmentsByRevision[rev.id] ?? [];

          return (
            <section
              key={rev.id}
              className={`space-y-4 rounded-2xl border p-5 shadow-xs ${
                isSuperseded
                  ? "border-amber-300/80 bg-amber-50/30 dark:border-amber-500/30 dark:bg-amber-500/5"
                  : "border-border bg-card"
              }`}
            >
              {isSuperseded ? (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-100/70 px-3.5 py-2 text-xs font-bold text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200"
                >
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>
                    {isEn
                      ? "SUPERSEDED — This revision has been replaced by a newer approved revision. For historical reference only."
                      : "مستبدل (SUPERSEDED) — تم استبدال هذا الإصدار بإصدار أحدث معتمد. للرجوع التاريخي فقط."}
                  </span>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-base font-extrabold text-foreground">
                    {rev.revision_code}
                  </span>
                  <span
                    className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${getSubmittalStatusBadgeClass(
                      rev.status
                    )}`}
                  >
                    {getSubmittalStatusLabel(rev.status, locale)}
                  </span>
                  {overdue ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold text-red-700 ring-1 ring-inset ring-red-200 dark:bg-red-500/15 dark:text-red-200">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      {isEn ? "Overdue Response" : "متأخر عن موعد الرد"}
                    </span>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canWrite && rev.status === "draft" ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSubmittedDate(riyadhToday);
                        setRequiredResponseDate(addCalendarDays(riyadhToday, 14));
                        setSubmitModalRev(rev);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-sky-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-800"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>
                        {isEn ? "Submit to Consultant" : "إرسال للاستشاري"}
                      </span>
                    </button>
                  ) : null}

                  {canDecide && rev.status === "submitted" ? (
                    <button
                      type="button"
                      onClick={() => {
                        setDecision("approved");
                        setConsultantName("");
                        setDecisionDate(riyadhToday);
                        setComments("");
                        setDecideModalRev(rev);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>
                        {isEn ? "Record Decision" : "تسجيل قرار الاستشاري"}
                      </span>
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                <div>
                  <p className="text-muted-foreground">
                    {isEn ? "Submitted Date" : "تاريخ التقديم"}
                  </p>
                  <p className="mt-0.5 font-semibold tabular-nums text-foreground">
                    {rev.submitted_date
                      ? formatRiyadhDate(rev.submitted_date, undefined, locale)
                      : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">
                    {isEn ? "Required Response" : "تاريخ الرد المطلوب"}
                  </p>
                  <p className="mt-0.5 font-semibold tabular-nums text-foreground">
                    {rev.required_response_date
                      ? formatRiyadhDate(
                          rev.required_response_date,
                          undefined,
                          locale
                        )
                      : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">
                    {isEn ? "Consultant" : "الاستشاري"}
                  </p>
                  <p className="mt-0.5 font-semibold text-foreground">
                    {rev.consultant_name ?? "—"}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">
                    {isEn ? "Decision Date" : "تاريخ القرار"}
                  </p>
                  <p className="mt-0.5 font-semibold tabular-nums text-foreground">
                    {rev.consultant_decision_date
                      ? formatRiyadhDate(
                          rev.consultant_decision_date,
                          undefined,
                          locale
                        )
                      : "—"}
                  </p>
                </div>
              </div>

              {rev.consultant_comments ? (
                <div className="rounded-xl bg-muted/50 p-3 text-xs">
                  <p className="mb-1 font-semibold text-muted-foreground">
                    {isEn ? "Consultant Comments" : "ملاحظات الاستشاري"}
                  </p>
                  <p className="whitespace-pre-wrap text-foreground">
                    {rev.consultant_comments}
                  </p>
                </div>
              ) : null}

              <SubmittalRevisionAttachmentsPanel
                revisionId={rev.id}
                revisionStatus={rev.status}
                attachments={revAtts}
                userRole={userRole}
                canUpload={canWrite}
                onUploaded={() => router.refresh()}
              />
            </section>
          );
        })}
      </div>

      {/* Submit Revision Modal */}
      {submitModalRev ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSubmitRevision}
            className="w-full max-w-md rounded-2xl border border-border bg-card shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h3 className="text-sm font-bold text-foreground">
                {isEn
                  ? `Submit ${submitModalRev.revision_code} to Consultant`
                  : `إرسال ${submitModalRev.revision_code} للاستشاري`}
              </h3>
              <button
                type="button"
                onClick={() => !isPending && setSubmitModalRev(null)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 px-5 py-4 text-xs">
              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Submitted Date *" : "تاريخ التقديم *"}
                </label>
                <input
                  type="date"
                  required
                  value={submittedDate}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSubmittedDate(val);
                    if (val) setRequiredResponseDate(addCalendarDays(val, 14));
                  }}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold">
                  {isEn
                    ? "Required Response Date * (default +14 days)"
                    : "تاريخ الرد المطلوب * (افتراضي +14 يوم)"}
                </label>
                <input
                  type="date"
                  required
                  min={submittedDate}
                  value={requiredResponseDate}
                  onChange={(e) => setRequiredResponseDate(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
              <button
                type="button"
                onClick={() => setSubmitModalRev(null)}
                className="rounded-xl border border-border px-4 py-2 text-xs font-semibold"
              >
                {isEn ? "Cancel" : "إلغاء"}
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-700 px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>{isEn ? "Confirm Submit" : "تأكيد الإرسال"}</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Consultant Decision Modal */}
      {decideModalRev ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleRecordDecision}
            className={`w-full max-w-md rounded-2xl border border-border bg-card shadow-2xl ${
              isRtl ? "text-right" : "text-left"
            }`}
          >
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h3 className="text-sm font-bold text-foreground">
                {isEn
                  ? `Consultant Decision — ${decideModalRev.revision_code}`
                  : `قرار الاستشاري — ${decideModalRev.revision_code}`}
              </h3>
              <button
                type="button"
                onClick={() => !isPending && setDecideModalRev(null)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 px-5 py-4 text-xs">
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                {isEn
                  ? "Stamped consultant form attachment (signed_consultant_form) is mandatory and enforced by the database."
                  : "إرفاق نموذج الاستشاري المختوم (signed_consultant_form) إلزامي ومُطبق في قاعدة البيانات."}
              </p>

              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Decision *" : "القرار *"}
                </label>
                <select
                  value={decision}
                  onChange={(e) =>
                    setDecision(e.target.value as SubmittalDecision)
                  }
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                >
                  <option value="approved">
                    {getSubmittalStatusLabel("approved", locale)}
                  </option>
                  <option value="approved_as_noted">
                    {getSubmittalStatusLabel("approved_as_noted", locale)}
                  </option>
                  <option value="revise_and_resubmit">
                    {getSubmittalStatusLabel("revise_and_resubmit", locale)}
                  </option>
                  <option value="rejected">
                    {getSubmittalStatusLabel("rejected", locale)}
                  </option>
                </select>
              </div>

              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Consultant Name *" : "اسم الاستشاري *"}
                </label>
                <input
                  required
                  value={consultantName}
                  onChange={(e) => setConsultantName(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>

              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Decision Date *" : "تاريخ القرار *"}
                </label>
                <input
                  type="date"
                  required
                  value={decisionDate}
                  onChange={(e) => setDecisionDate(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>

              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Comments" : "ملاحظات الاستشاري"}
                </label>
                <textarea
                  rows={3}
                  value={comments}
                  onChange={(e) => setComments(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
              <button
                type="button"
                onClick={() => setDecideModalRev(null)}
                className="rounded-xl border border-border px-4 py-2 text-xs font-semibold"
              >
                {isEn ? "Cancel" : "إلغاء"}
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>{isEn ? "Save Decision" : "حفظ القرار"}</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
