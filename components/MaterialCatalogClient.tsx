"use client";

import { useMemo, useState } from "react";
import { Package, Search } from "lucide-react";
import { AddMaterialPriceModal } from "@/components/AddMaterialPriceModal";
import { EmptyState } from "@/components/EmptyState";
import { formatRiyadhDate, formatSAR, getMepSpecialtyLabel } from "@/lib/format";
import type { MaterialPriceCatalogItem } from "@/lib/types";

const DISCIPLINE_FILTERS = [
  { value: "all", label: "كل التخصصات" },
  { value: "electrical", label: "كهرباء" },
  { value: "mechanical", label: "ميكانيكا" },
  { value: "plumbing", label: "سباكة" },
  { value: "fire_fighting", label: "مكافحة حريق" },
  { value: "low_current", label: "تيار خفيف" },
  { value: "civil", label: "مدني" },
  { value: "finishing", label: "تشطيبات" },
  { value: "general", label: "عام" },
] as const;

export function MaterialCatalogClient({
  items,
  canWrite,
  defaultDate,
}: {
  items: MaterialPriceCatalogItem[];
  canWrite: boolean;
  defaultDate: string;
}) {
  const [search, setSearch] = useState("");
  const [discipline, setDiscipline] = useState("all");
  const [activeOnly, setActiveOnly] = useState(true);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (activeOnly && !item.is_active) return false;
      if (discipline !== "all" && item.discipline !== discipline) return false;
      if (q) {
        const hay = `${item.item_code} ${item.name_ar} ${item.name_en ?? ""} ${item.supplier_name ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, search, discipline, activeOnly]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بالكود، الاسم، أو المورد..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pr-9 pl-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-600/15"
            />
          </div>

          <select
            value={discipline}
            onChange={(e) => setDiscipline(e.target.value)}
            aria-label="تصفية حسب التخصص"
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-sky-600 focus:outline-none"
          >
            {DISCIPLINE_FILTERS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
          <button
            type="button"
            onClick={() => setActiveOnly(true)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              activeOnly
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            النشط فقط
          </button>
          <button
            type="button"
            onClick={() => setActiveOnly(false)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              !activeOnly
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            السجل الكامل
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={Package}
          title="لا توجد أسعار مواد مطابقة"
          description={
            items.length === 0
              ? "لم يتم تسجيل أي أسعار في كتالوج المواد حتى الآن."
              : "جرب تعديل معايير البحث أو إظهار السجل الكامل."
          }
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] border-collapse text-right text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="whitespace-nowrap px-4 py-3.5">كود المادة</th>
                  <th className="min-w-[200px] px-4 py-3.5">اسم المادة</th>
                  <th className="whitespace-nowrap px-4 py-3.5">التخصص</th>
                  <th className="whitespace-nowrap px-4 py-3.5">الوحدة</th>
                  <th className="whitespace-nowrap px-4 py-3.5">سعر الوحدة</th>
                  <th className="whitespace-nowrap px-4 py-3.5">المورد</th>
                  <th className="whitespace-nowrap px-4 py-3.5">
                    تاريخ السريان
                  </th>
                  <th className="whitespace-nowrap px-4 py-3.5">الحالة</th>
                  {canWrite ? (
                    <th className="whitespace-nowrap px-4 py-3.5">إجراء</th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((item) => (
                  <tr
                    key={item.id}
                    className={`transition-colors hover:bg-slate-50/60 ${
                      item.is_active ? "" : "opacity-70"
                    }`}
                  >
                    <td className="whitespace-nowrap px-4 py-3.5 font-semibold text-slate-900">
                      {item.item_code}
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="font-medium text-slate-900">
                        {item.name_ar}
                      </p>
                      {item.name_en ? (
                        <p
                          className="mt-0.5 text-xs text-slate-500"
                          dir="ltr"
                        >
                          {item.name_en}
                        </p>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-xs font-medium text-slate-700">
                      {getMepSpecialtyLabel(item.discipline)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-slate-600">
                      {item.unit}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 font-bold text-slate-900 tabular-nums">
                      {formatSAR(item.unit_price)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-slate-600">
                      {item.supplier_name || "—"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-xs text-slate-600">
                      {formatRiyadhDate(item.effective_date, "—")}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${
                          item.is_active
                            ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
                            : "bg-slate-100 text-slate-600 ring-slate-200"
                        }`}
                      >
                        {item.is_active ? "نشط" : "مؤرشف"}
                      </span>
                    </td>
                    {canWrite ? (
                      <td className="whitespace-nowrap px-4 py-3.5">
                        <AddMaterialPriceModal
                          defaultDate={defaultDate}
                          triggerLabel="سعر جديد"
                          triggerVariant="inline"
                          prefill={{
                            item_code: item.item_code,
                            name_ar: item.name_ar,
                            name_en: item.name_en,
                            discipline: item.discipline,
                            unit: item.unit,
                            supplier_name: item.supplier_name,
                          }}
                        />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
