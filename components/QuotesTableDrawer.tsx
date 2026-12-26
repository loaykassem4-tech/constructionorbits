"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Calculator,
  ChevronLeft,
  FileSpreadsheet,
  Info,
  Lightbulb,
  Percent,
  X,
} from "lucide-react";
import { formatRiyadhDateTime, formatSAR } from "@/lib/format";
import type { QuoteAuditReport } from "@/lib/types";
import { EmptyState } from "./EmptyState";
import { ReviewStatusBadge } from "./StatusBadge";

const MONEY_KEY_PATTERN =
  /(amount|total|price|subtotal|cost|diff|difference|expected_total|actual_total|vat_amount|sar)/i;

const KEY_LABELS: Record<string, string> = {
  item: "البند",
  item_name: "اسم البند",
  line: "السطر",
  line_item: "بند العرض",
  description: "الوصف",
  message: "التفاصيل",
  issue: "الملاحظة",
  error: "الخطأ",
  type: "النوع",
  category: "التصنيف",
  severity: "الأهمية",
  status: "الحالة",
  expected: "القيمة المتوقعة",
  actual: "القيمة المسجلة",
  reported: "المذكور في العرض",
  calculated: "المحسوب بالتدقيق",
  difference: "الفرق",
  diff: "الفرق",
  vat: "ضريبة القيمة المضافة",
  vat_rate: "نسبة الضريبة",
  vat_amount: "مبلغ الضريبة",
  vat_check: "فحص الضريبة",
  subtotal: "المجموع الفرعي",
  total: "الإجمالي",
  recommendation: "التوصية",
  note: "ملاحظة",
  field: "الحقل",
};

function getFieldLabel(key: string): string {
  return KEY_LABELS[key.toLowerCase()] ?? key;
}

function isEmptyJsonValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value as object).length === 0;
  return false;
}

function countJsonItems(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.length;
  if (typeof value === "object") {
    const keys = Object.keys(value as object);
    return keys.length;
  }
  if (typeof value === "string") return value.trim().length > 0 ? 1 : 0;
  return 1;
}

function extractStoredVatFindings(report: QuoteAuditReport): unknown | null {
  const candidates = [
    report.confirmed_math_errors,
    report.conflicts_for_review,
    report.improvement_notes,
  ];
  const matches: unknown[] = [];

  for (const source of candidates) {
    if (!source) continue;

    if (Array.isArray(source)) {
      for (const entry of source) {
        const serialized =
          typeof entry === "string" ? entry : JSON.stringify(entry);
        if (/vat|ضريب|15%|قيمة مضافة/i.test(serialized)) {
          matches.push(entry);
        }
      }
    } else if (typeof source === "object") {
      for (const [k, v] of Object.entries(source as Record<string, unknown>)) {
        if (/vat|ضريب/i.test(k) && !isEmptyJsonValue(v)) {
          matches.push({ [k]: v });
        }
      }
    } else if (
      typeof source === "string" &&
      /vat|ضريب|15%|قيمة مضافة/i.test(source)
    ) {
      matches.push(source);
    }
  }

  return matches.length > 0 ? matches : null;
}

function formatPrimitiveValue(key: string | null, value: unknown): string {
  if (value === null || value === undefined) return "غير متوفر";
  if (typeof value === "boolean") return value ? "نعم" : "لا";
  if (typeof value === "number") {
    if (key && MONEY_KEY_PATTERN.test(key)) {
      return formatSAR(value);
    }
    return new Intl.NumberFormat("ar-SA-u-nu-latn", {
      maximumFractionDigits: 4,
    }).format(value);
  }
  if (typeof value === "string") {
    return value.trim() || "غير متوفر";
  }
  return JSON.stringify(value);
}

