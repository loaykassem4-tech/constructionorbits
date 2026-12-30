"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertOctagon,
  AlertTriangle,
  BookmarkCheck,
  CalendarRange,
  CheckCircle2,
  GitCompare,
  Loader2,
  Plus,
  Printer,
  Search,
  X,
} from "lucide-react";
import {
  saveScheduleBaselineAction,
  selectComparisonBaselineAction,
} from "@/app/(dashboard)/projects/[id]/activities/baseline-actions";
import { useLanguage } from "@/components/LanguageProvider";
import {
  compareScheduleWithBaseline,
  computeThreeWeekLookAhead,
  type BaselineMatchedActivity,
  type ScheduleActivitySnapshot,
  type ScheduleBaselineActivityRecord,
  type ScheduleBaselineRecord,
} from "@/lib/schedule-lookahead-baseline";

function formatVarianceBadge(days: number | null, isEn: boolean) {
  if (days === null) {
    return (
      <span className="inline-flex rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
        —
      </span>
    );
  }
  if (days > 0) {
    return (
      <span className="inline-flex rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-bold text-red-800 ring-1 ring-inset ring-red-200 tabular-nums dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30">
        +{days} {isEn ? "d delay" : "يوم تأخير"}
      </span>
    );
  }
  if (days < 0) {
    return (
      <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800 ring-1 ring-inset ring-emerald-200 tabular-nums dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30">
        {days} {isEn ? "d ahead" : "يوم متقدم"}
      </span>
    );
  }
  return (
    <span className="inline-flex rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800 ring-1 ring-inset ring-sky-200 tabular-nums dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30">
      0 {isEn ? "d on time" : "يوم في الموعد"}
    </span>
  );
}

