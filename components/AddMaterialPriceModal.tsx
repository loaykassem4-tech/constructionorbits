"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  PackagePlus,
  Plus,
  X,
} from "lucide-react";
import { addMaterialCatalogPriceAction } from "@/app/(dashboard)/materials/actions";
import { useLanguage } from "@/components/LanguageProvider";
import { formatSAR } from "@/lib/format";
import { parseNonNegativeNumber } from "@/lib/number-input";

const DISCIPLINE_OPTIONS = [
  { value: "electrical", label: "كهرباء" },
  { value: "mechanical", label: "ميكانيكا" },
  { value: "plumbing", label: "سباكة" },
  { value: "fire_fighting", label: "مكافحة حريق" },
  { value: "low_current", label: "تيار خفيف" },
  { value: "civil", label: "مدني" },
  { value: "finishing", label: "تشطيبات" },
  { value: "general", label: "عام" },
] as const;

export function AddMaterialPriceModal({
  defaultDate,
  prefill,
  triggerLabel,
  triggerVariant = "primary",
}: {
  defaultDate: string;
  prefill?: {
    item_code: string;
    name_ar: string;
    name_en?: string | null;
    discipline: string;
    unit: string;
    supplier_name?: string | null;
  };
  triggerLabel?: string;
  triggerVariant?: "primary" | "inline";
}) {
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const resolvedTrigger =
    triggerLabel ?? (isEn ? "Add Material Price" : "إضافة سعر مادة");
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [itemCode, setItemCode] = useState(prefill?.item_code ?? "");
  const [nameAr, setNameAr] = useState(prefill?.name_ar ?? "");
  const [nameEn, setNameEn] = useState(prefill?.name_en ?? "");
  const [discipline, setDiscipline] = useState(
    prefill?.discipline ?? "electrical"
  );
  const [unit, setUnit] = useState(prefill?.unit ?? "");
  const [unitPrice, setUnitPrice] = useState("");
  const [supplierName, setSupplierName] = useState(
    prefill?.supplier_name ?? ""
  );
  const [effectiveDate, setEffectiveDate] = useState(defaultDate);
  const [deactivatePrevious, setDeactivatePrevious] = useState(true);

  const openModal = () => {
    setItemCode(prefill?.item_code ?? "");
    setNameAr(prefill?.name_ar ?? "");
    setNameEn(prefill?.name_en ?? "");
    setDiscipline(prefill?.discipline ?? "electrical");
    setUnit(prefill?.unit ?? "");
    setUnitPrice("");
    setSupplierName(prefill?.supplier_name ?? "");
    setEffectiveDate(defaultDate);
    setDeactivatePrevious(true);
    setError(null);
    setOpen(true);
  };

  const closeModal = () => {
    if (isPending) return;
    setOpen(false);
    setError(null);
  };

  const parsedPricePreview = parseNonNegativeNumber(unitPrice, {
    fieldLabel: "سعر الوحدة",
  });

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isPending) return;
    setError(null);

    if (!itemCode.trim()) {
      setError("يرجى إدخال كود المادة.");
      return;
    }
    if (!nameAr.trim()) {
      setError("يرجى إدخال اسم المادة بالعربية.");
      return;
    }
    if (!unit.trim()) {
      setError("يرجى إدخال وحدة القياس.");
      return;
    }

    const priceCheck = parseNonNegativeNumber(unitPrice, {
      fieldLabel: "سعر الوحدة",
    });
    if (!priceCheck.ok) {
      setError(priceCheck.error);
      return;
    }

    startTransition(async () => {
      try {
        const res = await addMaterialCatalogPriceAction({
          item_code: itemCode.trim(),
          name_ar: nameAr.trim(),
          name_en: nameEn.trim() || null,
          discipline,
          unit: unit.trim(),
          unit_price: priceCheck.value,
          supplier_name: supplierName.trim() || null,
          effective_date: effectiveDate || null,
          deactivate_previous: deactivatePrevious,
        });

        if (!res.ok) {
          setError(res.message);
          return;
        }

        setOpen(false);
        setNotice(res.message);
        router.refresh();
      } catch {
        setError("تعذر الاتصال بالخادم. يرجى المحاولة مرة أخرى.");
      }
    });
  };

  return (
    <>
      <div className="flex flex-col items-end gap-2">
        <button
          type="button"
          onClick={openModal}
          className={
            triggerVariant === "inline"
              ? "inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-sky-700 transition-colors hover:border-sky-200 hover:bg-sky-50"
              : "inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-sky-700 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-sky-800"
          }
        >
          <Plus className={triggerVariant === "inline" ? "h-3.5 w-3.5" : "h-4 w-4"} />
          <span>{resolvedTrigger}</span>
        </button>

        {notice && triggerVariant === "primary" ? (
          <div
            role="status"
            className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-900"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="rounded p-0.5 text-emerald-700 hover:bg-emerald-100"
              aria-label="إغلاق الإشعار"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}
      </div>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-material-price-modal-title"
        >
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={closeModal}
            aria-hidden="true"
          />

          <div className="relative z-10 max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-200/80">
                  <PackagePlus className="h-5 w-5" />
                </div>
                <div>
                  <h2
                    id="add-material-price-modal-title"
                    className="text-base font-bold text-slate-900"
                  >
                    {prefill
                      ? isEn
                        ? "Update Material Price (New Record)"
                        : "تحديث سعر مادة (سجل جديد)"
                      : isEn
                        ? "Add Material Price to Catalog"
                        : "إضافة سعر مادة إلى الكتالوج"}
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {isEn
                      ? "The price catalog is append-only; each new price is saved with its own effective date without overwriting history."
                      : "كتالوج الأسعار للإضافة فقط؛ يتم حفظ كل سعر جديد بتاريخ سريان مستقل دون تعديل الأسعار التاريخية."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeModal}
                disabled={isPending}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
                aria-label={isEn ? "Close" : "إغلاق"}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
              {error ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{error}</span>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="mat-item-code"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    كود المادة <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="mat-item-code"
                    type="text"
                    required
                    disabled={isPending || Boolean(prefill)}
                    value={itemCode}
                    onChange={(e) => setItemCode(e.target.value)}
                    placeholder="مثال: MAT-CAB-01"
                    dir="ltr"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-right text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label
                    htmlFor="mat-discipline"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    التخصص <span className="text-red-600">*</span>
                  </label>
                  <select
                    id="mat-discipline"
                    disabled={isPending || Boolean(prefill)}
                    value={discipline}
                    onChange={(e) => setDiscipline(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                  >
                    {DISCIPLINE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="mat-name-ar"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    الاسم بالعربية <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="mat-name-ar"
                    type="text"
                    required
                    disabled={isPending}
                    value={nameAr}
                    onChange={(e) => setNameAr(e.target.value)}
                    placeholder="كابل نحاس مسلح 4×16"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label
                    htmlFor="mat-name-en"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    الاسم بالإنجليزية (اختياري)
                  </label>
                  <input
                    id="mat-name-en"
                    type="text"
                    disabled={isPending}
                    value={nameEn}
                    onChange={(e) => setNameEn(e.target.value)}
                    placeholder="Armored Copper Cable 4x16"
                    dir="ltr"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-right text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="mat-unit"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    الوحدة <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="mat-unit"
                    type="text"
                    required
                    disabled={isPending}
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    placeholder="m / No / kg"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label
                    htmlFor="mat-price"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    سعر الوحدة (SAR) <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="mat-price"
                    type="text"
                    inputMode="decimal"
                    required
                    disabled={isPending}
                    value={unitPrice}
                    onChange={(e) => setUnitPrice(e.target.value)}
                    placeholder="0.00"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label
                    htmlFor="mat-effective-date"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    تاريخ السريان
                  </label>
                  <input
                    id="mat-effective-date"
                    type="date"
                    disabled={isPending}
                    value={effectiveDate}
                    onChange={(e) => setEffectiveDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                  />
                </div>
              </div>

              {unitPrice.trim() ? (
                <p
                  className={`text-xs font-medium tabular-nums ${
                    parsedPricePreview.ok ? "text-slate-600" : "text-red-600"
                  }`}
                >
                  {parsedPricePreview.ok
                    ? `السعر المعتمد: ${formatSAR(parsedPricePreview.value)} / ${unit.trim() || "وحدة"}`
                    : parsedPricePreview.error}
                </p>
              ) : null}

              <div>
                <label
                  htmlFor="mat-supplier"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  اسم المورد (اختياري)
                </label>
                <input
                  id="mat-supplier"
                  type="text"
                  disabled={isPending}
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder="مثال: شركة الرياض للكابلات"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-xs text-slate-700">
                <input
                  type="checkbox"
                  disabled={isPending}
                  checked={deactivatePrevious}
                  onChange={(e) => setDeactivatePrevious(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-sky-700 focus:ring-sky-600"
                />
                <span>
                  إلغاء تفعيل الأسعار السابقة لنفس كود المادة تلقائياً (يُبقي
                  الأسعار التاريخية محفوظة للتدقيق ومقارنة تغير الأسعار)
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={isPending}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {isEn ? "Cancel" : "إلغاء"}
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="inline-flex items-center gap-2 rounded-xl bg-sky-700 px-5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isPending ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>{isEn ? "Saving..." : "جاري الحفظ..."}</span>
                    </>
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5" />
                      <span>{isEn ? "Save Price" : "حفظ السعر"}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
