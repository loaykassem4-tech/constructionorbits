"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  HardHat,
  Loader2,
  Plus,
  Printer,
  RotateCcw,
  Users,
} from "lucide-react";
import {
  approvePayrollSheetAction,
  createPayrollSheetAction,
  reversePayrollSheetAction,
  upsertWorkerAction,
} from "@/app/(dashboard)/workforce/actions";
import { ExportButtons } from "@/components/ExportButtons";
import { useLanguage } from "@/components/LanguageProvider";
import {
  getPayrollSheetExportColumns,
  getUnallocatedCostExportColumns,
} from "@/lib/export-schemas";
import {
  asWorkbookSheet,
  downloadCsv,
  downloadXlsx,
} from "@/lib/export-tabular";
import { formatRiyadhDate, formatSAR } from "@/lib/format";
import { tExport } from "@/lib/i18n";
import type {
  PayrollSheetRow,
  ProjectOption,
  UnallocatedPermanentCostRow,
  WorkerRow,
} from "@/lib/types";
import {
  ALLOWANCE_FIELD_LABELS_AR,
  calculatePayrollLineAmounts,
  calculatePermanentLoadedRate,
  sumAllowancesBreakdown,
  type PermanentAllowancesBreakdown,
} from "@/lib/workforce";

type TabId = "workers" | "sheets" | "unallocated";

