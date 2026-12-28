"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Paperclip,
  Plus,
  Wallet,
  X,
} from "lucide-react";
import { recordActualCostAction } from "@/app/(dashboard)/projects/[id]/actual-costs/actions";
import { EmptyState } from "@/components/EmptyState";
import { EntityAttachmentsPanel } from "@/components/EntityAttachmentsPanel";
import { formatRiyadhDate, formatSAR } from "@/lib/format";
import type { UserRole } from "@/lib/permissions";
import type { ActualCostRow, BoqItemControl, CostCategory } from "@/lib/types";

const CATEGORY_OPTIONS: ReadonlyArray<{ value: CostCategory; label: string }> = [
  { value: "material", label: "مواد" },
  { value: "labor", label: "عمالة" },
  { value: "equipment", label: "معدات" },
  { value: "subcontractor", label: "مقاول باطن" },
  { value: "direct_expense", label: "مصروف مباشر" },
];

const CATEGORY_LABELS = new Map<CostCategory, string>(
  CATEGORY_OPTIONS.map((c) => [c.value, c.label])
);

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function ActualCostsClient({
  projectId,
  actualCosts,
  totalCount,
  boqItems,
  canWrite,
  currentUserId,
  userRole,
  canUploadAttachments,
}: {
  projectId: string;
  actualCosts: ActualCostRow[];
  totalCount: number;
  boqItems: BoqItemControl[];
  canWrite: boolean;
  currentUserId: string;
  userRole: UserRole;
  canUploadAttachments: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  const [open, setOpen] = useState(false);
  const [attachmentsCost, setAttachmentsCost] = useState<ActualCostRow | null>(
    null
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState("");

  const [boqItemId, setBoqItemId] = useState("");
  const [costDate, setCostDate] = useState(getTodayIso());
  const [category, setCategory] = useState<CostCategory>("material");
  const [amount, setAmount] = useState("");
  const [referenceNo, setReferenceNo] = useState("");
  const [description, setDescription] = useState("");
  const [isAccrued, setIsAccrued] = useState(true);
  const [isInstalled, setIsInstalled] = useState(true);

  const boqById = new Map(boqItems.map((b) => [b.boq_item_id, b]));

  const openModal = () => {
    setFormError(null);
    setIdempotencyKey(generateIdempotencyKey());
    setBoqItemId(boqItems[0]?.boq_item_id ?? "");
    setCostDate(getTodayIso());
    setCategory("material");
    setAmount("");
    setReferenceNo("");
    setDescription("");
    setIsAccrued(true);
    setIsInstalled(true);
    setOpen(true);
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);
    setNotice(null);

    startTransition(async () => {
      const res = await recordActualCostAction({
        projectId,
        boqItemId,
        costDate,
        category,
        amount,
        description: description || null,
        referenceNo: referenceNo || null,
        isAccrued,
        isInstalled,
        idempotencyKey,
      });

      if (!res.ok) {
        setFormError(res.message);
        return;
      }

      setOpen(false);
      setIdempotencyKey("");
      setNotice({ tone: "success", message: res.message });
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      {notice ? (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm ${
            notice.tone === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-800"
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
          <h2 className="text-base font-bold text-slate-900">
            سجل التكاليف الفعلية ({totalCount})
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            مرئي فقط لأدوار الإدارة ومدير المشروع والمكتب الفني والمالية. يحمي
            مفتاح عدم التكرار (idempotency key) من الإدخال المزدوج.
          </p>
        </div>

        {canWrite ? (
          <button
            type="button"
            onClick={openModal}
            disabled={isPending || boqItems.length === 0}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-sky-700 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            <span>تسجيل تكلفة فعلية</span>
          </button>
        ) : null}
      </div>

      {actualCosts.length === 0 ? (
        <EmptyState
          icon={Wallet}
          title="لا توجد تكاليف فعلية مسجلة لهذا المشروع"
          description={
            canWrite
              ? "سجل أول تكلفة فعلية مرتبطة بأحدث إصدار لجدول الكميات."
              : "لم يتم تسجيل أي تكاليف فعلية لهذا المشروع حتى الآن."
          }
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] border-collapse text-right text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="whitespace-nowrap px-4 py-3.5">التاريخ</th>
                  <th className="whitespace-nowrap px-4 py-3.5">بند BOQ</th>
                  <th className="whitespace-nowrap px-4 py-3.5">التصنيف</th>
                  <th className="min-w-[200px] px-4 py-3.5">الوصف</th>
                  <th className="whitespace-nowrap px-4 py-3.5">المرجع</th>
                  <th className="whitespace-nowrap px-4 py-3.5">المبلغ</th>
                  <th className="whitespace-nowrap px-4 py-3.5">المرفقات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {actualCosts.map((cost) => {
                  const boq = boqById.get(cost.boq_item_id);
                  return (
                    <tr
                      key={cost.id}
                      className="align-middle hover:bg-slate-50/60"
                    >
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs text-slate-600">
                        {formatRiyadhDate(cost.cost_date)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs font-semibold text-slate-900">
                        {boq ? `${boq.item_code}` : "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs text-slate-700">
                        {CATEGORY_LABELS.get(cost.category) ?? cost.category}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-700">
                        {cost.description || "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs text-slate-600">
                        {cost.reference_no || "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 font-bold tabular-nums text-slate-900">
                        {formatSAR(cost.amount)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5">
                        <button
                          type="button"
                          onClick={() => setAttachmentsCost(cost)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Paperclip className="h-3.5 w-3.5 text-sky-700" />
                          <span>المرفقات</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="actual-cost-modal-title"
        >
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3
                id="actual-cost-modal-title"
                className="text-base font-bold text-slate-900"
              >
                تسجيل تكلفة فعلية جديدة
              </h3>
              <button
                type="button"
                onClick={() => !isPending && setOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="إغلاق"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3.5 px-5 py-4">
              {formError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              ) : null}

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  بند جدول الكميات (BOQ) *
                </label>
                <select
                  required
                  value={boqItemId}
                  onChange={(e) => setBoqItemId(e.target.value)}
                  disabled={isPending}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {boqItems.map((b) => (
                    <option key={b.boq_item_id} value={b.boq_item_id}>
                      {b.item_code} — {b.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    التاريخ *
                  </label>
                  <input
                    type="date"
                    required
                    value={costDate}
                    onChange={(e) => setCostDate(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    التصنيف *
                  </label>
                  <select
                    value={category}
                    onChange={(e) =>
                      setCategory(e.target.value as CostCategory)
                    }
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {CATEGORY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    المبلغ (ر.س) *
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="مثال: 12500.50"
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums text-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    الرقم المرجعي (اختياري)
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={referenceNo}
                    onChange={(e) => setReferenceNo(e.target.value)}
                    placeholder="INV-2026-001"
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  الوصف (اختياري)
                </label>
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={isPending}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="flex flex-wrap gap-5 pt-1 text-xs font-medium text-slate-700">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={isAccrued}
                    onChange={(e) => setIsAccrued(e.target.checked)}
                    disabled={isPending}
                    className="h-4 w-4 rounded border-slate-300 text-sky-700"
                  />
                  <span>مستحقة (Accrued)</span>
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={isInstalled}
                    onChange={(e) => setIsInstalled(e.target.checked)}
                    disabled={isPending}
                    className="h-4 w-4 rounded border-slate-300 text-sky-700"
                  />
                  <span>مركّبة / منفذة (Installed)</span>
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setOpen(false)}
                disabled={isPending}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : null}
                <span>حفظ التكلفة</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {attachmentsCost ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="فواتير ومرفقات التكلفة الفعلية"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          onClick={() => setAttachmentsCost(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-slate-50 p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-slate-900">
                  مرفقات التكلفة — {formatSAR(attachmentsCost.amount)}
                </p>
                <p className="text-xs text-slate-500">
                  {formatRiyadhDate(attachmentsCost.cost_date)}
                  {attachmentsCost.reference_no
                    ? ` • مرجع: ${attachmentsCost.reference_no}`
                    : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAttachmentsCost(null)}
                aria-label="إغلاق"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <EntityAttachmentsPanel
              entityType="actual_cost"
              entityId={attachmentsCost.id}
              entityStatus={attachmentsCost.status}
              defaultCategory="invoice"
              currentUserId={currentUserId}
              userRole={userRole}
              canUpload={canUploadAttachments}
              title="فواتير ومستندات الصرف"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
