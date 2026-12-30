"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Diamond,
  Filter,
  GanttChartSquare,
  Info,
  Search,
  X,
} from "lucide-react";
import { useLanguage } from "@/components/LanguageProvider";
import {
  buildTimelineTicks,
  computeInProgressSegments,
  computeTimeDomain,
  dateToX,
  filterGanttRows,
  spanToBarGeometry,
  translateScheduleWarning,
  translateVarianceCause,
  type GanttZoom,
  type P6CpmGanttPayload,
  type P6CpmGanttRow,
} from "@/lib/gantt-utils";

const ROW_HEIGHT = 38;
const VIEWPORT_HEIGHT = 480;
const OVERSCAN = 10;
const LABEL_COL_WIDTH = 260;

function formatLag(lagHours: number | null): string {
  if (lagHours === null || lagHours === 0) return "";
  return `${lagHours > 0 ? "+" : ""}${lagHours}h`;
}

function formatFloat(days: number | null, isAr: boolean): string {
  if (days === null) return "—";
  return isAr ? `${days} يوم` : `${days}d`;
}

function formatStatus(statusCode: string, isAr: boolean): string {
  switch (statusCode) {
    case "TK_Complete":
      return isAr ? "مكتمل" : "Completed";
    case "TK_Active":
      return isAr ? "قيد التنفيذ" : "In Progress";
    case "TK_NotStart":
      return isAr ? "لم يبدأ" : "Not Started";
    default:
      return statusCode || "—";
  }
}

function formatTaskType(taskType: string, isAr: boolean): string {
  switch (taskType) {
    case "TT_Mile":
      return isAr ? "معلم بداية" : "Start Milestone";
    case "TT_FinMile":
      return isAr ? "معلم نهاية" : "Finish Milestone";
    case "TT_LOE":
      return isAr ? "مستوى جهد (LOE)" : "Level of Effort";
    case "TT_WBS":
      return isAr ? "ملخص WBS" : "WBS Summary";
    case "TT_Rsrc":
      return isAr ? "معتمد على الموارد" : "Resource Dependent";
    default:
      return isAr ? "نشاط عادي" : "Task Dependent";
  }
}

