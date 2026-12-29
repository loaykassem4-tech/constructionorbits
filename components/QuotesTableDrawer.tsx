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
import { useLanguage } from "@/components/LanguageProvider";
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
    return <p className="text-sm text-muted-foreground">غير متوفر</p>;
  }

  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return (
      <p className="whitespace-pre-line text-sm leading-relaxed text-foreground">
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
            className="rounded-xl border border-border bg-muted/40 p-3.5 text-sm"
          >
            {item !== null && typeof item === "object" && !Array.isArray(item) ? (
              <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {Object.entries(item as Record<string, unknown>).map(
                  ([k, v]) => (
                    <div key={k} className="min-w-0">
                      <dt className="text-xs font-medium text-muted-foreground">
                        {getFieldLabel(k)}
                      </dt>
                      <dd className="mt-0.5 break-words font-medium text-foreground">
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
              <p className="whitespace-pre-line leading-relaxed text-foreground">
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
    <dl className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-muted/40 p-3.5 text-sm sm:grid-cols-2">
      {Object.entries(value as Record<string, unknown>).map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs font-medium text-muted-foreground">
            {getFieldLabel(k)}
          </dt>
          <dd className="mt-0.5 break-words font-medium text-foreground">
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
  const { locale, isRtl } = useLanguage();
  const [selectedReport, setSelectedReport] = useState<QuoteAuditReport | null>(
    null
  );

  if (reports.length === 0) {
    return (
      <EmptyState
        icon={FileSpreadsheet}
        title={
          isRtl
            ? "لا توجد تقارير مراجعة لعروض الأسعار بعد"
            : "No quote review reports yet"
        }
        description={
          isRtl
            ? "ستظهر هنا تقارير التدقيق الحسابي والفني فور إنشاء مراجعة جديدة لعرض سعر."
            : "Arithmetic and technical audit reports will appear here once a new quote review is submitted."
        }
      />
    );
  }

  const vatFindings = selectedReport
    ? extractStoredVatFindings(selectedReport)
    : null;

  return (
    <>
      {/* Desktop Table */}
      <div className="hidden overflow-hidden rounded-2xl border border-border bg-card shadow-xs md:block">
        <div className="overflow-x-auto">
          <table
            className={`w-full border-collapse text-sm ${
              isRtl ? "text-right" : "text-left"
            }`}
          >
            <thead>
              <tr className="border-b border-border bg-muted/60 text-xs font-semibold text-muted-foreground">
                <th className="px-4 py-3.5">
                  {isRtl ? "مرجع عرض السعر" : "Quote Reference"}
                </th>
                <th className="whitespace-nowrap px-4 py-3.5">
                  {isRtl ? "تاريخ المراجعة" : "Review Date"}
                </th>
                <th className="whitespace-nowrap px-4 py-3.5">
                  {isRtl ? "حالة المراجعة" : "Review Status"}
                </th>
                <th className="whitespace-nowrap px-4 py-3.5">
                  {isRtl ? "أخطاء حسابية مؤكدة" : "Confirmed Math Errors"}
                </th>
                <th className="whitespace-nowrap px-4 py-3.5">
                  {isRtl ? "تعارضات وملاحظات فنية" : "Conflicts & Technical Notes"}
                </th>
                <th className="whitespace-nowrap px-4 py-3.5">
                  {isRtl ? "توصيات التحسين" : "Improvement Notes"}
                </th>
                <th className="px-4 py-3.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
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
                    className="cursor-pointer transition-colors hover:bg-muted/40"
                  >
                    <td className="px-4 py-4">
                      <p className="font-semibold text-foreground">
                        {report.quote_number_ref || "غير متوفر"}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                        {report.id.slice(0, 8)}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 text-foreground">
                      {formatRiyadhDateTime(report.created_at)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-4">
                      <ReviewStatusBadge status={report.review_status} locale={locale} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 tabular-nums">
                      {mathCount === null ? (
                        <span className="text-muted-foreground">
                          {isRtl ? "غير متوفر" : "N/A"}
                        </span>
                      ) : mathCount > 0 ? (
                        <span className="inline-flex items-center rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-900 ring-1 ring-inset ring-red-300 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30">
                          {mathCount}
                        </span>
                      ) : (
                        <span className="text-success">0</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 tabular-nums">
                      {conflictsCount === null ? (
                        <span className="text-muted-foreground">
                          {isRtl ? "غير متوفر" : "N/A"}
                        </span>
                      ) : conflictsCount > 0 ? (
                        <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-900 ring-1 ring-inset ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30">
                          {conflictsCount}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">0</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 text-foreground tabular-nums">
                      {notesCount === null ? (
                        <span className="text-muted-foreground">
                          {isRtl ? "غير متوفر" : "N/A"}
                        </span>
                      ) : (
                        notesCount
                      )}
                    </td>
                    <td className={`px-4 py-4 ${isRtl ? "text-left" : "text-right"}`}>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary dark:text-accent">
                        {isRtl ? "عرض التقرير" : "View Report"}
                        <ChevronLeft className={`h-4 w-4 ${isRtl ? "" : "rotate-180"}`} />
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
              className="w-full rounded-2xl border border-border bg-card p-4 text-right shadow-xs transition-colors hover:border-primary/40"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold text-foreground">
                    {report.quote_number_ref || "غير متوفر"}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {formatRiyadhDateTime(report.created_at)}
                  </p>
                </div>
                <ReviewStatusBadge status={report.review_status} locale={locale} />
              </div>
              <div className="mt-3 flex flex-wrap gap-2 text-xs">
                <span className="rounded-lg bg-muted px-2.5 py-1 text-foreground tabular-nums">
                  {isRtl ? "أخطاء حسابية: " : "Math Errors: "}
                  {mathCount === null ? (isRtl ? "غير متوفر" : "N/A") : mathCount}
                </span>
                <span className="rounded-lg bg-muted px-2.5 py-1 text-foreground tabular-nums">
                  {isRtl ? "تعارضات فنية: " : "Conflicts: "}
                  {conflictsCount === null ? (isRtl ? "غير متوفر" : "N/A") : conflictsCount}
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
          <aside className="relative z-10 flex h-full w-full max-w-2xl flex-col border-s border-border bg-card shadow-2xl">
            {/* Drawer Header */}
            <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    id="quote-drawer-title"
                    className="text-lg font-bold text-foreground"
                  >
                    {isRtl ? "تقرير مراجعة عرض السعر" : "Quote Review Report"}
                  </h2>
                  <ReviewStatusBadge status={selectedReport.review_status} locale={locale} />
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  {isRtl ? "المرجع: " : "Ref: "}
                  <span className="font-semibold text-foreground">
                    {selectedReport.quote_number_ref || (isRtl ? "غير متوفر" : "N/A")}
                  </span>
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {isRtl ? "تاريخ التدقيق: " : "Audit Date: "}
                  {formatRiyadhDateTime(selectedReport.created_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedReport(null)}
                className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={isRtl ? "إغلاق التقرير" : "Close report"}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
              {/* Metadata Summary */}
              <div className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-muted/40 p-4 text-xs sm:grid-cols-2">
                <div>
                  <span className="text-muted-foreground">معرف عرض السعر</span>
                  <p className="mt-0.5 font-mono text-foreground">
                    {selectedReport.quote_id || "غير متوفر"}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">العملة المعتمدة</span>
                  <p className="mt-0.5 font-medium text-foreground">
                    ريال سعودي (SAR)
                  </p>
                </div>
              </div>

              {/* 1. Math Verification */}
              <section className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <Calculator className="h-4 w-4 text-danger" />
                  <h3 className="text-sm font-bold text-foreground">
                    التحقق الحسابي والأخطاء المؤكدة
                  </h3>
                </div>
                <StoredJsonBlock value={selectedReport.confirmed_math_errors} />
              </section>

              {/* 2. 15% VAT Check (stored data only — never recalculated) */}
              <section className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <Percent className="h-4 w-4 text-primary dark:text-accent" />
                  <h3 className="text-sm font-bold text-foreground">
                    فحص ضريبة القيمة المضافة (15%)
                  </h3>
                </div>
                {vatFindings ? (
                  <StoredJsonBlock value={vatFindings} />
                ) : (
                  <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/40 px-3.5 py-3 text-sm text-muted-foreground">
                    <Info className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span>غير متوفر ضمن البيانات المخزنة لهذا التقرير.</span>
                  </div>
                )}
              </section>

              {/* 3. Technical Flags / Conflicts */}
              <section className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-warning" />
                  <h3 className="text-sm font-bold text-foreground">
                    التعارضات والملاحظات الفنية للمراجعة
                  </h3>
                </div>
                <StoredJsonBlock value={selectedReport.conflicts_for_review} />
              </section>

              {/* 4. Improvement Notes */}
              <section className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <Lightbulb className="h-4 w-4 text-success" />
                  <h3 className="text-sm font-bold text-foreground">
                    ملاحظات وتوصيات التحسين
                  </h3>
                </div>
                <StoredJsonBlock value={selectedReport.improvement_notes} />
              </section>
            </div>

            {/* Drawer Footer */}
            <div className="flex justify-end border-t border-border px-6 py-4">
              <button
                type="button"
                onClick={() => setSelectedReport(null)}
                className="rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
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