function StoredJsonBlock({ value }: { value: unknown }) {
  if (isEmptyJsonValue(value)) {
    return <p className="text-sm text-slate-400">غير متوفر</p>;
  }

  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return (
      <p className="whitespace-pre-line text-sm leading-relaxed text-slate-700">
        {formatPrimitiveValue(null, value)}
      </p>
    );
  }

  if (Array.isArray(value)) {
    return (
      <ul className="space-y-2.5">
        {value.map((item, idx) => (
          <li
            key={idx}
            className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-sm"
          >
            {item !== null && typeof item === "object" && !Array.isArray(item) ? (
              <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {Object.entries(item as Record<string, unknown>).map(
                  ([k, v]) => (
                    <div key={k} className="min-w-0">
                      <dt className="text-xs font-medium text-slate-500">
                        {getFieldLabel(k)}
                      </dt>
                      <dd className="mt-0.5 break-words font-medium text-slate-900">
                        {typeof v === "object" && v !== null ? (
                          <StoredJsonBlock value={v} />
                        ) : (
                          formatPrimitiveValue(k, v)
                        )}
                      </dd>
                    </div>
                  )
                )}
              </dl>
            ) : (
              <p className="whitespace-pre-line leading-relaxed text-slate-800">
                {formatPrimitiveValue(null, item)}
              </p>
            )}
          </li>
        ))}
      </ul>
    );
  }

  // Plain object
  return (
    <dl className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-sm sm:grid-cols-2">
      {Object.entries(value as Record<string, unknown>).map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs font-medium text-slate-500">
            {getFieldLabel(k)}
          </dt>
          <dd className="mt-0.5 break-words font-medium text-slate-900">
            {typeof v === "object" && v !== null ? (
              <StoredJsonBlock value={v} />
            ) : (
              formatPrimitiveValue(k, v)
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function QuotesTableDrawer({
  reports,
}: {
  reports: QuoteAuditReport[];
}) {
  const [selectedReport, setSelectedReport] = useState<QuoteAuditReport | null>(
    null
  );

  if (reports.length === 0) {
    return (
      <EmptyState
        icon={FileSpreadsheet}
        title="لا توجد تقارير مراجعة لعروض الأسعار بعد"
        description="ستظهر هنا تقارير التدقيق الحسابي والفني فور إنشاء مراجعة جديدة لعرض سعر."
      />
    );
  }

  const vatFindings = selectedReport
    ? extractStoredVatFindings(selectedReport)
    : null;

  return (
    <>
      {/* Desktop Table */}
      <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs md:block">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-right text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                <th className="px-4 py-3.5">مرجع عرض السعر</th>
                <th className="whitespace-nowrap px-4 py-3.5">تاريخ المراجعة</th>
                <th className="whitespace-nowrap px-4 py-3.5">حالة المراجعة</th>
                <th className="whitespace-nowrap px-4 py-3.5">
                  أخطاء حسابية مؤكدة
                </th>
                <th className="whitespace-nowrap px-4 py-3.5">
                  تعارضات وملاحظات فنية
                </th>
                <th className="whitespace-nowrap px-4 py-3.5">
                  توصيات التحسين
                </th>
                <th className="px-4 py-3.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {reports.map((report) => {
                const mathCount = countJsonItems(report.confirmed_math_errors);
                const conflictsCount = countJsonItems(
                  report.conflicts_for_review
                );
                const notesCount = countJsonItems(report.improvement_notes);

                return (
                  <tr
                    key={report.id}
                    onClick={() => setSelectedReport(report)}
                    className="cursor-pointer transition-colors hover:bg-slate-50"
                  >
                    <td className="px-4 py-4">
                      <p className="font-semibold text-slate-900">
                        {report.quote_number_ref || "غير متوفر"}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                        {report.id.slice(0, 8)}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 text-slate-700">
                      {formatRiyadhDateTime(report.created_at)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-4">
                      <ReviewStatusBadge status={report.review_status} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-4">
                      {mathCount === null ? (
                        <span className="text-slate-400">غير متوفر</span>
                      ) : mathCount > 0 ? (
                        <span className="inline-flex items-center rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700">
                          {mathCount}
                        </span>
                      ) : (
                        <span className="text-emerald-700">0</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-4">
                      {conflictsCount === null ? (
                        <span className="text-slate-400">غير متوفر</span>
                      ) : conflictsCount > 0 ? (
                        <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                          {conflictsCount}
                        </span>
                      ) : (
                        <span className="text-slate-600">0</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 text-slate-700">
                      {notesCount === null ? (
                        <span className="text-slate-400">غير متوفر</span>
                      ) : (
                        notesCount
                      )}
                    </td>
                    <td className="px-4 py-4 text-left">
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-sky-700">
                        عرض التقرير
                        <ChevronLeft className="h-4 w-4" />
                      </span>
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
        {reports.map((report) => {
          const mathCount = countJsonItems(report.confirmed_math_errors);
          const conflictsCount = countJsonItems(report.conflicts_for_review);
          return (
            <button
              key={report.id}
              type="button"
              onClick={() => setSelectedReport(report)}
              className="w-full rounded-2xl border border-slate-200 bg-white p-4 text-right shadow-xs transition-colors hover:border-slate-300"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold text-slate-900">
                    {report.quote_number_ref || "غير متوفر"}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {formatRiyadhDateTime(report.created_at)}
                  </p>
                </div>
                <ReviewStatusBadge status={report.review_status} />
              </div>
              <div className="mt-3 flex flex-wrap gap-2 text-xs">
                <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-slate-700">
                  أخطاء حسابية:{" "}
                  {mathCount === null ? "غير متوفر" : mathCount}
                </span>
                <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-slate-700">
                  تعارضات فنية:{" "}
                  {conflictsCount === null ? "غير متوفر" : conflictsCount}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Report Detail Drawer */}
      {selectedReport && (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-labelledby="quote-drawer-title"
        >
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setSelectedReport(null)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
            {/* Drawer Header */}
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    id="quote-drawer-title"
                    className="text-lg font-bold text-slate-900"
                  >
                    تقرير مراجعة عرض السعر
                  </h2>
                  <ReviewStatusBadge status={selectedReport.review_status} />
                </div>
                <p className="mt-1 text-sm text-slate-600">
                  المرجع:{" "}
                  <span className="font-semibold text-slate-900">
                    {selectedReport.quote_number_ref || "غير متوفر"}
                  </span>
                </p>
                <p className="mt-0.5 text-xs text-slate-400">
                  تاريخ التدقيق: {formatRiyadhDateTime(selectedReport.created_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedReport(null)}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="إغلاق التقرير"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
              {/* Metadata Summary */}
              <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs sm:grid-cols-2">
                <div>
                  <span className="text-slate-500">معرف عرض السعر</span>
                  <p className="mt-0.5 font-mono text-slate-800">
                    {selectedReport.quote_id || "غير متوفر"}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">العملة المعتمدة</span>
                  <p className="mt-0.5 font-medium text-slate-800">
                    ريال سعودي (SAR)
                  </p>
                </div>
              </div>

              {/* 1. Math Verification */}
              <section className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <Calculator className="h-4 w-4 text-red-600" />
                  <h3 className="text-sm font-bold text-slate-900">
                    التحقق الحسابي والأخطاء المؤكدة
                  </h3>
                </div>
                <StoredJsonBlock value={selectedReport.confirmed_math_errors} />
              </section>

              {/* 2. 15% VAT Check (stored data only — never recalculated) */}
              <section className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <Percent className="h-4 w-4 text-sky-600" />
                  <h3 className="text-sm font-bold text-slate-900">
                    فحص ضريبة القيمة المضافة (15%)
                  </h3>
                </div>
                {vatFindings ? (
                  <StoredJsonBlock value={vatFindings} />
                ) : (
                  <div className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-3 text-sm text-slate-500">
                    <Info className="h-4 w-4 shrink-0 text-slate-400" />
                    <span>غير متوفر ضمن البيانات المخزنة لهذا التقرير.</span>
                  </div>
                )}
              </section>

              {/* 3. Technical Flags / Conflicts */}
              <section className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-600" />
                  <h3 className="text-sm font-bold text-slate-900">
                    التعارضات والملاحظات الفنية للمراجعة
                  </h3>
                </div>
                <StoredJsonBlock value={selectedReport.conflicts_for_review} />
              </section>

              {/* 4. Improvement Notes */}
              <section className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <Lightbulb className="h-4 w-4 text-emerald-600" />
                  <h3 className="text-sm font-bold text-slate-900">
                    ملاحظات وتوصيات التحسين
                  </h3>
                </div>
                <StoredJsonBlock value={selectedReport.improvement_notes} />
              </section>
            </div>

            {/* Drawer Footer */}
            <div className="flex justify-end border-t border-slate-200 px-6 py-4">
              <button
                type="button"
                onClick={() => setSelectedReport(null)}
                className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
              >
                إغلاق
              </button>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
