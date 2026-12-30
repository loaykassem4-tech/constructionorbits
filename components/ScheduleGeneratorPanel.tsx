"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CalendarClock,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  GitBranch,
  Lock,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import { serializeGeneratedScheduleXlsxBytes } from "@/lib/schedule-excel-export";
import {
  exportGeneratedScheduleToXer,
  type XerExportEncoding,
} from "@/lib/xer-exporter";
import {
  activateGeneratedScheduleDraftAction,
  saveGeneratedScheduleDraftAction,
} from "@/app/(dashboard)/projects/[id]/activities/schedule-generator-actions";
import { useLanguage } from "@/components/LanguageProvider";
import type { CpmPredType } from "@/lib/cpm-engine";
import type { FridayCompensationPolicy } from "@/lib/saudi-calendar";
import {
  computeDraftDiff,
  generateScheduleFromBoq,
  normalizeUnit,
  reapplyOverridesByUid,
  validateCandidateLink,
  type ActivityLinkOverride,
  type ActivityUserOverride,
  type TradeLinkOverride,
} from "@/lib/schedule-generator";
import type { ScheduleGeneratorContextPayload } from "@/lib/schedule-generator-data";
import {
  DEFAULT_TRADE_SEQUENCE,
  getTradeLabel,
  TRADE_KEYS,
  type ScheduleTradeKey,
  type TradeKey,
} from "@/lib/trade-sequence";

type RowFilter = "all" | "needs_duration" | "has_warnings";

interface StoredDraftState {
  boqVersion: number;
  projectStartDate: string;
  dayHrCnt: number;
  fridayCompensation: FridayCompensationPolicy;
  tradeSequence: TradeKey[];
  tradeLinkOverrides: TradeLinkOverride[];
  activityLinkOverrides: ActivityLinkOverride[];
  overridesByBoqUid: Record<string, ActivityUserOverride>;
}

function getStorageKey(userId: string, projectId: string, boqVersion: number): string {
  return `coc:sched-gen:${userId}:${projectId}:v${boqVersion}`;
}

function getLatestKeyPrefix(userId: string, projectId: string): string {
  return `coc:sched-gen:${userId}:${projectId}:v`;
}

function triggerBytesDownload(bytes: Uint8Array, filename: string, mime: string) {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function readInitialStoredState(
  userId: string,
  context: ScheduleGeneratorContextPayload
): {
  stored: Partial<StoredDraftState> | null;
  matchedOverrides: Record<string, ActivityUserOverride>;
  unmatchedUids: string[];
} {
  if (typeof window === "undefined" || !context.canGenerateAndSave || context.latestBoqVersion <= 0) {
    return { stored: null, matchedOverrides: {}, unmatchedUids: [] };
  }
  try {
    const exactKey = getStorageKey(userId, context.projectId, context.latestBoqVersion);
    const raw = window.localStorage.getItem(exactKey);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredDraftState>;
      return {
        stored: parsed,
        matchedOverrides:
          parsed.overridesByBoqUid && typeof parsed.overridesByBoqUid === "object"
            ? parsed.overridesByBoqUid
            : {},
        unmatchedUids: [],
      };
    }
    const prefix = getLatestKeyPrefix(userId, context.projectId);
    let bestVer = 0;
    let bestRaw: string | null = null;
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      const ver = Number(k.slice(prefix.length));
      if (Number.isInteger(ver) && ver > bestVer && ver < context.latestBoqVersion) {
        bestVer = ver;
        bestRaw = window.localStorage.getItem(k);
      }
    }
    if (bestRaw) {
      const parsed = JSON.parse(bestRaw) as Partial<StoredDraftState>;
      if (parsed.overridesByBoqUid) {
        const currentUids = context.boqLines.map((l) => l.boqLineUid);
        const { matched, unmatchedUids } = reapplyOverridesByUid(
          parsed.overridesByBoqUid,
          currentUids
        );
        return { stored: null, matchedOverrides: matched, unmatchedUids };
      }
    }
  } catch {
    // Ignore storage errors (private browsing / quota)
  }
  return { stored: null, matchedOverrides: {}, unmatchedUids: [] };
}

