"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileDiff,
  Loader2,
  Paperclip,
  Plus,
  Send,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import {
  approveChangeOrderAction,
  createChangeOrderAction,
  rejectChangeOrderAction,
  submitChangeOrderAction,
  type ApproveChangeOrderDraftItem,
} from "@/app/(dashboard)/projects/[id]/change-orders/actions";
import { EmptyState } from "@/components/EmptyState";
import { EntityAttachmentsPanel } from "@/components/EntityAttachmentsPanel";
import { LogStatusBadge } from "@/components/StatusBadge";
import { formatNullableNumber, formatRiyadhDate, formatSAR } from "@/lib/format";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import type { UserRole } from "@/lib/permissions";
import type { BoqItemControl, ChangeOrderRow } from "@/lib/types";

interface Notice {
  tone: "success" | "error";
  message: string;
}

const DISCIPLINE_OPTIONS = [
  { value: "general", label: "عام" },
  { value: "electrical", label: "كهرباء" },
  { value: "mechanical", label: "ميكانيكا" },
  { value: "plumbing", label: "سباكة" },
  { value: "fire_fighting", label: "مكافحة حريق" },
  { value: "low_current", label: "تيار خفيف" },
  { value: "civil", label: "مدني" },
  { value: "finishing", label: "تشطيبات" },
] as const;