export function WorkforceClient({
  workers,
  sheets,
  unallocatedCosts,
  projects,
  canWrite,
}: {
  workers: WorkerRow[];
  sheets: PayrollSheetRow[];
  unallocatedCosts: UnallocatedPermanentCostRow[];
  projects: ProjectOption[];
  canWrite: boolean;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [isPending, startTransition] = useTransition();
  const [tab, setTab] = useState<TabId>("workers");
  const [notice, setNotice] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  // Worker form state
  const [showWorkerForm, setShowWorkerForm] = useState(false);
  const [workerCode, setWorkerCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [phone, setPhone] = useState("");
  const [workerType, setWorkerType] = useState<"temporary" | "permanent">(
    "permanent"
  );
  const [defaultDailyRate, setDefaultDailyRate] = useState("200");
  const [baseSalary, setBaseSalary] = useState("8000");
  const [useBreakdown, setUseBreakdown] = useState(true);
  const [manualGovFees, setManualGovFees] = useState("0");
  const [manualOtherAllowances, setManualOtherAllowances] = useState("0");
  const [breakdown, setBreakdown] = useState<PermanentAllowancesBreakdown>({
    housing_transport: 0,
    medical_insurance: 0,
    gosi: 0,
    expatriate_levy: 0,
    iqama_license: 0,
    end_of_service: 0,
    other: 0,
  });
  const [paidMonths, setPaidMonths] = useState("12");
  const [effectiveMonths, setEffectiveMonths] = useState("11");
  const [workDays, setWorkDays] = useState("26");

  // Payroll sheet form state
  const [showSheetForm, setShowSheetForm] = useState(false);
  const [sheetNumber, setSheetNumber] = useState("");
  const [sheetType, setSheetType] = useState<
    "temporary_weekly" | "permanent_allocation"
  >("temporary_weekly");
  const [sheetProjectId, setSheetProjectId] = useState(projects[0]?.id ?? "");
  const [periodStart, setPeriodStart] = useState("2026-12-19");
  const [periodEnd, setPeriodEnd] = useState("2026-12-25");
  const [sheetWorkerId, setSheetWorkerId] = useState(workers[0]?.id ?? "");
  const [sheetDays, setSheetDays] = useState("6");
  const [sheetOvertime, setSheetOvertime] = useState("0");
  const [sheetDeduction, setSheetDeduction] = useState("0");
  const [sheetAdvance, setSheetAdvance] = useState("0");
  const [isUnallocatedLine, setIsUnallocatedLine] = useState(false);

  const loadedPreview = useMemo(() => {
    const sums = useBreakdown
      ? sumAllowancesBreakdown(breakdown)
      : {
          govFees: Number(manualGovFees) || 0,
          otherAllowances: Number(manualOtherAllowances) || 0,
          total:
            (Number(manualGovFees) || 0) + (Number(manualOtherAllowances) || 0),
        };
    try {
      return {
        ...calculatePermanentLoadedRate({
          baseMonthlySalary: Math.max(0, Number(baseSalary) || 0),
          monthlyGovFees: Math.max(0, sums.govFees),
          monthlyOtherAllowances: Math.max(0, sums.otherAllowances),
          paidMonthsPerYear: Math.max(0.1, Number(paidMonths) || 12),
          effectiveWorkMonthsPerYear: Math.max(
            0.1,
            Number(effectiveMonths) || 11
          ),
          workDaysPerMonth: Math.max(0.1, Number(workDays) || 26),
        }),
        govFees: sums.govFees,
        otherAllowances: sums.otherAllowances,
      };
    } catch {
      return null;
    }
  }, [
    useBreakdown,
    breakdown,
    manualGovFees,
    manualOtherAllowances,
    baseSalary,
    paidMonths,
    effectiveMonths,
    workDays,
  ]);

  const selectedSheetWorker = workers.find((w) => w.id === sheetWorkerId);
  const linePreview = useMemo(() => {
    if (!selectedSheetWorker) return null;
    const rate =
      selectedSheetWorker.worker_type === "permanent"
        ? selectedSheetWorker.loaded_daily_rate
        : selectedSheetWorker.default_daily_rate;
    try {
      return calculatePayrollLineAmounts({
        daysWorked: Math.max(0, Number(sheetDays) || 0),
        dailyRateSnapshot: Math.max(0, rate),
        overtimeAmount: Math.max(0, Number(sheetOvertime) || 0),
        deductionAmount: Math.max(0, Number(sheetDeduction) || 0),
        advanceAmount: Math.max(0, Number(sheetAdvance) || 0),
      });
    } catch {
      return null;
    }
  }, [selectedSheetWorker, sheetDays, sheetOvertime, sheetDeduction, sheetAdvance]);

  const projectsMap = useMemo(() => {
    const m = new Map<string, ProjectOption>();
    for (const p of projects) m.set(p.id, p);
    return m;
  }, [projects]);

  const totalUnallocated = unallocatedCosts.reduce(
    (sum, r) => sum + r.unallocated_cost,
    0
  );

  const handleSaveWorker = (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    startTransition(async () => {
      const res = await upsertWorkerAction({
        worker_code: workerCode,
        full_name: fullName,
        specialty,
        phone,
        worker_type: workerType,
        default_daily_rate: defaultDailyRate,
        base_monthly_salary: baseSalary,
        monthly_gov_fees: manualGovFees,
        monthly_other_allowances: manualOtherAllowances,
        allowances_breakdown: breakdown,
        use_breakdown: useBreakdown,
        paid_months_per_year: paidMonths,
        effective_work_months_per_year: effectiveMonths,
        work_days_per_month: workDays,
      });
      setNotice({ kind: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) {
        setShowWorkerForm(false);
        setWorkerCode("");
        setFullName("");
        setSpecialty("");
        setPhone("");
        router.refresh();
      }
    });
  };

  const handleCreateSheet = (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!sheetWorkerId) {
      setNotice({ kind: "error", text: "يرجى اختيار عامل." });
      return;
    }
    startTransition(async () => {
      const res = await createPayrollSheetAction({
        sheet_number: sheetNumber,
        sheet_type: sheetType,
        project_id: sheetType === "temporary_weekly" ? sheetProjectId : null,
        period_start: periodStart,
        period_end: periodEnd,
        lines: [
          {
            worker_id: sheetWorkerId,
            project_id:
              sheetType === "permanent_allocation" && isUnallocatedLine
                ? null
                : sheetProjectId || null,
            is_unallocated:
              sheetType === "permanent_allocation" && isUnallocatedLine,
            days_worked: Number(sheetDays) || 0,
            overtime_amount: Number(sheetOvertime) || 0,
            deduction_amount: Number(sheetDeduction) || 0,
            advance_amount: Number(sheetAdvance) || 0,
          },
        ],
      });
      setNotice({ kind: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) {
        setShowSheetForm(false);
        setSheetNumber("");
        router.refresh();
      }
    });
  };

  const handleApproveSheet = (sheetId: string) => {
    setNotice(null);
    const idempotencyKey =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : "00000000-0000-4000-8000-000000000001";
    startTransition(async () => {
      const res = await approvePayrollSheetAction(sheetId, idempotencyKey);
      setNotice({ kind: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) router.refresh();
    });
  };

  const handleReverseSheet = (sheetId: string) => {
    const reason = window.prompt("أدخل سبب القيد العكسي لهذا الكشف:");
    if (!reason?.trim()) return;
    setNotice(null);
    startTransition(async () => {
      const res = await reversePayrollSheetAction(sheetId, reason.trim());
      setNotice({ kind: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) router.refresh();
    });
  };

  return (
    <div className="space-y-6">
      {notice ? (
        <div
          role={notice.kind === "error" ? "alert" : "status"}
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-medium ${
            notice.kind === "ok"
              ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-200"
              : "border-red-300 bg-red-50 text-red-900 dark:border-red-500/40 dark:bg-red-500/15 dark:text-red-200"
          }`}
        >
          {notice.kind === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      ) : null}

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-border bg-card p-5 shadow-xs">
          <p className="text-xs font-medium text-muted-foreground">
            {isEn ? "Total Workers & Staff" : "إجمالي العمال والموظفين"}
          </p>
          <p className="mt-2 text-2xl font-bold text-foreground tabular-nums">
            {workers.length}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {isEn ? "Permanent: " : "دائم: "}
            {workers.filter((w) => w.worker_type === "permanent").length} •{" "}
            {isEn ? "Temporary: " : "مؤقت: "}
            {workers.filter((w) => w.worker_type === "temporary").length}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-5 shadow-xs">
          <p className="text-xs font-medium text-muted-foreground">
            {isEn ? "Approved Payroll Sheets" : "كشوف الأجور المعتمدة"}
          </p>
          <p className="mt-2 text-2xl font-bold text-foreground tabular-nums">
            {sheets.filter((s) => s.status === "approved").length}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {isEn
              ? "Posted as aggregate totals per project with no individual names"
              : "تُرحّل كمبلغ إجمالي لكل مشروع بدون أسماء فردية"}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-5 shadow-xs">
          <p className="text-xs font-medium text-muted-foreground">
            {isEn
              ? "Unallocated Cost (Admin / Overhead)"
              : "تكلفة غير محمّلة (إدارية/عامة)"}
          </p>
          <p className="mt-2 text-2xl font-bold text-warning tabular-nums">
            {formatSAR(totalUnallocated, "0", locale)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {isEn
              ? "Permanent staff days not allocated to projects"
              : "أيام الموظف الدائم غير الموزعة على المشاريع"}
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-border bg-muted/50 p-1">
          {[
            {
              id: "workers" as const,
              label: isEn
                ? "Workers & Loaded Rates"
                : "سجل العمالة والأسعار المحمّلة",
              icon: Users,
            },
            {
              id: "sheets" as const,
              label: isEn
                ? "Payroll Sheets & Allocation"
                : "كشوف الأجور وتوزيع الدائمين",
              icon: ClipboardCheck,
            },
            {
              id: "unallocated" as const,
              label: isEn ? "Unallocated Cost" : "تكلفة غير محمّلة",
              icon: HardHat,
            },
          ].map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                  active
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ExportButtons
            disabled={sheets.length === 0 && unallocatedCosts.length === 0}
            xlsxLabel={tExport("btn_excel_all", locale)}
            csvLabel={
              tab === "unallocated"
                ? tExport("btn_csv_unallocated", locale)
                : tExport("btn_csv_sheets", locale)
            }
            onExportXlsx={() => {
              const sheetCols = getPayrollSheetExportColumns(locale, (pid) =>
                pid
                  ? projectsMap.get(pid)?.name ?? "—"
                  : isEn
                    ? "Multi / Unallocated"
                    : "متعدد / غير محمّل"
              );
              const unallocCols = getUnallocatedCostExportColumns(locale);
              downloadXlsx({
                report: "Payroll_Workforce",
                scope: "All",
                locale,
                sheets: [
                  asWorkbookSheet({
                    name: tExport("sheet_payroll_sheets", locale),
                    columns: sheetCols,
                    rows: sheets,
                  }),
                  asWorkbookSheet({
                    name: tExport("sheet_unallocated_costs", locale),
                    columns: unallocCols,
                    rows: unallocatedCosts,
                  }),
                ],
              });
            }}
            onExportCsv={() => {
              if (tab === "unallocated") {
                downloadCsv({
                  report: "Unallocated_Staff",
                  scope: "All",
                  locale,
                  columns: getUnallocatedCostExportColumns(locale),
                  rows: unallocatedCosts,
                });
                return;
              }
              downloadCsv({
                report: "Payroll_Sheets",
                scope: "All",
                locale,
                columns: getPayrollSheetExportColumns(locale, (pid) =>
                  pid
                    ? projectsMap.get(pid)?.name ?? "—"
                    : isEn
                      ? "Multi / Unallocated"
                      : "متعدد / غير محمّل"
                ),
                rows: sheets,
              });
            }}
          />
          {canWrite ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setTab("workers");
                  setShowWorkerForm((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground shadow-xs hover:bg-primary-hover"
              >
                <Plus className="h-4 w-4" />
                <span>إضافة عامل / موظف</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab("sheets");
                  setShowSheetForm((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground shadow-xs hover:bg-muted"
            >
              <Plus className="h-4 w-4" />
              <span>إنشاء كشف أجور</span>
            </button>
          </div>
        ) : null}
        </div>
      </div>

      {/* TAB 1: Workers */}
      {tab === "workers" ? (
        <div className="space-y-4">
          {showWorkerForm && canWrite ? (
            <form
              onSubmit={handleSaveWorker}
              className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-xs"
            >
              <h3 className="text-sm font-bold text-foreground">
                تسجيل عامل مؤقت أو موظف دائم (حساب التكلفة المحمّلة)
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <input
                  required
                  placeholder="كود العامل (مثال: EMP-01)"
                  value={workerCode}
                  onChange={(e) => setWorkerCode(e.target.value)}
                  className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
                />
                <input
                  required
                  placeholder="الاسم الكامل"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
                />
                <input
                  required
                  placeholder="التخصص"
                  value={specialty}
                  onChange={(e) => setSpecialty(e.target.value)}
                  className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
                />
                <input
                  placeholder="رقم الجوال"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
                />
              </div>

              <div className="flex flex-wrap gap-3">
                <label className="inline-flex items-center gap-2 text-xs font-semibold">
                  <input
                    type="radio"
                    name="workerType"
                    checked={workerType === "permanent"}
                    onChange={() => setWorkerType("permanent")}
                  />
                  <span>موظف دائم (راتب محمّل)</span>
                </label>
                <label className="inline-flex items-center gap-2 text-xs font-semibold">
                  <input
                    type="radio"
                    name="workerType"
                    checked={workerType === "temporary"}
                    onChange={() => setWorkerType("temporary")}
                  />
                  <span>عمالة مؤقتة/يومية</span>
                </label>
              </div>

              {workerType === "temporary" ? (
                <div className="max-w-xs">
                  <label className="mb-1 block text-xs font-semibold text-muted-foreground">
                    الأجر اليومي الافتراضي (ر.س)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={defaultDailyRate}
                    onChange={(e) => setDefaultDailyRate(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              ) : (
                <div className="space-y-4 rounded-xl border border-border bg-muted/30 p-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-muted-foreground">
                        الراتب الشهري الأساسي (ر.س)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={baseSalary}
                        onChange={(e) => setBaseSalary(e.target.value)}
                        className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-muted-foreground">
                        الأشهر المدفوعة سنوياً
                      </label>
                      <input
                        type="number"
                        min="1"
                        step="0.5"
                        value={paidMonths}
                        onChange={(e) => setPaidMonths(e.target.value)}
                        className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-muted-foreground">
                        أشهر العمل الفعلية سنوياً
                      </label>
                      <input
                        type="number"
                        min="1"
                        step="0.5"
                        value={effectiveMonths}
                        onChange={(e) => setEffectiveMonths(e.target.value)}
                        className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-muted-foreground">
                        أيام العمل الشهرية
                      </label>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={workDays}
                        onChange={(e) => setWorkDays(e.target.value)}
                        className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold">
                      <input
                        type="checkbox"
                        checked={useBreakdown}
                        onChange={(e) => setUseBreakdown(e.target.checked)}
                      />
                      <span>تفصيل المخصصات والمصاريف الحكومية (السوق السعودي)</span>
                    </label>
                  </div>

                  {useBreakdown ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      {ALLOWANCE_FIELD_LABELS_AR.map((field) => (
                        <div key={field.key}>
                          <label className="mb-1 block text-xs text-muted-foreground">
                            {field.label}
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder={field.placeholder}
                            value={breakdown[field.key] ?? 0}
                            onChange={(e) =>
                              setBreakdown((prev) => ({
                                ...prev,
                                [field.key]: Math.max(
                                  0,
                                  Number(e.target.value) || 0
                                ),
                              }))
                            }
                            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums"
                          />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs text-muted-foreground">
                          إجمالي المصاريف الحكومية الشهرية (إقامة + تأمينات + مقابل مالي)
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={manualGovFees}
                          onChange={(e) => setManualGovFees(e.target.value)}
                          className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs text-muted-foreground">
                          إجمالي المخصصات الأخرى (سكن/نقل + طبي + نهاية خدمة)
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={manualOtherAllowances}
                          onChange={(e) =>
                            setManualOtherAllowances(e.target.value)
                          }
                          className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums"
                        />
                      </div>
                    </div>
                  )}

                  {loadedPreview ? (
                    <div className="flex flex-wrap gap-4 rounded-xl border border-primary/25 bg-primary/5 p-3 text-xs font-semibold text-foreground">
                      <span>
                        إجمالي الحزمة الشهرية:{" "}
                        <span className="tabular-nums">
                          {formatSAR(loadedPreview.monthlyGrossPackage)}
                        </span>
                      </span>
                      <span>
                        التكلفة الشهرية المحمّلة ({loadedPreview.paidMonthsPerYear}÷
                        {loadedPreview.effectiveWorkMonthsPerYear}):{" "}
                        <span className="text-primary tabular-nums dark:text-accent">
                          {formatSAR(loadedPreview.loadedMonthlyCost)}
                        </span>
                      </span>
                      <span>
                        التكلفة اليومية المحمّلة (÷{loadedPreview.workDaysPerMonth}):{" "}
                        <span className="text-emerald-700 tabular-nums dark:text-emerald-300">
                          {formatSAR(loadedPreview.loadedDailyRate)}
                        </span>
                      </span>
                    </div>
                  ) : null}
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowWorkerForm(false)}
                  className="rounded-xl border border-border px-4 py-2 text-xs font-semibold"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60"
                >
                  {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  <span>حفظ العامل</span>
                </button>
              </div>
            </form>
          ) : null}

          <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-right text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/60 text-xs font-semibold text-muted-foreground">
                    <th className="px-4 py-3">الكود / الاسم</th>
                    <th className="px-4 py-3">النوع</th>
                    <th className="px-4 py-3">التخصص</th>
                    <th className="px-4 py-3">التكلفة الشهرية المحمّلة</th>
                    <th className="px-4 py-3">السعر اليومي الفعّال</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {workers.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-4 py-8 text-center text-xs text-muted-foreground"
                      >
                        لا يوجد عمال أو موظفون مسجلون حالياً.
                      </td>
                    </tr>
                  ) : (
                    workers.map((w) => (
                      <tr key={w.id} className="hover:bg-muted/40">
                        <td className="px-4 py-3">
                          <p className="font-semibold text-foreground">
                            {w.full_name}
                          </p>
                          <p className="text-xs text-muted-foreground tabular-nums">
                            {w.worker_code}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold">
                          {w.worker_type === "permanent"
                            ? "موظف دائم"
                            : "عمالة مؤقتة"}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {w.specialty}
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          {w.worker_type === "permanent"
                            ? formatSAR(w.loaded_monthly_cost)
                            : "—"}
                        </td>
                        <td className="px-4 py-3 font-semibold text-foreground tabular-nums">
                          {formatSAR(
                            w.worker_type === "permanent"
                              ? w.loaded_daily_rate
                              : w.default_daily_rate
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB 2: Payroll Sheets */}
      {tab === "sheets" ? (
        <div className="space-y-4">
          {showSheetForm && canWrite ? (
            <form
              onSubmit={handleCreateSheet}
              className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-xs"
            >
              <h3 className="text-sm font-bold text-foreground">
                إنشاء مسودة كشف أجور (تكلفة المشروع = الإجمالي المستحق قبل السلفة)
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <input
                  required
                  placeholder="رقم الكشف (مثال: PAY-2026-W52)"
                  value={sheetNumber}
                  onChange={(e) => setSheetNumber(e.target.value)}
                  className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
                />
                <select
                  value={sheetType}
                  onChange={(e) =>
                    setSheetType(
                      e.target.value as
                        | "temporary_weekly"
                        | "permanent_allocation"
                    )
                  }
                  className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
                >
                  <option value="temporary_weekly">كشف أسبوعي مؤقت (السبت–الجمعة)</option>
                  <option value="permanent_allocation">توزيع أيام موظف دائم</option>
                </select>
                <input
                  type="date"
                  value={periodStart}
                  onChange={(e) => setPeriodStart(e.target.value)}
                  className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
                />
                <input
                  type="date"
                  value={periodEnd}
                  onChange={(e) => setPeriodEnd(e.target.value)}
                  className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
                <select
                  value={sheetWorkerId}
                  onChange={(e) => setSheetWorkerId(e.target.value)}
                  className="rounded-xl border border-border bg-background px-3 py-2 text-sm lg:col-span-2"
                >
                  <option value="">— اختر العامل/الموظف —</option>
                  {workers.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.full_name} ({w.worker_type === "permanent" ? "دائم" : "مؤقت"})
                    </option>
                  ))}
                </select>
                <select
                  disabled={
                    sheetType === "permanent_allocation" && isUnallocatedLine
                  }
                  value={sheetProjectId}
                  onChange={(e) => setSheetProjectId(e.target.value)}
                  className="rounded-xl border border-border bg-background px-3 py-2 text-sm lg:col-span-2 disabled:opacity-50"
                >
                  <option value="">— اختر المشروع —</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.project_code})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  placeholder="الأيام"
                  value={sheetDays}
                  onChange={(e) => setSheetDays(e.target.value)}
                  className="rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="إضافي"
                  value={sheetOvertime}
                  onChange={(e) => setSheetOvertime(e.target.value)}
                  className="rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums"
                />
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="خصم"
                  value={sheetDeduction}
                  onChange={(e) => setSheetDeduction(e.target.value)}
                  className="w-36 rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="سلفة (تُخصم من الصافي فقط)"
                  value={sheetAdvance}
                  onChange={(e) => setSheetAdvance(e.target.value)}
                  className="w-56 rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums"
                />
                {sheetType === "permanent_allocation" ? (
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-warning">
                    <input
                      type="checkbox"
                      checked={isUnallocatedLine}
                      onChange={(e) => setIsUnallocatedLine(e.target.checked)}
                    />
                    <span>أيام غير موزعة (تكلفة غير محمّلة / إدارية)</span>
                  </label>
                ) : null}
              </div>

              {linePreview ? (
                <div className="flex flex-wrap gap-4 rounded-xl border border-border bg-muted/40 p-3 text-xs font-semibold">
                  <span>
                    الإجمالي المستحق (تكلفة المشروع):{" "}
                    <span className="text-primary tabular-nums dark:text-accent">
                      {formatSAR(linePreview.grossEarned)}
                    </span>
                  </span>
                  <span>
                    الصافي المدفوع (بعد خصم السلفة):{" "}
                    <span className="text-emerald-700 tabular-nums dark:text-emerald-300">
                      {formatSAR(linePreview.netPayable)}
                    </span>
                  </span>
                </div>
              ) : null}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowSheetForm(false)}
                  className="rounded-xl border border-border px-4 py-2 text-xs font-semibold"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
                >
                  حفظ المسودة
                </button>
              </div>
            </form>
          ) : null}

          <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] border-collapse text-right text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/60 text-xs font-semibold text-muted-foreground">
                    <th className="px-4 py-3">رقم الكشف / النوع</th>
                    <th className="px-4 py-3">الفترة</th>
                    <th className="px-4 py-3">المشروع</th>
                    <th className="px-4 py-3">الإجمالي المستحق (التكلفة)</th>
                    <th className="px-4 py-3">السلفة</th>
                    <th className="px-4 py-3">الصافي المدفوع</th>
                    <th className="px-4 py-3">الحالة</th>
                    <th className="px-4 py-3">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {sheets.length === 0 ? (
                    <tr>
                      <td
                        colSpan={8}
                        className="px-4 py-8 text-center text-xs text-muted-foreground"
                      >
                        لا توجد كشوف أجور مسجلة حالياً.
                      </td>
                    </tr>
                  ) : (
                    sheets.map((s) => (
                      <tr key={s.id} className="hover:bg-muted/40">
                        <td className="px-4 py-3">
                          <p className="font-semibold text-foreground tabular-nums">
                            {s.sheet_number}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {s.sheet_type === "permanent_allocation"
                              ? "توزيع دائمين"
                              : "أسبوعي مؤقت"}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs tabular-nums">
                          {formatRiyadhDate(s.period_start)} ←{" "}
                          {formatRiyadhDate(s.period_end)}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {s.project_id
                            ? projectsMap.get(s.project_id)?.name ?? "—"
                            : "متعدد / غير محمّل"}
                        </td>
                        <td className="px-4 py-3 font-semibold tabular-nums">
                          {formatSAR(s.total_gross_earned)}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground tabular-nums">
                          {formatSAR(s.total_advances)}
                        </td>
                        <td className="px-4 py-3 font-semibold text-emerald-700 tabular-nums dark:text-emerald-300">
                          {formatSAR(s.total_net_payable)}
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold">
                          {s.status === "approved"
                            ? "معتمد ومُرحّل"
                            : s.status === "reversed"
                              ? "معكوس"
                              : "مسودة"}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {canWrite && s.status === "draft" ? (
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() => handleApproveSheet(s.id)}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>اعتماد وترحيل</span>
                              </button>
                            ) : null}
                            {canWrite && s.status === "approved" ? (
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() => handleReverseSheet(s.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-danger/40 px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger/10"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                <span>قيد عكسي</span>
                              </button>
                            ) : null}
                            <Link
                              href={`/print/payroll/${s.id}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-muted print:hidden"
                            >
                              <Printer className="h-3.5 w-3.5" />
                              <span>A4</span>
                            </Link>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB 3: Unallocated permanent overhead */}
      {tab === "unallocated" ? (
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
          <div className="border-b border-border bg-amber-50/60 px-4 py-3 text-xs font-medium text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
            هذه الأيام غير موزعة على أي مشروع، وتُحتسب كـ{" "}
            <strong>«تكلفة غير محمّلة (إدارية/عامة)»</strong> حتى لا تضيع من
            حسابات الشركة.
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] border-collapse text-right text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/60 text-xs font-semibold text-muted-foreground">
                  <th className="px-4 py-3">الكشف</th>
                  <th className="px-4 py-3">الموظف</th>
                  <th className="px-4 py-3">الفترة</th>
                  <th className="px-4 py-3">الأيام غير الموزعة</th>
                  <th className="px-4 py-3">السعر المثبّت</th>
                  <th className="px-4 py-3">التكلفة غير المحمّلة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {unallocatedCosts.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-8 text-center text-xs text-muted-foreground"
                    >
                      لا توجد أيام غير موزعة حالياً.
                    </td>
                  </tr>
                ) : (
                  unallocatedCosts.map((row) => (
                    <tr
                      key={`${row.sheet_id}-${row.worker_id}`}
                      className="hover:bg-muted/40"
                    >
                      <td className="px-4 py-3 font-medium tabular-nums">
                        {row.sheet_number}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold">{row.full_name}</p>
                        <p className="text-xs text-muted-foreground">
                          {row.specialty}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums">
                        {formatRiyadhDate(row.period_start)} ←{" "}
                        {formatRiyadhDate(row.period_end)}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {row.unallocated_days}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {formatSAR(row.daily_rate_snapshot)}
                      </td>
                      <td className="px-4 py-3 font-bold text-warning tabular-nums">
                        {formatSAR(row.unallocated_cost)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
