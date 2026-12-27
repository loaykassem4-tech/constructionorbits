"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  Info,
  Loader2,
  Lock,
  Upload,
  XCircle,
} from "lucide-react";
import { importProjectBoqAction } from "@/app/(dashboard)/projects/[id]/import-boq/actions";
import {
  applyDuplicateCodeValidation,
  BOQ_DISCIPLINE_LABELS_AR,
  BOQ_DISCIPLINES,
  buildImportPayload,
  mapDisciplineToSpecialty,
  parseBoqWorkbookBuffer,
  type BoqWorkbookParseResult,
  type ParsedBoqRow,
} from "@/lib/boq-parser";
import {
  formatNullableNumber,
  formatSAR,
  getMepSpecialtyLabel,
} from "@/lib/format";
import type {
  BoqDiscipline,
  BoqImportMode,
  BoqImportRpcResult,
  BoqProjectImportContext,
} from "@/lib/types";

type PreviewFilter = "all" | "errors" | "zero_qty" | "excluded";

const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 MB

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function BoqImporterClient({
  context,
}: {
  context: BoqProjectImportContext;
}) {
  const defaultMode: BoqImportMode =
    context.currentVersion === 0 ? "initial" : "new_version";

  const [mode, setMode] = useState<BoqImportMode>(defaultMode);
  const [filename, setFilename] = useState<string>("");
  const [fileSha256, setFileSha256] = useState<string>("");
  const [parseResult, setParseResult] = useState<BoqWorkbookParseResult | null>(
    null
  );
  const [rows, setRows] = useState<ParsedBoqRow[]>([]);
  const [filter, setFilter] = useState<PreviewFilter>("all");
  const [parseError, setParseError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<BoqImportRpcResult | null>(
    null
  );
  const [isParsing, setIsParsing] = useState(false);
  const [isPending, startTransition] = useTransition();

  const isModeBlocked = mode === "new_version" && context.newVersionBlocked;

  const summary = useMemo(() => {
    if (!parseResult) {
      return {
        items: [],
        excludedCount: 0,
        blockingErrorCount: 0,
        zeroQtyCount: 0,
        totalContractValue: 0,
      };
    }
    const cloned = rows.map((r) => ({ ...r, errors: [...r.errors] }));
    return buildImportPayload(cloned, parseResult.autoExcludedCount);
  }, [rows, parseResult]);

  const filteredRows = useMemo(() => {
    switch (filter) {
      case "errors":
        return rows.filter((r) => !r.excludedByUser && r.errors.length > 0);
      case "zero_qty":
        return rows.filter((r) => !r.excludedByUser && r.contract_qty === 0);
      case "excluded":
        return rows.filter((r) => r.excludedByUser);
      default:
        return rows;
    }
  }, [rows, filter]);

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    setParseError(null);
    setSubmitError(null);
    setImportSuccess(null);

    if (!/\.(xlsx|xls|xlsm)$/i.test(file.name)) {
      setParseError("يرجى اختيار ملف إكسل صالح بصيغة .xlsx أو .xls.");
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      setParseError("حجم الملف يتجاوز الحد الأقصى المسموح به (15 ميجابايت).");
      return;
    }

    setIsParsing(true);
    try {
      const buffer = await file.arrayBuffer();
      const [hash, parsed] = await Promise.all([
        computeSha256Hex(buffer),
        Promise.resolve(parseBoqWorkbookBuffer(buffer)),
      ]);

      if (parsed.rows.length === 0) {
        setParseResult(null);
        setRows([]);
        setParseError(
          "لم يتم العثور على جدول كميات صالح داخل ملف الإكسل. تأكد من وجود أعمدة كود البند والوصف والوحدة والكمية والسعر."
        );
        return;
      }

      setFilename(file.name);
      setFileSha256(hash);
      setParseResult(parsed);
      setRows(parsed.rows);
      setFilter("all");
    } catch {
      setParseResult(null);
      setRows([]);
      setParseError(
        "تعذر قراءة ملف الإكسل. تأكد من أن الملف غير تالف وغير محمي بكلمة مرور."
      );
    } finally {
      setIsParsing(false);
    }
  }

  function toggleRowExcluded(rowKey: string) {
    setRows((prev) => {
      const next = prev.map((r) =>
        r.rowKey === rowKey
          ? { ...r, excludedByUser: !r.excludedByUser, errors: [...r.errors] }
          : { ...r, errors: [...r.errors] }
      );
      applyDuplicateCodeValidation(next);
      return next;
    });
  }

  function updateRowDiscipline(rowKey: string, nextDiscipline: BoqDiscipline) {
    setRows((prev) =>
      prev.map((r) =>
        r.rowKey === rowKey
          ? {
              ...r,
              discipline: nextDiscipline,
              specialty: mapDisciplineToSpecialty(nextDiscipline),
            }
          : r
      )
    );
  }

  function handleConfirmImport() {
    if (!parseResult || isModeBlocked) return;
    setSubmitError(null);

    if (summary.blockingErrorCount > 0) {
      setSubmitError(
        "يرجى معالجة أو استبعاد الصفوف التي تحتوي على أخطاء قبل تأكيد الاستيراد."
      );
      return;
    }

    if (summary.items.length === 0) {
      setSubmitError("لا توجد بنود صالحة للاستيراد.");
      return;
    }

    startTransition(async () => {
      const res = await importProjectBoqAction({
        projectId: context.project.id,
        mode,
        filename,
        fileSha256,
        sheets: parseResult.sheets,
        excludedCount: summary.excludedCount,
        items: summary.items,
      });

      if (!res.ok) {
        setSubmitError(res.message);
        return;
      }

      if (res.data) {
        setImportSuccess(res.data);
      }
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={`/projects/${context.project.id}`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-sky-700 hover:text-sky-800"
        >
          <ArrowRight className="h-4 w-4" />
          <span>العودة إلى المشروع ({context.project.project_code})</span>
        </Link>
      </div>

      {/* Header Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-200/70">
                <FileSpreadsheet className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-xl font-bold tracking-tight text-slate-900">
                  استيراد جدول الكميات الذكي (Smart BOQ Importer)
                </h1>
                <p className="text-sm text-slate-500">
                  {context.project.name} — {context.project.project_code}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full bg-slate-100 px-3 py-1 font-semibold text-slate-700 ring-1 ring-inset ring-slate-200">
              {context.currentVersion === 0
                ? "لا يوجد BOQ حالياً"
                : `الإصدار الحالي: v${context.currentVersion} (${context.currentItemCount} بند)`}
            </span>
          </div>
        </div>

        {/* Mode Selection & Reference Lock Notice */}
        <div className="mt-5 grid grid-cols-1 gap-3 border-t border-slate-100 pt-5 sm:grid-cols-2">
          <button
            type="button"
            disabled={context.currentVersion > 0}
            onClick={() => setMode("initial")}
            className={`rounded-xl border p-4 text-right transition-all ${
              mode === "initial"
                ? "border-sky-600 bg-sky-50/50 ring-1 ring-sky-600"
                : "border-slate-200 bg-white hover:border-slate-300"
            } ${context.currentVersion > 0 ? "cursor-not-allowed opacity-55" : ""}`}
          >
            <p className="text-sm font-bold text-slate-900">
              استيراد أولي (الإصدار 1)
            </p>
            <p className="mt-1 text-xs text-slate-600">
              يُستخدم للمشاريع التي لا تحتوي على جدول كميات مسجل بعد.
            </p>
          </button>

          <button
            type="button"
            disabled={context.currentVersion === 0 || context.newVersionBlocked}
            onClick={() => setMode("new_version")}
            className={`rounded-xl border p-4 text-right transition-all ${
              mode === "new_version"
                ? "border-sky-600 bg-sky-50/50 ring-1 ring-sky-600"
                : "border-slate-200 bg-white hover:border-slate-300"
            } ${
              context.currentVersion === 0 || context.newVersionBlocked
                ? "cursor-not-allowed opacity-55"
                : ""
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-bold text-slate-900">
                إنشاء إصدار جديد (v{context.currentVersion + 1})
              </p>
              {context.newVersionBlocked ? (
                <Lock className="h-4 w-4 text-amber-600" />
              ) : null}
            </div>
            <p className="mt-1 text-xs text-slate-600">
              يجب أن يحتوي الملف على جدول الكميات الكامل؛ تصبح النسخة الجديدة هي
              النسخة النشطة في التقارير واليوميات.
            </p>
          </button>
        </div>

        {context.newVersionBlocked ? (
          <div className="mt-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <div>
              <p className="font-bold">
                إنشاء إصدار جديد موقوف لوجود سجلات مرتبطة بجدول الكميات الحالي
              </p>
              <p className="mt-1 text-xs text-amber-800">
                السجلات المرتبطة حالياً: أنشطة جدول زمني (
                {context.referenceCounts.activities})، يوميات موقع (
                {context.referenceCounts.dailyLogs})، تكاليف فعلية (
                {context.referenceCounts.actualCosts}). يتم فرض هذا القيد على
                مستوى قاعدة البيانات لحماية سلامة البيانات التاريخية.
              </p>
            </div>
          </div>
        ) : null}

        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-sky-200/80 bg-sky-50/60 p-3.5 text-xs text-sky-900">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" />
          <p>
            يتم استيراد البنود بتكلفة ميزانية مبدئية{" "}
            <strong className="font-bold">0 ر.س</strong> (
            <code>budget_unit_cost = 0</code>)، وبالتالي ستظهر مؤشرات التكلفة
            المعتمدة على الميزانية (BAC / EV / CPI) بحالة{" "}
            <strong>غير مُعدّ ميزانية (N/A)</strong> حتى يتم تسعير الميزانية.
          </p>
        </div>
      </div>

      {/* Success Banner */}
      {importSuccess ? (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 shadow-xs">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" />
            <div className="flex-1 space-y-2">
              <h2 className="text-base font-bold text-emerald-950">
                تم استيراد جدول الكميات بنجاح (الإصدار v
                {importSuccess.version_number})
              </h2>
              <div className="grid grid-cols-2 gap-3 pt-1 text-xs text-emerald-900 sm:grid-cols-4">
                <div>
                  <span className="text-emerald-700">البنود المستوردة:</span>{" "}
                  <strong className="tabular-nums">
                    {importSuccess.inserted_count}
                  </strong>
                </div>
                <div>
                  <span className="text-emerald-700">بنود صفرية:</span>{" "}
                  <strong className="tabular-nums">
                    {importSuccess.zero_qty_count}
                  </strong>
                </div>
                <div>
                  <span className="text-emerald-700">الصفوف المستبعدة:</span>{" "}
                  <strong className="tabular-nums">
                    {importSuccess.excluded_count}
                  </strong>
                </div>
                <div>
                  <span className="text-emerald-700">إجمالي العقد:</span>{" "}
                  <strong className="tabular-nums">
                    {formatSAR(importSuccess.total_contract_value)}
                  </strong>
                </div>
              </div>
              <div className="pt-2">
                <Link
                  href={`/projects/${context.project.id}`}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  <span>عرض جدول رقابة الكميات للمشروع</span>
                </Link>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* File Uploader */}
      {!importSuccess ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
          <label
            htmlFor="boq-excel-input"
            className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition-colors ${
              isModeBlocked
                ? "cursor-not-allowed border-slate-200 bg-slate-50 opacity-60"
                : "border-slate-300 bg-slate-50/50 hover:border-sky-400 hover:bg-sky-50/30"
            }`}
          >
            {isParsing ? (
              <Loader2 className="h-9 w-9 animate-spin text-sky-600" />
            ) : (
              <Upload className="h-9 w-9 text-sky-600" />
            )}
            <p className="mt-3 text-sm font-bold text-slate-900">
              {filename
                ? `الملف المختار: ${filename}`
                : "اختر ملف جدول الكميات (.xlsx أو .xls)"}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              يتم تحليل الملف محلياً للمعاينة والتدقيق قبل إرساله إلى قاعدة
              البيانات في معاملة واحدة ذرّية.
            </p>
            <input
              id="boq-excel-input"
              type="file"
              accept=".xlsx,.xls,.xlsm"
              disabled={isModeBlocked || isParsing || isPending}
              onChange={handleFileChange}
              className="sr-only"
            />
          </label>

          {parseError ? (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800">
              <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
              <span>{parseError}</span>
            </div>
          ) : null}

          {submitError ? (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800">
              <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
              <span>{submitError}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Preview & Validation Summary */}
      {parseResult && !importSuccess ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500">
                البنود الصالحة للاستيراد
              </p>
              <p className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums">
                {summary.items.length}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500">
                إجمالي قيمة العقد
              </p>
              <p className="mt-1.5 text-base font-bold text-slate-900 tabular-nums">
                {formatSAR(summary.totalContractValue)}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500">
                بنود بكمية صفر
              </p>
              <p className="mt-1.5 text-xl font-bold text-amber-700 tabular-nums">
                {summary.zeroQtyCount}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500">
                الصفوف المستبعدة
              </p>
              <p className="mt-1.5 text-xl font-bold text-slate-700 tabular-nums">
                {summary.excludedCount}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500">
                أخطاء تمنع الاستيراد
              </p>
              <p
                className={`mt-1.5 text-xl font-bold tabular-nums ${
                  summary.blockingErrorCount > 0
                    ? "text-red-600"
                    : "text-emerald-700"
                }`}
              >
                {summary.blockingErrorCount}
              </p>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
            <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    ["all", `الكل (${rows.length})`],
                    [
                      "errors",
                      `أخطاء (${rows.filter((r) => !r.excludedByUser && r.errors.length > 0).length})`,
                    ],
                    [
                      "zero_qty",
                      `كمية صفر (${rows.filter((r) => !r.excludedByUser && r.contract_qty === 0).length})`,
                    ],
                    [
                      "excluded",
                      `مستبعد يدوياً (${rows.filter((r) => r.excludedByUser).length})`,
                    ],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilter(key)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      filter === key
                        ? "bg-sky-700 text-white"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={
                  isPending ||
                  isModeBlocked ||
                  summary.blockingErrorCount > 0 ||
                  summary.items.length === 0
                }
                onClick={handleConfirmImport}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-700 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>جاري الاستيراد الذرّي...</span>
                  </>
                ) : (
                  <span>
                    تأكيد استيراد {summary.items.length} بند (
                    {mode === "initial"
                      ? "الإصدار 1"
                      : `الإصدار ${context.currentVersion + 1}`}
                    )
                  </span>
                )}
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[1040px] border-collapse text-right text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 font-semibold text-slate-600">
                    <th className="px-3 py-3">تضمين</th>
                    <th className="px-3 py-3">الورقة / الصف</th>
                    <th className="px-3 py-3">كود البند</th>
                    <th className="min-w-[220px] px-3 py-3">العنوان والوصف</th>
                    <th className="px-3 py-3">الوحدة</th>
                    <th className="px-3 py-3">الكمية</th>
                    <th className="px-3 py-3">سعر الوحدة</th>
                    <th className="px-3 py-3">الإجمالي</th>
                    <th className="px-3 py-3">التخصص (Discipline)</th>
                    <th className="px-3 py-3">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRows.slice(0, 250).map((row) => {
                    const hasError =
                      !row.excludedByUser && row.errors.length > 0;
                    return (
                      <tr
                        key={row.rowKey}
                        className={
                          row.excludedByUser
                            ? "bg-slate-50/80 text-slate-400"
                            : hasError
                              ? "bg-red-50/60"
                              : row.is_zero_qty
                                ? "bg-amber-50/50"
                                : "hover:bg-slate-50/60"
                        }
                      >
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            checked={!row.excludedByUser}
                            onChange={() => toggleRowExcluded(row.rowKey)}
                            aria-label={`تضمين البند ${row.item_code || row.rowNumber}`}
                            className="h-4 w-4 rounded border-slate-300 text-sky-700"
                          />
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-500 tabular-nums">
                          {row.sheetName} #{row.rowNumber}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-semibold text-slate-900">
                          {row.item_code || "—"}
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-slate-900">
                            {row.title || "—"}
                          </p>
                          {row.description !== row.title ? (
                            <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">
                              {row.description}
                            </p>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">
                          {row.unit || "—"}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
                          {formatNullableNumber(row.contract_qty)}
                          {row.is_zero_qty ? (
                            <span className="mr-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              صفري
                            </span>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
                          {formatNullableNumber(row.contract_unit_price)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-medium tabular-nums">
                          {formatSAR(row.computedTotal, "—")}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <select
                            value={row.discipline}
                            disabled={row.excludedByUser}
                            onChange={(e) =>
                              updateRowDiscipline(
                                row.rowKey,
                                e.target.value as BoqDiscipline
                              )
                            }
                            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800"
                          >
                            {BOQ_DISCIPLINES.map((disc) => (
                              <option key={disc} value={disc}>
                                {BOQ_DISCIPLINE_LABELS_AR[disc]} (
                                {getMepSpecialtyLabel(
                                  mapDisciplineToSpecialty(disc)
                                )}
                                )
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-2.5">
                          {row.excludedByUser ? (
                            <span className="text-slate-500">مستبعد يدوياً</span>
                          ) : row.errors.length > 0 ? (
                            <span className="font-semibold text-red-700">
                              {row.errors.join(" • ")}
                            </span>
                          ) : row.warnings.length > 0 ? (
                            <span className="text-amber-700">
                              {row.warnings.join(" • ")}
                            </span>
                          ) : (
                            <span className="font-medium text-emerald-700">
                              صالح
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {filteredRows.length > 250 ? (
              <div className="border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
                يتم عرض أول 250 صفاً من أصل {filteredRows.length} صف. سيتم
                استيراد جميع البنود الصالحة عند التأكيد.
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
