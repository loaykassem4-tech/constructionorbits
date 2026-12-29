"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
} from "lucide-react";
import {
  beginSiteImportBatchAction,
  executeSiteImportCustodyTxAction,
  executeSiteImportExpenseAction,
  executeSiteImportPayrollSheetAction,
  finalizeSiteImportBatchAction,
} from "@/app/(dashboard)/custodies/import-actions";
import {
  computeProjectedCustodyBalances,
  MAX_ACCOUNTS_WORKBOOK_BYTES,
  parseAccountsWorkbookBuffer,
  type AccountsWorkbookParseResult,
  type ExistingCustodyHolderRef,
  type ExistingWorkerRef,
  type ImportRowBadge,
} from "@/lib/accounts-workbook-parser";
import type { ExpenseVatMode, PaymentSource } from "@/lib/custodies";
import { useLanguage } from "@/components/LanguageProvider";
import { downloadCsv, type TabularColumn } from "@/lib/export-tabular";
import { formatSAR } from "@/lib/format";
import type { ProjectOption } from "@/lib/types";

interface ExecutionLogRow {
  sheetName: string;
  rowRef: string;
  kind: string;
  status: "succeeded" | "skipped_duplicate" | "failed";
  idempotencyKey: string;
  targetId: string;
  error: string;
}

const BADGE_CLASSES: Record<ImportRowBadge, string> = {
  ready:
    "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200",
  warning:
    "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200",
  blocked: "bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-200",
  already_imported:
    "bg-slate-200 text-slate-800 dark:bg-slate-700/50 dark:text-slate-200",
};

