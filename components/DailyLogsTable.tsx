"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardList,
  Loader2,
  Users,
  X,
} from "lucide-react";
import {
  approveSiteDailyLog,
  rejectSiteDailyLog,
} from "@/app/daily-logs/actions";
import {
  formatNullableNumber,
  formatRiyadhDate,
  formatRiyadhTime,
  getSourceChannelLabel,
} from "@/lib/format";
import type { BoqItemOption, SiteDailyLogWithProject } from "@/lib/types";
import { EmptyState } from "./EmptyState";
import { LogStatusBadge } from "./StatusBadge";

interface PendingConfirmation {
  log: SiteDailyLogWithProject;
  action: "approve" | "reject";
}

interface ApprovalFormState {
  boqItemId: string;
  executedQty: string;
  consultantApprovedQty: string;
  billedQty: string;
}

function buildInitialApprovalForm(
  log: SiteDailyLogWithProject
): ApprovalFormState {
  const executedVal =
    log.executed_qty !== null && log.executed_qty !== undefined
      ? String(log.executed_qty)
      : "";

  const consultantVal =
    log.consultant_approved_qty !== null &&
    log.consultant_approved_qty !== undefined &&
    log.consultant_approved_qty !== 0
      ? String(log.consultant_approved_qty)
      : executedVal;

  const billedVal =
    log.billed_qty !== null && log.billed_qty !== undefined
      ? String(log.billed_qty)
      : "0";

  return {
    boqItemId: log.boq_item_id ?? "",
    executedQty: executedVal,
    consultantApprovedQty: consultantVal,
    billedQty: billedVal,
  };
}

function parseQuantityInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