export function P6CpmGanttPanel({
  payload,
}: {
  payload: P6CpmGanttPayload;
}) {
  const { locale, isRtl } = useLanguage();
  const isAr = locale === "ar";

  const [zoom, setZoom] = useState<GanttZoom>("month");
  const [wbsId, setWbsId] = useState<string>("all");
  const [discipline, setDiscipline] = useState<string>("all");
  const [search, setSearch] = useState<string>("");
  const [criticalOnly, setCriticalOnly] = useState<boolean>(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [warningsOpen, setWarningsOpen] = useState<boolean>(false);
  const [showAllWarnings, setShowAllWarnings] = useState<boolean>(false);
  const [scrollTop, setScrollTop] = useState<number>(0);

  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Close drawer on Escape
  useEffect(() => {
    if (!selectedId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId]);

  const rows = useMemo(
    () => (payload.status === "ready" ? payload.rows : []),
    [payload]
  );

  const rowById = useMemo(() => {
    const map = new Map<string, P6CpmGanttRow>();
    for (const r of rows) map.set(r.id, r);
    return map;
  }, [rows]);

  const filteredRows = useMemo(
    () =>
      filterGanttRows(rows, {
        wbsId,
        search,
        discipline,
        criticalOnly,
      }),
    [rows, wbsId, search, discipline, criticalOnly]
  );

  const domain = useMemo(() => {
    if (payload.status !== "ready") return null;
    return computeTimeDomain({
      rows: filteredRows.length > 0 ? filteredRows : rows,
      dataDate: payload.dataDate,
      todayIso: payload.todayIso,
      zoom,
    });
  }, [payload, filteredRows, rows, zoom]);

  const ticks = useMemo(() => {
    if (!domain) return { major: [], minor: [] };
    return buildTimelineTicks(domain, zoom, locale);
  }, [domain, zoom, locale]);

  // Virtualization window
  const totalHeight = filteredRows.length * ROW_HEIGHT;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const visibleCount = Math.ceil(VIEWPORT_HEIGHT / ROW_HEIGHT) + OVERSCAN * 2;
  const endIndex = Math.min(filteredRows.length, startIndex + visibleCount);
  const visibleRows = filteredRows.slice(startIndex, endIndex);

  const selectedRow = selectedId ? rowById.get(selectedId) ?? null : null;

  // Blocked / empty / error states (never render a blank chart)
  if (payload.status !== "ready") {
    const isError =
      payload.status === "missing_data_date" ||
      payload.status === "error" ||
      payload.status === "forbidden";
    return (
      <section
        aria-label={isAr ? "مخطط جانت والمسار الحرج (CPM)" : "Gantt & Critical Path (CPM)"}
        className="rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6"
      >
        <div className="flex items-start gap-3">
          {isError ? (
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
          ) : (
            <GanttChartSquare className="mt-0.5 h-5 w-5 shrink-0 text-primary dark:text-accent" />
          )}
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-foreground">
              {isAr
                ? "مخطط جانت والمسار الحرج (CPM — للعرض فقط)"
                : "Read-only Gantt & Critical Path (CPM)"}
            </h2>
            <p className="text-sm text-muted-foreground">
              {isAr ? payload.messageAr : payload.messageEn}
            </p>
          </div>
        </div>
      </section>
    );
  }

  const dataDateX = domain
    ? dateToX(payload.dataDate, domain.startIso, zoom)
    : 0;
  const todayX = domain ? dateToX(payload.todayIso, domain.startIso, zoom) : -1;
  const showTodayLine =
    domain !== null && todayX >= 0 && todayX <= domain.totalWidthPx;

  const warningCount = payload.warnings.length;
  const displayedWarnings = showAllWarnings
    ? payload.warnings
    : payload.warnings.slice(0, 25);

  const allBlockedByCycle =
    payload.rows.length > 0 &&
    payload.summary.cycleAffected === payload.rows.length;

  return (
    <section
      aria-label={isAr ? "مخطط جانت والمسار الحرج (CPM)" : "Gantt & Critical Path (CPM)"}
      className="space-y-4 rounded-2xl border border-border bg-card p-4 shadow-xs sm:p-6"
    >
      {/* Header & Data Date Banner */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <GanttChartSquare className="h-5 w-5 text-primary dark:text-accent" />
            <h2 className="text-lg font-bold tracking-tight text-foreground">
              {isAr
                ? "مخطط جانت والمسار الحرج (CPM — للعرض فقط)"
                : "Read-only Gantt & Critical Path (CPM)"}
            </h2>
            <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
              {payload.batch.projShortName}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            {isAr ? "أحدث دفعة مستوردة:" : "Latest active batch:"}{" "}
            <span className="font-medium text-foreground">
              {payload.batch.fileName}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 font-semibold text-indigo-700 dark:text-indigo-300">
            <Calendar className="h-3.5 w-3.5" />
            <span>{isAr ? "تاريخ البيانات:" : "Data Date:"}</span>
            <span dir="ltr">{payload.dataDate}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 font-medium text-sky-700 dark:text-sky-300">
            <span>{isAr ? "اليوم (الرياض):" : "Today (Riyadh):"}</span>
            <span dir="ltr">{payload.todayIso}</span>
          </span>
          {payload.mustFinishBy ? (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted px-2.5 py-1 font-medium text-foreground">
              <span>{isAr ? "تاريخ الإنجاز الإلزامي:" : "Must Finish By:"}</span>
              <span dir="ltr">{payload.mustFinishBy}</span>
            </span>
          ) : null}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <div className="rounded-xl border border-border bg-muted/40 px-3 py-2">
          <p className="text-[11px] text-muted-foreground">
            {isAr ? "إجمالي الأنشطة" : "Total Activities"}
          </p>
          <p className="text-base font-bold text-foreground">
            {payload.summary.total}
          </p>
        </div>
        <div className="rounded-xl border border-red-500/30 bg-red-500/5 px-3 py-2">
          <p className="text-[11px] text-red-700 dark:text-red-300">
            {isAr ? "المسار الحرج (TF ≤ 0)" : "Critical (TF ≤ 0)"}
          </p>
          <p className="text-base font-bold text-red-700 dark:text-red-300">
            {payload.summary.critical}
          </p>
        </div>
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2">
          <p className="text-[11px] text-amber-800 dark:text-amber-300">
            {isAr
              ? `شبه حرج (≤ ${payload.nearCriticalDays} أيام)`
              : `Near-Critical (≤ ${payload.nearCriticalDays}d)`}
          </p>
          <p className="text-base font-bold text-amber-800 dark:text-amber-300">
            {payload.summary.nearCritical}
          </p>
        </div>
        <div className="rounded-xl border border-border bg-muted/40 px-3 py-2">
          <p className="text-[11px] text-muted-foreground">
            {isAr ? "مكتمل / قيد التنفيذ" : "Completed / Active"}
          </p>
          <p className="text-base font-bold text-foreground">
            {payload.summary.completed} / {payload.summary.inProgress}
          </p>
        </div>
        <div className="rounded-xl border border-border bg-muted/40 px-3 py-2">
          <p className="text-[11px] text-muted-foreground">
            {isAr ? "فروقات P6 مقابل COC" : "P6 vs COC Variances"}
          </p>
          <p className="text-base font-bold text-foreground">
            {payload.summary.varianceCount}
          </p>
        </div>
      </div>

      {/* Cycle / Blocked Banner */}
      {payload.diagnostics.hasCycles ? (
        <div
          role="alert"
          className="rounded-xl border border-red-500/40 bg-red-500/10 p-3.5 text-sm text-red-900 dark:text-red-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertOctagon className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
            <div className="space-y-1">
              <p className="font-semibold">
                {isAr
                  ? `تم رصد حلقة منطقية (Cycle) أثّرت على ${payload.summary.cycleAffected} نشاط — لا يمكن حساب التواريخ للأنشطة المتأثرة.`
                  : `Circular dependency detected affecting ${payload.summary.cycleAffected} activity(s) — dates cannot be computed for affected activities.`}
              </p>
              <ul className="list-disc space-y-0.5 ps-5 text-xs" dir="ltr">
                {payload.diagnostics.cyclePaths.slice(0, 5).map((path, i) => (
                  <li key={i}>{path.join(" → ")}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      ) : null}

      {/* Filter Bar & Zoom Controls */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 start-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setScrollTop(0);
            }}
            placeholder={
              isAr ? "بحث برمز النشاط أو الاسم..." : "Search by activity ID or name..."
            }
            aria-label={isAr ? "بحث في الأنشطة" : "Search activities"}
            className="w-full rounded-xl border border-border bg-background py-2 ps-9 pe-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
        </div>

        <select
          value={wbsId}
          onChange={(e) => {
            setWbsId(e.target.value);
            setScrollTop(0);
          }}
          aria-label={isAr ? "تصفية حسب WBS" : "Filter by WBS"}
          className="max-w-[240px] rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
        >
          <option value="all">{isAr ? "كل عناصر WBS" : "All WBS"}</option>
          {payload.wbsOptions.map((w) => (
            <option key={w.id} value={w.id}>
              {"\u00A0\u00A0".repeat(Math.min(w.depth, 4))}
              {w.shortName ? `${w.shortName} — ${w.name}` : w.name}
            </option>
          ))}
        </select>

        {payload.hasDiscipline && payload.disciplines.length > 0 ? (
          <select
            value={discipline}
            onChange={(e) => {
              setDiscipline(e.target.value);
              setScrollTop(0);
            }}
            aria-label={isAr ? "تصفية حسب التخصص" : "Filter by discipline"}
            className="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
          >
            <option value="all">{isAr ? "كل التخصصات" : "All Disciplines"}</option>
            {payload.disciplines.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        ) : null}

        <button
          type="button"
          onClick={() => {
            setCriticalOnly((v) => !v);
            setScrollTop(0);
          }}
          aria-pressed={criticalOnly}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-medium transition-colors ${
            criticalOnly
              ? "border-red-600 bg-red-600 text-white dark:border-red-500 dark:bg-red-500"
              : "border-border bg-background text-foreground hover:bg-muted"
          }`}
        >
          <Filter className="h-3.5 w-3.5" />
          <span>{isAr ? "المسار الحرج فقط" : "Critical Path Only"}</span>
        </button>

        {/* Zoom Selector */}
        <div
          role="group"
          aria-label={isAr ? "مستوى التكبير الزمني" : "Timeline zoom level"}
          className="inline-flex rounded-xl border border-border bg-muted/50 p-0.5"
        >
          {(["week", "month", "quarter"] as const).map((z) => {
            const label =
              z === "week"
                ? isAr
                  ? "أسبوع"
                  : "Week"
                : z === "month"
                  ? isAr
                    ? "شهر"
                    : "Month"
                  : isAr
                    ? "ربع سنة"
                    : "Quarter";
            const active = zoom === z;
            return (
              <button
                key={z}
                type="button"
                onClick={() => setZoom(z)}
                aria-pressed={active}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Legend (Color + Pattern / Shape) */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-5 rounded-xs border-2 border-red-800 bg-red-600 dark:border-red-300 dark:bg-red-500" />
          <span>{isAr ? "حرج (!)" : "Critical (!)"}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-5 rounded-xs border-2 border-dashed border-amber-700 bg-amber-500 dark:border-amber-200 dark:bg-amber-400" />
          <span>{isAr ? "شبه حرج (~)" : "Near-Critical (~)"}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-5 rounded-xs bg-primary" />
          <span>{isAr ? "عادي" : "Normal"}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-5 rounded-xs border border-border bg-muted-foreground/45" />
          <span>{isAr ? "مكتمل (✓)" : "Completed (✓)"}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-flex h-3 w-6 overflow-hidden rounded-xs border border-primary">
            <span className="w-1/2 bg-primary" />
            <span className="w-1/2 bg-primary/25" />
          </span>
          <span>{isAr ? "قيد التنفيذ (فعلي + متبقي)" : "In Progress (Actual + Rem)"}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Diamond className="h-3.5 w-3.5 fill-primary text-primary" />
          <span>{isAr ? "معلم (Milestone)" : "Milestone"}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3.5 w-0.5 bg-indigo-600 dark:bg-indigo-400" />
          <span>{isAr ? "تاريخ البيانات" : "Data Date"}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3.5 border-s-2 border-dashed border-sky-600 dark:border-sky-400" />
          <span>{isAr ? "اليوم" : "Today"}</span>
        </span>
      </div>

      {/* Collapsible Engine Warnings Panel */}
      {warningCount > 0 ? (
        <div className="rounded-xl border border-border bg-muted/30">
          <button
            type="button"
            onClick={() => setWarningsOpen((o) => !o)}
            className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-sm font-semibold text-foreground hover:bg-muted/50"
          >
            <span className="inline-flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-warning" />
              <span>
                {isAr
                  ? `تنبيهات محرك الجدولة (${warningCount})`
                  : `CPM Engine Warnings (${warningCount})`}
              </span>
            </span>
            {warningsOpen ? (
              <ChevronUp className="h-4 w-4 text-muted-foreground" />
            ) : (
              <ChevronDown className="h-4 w-4 text-muted-foreground" />
            )}
          </button>
          {warningsOpen ? (
            <div className="max-h-56 space-y-1.5 overflow-y-auto border-t border-border px-3.5 py-2.5 text-xs">
              {displayedWarnings.map((w, idx) => {
                const actCode = w.activityId
                  ? rowById.get(w.activityId)?.taskCode ?? w.activityId
                  : null;
                return (
                  <div
                    key={`${w.code}-${idx}`}
                    className="flex items-start gap-2 rounded-lg bg-card px-2.5 py-1.5"
                  >
                    {w.severity === "error" ? (
                      <AlertOctagon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" />
                    ) : w.severity === "warning" ? (
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    ) : (
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                    )}
                    <div className="min-w-0 flex-1">
                      <span className="me-1.5 font-mono text-[11px] font-semibold text-muted-foreground">
                        [{w.code}]
                      </span>
                      {actCode ? (
                        <span className="me-1.5 rounded bg-muted px-1 py-0.5 font-mono text-[11px] font-semibold text-foreground">
                          {actCode}
                        </span>
                      ) : null}
                      <span className="text-foreground">
                        {translateScheduleWarning(w, locale)}
                      </span>
                    </div>
                  </div>
                );
              })}
              {warningCount > 25 && !showAllWarnings ? (
                <button
                  type="button"
                  onClick={() => setShowAllWarnings(true)}
                  className="text-xs font-semibold text-primary hover:underline dark:text-accent"
                >
                  {isAr
                    ? `عرض كل التنبيهات (${warningCount})`
                    : `Show all ${warningCount} warnings`}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Virtualized Gantt Chart — Time Axis is ALWAYS LTR */}
      {allBlockedByCycle ? (
        <div className="rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center text-sm text-muted-foreground">
          {isAr
            ? "جميع الأنشطة متأثرة بحلقة منطقية؛ يرجى إصلاح العلاقات الدائرية في Primavera P6 وإعادة الاستيراد."
            : "All activities are blocked by circular dependencies; resolve the cycle(s) in Primavera P6 and re-import."}
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center text-sm text-muted-foreground">
          {isAr
            ? "لا توجد أنشطة مطابقة لمعايير التصفية الحالية."
            : "No activities match the current filter criteria."}
        </div>
      ) : domain ? (
        <div
          ref={scrollContainerRef}
          dir="ltr"
          data-testid="gantt-time-axis"
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          className="relative overflow-auto rounded-xl border border-border bg-background"
          style={{ maxHeight: VIEWPORT_HEIGHT + 64 }}
        >
          <div
            style={{
              width: LABEL_COL_WIDTH + domain.totalWidthPx,
              minWidth: "100%",
            }}
          >
            {/* Sticky Timeline Header */}
            <div className="sticky top-0 z-30 flex border-b border-border bg-muted/95 backdrop-blur-xs">
              <div
                dir={isRtl ? "rtl" : "ltr"}
                style={{ width: LABEL_COL_WIDTH }}
                className="sticky left-0 z-40 flex shrink-0 items-center justify-between border-e border-border bg-muted px-3 py-2 text-xs font-bold text-foreground"
              >
                <span>{isAr ? "النشاط" : "Activity"}</span>
                <span className="font-mono text-[11px] font-medium text-muted-foreground">
                  {filteredRows.length}
                </span>
              </div>

              <div
                className="relative shrink-0"
                style={{ width: domain.totalWidthPx, height: 52 }}
              >
                {/* Major Ticks (Months / Quarters) */}
                <div className="relative h-6 border-b border-border/70">
                  {ticks.major.map((t) => (
                    <div
                      key={t.key}
                      style={{ left: t.leftPx, width: t.widthPx }}
                      className="absolute top-0 bottom-0 flex items-center truncate border-r border-border/60 px-2 text-[11px] font-bold text-foreground"
                    >
                      {t.label}
                    </div>
                  ))}
                </div>

                {/* Minor Ticks (Weeks / Months) */}
                <div className="relative h-[26px]">
                  {ticks.minor.map((t) => (
                    <div
                      key={t.key}
                      style={{ left: t.leftPx, width: t.widthPx }}
                      className="absolute top-0 bottom-0 flex items-center truncate border-r border-border/40 px-1.5 font-mono text-[10px] text-muted-foreground"
                    >
                      {t.label}
                    </div>
                  ))}
                </div>

                {/* Data Date Marker Pill */}
                <div
                  style={{ left: dataDateX }}
                  className="pointer-events-none absolute top-0 bottom-0 z-20"
                >
                  <span className="absolute -translate-x-1/2 rounded bg-indigo-600 px-1 py-0.5 text-[9px] font-bold text-white shadow-xs dark:bg-indigo-400 dark:text-slate-950">
                    DD
                  </span>
                </div>

                {/* Today Marker Pill */}
                {showTodayLine ? (
                  <div
                    style={{ left: todayX }}
                    className="pointer-events-none absolute top-0 bottom-0 z-20"
                  >
                    <span className="absolute bottom-0 -translate-x-1/2 rounded bg-sky-600 px-1 py-0.5 text-[9px] font-bold text-white shadow-xs dark:bg-sky-400 dark:text-slate-950">
                      {isAr ? "اليوم" : "Today"}
                    </span>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Virtualized Rows Area */}
            <div className="relative" style={{ height: totalHeight }}>
              {/* Vertical Grid & Reference Lines behind bars */}
              <div
                className="pointer-events-none absolute top-0 bottom-0"
                style={{ left: LABEL_COL_WIDTH, width: domain.totalWidthPx }}
              >
                {ticks.minor.map((t) => (
                  <div
                    key={`grid-${t.key}`}
                    style={{ left: t.leftPx }}
                    className="absolute top-0 bottom-0 border-r border-border/25"
                  />
                ))}

                {/* Data Date Solid Line */}
                <div
                  style={{ left: dataDateX }}
                  aria-hidden="true"
                  className="absolute top-0 bottom-0 z-10 w-0.5 bg-indigo-600/80 dark:bg-indigo-400/80"
                />

                {/* Today Dashed Line */}
                {showTodayLine ? (
                  <div
                    style={{ left: todayX }}
                    aria-hidden="true"
                    className="absolute top-0 bottom-0 z-10 border-l-2 border-dashed border-sky-600/80 dark:border-sky-400/80"
                  />
                ) : null}
              </div>

              {/* Visible Virtualized Rows */}
              <div
                style={{
                  transform: `translateY(${startIndex * ROW_HEIGHT}px)`,
                }}
              >
                {visibleRows.map((row) => {
                  const isSelected = selectedId === row.id;
                  const isCompleted = row.statusCode === "TK_Complete";
                  const isInProgress = row.statusCode === "TK_Active" && !row.isSummaryOrLoe && !row.isMilestone;

                  const barColorClass = isCompleted
                    ? "bg-muted-foreground/45 border border-muted-foreground/60"
                    : row.isCritical
                      ? "bg-red-600 border-2 border-red-800 dark:bg-red-500 dark:border-red-200"
                      : row.isNearCritical
                        ? "bg-amber-500 border-2 border-dashed border-amber-800 dark:bg-amber-400 dark:border-amber-100"
                        : "bg-primary border border-primary/80";

                  const fullBar =
                    !row.isCycleAffected && row.earlyStart && row.earlyFinish
                      ? spanToBarGeometry(
                          row.earlyStart,
                          row.earlyFinish,
                          domain.startIso,
                          zoom
                        )
                      : null;

                  const inProgSegments =
                    isInProgress && !row.isCycleAffected
                      ? computeInProgressSegments(
                          row,
                          payload.dataDate,
                          domain.startIso,
                          zoom
                        )
                      : null;

                  const statusMarker = isCompleted
                    ? "✓"
                    : row.isCritical
                      ? "!"
                      : row.isNearCritical
                        ? "~"
                        : "";

                  return (
                    <div
                      key={row.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedId(row.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedId(row.id);
                        }
                      }}
                      style={{ height: ROW_HEIGHT }}
                      className={`flex cursor-pointer items-center border-b border-border/50 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
                        isSelected ? "bg-primary/10" : ""
                      }`}
                    >
                      {/* Sticky Activity Name Cell */}
                      <div
                        dir={isRtl ? "rtl" : "ltr"}
                        style={{ width: LABEL_COL_WIDTH }}
                        className="sticky left-0 z-20 flex h-full shrink-0 items-center justify-between gap-2 border-e border-border bg-card/95 px-3 text-xs backdrop-blur-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="shrink-0 font-mono text-[11px] font-semibold text-muted-foreground">
                              {row.taskCode}
                            </span>
                            {statusMarker ? (
                              <span
                                aria-label={
                                  isCompleted
                                    ? "Completed"
                                    : row.isCritical
                                      ? "Critical"
                                      : "Near-Critical"
                                }
                                className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                                  isCompleted
                                    ? "bg-muted text-muted-foreground"
                                    : row.isCritical
                                      ? "bg-red-600 text-white dark:bg-red-500"
                                      : "bg-amber-500 text-slate-950 dark:bg-amber-400"
                                }`}
                              >
                                {statusMarker}
                              </span>
                            ) : null}
                          </div>
                          <p className="truncate text-[11px] font-medium text-foreground">
                            {row.taskName}
                          </p>
                        </div>
                        <span
                          dir="ltr"
                          className={`shrink-0 font-mono text-[10px] font-semibold ${
                            row.totalFloatDays !== null && row.totalFloatDays <= 0
                              ? "text-red-600 dark:text-red-400"
                              : "text-muted-foreground"
                          }`}
                        >
                          {row.totalFloatDays !== null ? `TF:${row.totalFloatDays}d` : ""}
                        </span>
                      </div>

                      {/* Timeline Bar Track */}
                      <div
                        className="relative h-full shrink-0"
                        style={{ width: domain.totalWidthPx }}
                      >
                        {row.isCycleAffected ? (
                          <div className="flex h-full items-center px-3">
                            <span className="inline-flex items-center gap-1 rounded bg-red-500/15 px-2 py-0.5 text-[10px] font-semibold text-red-700 dark:text-red-300">
                              <AlertOctagon className="h-3 w-3" />
                              {isAr ? "متأثر بحلقة منطقية" : "Cycle blocked"}
                            </span>
                          </div>
                        ) : row.isMilestone && row.earlyStart ? (
                          <div
                            title={`${row.taskCode} (${row.earlyStart})`}
                            style={{
                              left:
                                dateToX(row.earlyStart, domain.startIso, zoom) -
                                6,
                            }}
                            className={`absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rotate-45 ${
                              isCompleted
                                ? "border border-muted-foreground bg-muted-foreground/50"
                                : row.isCritical
                                  ? "border-2 border-red-900 bg-red-600 dark:border-red-200 dark:bg-red-500"
                                  : "border border-primary bg-primary"
                            }`}
                          />
                        ) : row.isSummaryOrLoe && fullBar ? (
                          <div
                            title={`${row.taskCode}: ${row.earlyStart} → ${row.earlyFinish}`}
                            style={{
                              left: fullBar.leftPx,
                              width: fullBar.widthPx,
                            }}
                            className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-xs bg-foreground/60"
                          />
                        ) : isInProgress && inProgSegments ? (
                          <>
                            {inProgSegments.actual ? (
                              <div
                                title={`${row.taskCode} (${isAr ? "فعلي" : "Actual"}): ${row.actualStart ?? row.earlyStart}`}
                                style={{
                                  left: inProgSegments.actual.leftPx,
                                  width: inProgSegments.actual.widthPx,
                                }}
                                className={`absolute top-1/2 h-5 -translate-y-1/2 rounded-s-sm ${barColorClass}`}
                              />
                            ) : null}
                            {inProgSegments.remaining ? (
                              <div
                                title={`${row.taskCode} (${isAr ? "متبقي" : "Remaining"}): ${payload.dataDate} → ${row.earlyFinish}`}
                                style={{
                                  left: inProgSegments.remaining.leftPx,
                                  width: inProgSegments.remaining.widthPx,
                                  backgroundImage:
                                    "repeating-linear-gradient(45deg, transparent, transparent 4px, rgba(255,255,255,0.28) 4px, rgba(255,255,255,0.28) 8px)",
                                }}
                                className={`absolute top-1/2 h-5 -translate-y-1/2 rounded-e-sm opacity-85 ${barColorClass}`}
                              />
                            ) : null}
                          </>
                        ) : fullBar ? (
                          <div
                            title={`${row.taskCode}: ${row.earlyStart} → ${row.earlyFinish}`}
                            style={{
                              left: fullBar.leftPx,
                              width: fullBar.widthPx,
                            }}
                            className={`absolute top-1/2 h-5 -translate-y-1/2 rounded-sm ${barColorClass}`}
                          />
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Detail Drawer */}
      {selectedRow ? (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]"
          onClick={() => setSelectedId(null)}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={`${selectedRow.taskCode} ${selectedRow.taskName}`}
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-md flex-col border-s border-border bg-card shadow-xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-border p-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs font-bold text-foreground">
                    {selectedRow.taskCode}
                  </span>
                  <span className="rounded bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary dark:text-accent">
                    {formatStatus(selectedRow.statusCode, isAr)}
                  </span>
                  {selectedRow.isCritical ? (
                    <span className="rounded bg-red-600/15 px-2 py-0.5 text-[11px] font-bold text-red-700 dark:text-red-300">
                      {isAr ? "حرج (!)" : "Critical (!)"}
                    </span>
                  ) : selectedRow.isNearCritical ? (
                    <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                      {isAr ? "شبه حرج (~)" : "Near-Critical (~)"}
                    </span>
                  ) : null}
                </div>
                <h3 className="mt-1.5 text-base font-bold text-foreground">
                  {selectedRow.taskName}
                </h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {formatTaskType(selectedRow.taskType, isAr)}
                  {selectedRow.wbsName ? ` · ${selectedRow.wbsName}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                aria-label={isAr ? "إغلاق التفاصيل" : "Close detail drawer"}
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
              {/* Computed vs P6 Dates */}
              <div className="rounded-xl border border-border p-3">
                <h4 className="mb-2 text-xs font-bold text-foreground">
                  {isAr ? "التواريخ (COC المحسوبة مقابل P6)" : "Dates (COC Computed vs P6)"}
                </h4>
                <table className="w-full text-start">
                  <thead>
                    <tr className="border-b border-border text-[11px] text-muted-foreground">
                      <th className="py-1 text-start font-medium">{isAr ? "الحقل" : "Field"}</th>
                      <th className="py-1 text-start font-medium">COC</th>
                      <th className="py-1 text-start font-medium">P6</th>
                      <th className="py-1 text-end font-medium">{isAr ? "الفرق" : "Diff"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50 font-mono text-[11px]">
                    <tr>
                      <td className="py-1.5 font-sans font-medium">ES</td>
                      <td dir="ltr">{selectedRow.earlyStart ?? "—"}</td>
                      <td dir="ltr">{selectedRow.comparison.imported.earlyStart ?? "—"}</td>
                      <td dir="ltr" className="text-end">
                        {selectedRow.comparison.variance.earlyStartDays ?? "—"}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1.5 font-sans font-medium">EF</td>
                      <td dir="ltr">{selectedRow.earlyFinish ?? "—"}</td>
                      <td dir="ltr">{selectedRow.comparison.imported.earlyFinish ?? "—"}</td>
                      <td dir="ltr" className="text-end">
                        {selectedRow.comparison.variance.earlyFinishDays ?? "—"}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1.5 font-sans font-medium">LS</td>
                      <td dir="ltr">{selectedRow.lateStart ?? "—"}</td>
                      <td dir="ltr">{selectedRow.comparison.imported.lateStart ?? "—"}</td>
                      <td dir="ltr" className="text-end">
                        {selectedRow.comparison.variance.lateStartDays ?? "—"}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1.5 font-sans font-medium">LF</td>
                      <td dir="ltr">{selectedRow.lateFinish ?? "—"}</td>
                      <td dir="ltr">{selectedRow.comparison.imported.lateFinish ?? "—"}</td>
                      <td dir="ltr" className="text-end">
                        {selectedRow.comparison.variance.lateFinishDays ?? "—"}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* P6 Float vs COC Float */}
              <div className="rounded-xl border border-border bg-muted/30 p-3">
                <h4 className="mb-2 text-xs font-bold text-foreground">
                  {isAr ? "السماحية: P6 مقابل COC" : "P6 Float vs COC Float"}
                </h4>
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg bg-card p-2">
                    <p className="text-[11px] text-muted-foreground">
                      {isAr ? "السماحية الكلية (TF)" : "Total Float (TF)"}
                    </p>
                    <p className="mt-0.5 font-semibold text-foreground">
                      COC: {formatFloat(selectedRow.totalFloatDays, isAr)}
                    </p>
                    <p className="text-muted-foreground">
                      P6: {formatFloat(selectedRow.comparison.imported.totalFloatDays, isAr)}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                      {isAr ? "الفرق:" : "Var:"}{" "}
                      {selectedRow.comparison.variance.totalFloatDays !== null
                        ? `${selectedRow.comparison.variance.totalFloatDays}d`
                        : "—"}
                    </p>
                  </div>
                  <div className="rounded-lg bg-card p-2">
                    <p className="text-[11px] text-muted-foreground">
                      {isAr ? "السماحية الحرة (FF)" : "Free Float (FF)"}
                    </p>
                    <p className="mt-0.5 font-semibold text-foreground">
                      COC: {formatFloat(selectedRow.freeFloatDays, isAr)}
                    </p>
                    <p className="text-muted-foreground">
                      P6: {formatFloat(selectedRow.comparison.imported.freeFloatDays, isAr)}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                      {isAr ? "الفرق:" : "Var:"}{" "}
                      {selectedRow.comparison.variance.freeFloatDays !== null
                        ? `${selectedRow.comparison.variance.freeFloatDays}d`
                        : "—"}
                    </p>
                  </div>
                </div>
                {selectedRow.comparison.causes.length > 0 ? (
                  <div className="mt-2 space-y-1">
                    <p className="text-[11px] font-semibold text-muted-foreground">
                      {isAr ? "السبب المكتشف:" : "Detected Cause(s):"}
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {selectedRow.comparison.causes.map((c) => (
                        <span
                          key={c}
                          className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:text-amber-200"
                        >
                          {translateVarianceCause(c, locale)}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="mt-2 inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {isAr ? "مطابق تماماً لقيم P6" : "Exact parity with imported P6 values"}
                  </p>
                )}
              </div>

              {/* Actuals, Remaining Duration, Calendar & Constraints */}
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-border p-3">
                <div>
                  <p className="text-[11px] text-muted-foreground">
                    {isAr ? "البداية الفعلية" : "Actual Start"}
                  </p>
                  <p className="font-mono font-medium text-foreground" dir="ltr">
                    {selectedRow.actualStart ?? "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">
                    {isAr ? "النهاية الفعلية" : "Actual Finish"}
                  </p>
                  <p className="font-mono font-medium text-foreground" dir="ltr">
                    {selectedRow.actualFinish ?? "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">
                    {isAr ? "المدة المتبقية" : "Remaining Duration"}
                  </p>
                  <p className="font-medium text-foreground">
                    {selectedRow.remainingDurationDays} {isAr ? "يوم" : "d"}
                    {selectedRow.remainingDurationHours !== null
                      ? ` (${selectedRow.remainingDurationHours}h)`
                      : ""}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">
                    {isAr ? "التقويم" : "Calendar"}
                  </p>
                  <p className="font-medium text-foreground">
                    {selectedRow.calendarName} ({selectedRow.dayHrCnt}h/d)
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    {selectedRow.calendarSource === "p6"
                      ? isAr
                        ? "تقويم P6 مستورد"
                        : "Imported P6 calendar"
                      : isAr
                        ? "تقويم سعودي افتراضي"
                        : "Saudi fallback calendar"}
                  </p>
                </div>
                <div className="col-span-2 border-t border-border/60 pt-2">
                  <p className="text-[11px] text-muted-foreground">
                    {isAr ? "القيود (Constraints)" : "Constraints"}
                  </p>
                  {selectedRow.constraintType || selectedRow.constraintType2 ? (
                    <div className="mt-1 space-y-0.5 font-mono text-[11px]">
                      {selectedRow.constraintType ? (
                        <p>
                          1: {selectedRow.constraintType}{" "}
                          {selectedRow.constraintDate ? `(${selectedRow.constraintDate})` : ""}
                        </p>
                      ) : null}
                      {selectedRow.constraintType2 ? (
                        <p>
                          2: {selectedRow.constraintType2}{" "}
                          {selectedRow.constraintDate2 ? `(${selectedRow.constraintDate2})` : ""}
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <p className="text-muted-foreground">—</p>
                  )}
                </div>
              </div>

              {/* Predecessors & Successors */}
              <div className="space-y-3 rounded-xl border border-border p-3">
                <div>
                  <h4 className="mb-1.5 text-xs font-bold text-foreground">
                    {isAr
                      ? `الأنشطة السابقة (${selectedRow.predecessors.length})`
                      : `Predecessors (${selectedRow.predecessors.length})`}
                  </h4>
                  {selectedRow.predecessors.length === 0 ? (
                    <p className="text-muted-foreground">—</p>
                  ) : (
                    <ul className="space-y-1">
                      {selectedRow.predecessors.map((p, i) => (
                        <li key={`${p.activityId}-${i}`}>
                          <button
                            type="button"
                            onClick={() => setSelectedId(p.activityId)}
                            className="flex w-full items-center justify-between gap-2 rounded-lg bg-muted/40 px-2 py-1 text-start hover:bg-muted"
                          >
                            <span className="truncate">
                              <span className="me-1.5 font-mono font-semibold">
                                {p.taskCode}
                              </span>
                              {p.taskName}
                            </span>
                            <span
                              dir="ltr"
                              className="shrink-0 font-mono text-[10px] font-semibold text-primary dark:text-accent"
                            >
                              {p.type.replace("PR_", "")}
                              {formatLag(p.lagHours)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="border-t border-border/60 pt-2">
                  <h4 className="mb-1.5 text-xs font-bold text-foreground">
                    {isAr
                      ? `الأنشطة اللاحقة (${selectedRow.successors.length})`
                      : `Successors (${selectedRow.successors.length})`}
                  </h4>
                  {selectedRow.successors.length === 0 ? (
                    <p className="text-muted-foreground">—</p>
                  ) : (
                    <ul className="space-y-1">
                      {selectedRow.successors.map((s, i) => (
                        <li key={`${s.activityId}-${i}`}>
                          <button
                            type="button"
                            onClick={() => setSelectedId(s.activityId)}
                            className="flex w-full items-center justify-between gap-2 rounded-lg bg-muted/40 px-2 py-1 text-start hover:bg-muted"
                          >
                            <span className="truncate">
                              <span className="me-1.5 font-mono font-semibold">
                                {s.taskCode}
                              </span>
                              {s.taskName}
                            </span>
                            <span
                              dir="ltr"
                              className="shrink-0 font-mono text-[10px] font-semibold text-primary dark:text-accent"
                            >
                              {s.type.replace("PR_", "")}
                              {formatLag(s.lagHours)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          </aside>
        </div>
      ) : null}
    </section>
  );
}