const BADGE_LABELS_AR: Record<ImportRowBadge, string> = {
  ready: "جاهز",
  warning: "تحذير",
  blocked: "محجوب",
  already_imported: "مستورد مسبقاً",
};

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function AccountsWorkbookImporter({
  projects,
  existingWorkers = [],
  existingHolders = [],
}: {
  projects: ProjectOption[];
  existingWorkers?: ExistingWorkerRef[];
  existingHolders?: ExistingCustodyHolderRef[];
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [defaultProjectId, setDefaultProjectId] = useState(
    projects[0]?.id ?? ""
  );
  const [defaultVatMode, setDefaultVatMode] =
    useState<ExpenseVatMode>("exempt");
  const [defaultPaySource, setDefaultPaySource] =
    useState<PaymentSource>("employee_custody");
  const [defaultHolderId, setDefaultHolderId] = useState(
    existingHolders[0]?.custody_holder_id ?? ""
  );

  const [fileName, setFileName] = useState("");
  const [fileSha256, setFileSha256] = useState("");
  const [parsed, setParsed] = useState<AccountsWorkbookParseResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [executionLogs, setExecutionLogs] = useState<ExecutionLogRow[] | null>(
    null
  );

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    setExecutionLogs(null);

    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      setErrorMsg("يُسمح بملفات Excel بصيغة .xlsx فقط.");
      return;
    }
    if (file.size > MAX_ACCOUNTS_WORKBOOK_BYTES) {
      setErrorMsg("حجم الملف يتجاوز الحد الأقصى المسموح به (10 ميجابايت).");
      return;
    }
    if (!defaultProjectId) {
      setErrorMsg("يرجى اختيار المشروع الافتراضي أولاً.");
      return;
    }

    const buffer = await file.arrayBuffer();
    const sha = await computeSha256Hex(buffer);
    const result = parseAccountsWorkbookBuffer(buffer, {
      defaultProjectId,
      fileSizeBytes: file.size,
      existingWorkers,
    });

    if (result.errors.length > 0) {
      setErrorMsg(`تعذر قراءة الملف: ${result.errors.join("، ")}`);
      return;
    }

    setFileName(file.name);
    setFileSha256(sha);
    setParsed(result);
  };

  const projectedBalances = useMemo(() => {
    if (!parsed) return [];
    const previewExpenses = parsed.expenses.map((e) => ({
      ...e,
      paymentSource: e.paymentSource ?? defaultPaySource,
      holderName:
        e.holderName ??
        existingHolders.find((h) => h.custody_holder_id === defaultHolderId)
          ?.full_name ??
        null,
    }));
    return computeProjectedCustodyBalances(
      existingHolders,
      parsed.custodyRows,
      previewExpenses
    );
  }, [parsed, existingHolders, defaultPaySource, defaultHolderId]);

  const hasSheetMismatch = useMemo(
    () => Boolean(parsed?.sheets.some((s) => s.hasMismatch)),
    [parsed]
  );

  const handleConfirmImport = async () => {
    if (!parsed || !fileSha256 || !defaultProjectId) return;
    if (hasSheetMismatch) {
      setErrorMsg(
        "لا يمكن تأكيد الاستيراد مع وجود فرق غير مفسّر بين إجمالي الملف والإجمالي المستخرج."
      );
      return;
    }

    setRunning(true);
    setErrorMsg(null);
    const logs: ExecutionLogRow[] = [];

    try {
      const totalSelected =
        parsed.custodyRows.filter((c) => c.selected).length +
        parsed.expenses.filter((e) => e.selected).length +
        (parsed.payrollRows.some((p) => p.selected && p.matchedWorkerId)
          ? 1
          : 0);

      const batchRes = await beginSiteImportBatchAction({
        projectId: defaultProjectId,
        fileName,
        fileSha256,
        totalRows: totalSelected,
      });

      if (!batchRes.ok || !batchRes.batchId) {
        setErrorMsg(batchRes.error ?? "تعذر بدء دفعة الاستيراد.");
        setRunning(false);
        return;
      }

      const batchId = batchRes.batchId;

      // Strict execution order:
      // 1) Custody advances (advance_issued)
      const advances = parsed.custodyRows.filter(
        (c) => c.selected && c.txType === "advance_issued" && c.date && defaultHolderId
      );
      for (const adv of advances) {
        const res = await executeSiteImportCustodyTxAction({
          batchId,
          sheetName: adv.sheetName,
          rowRef: adv.rowRef,
          idempotencyKey: adv.idempotencyKey,
          rowKind: "custody_advance",
          projectId: adv.projectId,
          custodyHolderId: defaultHolderId,
          txType: "advance_issued",
          amount: adv.amount,
          txDate: adv.date!,
          reference: adv.reference,
        });
        logs.push({
          sheetName: adv.sheetName,
          rowRef: adv.rowRef,
          kind: "custody_advance",
          status: res.status,
          idempotencyKey: res.idempotencyKey,
          targetId: res.targetId ?? "",
          error: res.error ?? "",
        });
      }

      // 2) Field expenses (user-confirmed VAT mode & payment source)
      for (const exp of parsed.expenses.filter((e) => e.selected && e.date)) {
        const res = await executeSiteImportExpenseAction({
          batchId,
          sheetName: exp.sheetName,
          rowRef: exp.rowRef,
          idempotencyKey: exp.idempotencyKey,
          projectId: exp.projectId,
          costDate: exp.date!,
          subCategory: exp.subCategory,
          amount: exp.amount,
          vatMode: exp.vatMode ?? defaultVatMode,
          vatPct: defaultVatMode === "exempt" ? 0 : 15,
          paymentSource: exp.paymentSource ?? defaultPaySource,
          custodyHolderId:
            (exp.paymentSource ?? defaultPaySource) === "employee_custody"
              ? defaultHolderId || null
              : null,
          description: exp.description,
        });
        logs.push({
          sheetName: exp.sheetName,
          rowRef: exp.rowRef,
          kind: "field_expense",
          status: res.status,
          idempotencyKey: res.idempotencyKey,
          targetId: res.targetId ?? "",
          error: res.error ?? "",
        });
      }

      // 3) Returns / reimbursements / worker advances
      const settlements = parsed.custodyRows.filter(
        (c) => c.selected && c.txType !== "advance_issued" && c.date && defaultHolderId
      );
      for (const st of settlements) {
        const res = await executeSiteImportCustodyTxAction({
          batchId,
          sheetName: st.sheetName,
          rowRef: st.rowRef,
          idempotencyKey: st.idempotencyKey,
          rowKind: "custody_settlement",
          projectId: st.projectId,
          custodyHolderId: defaultHolderId,
          txType: st.txType,
          amount: st.amount,
          txDate: st.date!,
          reference: st.reference,
        });
        logs.push({
          sheetName: st.sheetName,
          rowRef: st.rowRef,
          kind: st.txType,
          status: res.status,
          idempotencyKey: res.idempotencyKey,
          targetId: res.targetId ?? "",
          error: res.error ?? "",
        });
      }

      // 4) Payroll sheets (DRAFT ONLY — grouped by sheetName)
      const payrollBySheet = new Map<string, typeof parsed.payrollRows>();
      for (const pr of parsed.payrollRows) {
        if (!pr.selected || !pr.matchedWorkerId || !pr.weekStart || !pr.weekEnd) {
          continue;
        }
        const list = payrollBySheet.get(pr.sheetName) ?? [];
        list.push(pr);
        payrollBySheet.set(pr.sheetName, list);
      }

      for (const [sName, rows] of payrollBySheet.entries()) {
        const first = rows[0];
        const sheetNumber = `IMP-${fileSha256.slice(0, 6).toUpperCase()}-${first.weekStart ?? "WK"}`;
        const res = await executeSiteImportPayrollSheetAction({
          batchId,
          sheetName: sName,
          idempotencyKey: first.idempotencyKey,
          sheetNumber,
          projectId: defaultProjectId,
          periodStart: first.weekStart!,
          periodEnd: first.weekEnd!,
          lines: rows.map((r) => ({
            worker_id: r.matchedWorkerId!,
            days_worked: r.daysWorked,
            daily_rate_snapshot: r.daysWorked > 0 ? r.baseSum / r.daysWorked : 0,
            overtime_amount: r.overtime,
            deduction_amount: r.deduction,
            advance_amount: r.advance,
            attendance_days: r.attendance,
            notes: r.notes || undefined,
          })),
        });
        logs.push({
          sheetName: sName,
          rowRef: `SHEET (${rows.length} lines, DRAFT)`,
          kind: "payroll_sheet",
          status: res.status,
          idempotencyKey: res.idempotencyKey,
          targetId: res.targetId ?? "",
          error: res.error ?? "",
        });
      }

      const succeededCount = logs.filter((l) => l.status === "succeeded").length;
      const skippedCount = logs.filter(
        (l) => l.status === "skipped_duplicate"
      ).length;
      const failedCount = logs.filter((l) => l.status === "failed").length;

      await finalizeSiteImportBatchAction({
        batchId,
        succeededCount,
        skippedDuplicatesCount: skippedCount,
        failedCount,
        summary: { fileName, fileSha256 },
      });

      setExecutionLogs(logs);
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "حدث خطأ غير متوقع.");
    } finally {
      setRunning(false);
    }
  };

  const handleDownloadSummaryCsv = () => {
    if (!executionLogs) return;
    const cols: TabularColumn<ExecutionLogRow>[] = [
      { key: "sheetName", header: "الورقة", kind: "text", value: (r) => r.sheetName },
      { key: "rowRef", header: "المرجع", kind: "text", value: (r) => r.rowRef },
      { key: "kind", header: "النوع", kind: "text", value: (r) => r.kind },
      { key: "status", header: "الحالة", kind: "text", value: (r) => r.status },
      { key: "targetId", header: "معرف السجل", kind: "text", value: (r) => r.targetId },
      { key: "error", header: "السبب", kind: "text", value: (r) => r.error },
    ];
    downloadCsv({
      report: "Site_Import_Summary",
      scope: defaultProjectId.slice(0, 8),
      locale: "ar",
      columns: cols,
      rows: executionLogs,
    });
  };

  return (
    <section className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <FileSpreadsheet className="mt-0.5 h-5 w-5 text-primary dark:text-accent" />
          <div>
            <h2 className="text-base font-bold text-foreground">
              {isEn
                ? "Site Accounts Workbook Importer (.xlsx)"
                : "مستورد دفتر حسابات الموقع (.xlsx)"}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {isEn
                ? "Safe client-side browser parsing (up to 10 MB / 5,000 rows per sheet). Nothing is saved automatically; payroll sheets are created as Draft only."
                : "تحليل محلي آمن من المتصفح (حتى 10 ميجابايت / 5,000 صف للورقة). لا يتم الحفظ تلقائياً؛ كشوف الأجور تُنشأ كمسودة (Draft) فقط."}
            </p>
          </div>
        </div>
      </div>

      {/* Controls */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="space-y-1 text-xs">
          <span className="font-semibold text-foreground">
            {isEn ? "Default Project" : "المشروع الافتراضي"}
          </span>
          <select
            value={defaultProjectId}
            onChange={(e) => setDefaultProjectId(e.target.value)}
            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.project_code})
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-xs">
          <span className="font-semibold text-foreground">
            {isEn
              ? "Default VAT Mode (Expenses)"
              : "وضع الضريبة الافتراضي (للمصروفات)"}
          </span>
          <select
            value={defaultVatMode}
            onChange={(e) => setDefaultVatMode(e.target.value as ExpenseVatMode)}
            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
          >
            <option value="exempt">
              {isEn ? "Exempt / No VAT (0%)" : "معفى / بدون ضريبة (0%)"}
            </option>
            <option value="inclusive">
              {isEn ? "VAT Inclusive (15%)" : "شامل الضريبة (15%)"}
            </option>
            <option value="exclusive">
              {isEn ? "VAT Exclusive (+15%)" : "غير شامل الضريبة (+15%)"}
            </option>
          </select>
        </label>

        <label className="space-y-1 text-xs">
          <span className="font-semibold text-foreground">
            {isEn ? "Payment Source" : "مصدر الدفع"}
          </span>
          <select
            value={defaultPaySource}
            onChange={(e) =>
              setDefaultPaySource(e.target.value as PaymentSource)
            }
            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
          >
            <option value="employee_custody">
              {isEn ? "Employee Custody" : "عهدة مشرف"}
            </option>
            <option value="company_account">
              {isEn ? "Company Account" : "حساب الشركة"}
            </option>
          </select>
        </label>

        <label className="space-y-1 text-xs">
          <span className="font-semibold text-foreground">
            {isEn ? "Custody Holder" : "حامل العهدة"}
          </span>
          <select
            value={defaultHolderId}
            onChange={(e) => setDefaultHolderId(e.target.value)}
            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
          >
            <option value="">
              {isEn ? "— Select Holder —" : "— اختر المشرف —"}
            </option>
            {existingHolders.map((h) => (
              <option key={h.custody_holder_id} value={h.custody_holder_id}>
                {h.full_name} ({formatSAR(h.current_balance, undefined, locale)})
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* File Drop */}
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx"
          className="hidden"
          onChange={(e) => void handleFile(e.target.files?.[0])}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-2 rounded-xl border border-dashed border-primary/50 bg-primary/5 px-4 py-2.5 text-xs font-semibold text-primary hover:bg-primary/10 dark:text-accent"
        >
          <Upload className="h-4 w-4" />
          <span>
            {fileName
              ? isEn
                ? `Change file (${fileName})`
                : `تغيير الملف (${fileName})`
              : isEn
                ? "Choose .xlsx file to preview"
                : "اختيار ملف .xlsx للمعاينة"}
          </span>
        </button>
        {fileSha256 ? (
          <span className="text-[11px] text-muted-foreground font-mono">
            SHA-256: {fileSha256.slice(0, 16)}…
          </span>
        ) : null}
      </div>

      {errorMsg ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-900 dark:border-red-500/40 dark:bg-red-500/15 dark:text-red-200"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      {/* Preview & Reconciliation */}
      {parsed ? (
        <div className="space-y-4">
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full border-collapse text-start text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/60 text-muted-foreground">
                  <th className="px-3 py-2">الورقة</th>
                  <th className="px-3 py-2">النوع المكتشف</th>
                  <th className="px-3 py-2">صفوف مستخرجة</th>
                  <th className="px-3 py-2">إجمالي الملف</th>
                  <th className="px-3 py-2">الإجمالي المستخرج</th>
                  <th className="px-3 py-2">المطابقة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {parsed.sheets.map((s) => (
                  <tr key={s.sheetName}>
                    <td className="px-3 py-2 font-semibold">{s.sheetName}</td>
                    <td className="px-3 py-2">{s.kind}</td>
                    <td className="px-3 py-2 tabular-nums">{s.parsedRowCount}</td>
                    <td className="px-3 py-2 tabular-nums">
                      {s.fileTotal !== null ? formatSAR(s.fileTotal) : "—"}
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {formatSAR(s.parsedTotal)}
                    </td>
                    <td className="px-3 py-2">
                      {s.hasMismatch ? (
                        <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-900">
                          فرق غير مفسّر
                        </span>
                      ) : (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900">
                          متطابق
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Projected Closing Custody Balances */}
          {projectedBalances.length > 0 ? (
            <div className="space-y-2 rounded-xl border border-border bg-muted/30 p-3">
              <p className="text-xs font-bold text-foreground">
                الرصيد الختامي المتوقع للعُهَد بعد الاستيراد
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {projectedBalances.map((b) => (
                  <div
                    key={b.holderName}
                    className={`rounded-lg border px-3 py-2 text-xs ${
                      b.isNegative
                        ? "border-red-400 bg-red-50 text-red-900 dark:bg-red-500/15 dark:text-red-200"
                        : "border-border bg-card text-foreground"
                    }`}
                  >
                    <p className="font-bold">{b.holderName}</p>
                    <p className="mt-0.5 tabular-nums">
                      {formatSAR(b.projectedClosing)}
                      {b.isNegative ? " — مستحق للمشرف للتعويض" : ""}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* Summary Badges */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {(["ready", "warning", "blocked", "already_imported"] as const).map(
              (badge) => {
                const count = [
                  ...parsed.expenses,
                  ...parsed.payrollRows,
                  ...parsed.custodyRows,
                ].filter((r) => r.badge === badge).length;
                return (
                  <span
                    key={badge}
                    className={`rounded-full px-2.5 py-1 font-semibold ${BADGE_CLASSES[badge]}`}
                  >
                    {BADGE_LABELS_AR[badge]}: {count}
                  </span>
                );
              }
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={running || hasSheetMismatch}
              onClick={() => void handleConfirmImport()}
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {running ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              <span>تأكيد واستيراد الصفوف المحددة</span>
            </button>
          </div>
        </div>
      ) : null}

      {/* Execution Summary */}
      {executionLogs ? (
        <div className="space-y-2 rounded-xl border border-emerald-300 bg-emerald-50/70 p-4 text-xs dark:border-emerald-500/40 dark:bg-emerald-500/10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-bold text-foreground">
              ملخص الاستيراد: نجح{" "}
              {executionLogs.filter((l) => l.status === "succeeded").length} •
              مكرر متخطى{" "}
              {
                executionLogs.filter((l) => l.status === "skipped_duplicate")
                  .length
              }{" "}
              • فشل {executionLogs.filter((l) => l.status === "failed").length}
            </p>
            <button
              type="button"
              onClick={handleDownloadSummaryCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
            >
              <Download className="h-3.5 w-3.5" />
              <span>تنزيل الملخص CSV</span>
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
