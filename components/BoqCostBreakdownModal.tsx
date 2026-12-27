"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Calculator,
  CheckCircle2,
  Loader2,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { upsertBoqCostBreakdownAction } from "@/app/(dashboard)/projects/[id]/actions";
import { calculateBudgetUnitCost } from "@/lib/financial-calculations";
import { formatPercent, formatSAR } from "@/lib/format";
import { parseNonNegativeNumber } from "@/lib/number-input";
import type {
  BoqCostBreakdownWithMaterials,
  BoqMarginRiskAlert,
  MaterialPriceCatalogItem,
} from "@/lib/types";

interface CatalogLinkDraft {
  key: string;
  material_price_id: string;
  qty_per_unit: string;
}

export function BoqCostBreakdownModal({
  projectId,
  item,
  existingBreakdown,
  catalogItems,
  hasFinancialHistory,
  triggerLabel = "تسعير التكلفة",
}: {
  projectId: string;
  item: BoqMarginRiskAlert;
  existingBreakdown?: BoqCostBreakdownWithMaterials;
  catalogItems: MaterialPriceCatalogItem[];
  hasFinancialHistory: boolean;
  triggerLabel?: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [materialMode, setMaterialMode] = useState<"manual" | "catalog">("manual");
  const [materialUnitCost, setMaterialUnitCost] = useState("0");
  const [catalogLinks, setCatalogLinks] = useState<CatalogLinkDraft[]>([]);
  const [laborUnitCost, setLaborUnitCost] = useState("0");
  const [equipmentUnitCost, setEquipmentUnitCost] = useState("0");
  const [subcontractorUnitCost, setSubcontractorUnitCost] = useState("0");
  const [wastePct, setWastePct] = useState("0");
  const [overheadPct, setOverheadPct] = useState("0");
  const [contingencyPct, setContingencyPct] = useState("0");
  const [notes, setNotes] = useState("");
  const [reason, setReason] = useState("");

  const catalogById = useMemo(() => {
    const map = new Map<string, MaterialPriceCatalogItem>();
    for (const c of catalogItems) {
      map.set(c.id, c);
    }
    return map;
  }, [catalogItems]);

  const openModal = () => {
    const hasLinkedMaterials = Boolean(
      existingBreakdown && existingBreakdown.materials.length > 0
    );
    setMaterialMode(hasLinkedMaterials ? "catalog" : "manual");
    setMaterialUnitCost(
      existingBreakdown ? String(existingBreakdown.material_unit_cost) : "0"
    );
    setCatalogLinks(
      hasLinkedMaterials && existingBreakdown
        ? existingBreakdown.materials.map((m, idx) => ({
            key: `${m.id || idx}`,
            material_price_id: m.material_price_id,
            qty_per_unit: String(m.qty_per_unit),
          }))
        : catalogItems.length > 0
          ? [
              {
                key: "new-0",
                material_price_id: catalogItems[0].id,
                qty_per_unit: "1",
              },
            ]
          : []
    );
    setLaborUnitCost(
      existingBreakdown ? String(existingBreakdown.labor_unit_cost) : "0"
    );
    setEquipmentUnitCost(
      existingBreakdown ? String(existingBreakdown.equipment_unit_cost) : "0"
    );
    setSubcontractorUnitCost(
      existingBreakdown
        ? String(existingBreakdown.subcontractor_unit_cost)
        : "0"
    );
    setWastePct(existingBreakdown ? String(existingBreakdown.waste_pct) : "0");
    setOverheadPct(
      existingBreakdown ? String(existingBreakdown.overhead_pct) : "0"
    );
    setContingencyPct(
      existingBreakdown ? String(existingBreakdown.contingency_pct) : "0"
    );
    setNotes(existingBreakdown?.notes ?? "");
    setReason("");
    setError(null);
    setOpen(true);
  };

  const closeModal = () => {
    if (isPending) return;
    setOpen(false);
    setError(null);
  };

  const addCatalogLink = () => {
    if (catalogItems.length === 0) return;
    const usedIds = new Set(catalogLinks.map((l) => l.material_price_id));
    const nextItem =
      catalogItems.find((c) => !usedIds.has(c.id)) ?? catalogItems[0];
    setCatalogLinks((prev) => [
      ...prev,
      {
        key: `new-${Date.now()}-${prev.length}`,
        material_price_id: nextItem.id,
        qty_per_unit: "1",
      },
    ]);
  };

  const updateCatalogLink = (
    key: string,
    patch: Partial<Pick<CatalogLinkDraft, "material_price_id" | "qty_per_unit">>
  ) => {
    setCatalogLinks((prev) =>
      prev.map((row) => (row.key === key ? { ...row, ...patch } : row))
    );
  };

  const removeCatalogLink = (key: string) => {
    setCatalogLinks((prev) => prev.filter((row) => row.key !== key));
  };

  // Live preview using authoritative TS formula helper (SQL remains final truth)
  const preview = useMemo(() => {
    let resolvedMaterialCost = 0;
    if (materialMode === "catalog") {
      for (const link of catalogLinks) {
        const cat = catalogById.get(link.material_price_id);
        const qtyRes = parseNonNegativeNumber(link.qty_per_unit, {
          fieldLabel: "الكمية",
        });
        if (cat && qtyRes.ok) {
          resolvedMaterialCost += cat.unit_price * qtyRes.value;
        }
      }
    } else {
      const mRes = parseNonNegativeNumber(materialUnitCost, {
        fieldLabel: "المواد",
        allowEmptyAsZero: true,
      });
      if (!mRes.ok) return { ok: false as const, error: mRes.error };
      resolvedMaterialCost = mRes.value;
    }

    const lRes = parseNonNegativeNumber(laborUnitCost, {
      fieldLabel: "العمالة",
      allowEmptyAsZero: true,
    });
    if (!lRes.ok) return { ok: false as const, error: lRes.error };

    const eRes = parseNonNegativeNumber(equipmentUnitCost, {
      fieldLabel: "المعدات",
      allowEmptyAsZero: true,
    });
    if (!eRes.ok) return { ok: false as const, error: eRes.error };

    const sRes = parseNonNegativeNumber(subcontractorUnitCost, {
      fieldLabel: "مقاول الباطن",
      allowEmptyAsZero: true,
    });
    if (!sRes.ok) return { ok: false as const, error: sRes.error };

    const wRes = parseNonNegativeNumber(wastePct, {
      fieldLabel: "الهالك",
      allowEmptyAsZero: true,
      max: 100,
    });
    if (!wRes.ok) return { ok: false as const, error: wRes.error };

    const oRes = parseNonNegativeNumber(overheadPct, {
      fieldLabel: "غير المباشر",
      allowEmptyAsZero: true,
      max: 100,
    });
    if (!oRes.ok) return { ok: false as const, error: oRes.error };

    const cRes = parseNonNegativeNumber(contingencyPct, {
      fieldLabel: "الاحتياطي",
      allowEmptyAsZero: true,
      max: 100,
    });
    if (!cRes.ok) return { ok: false as const, error: cRes.error };

    try {
      const calc = calculateBudgetUnitCost({
        materialUnitCost: resolvedMaterialCost,
        laborUnitCost: lRes.value,
        equipmentUnitCost: eRes.value,
        subcontractorUnitCost: sRes.value,
        wastePct: wRes.value,
        overheadPct: oRes.value,
        contingencyPct: cRes.value,
      });

      const unitMarginSar = item.contract_unit_price - calc.budgetUnitCost;
      const unitMarginPct =
        item.contract_unit_price > 0
          ? (unitMarginSar / item.contract_unit_price) * 100
          : null;

      return {
        ok: true as const,
        materialCost: resolvedMaterialCost,
        directCost: calc.directCost,
        budgetUnitCost: calc.budgetUnitCost,
        unitMarginSar,
        unitMarginPct,
      };
    } catch {
      return {
        ok: false as const,
        error: "تحقق من صحة القيم والنسب المئوية (0 إلى 100).",
      };
    }
  }, [
    materialMode,
    materialUnitCost,
    catalogLinks,
    catalogById,
    laborUnitCost,
    equipmentUnitCost,
    subcontractorUnitCost,
    wastePct,
    overheadPct,
    contingencyPct,
    item.contract_unit_price,
  ]);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isPending) return;
    setError(null);

    if (hasFinancialHistory && !reason.trim()) {
      setError(
        "يجب ذكر سبب تعديل الميزانية لوجود تكاليف فعلية أو مستخلصات معتمدة على المشروع."
      );
      return;
    }

    if (materialMode === "catalog" && catalogLinks.length === 0) {
      setError(
        "يرجى إضافة مادة واحدة على الأقل من الكتالوج أو اختيار الإدخال اليدوي."
      );
      return;
    }

    startTransition(async () => {
      try {
        const res = await upsertBoqCostBreakdownAction({
          projectId,
          boqItemId: item.boq_item_id,
          materialMode,
          materialUnitCost,
          laborUnitCost,
          equipmentUnitCost,
          subcontractorUnitCost,
          wastePct,
          overheadPct,
          contingencyPct,
          notes: notes.trim() || null,
          reason: reason.trim() || null,
          materials:
            materialMode === "catalog"
              ? catalogLinks.map((l) => ({
                  material_price_id: l.material_price_id,
                  qty_per_unit: l.qty_per_unit,
                }))
              : undefined,
        });

        if (!res.ok) {
          setError(res.message);
          return;
        }

        setOpen(false);
        setSavedNotice(res.message);
        router.refresh();
      } catch {
        setError("تعذر الاتصال بالخادم. يرجى المحاولة مرة أخرى.");
      }
    });
  };

  return (
    <>
      <div className="inline-flex items-center gap-1.5">
        <button
          type="button"
          onClick={openModal}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-sky-700 transition-colors hover:border-sky-200 hover:bg-sky-50"
        >
          <Calculator className="h-3.5 w-3.5" />
          <span>{triggerLabel}</span>
        </button>
        {savedNotice ? (
          <span
            className="text-emerald-600"
            title={savedNotice}
            aria-label={savedNotice}
          >
            <CheckCircle2 className="h-4 w-4" />
          </span>
        ) : null}
      </div>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="boq-cost-modal-title"
        >
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={closeModal}
            aria-hidden="true"
          />

          <div className="relative z-10 max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 text-right shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h2
                  id="boq-cost-modal-title"
                  className="text-base font-bold text-slate-900"
                >
                  تحليل تكلفة البند: {item.item_code}
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  {item.title}
                  {item.unit ? ` • الوحدة: ${item.unit}` : ""} • سعر البيع
                  التعاقدي:{" "}
                  <span className="font-semibold text-slate-800 tabular-nums">
                    {formatSAR(item.contract_unit_price)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={closeModal}
                disabled={isPending}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
                aria-label="إغلاق"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-5" noValidate>
              {error ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{error}</span>
                </div>
              ) : null}

              {/* Material Source Toggle */}
              <div className="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700">
                    تكلفة المواد للوحدة
                  </span>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => setMaterialMode("manual")}
                      className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                        materialMode === "manual"
                          ? "bg-slate-900 text-white"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      إدخال يدوي
                    </button>
                    <button
                      type="button"
                      disabled={isPending || catalogItems.length === 0}
                      onClick={() => {
                        setMaterialMode("catalog");
                        if (
                          catalogLinks.length === 0 &&
                          catalogItems.length > 0
                        ) {
                          addCatalogLink();
                        }
                      }}
                      className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-50 ${
                        materialMode === "catalog"
                          ? "bg-slate-900 text-white"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      ربط بكتالوج الأسعار
                    </button>
                  </div>
                </div>

                {materialMode === "manual" ? (
                  <div>
                    <input
                      type="text"
                      inputMode="decimal"
                      disabled={isPending}
                      value={materialUnitCost}
                      onChange={(e) => setMaterialUnitCost(e.target.value)}
                      placeholder="0.00"
                      aria-label="تكلفة المواد للوحدة"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums focus:border-sky-600 focus:outline-none sm:max-w-xs"
                    />
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {catalogLinks.map((link) => {
                      const cat = catalogById.get(link.material_price_id);
                      const qtyRes = parseNonNegativeNumber(link.qty_per_unit, {
                        fieldLabel: "الكمية",
                      });
                      const rowSubtotal =
                        cat && qtyRes.ok ? cat.unit_price * qtyRes.value : null;

                      return (
                        <div
                          key={link.key}
                          className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-white p-2.5 sm:grid-cols-[1fr_110px_110px_36px] sm:items-center"
                        >
                          <select
                            disabled={isPending}
                            value={link.material_price_id}
                            onChange={(e) =>
                              updateCatalogLink(link.key, {
                                material_price_id: e.target.value,
                              })
                            }
                            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
                          >
                            {catalogItems.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.item_code} — {c.name_ar} (
                                {formatSAR(c.unit_price)} / {c.unit})
                              </option>
                            ))}
                          </select>

                          <input
                            type="text"
                            inputMode="decimal"
                            disabled={isPending}
                            value={link.qty_per_unit}
                            onChange={(e) =>
                              updateCatalogLink(link.key, {
                                qty_per_unit: e.target.value,
                              })
                            }
                            placeholder="الكمية/وحدة"
                            aria-label="الكمية لكل وحدة"
                            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 tabular-nums focus:border-sky-600 focus:outline-none"
                          />

                          <span className="text-xs font-semibold text-slate-700 tabular-nums sm:text-left">
                            {rowSubtotal !== null
                              ? formatSAR(rowSubtotal)
                              : "—"}
                          </span>

                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => removeCatalogLink(link.key)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                            aria-label="إزالة المادة"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      );
                    })}

                    <button
                      type="button"
                      disabled={isPending}
                      onClick={addCatalogLink}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-sky-300 bg-sky-50/60 px-3 py-1.5 text-xs font-semibold text-sky-700 hover:bg-sky-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>إضافة مادة من الكتالوج</span>
                    </button>
                    <p className="text-[11px] text-slate-500">
                      يتم تثبيت سعر المادة وقت الحفظ (Snapshot). أي تغيير لاحق
                      في الكتالوج سيظهر كتنبيه &quot;تغير سعر مادة&quot;.
                    </p>
                  </div>
                )}
              </div>

              {/* Direct Cost Components */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    تكلفة العمالة / وحدة
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={isPending}
                    value={laborUnitCost}
                    onChange={(e) => setLaborUnitCost(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums focus:border-sky-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    تكلفة المعدات / وحدة
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={isPending}
                    value={equipmentUnitCost}
                    onChange={(e) => setEquipmentUnitCost(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums focus:border-sky-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    مقاول باطن / وحدة
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={isPending}
                    value={subcontractorUnitCost}
                    onChange={(e) => setSubcontractorUnitCost(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums focus:border-sky-600 focus:outline-none"
                  />
                </div>
              </div>

              {/* Percentages */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    الهالك % (على المواد فقط)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={isPending}
                    value={wastePct}
                    onChange={(e) => setWastePct(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums focus:border-sky-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    مصاريف غير مباشرة %
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={isPending}
                    value={overheadPct}
                    onChange={(e) => setOverheadPct(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums focus:border-sky-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    نسبة الاحتياطي %
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={isPending}
                    value={contingencyPct}
                    onChange={(e) => setContingencyPct(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums focus:border-sky-600 focus:outline-none"
                  />
                </div>
              </div>

              {/* Live Preview Card */}
              <div className="rounded-xl border border-sky-200/80 bg-sky-50/70 p-4">
                <p className="text-xs font-bold text-sky-900">
                  المعاينة الفورية (الحساب النهائي المعتمد يتم عبر قاعدة
                  البيانات)
                </p>
                {preview.ok ? (
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <p className="text-[11px] text-slate-600">
                        التكلفة المباشرة للوحدة
                      </p>
                      <p className="mt-0.5 text-sm font-bold text-slate-900 tabular-nums">
                        {formatSAR(preview.directCost)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-600">
                        تكلفة الميزانية للوحدة
                      </p>
                      <p className="mt-0.5 text-base font-bold text-sky-900 tabular-nums">
                        {formatSAR(preview.budgetUnitCost)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-600">
                        هامش الربح المتوقع للوحدة
                      </p>
                      <p
                        className={`mt-0.5 text-sm font-bold tabular-nums ${
                          preview.unitMarginSar < 0
                            ? "text-red-700"
                            : "text-emerald-700"
                        }`}
                      >
                        {formatSAR(preview.unitMarginSar)}
                        {preview.unitMarginPct !== null
                          ? ` (${formatPercent(preview.unitMarginPct)})`
                          : ""}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="mt-2 text-xs font-medium text-red-700">
                    {preview.error}
                  </p>
                )}
              </div>

              {/* Reason & Notes */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    سبب تعديل الميزانية{" "}
                    {hasFinancialHistory ? (
                      <span className="text-red-600">* (مطلوب)</span>
                    ) : (
                      <span className="text-slate-400">(اختياري)</span>
                    )}
                  </label>
                  <input
                    type="text"
                    required={hasFinancialHistory}
                    disabled={isPending}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={
                      hasFinancialHistory
                        ? "مطلوب لوجود تكاليف فعلية أو مستخلصات معتمدة..."
                        : "مثال: تسعير مبدئي..."
                    }
                    className={`w-full rounded-xl border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none ${
                      hasFinancialHistory
                        ? "border-amber-300 focus:border-amber-600"
                        : "border-slate-200 focus:border-sky-600"
                    }`}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    ملاحظات (اختياري)
                  </label>
                  <input
                    type="text"
                    disabled={isPending}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="تفاصيل المورد أو الافتراضات..."
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={isPending}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isPending || !preview.ok}
                  className="inline-flex items-center gap-2 rounded-xl bg-sky-700 px-5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isPending ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>جاري الحفظ...</span>
                    </>
                  ) : (
                    <span>حفظ تحليل التكلفة</span>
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
