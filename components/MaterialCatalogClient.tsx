"use client";

import { useMemo, useState } from "react";
import { Package, Search } from "lucide-react";
import { AddMaterialPriceModal } from "@/components/AddMaterialPriceModal";
import { EmptyState } from "@/components/EmptyState";
import { useLanguage } from "@/components/LanguageProvider";
import { formatRiyadhDate, formatSAR, getMepSpecialtyLabel } from "@/lib/format";
import type { MaterialPriceCatalogItem } from "@/lib/types";

const DISCIPLINE_FILTERS = [
  { value: "all", ar: "كل التخصصات", en: "All Disciplines" },
  { value: "electrical", ar: "كهرباء", en: "Electrical" },
  { value: "mechanical", ar: "ميكانيكا", en: "Mechanical" },
  { value: "plumbing", ar: "سباكة", en: "Plumbing" },
  { value: "fire_fighting", ar: "مكافحة حريق", en: "Fire Fighting" },
  { value: "low_current", ar: "تيار خفيف", en: "Low Current" },
  { value: "civil", ar: "مدني", en: "Civil" },
  { value: "finishing", ar: "تشطيبات", en: "Finishing" },
  { value: "general", ar: "عام", en: "General" },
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
  const { locale, isRtl } = useLanguage();
  const isEn = locale === "en";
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
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative flex-1 sm:max-w-xs">
            <Search
              className={`pointer-events-none absolute top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground ${
                isRtl ? "right-3" : "left-3"
              }`}
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                isEn
                  ? "Search by code, name, or supplier..."
                  : "بحث بالكود، الاسم، أو المورد..."
              }
              className={`w-full rounded-xl border border-border bg-background py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 ${
                isRtl ? "pr-9 pl-3" : "pl-9 pr-3"
              }`}
            />
          </div>

          <select
            value={discipline}
            onChange={(e) => setDiscipline(e.target.value)}
            aria-label={isEn ? "Filter by discipline" : "تصفية حسب التخصص"}
            className="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-accent focus:outline-none"
          >
            {DISCIPLINE_FILTERS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {isEn ? opt.en : opt.ar}
              </option>
            ))}
          </select>
        </div>

        <div className="inline-flex rounded-xl border border-border bg-muted/60 p-1">
          <button
            type="button"
            onClick={() => setActiveOnly(true)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              activeOnly
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {isEn ? "Active Only" : "النشط فقط"}
          </button>
          <button
            type="button"
            onClick={() => setActiveOnly(false)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              !activeOnly
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {isEn ? "Full History" : "السجل الكامل"}
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={Package}
          title={
            isEn ? "No matching material prices" : "لا توجد أسعار مواد مطابقة"
          }
          description={
            items.length === 0
              ? isEn
                ? "No prices have been added to the material catalog yet."
                : "لم يتم تسجيل أي أسعار في كتالوج المواد حتى الآن."
              : isEn
                ? "Try adjusting your search filters or showing full history."
                : "جرب تعديل معايير البحث أو إظهار السجل الكامل."
          }
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
          <div className="overflow-x-auto">
            <table
              className={`w-full min-w-[920px] border-collapse text-sm ${
                isRtl ? "text-right" : "text-left"
              }`}
            >
              <thead>
                <tr className="border-b border-border bg-muted/60 text-xs font-semibold text-muted-foreground">
                  <th className="whitespace-nowrap px-4 py-3.5">
                    {isEn ? "Code" : "كود المادة"}
                  </th>
                  <th className="min-w-[200px] px-4 py-3.5">
                    {isEn ? "Material Name" : "اسم المادة"}
                  </th>
                  <th className="whitespace-nowrap px-4 py-3.5">
                    {isEn ? "Discipline" : "التخصص"}
                  </th>
                  <th className="whitespace-nowrap px-4 py-3.5">
                    {isEn ? "Unit" : "الوحدة"}
                  </th>
                  <th className="whitespace-nowrap px-4 py-3.5">
                    {isEn ? "Unit Price" : "سعر الوحدة"}
                  </th>
                  <th className="whitespace-nowrap px-4 py-3.5">
                    {isEn ? "Supplier" : "المورد"}
                  </th>
                  <th className="whitespace-nowrap px-4 py-3.5">
                    {isEn ? "Effective Date" : "تاريخ السريان"}
                  </th>
                  <th className="whitespace-nowrap px-4 py-3.5">
                    {isEn ? "Status" : "الحالة"}
                  </th>
                  {canWrite ? (
                    <th className="whitespace-nowrap px-4 py-3.5">
                      {isEn ? "Action" : "إجراء"}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map((item) => (
                  <tr
                    key={item.id}
                    className={`transition-colors hover:bg-muted/40 ${
                      item.is_active ? "" : "opacity-70"
                    }`}
                  >
                    <td className="whitespace-nowrap px-4 py-3.5 font-semibold text-foreground">
                      {item.item_code}
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="font-medium text-foreground">
                        {isEn && item.name_en ? item.name_en : item.name_ar}
                      </p>
                      {isEn && item.name_en ? (
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {item.name_ar}
                        </p>
                      ) : item.name_en ? (
                        <p
                          className="mt-0.5 text-xs text-muted-foreground"
                          dir="ltr"
                        >
                          {item.name_en}
                        </p>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-xs font-medium text-foreground">
                      {getMepSpecialtyLabel(item.discipline, locale)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-muted-foreground">
                      {item.unit}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 font-bold text-foreground tabular-nums">
                      {formatSAR(item.unit_price, undefined, locale)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-muted-foreground">
                      {item.supplier_name || "—"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-xs text-muted-foreground">
                      {formatRiyadhDate(item.effective_date, "—", locale)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${
                          item.is_active
                            ? "bg-emerald-50 text-emerald-900 ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30"
                            : "bg-muted text-muted-foreground ring-border"
                        }`}
                      >
                        {item.is_active
                          ? isEn
                            ? "Active"
                            : "نشط"
                          : isEn
                            ? "Archived"
                            : "مؤرشف"}
                      </span>
                    </td>
                    {canWrite ? (
                      <td className="whitespace-nowrap px-4 py-3.5">
                        <AddMaterialPriceModal
                          defaultDate={defaultDate}
                          triggerLabel={isEn ? "New Price" : "سعر جديد"}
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
