"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileUp,
  Flag,
  FolderTree,
  History,
  Loader2,
  Printer,
  Search,
  Upload,
  X,
} from "lucide-react";
import {
  activateP6BatchAction,
  appendP6ImportChunkAction,
  beginP6ImportBatchAction,
  finalizeP6ImportBatchAction,
} from "@/app/(dashboard)/projects/[id]/activities/actions";
import { ExportButtons } from "@/components/ExportButtons";
import { getP6ActivityExportColumns } from "@/lib/export-schemas";
import {
  asWorkbookSheet,
  downloadCsv,
  downloadXlsx,
} from "@/lib/export-tabular";
import { tExport, tXer, type Locale } from "@/lib/i18n";
import type {
  P6ActivityRow,
  P6BatchSummary,
  P6PredecessorRow,
  P6WbsRow,
} from "@/lib/p6-data";
import {
  computeBufferSha256Hex,
  parseXerBuffer,
  type XerEncodingChoice,
  type XerParseSuccess,
} from "@/lib/xer-parser";

const PAGE_SIZE = 50;
const CHUNK_SIZE = 500;

type ActivityFilter = "all" | "critical" | "near_critical" | "milestones";

interface P6SchedulePanelProps {
  projectId: string;
  batches: P6BatchSummary[];
  activeBatch: P6BatchSummary | null;
  wbsNodes: P6WbsRow[];
  activities: P6ActivityRow[];
  predecessors: P6PredecessorRow[];
  canWrite: boolean;
  schemaMissing?: boolean;
  loadError?: string;
  locale?: Locale;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

function formatFloatLabel(
  hours: number | null,
  workDays: number | null,
  dayHrCnt: number | null,
  locale: Locale
): string {
  if (hours === null) return tXer("badge_float_na", locale);
  if (workDays !== null && dayHrCnt !== null && dayHrCnt > 0) {
    return `${workDays} ${tXer("days_suffix", locale)} (${hours} ${tXer("hours_suffix", locale)})`;
  }
  return `${hours} ${tXer("hours_suffix", locale)}`;
}

function formatDurationLabel(
  hours: number | null,
  workDays: number | null,
  dayHrCnt: number | null,
  locale: Locale
): string {
  if (hours === null) return "—";
  if (workDays !== null && dayHrCnt !== null && dayHrCnt > 0) {
    return `${workDays} ${tXer("days_suffix", locale)}`;
  }
  return `${hours} ${tXer("hours_suffix", locale)}`;
}

function criticalBadge(
  row: {
    is_critical: boolean;
    critical_reason: "float" | "driving" | "both" | null;
    is_near_critical: boolean;
    is_milestone: boolean;
    status_code: string;
  },
  locale: Locale
) {
  if (row.status_code === "TK_Complete") {
    return (
      <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
        {tXer("badge_complete", locale)}
      </span>
    );
  }
  if (row.is_critical) {
    const labelKey =
      row.critical_reason === "both"
        ? "badge_critical_both"
        : row.critical_reason === "driving"
          ? "badge_critical_driving"
          : "badge_critical_float";
    return (
      <span className="inline-flex items-center rounded-md bg-danger/15 px-2 py-0.5 text-[11px] font-semibold text-danger">
        {tXer(labelKey, locale)}
      </span>
    );
  }
  if (row.is_near_critical) {
    return (
      <span className="inline-flex items-center rounded-md bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-warning">
        {tXer("badge_near_critical", locale)}
      </span>
    );
  }
  if (row.is_milestone) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary dark:bg-accent/15 dark:text-accent">
        <Flag className="h-3 w-3" />
        {tXer("badge_milestone", locale)}
      </span>
    );
  }
  return <span className="text-xs text-muted-foreground">—</span>;
}

