"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Loader2,
  Pencil,
  Plus,
  Save,
  Send,
  X,
} from "lucide-react";
import {
  createSiteDailyLogAction,
  updateOwnDraftDailyLogAction,
} from "@/app/daily-logs/actions";
import type {
  BoqItemOption,
  ProjectOption,
  SiteDailyLogWithProject,
} from "@/lib/types";

export function SiteDailyLogModal({
  projects,
  boqItems,
  defaultDate,
  existingDraft,
  triggerLabel = "إنشاء يومية موقع",
  triggerVariant = "primary",
  onSuccess,
}: {
  projects: ProjectOption[];
  boqItems: BoqItemOption[];
  defaultDate: string;
  existingDraft?: SiteDailyLogWithProject;
  triggerLabel?: string;
  triggerVariant?: "primary" | "secondary" | "inline";
  onSuccess?: (message: string) => void;
}) {
  const router = useRouter();
  const isEditing = Boolean(existingDraft);

  const [open, setOpen] = useState(false);
  const [projectId, setProjectId] = useState(
    existingDraft?.project_id ?? projects[0]?.id ?? ""
  );
  const [boqItemId, setBoqItemId] = useState(existingDraft?.boq_item_id ?? "");
  const [logDate, setLogDate] = useState(
    existingDraft?.log_date ?? defaultDate
  );
  const [executedQty, setExecutedQty] = useState(
    existingDraft?.executed_qty !== null &&
      existingDraft?.executed_qty !== undefined
      ? String(existingDraft.executed_qty)
      : "0"
  );
  const [laborCount, setLaborCount] = useState(
    existingDraft?.labor_count !== null &&
      existingDraft?.labor_count !== undefined
      ? String(existingDraft.labor_count)
      : "0"
  );
  const [notes, setNotes] = useState(existingDraft?.notes ?? "");
  const [busyMode, setBusyMode] = useState<"draft" | "submit" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const openModal = () => {
    setProjectId(existingDraft?.project_id ?? projects[0]?.id ?? "");
    setBoqItemId(existingDraft?.boq_item_id ?? "");
    setLogDate(existingDraft?.log_date ?? defaultDate);
    setExecutedQty(
      existingDraft?.executed_qty !== null &&
        existingDraft?.executed_qty !== undefined
        ? String(existingDraft.executed_qty)
        : "0"
    );
    setLaborCount(
      existingDraft?.labor_count !== null &&
        existingDraft?.labor_count !== undefined
        ? String(existingDraft.labor_count)
        : "0"
    );
    setNotes(existingDraft?.notes ?? "");
    setError(null);
    setOpen(true);
  };

  const closeModal = () => {
    if (busyMode) return;
    setOpen(false);
    setError(null);
  };

  const filteredBoqItems = projectId
    ? boqItems.filter((b) => b.project_id === projectId)
    : [];

  const handleSave = async (submitImmediately: boolean) => {
    if (busyMode) return;
    setError(null);

    if (!projectId) {
      setError("يرجى اختيار المشروع.");
      return;
    }

    const parsedQty = Number(executedQty);
    if (!Number.isFinite(parsedQty) || parsedQty < 0) {
      setError("يرجى إدخال كمية منفذة صالحة (0 أو أكثر).");
      return;
    }

    const parsedLabor = Number(laborCount);
    if (
      !Number.isFinite(parsedLabor) ||
      !Number.isInteger(parsedLabor) ||
      parsedLabor < 0
    ) {
      setError("يرجى إدخال عدد عمالة صحيح (0 أو أكثر).");
      return;
    }

    if (!notes.trim()) {
      setError("يرجى كتابة ملخص الأعمال المنفذة أو ملاحظات الموقع.");
      return;
    }

    setBusyMode(submitImmediately ? "submit" : "draft");
    try {
      const payload = {
        id: existingDraft?.id ?? null,
        project_id: projectId,
        boq_item_id: boqItemId || null,
        log_date: logDate,
        executed_qty: parsedQty,
        labor_count: parsedLabor,
        notes: notes.trim(),
        submitImmediately,
      };

      const res = isEditing
        ? await updateOwnDraftDailyLogAction(payload)
        : await createSiteDailyLogAction(payload);

      if (!res.ok) {
        setError(res.message);
        if (res.alreadyChanged) {
          router.refresh();
        }
        return;
      }

      setOpen(false);
      onSuccess?.(res.message);
      router.refresh();
    } catch {
      setError("تعذر الاتصال بالخادم. يرجى المحاولة مرة أخرى.");
    } finally {
      setBusyMode(null);
    }
  };

  const triggerClass =
    triggerVariant === "inline"
      ? "inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
      : triggerVariant === "secondary"
        ? "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 shadow-xs transition-colors hover:bg-slate-50"
        : "inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white shadow-xs transition-colors hover:bg-slate-800";

  return (
    <>
      <button type="button" onClick={openModal} className={triggerClass}>
        {isEditing ? (
          <Pencil className="h-3.5 w-3.5" />
        ) : (
          <Plus className="h-4 w-4" />
        )}
        <span>{triggerLabel}</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="site-daily-log-modal-title"
        >
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={closeModal}
            aria-hidden="true"
          />
          <div className="relative z-10 max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h2
                  id="site-daily-log-modal-title"
                  className="text-base font-bold text-slate-900"
                >
                  {isEditing ? "تعديل مسودة يومية الموقع" : "تسجيل يومية موقع جديدة"}
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  يمكنك حفظ التقرير كمسودة لاستكماله لاحقاً أو تقديمه مباشرة للاعتماد.
                </p>
              </div>
              <button
                type="button"
                onClick={closeModal}
                disabled={Boolean(busyMode)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
                aria-label="إغلاق"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {error ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{error}</span>
                </div>
              ) : null}

              <div>
                <label
                  htmlFor="site-log-project"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  المشروع <span className="text-red-600">*</span>
                </label>
                <select
                  id="site-log-project"
                  value={projectId}
                  disabled={Boolean(busyMode)}
                  onChange={(e) => {
                    setProjectId(e.target.value);
                    setBoqItemId("");
                  }}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                >
                  <option value="">اختر المشروع...</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.project_code} — {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {filteredBoqItems.length > 0 ? (
                <div>
                  <label
                    htmlFor="site-log-boq"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    بند جدول الكميات (اختياري)
                  </label>
                  <select
                    id="site-log-boq"
                    value={boqItemId}
                    disabled={Boolean(busyMode)}
                    onChange={(e) => setBoqItemId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                  >
                    <option value="">بدون تحديد بند الآن</option>
                    {filteredBoqItems.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.item_code} — {item.title}
                        {item.unit ? ` (${item.unit})` : ""}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="site-log-date"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    تاريخ اليومية <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="site-log-date"
                    type="date"
                    value={logDate}
                    disabled={Boolean(busyMode)}
                    onChange={(e) => setLogDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="site-log-qty"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    الكمية المنفذة <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="site-log-qty"
                    type="number"
                    min="0"
                    step="any"
                    inputMode="decimal"
                    value={executedQty}
                    disabled={Boolean(busyMode)}
                    onChange={(e) => setExecutedQty(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="site-log-labor"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    عدد العمالة <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="site-log-labor"
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    value={laborCount}
                    disabled={Boolean(busyMode)}
                    onChange={(e) => setLaborCount(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="site-log-notes"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  ملخص الأعمال المنفذة والملاحظات <span className="text-red-600">*</span>
                </label>
                <textarea
                  id="site-log-notes"
                  rows={4}
                  value={notes}
                  disabled={Boolean(busyMode)}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="تفاصيل الأعمال المنفذة، الطابق/المنطقة، وأي معوقات ميدانية..."
                  className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={closeModal}
                disabled={Boolean(busyMode)}
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void handleSave(false)}
                disabled={Boolean(busyMode)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                {busyMode === "draft" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                <span>حفظ كمسودة</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSave(true)}
                disabled={Boolean(busyMode)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {busyMode === "submit" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span>حفظ وتقديم للاعتماد</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