export function ScheduleLookAheadAndBaselinePanel({
  projectId,
  todayIso,
  sourceType,
  sourceId,
  dataDate,
  currentActivities,
  baselines,
  comparisonBaseline,
  comparisonActivities,
  canManageBaselines,
  schemaMissing,
}: {
  projectId: string;
  todayIso: string;
  sourceType: "p6" | "generated" | null;
  sourceId: string | null;
  dataDate: string | null;
  currentActivities: ScheduleActivitySnapshot[];
  baselines: ScheduleBaselineRecord[];
  comparisonBaseline: ScheduleBaselineRecord | null;
  comparisonActivities: ScheduleBaselineActivityRecord[];
  canManageBaselines: boolean;
  schemaMissing: boolean;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [isPending, startTransition] = useTransition();

  const [activeTab, setActiveTab] = useState<"lookahead" | "baseline">(
    "lookahead"
  );
  const [search, setSearch] = useState("");
  const [criticalOnly, setCriticalOnly] = useState(false);
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  // Save baseline modal
  const [saveOpen, setSaveOpen] = useState(false);
  const [baselineName, setBaselineName] = useState("");
  const [baselineNotes, setBaselineNotes] = useState("");
  const [setAsComparison, setSetAsComparison] = useState(true);

  // Variance detail drawer
  const [selectedMatch, setSelectedMatch] =
    useState<BaselineMatchedActivity | null>(null);

  const lookAhead = useMemo(
    () => computeThreeWeekLookAhead(currentActivities, todayIso),
    [currentActivities, todayIso]
  );

  const comparison = useMemo(() => {
    if (!comparisonBaseline) return null;
    return compareScheduleWithBaseline(currentActivities, comparisonActivities);
  }, [comparisonBaseline, currentActivities, comparisonActivities]);

  const filterList = <T extends { activityCode: string; taskName: string; wbsLabel: string | null; isCritical: boolean }>(
    items: T[]
  ): T[] => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (criticalOnly && !item.isCritical) return false;
      if (!q) return true;
      return (
        item.activityCode.toLowerCase().includes(q) ||
        item.taskName.toLowerCase().includes(q) ||
        (item.wbsLabel ?? "").toLowerCase().includes(q)
      );
    });
  };

  const filteredOverdue = useMemo(
    () => filterList(lookAhead.overdueActivities),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lookAhead.overdueActivities, search, criticalOnly]
  );

  const filteredWindow = useMemo(
    () => filterList(lookAhead.windowActivities),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lookAhead.windowActivities, search, criticalOnly]
  );

  const filteredMatched = useMemo(
    () => (comparison ? filterList(comparison.matched) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [comparison, search, criticalOnly]
  );

  const handleSaveBaseline = (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceType || !sourceId) return;
    setNotice(null);
    startTransition(async () => {
      const res = await saveScheduleBaselineAction({
        projectId,
        baselineName,
        sourceType,
        sourceId,
        dataDate,
        setAsComparison,
        notes: baselineNotes,
        activities: currentActivities.map((a, idx) => ({
          activityCode: a.activityCode,
          taskName: a.taskName,
          wbsLabel: a.wbsLabel,
          startDate: a.startDate,
          finishDate: a.finishDate,
          durationDays: a.durationDays,
          isMilestone: a.isMilestone,
          isCritical: a.isCritical,
          sortOrder: idx + 1,
        })),
      });
      setNotice({ tone: res.ok ? "success" : "error", message: res.message });
      if (res.ok) {
        setSaveOpen(false);
        setBaselineName("");
        setBaselineNotes("");
        router.refresh();
      }
    });
  };

  const handleSelectComparison = (baselineId: string) => {
    setNotice(null);
    startTransition(async () => {
      const res = await selectComparisonBaselineAction({
        projectId,
        baselineId,
      });
      setNotice({ tone: res.ok ? "success" : "error", message: res.message });
      if (res.ok) {
        router.refresh();
      }
    });
  };

  if (currentActivities.length === 0) {
    return null;
  }

  return (
    <section className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-xs">
      {/* Header & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab("lookahead")}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
              activeTab === "lookahead"
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:text-foreground"
            }`}
          >
            <CalendarRange className="h-4 w-4" />
            <span>
              {isEn ? "3-Week Look-Ahead" : "النظرة المستقبلية (3 أسابيع)"} (
              {lookAhead.totalActionableCount})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("baseline")}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
              activeTab === "baseline"
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:text-foreground"
            }`}
          >
            <GitCompare className="h-4 w-4" />
            <span>
              {isEn ? "Baseline & Variance" : "خط الأساس والانحراف الزمني"} (
              {baselines.length})
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeTab === "lookahead" ? (
            <Link
              href={`/print/schedule/${projectId}?view=lookahead`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>{isEn ? "Print Look-Ahead A4" : "طباعة النظرة المستقبلية A4"}</span>
            </Link>
          ) : canManageBaselines && !schemaMissing && sourceType && sourceId ? (
            <button
              type="button"
              onClick={() => setSaveOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isEn ? "Save Immutable Baseline" : "حفظ خط أساس جديد"}</span>
            </button>
          ) : null}
        </div>
      </div>

      {notice ? (
        <div
          role="alert"
          className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
            notice.tone === "success"
              ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
              : "border-red-300 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
          }`}
        >
          {notice.tone === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{notice.message}</span>
        </div>
      ) : null}

      {/* Shared search & critical filter */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute start-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              isEn
                ? "Filter by activity code, name, or WBS..."
                : "تصفية برمز النشاط أو الاسم أو WBS..."
            }
            className="w-full rounded-xl border border-border bg-background py-2 pe-3 ps-9 text-xs text-foreground"
          />
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
          <input
            type="checkbox"
            checked={criticalOnly}
            onChange={(e) => setCriticalOnly(e.target.checked)}
          />
          <span>{isEn ? "Critical Path Only" : "المسار الحرج فقط"}</span>
        </label>
      </div>

      {/* TAB 1: 3-WEEK LOOK-AHEAD */}
      {activeTab === "lookahead" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-xs">
            <span className="font-semibold text-foreground">
              {isEn ? "Look-Ahead Window (21 days, Asia/Riyadh):" : "نافذة 3 أسابيع (21 يوماً، بتوقيت الرياض):"}
            </span>
            <span className="font-bold text-primary tabular-nums dark:text-accent">
              {lookAhead.windowStartIso} → {lookAhead.windowEndIso}
            </span>
          </div>

          {/* Overdue Unfinished Section (flagged separately) */}
          {filteredOverdue.length > 0 ? (
            <div className="space-y-2 rounded-xl border border-red-300/80 bg-red-50/60 p-3.5 dark:border-red-500/30 dark:bg-red-500/10">
              <div className="flex items-center gap-2 text-xs font-bold text-red-900 dark:text-red-200">
                <AlertOctagon className="h-4 w-4 shrink-0" />
                <span>
                  {isEn
                    ? `Overdue Unfinished Activities (${filteredOverdue.length})`
                    : `أنشطة متأخرة وغير مكتملة (${filteredOverdue.length})`}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-red-200 text-red-900/80 dark:border-red-500/30 dark:text-red-200/80">
                      <th className="px-2 py-1.5 text-start font-semibold">
                        {isEn ? "Code" : "الرمز"}
                      </th>
                      <th className="px-2 py-1.5 text-start font-semibold">
                        {isEn ? "Activity" : "النشاط"}
                      </th>
                      <th className="px-2 py-1.5 text-start font-semibold">
                        WBS
                      </th>
                      <th className="px-2 py-1.5 text-center font-semibold">
                        {isEn ? "Finish" : "النهاية"}
                      </th>
                      <th className="px-2 py-1.5 text-end font-semibold">
                        {isEn ? "Overdue" : "التأخير"}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredOverdue.map((act) => (
                      <tr
                        key={`ov-${act.activityCode}`}
                        className="border-b border-red-200/60 last:border-b-0 dark:border-red-500/20"
                      >
                        <td className="px-2 py-1.5 font-mono font-bold">
                          {act.activityCode}
                        </td>
                        <td className="px-2 py-1.5 font-medium">
                          {act.taskName}
                        </td>
                        <td className="px-2 py-1.5 text-muted-foreground">
                          {act.wbsLabel ?? "—"}
                        </td>
                        <td className="px-2 py-1.5 text-center tabular-nums">
                          {act.finishDate ?? "—"}
                        </td>
                        <td className="px-2 py-1.5 text-end font-bold text-red-800 tabular-nums dark:text-red-200">
                          +{act.overdueDays} {isEn ? "d" : "يوم"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {/* 21-Day Window Activities */}
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[720px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                  <th className="px-3 py-2 text-start font-semibold">
                    {isEn ? "Code" : "الرمز"}
                  </th>
                  <th className="px-3 py-2 text-start font-semibold">
                    {isEn ? "Activity" : "النشاط"}
                  </th>
                  <th className="px-3 py-2 text-start font-semibold">WBS</th>
                  <th className="px-3 py-2 text-center font-semibold">
                    {isEn ? "Start" : "البداية"}
                  </th>
                  <th className="px-3 py-2 text-center font-semibold">
                    {isEn ? "Finish" : "النهاية"}
                  </th>
                  <th className="px-3 py-2 text-center font-semibold">
                    {isEn ? "Critical" : "حرج"}
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredWindow.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-3 py-6 text-center text-muted-foreground"
                    >
                      {isEn
                        ? "No activities overlap the next 21 days."
                        : "لا توجد أنشطة متداخلة مع نافذة الـ 21 يوماً القادمة."}
                    </td>
                  </tr>
                ) : (
                  filteredWindow.map((act) => (
                    <tr
                      key={`win-${act.activityCode}`}
                      className="border-b border-border/60 last:border-b-0"
                    >
                      <td className="px-3 py-2 font-mono font-bold">
                        {act.activityCode}
                      </td>
                      <td className="px-3 py-2 font-medium">{act.taskName}</td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {act.wbsLabel ?? "—"}
                      </td>
                      <td className="px-3 py-2 text-center tabular-nums">
                        {act.startDate ?? "—"}
                      </td>
                      <td className="px-3 py-2 text-center tabular-nums">
                        {act.finishDate ?? "—"}
                      </td>
                      <td className="px-3 py-2 text-center">
                        {act.isCritical ? (
                          <span className="inline-flex rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-800 dark:bg-red-500/15 dark:text-red-200">
                            {isEn ? "Critical" : "حرج"}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* TAB 2: SCHEDULE BASELINE & VARIANCE */
        <div className="space-y-4">
          {schemaMissing ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {isEn
                  ? "Migration 000022 (schedule_baselines) is not applied yet."
                  : "لم يتم تطبيق الترحيل 000022 (خطوط أساس الجدول الزمني) بعد."}
              </span>
            </div>
          ) : baselines.length === 0 ? (
            <div className="rounded-xl border border-border bg-muted/20 p-6 text-center text-xs text-muted-foreground">
              {isEn
                ? "No schedule baselines saved for this project yet."
                : "لم يتم حفظ أي خط أساس للجدول الزمني لهذا المشروع بعد."}
            </div>
          ) : (
            <>
              {/* Baseline Selector */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 p-3 text-xs">
                <div className="flex items-center gap-2">
                  <BookmarkCheck className="h-4 w-4 text-primary dark:text-accent" />
                  <span className="font-bold">
                    {isEn ? "Comparison Baseline:" : "خط الأساس المعتمد للمقارنة:"}
                  </span>
                </div>
                {canManageBaselines ? (
                  <select
                    disabled={isPending}
                    value={comparisonBaseline?.id ?? ""}
                    onChange={(e) => {
                      if (e.target.value) handleSelectComparison(e.target.value);
                    }}
                    className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold"
                  >
                    <option value="">
                      {isEn ? "— Select Baseline —" : "— اختر خط أساس —"}
                    </option>
                    {baselines.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.baseline_name} ({b.activity_count}{" "}
                        {isEn ? "acts" : "نشاط"}
                        {b.data_date ? ` • DD ${b.data_date}` : ""})
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="font-semibold">
                    {comparisonBaseline?.baseline_name ?? "—"}
                  </span>
                )}
              </div>

              {comparison ? (
                <>
                  {/* Duplicate task_code warning */}
                  {comparison.duplicateCurrentCodes.length > 0 ? (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        {isEn
                          ? `Duplicate activity codes detected in active schedule (${comparison.duplicateCurrentCodes.join(", ")}). First occurrence used for comparison.`
                          : `تم رصد رموز أنشطة مكررة في الجدول النشط (${comparison.duplicateCurrentCodes.join("، ")}). تم استخدام أول ظهور للمقارنة.`}
                      </span>
                    </div>
                  ) : null}

                  {/* Summary KPIs */}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                    <div className="rounded-xl border border-border bg-background p-3">
                      <p className="text-[10px] text-muted-foreground">
                        {isEn ? "Matched" : "مطابق"}
                      </p>
                      <p className="mt-0.5 text-base font-bold tabular-nums">
                        {comparison.summary.matchedCount}
                      </p>
                    </div>
                    <div className="rounded-xl border border-border bg-background p-3">
                      <p className="text-[10px] text-muted-foreground">
                        {isEn ? "Delayed (> 0d)" : "متأخر (> 0 يوم)"}
                      </p>
                      <p className="mt-0.5 text-base font-bold text-red-700 tabular-nums dark:text-red-300">
                        {comparison.summary.delayedCount}
                      </p>
                    </div>
                    <div className="rounded-xl border border-border bg-background p-3">
                      <p className="text-[10px] text-muted-foreground">
                        {isEn ? "Ahead / On Time" : "متقدم / في الموعد"}
                      </p>
                      <p className="mt-0.5 text-base font-bold text-emerald-700 tabular-nums dark:text-emerald-300">
                        {comparison.summary.aheadCount + comparison.summary.onTimeCount}
                      </p>
                    </div>
                    <div className="rounded-xl border border-border bg-background p-3">
                      <p className="text-[10px] text-muted-foreground">
                        {isEn ? "Added" : "مضاف"}
                      </p>
                      <p className="mt-0.5 text-base font-bold text-sky-700 tabular-nums dark:text-sky-300">
                        {comparison.summary.addedCount}
                      </p>
                    </div>
                    <div className="rounded-xl border border-border bg-background p-3">
                      <p className="text-[10px] text-muted-foreground">
                        {isEn ? "Removed" : "محذوف"}
                      </p>
                      <p className="mt-0.5 text-base font-bold text-amber-700 tabular-nums dark:text-amber-300">
                        {comparison.summary.removedCount}
                      </p>
                    </div>
                  </div>

                  {/* Variance Table (click row to open detail drawer) */}
                  <div className="overflow-x-auto rounded-xl border border-border">
                    <table className="w-full min-w-[760px] border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                          <th className="px-3 py-2 text-start font-semibold">
                            {isEn ? "Code" : "الرمز"}
                          </th>
                          <th className="px-3 py-2 text-start font-semibold">
                            {isEn ? "Activity" : "النشاط"}
                          </th>
                          <th className="px-3 py-2 text-center font-semibold">
                            {isEn ? "Baseline Finish" : "نهاية خط الأساس"}
                          </th>
                          <th className="px-3 py-2 text-center font-semibold">
                            {isEn ? "Current Finish" : "النهاية الحالية"}
                          </th>
                          <th className="px-3 py-2 text-end font-semibold">
                            {isEn ? "Finish Variance" : "انحراف النهاية"}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredMatched.slice(0, 150).map((m) => (
                          <tr
                            key={m.normalizedCode}
                            onClick={() => setSelectedMatch(m)}
                            className="cursor-pointer border-b border-border/60 transition-colors hover:bg-muted/40 last:border-b-0"
                          >
                            <td className="px-3 py-2 font-mono font-bold">
                              {m.activityCode}
                            </td>
                            <td className="px-3 py-2 font-medium">
                              {m.taskName}
                            </td>
                            <td className="px-3 py-2 text-center tabular-nums">
                              {m.baselineFinish ?? "—"}
                            </td>
                            <td className="px-3 py-2 text-center tabular-nums">
                              {m.currentFinish ?? "—"}
                            </td>
                            <td className="px-3 py-2 text-end">
                              {formatVarianceBadge(m.finishVarianceDays, isEn)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Added & Removed Activities Explicit Lists */}
                  {comparison.addedActivities.length > 0 ||
                  comparison.removedActivities.length > 0 ? (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div className="rounded-xl border border-sky-300/60 bg-sky-50/40 p-3 dark:border-sky-500/30 dark:bg-sky-500/10">
                        <h3 className="text-xs font-bold text-sky-900 dark:text-sky-200">
                          {isEn
                            ? `Added Activities (${comparison.addedActivities.length})`
                            : `الأنشطة المضافة (${comparison.addedActivities.length})`}
                        </h3>
                        {comparison.addedActivities.length === 0 ? (
                          <p className="mt-1 text-[11px] text-muted-foreground">—</p>
                        ) : (
                          <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-[11px]">
                            {comparison.addedActivities.map((a) => (
                              <li key={a.activityCode} className="truncate">
                                <span className="font-mono font-bold">
                                  {a.activityCode}
                                </span>{" "}
                                — {a.taskName}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div className="rounded-xl border border-amber-300/60 bg-amber-50/40 p-3 dark:border-amber-500/30 dark:bg-amber-500/10">
                        <h3 className="text-xs font-bold text-amber-900 dark:text-amber-200">
                          {isEn
                            ? `Removed Activities (${comparison.removedActivities.length})`
                            : `الأنشطة المحذوفة (${comparison.removedActivities.length})`}
                        </h3>
                        {comparison.removedActivities.length === 0 ? (
                          <p className="mt-1 text-[11px] text-muted-foreground">—</p>
                        ) : (
                          <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-[11px]">
                            {comparison.removedActivities.map((r) => (
                              <li key={r.id} className="truncate">
                                <span className="font-mono font-bold">
                                  {r.activity_code}
                                </span>{" "}
                                — {r.task_name}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  ) : null}
                </>
              ) : null}
            </>
          )}
        </div>
      )}

      {/* Variance Detail Drawer */}
      {selectedMatch ? (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
          <div className="h-full w-full max-w-md overflow-y-auto border-s border-border bg-card p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-2 border-b border-border pb-3">
              <div>
                <p className="font-mono text-xs font-bold text-primary dark:text-accent">
                  {selectedMatch.activityCode}
                </p>
                <h3 className="mt-0.5 text-base font-bold text-foreground">
                  {selectedMatch.taskName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMatch(null)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="flex items-center justify-between rounded-xl border border-border bg-muted/30 p-3">
                <span className="font-semibold text-muted-foreground">
                  {isEn ? "Finish Variance" : "انحراف تاريخ النهاية"}
                </span>
                {formatVarianceBadge(selectedMatch.finishVarianceDays, isEn)}
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-xl border border-border p-3">
                <div>
                  <p className="text-[10px] text-muted-foreground">
                    {isEn ? "Baseline Start" : "بداية خط الأساس"}
                  </p>
                  <p className="mt-0.5 font-bold tabular-nums">
                    {selectedMatch.baselineStart ?? "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-muted-foreground">
                    {isEn ? "Current Start" : "البداية الحالية"}
                  </p>
                  <p className="mt-0.5 font-bold tabular-nums">
                    {selectedMatch.currentStart ?? "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-muted-foreground">
                    {isEn ? "Baseline Finish" : "نهاية خط الأساس"}
                  </p>
                  <p className="mt-0.5 font-bold tabular-nums">
                    {selectedMatch.baselineFinish ?? "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-muted-foreground">
                    {isEn ? "Current Finish" : "النهاية الحالية"}
                  </p>
                  <p className="mt-0.5 font-bold tabular-nums">
                    {selectedMatch.currentFinish ?? "—"}
                  </p>
                </div>
              </div>

              <p className="text-[11px] text-muted-foreground">
                {isEn
                  ? "Formula: Finish Variance = Current Finish − Baseline Finish (calendar days; positive = delay)."
                  : "المعادلة: انحراف النهاية = النهاية الحالية − نهاية خط الأساس (أيام تقويمية؛ الموجب = تأخير)."}
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {/* Modal: Save Immutable Baseline */}
      {saveOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="text-base font-bold text-foreground">
                {isEn ? "Save Immutable Baseline" : "حفظ خط أساس غير قابل للتعديل"}
              </h3>
              <button
                type="button"
                onClick={() => setSaveOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveBaseline} className="mt-4 space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Baseline Name *" : "اسم خط الأساس *"}
                </label>
                <input
                  type="text"
                  required
                  value={baselineName}
                  onChange={(e) => setBaselineName(e.target.value)}
                  placeholder={isEn ? "e.g. Approved Baseline Rev 00" : "مثال: خط الأساس المعتمد Rev 00"}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Notes" : "ملاحظات"}
                </label>
                <textarea
                  rows={2}
                  value={baselineNotes}
                  onChange={(e) => setBaselineNotes(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>
              <label className="flex items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={setAsComparison}
                  onChange={(e) => setSetAsComparison(e.target.checked)}
                />
                <span>
                  {isEn
                    ? "Set as active comparison baseline"
                    : "تعيين كخط الأساس المعتمد للمقارنة"}
                </span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSaveOpen(false)}
                  className="rounded-xl border border-border px-4 py-2 font-semibold hover:bg-muted"
                >
                  {isEn ? "Cancel" : "إلغاء"}
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                >
                  {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  <span>{isEn ? "Save Snapshot" : "حفظ اللقطة"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}
