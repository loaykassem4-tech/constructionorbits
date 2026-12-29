"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  SlidersHorizontal,
  TrendingDown,
} from "lucide-react";
import { formatSAR } from "@/lib/format";
import {
  computeCashflowStressTest,
  computeWhatIfAnalysis,
  type CashflowCostInput,
  type CashflowIpcInput,
  type RiskRagStatus,
  type ScheduleRiskResult,
  type WhatIfAnalysisInput,
} from "@/lib/or-engine";

const RAG_CLASSES: Record<RiskRagStatus, string> = {
  green:
    "bg-emerald-100 text-emerald-900 ring-1 ring-inset ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30",
  amber:
    "bg-amber-100 text-amber-900 ring-1 ring-inset ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30",
  red: "bg-red-100 text-red-900 ring-1 ring-inset ring-red-300 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30",
  na: "bg-muted text-muted-foreground ring-1 ring-inset ring-border",
};

const RAG_LABELS: Record<RiskRagStatus, string> = {
  green: "آمن",
  amber: "تحذير",
  red: "خطر",
  na: "N/A",
};

export function ProjectOptimizationPanel({
  whatIfInput,
  scheduleRisk,
  cashflowInputs,
}: {
  whatIfInput: WhatIfAnalysisInput;
  scheduleRisk: ScheduleRiskResult;
  /** Strictly null for tech_office (never fetched or rendered). */
  cashflowInputs: {
    ipcs: CashflowIpcInput[];
    actualCosts: CashflowCostInput[];
  } | null;
}) {
  const [matPct, setMatPct] = useState(10);
  const [prodPct, setProdPct] = useState(20);
  const [targetMarginPct, setTargetMarginPct] = useState(12);
  const [showMethod, setShowMethod] = useState(false);

  // Cashflow controls (admin/pm/finance only)
  const [delayDays, setDelayDays] = useState(60);
  const [openingBalance, setOpeningBalance] = useState(0);
  const [safetyBufferPct, setSafetyBufferPct] = useState(10);

  const analysis = useMemo(
    () =>
      computeWhatIfAnalysis({
        ...whatIfInput,
        materialInflationPct: matPct,
        productivityDropPct: prodPct,
        targetMarginPct,
      }),
    [whatIfInput, matPct, prodPct, targetMarginPct]
  );

  const cashflow = useMemo(() => {
    if (!cashflowInputs) return null;
    return computeCashflowStressTest({
      dataDate: whatIfInput.dataDate,
      openingBalance,
      collectionDelayDays: delayDays,
      safetyBufferPct,
      ipcs: cashflowInputs.ipcs,
      actualCosts: cashflowInputs.actualCosts,
    });
  }, [cashflowInputs, whatIfInput.dataDate, openingBalance, delayDays, safetyBufferPct]);

  const maxAbsFlow = useMemo(() => {
    if (!cashflow) return 1;
    let m = 1;
    for (const row of cashflow.monthlyLedger) {
      m = Math.max(m, row.inflow, row.outflow, Math.abs(row.cumulativeBalance));
    }
    return m;
  }, [cashflow]);

  const hasIncompleteBudget = whatIfInput.unbudgetedBoqLinesCount
    ? whatIfInput.unbudgetedBoqLinesCount > 0
    : false;

  return (
    <section
      className="space-y-4"
      aria-label="محرك التحسين والمحاكاة المالية"
    >
      {/* 1. What-If Sensitivity Simulator */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <SlidersHorizontal className="mt-0.5 h-5 w-5 text-primary dark:text-accent" />
            <div>
              <h2 className="text-base font-bold text-foreground">
                محاكي الحساسية واختبار الضغط (What-If Simulator)
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                صدمات التضخم والإنتاجية تُطبّق على الأعمال المتبقية (ETC) فقط
                وبأساس صافي (غير شامل الضريبة).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setMatPct(0);
                setProdPct(0);
              }}
              className="rounded-lg border border-border bg-background px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-muted"
            >
              الأساس (0% / 0%)
            </button>
            <button
              type="button"
              onClick={() => {
                setMatPct(10);
                setProdPct(20);
              }}
              className="rounded-lg border border-border bg-background px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-muted"
            >
              +10% / -20%
            </button>
            <button
              type="button"
              onClick={() => {
                setMatPct(20);
                setProdPct(20);
              }}
              className="rounded-lg border border-border bg-background px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-muted"
            >
              +20% / -20%
            </button>
            <button
              type="button"
              onClick={() => {
                setMatPct(10);
                setProdPct(20);
                setTargetMarginPct(12);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <RotateCcw className="h-3 w-3" />
              <span>إعادة</span>
            </button>
          </div>
        </div>

        {hasIncompleteBudget ? (
          <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              تحذير: يوجد {whatIfInput.unbudgetedBoqLinesCount} بند/بنود في جدول
              الكميات بدون تكلفة ميزانية (budget_unit_cost = 0). تم تقييد الحالة
              عند &quot;تحذير&quot; بدلاً من &quot;آمن&quot; لتفادي أرقام مضللة.
            </span>
          </div>
        ) : null}

        {/* Sliders */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="space-y-1.5 rounded-xl border border-border bg-background p-3">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-foreground">تضخم أسعار المواد (%)</span>
              <input
                type="number"
                min={0}
                max={100}
                value={matPct}
                onChange={(e) => setMatPct(Math.max(0, Number(e.target.value) || 0))}
                className="w-16 rounded border border-border bg-card px-2 py-0.5 text-end text-xs tabular-nums text-foreground"
              />
            </div>
            <input
              type="range"
              min={0}
              max={50}
              step={1}
              value={Math.min(50, matPct)}
              onChange={(e) => setMatPct(Number(e.target.value))}
              className="w-full accent-primary"
            />
          </div>

          <div className="space-y-1.5 rounded-xl border border-border bg-background p-3">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-foreground">انخفاض الإنتاجية (%)</span>
              <input
                type="number"
                min={0}
                max={90}
                value={prodPct}
                onChange={(e) =>
                  setProdPct(Math.min(90, Math.max(0, Number(e.target.value) || 0)))
                }
                className="w-16 rounded border border-border bg-card px-2 py-0.5 text-end text-xs tabular-nums text-foreground"
              />
            </div>
            <input
              type="range"
              min={0}
              max={50}
              step={1}
              value={Math.min(50, prodPct)}
              onChange={(e) => setProdPct(Number(e.target.value))}
              className="w-full accent-primary"
            />
          </div>

          <div className="space-y-1.5 rounded-xl border border-border bg-background p-3">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-foreground">الهامش المستهدف (%)</span>
              <input
                type="number"
                min={0}
                max={50}
                value={targetMarginPct}
                onChange={(e) =>
                  setTargetMarginPct(Math.max(0, Number(e.target.value) || 0))
                }
                className="w-16 rounded border border-border bg-card px-2 py-0.5 text-end text-xs tabular-nums text-foreground"
              />
            </div>
            <input
              type="range"
              min={0}
              max={40}
              step={1}
              value={Math.min(40, targetMarginPct)}
              onChange={(e) => setTargetMarginPct(Number(e.target.value))}
              className="w-full accent-primary"
            />
          </div>
        </div>

        {/* Comparison Cards */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-xl border border-border bg-background p-3">
            <p className="text-[11px] text-muted-foreground">الأداء الحالي (CPI)</p>
            <div className="mt-1 flex items-center gap-2">
              <span className="text-lg font-bold tabular-nums text-foreground">
                {analysis.cpi !== null ? analysis.cpi.toFixed(2) : "—"}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${RAG_CLASSES[analysis.performanceStatus]}`}
              >
                {RAG_LABELS[analysis.performanceStatus]}
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-background p-3">
            <p className="text-[11px] text-muted-foreground">ربح الأساس (0%/0%)</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
              {hasIncompleteBudget ? "N/A" : formatSAR(analysis.baseline.profit, "—")}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-background p-3">
            <p className="text-[11px] text-muted-foreground">
              ربح السيناريو (+{matPct}% / -{prodPct}%)
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="text-lg font-bold tabular-nums text-foreground">
                {hasIncompleteBudget ? "N/A" : formatSAR(analysis.scenario.profit, "—")}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${RAG_CLASSES[analysis.scenario.scenarioStatus]}`}
              >
                {RAG_LABELS[analysis.scenario.scenarioStatus]}
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-background p-3">
            <p className="text-[11px] text-muted-foreground">
              نقطة التعادل (Break-Even)
            </p>
            <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
              {hasIncompleteBudget
                ? "N/A"
                : formatSAR(analysis.scenario.breakEvenRevenue, "—")}
            </p>
          </div>
        </div>

        {/* 3x3 Stress Matrix */}
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full border-collapse text-center text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/60 text-muted-foreground">
                <th className="px-3 py-2 text-start">تضخم المواد \\ انخفاض الإنتاجية</th>
                <th className="px-3 py-2">0%</th>
                <th className="px-3 py-2">-10%</th>
                <th className="px-3 py-2">-20%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {[0, 10, 20].map((mPct) => (
                <tr key={mPct}>
                  <td className="bg-muted/30 px-3 py-2 text-start font-semibold text-foreground">
                    +{mPct}% مواد
                  </td>
                  {[0, 10, 20].map((pPct) => {
                    const cell = analysis.stressMatrix.find(
                      (c) =>
                        c.materialInflationPct === mPct &&
                        c.productivityDropPct === pPct
                    );
                    if (!cell) return <td key={pPct} className="px-3 py-2">—</td>;
                    return (
                      <td key={pPct} className="px-3 py-2">
                        <div className="inline-flex flex-col items-center gap-0.5">
                          <span className="font-bold tabular-nums text-foreground">
                            {hasIncompleteBudget ? "N/A" : formatSAR(cell.profit, "—")}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${RAG_CLASSES[cell.scenarioStatus]}`}
                          >
                            {cell.marginPct !== null && !hasIncompleteBudget
                              ? `${cell.marginPct.toFixed(1)}%`
                              : RAG_LABELS[cell.scenarioStatus]}
                          </span>
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* How is this calculated? */}
        <div>
          <button
            type="button"
            onClick={() => setShowMethod((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline dark:text-accent"
          >
            {showMethod ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
            <span>كيف يتم الحساب؟</span>
          </button>
          {showMethod ? (
            <ul className="mt-2 space-y-1 rounded-xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
              {analysis.assumptions.map((a, idx) => (
                <li key={idx}>• {a}</li>
              ))}
              <li className="font-semibold text-foreground">
                • درجة الثقة في تفصيل ETC: {analysis.confidence === "high" ? "عالية" : "منخفضة (تقدير BAC − AC)"}
              </li>
            </ul>
          ) : null}
        </div>
      </div>

      {/* 2. Schedule Risk Card */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-warning" />
            <h2 className="text-base font-bold text-foreground">
              مخاطر الجدول الزمني (P6 Schedule Risk)
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full bg-muted px-2.5 py-1 font-semibold text-foreground">
              تاريخ البيانات: {scheduleRisk.dataDate ?? "—"}
            </span>
            {scheduleRisk.isDataDateStale ? (
              <span className="rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
                بيانات قديمة ({scheduleRisk.dataDateAgeDays} يوم)
              </span>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 text-center text-xs">
          <div className="rounded-xl border border-border bg-background p-3">
            <p className="text-muted-foreground">أنشطة حرجة</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-danger">
              {scheduleRisk.criticalCount}
            </p>
          </div>
          <div className="rounded-xl border border-border bg-background p-3">
            <p className="text-muted-foreground">شبه حرجة</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-warning">
              {scheduleRisk.nearCriticalCount}
            </p>
          </div>
          <div className="rounded-xl border border-border bg-background p-3">
            <p className="text-muted-foreground">متأخرة</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-foreground">
              {scheduleRisk.delayedCount}
            </p>
          </div>
        </div>

        {scheduleRisk.topPriorityActivities.length > 0 ? (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full border-collapse text-start text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/60 text-muted-foreground">
                  <th className="px-3 py-2">الكود</th>
                  <th className="px-3 py-2">النشاط</th>
                  <th className="px-3 py-2 text-center">الفائض TF (يوم)</th>
                  <th className="px-3 py-2">النهاية المخططة</th>
                  <th className="px-3 py-2">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {scheduleRisk.topPriorityActivities.map((act) => (
                  <tr key={act.p6TaskId}>
                    <td className="px-3 py-2 font-semibold tabular-nums">
                      {act.taskCode}
                    </td>
                    <td className="px-3 py-2">{act.taskName}</td>
                    <td className="px-3 py-2 text-center tabular-nums">
                      {act.totalFloatWorkDays ?? "—"}
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {act.plannedFinish ?? "—"}
                    </td>
                    <td className="px-3 py-2">
                      {act.isDelayed ? (
                        <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-900 dark:bg-red-500/20 dark:text-red-200">
                          متأخر
                        </span>
                      ) : act.isCritical ? (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
                          حرج
                        </span>
                      ) : (
                        <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                          قريب من الحرج
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            لا توجد أنشطة من ملف Primavera P6 (.xer) نشط لهذا المشروع حالياً.
          </p>
        )}
      </div>

      {/* 3. Cashflow Stress-Test Card — strictly admin/pm/finance ONLY */}
      {cashflow !== null ? (
        <div className="rounded-2xl border border-border bg-card p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <TrendingDown className="h-5 w-5 text-primary dark:text-accent" />
              <div>
                <h2 className="text-base font-bold text-foreground">
                  اختبار ضغط التدفق النقدي (Cashflow Stress-Test)
                </h2>
                <p className="text-xs text-muted-foreground">
                  إجمالي شامل الضريبة (Gross) — خاص بالأدوار المالية والإدارة فقط.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-foreground">
                فترة تأخير التحصيل (يوم)
              </span>
              <input
                type="number"
                min={0}
                max={365}
                value={delayDays}
                onChange={(e) => setDelayDays(Math.max(0, Number(e.target.value) || 0))}
                className="w-full rounded-xl border border-border bg-background px-3 py-1.5 text-xs tabular-nums text-foreground"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-foreground">
                الرصيد الافتتاحي (ر.س)
              </span>
              <input
                type="number"
                value={openingBalance}
                onChange={(e) => setOpeningBalance(Number(e.target.value) || 0)}
                className="w-full rounded-xl border border-border bg-background px-3 py-1.5 text-xs tabular-nums text-foreground"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-foreground">
                هامش أمان السيولة (%)
              </span>
              <input
                type="number"
                min={0}
                max={100}
                value={safetyBufferPct}
                onChange={(e) =>
                  setSafetyBufferPct(Math.max(0, Number(e.target.value) || 0))
                }
                className="w-full rounded-xl border border-border bg-background px-3 py-1.5 text-xs tabular-nums text-foreground"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-center text-xs">
            <div className="rounded-xl border border-border bg-background p-3">
              <p className="text-muted-foreground">ذروة العجز النقدي</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-danger">
                {formatSAR(cashflow.peakDeficit, "0")}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-background p-3">
              <p className="text-muted-foreground">شهر ذروة العجز</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
                {cashflow.peakDeficitMonth ?? "—"}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-background p-3">
              <p className="text-muted-foreground">التمويل / السيولة المطلوبة</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-primary dark:text-accent">
                {formatSAR(cashflow.requiredBuffer, "0")}
              </p>
            </div>
          </div>

          {cashflow.monthlyLedger.length > 0 ? (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full border-collapse text-start text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/60 text-muted-foreground">
                    <th className="px-3 py-2">الشهر</th>
                    <th className="px-3 py-2 text-end">الوارد</th>
                    <th className="px-3 py-2 text-end">المنصرف</th>
                    <th className="px-3 py-2 text-end">التراكمي</th>
                    <th className="w-40 px-3 py-2">مؤشر السيولة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {cashflow.monthlyLedger.map((m) => (
                    <tr key={m.month}>
                      <td className="px-3 py-2 font-semibold tabular-nums">
                        {m.month}
                      </td>
                      <td className="px-3 py-2 text-end tabular-nums text-success">
                        {formatSAR(m.inflow, "0")}
                      </td>
                      <td className="px-3 py-2 text-end tabular-nums text-danger">
                        {formatSAR(m.outflow, "0")}
                      </td>
                      <td
                        className={`px-3 py-2 text-end font-bold tabular-nums ${
                          m.cumulativeBalance < 0 ? "text-danger" : "text-foreground"
                        }`}
                      >
                        {formatSAR(m.cumulativeBalance, "0")}
                      </td>
                      <td className="px-3 py-2">
                        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className={`h-full ${
                              m.cumulativeBalance < 0 ? "bg-danger" : "bg-success"
                            }`}
                            style={{
                              width: `${Math.min(
                                100,
                                Math.round((Math.abs(m.cumulativeBalance) / maxAbsFlow) * 100)
                              )}%`,
                            }}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              لا توجد مستخلصات أو تكاليف فعلية مسجلة لبناء التدفق النقدي بعد.
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
}