export function P6SchedulePanel({
  projectId,
  batches,
  activeBatch,
  wbsNodes,
  activities,
  predecessors,
  canWrite,
  schemaMissing,
  loadError,
  locale = "ar",
}: P6SchedulePanelProps) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Import preview state
  const [rawBytes, setRawBytes] = useState<ArrayBuffer | null>(null);
  const [fileName, setFileName] = useState<string>("");
  const [fileSha256, setFileSha256] = useState<string>("");
  const [encodingChoice, setEncodingChoice] = useState<XerEncodingChoice>("auto");
  const [selectedProjId, setSelectedProjId] = useState<string | null>(null);
  const [preview, setPreview] = useState<XerParseSuccess | null>(null);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<string>("");
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // Feedback state
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // View filters
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [wbsFilter, setWbsFilter] = useState<string>("all");
  const [search, setSearch] = useState<string>("");
  const [page, setPage] = useState<number>(1);

  const isPreviewMode = preview !== null;

  const predCountMap = useMemo(() => {
    const map = new Map<string, string[]>();
    const source = isPreviewMode
      ? preview.predecessors.map((p) => ({
          task_id: p.taskId,
          pred_task_id: p.predTaskId,
          pred_type: p.predType,
          lag_hr_cnt: p.lagHrCnt,
        }))
      : predecessors;

    for (const p of source) {
      const shortType = p.pred_type.replace("PR_", "");
      const lagPart =
        p.lag_hr_cnt !== null && p.lag_hr_cnt !== 0
          ? `${p.lag_hr_cnt > 0 ? "+" : ""}${p.lag_hr_cnt}h`
          : "";
      const tag = `${p.pred_task_id} (${shortType}${lagPart})`;
      const arr = map.get(p.task_id) ?? [];
      arr.push(tag);
      map.set(p.task_id, arr);
    }
    return map;
  }, [isPreviewMode, preview, predecessors]);

  const activeRows = useMemo<P6ActivityRow[]>(() => {
    if (isPreviewMode) {
      const wbsMap = new Map(
        preview.wbsNodes.map((w) => [w.p6WbsId, w])
      );
      return preview.activities.map((a) => ({
        id: a.p6TaskId,
        p6_task_id: a.p6TaskId,
        wbs_id: a.wbsId,
        wbs_short_name: a.wbsId ? wbsMap.get(a.wbsId)?.wbsShortName ?? null : null,
        wbs_name: a.wbsId ? wbsMap.get(a.wbsId)?.wbsName ?? null : null,
        clndr_id: a.clndrId,
        day_hr_cnt: a.dayHrCnt,
        task_code: a.taskCode,
        task_name: a.taskName,
        task_type: a.taskType,
        status_code: a.statusCode,
        target_start_date: a.targetStartDate,
        target_end_date: a.targetEndDate,
        early_start_date: a.earlyStartDate,
        early_end_date: a.earlyEndDate,
        act_start_date: a.actStartDate,
        act_end_date: a.actEndDate,
        target_drtn_hr_cnt: a.targetDrtnHrCnt,
        remain_drtn_hr_cnt: a.remainDrtnHrCnt,
        total_float_hr_cnt: a.totalFloatHrCnt,
        free_float_hr_cnt: a.freeFloatHrCnt,
        total_float_work_days: a.totalFloatWorkDays,
        target_duration_work_days: a.targetDurationWorkDays,
        remain_duration_work_days: a.remainDurationWorkDays,
        driving_path_flag: a.drivingPathFlag,
        is_milestone: a.isMilestone,
        is_critical: a.isCritical,
        critical_reason: a.criticalReason,
        is_near_critical: a.isNearCritical,
      }));
    }
    return activities;
  }, [isPreviewMode, preview, activities]);

  const activeWbsOptions = useMemo(() => {
    if (isPreviewMode) {
      return preview.wbsNodes.map((w) => ({
        id: w.p6WbsId,
        label: `${"  ".repeat(Math.min(w.depth, 5))}${w.wbsShortName ? `${w.wbsShortName} — ` : ""}${w.wbsName}`,
      }));
    }
    return wbsNodes.map((w) => ({
      id: w.p6_wbs_id,
      label: `${"  ".repeat(Math.min(w.depth, 5))}${w.wbs_short_name ? `${w.wbs_short_name} — ` : ""}${w.wbs_name}`,
    }));
  }, [isPreviewMode, preview, wbsNodes]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeRows.filter((row) => {
      if (filter === "critical" && !row.is_critical) return false;
      if (filter === "near_critical" && !row.is_near_critical) return false;
      if (filter === "milestones" && !row.is_milestone) return false;
      if (wbsFilter !== "all" && row.wbs_id !== wbsFilter) return false;
      if (q) {
        const hay = `${row.task_code} ${row.task_name} ${row.wbs_name ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeRows, filter, wbsFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => filteredRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredRows, safePage]
  );

  function resetPreview() {
    setRawBytes(null);
    setFileName("");
    setFileSha256("");
    setSelectedProjId(null);
    setPreview(null);
    setImportProgress("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function runParse(
    bytes: ArrayBuffer,
    encoding: XerEncodingChoice,
    projId: string | null
  ) {
    const result = parseXerBuffer(bytes, {
      encoding,
      selectedProjId: projId,
      locale,
    });
    if (!result.ok) {
      setPreview(null);
      setErrorMsg(result.message);
      return;
    }
    setErrorMsg(null);
    setPreview(result);
    setSelectedProjId(result.selectedProject.p6ProjId);
    setFilter("all");
    setWbsFilter("all");
    setPage(1);
  }

  async function handleFile(file: File | null | undefined) {
    if (!file) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setParsing(true);
    try {
      const buf = await file.arrayBuffer();
      const sha = await computeBufferSha256Hex(buf);
      setRawBytes(buf);
      setFileName(file.name);
      setFileSha256(sha);
      runParse(buf, encodingChoice, null);
    } catch {
      setErrorMsg("تعذر قراءة الملف محلياً في المتصفح.");
    } finally {
      setParsing(false);
    }
  }

  async function handleConfirmImport() {
    if (!preview || !fileSha256) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setImporting(true);

    try {
      setImportProgress("1/3 بدء دفعة الاستيراد...");
      const begin = await beginP6ImportBatchAction({
        projectId,
        p6ProjId: preview.selectedProject.p6ProjId,
        projShortName: preview.selectedProject.projShortName,
        fileName: fileName || "schedule.xer",
        fileSha256,
        encodingUsed: preview.encodingUsed,
        headerVersion: preview.headerVersion,
        planStartDate: preview.selectedProject.planStartDate,
        planEndDate: preview.selectedProject.planEndDate,
        scdEndDate: preview.selectedProject.scdEndDate,
        dataDate: preview.selectedProject.dataDate,
        calendarDaysDuration: preview.summary.calendarDaysDuration,
        warnings: preview.warnings,
      });

      if (!begin.ok || !begin.batchId) {
        setErrorMsg(begin.message);
        return;
      }

      if (begin.idempotentReplay) {
        setSuccessMsg(tXer("idempotent_notice", locale));
        resetPreview();
        router.refresh();
        return;
      }

      const batchId = begin.batchId;

      // Upload calendars + WBS in chunks
      const calChunks = chunkArray(preview.calendars, CHUNK_SIZE);
      const wbsChunks = chunkArray(preview.wbsNodes, CHUNK_SIZE);
      const actChunks = chunkArray(preview.activities, CHUNK_SIZE);
      const predChunks = chunkArray(preview.predecessors, CHUNK_SIZE);

      const totalSteps =
        calChunks.length + wbsChunks.length + actChunks.length + predChunks.length;
      let done = 0;

      for (const chunk of calChunks) {
        done += 1;
        setImportProgress(`2/3 رفع البيانات (${done}/${totalSteps})...`);
        const res = await appendP6ImportChunkAction({ batchId, calendars: chunk });
        if (!res.ok) {
          setErrorMsg(res.message);
          return;
        }
      }
      for (const chunk of wbsChunks) {
        done += 1;
        setImportProgress(`2/3 رفع البيانات (${done}/${totalSteps})...`);
        const res = await appendP6ImportChunkAction({ batchId, wbsNodes: chunk });
        if (!res.ok) {
          setErrorMsg(res.message);
          return;
        }
      }
      for (const chunk of actChunks) {
        done += 1;
        setImportProgress(`2/3 رفع البيانات (${done}/${totalSteps})...`);
        const res = await appendP6ImportChunkAction({ batchId, activities: chunk });
        if (!res.ok) {
          setErrorMsg(res.message);
          return;
        }
      }
      for (const chunk of predChunks) {
        done += 1;
        setImportProgress(`2/3 رفع البيانات (${done}/${totalSteps})...`);
        const res = await appendP6ImportChunkAction({ batchId, predecessors: chunk });
        if (!res.ok) {
          setErrorMsg(res.message);
          return;
        }
      }

      setImportProgress("3/3 تفعيل الجدول...");
      const fin = await finalizeP6ImportBatchAction({ projectId, batchId });
      if (!fin.ok) {
        setErrorMsg(fin.message);
        return;
      }

      setSuccessMsg(fin.message);
      resetPreview();
      router.refresh();
    } catch {
      setErrorMsg("حدث خطأ غير متوقع أثناء استيراد جدول Primavera P6.");
    } finally {
      setImporting(false);
      setImportProgress("");
    }
  }

  async function handleReactivateBatch(batchId: string) {
    setErrorMsg(null);
    setSuccessMsg(null);
    setActivatingId(batchId);
    try {
      const res = await activateP6BatchAction({ projectId, batchId });
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      setSuccessMsg(res.message);
      router.refresh();
    } finally {
      setActivatingId(null);
    }
  }

  const displaySummary = isPreviewMode
    ? {
        taskCount: preview.summary.taskCount,
        milestoneCount: preview.summary.milestoneCount,
        criticalCount: preview.summary.criticalCount,
        calendarDaysDuration: preview.summary.calendarDaysDuration,
        dataDate: preview.summary.dataDate,
        rangeStart: preview.summary.earliestStart,
        rangeEnd: preview.summary.latestFinish,
        warnings: preview.warnings,
      }
    : activeBatch
      ? {
          taskCount: activeBatch.task_count,
          milestoneCount: activeBatch.milestone_count,
          criticalCount: activeBatch.critical_count,
          calendarDaysDuration: activeBatch.calendar_days_duration,
          dataDate: activeBatch.data_date,
          rangeStart: activeBatch.plan_start_date,
          rangeEnd: activeBatch.plan_end_date ?? activeBatch.scd_end_date,
          warnings: activeBatch.warnings ?? [],
        }
      : null;

  return (
    <section className="space-y-5 rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <CalendarClock className="h-5 w-5 text-primary dark:text-accent" />
            <h2 className="text-lg font-bold text-foreground">
              {tXer("section_title", locale)}
            </h2>
            {isPreviewMode ? (
              <span className="rounded-md bg-warning/15 px-2 py-0.5 text-xs font-semibold text-warning">
                {tXer("badge_preview", locale)}
              </span>
            ) : activeBatch ? (
              <span className="rounded-md bg-success/15 px-2 py-0.5 text-xs font-semibold text-success">
                {tXer("badge_active", locale)}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {tXer("section_subtitle", locale)}
          </p>
        </div>

        {canWrite ? (
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs font-medium text-muted-foreground" htmlFor="xer-encoding">
              {tXer("encoding_label", locale)}
            </label>
            <select
              id="xer-encoding"
              value={encodingChoice}
              onChange={(e) => {
                const next = e.target.value as XerEncodingChoice;
                setEncodingChoice(next);
                if (rawBytes) {
                  runParse(rawBytes, next, selectedProjId);
                }
              }}
              className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
            >
              <option value="auto">{tXer("encoding_auto", locale)}</option>
              <option value="utf-8">{tXer("encoding_utf8", locale)}</option>
              <option value="windows-1256">{tXer("encoding_win1256", locale)}</option>
              <option value="windows-1252">{tXer("encoding_win1252", locale)}</option>
            </select>
          </div>
        ) : null}
      </div>

      {schemaMissing ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-warning/40 bg-warning/10 p-3 text-xs text-foreground">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <span>
            جداول Primavera P6 غير مطبّقة بعد على قاعدة البيانات (Migration{" "}
            <code className="font-mono">20261229000010_p6_xer_schedule.sql</code>
            ). لا تزال المعاينة المحلية متاحة بالكامل في المتصفح.
          </span>
        </div>
      ) : null}

      {loadError ? (
        <div className="rounded-xl border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
          {loadError}
        </div>
      ) : null}

      {errorMsg ? (
        <div className="flex items-start gap-2 rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm text-danger">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      {successMsg ? (
        <div className="flex items-start gap-2 rounded-xl border border-success/40 bg-success/10 p-3 text-sm text-success">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      ) : null}

      {/* Drag & drop uploader */}
      {canWrite && !isPreviewMode ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            handleFile(e.dataTransfer.files?.[0]);
          }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
            isDragging
              ? "border-primary bg-primary/5"
              : "border-border bg-muted/30 hover:border-primary/60 hover:bg-muted/60"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".xer,text/plain"
            className="hidden"
            onChange={(e) => handleFile(e.target.files?.[0])}
          />
          {parsing ? (
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
          ) : (
            <FileUp className="h-8 w-8 text-primary dark:text-accent" />
          )}
          <p className="mt-2 text-sm font-semibold text-foreground">
            {parsing ? tXer("btn_parsing", locale) : tXer("drop_title", locale)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {tXer("drop_hint", locale)}
          </p>
        </div>
      ) : null}

      {/* Preview Confirmation Bar */}
      {isPreviewMode ? (
        <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">
                {fileName} — {preview.selectedProject.projShortName}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Encoding: <span className="font-mono">{preview.encodingUsed}</span> • SHA-256:{" "}
                <span className="font-mono">{fileSha256.slice(0, 12)}…</span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={resetPreview}
                disabled={importing}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" />
                {tXer("btn_cancel_preview", locale)}
              </button>
              <button
                type="button"
                onClick={handleConfirmImport}
                disabled={importing || Boolean(schemaMissing)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {importing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {importProgress || tXer("btn_importing", locale)}
                  </>
                ) : (
                  <>
                    <Upload className="h-3.5 w-3.5" />
                    {tXer("btn_confirm_import", locale)}
                  </>
                )}
              </button>
            </div>
          </div>

          {preview.availableProjects.length > 1 ? (
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-medium text-foreground" htmlFor="p6-project-select">
                {tXer("select_project_label", locale)}
              </label>
              <select
                id="p6-project-select"
                value={selectedProjId ?? preview.selectedProject.p6ProjId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedProjId(nextId);
                  if (rawBytes) {
                    runParse(rawBytes, encodingChoice, nextId);
                  }
                }}
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
              >
                {preview.availableProjects.map((p) => (
                  <option key={p.p6ProjId} value={p.p6ProjId}>
                    {p.projShortName} (ID: {p.p6ProjId})
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Summary KPIs */}
      {displaySummary ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-xl border border-border bg-background p-3">
            <p className="text-[11px] text-muted-foreground">{tXer("kpi_tasks", locale)}</p>
            <p className="mt-1 text-lg font-bold text-foreground">{displaySummary.taskCount}</p>
          </div>
          <div className="rounded-xl border border-border bg-background p-3">
            <p className="text-[11px] text-muted-foreground">{tXer("kpi_critical", locale)}</p>
            <p className="mt-1 text-lg font-bold text-danger">{displaySummary.criticalCount}</p>
          </div>
          <div className="rounded-xl border border-border bg-background p-3">
            <p className="text-[11px] text-muted-foreground">{tXer("kpi_milestones", locale)}</p>
            <p className="mt-1 text-lg font-bold text-primary dark:text-accent">
              {displaySummary.milestoneCount}
            </p>
          </div>
          <div className="rounded-xl border border-border bg-background p-3">
            <p className="text-[11px] text-muted-foreground">
              {tXer("kpi_duration_days", locale)}
            </p>
            <p className="mt-1 text-lg font-bold text-foreground">
              {displaySummary.calendarDaysDuration ?? "N/A"}
            </p>
          </div>
          <div className="rounded-xl border border-border bg-background p-3">
            <p className="text-[11px] text-muted-foreground">{tXer("kpi_data_date", locale)}</p>
            <p className="mt-1 text-sm font-semibold text-foreground">
              {displaySummary.dataDate ?? "N/A"}
            </p>
          </div>
          <div className="rounded-xl border border-border bg-background p-3">
            <p className="text-[11px] text-muted-foreground">{tXer("kpi_date_range", locale)}</p>
            <p className="mt-1 text-xs font-semibold text-foreground">
              {displaySummary.rangeStart ?? "—"} → {displaySummary.rangeEnd ?? "—"}
            </p>
          </div>
        </div>
      ) : !isPreviewMode ? (
        <div className="rounded-xl border border-border bg-background p-6 text-center text-sm text-muted-foreground">
          {tXer("empty_schedule", locale)}
        </div>
      ) : null}

      {/* Warnings */}
      {displaySummary && displaySummary.warnings.length > 0 ? (
        <div className="space-y-2 rounded-xl border border-warning/40 bg-warning/10 p-3.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-warning">
            <AlertTriangle className="h-4 w-4" />
            <span>{tXer("warnings_title", locale)}</span>
          </div>
          <ul className="space-y-1 text-xs text-foreground">
            {displaySummary.warnings.map((w, idx) => (
              <li key={`${w.code}-${idx}`}>
                • {locale === "en" ? w.messageEn : w.messageAr}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Filters & Table */}
      {activeRows.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", tXer("filter_all", locale)],
                  ["critical", tXer("filter_critical", locale)],
                  ["near_critical", tXer("filter_near_critical", locale)],
                  ["milestones", tXer("filter_milestones", locale)],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setFilter(key);
                    setPage(1);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    filter === key
                      ? "bg-primary text-primary-foreground"
                      : "border border-border bg-background text-foreground hover:bg-muted"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative">
                <FolderTree className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <select
                  value={wbsFilter}
                  onChange={(e) => {
                    setWbsFilter(e.target.value);
                    setPage(1);
                  }}
                  className="w-full rounded-lg border border-border bg-background py-1.5 pe-3 ps-8 text-xs text-foreground sm:w-52"
                >
                  <option value="all">{tXer("filter_wbs_all", locale)}</option>
                  {activeWbsOptions.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder={tXer("search_placeholder", locale)}
                  className="w-full rounded-lg border border-border bg-background py-1.5 pe-3 ps-8 text-xs text-foreground sm:w-56"
                />
              </div>
              <ExportButtons
                size="xs"
                locale={locale}
                disabled={filteredRows.length === 0}
                onExportXlsx={() => {
                  const columns = getP6ActivityExportColumns(locale, (taskId) =>
                    (predCountMap.get(taskId) ?? []).join("; ")
                  );
                  downloadXlsx({
                    report: "XER_Activities",
                    scope: activeBatch?.proj_short_name ?? projectId.slice(0, 8),
                    locale,
                    sheets: [
                      asWorkbookSheet({
                        name: tExport("sheet_xer_activities", locale),
                        columns,
                        rows: filteredRows,
                      }),
                    ],
                  });
                }}
                onExportCsv={() => {
                  const columns = getP6ActivityExportColumns(locale, (taskId) =>
                    (predCountMap.get(taskId) ?? []).join("; ")
                  );
                  downloadCsv({
                    report: "XER_Activities",
                    scope: activeBatch?.proj_short_name ?? projectId.slice(0, 8),
                    locale,
                    columns,
                    rows: filteredRows,
                  });
                }}
              />
              {!isPreviewMode && activeBatch ? (
                <Link
                  href={`/print/schedule/${projectId}?filter=${encodeURIComponent(filter)}&wbs=${encodeURIComponent(wbsFilter)}&q=${encodeURIComponent(search)}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] font-semibold text-foreground transition-colors hover:bg-muted print:hidden"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>{locale === "en" ? "Print A4" : "طباعة A4"}</span>
                </Link>
              ) : null}
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="min-w-full divide-y divide-border text-xs">
              <thead className="bg-muted/60 text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5 text-start font-semibold">
                    {tXer("col_code", locale)}
                  </th>
                  <th className="px-3 py-2.5 text-start font-semibold">
                    {tXer("col_name", locale)}
                  </th>
                  <th className="px-3 py-2.5 text-start font-semibold">
                    {tXer("col_planned", locale)}
                  </th>
                  <th className="px-3 py-2.5 text-start font-semibold">
                    {tXer("col_duration", locale)}
                  </th>
                  <th className="px-3 py-2.5 text-start font-semibold">
                    {tXer("col_float", locale)}
                  </th>
                  <th className="px-3 py-2.5 text-start font-semibold">
                    {tXer("col_criticality", locale)}
                  </th>
                  <th className="px-3 py-2.5 text-start font-semibold">
                    {tXer("col_preds", locale)}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-card">
                {pageRows.map((row) => {
                  const preds = predCountMap.get(row.p6_task_id) ?? [];
                  return (
                    <tr key={row.id} className="hover:bg-muted/40">
                      <td className="whitespace-nowrap px-3 py-2 font-mono font-medium text-foreground">
                        {row.task_code}
                      </td>
                      <td className="max-w-xs px-3 py-2 text-foreground">
                        <div className="font-medium">{row.task_name}</div>
                        {row.wbs_name ? (
                          <div className="truncate text-[11px] text-muted-foreground">
                            {row.wbs_short_name ? `${row.wbs_short_name} · ` : ""}
                            {row.wbs_name}
                          </div>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                        {row.target_start_date ?? row.early_start_date ?? "—"} →{" "}
                        {row.target_end_date ?? row.early_end_date ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                        {formatDurationLabel(
                          row.target_drtn_hr_cnt,
                          row.target_duration_work_days,
                          row.day_hr_cnt,
                          locale
                        )}{" "}
                        /{" "}
                        {formatDurationLabel(
                          row.remain_drtn_hr_cnt,
                          row.remain_duration_work_days,
                          row.day_hr_cnt,
                          locale
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-medium text-foreground">
                        {formatFloatLabel(
                          row.total_float_hr_cnt,
                          row.total_float_work_days,
                          row.day_hr_cnt,
                          locale
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        {criticalBadge(row, locale)}
                      </td>
                      <td className="max-w-[180px] truncate px-3 py-2 font-mono text-[11px] text-muted-foreground">
                        {preds.length > 0 ? preds.join(", ") : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {totalPages > 1 ? (
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {filteredRows.length} نشاط • صفحة {safePage} من {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 font-medium text-foreground disabled:opacity-40"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                  {tXer("prev_page", locale)}
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 font-medium text-foreground disabled:opacity-40"
                >
                  {tXer("next_page", locale)}
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Batch History */}
      {!isPreviewMode && batches.length > 1 ? (
        <div className="space-y-2 border-t border-border pt-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
            <History className="h-4 w-4" />
            <span>{tXer("batches_title", locale)}</span>
          </div>
          <div className="space-y-2">
            {batches.map((b) => (
              <div
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-foreground">{b.file_name}</span>{" "}
                  <span className="text-muted-foreground">
                    ({b.proj_short_name} • {b.task_count} نشاط • Data Date:{" "}
                    {b.data_date ?? "N/A"})
                  </span>
                </div>
                {b.is_active ? (
                  <span className="rounded-md bg-success/15 px-2 py-0.5 text-[11px] font-semibold text-success">
                    {tXer("badge_active", locale)}
                  </span>
                ) : canWrite ? (
                  <button
                    type="button"
                    disabled={activatingId === b.id}
                    onClick={() => handleReactivateBatch(b.id)}
                    className="rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] font-semibold text-foreground hover:bg-muted disabled:opacity-50"
                  >
                    {activatingId === b.id
                      ? "..."
                      : tXer("btn_activate_batch", locale)}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
