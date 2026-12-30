"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  Info,
  Loader2,
  Lock,
  Paperclip,
  Plus,
  RefreshCw,
  Wallet,
  X,
} from "lucide-react";
import { recordActualCostAction } from "@/app/(dashboard)/projects/[id]/actual-costs/actions";
import { EmptyState } from "@/components/EmptyState";
import { EntityAttachmentsPanel } from "@/components/EntityAttachmentsPanel";
import { useLanguage } from "@/components/LanguageProvider";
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
  boqLoadError = null,
  canWrite,
  canImportBoq = false,
  currentUserId,
  userRole,
  canUploadAttachments,
}: {
  projectId: string;
  actualCosts: ActualCostRow[];
  totalCount: number;
  boqItems: BoqItemControl[];
  boqLoadError?: string | null;
  canWrite: boolean;
  canImportBoq?: boolean;
  currentUserId: string;
  userRole: UserRole;
  canUploadAttachments: boolean;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [isPending, startTransition] = useTransition();
  const [isRetrying, startRetryTransition] = useTransition();
  const submittingRef = useRef(false);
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
  const hasLoadError = Boolean(boqLoadError);
  const isMissingBoq = canWrite && !hasLoadError && boqItems.length === 0;
  const canOpenModal = canWrite && !hasLoadError && boqItems.length > 0;

  const handleRetryLoad = () => {
    startRetryTransition(() => {
      router.refresh();
    });
  };

  const openModal = () => {
    if (!canOpenModal || isPending) return;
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
    if (submittingRef.current || isPending) {
      return;
    }
    submittingRef.current = true;
    setFormError(null);
    setNotice(null);

    startTransition(async () => {
      try {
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
      } finally {
        submittingRef.current = false;
      }
    });
  };

  return (
    <div className="space-y-4">
      <div
        role="note"
        className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-sky-300/70 bg-sky-50/80 px-4 py-3 text-xs text-sky-950 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-100"
      >
        <div className="flex items-start gap-2.5">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-700 dark:text-sky-300" />
          <p className="leading-relaxed">
            {isEn
              ? "Approved Purchase Order supplier invoices are posted to Actual Costs automatically upon approval. Do not re-enter them manually to avoid double-counting."
              : "تُرحَّل فواتير الموردين المرتبطة بأوامر الشراء تلقائياً إلى التكاليف الفعلية فور اعتمادها. يُرجى عدم إدخالها يدوياً لتجنّب احتساب التكلفة مرتين."}
          </p>
        </div>
        <Link
          href="/procurement/invoices"
          className="shrink-0 font-semibold text-sky-800 underline underline-offset-2 hover:text-sky-950 dark:text-sky-200 dark:hover:text-sky-100"
        >
          {isEn ? "View Supplier Invoices" : "عرض فواتير الموردين"}
        </Link>
      </div>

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

      {hasLoadError ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-red-300/70 bg-red-50 px-4 py-3.5 text-sm text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-danger" />
            <div>
              <p className="font-semibold">
                تعذّر تحميل بنود جدول الكميات (BOQ)
              </p>
              <p className="mt-0.5 text-xs opacity-90">{boqLoadError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleRetryLoad}
            disabled={isRetrying}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-red-300/70 bg-card px-3.5 py-2 text-xs font-semibold text-danger transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-red-500/30 dark:hover:bg-red-500/15"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRetrying ? "animate-spin" : ""}`}
            />
            <span>{isRetrying ? "جارٍ إعادة المحاولة..." : "إعادة المحاولة"}</span>
          </button>
        </div>
      ) : null}

      {!canWrite ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/60 px-4 py-3.5 text-sm text-foreground"
        >
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <div>
            <p className="font-semibold text-foreground">
              صلاحية العرض فقط للتكاليف الفعلية
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              دورك الحالي لا يملك صلاحية تسجيل تكلفة فعلية جديدة. هذه الصلاحية
              متاحة فقط لأدوار الإدارة ومدير المشروع والمالية.
            </p>
          </div>
        </div>
      ) : isMissingBoq ? (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-xl border border-amber-300/70 bg-amber-50 px-4 py-3.5 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
            <div>
              <p className="font-semibold">
                لا يمكن تسجيل تكلفة فعلية قبل استيراد جدول الكميات (BOQ) لهذا
                المشروع
              </p>
              <p className="mt-0.5 text-xs opacity-90">
                {canImportBoq
                  ? "يتطلب تسجيل أي تكلفة فعلية ربطها ببند من أحدث إصدار لجدول الكميات."
                  : "يتطلب تسجيل التكلفة الفعلية وجود بنود في جدول الكميات؛ يرجى التنسيق مع مدير المشروع أو المكتب الفني لاستيراد جدول الكميات أولاً."}
              </p>
            </div>
          </div>
          {canImportBoq ? (
            <Link
              href={`/projects/${projectId}/import-boq`}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-amber-700"
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>استيراد جدول الكميات (BOQ)</span>
            </Link>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-bold text-foreground">
            سجل التكاليف الفعلية ({totalCount})
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            مرئي فقط لأدوار الإدارة ومدير المشروع والمكتب الفني والمالية. يحمي
            مفتاح عدم التكرار (idempotency key) من الإدخال المزدوج.
          </p>
        </div>

        {canWrite ? (
          <div className="flex flex-col items-stretch gap-1.5 sm:items-end">
            <button
              type="button"
              onClick={openModal}
              disabled={isPending || !canOpenModal}
              aria-disabled={isPending || !canOpenModal}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-xs hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              <span>تسجيل تكلفة فعلية</span>
            </button>
            {isMissingBoq ? (
              <p className="text-xs font-medium text-warning">
                لا يمكن تسجيل تكلفة فعلية قبل استيراد جدول الكميات (BOQ) لهذا
                المشروع
                {canImportBoq ? (
                  <>
                    {" — "}
                    <Link
                      href={`/projects/${projectId}/import-boq`}
                      className="underline hover:opacity-80"
                    >
                      استيراد الآن
                    </Link>
                  </>
                ) : null}
              </p>
            ) : hasLoadError ? (
              <p className="text-xs font-medium text-danger">
                تعذّر تحميل بنود جدول الكميات؛ أعد المحاولة بالأعلى لتفعيل
                التسجيل.
              </p>
            ) : null}
          </div>
        ) : (
          <span className="inline-flex w-fit items-center gap-1.5 rounded-xl border border-border bg-muted/60 px-3 py-2 text-xs font-medium text-muted-foreground">
            <Lock className="h-3.5 w-3.5" />
            <span>للعرض فقط — بدون صلاحية تسجيل</span>
          </span>
        )}
      </div>

      {actualCosts.length === 0 ? (
        <EmptyState
          icon={Wallet}
          title="لا توجد تكاليف فعلية مسجلة لهذا المشروع"
          description={
            !canWrite
              ? "لم يتم تسجيل أي تكاليف فعلية لهذا المشروع حتى الآن."
              : hasLoadError
                ? "تعذّر تحميل بنود جدول الكميات؛ يرجى إعادة المحاولة لتسجيل التكاليف الفعلية."
                : isMissingBoq
                  ? "لا يمكن تسجيل تكلفة فعلية قبل استيراد جدول الكميات (BOQ) لهذا المشروع."
                  : "سجل أول تكلفة فعلية مرتبطة بأحدث إصدار لجدول الكميات."
          }
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] border-collapse text-right text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/60 text-xs font-semibold text-muted-foreground">
                  <th className="whitespace-nowrap px-4 py-3.5">التاريخ</th>
                  <th className="whitespace-nowrap px-4 py-3.5">بند BOQ</th>
                  <th className="whitespace-nowrap px-4 py-3.5">التصنيف</th>
                  <th className="min-w-[200px] px-4 py-3.5">الوصف</th>
                  <th className="whitespace-nowrap px-4 py-3.5">المرجع</th>
                  <th className="whitespace-nowrap px-4 py-3.5">المبلغ</th>
                  <th className="whitespace-nowrap px-4 py-3.5">المرفقات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {actualCosts.map((cost) => {
                  const boq = boqById.get(cost.boq_item_id);
                  return (
                    <tr
                      key={cost.id}
                      className="align-middle hover:bg-muted/40"
                    >
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs text-muted-foreground">
                        {formatRiyadhDate(cost.cost_date)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs font-semibold text-foreground">
                        {boq ? `${boq.item_code}` : "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs text-foreground">
                        {CATEGORY_LABELS.get(cost.category) ?? cost.category}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-foreground">
                        <div className="space-y-1">
                          <p>{cost.description || "—"}</p>
                          {cost.source_supplier_invoice_id ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Link
                                href={`/procurement/invoices/${cost.source_supplier_invoice_id}`}
                                className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-900 ring-1 ring-inset ring-sky-300 hover:bg-sky-100 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30"
                              >
                                {isEn
                                  ? "Auto-posted (PO Invoice)"
                                  : "مرحّل تلقائياً (فاتورة مورد)"}
                              </Link>
                              {cost.is_reversal ? (
                                <span className="inline-flex items-center rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-800 ring-1 ring-inset ring-rose-300 dark:bg-rose-500/15 dark:text-rose-200 dark:ring-rose-400/30">
                                  {isEn ? "Reversal" : "قيد عكسي"}
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                          {cost.source_subcontractor_ipc_id ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-900 ring-1 ring-inset ring-indigo-300 dark:bg-indigo-500/15 dark:text-indigo-200 dark:ring-indigo-400/30">
                                {isEn
                                  ? "Auto-posted (Subcontractor IPC)"
                                  : "مرحّل تلقائياً (مستخلص مقاول باطن)"}
                              </span>
                              {cost.is_reversal ? (
                                <span className="inline-flex items-center rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-800 ring-1 ring-inset ring-rose-300 dark:bg-rose-500/15 dark:text-rose-200 dark:ring-rose-400/30">
                                  {isEn ? "Reversal" : "قيد عكسي"}
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs text-muted-foreground">
                        {cost.reference_no || "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 font-bold tabular-nums text-foreground">
                        {formatSAR(cost.amount)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5">
                        {cost.source_supplier_invoice_id ? (
                          <Link
                            href={`/procurement/invoices/${cost.source_supplier_invoice_id}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-muted dark:text-accent"
                          >
                            <span>
                              {isEn ? "View Invoice" : "عرض الفاتورة"}
                            </span>
                          </Link>
                        ) : cost.source_subcontractor_ipc_id ? (
                          <Link
                            href="/subcontracts"
                            className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-muted dark:text-accent"
                          >
                            <span>
                              {isEn ? "View Subcontracts" : "عرض عقود الباطن"}
                            </span>
                          </Link>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setAttachmentsCost(cost)}
                            className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
                          >
                            <Paperclip className="h-3.5 w-3.5 text-primary dark:text-accent" />
                            <span>{isEn ? "Attachments" : "المرفقات"}</span>
                          </button>
                        )}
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="actual-cost-modal-title"
        >
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-lg rounded-2xl border border-border bg-card shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h3
                id="actual-cost-modal-title"
                className="text-base font-bold text-foreground"
              >
                تسجيل تكلفة فعلية جديدة
              </h3>
              <button
                type="button"
                onClick={() => !isPending && setOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label="إغلاق"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3.5 px-5 py-4">
              {formError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-300/70 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              ) : null}

              <div>
                <label className="mb-1 block text-xs font-semibold text-foreground">
                  بند جدول الكميات (BOQ) *
                </label>
                <select
                  required
                  value={boqItemId}
                  onChange={(e) => setBoqItemId(e.target.value)}
                  disabled={isPending}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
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
                  <label className="mb-1 block text-xs font-semibold text-foreground">
                    التاريخ *
                  </label>
                  <input
                    type="date"
                    required
                    value={costDate}
                    onChange={(e) => setCostDate(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-foreground">
                    التصنيف *
                  </label>
                  <select
                    value={category}
                    onChange={(e) =>
                      setCategory(e.target.value as CostCategory)
                    }
                    disabled={isPending}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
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
                  <label className="mb-1 block text-xs font-semibold text-foreground">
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
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums text-foreground"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-foreground">
                    الرقم المرجعي (اختياري)
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={referenceNo}
                    onChange={(e) => setReferenceNo(e.target.value)}
                    placeholder="INV-2026-001"
                    disabled={isPending}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-foreground">
                  الوصف (اختياري)
                </label>
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={isPending}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div className="flex flex-wrap gap-5 pt-1 text-xs font-medium text-foreground">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={isAccrued}
                    onChange={(e) => setIsAccrued(e.target.checked)}
                    disabled={isPending}
                    className="h-4 w-4 rounded border-border text-primary"
                  />
                  <span>مستحقة (Accrued)</span>
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={isInstalled}
                    onChange={(e) => setIsInstalled(e.target.checked)}
                    disabled={isPending}
                    className="h-4 w-4 rounded border-border text-primary"
                  />
                  <span>مركّبة / منفذة (Installed)</span>
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-border px-5 py-3.5">
              <button
                type="button"
                onClick={() => setOpen(false)}
                disabled={isPending}
                className="rounded-xl border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
          onClick={() => setAttachmentsCost(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-card p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-foreground">
                  مرفقات التكلفة — {formatSAR(attachmentsCost.amount)}
                </p>
                <p className="text-xs text-muted-foreground">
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
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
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