export function ScheduleGeneratorPanel({
  userId,
  context,
}: {
  userId: string;
  context: ScheduleGeneratorContextPayload;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isAr = locale === "ar";

  const initialCache = useMemo(
    () => readInitialStoredState(userId, context),
    // Read once per project/BOQ version
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userId, context.projectId, context.latestBoqVersion]
  );

  const [projectStartDate, setProjectStartDate] = useState<string>(
    initialCache.stored?.projectStartDate ??
      context.existingDraft?.projectStartDate ??
      context.defaultStartDate
  );
  const [dayHrCnt, setDayHrCnt] = useState<number>(
    initialCache.stored?.dayHrCnt && initialCache.stored.dayHrCnt > 0
      ? initialCache.stored.dayHrCnt
      : Number(context.existingDraft?.calendarConfig?.dayHrCnt) > 0
        ? Number(context.existingDraft?.calendarConfig?.dayHrCnt)
        : 8
  );
  const [fridayComp, setFridayComp] = useState<FridayCompensationPolicy>(
    initialCache.stored?.fridayCompensation ??
      (context.existingDraft?.calendarConfig?.fridayCompensation as FridayCompensationPolicy) ??
      "saturday"
  );
  const [tradeSequence, setTradeSequence] = useState<TradeKey[]>(
    Array.isArray(initialCache.stored?.tradeSequence) &&
      initialCache.stored.tradeSequence.length > 0
      ? initialCache.stored.tradeSequence
      : context.existingDraft?.tradeSequence?.length
        ? context.existingDraft.tradeSequence
        : [...DEFAULT_TRADE_SEQUENCE]
  );
  const [tradeLinkOverrides, setTradeLinkOverrides] = useState<TradeLinkOverride[]>(
    Array.isArray(initialCache.stored?.tradeLinkOverrides)
      ? initialCache.stored.tradeLinkOverrides
      : context.existingDraft?.tradeLinks ?? []
  );
  const [activityLinkOverrides, setActivityLinkOverrides] = useState<
    ActivityLinkOverride[]
  >(
    Array.isArray(initialCache.stored?.activityLinkOverrides)
      ? initialCache.stored.activityLinkOverrides
      : []
  );
  const [overridesByBoqUid, setOverridesByBoqUid] = useState<
    Record<string, ActivityUserOverride>
  >(initialCache.matchedOverrides);
  const unmatchedUids = initialCache.unmatchedUids;

  // UI state
  const [rowFilter, setRowFilter] = useState<RowFilter>("all");
  const [selectedUids, setSelectedUids] = useState<Set<string>>(new Set());
  const [bulkRate, setBulkRate] = useState<string>("");
  const [bulkDuration, setBulkDuration] = useState<string>("");
  const [bulkMsg, setBulkMsg] = useState<string | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  const [saving, setSaving] = useState(false);
  const [activating, setActivating] = useState(false);
  const [xerEncoding, setXerEncoding] = useState<XerExportEncoding>("windows-1256");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Manual link builder
  const [newPred, setNewPred] = useState("");
  const [newSucc, setNewSucc] = useState("");
  const [newType, setNewType] = useState<CpmPredType>("PR_FS");
  const [newLag, setNewLag] = useState("0");
  const [linkError, setLinkError] = useState<string | null>(null);

  const missingInputRefs = useRef<Map<string, HTMLInputElement>>(new Map());

  // Persist unfinished inline edits to localStorage (no cost data)
  useEffect(() => {
    if (!context.canGenerateAndSave || context.latestBoqVersion <= 0) {
      return;
    }
    try {
      const payload: StoredDraftState = {
        boqVersion: context.latestBoqVersion,
        projectStartDate,
        dayHrCnt,
        fridayCompensation: fridayComp,
        tradeSequence,
        tradeLinkOverrides,
        activityLinkOverrides,
        overridesByBoqUid,
      };
      window.localStorage.setItem(
        getStorageKey(userId, context.projectId, context.latestBoqVersion),
        JSON.stringify(payload)
      );
    } catch {
      // Ignore storage errors
    }
  }, [
    userId,
    context.canGenerateAndSave,
    context.projectId,
    context.latestBoqVersion,
    projectStartDate,
    dayHrCnt,
    fridayComp,
    tradeSequence,
    tradeLinkOverrides,
    activityLinkOverrides,
    overridesByBoqUid,
  ]);

  const existingCodesByBoqUid = useMemo(() => {
    const map: Record<string, string> = {};
    const source = context.existingDraft ?? context.existingActive;
    if (source) {
      for (const a of source.activities) {
        if (a.boq_line_uid) {
          map[a.boq_line_uid] = a.activity_code;
        }
      }
    }
    return map;
  }, [context.existingDraft, context.existingActive]);

  const generated = useMemo(() => {
    if (!context.canGenerateAndSave || context.boqLines.length === 0) return null;
    return generateScheduleFromBoq({
      projectId: context.projectId,
      projectName: context.projectName,
      boqVersion: context.latestBoqVersion,
      projectStartDate,
      dataDate: context.todayIso,
      boqLines: context.boqLines,
      productivityRates: context.productivityRates,
      existingCodesByBoqUid,
      overridesByBoqUid,
      tradeSequence,
      tradeLinkOverrides,
      activityLinkOverrides,
      dayHrCnt,
      saudiCalendarOptions: {
        dayHrCnt,
        fridayCompensation: fridayComp,
      },
    });
  }, [
    context.canGenerateAndSave,
    context.projectId,
    context.projectName,
    context.latestBoqVersion,
    context.boqLines,
    context.productivityRates,
    context.todayIso,
    projectStartDate,
    existingCodesByBoqUid,
    overridesByBoqUid,
    tradeSequence,
    tradeLinkOverrides,
    activityLinkOverrides,
    dayHrCnt,
    fridayComp,
  ]);

  const diff = useMemo(() => {
    if (!generated || !context.existingDraft) return null;
    return computeDraftDiff(
      context.existingDraft.activities.map((a) => ({
        activityCode: a.activity_code,
        boqLineUid: a.boq_line_uid,
        taskName: a.task_name,
        durationDays: a.duration_days,
        wbsTrade: a.wbs_trade,
        crews: a.crews,
        productivityRate: a.productivity_rate,
      })),
      generated.activities.map((a) => ({
        activityCode: a.activityCode,
        boqLineUid: a.boqLineUid,
        taskName: a.taskName,
        durationDays: a.durationDays,
        wbsTrade: a.wbsTrade,
        crews: a.crews,
        productivityRate: a.productivityRate,
      }))
    );
  }, [generated, context.existingDraft]);

  const taskActivities = useMemo(
    () => generated?.activities.filter((a) => a.taskType === "TT_Task") ?? [],
    [generated]
  );

  const filteredTasks = useMemo(() => {
    return taskActivities.filter((a) => {
      if (rowFilter === "needs_duration" && !a.needsDuration) return false;
      if (rowFilter === "has_warnings" && a.warnings.length === 0) return false;
      return true;
    });
  }, [taskActivities, rowFilter]);

  function handleExportXer() {
    if (!generated || !generated.isExportAllowed || !context.canGenerateAndSave) return;
    const res = exportGeneratedScheduleToXer({
      projectShortName: context.projectCode || "COC-PROJ",
      projectName: context.projectName || "COC Project",
      dataDate: generated.dataDate,
      projectStartDate: generated.projectStartDate,
      exportDate: context.todayIso,
      dayHrCnt: generated.dayHrCnt,
      activities: generated.activities,
      links: generated.links,
      encoding: xerEncoding,
      locale,
    });
    triggerBytesDownload(
      res.bytes,
      `COC_Schedule_${context.projectCode || "Project"}_${generated.dataDate}.xer`,
      "application/octet-stream"
    );
    if (res.warnings.length > 0) {
      setStatusMsg(
        isAr
          ? `تم تصدير XER (${res.encodingUsed}) مع تنبيه أحرف غير مدعومة.`
          : `Exported .xer (${res.encodingUsed}) with unrepresentable character warning.`
      );
    }
  }

  function handleExportExcel() {
    if (!generated || !generated.isExportAllowed) return;
    const bytes = serializeGeneratedScheduleXlsxBytes({
      result: generated,
      projectName: context.projectName || "Project",
      projectCode: context.projectCode || "COC",
      locale,
    });
    triggerBytesDownload(
      bytes,
      `COC_ActivityList_${context.projectCode || "Project"}_${generated.dataDate}.xlsx`,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
  }

  function updateOverride(uid: string, patch: Partial<ActivityUserOverride>) {
    setOverridesByBoqUid((prev) => ({
      ...prev,
      [uid]: {
        ...(prev[uid] ?? {}),
        ...patch,
      },
    }));
  }

  function focusNextMissing(currentUid: string) {
    const missingList = taskActivities.filter((a) => a.needsDuration && a.boqLineUid);
    const idx = missingList.findIndex((a) => a.boqLineUid === currentUid);
    const next = missingList[idx + 1] ?? missingList[0];
    if (next?.boqLineUid) {
      const el = missingInputRefs.current.get(next.boqLineUid);
      el?.focus();
      el?.select();
    }
  }

  function handleMoveTrade(idx: number, delta: -1 | 1) {
    const target = idx + delta;
    if (target < 0 || target >= tradeSequence.length) return;
    const copy = [...tradeSequence];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    setTradeSequence(copy);
  }

  function handleResetTemplate() {
    setTradeSequence([...DEFAULT_TRADE_SEQUENCE]);
    setTradeLinkOverrides([]);
    setActivityLinkOverrides([]);
    setLinkError(null);
  }

  function handleUpdateTradeLink(
    fromTrade: TradeKey,
    toTrade: TradeKey,
    patch: Partial<TradeLinkOverride>
  ) {
    setTradeLinkOverrides((prev) => {
      const key = `${fromTrade}->${toTrade}`;
      const existing = prev.find((l) => `${l.fromTrade}->${l.toTrade}` === key);
      const next: TradeLinkOverride = {
        fromTrade,
        toTrade,
        type: patch.type ?? existing?.type ?? "PR_FS",
        lagDays: patch.lagDays ?? existing?.lagDays ?? 0,
        removed: patch.removed ?? existing?.removed ?? false,
      };
      return [...prev.filter((l) => `${l.fromTrade}->${l.toTrade}` !== key), next];
    });
  }

  function handleBulkApplyRate() {
    setBulkMsg(null);
    const rateNum = Number(bulkRate);
    if (!Number.isFinite(rateNum) || rateNum <= 0) {
      setBulkMsg(isAr ? "أدخل معدل إنتاجية موجباً." : "Enter a positive daily rate.");
      return;
    }
    const chosen = taskActivities.filter(
      (a) => a.boqLineUid && selectedUids.has(a.boqLineUid)
    );
    if (chosen.length === 0) {
      setBulkMsg(isAr ? "حدد نشاطاً واحداً على الأقل." : "Select at least one row.");
      return;
    }
    const units = new Set(chosen.map((a) => normalizeUnit(a.unit)));
    if (units.size > 1) {
      setBulkMsg(
        isAr
          ? "لا يمكن تطبيق نفس المعدل على وحدات مختلفة؛ اختر بنوداً بنفس الوحدة."
          : "Cannot bulk-apply a rate across different units; select rows with the same unit."
      );
      return;
    }
    setOverridesByBoqUid((prev) => {
      const next = { ...prev };
      for (const a of chosen) {
        if (!a.boqLineUid) continue;
        next[a.boqLineUid] = {
          ...(next[a.boqLineUid] ?? {}),
          inlineDailyRatePerCrew: rateNum,
          manualDurationDays: null,
        };
      }
      return next;
    });
    setBulkMsg(
      isAr
        ? `تم تطبيق المعدل (${rateNum}) على ${chosen.length} نشاط.`
        : `Applied rate ${rateNum} to ${chosen.length} row(s).`
    );
  }

  function handleBulkApplyDuration() {
    setBulkMsg(null);
    const durNum = Math.round(Number(bulkDuration));
    if (!Number.isFinite(durNum) || durNum < 1) {
      setBulkMsg(isAr ? "أدخل مدة (1 يوم على الأقل)." : "Enter a duration of at least 1 day.");
      return;
    }
    const chosen = taskActivities.filter(
      (a) => a.boqLineUid && selectedUids.has(a.boqLineUid)
    );
    if (chosen.length === 0) {
      setBulkMsg(isAr ? "حدد نشاطاً واحداً على الأقل." : "Select at least one row.");
      return;
    }
    setOverridesByBoqUid((prev) => {
      const next = { ...prev };
      for (const a of chosen) {
        if (!a.boqLineUid) continue;
        next[a.boqLineUid] = {
          ...(next[a.boqLineUid] ?? {}),
          manualDurationDays: durNum,
          inlineDailyRatePerCrew: null,
        };
      }
      return next;
    });
    setBulkMsg(
      isAr
        ? `تم تطبيق المدة (${durNum} يوم) على ${chosen.length} نشاط.`
        : `Applied ${durNum}d duration to ${chosen.length} row(s).`
    );
  }

  function handleAddManualLink() {
    setLinkError(null);
    if (!generated || !newPred || !newSucc) return;
    const lag = Math.round(Number(newLag) || 0);
    const check = validateCandidateLink({
      activityCodes: generated.activities.map((a) => a.activityCode),
      existingLinks: generated.links,
      candidate: {
        predecessorCode: newPred,
        successorCode: newSucc,
        predType: newType,
        lagDays: lag,
      },
    });
    if (!check.ok) {
      const msg =
        check.code === "SELF_LINK"
          ? isAr
            ? "مرفوض: لا يمكن ربط النشاط بنفسه."
            : "Rejected: self-link is not allowed."
          : check.code === "DUPLICATE_LINK"
            ? isAr
              ? "مرفوض: هذه العلاقة موجودة مسبقاً."
              : "Rejected: duplicate link already exists."
            : check.code === "CYCLE_DETECTED"
              ? isAr
                ? `مرفوض: هذه العلاقة تُنشئ حلقة منطقية (${(check.cycleNodes ?? []).join(", ")}).`
                : `Rejected: this link creates a cycle (${(check.cycleNodes ?? []).join(", ")}).`
              : isAr
                ? "مرفوض: أحد النشاطين غير موجود."
                : "Rejected: activity not found.";
      setLinkError(msg);
      return;
    }
    setActivityLinkOverrides((prev) => [
      ...prev,
      {
        predecessorCode: newPred,
        successorCode: newSucc,
        type: newType,
        lagDays: lag,
      },
    ]);
    setNewPred("");
    setNewSucc("");
    setNewLag("0");
  }

  async function handleSaveDraft() {
    if (!generated || !generated.isSaveAllowed) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setSaving(true);
    try {
      const res = await saveGeneratedScheduleDraftAction({
        projectId: context.projectId,
        boqVersion: generated.boqVersion,
        dataDate: generated.dataDate,
        projectStartDate: generated.projectStartDate,
        calendarConfig: { dayHrCnt, fridayCompensation: fridayComp },
        tradeSequence: generated.tradeSequence,
        tradeLinks: generated.activeTradeLinks,
        warnings: generated.warnings,
        activities: generated.activities.map((a) => ({
          activityCode: a.activityCode,
          boqLineUid: a.boqLineUid,
          boqItemId: a.boqItemId,
          boqVersion: a.boqVersion,
          wbsTrade: a.wbsTrade,
          wbsCategory: a.wbsCategory,
          taskType: a.taskType,
          taskName: a.taskName,
          plannedQty: a.plannedQty,
          unit: a.unit,
          productivityRate: a.productivityRate,
          rateSource: a.rateSource,
          crews: a.crews,
          durationDays: a.durationDays,
          manualReason: a.manualReason,
          assumptions: a.assumptions,
          warnings: a.warnings,
          sortOrder: a.sortOrder,
        })),
        links: generated.links.map((l) => ({
          predecessorCode: l.predecessorCode,
          successorCode: l.successorCode,
          predType: l.predType,
          lagDays: l.lagDays,
          linkSource: l.linkSource,
          isAssumed: l.isAssumed,
        })),
      });
      if (!res.ok) {
        setErrorMsg(res.message);
      } else {
        setStatusMsg(res.message);
        setShowDiff(false);
        router.refresh();
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleActivateDraft() {
    if (!context.existingDraft) return;
    const confirmed = window.confirm(
      isAr
        ? "هل أنت متأكد من تفعيل مسودة الجدول الزمني؟ سيصبح هذا الإصدار النشط للجدول المولّد (لن يتم المساس بجداول P6 المستوردة)."
        : "Activate this generated schedule draft? It will become the active generated schedule (imported P6 schedules are untouched)."
    );
    if (!confirmed) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setActivating(true);
    try {
      const res = await activateGeneratedScheduleDraftAction({
        projectId: context.projectId,
        draftId: context.existingDraft.id,
      });
      if (!res.ok) {
        setErrorMsg(res.message);
      } else {
        setStatusMsg(res.message);
        router.refresh();
      }
    } finally {
      setActivating(false);
    }
  }

  // Read-only view for site_engineer (assigned projects only, zero cost data, no generate/save)
  if (!context.canGenerateAndSave) {
    const saved = context.existingActive ?? context.existingDraft;
    if (!saved) return null;
    return (
      <section className="space-y-3 rounded-2xl border border-border bg-card p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-primary dark:text-accent" />
            <h2 className="text-lg font-bold text-foreground">
              {isAr ? "الجدول الزمني المولّد من جدول الكميات" : "BOQ-Generated Schedule"}
            </h2>
            <span className="rounded bg-muted px-2 py-0.5 text-xs font-semibold uppercase text-muted-foreground">
              {saved.status}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground" dir="ltr">
              BOQ v{saved.boqVersion} · Start: {saved.projectStartDate}
            </span>
            <Link
              href={`/print/schedule/${context.projectId}?source=generated`}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2 py-1 text-xs font-semibold hover:bg-muted"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>A4</span>
            </Link>
          </div>
        </div>
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-xs">
            <thead className="bg-muted/60 text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-start">{isAr ? "الرمز" : "Code"}</th>
                <th className="px-3 py-2 text-start">{isAr ? "النشاط" : "Activity"}</th>
                <th className="px-3 py-2 text-start">{isAr ? "التخصص" : "Trade"}</th>
                <th className="px-3 py-2 text-end">{isAr ? "المدة (يوم)" : "Duration (d)"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {saved.activities.map((a) => (
                <tr key={a.activity_code}>
                  <td className="px-3 py-2 font-mono font-semibold">{a.activity_code}</td>
                  <td className="px-3 py-2">{a.task_name}</td>
                  <td className="px-3 py-2">{getTradeLabel(a.wbs_trade as ScheduleTradeKey, locale)}</td>
                  <td className="px-3 py-2 text-end font-mono">{a.duration_days}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label={isAr ? "مولد الجدول الزمني من جدول الكميات" : "BOQ Schedule Generator"}
      className="space-y-4 rounded-2xl border border-border bg-card p-4 shadow-xs sm:p-6"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary dark:text-accent" />
            <h2 className="text-lg font-bold tracking-tight text-foreground">
              {isAr
                ? "مولد الجدول الزمني الحتمي (من BOQ — مراجعة قبل الحفظ)"
                : "Deterministic BOQ Schedule Generator (Review Before Save)"}
            </h2>
            {context.latestBoqVersion > 0 ? (
              <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">
                BOQ v{context.latestBoqVersion}
              </span>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {isAr
              ? "القيم المدخلة داخل الجدول تُطبّق على هذه الجدولة فقط ولا تُعدّل جدول معدلات الإنتاجية الرئيسي."
              : "Inline rates and durations apply to this schedule only — they never modify the master productivity_rates table."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* XER Export (admin, pm, tech_office ONLY; locked if missing duration) */}
          <div className="inline-flex items-center overflow-hidden rounded-xl border border-border bg-background">
            <select
              value={xerEncoding}
              onChange={(e) => setXerEncoding(e.target.value as XerExportEncoding)}
              aria-label="XER encoding"
              className="border-e border-border bg-muted/40 px-2 py-2 text-[11px] font-medium text-foreground"
            >
              <option value="windows-1256">Win-1256</option>
              <option value="utf-8">UTF-8</option>
            </select>
            <button
              type="button"
              onClick={handleExportXer}
              disabled={!generated?.isExportAllowed}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>.xer</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={!generated?.isExportAllowed}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-2.5 py-2 text-xs font-semibold text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>Excel</span>
          </button>

          {(context.existingDraft || context.existingActive) ? (
            <Link
              href={`/print/schedule/${context.projectId}?source=generated`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-2.5 py-2 text-xs font-semibold text-foreground hover:bg-muted"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>A4</span>
            </Link>
          ) : null}

          {context.existingDraft ? (
            <button
              type="button"
              onClick={handleActivateDraft}
              disabled={activating}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-600/40 bg-emerald-600/10 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-600/20 disabled:opacity-50 dark:text-emerald-300"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{isAr ? "تفعيل المسودة" : "Activate Draft"}</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => {
              if (context.existingDraft && diff?.hasChanges && !showDiff) {
                setShowDiff(true);
              } else {
                void handleSaveDraft();
              }
            }}
            disabled={!generated?.isSaveAllowed || saving || Boolean(context.schemaMissing)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {generated?.isSaveAllowed ? <Save className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
            <span>
              {saving
                ? isAr
                  ? "جارٍ الحفظ..."
                  : "Saving..."
                : isAr
                  ? "حفظ كمسودة"
                  : "Save as Draft"}
            </span>
          </button>
        </div>
      </div>

      {context.schemaMissing ? (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
          {isAr
            ? "جداول حفظ مسودات الجدول الزمني (الترحيل 000020) غير مطبقة بعد في Supabase. يمكنك المعاينة والإكمال الآن وتُحفظ التعديلات محلياً في المتصفح."
            : "Migration 000020 is not yet applied in Supabase. Preview and inline editing still work (autosaved locally in browser); saving unlocks after applying 000020."}
        </div>
      ) : null}

      {unmatchedUids.length > 0 ? (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
          {isAr
            ? `تغير إصدار BOQ: أُعيد تطبيق القيم المطابقة، وهناك ${unmatchedUids.length} بند سابق لم يعد موجوداً.`
            : `BOQ version changed: matched overrides were re-applied; ${unmatchedUids.length} previous item(s) no longer match.`}
        </div>
      ) : null}

      {errorMsg ? (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-900 dark:text-red-200">
          {errorMsg}
        </div>
      ) : null}
      {statusMsg ? (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-900 dark:text-emerald-200">
          {statusMsg}
        </div>
      ) : null}

      {context.boqLines.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {isAr
            ? "لا توجد بنود BOQ لهذا المشروع لتوليد جدول زمني."
            : "No BOQ lines found for this project to generate a schedule."}
        </div>
      ) : generated ? (
        <>
          {/* Controls: Start Date, Hours/Day, Friday Comp */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">
                {isAr ? "تاريخ بداية المشروع" : "Project Start Date"}
              </span>
              <input
                type="date"
                value={projectStartDate}
                onChange={(e) => setProjectStartDate(e.target.value)}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">
                {isAr ? "ساعات العمل/اليوم" : "Working Hours / Day"}
              </span>
              <input
                type="number"
                min={1}
                max={24}
                step={0.5}
                value={dayHrCnt}
                onChange={(e) => setDayHrCnt(Math.max(1, Number(e.target.value) || 8))}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">
                {isAr ? "تعويض يوم الجمعة للإجازات الوطنية" : "Friday Holiday Compensation"}
              </span>
              <select
                value={fridayComp}
                onChange={(e) => setFridayComp(e.target.value as FridayCompensationPolicy)}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
              >
                <option value="saturday">{isAr ? "السبت" : "Saturday"}</option>
                <option value="thursday">{isAr ? "الخميس" : "Thursday"}</option>
                <option value="none">{isAr ? "بدون تعويض" : "None"}</option>
              </select>
            </label>
          </div>

          {/* Summary KPIs (hidden when any duration is missing!) */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl border border-border bg-muted/40 px-3 py-2">
              <p className="text-[11px] text-muted-foreground">
                {isAr ? "تاريخ الانتهاء المتوقع" : "Computed Finish Date"}
              </p>
              <p className="text-base font-bold text-foreground" dir="ltr">
                {generated.hasMissingDuration ? "—" : generated.summary.projectFinishDate ?? "—"}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-muted/40 px-3 py-2">
              <p className="text-[11px] text-muted-foreground">
                {isAr ? "المدة الكلية (أيام عمل)" : "Total Duration (Work Days)"}
              </p>
              <p className="text-base font-bold text-foreground">
                {generated.hasMissingDuration ? "—" : generated.summary.totalDurationWorkDays ?? "—"}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-muted/40 px-3 py-2">
              <p className="text-[11px] text-muted-foreground">
                {isAr ? "الأنشطة الحرجة" : "Critical Count"}
              </p>
              <p className="text-base font-bold text-foreground">
                {generated.hasMissingDuration ? "—" : generated.summary.criticalCount ?? "—"}
              </p>
            </div>
            <div
              className={`rounded-xl border px-3 py-2 ${
                generated.hasMissingDuration
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200"
                  : "border-emerald-500/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200"
              }`}
            >
              <p className="text-[11px]">{isAr ? "تحتاج مدة زمنية" : "Needs Duration"}</p>
              <p className="text-base font-bold">
                {isAr
                  ? `${generated.summary.missingDurationCount} من ${generated.summary.totalTasks} متبقٍ`
                  : `${generated.summary.missingDurationCount} of ${generated.summary.totalTasks} remaining`}
              </p>
            </div>
          </div>

          {generated.hasMissingDuration ? (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-900 dark:text-amber-200">
              <Lock className="h-4 w-4 shrink-0" />
              <span>
                {isAr
                  ? "الحفظ وجميع الصادرات مقفلة حتى يتم إدخال مدة أو معدل إنتاجية لجميع الأنشطة (لا يتم افتراض المدة = 0 أبداً). اضغط Enter للانتقال للنشاط التالي الناقص."
                  : "Save and all exports are locked until every activity has a duration or daily rate (missing is never treated as 0). Press Enter to jump to the next missing row."}
              </span>
            </div>
          ) : null}

          {/* Diff preview before replacing existing draft */}
          {showDiff && diff ? (
            <div className="space-y-2 rounded-xl border border-primary/40 bg-primary/5 p-3.5 text-xs">
              <div className="flex items-center justify-between">
                <p className="font-bold text-foreground">
                  {isAr ? "الفروقات قبل استبدال المسودة الحالية:" : "Diff before replacing existing draft:"}
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowDiff(false)}
                    className="rounded-lg border border-border bg-card px-2.5 py-1 font-medium"
                  >
                    {isAr ? "إلغاء" : "Cancel"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveDraft()}
                    className="rounded-lg bg-primary px-2.5 py-1 font-semibold text-primary-foreground"
                  >
                    {isAr ? "تأكيد الاستبدال" : "Confirm Replace"}
                  </button>
                </div>
              </div>
              <p className="text-muted-foreground">
                +{diff.added.length} {isAr ? "مضاف" : "added"} · −{diff.removed.length}{" "}
                {isAr ? "محذوف" : "removed"} · ~{diff.changed.length} {isAr ? "معدّل" : "changed"}
              </p>
            </div>
          ) : null}

          {/* Trade Template Reorder & Links */}
          <details className="rounded-xl border border-border bg-muted/20 p-3">
            <summary className="flex cursor-pointer items-center justify-between gap-2 text-xs font-bold text-foreground">
              <span className="inline-flex items-center gap-1.5">
                <GitBranch className="h-4 w-4 text-primary dark:text-accent" />
                {isAr ? "تسلسل التخصصات والعلاقات الافتراضية" : "Trade Sequence & Inter-Trade Links"}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  handleResetTemplate();
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2 py-1 text-[11px] font-medium hover:bg-muted"
              >
                <RotateCcw className="h-3 w-3" />
                {isAr ? "استعادة القالب" : "Reset to template"}
              </button>
            </summary>
            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-muted-foreground">
                  {isAr ? "ترتيب التخصصات:" : "Trade order:"}
                </p>
                {tradeSequence.map((t, idx) => (
                  <div
                    key={t}
                    className="flex items-center justify-between rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs"
                  >
                    <span>
                      {idx + 1}. {getTradeLabel(t, locale)}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveTrade(idx, -1)}
                        className="rounded p-1 hover:bg-muted disabled:opacity-30"
                        aria-label="Move up"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === tradeSequence.length - 1}
                        onClick={() => handleMoveTrade(idx, 1)}
                        className="rounded p-1 hover:bg-muted disabled:opacity-30"
                        aria-label="Move down"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-muted-foreground">
                  {isAr ? "العلاقات بين التخصصات:" : "Active trade-to-trade links:"}
                </p>
                {generated.activeTradeLinks.length === 0 ? (
                  <p className="text-xs text-muted-foreground">—</p>
                ) : (
                  generated.activeTradeLinks.map((pair) => (
                    <div
                      key={`${pair.fromTrade}->${pair.toTrade}`}
                      className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs"
                    >
                      <span className="min-w-0 flex-1 font-medium">
                        {getTradeLabel(pair.fromTrade, locale)} →{" "}
                        {getTradeLabel(pair.toTrade, locale)}
                      </span>
                      <select
                        value={pair.type}
                        onChange={(e) =>
                          handleUpdateTradeLink(pair.fromTrade, pair.toTrade, {
                            type: e.target.value as CpmPredType,
                          })
                        }
                        className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[11px]"
                      >
                        <option value="PR_FS">FS</option>
                        <option value="PR_SS">SS</option>
                        <option value="PR_FF">FF</option>
                        <option value="PR_SF">SF</option>
                      </select>
                      <input
                        type="number"
                        value={pair.lagDays}
                        onChange={(e) =>
                          handleUpdateTradeLink(pair.fromTrade, pair.toTrade, {
                            lagDays: Math.round(Number(e.target.value) || 0),
                          })
                        }
                        className="w-14 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[11px]"
                        aria-label="Lag days"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateTradeLink(pair.fromTrade, pair.toTrade, {
                            removed: !pair.isRemoved,
                          })
                        }
                        className={`rounded p-1 ${
                          pair.isRemoved ? "text-emerald-600" : "text-red-600"
                        } hover:bg-muted`}
                        title={pair.isRemoved ? "Restore link" : "Remove link"}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Manual Activity-Level Link Add */}
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3 text-xs">
              <select
                value={newPred}
                onChange={(e) => setNewPred(e.target.value)}
                className="rounded-lg border border-border bg-card px-2 py-1 font-mono"
              >
                <option value="">{isAr ? "السابق" : "Pred"}</option>
                {generated.activities.map((a) => (
                  <option key={a.activityCode} value={a.activityCode}>
                    {a.activityCode}
                  </option>
                ))}
              </select>
              <select
                value={newSucc}
                onChange={(e) => setNewSucc(e.target.value)}
                className="rounded-lg border border-border bg-card px-2 py-1 font-mono"
              >
                <option value="">{isAr ? "اللاحق" : "Succ"}</option>
                {generated.activities.map((a) => (
                  <option key={a.activityCode} value={a.activityCode}>
                    {a.activityCode}
                  </option>
                ))}
              </select>
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value as CpmPredType)}
                className="rounded-lg border border-border bg-card px-2 py-1 font-mono"
              >
                <option value="PR_FS">FS</option>
                <option value="PR_SS">SS</option>
                <option value="PR_FF">FF</option>
                <option value="PR_SF">SF</option>
              </select>
              <input
                type="number"
                value={newLag}
                onChange={(e) => setNewLag(e.target.value)}
                className="w-16 rounded-lg border border-border bg-card px-2 py-1 font-mono"
                placeholder="Lag d"
              />
              <button
                type="button"
                onClick={handleAddManualLink}
                className="inline-flex items-center gap-1 rounded-lg bg-muted px-2.5 py-1 font-semibold hover:bg-muted/80"
              >
                <Plus className="h-3.5 w-3.5" />
                {isAr ? "إضافة علاقة" : "Add link"}
              </button>
              {linkError ? (
                <span className="font-medium text-red-600 dark:text-red-400">
                  {linkError}
                </span>
              ) : null}
            </div>
          </details>

          {/* Filters & Bulk Fill Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(["all", "needs_duration", "has_warnings"] as const).map((f) => {
                const label =
                  f === "all"
                    ? `${isAr ? "الكل" : "All"} (${taskActivities.length})`
                    : f === "needs_duration"
                      ? `${isAr ? "تحتاج مدة" : "Needs duration"} (${generated.summary.missingDurationCount})`
                      : `${isAr ? "بها تنبيهات" : "Has warnings"} (${generated.summary.warningActivityCount})`;
                return (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setRowFilter(f)}
                    aria-pressed={rowFilter === f}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                      rowFilter === f
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-foreground hover:bg-muted"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="number"
                min={0.01}
                step="any"
                value={bulkRate}
                onChange={(e) => setBulkRate(e.target.value)}
                placeholder={isAr ? "معدل جماعي" : "Bulk rate"}
                className="w-24 rounded-lg border border-border bg-background px-2 py-1"
              />
              <button
                type="button"
                onClick={handleBulkApplyRate}
                className="rounded-lg border border-border bg-muted px-2 py-1 font-medium hover:bg-muted/80"
              >
                {isAr ? "تطبيق المعدل" : "Apply rate"}
              </button>
              <input
                type="number"
                min={1}
                step={1}
                value={bulkDuration}
                onChange={(e) => setBulkDuration(e.target.value)}
                placeholder={isAr ? "مدة (يوم)" : "Bulk days"}
                className="w-24 rounded-lg border border-border bg-background px-2 py-1"
              />
              <button
                type="button"
                onClick={handleBulkApplyDuration}
                className="rounded-lg border border-border bg-muted px-2 py-1 font-medium hover:bg-muted/80"
              >
                {isAr ? "تطبيق المدة" : "Apply days"}
              </button>
            </div>
          </div>

          {bulkMsg ? (
            <p className="text-xs font-medium text-muted-foreground">{bulkMsg}</p>
          ) : null}

          {/* Editable Preview Table */}
          <div className="max-h-[460px] overflow-auto rounded-xl border border-border">
            <table className="w-full min-w-[920px] text-xs">
              <thead className="sticky top-0 z-10 bg-muted text-muted-foreground">
                <tr>
                  <th className="w-8 px-2 py-2">
                    <input
                      type="checkbox"
                      aria-label="Select all visible"
                      checked={
                        filteredTasks.length > 0 &&
                        filteredTasks.every(
                          (a) => a.boqLineUid && selectedUids.has(a.boqLineUid)
                        )
                      }
                      onChange={(e) => {
                        const next = new Set(selectedUids);
                        for (const a of filteredTasks) {
                          if (!a.boqLineUid) continue;
                          if (e.target.checked) next.add(a.boqLineUid);
                          else next.delete(a.boqLineUid);
                        }
                        setSelectedUids(next);
                      }}
                    />
                  </th>
                  <th className="px-2 py-2 text-start">{isAr ? "الرمز" : "ID"}</th>
                  <th className="px-2 py-2 text-start">{isAr ? "النشاط" : "Activity"}</th>
                  <th className="px-2 py-2 text-start">{isAr ? "التخصص" : "Trade"}</th>
                  <th className="px-2 py-2 text-end">{isAr ? "الكمية" : "Qty"}</th>
                  <th className="px-2 py-2 text-start">{isAr ? "المعدل/اليوم" : "Rate/day"}</th>
                  <th className="px-2 py-2 text-start">{isAr ? "الفرق" : "Crews"}</th>
                  <th className="px-2 py-2 text-start">{isAr ? "المدة (يوم)" : "Duration (d)"}</th>
                  <th className="px-2 py-2 text-start">{isAr ? "المصدر" : "Source"}</th>
                  <th className="px-2 py-2 text-start">{isAr ? "تنبيهات" : "Flags"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {filteredTasks.map((row) => {
                  const uid = row.boqLineUid ?? row.activityCode;
                  const ov = overridesByBoqUid[uid] ?? {};
                  return (
                    <tr
                      key={row.activityCode}
                      className={row.needsDuration ? "bg-amber-500/5" : ""}
                    >
                      <td className="px-2 py-1.5 text-center">
                        <input
                          type="checkbox"
                          checked={selectedUids.has(uid)}
                          onChange={(e) => {
                            const next = new Set(selectedUids);
                            if (e.target.checked) next.add(uid);
                            else next.delete(uid);
                            setSelectedUids(next);
                          }}
                        />
                      </td>
                      <td className="px-2 py-1.5 font-mono font-semibold">
                        {row.activityCode}
                      </td>
                      <td className="max-w-[220px] truncate px-2 py-1.5" title={row.taskName}>
                        {row.taskName}
                      </td>
                      <td className="px-2 py-1.5">
                        <select
                          value={row.wbsTrade}
                          onChange={(e) =>
                            updateOverride(uid, {
                              tradeOverride: e.target.value as ScheduleTradeKey,
                            })
                          }
                          className="rounded border border-border bg-background px-1.5 py-0.5 text-[11px]"
                        >
                          {TRADE_KEYS.map((tk) => (
                            <option key={tk} value={tk}>
                              {getTradeLabel(tk, locale)}
                            </option>
                          ))}
                          <option value="unclassified">
                            {getTradeLabel("unclassified", locale)}
                          </option>
                        </select>
                      </td>
                      <td className="px-2 py-1.5 text-end font-mono" dir="ltr">
                        {row.plannedQty} {row.unit ?? ""}
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="number"
                          min={0.01}
                          step="any"
                          value={ov.inlineDailyRatePerCrew ?? (row.rateSource === "master_rate" ? row.productivityRate ?? "" : "")}
                          placeholder={isAr ? "معدل" : "rate"}
                          onChange={(e) => {
                            const raw = e.target.value;
                            updateOverride(uid, {
                              inlineDailyRatePerCrew: raw === "" ? null : Number(raw),
                              manualDurationDays: null,
                            });
                          }}
                          className="w-20 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[11px]"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="number"
                          min={0.5}
                          step={0.5}
                          value={row.crews}
                          onChange={(e) =>
                            updateOverride(uid, {
                              crews: Math.max(0.5, Number(e.target.value) || 1),
                            })
                          }
                          className="w-14 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[11px]"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          ref={(el) => {
                            if (el && row.boqLineUid) missingInputRefs.current.set(row.boqLineUid, el);
                            else if (row.boqLineUid) missingInputRefs.current.delete(row.boqLineUid);
                          }}
                          type="number"
                          min={1}
                          step={1}
                          value={ov.manualDurationDays ?? row.durationDays ?? ""}
                          placeholder={isAr ? "مدة" : "days"}
                          onChange={(e) => {
                            const raw = e.target.value;
                            updateOverride(uid, {
                              manualDurationDays: raw === "" ? null : Number(raw),
                            });
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && row.boqLineUid) {
                              e.preventDefault();
                              focusNextMissing(row.boqLineUid);
                            }
                          }}
                          className={`w-16 rounded border px-1.5 py-0.5 font-mono text-[11px] ${
                            row.needsDuration
                              ? "border-amber-500 bg-amber-500/10"
                              : "border-border bg-background"
                          }`}
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                          {row.needsDuration ? (isAr ? "تحتاج مدة" : "needs") : row.rateSource}
                        </span>
                      </td>
                      <td className="px-2 py-1.5">
                        {row.warnings.length > 0 ? (
                          <span
                            title={row.warnings.map((w) => w.code).join(", ")}
                            className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-900 dark:text-amber-200"
                          >
                            <AlertTriangle className="h-3 w-3" />
                            {row.warnings.length}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </section>
  );
}