export function DailyLogsTable({
  logs,
  boqItems,
}: {
  logs: SiteDailyLogWithProject[];
  boqItems: BoqItemOption[];
}) {
  const router = useRouter();
  const [confirmState, setConfirmState] = useState<PendingConfirmation | null>(
    null
  );
  const [approvalForm, setApprovalForm] = useState<ApprovalFormState>({
    boqItemId: "",
    executedQty: "",
    consultantApprovedQty: "",
    billedQty: "0",
  });
  const [modalError, setModalError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "warning" | "error";
    message: string;
  } | null>(null);

  const openModal = (
    log: SiteDailyLogWithProject,
    action: "approve" | "reject"
  ) => {
    setModalError(null);
    if (action === "approve") {
      setApprovalForm(buildInitialApprovalForm(log));
    }
    setConfirmState({ log, action });
  };

  const closeModal = () => {
    if (busyId) return;
    setConfirmState(null);
    setModalError(null);
  };

  const modalProjectBoqItems =
    confirmState?.log.project_id
      ? boqItems.filter((item) => item.project_id === confirmState.log.project_id)
      : [];

  const handleConfirmAction = async () => {
    if (!confirmState) return;
    const { log, action } = confirmState;
    setModalError(null);

    if (action === "approve") {
      const projectBoqItems = log.project_id
        ? boqItems.filter((item) => item.project_id === log.project_id)
        : [];
      const hasProjectBoqItems = projectBoqItems.length > 0;

      if (hasProjectBoqItems && !approvalForm.boqItemId) {
        setModalError("يجب اختيار بند جدول الكميات (BOQ) قبل اعتماد التقرير.");
        return;
      }

      const executedQty = parseQuantityInput(approvalForm.executedQty);
      if (executedQty === null) {
        setModalError("يجب إدخال قيمة رقمية صالحة للكمية المنفذة (0 أو أكثر).");
        return;
      }

      const consultantApprovedQty = parseQuantityInput(
        approvalForm.consultantApprovedQty
      );
      if (consultantApprovedQty === null) {
        setModalError(
          "يجب إدخال قيمة رقمية صالحة للكمية المعتمدة من الاستشاري (0 أو أكثر)."
        );
        return;
      }

      const billedQty = parseQuantityInput(approvalForm.billedQty);
      if (billedQty === null) {
        setModalError("يجب إدخال قيمة رقمية صالحة للكمية المفوترة (0 أو أكثر).");
        return;
      }

      if (consultantApprovedQty > executedQty) {
        setModalError(
          "الكمية المعتمدة من الاستشاري يجب أن تكون أقل من أو تساوي الكمية المنفذة."
        );
        return;
      }

      if (billedQty > consultantApprovedQty) {
        setModalError(
          "الكمية المفوترة يجب أن تكون أقل من أو تساوي الكمية المعتمدة من الاستشاري."
        );
        return;
      }

      setBusyId(log.id);
      setFeedback(null);

      try {
        const result = await approveSiteDailyLog({
          id: log.id,
          boq_item_id: hasProjectBoqItems ? approvalForm.boqItemId : null,
          executed_qty: executedQty,
          consultant_approved_qty: consultantApprovedQty,
          billed_qty: billedQty,
        });

        if (result.ok) {
          setConfirmState(null);
          setModalError(null);
          setFeedback({ type: "success", message: result.message });
          router.refresh();
        } else {
          setModalError(result.message);
          if (result.alreadyChanged) {
            router.refresh();
          }
        }
      } catch {
        setModalError("تعذر تنفيذ الإجراء. يرجى المحاولة مرة أخرى.");
      } finally {
        setBusyId(null);
      }
      return;
    }

    setBusyId(log.id);
    setFeedback(null);

    try {
      const result = await rejectSiteDailyLog(log.id);

      if (result.ok) {
        setConfirmState(null);
        setModalError(null);
        setFeedback({ type: "success", message: result.message });
        router.refresh();
      } else if (result.alreadyChanged) {
        setConfirmState(null);
        setModalError(null);
        setFeedback({ type: "warning", message: result.message });
        router.refresh();
      } else {
        setModalError(result.message);
      }
    } catch {
      setModalError("تعذر تنفيذ الإجراء. يرجى المحاولة مرة أخرى.");
    } finally {
      setBusyId(null);
    }
  };

  if (logs.length === 0) {
    return (
      <EmptyState
        icon={ClipboardList}
        title="لا توجد يوميات موقع مطابقة"
        description="لم يتم العثور على تقارير يومية ضمن هذا التصنيف حالياً."
      />
    );
  }

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : feedback.type === "warning"
                ? "border-amber-200 bg-amber-50 text-amber-900"
                : "border-red-200 bg-red-50 text-red-900"
          }`}
        >
          <div className="flex items-center gap-2.5">
            {feedback.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span className="font-medium">{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="rounded-md p-1 opacity-70 hover:opacity-100"
            aria-label="إخفاء التنبيه"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Desktop Table */}
      <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs md:block">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-right text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                <th className="px-4 py-3.5">المشروع</th>
                <th className="whitespace-nowrap px-4 py-3.5">تاريخ اليومية</th>
                <th className="whitespace-nowrap px-4 py-3.5">العمالة</th>
                <th className="whitespace-nowrap px-4 py-3.5">المصدر</th>
                <th className="whitespace-nowrap px-4 py-3.5">الحالة</th>
                <th className="px-4 py-3.5">الملاحظات والتفاصيل</th>
                <th className="whitespace-nowrap px-4 py-3.5">الإجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((log) => {
                const isDraft = log.status === "draft";
                const isBusy = busyId === log.id;
                return (
                  <tr
                    key={log.id}
                    className="align-top transition-colors hover:bg-slate-50/60"
                  >
                    <td className="px-4 py-4">
                      <p className="font-semibold text-slate-900">
                        {log.project_name || "مشروع غير محدد"}
                      </p>
                      {log.project_code ? (
                        <p className="mt-0.5 text-xs text-slate-500">
                          {log.project_code}
                        </p>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 text-slate-700">
                      <div>{formatRiyadhDate(log.log_date)}</div>
                      {formatRiyadhTime(log.created_at) ? (
                        <div className="mt-0.5 text-xs text-slate-500">
                          {formatRiyadhTime(log.created_at)}
                        </div>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-4">
                      {log.labor_count !== null &&
                      log.labor_count !== undefined ? (
                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-900">
                          <Users className="h-3.5 w-3.5 text-slate-400" />
                          {formatNullableNumber(log.labor_count)}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 text-slate-600">
                      {getSourceChannelLabel(log.source_channel)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-4">
                      <LogStatusBadge status={log.status} />
                    </td>
                    <td className="max-w-md px-4 py-4">
                      {log.notes ? (
                        <p className="whitespace-pre-line text-sm leading-relaxed text-slate-700">
                          {log.notes}
                        </p>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                      {(log.executed_qty !== null ||
                        log.consultant_approved_qty !== null ||
                        log.billed_qty !== null) && (
                        <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-500">
                          {log.executed_qty !== null && (
                            <span className="rounded-md bg-slate-100 px-2 py-0.5">
                              المنفذ: {formatNullableNumber(log.executed_qty)}
                            </span>
                          )}
                          {log.consultant_approved_qty !== null && (
                            <span className="rounded-md bg-slate-100 px-2 py-0.5">
                              معتمد الاستشاري:{" "}
                              {formatNullableNumber(log.consultant_approved_qty)}
                            </span>
                          )}
                          {log.billed_qty !== null && (
                            <span className="rounded-md bg-slate-100 px-2 py-0.5">
                              المفوتر: {formatNullableNumber(log.billed_qty)}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-4">
                      {isDraft ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openModal(log, "approve")}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Check className="h-3.5 w-3.5" />
                            )}
                            اعتماد التقرير
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openModal(log, "reject")}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            رفض
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mobile Cards */}
      <div className="space-y-3 md:hidden">
        {logs.map((log) => {
          const isDraft = log.status === "draft";
          const isBusy = busyId === log.id;
          return (
            <div
              key={log.id}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">
                    {log.project_name || "مشروع غير محدد"}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {formatRiyadhDate(log.log_date)}
                    {formatRiyadhTime(log.created_at)
                      ? ` • ${formatRiyadhTime(log.created_at)}`
                      : ""}{" "}
                    • {getSourceChannelLabel(log.source_channel)}
                  </p>
                </div>
                <LogStatusBadge status={log.status} />
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 font-medium text-slate-800">
                  <Users className="h-3.5 w-3.5 text-slate-500" />
                  العمالة:{" "}
                  {log.labor_count !== null && log.labor_count !== undefined
                    ? formatNullableNumber(log.labor_count)
                    : "—"}
                </span>
                {log.executed_qty !== null && (
                  <span className="rounded-lg bg-slate-100 px-2.5 py-1">
                    المنفذ: {formatNullableNumber(log.executed_qty)}
                  </span>
                )}
              </div>

              {log.notes ? (
                <p className="mt-3 whitespace-pre-line rounded-xl bg-slate-50 p-3 text-sm leading-relaxed text-slate-700">
                  {log.notes}
                </p>
              ) : null}

              {isDraft && (
                <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => openModal(log, "approve")}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {isBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    )}
                    اعتماد التقرير
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => openModal(log, "reject")}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    رفض
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Confirmation Dialog */}
      {confirmState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-log-action-title"
        >
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={closeModal}
            aria-hidden="true"
          />
          <div className="relative z-10 max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  id="confirm-log-action-title"
                  className="text-base font-bold text-slate-900"
                >
                  {confirmState.action === "approve"
                    ? "اعتماد التقرير اليومي وربطه بجدول الكميات"
                    : "تأكيد رفض التقرير اليومي"}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {confirmState.log.project_name || "مشروع غير محدد"} •{" "}
                  {formatRiyadhDate(confirmState.log.log_date)}
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={closeModal}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
                aria-label="إغلاق"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {confirmState.action === "approve" ? (
              <div className="mt-4 space-y-4">
                <div>
                  <label
                    htmlFor="approve-boq-item"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    بند جدول الكميات (BOQ)
                    {modalProjectBoqItems.length > 0 ? (
                      <span className="mr-1 text-red-600">*</span>
                    ) : null}
                  </label>
                  {modalProjectBoqItems.length > 0 ? (
                    <select
                      id="approve-boq-item"
                      value={approvalForm.boqItemId}
                      disabled={Boolean(busyId)}
                      onChange={(e) => {
                        setModalError(null);
                        setApprovalForm((prev) => ({
                          ...prev,
                          boqItemId: e.target.value,
                        }));
                      }}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20 disabled:bg-slate-50"
                    >
                      <option value="">اختر بند جدول الكميات...</option>
                      {modalProjectBoqItems.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.item_code} - {item.title}
                          {item.unit ? ` (${item.unit})` : ""}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                      لا توجد بنود جدول كميات مسجلة لهذا المشروع (سيتم الاعتماد
                      بدون ربط بند).
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="approve-executed-qty"
                      className="mb-1.5 block text-xs font-semibold text-slate-700"
                    >
                      الكمية المنفذة <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="approve-executed-qty"
                      type="number"
                      min="0"
                      step="any"
                      inputMode="decimal"
                      disabled={Boolean(busyId)}
                      value={approvalForm.executedQty}
                      onChange={(e) => {
                        setModalError(null);
                        setApprovalForm((prev) => ({
                          ...prev,
                          executedQty: e.target.value,
                        }));
                      }}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20 disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="approve-consultant-qty"
                      className="mb-1.5 block text-xs font-semibold text-slate-700"
                    >
                      معتمد الاستشاري <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="approve-consultant-qty"
                      type="number"
                      min="0"
                      step="any"
                      inputMode="decimal"
                      disabled={Boolean(busyId)}
                      value={approvalForm.consultantApprovedQty}
                      onChange={(e) => {
                        setModalError(null);
                        setApprovalForm((prev) => ({
                          ...prev,
                          consultantApprovedQty: e.target.value,
                        }));
                      }}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20 disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="approve-billed-qty"
                      className="mb-1.5 block text-xs font-semibold text-slate-700"
                    >
                      الكمية المفوترة <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="approve-billed-qty"
                      type="number"
                      min="0"
                      step="any"
                      inputMode="decimal"
                      disabled={Boolean(busyId)}
                      value={approvalForm.billedQty}
                      onChange={(e) => {
                        setModalError(null);
                        setApprovalForm((prev) => ({
                          ...prev,
                          billedQty: e.target.value,
                        }));
                      }}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20 disabled:bg-slate-50"
                    />
                  </div>
                </div>

                <p className="text-[11px] text-slate-500">
                  يجب أن تكون الكمية المفوترة أقل من أو تساوي معتمد الاستشاري،
                  ومعتمد الاستشاري أقل من أو يساوي الكمية المنفذة.
                </p>
              </div>
            ) : (
              <p className="mt-3 text-sm leading-relaxed text-slate-600">
                هل أنت متأكد من رفض يومية الموقع لمشروع «
                {confirmState.log.project_name || "مشروع غير محدد"}» بتاريخ{" "}
                {formatRiyadhDate(confirmState.log.log_date)}؟
              </p>
            )}

            {modalError ? (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span>{modalError}</span>
              </div>
            ) : null}

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={closeModal}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={handleConfirmAction}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60 ${
                  confirmState.action === "approve"
                    ? "bg-emerald-600 hover:bg-emerald-700"
                    : "bg-red-600 hover:bg-red-700"
                }`}
              >
                {busyId ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    جارٍ الحفظ...
                  </>
                ) : confirmState.action === "approve" ? (
                  "تأكيد الاعتماد"
                ) : (
                  "تأكيد الرفض"
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
