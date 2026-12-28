"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  Info,
  Loader2,
  Lock,
  ShieldAlert,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { importProjectBoqAction } from "@/app/(dashboard)/projects/[id]/import-boq/actions";
import {
  applyDuplicateCodeValidation,
  BOQ_DISCIPLINE_LABELS_AR,
  BOQ_DISCIPLINES,
  buildImportPayload,
  mapDisciplineToSpecialty,
  parseBoqCsvBuffer,
  parseBoqNumber,
  parseBoqWorkbookBuffer,
  revalidateParsedBoqRow,
  type BoqWorkbookParseResult,
  type ParsedBoqRow,
} from "@/lib/boq-parser";
import {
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

const LOCAL_SPREADSHEET_EXT = /\.(xlsx|xls|xlsm)$/i;
const CSV_EXT = /\.csv$/i;
const AI_DOCUMENT_EXT = /\.(pdf|docx|png|jpg|jpeg|webp)$/i;
const ACCEPTED_FILE_EXTENSIONS =
  ".xlsx,.xls,.xlsm,.csv,.pdf,.docx,.png,.jpg,.jpeg,.webp";
const MAX_LOCAL_FILE_BYTES = 15 * 1024 * 1024; // 15 MB for local Excel/CSV parsing

interface ParseDocumentApiError {
  ok: false;
  code?: string;
  message?: string;
}

interface ParseDocumentApiSuccess {
  ok: true;
  result: BoqWorkbookParseResult;
}

type ParseDocumentApiResponse =
  | ParseDocumentApiSuccess
  | ParseDocumentApiError;

function formatNonJsonHttpError(status: number): string {
  if (status === 413) {
    return "حجم الملف أكبر من الحد المسموح به على الخادم (413). يرجى تقليل حجم الملف أو تقسيمه.";
  }
  if (status === 504 || status === 408) {
    return "انتهت مهلة معالجة الملف على الخادم (504). يرجى المحاولة مرة أخرى بملف أصغر.";
  }
  if (status === 401) {
    return "انتهت جلسة تسجيل الدخول. يرجى إعادة تسجيل الدخول والمحاولة مرة أخرى.";
  }
  if (status === 403) {
    return "ليس لديك صلاحية لاستيراد جدول الكميات.";
  }
  return `حدث خطأ غير متوقع أثناء تحليل الملف (HTTP ${status}). يرجى المحاولة مرة أخرى.`;
}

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
  const [numericDrafts, setNumericDrafts] = useState<Record<string, string>>(
    {}
  );
  const [isAiExtracted, setIsAiExtracted] = useState(false);
  const [aiReviewConfirmed, setAiReviewConfirmed] = useState(false);
  const [filter, setFilter] = useState<PreviewFilter>("all");
  const [parseError, setParseError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<BoqImportRpcResult | null>(
    null
  );
  const [isParsing, setIsParsing] = useState(false);
  const [isPending, startTransition] = useTransition();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const activeRequestIdRef = useRef<number>(0);

  const isModeBlocked = mode === "new_version" && context.newVersionBlocked;
  const requiresAiConfirmation = isAiExtracted && !aiReviewConfirmed;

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

  function resetFileInput() {
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function handleCancelParsing() {
    activeRequestIdRef.current += 1;
    if (uploadAbortRef.current) {
      uploadAbortRef.current.abort();
      uploadAbortRef.current = null;
    }
    setIsParsing(false);
    setParseError("تم إلغاء معالجة الملف.");
    resetFileInput();
  }

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    // Prevent duplicate uploads while parsing or submitting
    if (isParsing || isPending) {
      resetFileInput();
      return;
    }

    setParseError(null);
    setSubmitError(null);
    setImportSuccess(null);
    setAiReviewConfirmed(false);

    const isExcel = LOCAL_SPREADSHEET_EXT.test(file.name);
    const isCsv = CSV_EXT.test(file.name);
    const isAiDoc = AI_DOCUMENT_EXT.test(file.name);

    if (!isExcel && !isCsv && !isAiDoc) {
      setParseError(
        "يرجى اختيار ملف مدعوم (.xlsx, .xls, .xlsm, .csv, .pdf, .docx, .png, .jpg, .jpeg, .webp)."
      );
      resetFileInput();
      return;
    }

    if (file.size <= 0) {
      setParseError("الملف المختار فارغ ولا يحتوي على بيانات.");
      resetFileInput();
      return;
    }

    if ((isExcel || isCsv) && file.size > MAX_LOCAL_FILE_BYTES) {
      setParseError("حجم الملف يتجاوز الحد الأقصى المسموح به (15 ميجابايت).");
      resetFileInput();
      return;
    }

    // Cancel any previous in-flight request and track this request ID
    if (uploadAbortRef.current) {
      uploadAbortRef.current.abort();
      uploadAbortRef.current = null;
    }
    const requestId = ++activeRequestIdRef.current;

    setIsParsing(true);
    try {
      const buffer = await file.arrayBuffer();
      if (activeRequestIdRef.current !== requestId) return;

      const hash = await computeSha256Hex(buffer);
      if (activeRequestIdRef.current !== requestId) return;

      if (isExcel || isCsv) {
        const parsed = isCsv
          ? parseBoqCsvBuffer(buffer)
          : parseBoqWorkbookBuffer(buffer);

        if (parsed.rows.length === 0) {
          setParseResult(null);
          setRows([]);
          setNumericDrafts({});
          setIsAiExtracted(false);
          setParseError(
            "لم يتم العثور على جدول كميات صالح داخل الملف. تأكد من وجود أعمدة كود البند والوصف والوحدة والكمية والسعر."
          );
          return;
        }

        setFilename(file.name);
        setFileSha256(hash);
        setParseResult(parsed);
        setRows(parsed.rows);
        setNumericDrafts({});
        setIsAiExtracted(false);
        setAiReviewConfirmed(false);
        setFilter("all");
        return;
      }

      // PDF / DOCX / PNG / JPG / WebP -> Server API powered by Gemini
      const controller = new AbortController();
      uploadAbortRef.current = controller;

      const formData = new FormData();
      formData.append("file", file);

      const response = await fetch("/api/boq/parse-document", {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });

      // Ignore stale response if user started a newer upload or cancelled
      if (activeRequestIdRef.current !== requestId) return;

      const contentType = response.headers.get("content-type") ?? "";
      let payload: ParseDocumentApiResponse | null = null;
      if (contentType.includes("application/json")) {
        try {
          payload = (await response.json()) as ParseDocumentApiResponse;
        } catch {
          payload = null;
        }
      }

      if (!response.ok || !payload || !payload.ok) {
        setParseResult(null);
        setRows([]);
        setNumericDrafts({});
        setIsAiExtracted(false);
        setParseError(
          payload && !payload.ok && payload.message
            ? payload.message
            : formatNonJsonHttpError(response.status)
        );
        return;
      }

      if (!payload.result || payload.result.rows.length === 0) {
        setParseResult(null);
        setRows([]);
        setNumericDrafts({});
        setIsAiExtracted(false);
        setParseError(
          "لم يتم العثور على بنود جدول كميات صالحة داخل المستند."
        );
        return;
      }

      setFilename(file.name);
      setFileSha256(hash);
      setParseResult(payload.result);
      setRows(payload.result.rows);
      setNumericDrafts({});
      setIsAiExtracted(true);
      setAiReviewConfirmed(false);
      setFilter("all");
    } catch (err) {
      if (activeRequestIdRef.current !== requestId) return;
      if (err instanceof DOMException && err.name === "AbortError") {
        setParseError("تم إلغاء معالجة الملف.");
        return;
      }
      setParseResult(null);
      setRows([]);
      setNumericDrafts({});
      setIsAiExtracted(false);
      setParseError(
        isExcel || isCsv
          ? "تعذر قراءة الملف. تأكد من أن الملف غير تالف وغير محمي بكلمة مرور."
          : "تعذر الاتصال بالخادم لتحليل المستند. يرجى المحاولة مرة أخرى."
      );
    } finally {
      if (activeRequestIdRef.current === requestId) {
        uploadAbortRef.current = null;
        setIsParsing(false);
        resetFileInput();
      }
    }
  }

  function applyRowUpdate(
    rowKey: string,
    updater: (row: ParsedBoqRow) => ParsedBoqRow
  ) {
    setRows((prev) => {
      const next = prev.map((r) => {
        if (r.rowKey !== rowKey) {
          return { ...r, errors: [...r.errors] };
        }
        return revalidateParsedBoqRow(updater(r));
      });
      applyDuplicateCodeValidation(next);
      return next;
    });
  }

  function updateRowTextField(
    rowKey: string,
    field: "item_code" | "unit",
    value: string
  ) {
    applyRowUpdate(rowKey, (r) => ({ ...r, [field]: value }));
  }

  function updateRowNumericField(
    rowKey: string,
    field: "contract_qty" | "contract_unit_price",
    rawText: string
  ) {
    const draftKey = `${rowKey}:${field}`;
    setNumericDrafts((prev) => ({ ...prev, [draftKey]: rawText }));
    const parsedNum = parseBoqNumber(rawText);
    applyRowUpdate(rowKey, (r) => ({ ...r, [field]: parsedNum }));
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

    if (requiresAiConfirmation) {
      setSubmitError(
        "يرجى تأكيد مراجعة البنود المستخرجة مقارنة بالملف الأصلي قبل الاعتماد."
      );
      return;
    }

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
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline dark:text-accent"
        >
          <ArrowRight className="h-4 w-4" />
          <span>العودة إلى المشروع ({context.project.project_code})</span>
        </Link>
      </div>

      {/* Header Card */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/25 dark:bg-accent/15 dark:text-accent dark:ring-accent/30">
                <FileSpreadsheet className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-xl font-bold tracking-tight text-foreground">
                  استيراد جدول الكميات الذكي (Smart BOQ Importer)
                </h1>
                <p className="text-sm text-muted-foreground">
                  {context.project.name} — {context.project.project_code}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full bg-muted px-3 py-1 font-semibold text-foreground ring-1 ring-inset ring-border">
              {context.currentVersion === 0
                ? "لا يوجد BOQ حالياً"
                : `الإصدار الحالي: v${context.currentVersion} (${context.currentItemCount} بند)`}
            </span>
          </div>
        </div>

        {/* Mode Selection & Reference Lock Notice */}
        <div className="mt-5 grid grid-cols-1 gap-3 border-t border-border pt-5 sm:grid-cols-2">
          <button
            type="button"
            disabled={context.currentVersion > 0}
            onClick={() => setMode("initial")}
            className={`rounded-xl border p-4 text-right transition-all ${
              mode === "initial"
                ? "border-primary bg-primary/10 ring-1 ring-primary dark:border-accent dark:bg-accent/10 dark:ring-accent"
                : "border-border bg-card hover:bg-muted/50"
            } ${context.currentVersion > 0 ? "cursor-not-allowed opacity-55" : ""}`}
          >
            <p className="text-sm font-bold text-foreground">
              استيراد أولي (الإصدار 1)
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              يُستخدم للمشاريع التي لا تحتوي على جدول كميات مسجل بعد.
            </p>
          </button>

          <button
            type="button"
            disabled={context.currentVersion === 0 || context.newVersionBlocked}
            onClick={() => setMode("new_version")}
            className={`rounded-xl border p-4 text-right transition-all ${
              mode === "new_version"
                ? "border-primary bg-primary/10 ring-1 ring-primary dark:border-accent dark:bg-accent/10 dark:ring-accent"
                : "border-border bg-card hover:bg-muted/50"
            } ${
              context.currentVersion === 0 || context.newVersionBlocked
                ? "cursor-not-allowed opacity-55"
                : ""
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-bold text-foreground">
                إنشاء إصدار جديد (v{context.currentVersion + 1})
              </p>
              {context.newVersionBlocked ? (
                <Lock className="h-4 w-4 text-warning" />
              ) : null}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              يجب أن يحتوي الملف على جدول الكميات الكامل؛ تصبح النسخة الجديدة هي
              النسخة النشطة في التقارير واليوميات.
            </p>
          </button>
        </div>

        {context.newVersionBlocked ? (
          <div className="mt-4 flex items-start gap-3 rounded-xl border border-amber-300/70 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
            <div>
              <p className="font-bold">
                إنشاء إصدار جديد موقوف لوجود سجلات مرتبطة بجدول الكميات الحالي
              </p>
              <p className="mt-1 text-xs opacity-90">
                السجلات المرتبطة حالياً: أنشطة جدول زمني (
                {context.referenceCounts.activities})، يوميات موقع (
                {context.referenceCounts.dailyLogs})، تكاليف فعلية (
                {context.referenceCounts.actualCosts}). يتم فرض هذا القيد على
                مستوى قاعدة البيانات لحماية سلامة البيانات التاريخية.
              </p>
            </div>
          </div>
        ) : null}

        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-sky-300/60 bg-sky-50/70 p-3.5 text-xs text-sky-950 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary dark:text-accent" />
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
        <div className="rounded-2xl border border-emerald-300/70 bg-emerald-50 p-5 shadow-xs dark:border-emerald-500/30 dark:bg-emerald-500/10">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-success" />
            <div className="flex-1 space-y-2">
              <h2 className="text-base font-bold text-emerald-950 dark:text-emerald-100">
                تم استيراد جدول الكميات بنجاح (الإصدار v
                {importSuccess.version_number})
              </h2>
              <div className="grid grid-cols-2 gap-3 pt-1 text-xs text-emerald-900 dark:text-emerald-200 sm:grid-cols-4">
                <div>
                  <span className="opacity-80">البنود المستوردة:</span>{" "}
                  <strong className="tabular-nums">
                    {importSuccess.inserted_count}
                  </strong>
                </div>
                <div>
                  <span className="opacity-80">بنود صفرية:</span>{" "}
                  <strong className="tabular-nums">
                    {importSuccess.zero_qty_count}
                  </strong>
                </div>
                <div>
                  <span className="opacity-80">الصفوف المستبعدة:</span>{" "}
                  <strong className="tabular-nums">
                    {importSuccess.excluded_count}
                  </strong>
                </div>
                <div>
                  <span className="opacity-80">إجمالي العقد:</span>{" "}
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
        <div className="rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6">
          <label
            htmlFor="boq-excel-input"
            className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition-colors ${
              isModeBlocked || isParsing || isPending
                ? "cursor-not-allowed border-border bg-muted/50 opacity-60"
                : "border-border bg-muted/30 hover:border-primary/60 hover:bg-primary/5 dark:hover:border-accent/60"
            }`}
          >
            {isParsing ? (
              <Loader2 className="h-9 w-9 animate-spin text-primary dark:text-accent" />
            ) : (
              <Upload className="h-9 w-9 text-primary dark:text-accent" />
            )}
            <p className="mt-3 text-sm font-bold text-foreground">
              {isParsing
                ? "جاري تحليل الملف واستخراج البنود..."
                : filename
                  ? `الملف المختار: ${filename}`
                  : "اختر ملف جدول الكميات (Excel، CSV، PDF، DOCX، أو صورة)"}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              الصيغ المدعومة: .xlsx، .xls، .xlsm، .csv، .pdf، .docx، .png، .jpg،
              .jpeg، .webp. يتم تحليل ملفات Excel وCSV محلياً داخل المتصفح.
            </p>
            <input
              ref={fileInputRef}
              id="boq-excel-input"
              type="file"
              accept={ACCEPTED_FILE_EXTENSIONS}
              disabled={isModeBlocked || isParsing || isPending}
              onChange={handleFileChange}
              className="sr-only"
            />
          </label>

          {isParsing ? (
            <div className="mt-3 flex items-center justify-center">
              <button
                type="button"
                onClick={handleCancelParsing}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
              >
                <X className="h-3.5 w-3.5" />
                <span>إلغاء التحليل</span>
              </button>
            </div>
          ) : null}

          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <p>
              ملاحظة الخصوصية: عند رفع ملفات{" "}
              <strong className="font-semibold text-foreground">
                PDF أو DOCX أو الصور
              </strong>
              ، يتم إرسال محتوى الملف إلى خدمة{" "}
              <strong className="font-semibold text-foreground">
                Google (Gemini)
              </strong>{" "}
              لاستخراج البنود للمعاينة فقط، ولا يتم حفظ أي بند إلا بعد مراجعتك
              وتأكيدك.
            </p>
          </div>

          {parseError ? (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-300/70 bg-red-50 p-3.5 text-sm text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
              <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-danger" />
              <span>{parseError}</span>
            </div>
          ) : null}

          {submitError ? (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-300/70 bg-red-50 p-3.5 text-sm text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
              <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-danger" />
              <span>{submitError}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Preview & Validation Summary */}
      {parseResult && !importSuccess ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
              <p className="text-xs font-medium text-muted-foreground">
                البنود الصالحة للاستيراد
              </p>
              <p className="mt-1.5 text-xl font-bold text-foreground tabular-nums">
                {summary.items.length}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
              <p className="text-xs font-medium text-muted-foreground">
                إجمالي قيمة العقد
              </p>
              <p className="mt-1.5 text-base font-bold text-foreground tabular-nums">
                {formatSAR(summary.totalContractValue)}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
              <p className="text-xs font-medium text-muted-foreground">
                بنود بكمية صفر
              </p>
              <p className="mt-1.5 text-xl font-bold text-warning tabular-nums">
                {summary.zeroQtyCount}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
              <p className="text-xs font-medium text-muted-foreground">
                الصفوف المستبعدة
              </p>
              <p className="mt-1.5 text-xl font-bold text-foreground tabular-nums">
                {summary.excludedCount}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
              <p className="text-xs font-medium text-muted-foreground">
                أخطاء تمنع الاستيراد
              </p>
              <p
                className={`mt-1.5 text-xl font-bold tabular-nums ${
                  summary.blockingErrorCount > 0
                    ? "text-danger"
                    : "text-success"
                }`}
              >
                {summary.blockingErrorCount}
              </p>
            </div>
          </div>

          {isAiExtracted ? (
            <div className="rounded-2xl border border-amber-300/80 bg-amber-50 p-4 text-sm text-amber-950 shadow-xs dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
                <div className="space-y-2.5">
                  <p className="font-bold">
                    راجع البنود مع الملف الأصلي قبل الاعتماد
                  </p>
                  <p className="text-xs opacity-90">
                    تم استخراج هذه البيانات آلياً باستخدام الذكاء الاصطناعي، وقد
                    تحتوي على فروق في الأرقام أو الوحدات أو الأكواد. يمكنك تعديل
                    الحقول مباشرة داخل الجدول أدناه.
                  </p>
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={aiReviewConfirmed}
                      onChange={(e) => setAiReviewConfirmed(e.target.checked)}
                      className="h-4 w-4 rounded border-amber-400 text-primary"
                    />
                    <span>
                      أقرّ بأنني راجعت جميع البنود والكميات والأسعار مع الملف
                      الأصلي وأتحمل مسؤولية اعتمادها.
                    </span>
                  </label>
                </div>
              </div>
            </div>
          ) : null}

          <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
            <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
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
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-foreground hover:bg-muted/80"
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
                  requiresAiConfirmation ||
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
              <table className="w-full min-w-[1160px] border-collapse text-right text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/60 font-semibold text-muted-foreground">
                    <th className="px-3 py-3">تضمين</th>
                    <th className="px-3 py-3">المصدر / الصف</th>
                    <th className="min-w-[120px] px-3 py-3">كود البند</th>
                    <th className="min-w-[220px] px-3 py-3">العنوان والوصف</th>
                    <th className="min-w-[90px] px-3 py-3">الوحدة</th>
                    <th className="min-w-[120px] px-3 py-3">الكمية</th>
                    <th className="min-w-[120px] px-3 py-3">سعر الوحدة</th>
                    <th className="px-3 py-3">الإجمالي</th>
                    <th className="px-3 py-3">التخصص (Discipline)</th>
                    <th className="px-3 py-3">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredRows.slice(0, 250).map((row) => {
                    const hasError =
                      !row.excludedByUser && row.errors.length > 0;
                    const qtyDraftKey = `${row.rowKey}:contract_qty`;
                    const priceDraftKey = `${row.rowKey}:contract_unit_price`;
                    const qtyDisplay =
                      qtyDraftKey in numericDrafts
                        ? numericDrafts[qtyDraftKey]
                        : row.contract_qty === null
                          ? ""
                          : String(row.contract_qty);
                    const priceDisplay =
                      priceDraftKey in numericDrafts
                        ? numericDrafts[priceDraftKey]
                        : row.contract_unit_price === null
                          ? ""
                          : String(row.contract_unit_price);
                    return (
                      <tr
                        key={row.rowKey}
                        className={
                          row.excludedByUser
                            ? "bg-muted/40 text-muted-foreground"
                            : hasError
                              ? "bg-red-50/60 dark:bg-red-500/10"
                              : row.is_zero_qty
                                ? "bg-amber-50/50 dark:bg-amber-500/10"
                                : "hover:bg-muted/40"
                        }
                      >
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            checked={!row.excludedByUser}
                            onChange={() => toggleRowExcluded(row.rowKey)}
                            aria-label={`تضمين البند ${row.item_code || row.rowNumber}`}
                            className="h-4 w-4 rounded border-border text-primary"
                          />
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground tabular-nums">
                          {row.sheetName} #{row.rowNumber}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <input
                            type="text"
                            value={row.item_code}
                            disabled={row.excludedByUser}
                            aria-label={`كود البند صف ${row.rowNumber}`}
                            onChange={(e) =>
                              updateRowTextField(
                                row.rowKey,
                                "item_code",
                                e.target.value
                              )
                            }
                            placeholder="مفقود"
                            className="w-28 rounded-lg border border-border bg-background px-2 py-1 font-semibold text-foreground focus:border-accent focus:outline-none disabled:opacity-50"
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-foreground">
                            {row.title || "—"}
                          </p>
                          {row.description !== row.title ? (
                            <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">
                              {row.description}
                            </p>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <input
                            type="text"
                            value={row.unit}
                            disabled={row.excludedByUser}
                            aria-label={`وحدة البند صف ${row.rowNumber}`}
                            onChange={(e) =>
                              updateRowTextField(
                                row.rowKey,
                                "unit",
                                e.target.value
                              )
                            }
                            placeholder="مفقود"
                            className="w-20 rounded-lg border border-border bg-background px-2 py-1 text-foreground focus:border-accent focus:outline-none disabled:opacity-50"
                          />
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={qtyDisplay}
                              disabled={row.excludedByUser}
                              aria-label={`كمية البند صف ${row.rowNumber}`}
                              onChange={(e) =>
                                updateRowNumericField(
                                  row.rowKey,
                                  "contract_qty",
                                  e.target.value
                                )
                              }
                              placeholder="—"
                              className="w-24 rounded-lg border border-border bg-background px-2 py-1 text-foreground tabular-nums focus:border-accent focus:outline-none disabled:opacity-50"
                            />
                            {row.is_zero_qty ? (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
                                صفري
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={priceDisplay}
                            disabled={row.excludedByUser}
                            aria-label={`سعر الوحدة صف ${row.rowNumber}`}
                            onChange={(e) =>
                              updateRowNumericField(
                                row.rowKey,
                                "contract_unit_price",
                                e.target.value
                              )
                            }
                            placeholder="—"
                            className="w-24 rounded-lg border border-border bg-background px-2 py-1 text-foreground tabular-nums focus:border-accent focus:outline-none disabled:opacity-50"
                          />
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-medium text-foreground tabular-nums">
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
                            className="rounded-lg border border-border bg-background px-2 py-1 text-xs text-foreground"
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
                            <span className="text-muted-foreground">مستبعد يدوياً</span>
                          ) : row.errors.length > 0 ? (
                            <span className="font-semibold text-danger">
                              {row.errors.join(" • ")}
                            </span>
                          ) : row.warnings.length > 0 ? (
                            <span className="text-warning">
                              {row.warnings.join(" • ")}
                            </span>
                          ) : (
                            <span className="font-medium text-success">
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
              <div className="border-t border-border bg-muted/50 px-4 py-2.5 text-xs text-muted-foreground">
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