export function ChangeOrdersClient({
  projectId,
  projectStatus,
  changeOrders,
  boqItems,
  totalCount,
  currentUserId,
  userRole,
  canCreate,
  canApprove,
  canUploadAttachments,
}: {
  projectId: string;
  projectStatus: string | null;
  changeOrders: ChangeOrderRow[];
  boqItems: BoqItemControl[];
  totalCount: number;
  currentUserId: string;
  userRole: UserRole;
  canCreate: boolean;
  canApprove: boolean;
  canUploadAttachments: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [attachmentsCo, setAttachmentsCo] = useState<ChangeOrderRow | null>(
    null
  );

  // Create modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [coNumber, setCoNumber] = useState("");
  const [description, setDescription] = useState("");
  const [scheduleImpactDays, setScheduleImpactDays] = useState("0");
  const [createError, setCreateError] = useState<string | null>(null);

  // Approve modal state
  const [approveTarget, setApproveTarget] = useState<ChangeOrderRow | null>(
    null
  );
  const [includeItems, setIncludeItems] = useState(false);
  const [draftItems, setDraftItems] = useState<ApproveChangeOrderDraftItem[]>(
    []
  );
  const [approveError, setApproveError] = useState<string | null>(null);
  const [approveAttachmentCount, setApproveAttachmentCount] = useState<
    number | null
  >(null);

  // Reject modal state
  const [rejectTarget, setRejectTarget] = useState<ChangeOrderRow | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectError, setRejectError] = useState<string | null>(null);

  const isProjectWritable =
    projectStatus === "planning" ||
    projectStatus === "active" ||
    projectStatus === "on_hold";

  const openCreateModal = () => {
    setCoNumber("");
    setDescription("");
    setScheduleImpactDays("0");
    setCreateError(null);
    setCreateOpen(true);
  };

  const handleCreate = (submit: boolean) => {
    setCreateError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await createChangeOrderAction({
        projectId,
        coNumber,
        description,
        scheduleImpactDays,
        submit,
      });
      if (!res.ok) {
        setCreateError(res.message);
        return;
      }
      setCreateOpen(false);
      setNotice({ tone: "success", message: res.message });
      router.refresh();
    });
  };

  const handleSubmitDraft = (co: ChangeOrderRow) => {
    setNotice(null);
    startTransition(async () => {
      const res = await submitChangeOrderAction({
        projectId,
        changeOrderId: co.id,
      });
      if (!res.ok) {
        setNotice({ tone: "error", message: res.message });
        router.refresh();
        return;
      }
      setNotice({ tone: "success", message: res.message });
      router.refresh();
    });
  };

  const openApproveModal = (co: ChangeOrderRow) => {
    setApproveTarget(co);
    setIncludeItems(false);
    setDraftItems([]);
    setApproveError(null);
    setApproveAttachmentCount(null);

    const supabase = createSupabaseBrowserClient();
    void supabase
      .from("attachments")
      .select("id", { count: "exact", head: true })
      .eq("entity_type", "change_order")
      .eq("entity_id", co.id)
      .eq("status", "ready")
      .is("deleted_at", null)
      .then(({ count }) => {
        setApproveAttachmentCount(count ?? 0);
      });
  };

  const addExistingDraftItem = () => {
    setDraftItems((prev) => [
      ...prev,
      {
        mode: "existing",
        boqItemId: boqItems[0]?.boq_item_id ?? "",
        qtyDelta: "",
        contractUnitPrice: "",
      },
    ]);
  };

  const addNewDraftItem = () => {
    setDraftItems((prev) => [
      ...prev,
      {
        mode: "new",
        itemCode: "",
        title: "",
        description: "",
        unit: "",
        contractQty: "",
        contractUnitPrice: "",
        discipline: "general",
      },
    ]);
  };

  const updateDraftItem = (
    index: number,
    patch: Partial<ApproveChangeOrderDraftItem>
  ) => {
    setDraftItems((prev) =>
      prev.map((item, i) => (i === index ? { ...item, ...patch } : item))
    );
  };

  const removeDraftItem = (index: number) => {
    setDraftItems((prev) => prev.filter((_, i) => i !== index));
  };

  const handleApprove = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!approveTarget) return;
    setApproveError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await approveChangeOrderAction({
        projectId,
        changeOrderId: approveTarget.id,
        includeItems,
        items: includeItems ? draftItems : undefined,
      });
      if (!res.ok) {
        setApproveError(res.message);
        router.refresh();
        return;
      }
      setApproveTarget(null);
      setNotice({ tone: "success", message: res.message });
      router.refresh();
    });
  };

  const openRejectModal = (co: ChangeOrderRow) => {
    setRejectTarget(co);
    setRejectReason("");
    setRejectError(null);
  };

  const handleReject = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!rejectTarget) return;
    setRejectError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await rejectChangeOrderAction({
        projectId,
        changeOrderId: rejectTarget.id,
        reason: rejectReason,
      });
      if (!res.ok) {
        setRejectError(res.message);
        router.refresh();
        return;
      }
      setRejectTarget(null);
      setNotice({ tone: "success", message: res.message });
      router.refresh();
    });
  };

  const boqById = new Map(boqItems.map((b) => [b.boq_item_id, b]));

  return (
    <div className="space-y-4">
      {notice ? (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm ${
            notice.tone === "success"
              ? "border-emerald-300/70 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
              : "border-red-300/70 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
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

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-bold text-foreground">
            سجل أوامر التغيير ({totalCount})
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            تُدار أوامر التغيير وفق دورة اعتماد (مسودة ← مقدم ← معتمد / مرفوض)
            مع منع الاعتماد الذاتي لجميع الأدوار.
          </p>
        </div>

        {canCreate ? (
          <button
            type="button"
            onClick={openCreateModal}
            disabled={isPending || !isProjectWritable}
            title={
              !isProjectWritable
                ? "لا يمكن إنشاء أمر تغيير لمشروع مغلق أو ملغي"
                : undefined
            }
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            <span>أمر تغيير جديد</span>
          </button>
        ) : null}
      </div>

      {changeOrders.length === 0 ? (
        <EmptyState
          icon={FileDiff}
          title="لا توجد أوامر تغيير لهذا المشروع"
          description={
            canCreate
              ? "ابدأ بإنشاء أمر تغيير جديد كمسودة أو إرساله مباشرة للاعتماد."
              : "لم يتم تسجيل أي أوامر تغيير لهذا المشروع حتى الآن."
          }
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] border-collapse text-right text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/60 text-xs font-semibold text-muted-foreground">
                  <th className="whitespace-nowrap px-4 py-3.5">رقم الأمر</th>
                  <th className="min-w-[240px] px-4 py-3.5">الوصف</th>
                  <th className="whitespace-nowrap px-4 py-3.5">
                    الأثر الزمني (يوم)
                  </th>
                  <th className="whitespace-nowrap px-4 py-3.5">الحالة</th>
                  <th className="whitespace-nowrap px-4 py-3.5">
                    تاريخ الإنشاء
                  </th>
                  <th className="whitespace-nowrap px-4 py-3.5">
                    تاريخ الاعتماد
                  </th>
                  <th className="whitespace-nowrap px-4 py-3.5">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {changeOrders.map((co) => {
                  const isCreator =
                    Boolean(co.created_by) && co.created_by === currentUserId;
                  const canSubmitRow =
                    canCreate && isProjectWritable && co.status === "draft";
                  const canApproveRow =
                    canApprove &&
                    isProjectWritable &&
                    (co.status === "submitted" ||
                      co.status === "pending_approval");
                  const canRejectRow =
                    canApprove && isProjectWritable && co.status === "submitted";

                  return (
                    <tr
                      key={co.id}
                      className="align-top transition-colors hover:bg-muted/40"
                    >
                      <td className="whitespace-nowrap px-4 py-3.5 font-semibold text-foreground">
                        {co.co_number}
                      </td>
                      <td className="px-4 py-3.5 text-foreground">
                        <p className="whitespace-pre-wrap leading-relaxed">
                          {co.description}
                        </p>
                        {co.status === "rejected" && co.rejection_reason ? (
                          <div className="mt-2 rounded-lg border border-red-300/70 bg-red-50 px-3 py-2 text-xs text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
                            <span className="font-semibold">سبب الرفض: </span>
                            <span>{co.rejection_reason}</span>
                          </div>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 tabular-nums text-foreground">
                        {formatNullableNumber(co.schedule_impact_days ?? 0)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5">
                        <LogStatusBadge status={co.status} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs text-muted-foreground">
                        {formatRiyadhDate(co.created_at, "—")}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs text-muted-foreground">
                        {formatRiyadhDate(co.approved_at, "—")}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setAttachmentsCo(co)}
                            className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
                          >
                            <Paperclip className="h-3.5 w-3.5 text-primary dark:text-accent" />
                            <span>المرفقات</span>
                          </button>

                          {canSubmitRow ? (
                            <button
                              type="button"
                              onClick={() => handleSubmitDraft(co)}
                              disabled={isPending}
                              className="inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:cursor-not-allowed disabled:opacity-50 dark:border-accent/30 dark:bg-accent/15 dark:text-accent"
                            >
                              <Send className="h-3.5 w-3.5" />
                              <span>إرسال</span>
                            </button>
                          ) : null}

                          {canApproveRow ? (
                            <button
                              type="button"
                              onClick={() => openApproveModal(co)}
                              disabled={isPending || isCreator}
                              title={
                                isCreator
                                  ? "لا يمكن لمنشئ أمر التغيير اعتماده (يجب أن يعتمد من مستخدم آخر)"
                                  : undefined
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300/70 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-900 transition-colors hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-200 dark:hover:bg-emerald-500/25"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>اعتماد</span>
                            </button>
                          ) : null}

                          {canRejectRow ? (
                            <button
                              type="button"
                              onClick={() => openRejectModal(co)}
                              disabled={isPending}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-300/70 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-900 transition-colors hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-500/30 dark:bg-red-500/15 dark:text-red-200 dark:hover:bg-red-500/25"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              <span>رفض</span>
                            </button>
                          ) : null}

                        </div>
                        {canApproveRow && isCreator ? (
                          <p className="mt-1 text-[11px] text-warning">
                            بانتظار اعتماد مستخدم آخر
                          </p>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create Change Order Modal */}
      {createOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-co-title"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3
                id="create-co-title"
                className="text-base font-bold text-slate-900"
              >
                إنشاء أمر تغيير جديد
              </h3>
              <button
                type="button"
                onClick={() => !isPending && setCreateOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="إغلاق"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4 px-5 py-4">
              {createError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{createError}</span>
                </div>
              ) : null}

              <div>
                <label
                  htmlFor="co-number"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  رقم أمر التغيير <span className="text-red-500">*</span>
                </label>
                <input
                  id="co-number"
                  type="text"
                  maxLength={80}
                  value={coNumber}
                  onChange={(e) => setCoNumber(e.target.value)}
                  placeholder="مثال: VO-001"
                  disabled={isPending}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20 disabled:bg-slate-50"
                />
              </div>

              <div>
                <label
                  htmlFor="co-description"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  وصف أمر التغيير <span className="text-red-500">*</span>
                </label>
                <textarea
                  id="co-description"
                  rows={4}
                  maxLength={2000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="اشرح نطاق التغيير ومبرراته الفنية أو التعاقدية..."
                  disabled={isPending}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20 disabled:bg-slate-50"
                />
                <p className="mt-1 text-left text-[11px] text-slate-400 tabular-nums">
                  {description.length} / 2000
                </p>
              </div>

              <div>
                <label
                  htmlFor="co-schedule-impact"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  الأثر الزمني المتوقع (بالأيام)
                </label>
                <input
                  id="co-schedule-impact"
                  type="text"
                  inputMode="numeric"
                  value={scheduleImpactDays}
                  onChange={(e) => setScheduleImpactDays(e.target.value)}
                  placeholder="0"
                  disabled={isPending}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 tabular-nums focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20 disabled:bg-slate-50"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                disabled={isPending}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => handleCreate(false)}
                disabled={isPending}
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-300 bg-sky-50 px-4 py-2 text-sm font-semibold text-sky-800 hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : null}
                <span>حفظ كمسودة</span>
              </button>
              <button
                type="button"
                onClick={() => handleCreate(true)}
                disabled={isPending}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                <span>إنشاء وإرسال للاعتماد</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Approve Change Order Modal */}
      {approveTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="approve-co-title"
        >
          <form
            onSubmit={handleApprove}
            className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <h3
                  id="approve-co-title"
                  className="text-base font-bold text-slate-900"
                >
                  اعتماد أمر التغيير: {approveTarget.co_number}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  الاعتماد نهائي ولا يمكن التراجع عنه. الافتراضي هو اعتماد إداري
                  للرأس فقط دون تعديل بنود جدول الكميات.
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isPending && setApproveTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="إغلاق"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {approveError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{approveError}</span>
                </div>
              ) : null}

              {approveAttachmentCount === 0 ? (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-xl border border-amber-300/70 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                  <span>
                    تنبيه (غير مانع): لا توجد مرفقات معتمدة لهذا أمر التغيير حتى الآن. يمكنك المتابعة في الاعتماد أو إرفاق المستندات أولاً.
                  </span>
                </div>
              ) : null}

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700">
                <p className="font-semibold text-slate-900">الوصف:</p>
                <p className="mt-1 whitespace-pre-wrap">
                  {approveTarget.description}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setIncludeItems((v) => !v)}
                  disabled={isPending}
                  className="flex w-full items-center justify-between px-4 py-3 text-right text-sm font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <span>
                    تعديل أو إضافة بنود جدول الكميات (اختياري)
                  </span>
                  {includeItems ? (
                    <ChevronUp className="h-4 w-4 text-slate-500" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-slate-500" />
                  )}
                </button>

                {includeItems ? (
                  <div className="space-y-3 border-t border-slate-200 p-4">
                    <p className="text-xs text-slate-500">
                      للحذف الجزئي (Omission) لبند موجود، أدخل قيمة سالبة في حقل
                      فرق الكمية (qty_delta) بشرط ألا تقل الكمية الناتجة عن
                      الصفر أو عن الكمية المفوترة.
                    </p>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={addExistingDraftItem}
                        disabled={isPending || boqItems.length === 0}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>تعديل بند موجود</span>
                      </button>
                      <button
                        type="button"
                        onClick={addNewDraftItem}
                        disabled={isPending}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>إضافة بند جديد</span>
                      </button>
                    </div>

                    {draftItems.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-300 py-4 text-center text-xs text-slate-500">
                        لم تتم إضافة بنود بعد. اختر تعديل بند موجود أو إضافة بند
                        جديد.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {draftItems.map((row, idx) => {
                          const selectedBoq =
                            row.mode === "existing" && row.boqItemId
                              ? boqById.get(row.boqItemId)
                              : undefined;
                          return (
                            <div
                              key={idx}
                              className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3"
                            >
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-semibold text-slate-700">
                                  {row.mode === "existing"
                                    ? `بند موجود #${idx + 1}`
                                    : `بند جديد #${idx + 1}`}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => removeDraftItem(idx)}
                                  disabled={isPending}
                                  className="inline-flex items-center gap-1 text-xs text-red-600 hover:text-red-700"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span>إزالة</span>
                                </button>
                              </div>

                              {row.mode === "existing" ? (
                                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                                  <div className="sm:col-span-3">
                                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                                      البند
                                    </label>
                                    <select
                                      value={row.boqItemId ?? ""}
                                      onChange={(e) =>
                                        updateDraftItem(idx, {
                                          boqItemId: e.target.value,
                                        })
                                      }
                                      disabled={isPending}
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                                    >
                                      {boqItems.map((b) => (
                                        <option
                                          key={b.boq_item_id}
                                          value={b.boq_item_id}
                                        >
                                          {b.item_code} — {b.title}
                                        </option>
                                      ))}
                                    </select>
                                    {selectedBoq ? (
                                      <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                                        الكمية الحالية:{" "}
                                        {formatNullableNumber(
                                          selectedBoq.contract_qty
                                        )}{" "}
                                        {selectedBoq.unit ?? ""} | المفوتر:{" "}
                                        {formatNullableNumber(
                                          selectedBoq.total_billed_qty
                                        )}{" "}
                                        | الإجمالي:{" "}
                                        {formatSAR(selectedBoq.contract_total)}
                                      </p>
                                    ) : null}
                                  </div>
                                  <div>
                                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                                      فرق الكمية (qty_delta)
                                    </label>
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      value={row.qtyDelta ?? ""}
                                      onChange={(e) =>
                                        updateDraftItem(idx, {
                                          qtyDelta: e.target.value,
                                        })
                                      }
                                      placeholder="مثال: +10 أو -5"
                                      disabled={isPending}
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs tabular-nums text-slate-900"
                                    />
                                  </div>
                                  <div className="sm:col-span-2">
                                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                                      سعر الوحدة الجديد (اختياري)
                                    </label>
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      value={row.contractUnitPrice ?? ""}
                                      onChange={(e) =>
                                        updateDraftItem(idx, {
                                          contractUnitPrice: e.target.value,
                                        })
                                      }
                                      placeholder="اتركه فارغاً للإبقاء على السعر الحالي"
                                      disabled={isPending}
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs tabular-nums text-slate-900"
                                    />
                                  </div>
                                </div>
                              ) : (
                                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                  <div>
                                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                                      كود البند *
                                    </label>
                                    <input
                                      type="text"
                                      value={row.itemCode ?? ""}
                                      onChange={(e) =>
                                        updateDraftItem(idx, {
                                          itemCode: e.target.value,
                                        })
                                      }
                                      placeholder="مثال: VO-E-01"
                                      disabled={isPending}
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                                    />
                                  </div>
                                  <div>
                                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                                      التخصص
                                    </label>
                                    <select
                                      value={row.discipline ?? "general"}
                                      onChange={(e) =>
                                        updateDraftItem(idx, {
                                          discipline: e.target.value,
                                        })
                                      }
                                      disabled={isPending}
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                                    >
                                      {DISCIPLINE_OPTIONS.map((opt) => (
                                        <option
                                          key={opt.value}
                                          value={opt.value}
                                        >
                                          {opt.label}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  <div className="sm:col-span-2">
                                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                                      عنوان البند *
                                    </label>
                                    <input
                                      type="text"
                                      value={row.title ?? ""}
                                      onChange={(e) =>
                                        updateDraftItem(idx, {
                                          title: e.target.value,
                                        })
                                      }
                                      disabled={isPending}
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                                    />
                                  </div>
                                  <div>
                                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                                      الوحدة *
                                    </label>
                                    <input
                                      type="text"
                                      value={row.unit ?? ""}
                                      onChange={(e) =>
                                        updateDraftItem(idx, {
                                          unit: e.target.value,
                                        })
                                      }
                                      placeholder="مثال: متر، عدد"
                                      disabled={isPending}
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                                    />
                                  </div>
                                  <div>
                                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                                      الكمية *
                                    </label>
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      value={row.contractQty ?? ""}
                                      onChange={(e) =>
                                        updateDraftItem(idx, {
                                          contractQty: e.target.value,
                                        })
                                      }
                                      disabled={isPending}
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs tabular-nums text-slate-900"
                                    />
                                  </div>
                                  <div className="sm:col-span-2">
                                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                                      سعر الوحدة التعاقدي (ر.س) *
                                    </label>
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      value={row.contractUnitPrice ?? ""}
                                      onChange={(e) =>
                                        updateDraftItem(idx, {
                                          contractUnitPrice: e.target.value,
                                        })
                                      }
                                      disabled={isPending}
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs tabular-nums text-slate-900"
                                    />
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setApproveTarget(null)}
                disabled={isPending}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                <span>تأكيد الاعتماد</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Reject Change Order Modal */}
      {rejectTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reject-co-title"
        >
          <form
            onSubmit={handleReject}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3
                id="reject-co-title"
                className="text-base font-bold text-slate-900"
              >
                رفض أمر التغيير: {rejectTarget.co_number}
              </h3>
              <button
                type="button"
                onClick={() => !isPending && setRejectTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="إغلاق"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4 px-5 py-4">
              {rejectError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{rejectError}</span>
                </div>
              ) : null}

              <div>
                <label
                  htmlFor="co-reject-reason"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  سبب الرفض <span className="text-red-500">*</span>
                </label>
                <textarea
                  id="co-reject-reason"
                  rows={4}
                  maxLength={1000}
                  required
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="اذكر سبب رفض أمر التغيير بوضوح..."
                  disabled={isPending}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-500/20 disabled:bg-slate-50"
                />
                <p className="mt-1 text-left text-[11px] text-slate-400 tabular-nums">
                  {rejectReason.length} / 1000
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                disabled={isPending}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={isPending || rejectReason.trim().length === 0}
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <XCircle className="h-4 w-4" />
                )}
                <span>تأكيد الرفض</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {attachmentsCo ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="مرفقات أمر التغيير"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          onClick={() => setAttachmentsCo(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-slate-50 p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-slate-900">
                  مرفقات أمر التغيير — {attachmentsCo.co_number}
                </p>
                <p className="truncate text-xs text-slate-500">
                  {attachmentsCo.description}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAttachmentsCo(null)}
                aria-label="إغلاق"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <EntityAttachmentsPanel
              entityType="change_order"
              entityId={attachmentsCo.id}
              entityStatus={attachmentsCo.status}
              defaultCategory="approval"
              currentUserId={currentUserId}
              userRole={userRole}
              canUpload={canUploadAttachments}
              title="اعتمادات ومستندات أمر التغيير"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
