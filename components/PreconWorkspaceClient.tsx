"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Ban,
  CalendarPlus,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  Lock,
  Printer,
  RotateCcw,
  Rocket,
  Send,
  Sparkles,
  Trophy,
} from "lucide-react";
import {
  addPreconAssumptionAction,
  approvePreconMethodStatementAction,
  convertPreconStudyToProjectAction,
  extendPreconValidityAction,
  recordPreconBidOutcomeAction,
  transitionPreconStudyAction,
  updatePreconStudyDetailsAction,
  upsertPreconClarificationAction,
  upsertPreconCostItemAction,
  upsertPreconMethodStatementAction,
} from "@/app/(dashboard)/precon/actions";
import { useLanguage } from "@/components/LanguageProvider";
import { PreconAttachmentsPanel } from "@/components/PreconAttachmentsPanel";
import type { AttachmentRecord } from "@/lib/attachment-types";
import {
  asWorkbookSheet,
  downloadXlsx,
  type TabularColumn,
} from "@/lib/export-tabular";
import { formatRiyadhDate, formatSAR } from "@/lib/format";
import type { UserRole } from "@/lib/permissions";
import {
  PRECON_ASSUMPTION_TYPES,
  PRECON_COST_TYPES,
  PRECON_FINISH_TIERS,
  PRECON_SCOPE_OPTIONS,
  computePreconPricing,
  isPreconStudyFrozen,
  type PreconAssumptionType,
  type PreconBidOutcome,
  type PreconCostType,
  type PreconFinishTier,
} from "@/lib/precon-pricing";
import {
  getPreconAssumptionTypeLabel,
  getPreconBidOutcomeBadgeClass,
  getPreconBidOutcomeLabel,
  getPreconCostTypeLabel,
  getPreconFinishTierLabel,
  getPreconStatusBadgeClass,
  getPreconStatusLabel,
  getPreconValidityState,
  type PreconAssumptionRow,
  type PreconClarificationRow,
  type PreconCostItemRow,
  type PreconMethodStatementRow,
  type PreconMethodTemplateRow,
  type PreconStudyRow,
} from "@/lib/precon-types";

export interface CatalogPriceOption {
  id: string;
  item_code: string;
  name_ar: string;
  name_en: string | null;
  unit: string;
  unit_price: number;
}

export function PreconWorkspaceClient({
  study,
  clarifications,
  assumptions,
  costItems,
  methodStatements,
  templates,
  attachments,
  catalogPrices,
  userRole,
  currentUserId,
  canApprove,
  riyadhToday,
}: {
  study: PreconStudyRow;
  clarifications: PreconClarificationRow[];
  assumptions: PreconAssumptionRow[];
  costItems: PreconCostItemRow[];
  methodStatements: PreconMethodStatementRow[];
  templates: PreconMethodTemplateRow[];
  attachments: AttachmentRecord[];
  catalogPrices: CatalogPriceOption[];
  userRole: UserRole;
  currentUserId: string;
  canApprove: boolean;
  riyadhToday: string;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [isPending, startTransition] = useTransition();

  const frozen = isPreconStudyFrozen(study.status);
  const vState = getPreconValidityState(
    study.valid_until,
    study.status,
    study.bid_outcome,
    riyadhToday
  );
  const isExpired = vState === "expired";
  const openBlockingCount = clarifications.filter(
    (c) => c.is_blocking && c.status === "open"
  ).length;
  const isCreatorOrSubmitter =
    study.created_by === currentUserId || study.submitted_by === currentUserId;
  const canApproveNow =
    canApprove &&
    study.status === "review" &&
    (!isCreatorOrSubmitter || userRole === "admin");

  const [tab, setTab] = useState<
    "intake" | "clarifications" | "pricing" | "methods" | "attachments"
  >("pricing");
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  // Intake / Pricing params state
  const [projectName, setProjectName] = useState(study.project_name);
  const [clientName, setClientName] = useState(study.client_name ?? "");
  const [location, setLocation] = useState(study.location ?? "");
  const [floors, setFloors] = useState(study.floors?.toString() ?? "");
  const [area, setArea] = useState(study.approx_area_sqm?.toString() ?? "");
  const [height, setHeight] = useState(study.approx_height_m?.toString() ?? "");
  const [scope, setScope] = useState<string[]>(study.scope_checklist ?? []);
  const [finishTier, setFinishTier] = useState<PreconFinishTier>(study.finish_tier);
  const [outputLanguage, setOutputLanguage] = useState<"ar" | "en" | "bilingual">(
    study.output_language
  );
  const [validUntil, setValidUntil] = useState(study.valid_until ?? "");
  const [contingencyPct, setContingencyPct] = useState(String(study.contingency_pct));
  const [overheadPct, setOverheadPct] = useState(String(study.overhead_pct));
  const [profitPct, setProfitPct] = useState(String(study.profit_pct));
  const [vatPct, setVatPct] = useState(String(study.vat_pct));

  // Clarification form
  const [cQuestion, setCQuestion] = useState("");
  const [cBlocking, setCBlocking] = useState(false);
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});

  // Assumption form
  const [aType, setAType] = useState<PreconAssumptionType>("assumption");
  const [aDesc, setADesc] = useState("");
  const [aImpact, setAImpact] = useState("");

  // Cost item form
  const [ciType, setCiType] = useState<PreconCostType>("material");
  const [ciCatalogId, setCiCatalogId] = useState("");
  const [ciDesc, setCiDesc] = useState("");
  const [ciUnit, setCiUnit] = useState("m3");
  const [ciQty, setCiQty] = useState("1");
  const [ciUnitCost, setCiUnitCost] = useState("");
  const [ciOverrideReason, setCiOverrideReason] = useState("");

  // Method statement form
  const [msTrade, setMsTrade] = useState("Concrete");
  const [msTitleAr, setMsTitleAr] = useState("");
  const [msTitleEn, setMsTitleEn] = useState("");
  const [msContentAr, setMsContentAr] = useState("");
  const [msContentEn, setMsContentEn] = useState("");
  const [msIsAiDraft, setMsIsAiDraft] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);

  // Workflow / Extend / Outcome modals
  const [reasonInput, setReasonInput] = useState("");
  const [extendDate, setExtendDate] = useState("");
  const [outcome, setOutcome] = useState<PreconBidOutcome>("won");
  const [competitorPrice, setCompetitorPrice] = useState("");

  const livePricing = useMemo(() => {
    try {
      return computePreconPricing({
        items: costItems.map((i) => ({ qty: i.qty, unitCostSar: i.unit_cost_sar })),
        contingencyPct: contingencyPct || 0,
        overheadPct: overheadPct || 0,
        profitPct: profitPct || 0,
        vatPct: vatPct || 15,
      });
    } catch {
      return null;
    }
  }, [costItems, contingencyPct, overheadPct, profitPct, vatPct]);

  const runAction = (fn: () => Promise<{ ok: boolean; message: string; projectId?: string }>) => {
    setNotice(null);
    startTransition(async () => {
      const res = await fn();
      setNotice({ tone: res.ok ? "success" : "error", message: res.message });
      router.refresh();
    });
  };

  const handleSaveDetails = (e: React.FormEvent) => {
    e.preventDefault();
    runAction(() =>
      updatePreconStudyDetailsAction({
        studyId: study.id,
        projectName,
        clientName: clientName || null,
        location: location || null,
        floors: floors ? Number.parseInt(floors, 10) : null,
        approxAreaSqm: area ? Number(area) : null,
        approxHeightM: height ? Number(height) : null,
        scopeChecklist: scope,
        finishTier,
        outputLanguage,
        validUntil: validUntil || null,
        contingencyPct: Number(contingencyPct),
        overheadPct: Number(overheadPct),
        profitPct: Number(profitPct),
        vatPct: Number(vatPct),
      })
    );
  };

  const handleGenerateAiDraft = async () => {
    if (!msTrade.trim()) {
      setNotice({ tone: "error", message: isEn ? "Enter a trade first." : "أدخل التخصص أولاً." });
      return;
    }
    setAiLoading(true);
    setNotice(null);
    try {
      // Strictly non-financial metadata ONLY
      const res = await fetch("/api/precon/draft-method", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          trade: msTrade,
          project_name: study.project_name,
          location: study.location,
          finish_tier: study.finish_tier,
          scope_checklist: study.scope_checklist,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        draft?: {
          titleAr: string;
          titleEn: string;
          contentAr: string;
          contentEn: string;
        };
      };
      if (!res.ok || !data.ok || !data.draft) {
        setNotice({
          tone: "error",
          message: data.message ?? (isEn ? "AI draft failed." : "تعذر توليد المسودة الذكية."),
        });
        return;
      }
      setMsTitleAr(data.draft.titleAr);
      setMsTitleEn(data.draft.titleEn);
      setMsContentAr(data.draft.contentAr);
      setMsContentEn(data.draft.contentEn);
      setMsIsAiDraft(true);
      setNotice({
        tone: "success",
        message: isEn
          ? "AI DRAFT generated. Review, edit, save, and explicitly approve."
          : "تم توليد مسودة ذكية (DRAFT). راجعها وعدّلها ثم احفظها واعتمدها يدوياً.",
      });
    } catch {
      setNotice({ tone: "error", message: isEn ? "Network error." : "حدث خطأ في الاتصال." });
    } finally {
      setAiLoading(false);
    }
  };

  const handleExportExcel = () => {
    const costCols: TabularColumn<PreconCostItemRow>[] = [
      { key: "type", header: isEn ? "Type" : "النوع", value: (r) => getPreconCostTypeLabel(r.cost_type, locale) },
      { key: "desc", header: isEn ? "Description" : "الوصف", value: (r) => r.description, width: 32 },
      { key: "unit", header: isEn ? "Unit" : "الوحدة", value: (r) => r.unit },
      { key: "qty", header: isEn ? "Qty" : "الكمية", kind: "number", value: (r) => r.qty },
      { key: "unit_cost", header: isEn ? "Unit Cost (SAR)" : "تكلفة الوحدة", kind: "number", value: (r) => r.unit_cost_sar },
      { key: "total", header: isEn ? "Line Total (SAR)" : "الإجمالي", kind: "number", value: (r) => r.line_total_sar },
      { key: "override", header: isEn ? "Override Reason" : "سبب التعديل", value: (r) => r.override_reason ?? "" },
    ];

    const summaryRows = [
      { label: isEn ? "Direct Cost (D)" : "التكلفة المباشرة (D)", value: study.direct_cost_sar },
      { label: isEn ? `Contingency (${study.contingency_pct}%)` : `الاحتياطي (${study.contingency_pct}%)`, value: study.contingency_sar },
      { label: isEn ? `Overhead (${study.overhead_pct}%)` : `المصاريف غير المباشرة (${study.overhead_pct}%)`, value: study.overhead_sar },
      { label: isEn ? `Profit (${study.profit_pct}%)` : `هامش الربح (${study.profit_pct}%)`, value: study.profit_sar },
      { label: isEn ? "Subtotal (Excl. VAT)" : "الإجمالي قبل الضريبة", value: study.subtotal_sar },
      { label: isEn ? `VAT (${study.vat_pct}%)` : `ضريبة القيمة المضافة (${study.vat_pct}%)`, value: study.vat_sar },
      { label: isEn ? "Total (Incl. VAT)" : "الإجمالي شامل الضريبة", value: study.total_sar },
    ];

    const summaryCols: TabularColumn<{ label: string; value: number }>[] = [
      { key: "label", header: isEn ? "Item" : "البند", value: (r) => r.label, width: 32 },
      { key: "value", header: isEn ? "Amount (SAR)" : "المبلغ (ر.س)", kind: "number", value: (r) => r.value, width: 18 },
    ];

    downloadXlsx({
      report: "Precon_Study",
      scope: study.study_code,
      sheets: [
        asWorkbookSheet({ name: isEn ? "Pricing Summary" : "ملخص التسعير", columns: summaryCols, rows: summaryRows }),
        asWorkbookSheet({ name: isEn ? "Cost Items" : "بنود التكلفة", columns: costCols, rows: costItems }),
      ],
      locale,
    });
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/precon" className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
            <ArrowRight className={`h-3.5 w-3.5 ${isEn ? "rotate-180" : ""}`} />
            <span>{isEn ? "Back to Pipeline" : "العودة إلى لوحة الدراسات"}</span>
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-xl font-bold text-foreground">
              {study.study_code} {study.revision_no > 0 ? `(Rev.${study.revision_no})` : ""}
            </h1>
            <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${getPreconStatusBadgeClass(study.status)}`}>
              {getPreconStatusLabel(study.status, locale)}
            </span>
            {study.bid_outcome ? (
              <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${getPreconBidOutcomeBadgeClass(study.bid_outcome)}`}>
                {getPreconBidOutcomeLabel(study.bid_outcome, locale)}
              </span>
            ) : null}
            {frozen ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-slate-500/20 dark:text-slate-300">
                <Lock className="h-3 w-3" />
                {isEn ? "Frozen" : "مجمد"}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-sm font-semibold text-foreground">{study.project_name}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold hover:bg-muted"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Excel</span>
          </button>
          <Link
            href={`/print/precon/${study.id}`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold hover:bg-muted"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>{isEn ? "Print A4" : "طباعة A4"}</span>
          </Link>
        </div>
      </div>

      {/* Banners */}
      {study.converted_project_id ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-300 bg-indigo-50 px-4 py-3 text-xs text-indigo-950 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-200">
          <span className="font-semibold">
            {isEn
              ? "Converted to an active project with an empty BOQ ready for import."
              : "تم تحويل الدراسة إلى مشروع نشط بجدول كميات فارغ جاهز للاستيراد."}
          </span>
          <div className="flex items-center gap-3">
            <Link href={`/projects/${study.converted_project_id}`} className="inline-flex items-center gap-1 font-bold underline">
              <span>{isEn ? "Open Project" : "فتح المشروع"}</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
            <Link href={`/projects/${study.converted_project_id}/import-boq`} className="inline-flex items-center gap-1 font-bold underline">
              <span>{isEn ? "Import BOQ" : "استيراد BOQ"}</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      ) : null}

      {isExpired && study.status === "approved" && !study.converted_project_id ? (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            {isEn
              ? `Offer validity expired on ${study.valid_until}. Conversion is still allowed (non-blocking warning), or extend validity below.`
              : `انتهت صلاحية العرض في ${study.valid_until}. يمكن تمديد الصلاحية أو التحويل مع هذا التحذير غير المانع.`}
          </span>
        </div>
      ) : null}

      {notice ? (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs ${
            notice.tone === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
              : "border-red-200 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
          }`}
        >
          {notice.tone === "success" ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
          <span>{notice.message}</span>
        </div>
      ) : null}

      {/* Workflow Actions Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card p-4 text-xs">
        {study.status === "intake" ? (
          <button type="button" disabled={isPending} onClick={() => runAction(() => transitionPreconStudyAction({ studyId: study.id, expectedStatus: study.status, nextStatus: "clarification" }))} className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 font-semibold text-primary-foreground">
            <Send className="h-3.5 w-3.5" />
            <span>{isEn ? "Move to Clarifications" : "الانتقال للاستفسارات"}</span>
          </button>
        ) : null}
        {study.status === "clarification" ? (
          <button type="button" disabled={isPending} onClick={() => runAction(() => transitionPreconStudyAction({ studyId: study.id, expectedStatus: study.status, nextStatus: "estimation" }))} className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 font-semibold text-primary-foreground">
            <Send className="h-3.5 w-3.5" />
            <span>{isEn ? "Move to Estimation" : "الانتقال للتسعير"}</span>
          </button>
        ) : null}
        {study.status === "estimation" ? (
          <button type="button" disabled={isPending} onClick={() => runAction(() => transitionPreconStudyAction({ studyId: study.id, expectedStatus: study.status, nextStatus: "review" }))} className="inline-flex items-center gap-1.5 rounded-xl bg-sky-700 px-3.5 py-2 font-semibold text-white">
            <Send className="h-3.5 w-3.5" />
            <span>{isEn ? "Submit for Review" : "إرسال للمراجعة"}</span>
          </button>
        ) : null}
        {canApproveNow ? (
          <button type="button" disabled={isPending} onClick={() => runAction(() => transitionPreconStudyAction({ studyId: study.id, expectedStatus: study.status, nextStatus: "approved" }))} className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 font-semibold text-white">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>{isEn ? "Approve Study" : "اعتماد الدراسة"}</span>
          </button>
        ) : null}
        {study.status === "approved" && study.bid_outcome !== "lost" && study.bid_outcome !== "withdrawn" ? (
          <button type="button" disabled={isPending} onClick={() => runAction(() => convertPreconStudyToProjectAction({ studyId: study.id }))} className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-700 px-3.5 py-2 font-semibold text-white">
            <Rocket className="h-3.5 w-3.5" />
            <span>{isEn ? "Convert to Active Project" : "تحويل لمشروع نشط"}</span>
          </button>
        ) : null}

        {study.status !== "cancelled" && study.status !== "converted" ? (
          <div className="ms-auto flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={reasonInput}
              onChange={(e) => setReasonInput(e.target.value)}
              placeholder={isEn ? "Reason (for return/reopen/cancel)..." : "السبب (للإرجاع/إعادة الفتح/الإلغاء)..."}
              className="rounded-xl border border-border bg-background px-3 py-1.5 text-xs"
            />
            {study.status === "review" ? (
              <button type="button" disabled={isPending || !reasonInput.trim()} onClick={() => runAction(() => transitionPreconStudyAction({ studyId: study.id, expectedStatus: study.status, nextStatus: "estimation", reason: reasonInput }))} className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 font-semibold text-amber-900 disabled:opacity-50">
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{isEn ? "Return" : "إرجاع"}</span>
              </button>
            ) : null}
            {study.status === "approved" ? (
              <button type="button" disabled={isPending || !reasonInput.trim()} onClick={() => runAction(() => transitionPreconStudyAction({ studyId: study.id, expectedStatus: study.status, nextStatus: "estimation", reason: reasonInput }))} className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 font-semibold text-amber-900 disabled:opacity-50">
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{isEn ? "Reopen" : "إعادة فتح"}</span>
              </button>
            ) : null}
            <button type="button" disabled={isPending || !reasonInput.trim()} onClick={() => runAction(() => transitionPreconStudyAction({ studyId: study.id, expectedStatus: study.status, nextStatus: "cancelled", reason: reasonInput }))} className="inline-flex items-center gap-1 rounded-xl border border-red-300 bg-red-50 px-3 py-1.5 font-semibold text-red-900 disabled:opacity-50">
              <Ban className="h-3.5 w-3.5" />
              <span>{isEn ? "Cancel" : "إلغاء"}</span>
            </button>
          </div>
        ) : null}
      </div>

      {/* Validity Extension & Bid Outcome Controls (approved / cancelled) */}
      {study.status === "approved" || study.status === "cancelled" ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {study.status === "approved" && !study.bid_outcome ? (
            <div className="space-y-2 rounded-2xl border border-border bg-card p-4 text-xs">
              <p className="flex items-center gap-1.5 font-bold"><CalendarPlus className="h-4 w-4 text-primary dark:text-accent" />{isEn ? "Extend Offer Validity" : "تمديد صلاحية العرض"}</p>
              <div className="flex flex-wrap gap-2">
                <input type="date" value={extendDate} onChange={(e) => setExtendDate(e.target.value)} className="rounded-lg border border-border bg-background px-2.5 py-1.5" />
                <input type="text" value={reasonInput} onChange={(e) => setReasonInput(e.target.value)} placeholder={isEn ? "Reason *" : "السبب *"} className="flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5" />
                <button type="button" disabled={isPending || !extendDate || !reasonInput.trim()} onClick={() => runAction(() => extendPreconValidityAction({ studyId: study.id, newValidUntil: extendDate, reason: reasonInput }))} className="rounded-lg bg-primary px-3 py-1.5 font-semibold text-primary-foreground disabled:opacity-50">
                  {isEn ? "Extend" : "تمديد"}
                </button>
              </div>
            </div>
          ) : null}

          <div className="space-y-2 rounded-2xl border border-border bg-card p-4 text-xs">
            <p className="flex items-center gap-1.5 font-bold"><Trophy className="h-4 w-4 text-primary dark:text-accent" />{isEn ? "Record Bid Outcome" : "تسجيل نتيجة المنافسة"}</p>
            <div className="flex flex-wrap gap-2">
              <select value={outcome} onChange={(e) => setOutcome(e.target.value as PreconBidOutcome)} className="rounded-lg border border-border bg-background px-2.5 py-1.5">
                {study.status === "approved" ? <option value="won">{getPreconBidOutcomeLabel("won", locale)}</option> : null}
                <option value="lost">{getPreconBidOutcomeLabel("lost", locale)}</option>
                <option value="withdrawn">{getPreconBidOutcomeLabel("withdrawn", locale)}</option>
              </select>
              <input type="number" min={0} step="0.01" value={competitorPrice} onChange={(e) => setCompetitorPrice(e.target.value)} placeholder={isEn ? "Competitor price" : "سعر المنافس"} className="w-32 rounded-lg border border-border bg-background px-2.5 py-1.5" />
              <input type="text" value={reasonInput} onChange={(e) => setReasonInput(e.target.value)} placeholder={isEn ? "Reason" : "السبب"} className="flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5" />
              <button type="button" disabled={isPending} onClick={() => runAction(() => recordPreconBidOutcomeAction({ studyId: study.id, bidOutcome: outcome, reason: reasonInput || null, competitorPriceSar: competitorPrice ? Number(competitorPrice) : null }))} className="rounded-lg bg-primary px-3 py-1.5 font-semibold text-primary-foreground disabled:opacity-50">
                {isEn ? "Save" : "حفظ"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-border pb-2 text-xs">
        {(
          [
            ["pricing", isEn ? "Pricing & Costs" : "التسعير وبنود التكلفة"],
            ["intake", isEn ? "Intake & Scope" : "البيانات والنطاق"],
            ["clarifications", `${isEn ? "Clarifications & Log" : "الاستفسارات والافتراضات"}${openBlockingCount > 0 ? ` (${openBlockingCount}!)` : ""}`],
            ["methods", isEn ? "Method Statements" : "طرق التنفيذ"],
            ["attachments", `${isEn ? "Attachments" : "المرفقات"} (${attachments.length})`],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`rounded-xl px-3.5 py-2 font-semibold ${
              tab === k
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB: PRICING */}
      {tab === "pricing" ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {[
              [isEn ? "Direct (D)" : "المباشرة (D)", livePricing?.directCostSar ?? study.direct_cost_sar],
              [isEn ? `Contingency (${contingencyPct}%)` : `الاحتياطي (${contingencyPct}%)`, livePricing?.contingencySar ?? study.contingency_sar],
              [isEn ? `Overhead (${overheadPct}%)` : `غير المباشرة (${overheadPct}%)`, livePricing?.overheadSar ?? study.overhead_sar],
              [isEn ? `Profit (${profitPct}%)` : `الربح (${profitPct}%)`, livePricing?.profitSar ?? study.profit_sar],
              [isEn ? "Subtotal" : "قبل الضريبة", livePricing?.subtotalSar ?? study.subtotal_sar],
              [isEn ? `VAT (${vatPct}%)` : `الضريبة (${vatPct}%)`, livePricing?.vatSar ?? study.vat_sar],
              [isEn ? "Total (SAR)" : "الإجمالي", livePricing?.totalSar ?? study.total_sar],
            ].map(([label, val], idx) => (
              <div key={String(label)} className={`rounded-xl border p-3 text-xs ${idx === 6 ? "border-primary/40 bg-primary/5 dark:border-accent/40 dark:bg-accent/10" : "border-border bg-card"}`}>
                <p className="text-[10px] text-muted-foreground">{label}</p>
                <p className="mt-1 font-bold tabular-nums text-foreground">{formatSAR(Number(val), locale)}</p>
              </div>
            ))}
          </div>

          {!frozen ? (
            <form onSubmit={(e) => { e.preventDefault(); runAction(() => upsertPreconCostItemAction({ studyId: study.id, costType: ciType, description: ciDesc, unit: ciUnit, qty: Number(ciQty), unitCostSar: ciUnitCost ? Number(ciUnitCost) : null, materialPriceId: ciCatalogId || null, overrideReason: ciOverrideReason || null })); setCiDesc(""); setCiOverrideReason(""); }} className="grid grid-cols-1 gap-2 rounded-2xl border border-border bg-card p-4 text-xs sm:grid-cols-6">
              <select value={ciType} onChange={(e) => setCiType(e.target.value as PreconCostType)} className="rounded-lg border border-border bg-background px-2.5 py-1.5">
                {PRECON_COST_TYPES.map((t) => <option key={t} value={t}>{getPreconCostTypeLabel(t, locale)}</option>)}
              </select>
              <select value={ciCatalogId} onChange={(e) => { const id = e.target.value; setCiCatalogId(id); const cat = catalogPrices.find((c) => c.id === id); if (cat) { setCiDesc(isEn && cat.name_en ? cat.name_en : cat.name_ar); setCiUnit(cat.unit); setCiUnitCost(String(cat.unit_price)); } }} className="rounded-lg border border-border bg-background px-2.5 py-1.5 sm:col-span-2">
                <option value="">{isEn ? "— Manual / No catalog link —" : "— إدخال يدوي / بدون كتالوج —"}</option>
                {catalogPrices.map((c) => <option key={c.id} value={c.id}>{c.item_code} — {isEn && c.name_en ? c.name_en : c.name_ar} ({c.unit_price} SAR/{c.unit})</option>)}
              </select>
              <input required value={ciDesc} onChange={(e) => setCiDesc(e.target.value)} placeholder={isEn ? "Description *" : "الوصف *"} className="rounded-lg border border-border bg-background px-2.5 py-1.5 sm:col-span-2" />
              <input required value={ciUnit} onChange={(e) => setCiUnit(e.target.value)} placeholder={isEn ? "Unit *" : "الوحدة *"} className="rounded-lg border border-border bg-background px-2.5 py-1.5" />
              <input required type="number" min={0} step="0.0001" value={ciQty} onChange={(e) => setCiQty(e.target.value)} placeholder={isEn ? "Qty *" : "الكمية *"} className="rounded-lg border border-border bg-background px-2.5 py-1.5" />
              <input type="number" min={0} step="0.0001" value={ciUnitCost} onChange={(e) => setCiUnitCost(e.target.value)} placeholder={isEn ? "Unit cost" : "تكلفة الوحدة"} className="rounded-lg border border-border bg-background px-2.5 py-1.5" />
              <input value={ciOverrideReason} onChange={(e) => setCiOverrideReason(e.target.value)} placeholder={isEn ? "Override reason (if changing catalog price)" : "سبب تعديل السعر (عند مخالفة الكتالوج)"} className="rounded-lg border border-border bg-background px-2.5 py-1.5 sm:col-span-3" />
              <button type="submit" disabled={isPending} className="rounded-lg bg-primary px-3 py-1.5 font-semibold text-primary-foreground">
                {isEn ? "Add Cost Item" : "إضافة بند"}
              </button>
            </form>
          ) : null}

          <div className="overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full min-w-[700px] text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                  <th className="px-3 py-2 text-start font-semibold">{isEn ? "Type" : "النوع"}</th>
                  <th className="px-3 py-2 text-start font-semibold">{isEn ? "Description" : "الوصف"}</th>
                  <th className="px-3 py-2 text-end font-semibold">{isEn ? "Qty" : "الكمية"}</th>
                  <th className="px-3 py-2 text-end font-semibold">{isEn ? "Unit Cost" : "تكلفة الوحدة"}</th>
                  <th className="px-3 py-2 text-end font-semibold">{isEn ? "Line Total" : "الإجمالي"}</th>
                  <th className="px-3 py-2 text-start font-semibold">{isEn ? "Override" : "تعديل يدوي"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {costItems.map((i) => (
                  <tr key={i.id}>
                    <td className="px-3 py-2">{getPreconCostTypeLabel(i.cost_type, locale)}</td>
                    <td className="px-3 py-2 font-medium">{i.description}</td>
                    <td className="px-3 py-2 text-end tabular-nums">{i.qty} {i.unit}</td>
                    <td className="px-3 py-2 text-end tabular-nums">{formatSAR(i.unit_cost_sar, locale)}</td>
                    <td className="px-3 py-2 text-end font-bold tabular-nums">{formatSAR(i.line_total_sar, locale)}</td>
                    <td className="px-3 py-2 text-[11px] text-muted-foreground">{i.is_overridden ? `${i.source_unit_cost_sar ?? ""} → ${i.unit_cost_sar} (${i.override_reason})` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* TAB: INTAKE & SCOPE */}
      {tab === "intake" ? (
        <form onSubmit={handleSaveDetails} className="space-y-4 rounded-2xl border border-border bg-card p-5 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div><label className="mb-1 block font-semibold">{isEn ? "Project Name" : "اسم المشروع"}</label><input disabled={frozen} value={projectName} onChange={(e) => setProjectName(e.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2 disabled:opacity-60" /></div>
            <div><label className="mb-1 block font-semibold">{isEn ? "Client Name" : "العميل"}</label><input disabled={frozen} value={clientName} onChange={(e) => setClientName(e.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2 disabled:opacity-60" /></div>
            <div><label className="mb-1 block font-semibold">{isEn ? "Location" : "الموقع"}</label><input disabled={frozen} value={location} onChange={(e) => setLocation(e.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2 disabled:opacity-60" /></div>
            <div><label className="mb-1 block font-semibold">{isEn ? "Floors" : "الطوابق"}</label><input disabled={frozen} type="number" value={floors} onChange={(e) => setFloors(e.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2 disabled:opacity-60" /></div>
            <div><label className="mb-1 block font-semibold">{isEn ? "Area (sqm)" : "المساحة (م²)"}</label><input disabled={frozen} type="number" step="0.01" value={area} onChange={(e) => setArea(e.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2 disabled:opacity-60" /></div>
            <div><label className="mb-1 block font-semibold">{isEn ? "Height (m)" : "الارتفاع (م)"}</label><input disabled={frozen} type="number" step="0.01" value={height} onChange={(e) => setHeight(e.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2 disabled:opacity-60" /></div>
            <div><label className="mb-1 block font-semibold">{isEn ? "Finish Tier" : "مستوى التشطيب"}</label><select disabled={frozen} value={finishTier} onChange={(e) => setFinishTier(e.target.value as PreconFinishTier)} className="w-full rounded-lg border border-border bg-background px-3 py-2 disabled:opacity-60">{PRECON_FINISH_TIERS.map((t) => <option key={t} value={t}>{getPreconFinishTierLabel(t, locale)}</option>)}</select></div>
            <div><label className="mb-1 block font-semibold">{isEn ? "Output Language" : "لغة المخرجات"}</label><select disabled={frozen} value={outputLanguage} onChange={(e) => setOutputLanguage(e.target.value as "ar" | "en" | "bilingual")} className="w-full rounded-lg border border-border bg-background px-3 py-2 disabled:opacity-60"><option value="ar">العربية</option><option value="en">English</option><option value="bilingual">Bilingual</option></select></div>
            <div><label className="mb-1 block font-semibold">{isEn ? "Valid Until" : "صلاحية العرض حتى"}</label><input disabled={frozen} type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2 disabled:opacity-60" /></div>
            <div><label className="mb-1 block font-semibold">{isEn ? "Contingency %" : "الاحتياطي %"}</label><input disabled={frozen} type="number" step="0.01" value={contingencyPct} onChange={(e) => setContingencyPct(e.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2 disabled:opacity-60" /></div>
            <div><label className="mb-1 block font-semibold">{isEn ? "Overhead %" : "غير المباشرة %"}</label><input disabled={frozen} type="number" step="0.01" value={overheadPct} onChange={(e) => setOverheadPct(e.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2 disabled:opacity-60" /></div>
            <div><label className="mb-1 block font-semibold">{isEn ? "Profit %" : "الربح %"}</label><input disabled={frozen} type="number" step="0.01" value={profitPct} onChange={(e) => setProfitPct(e.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2 disabled:opacity-60" /></div>
            <div><label className="mb-1 block font-semibold">{isEn ? "VAT %" : "الضريبة %"}</label><input disabled={frozen} type="number" step="0.01" value={vatPct} onChange={(e) => setVatPct(e.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2 disabled:opacity-60" /></div>
          </div>
          <div className="flex flex-wrap gap-2">
            {PRECON_SCOPE_OPTIONS.map((item) => (
              <label key={item} className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/30 px-2.5 py-1">
                <input disabled={frozen} type="checkbox" checked={scope.includes(item)} onChange={() => setScope((p) => p.includes(item) ? p.filter((x) => x !== item) : [...p, item])} />
                <span>{item}</span>
              </label>
            ))}
          </div>
          {!frozen ? (
            <button type="submit" disabled={isPending} className="rounded-xl bg-primary px-4 py-2 font-semibold text-primary-foreground">
              {isEn ? "Save Intake & Pricing Parameters" : "حفظ البيانات ومعاملات التسعير"}
            </button>
          ) : null}
        </form>
      ) : null}

      {/* TAB: CLARIFICATIONS & ASSUMPTIONS */}
      {tab === "clarifications" ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="space-y-3 rounded-2xl border border-border bg-card p-5 text-xs">
            <h2 className="font-bold text-foreground">{isEn ? "Clarifications" : "الاستفسارات"} ({clarifications.length})</h2>
            {!frozen ? (
              <div className="flex flex-wrap gap-2">
                <input value={cQuestion} onChange={(e) => setCQuestion(e.target.value)} placeholder={isEn ? "New clarification question..." : "سؤال استفسار جديد..."} className="flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5" />
                <label className="inline-flex items-center gap-1"><input type="checkbox" checked={cBlocking} onChange={(e) => setCBlocking(e.target.checked)} /><span>{isEn ? "Blocking" : "حاجب"}</span></label>
                <button type="button" disabled={isPending || !cQuestion.trim()} onClick={() => { runAction(() => upsertPreconClarificationAction({ studyId: study.id, question: cQuestion, isBlocking: cBlocking })); setCQuestion(""); }} className="rounded-lg bg-primary px-3 py-1.5 font-semibold text-primary-foreground">{isEn ? "Add" : "إضافة"}</button>
              </div>
            ) : null}
            <ul className="space-y-2">
              {clarifications.map((c) => (
                <li key={c.id} className="rounded-xl border border-border bg-muted/20 p-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {c.is_blocking ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-800 dark:bg-red-500/20 dark:text-red-200">{isEn ? "BLOCKING" : "حاجب"}</span> : null}
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold">{c.status}</span>
                    <span className="font-semibold text-foreground">{c.question}</span>
                  </div>
                  {c.answer ? <p className="mt-1 text-muted-foreground">{c.answer}</p> : !frozen ? (
                    <div className="mt-2 flex gap-2">
                      <input value={answerDrafts[c.id] ?? ""} onChange={(e) => setAnswerDrafts((p) => ({ ...p, [c.id]: e.target.value }))} placeholder={isEn ? "Answer..." : "الإجابة..."} className="flex-1 rounded-lg border border-border bg-background px-2.5 py-1" />
                      <button type="button" disabled={isPending || !(answerDrafts[c.id] ?? "").trim()} onClick={() => runAction(() => upsertPreconClarificationAction({ studyId: study.id, clarificationId: c.id, question: c.question, isBlocking: c.is_blocking, answer: answerDrafts[c.id], status: "answered" }))} className="rounded-lg border border-border px-2.5 py-1 font-semibold hover:bg-muted">{isEn ? "Answer" : "حفظ الإجابة"}</button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-3 rounded-2xl border border-border bg-card p-5 text-xs">
            <h2 className="font-bold text-foreground">{isEn ? "Assumptions, Risks & Issues" : "سجل الافتراضات والمخاطر"} ({assumptions.length})</h2>
            {!frozen ? (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <select value={aType} onChange={(e) => setAType(e.target.value as PreconAssumptionType)} className="rounded-lg border border-border bg-background px-2.5 py-1.5">
                    {PRECON_ASSUMPTION_TYPES.map((t) => <option key={t} value={t}>{getPreconAssumptionTypeLabel(t, locale)}</option>)}
                  </select>
                  <input value={aDesc} onChange={(e) => setADesc(e.target.value)} placeholder={isEn ? "Description..." : "الوصف..."} className="flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5" />
                </div>
                <div className="flex gap-2">
                  <input value={aImpact} onChange={(e) => setAImpact(e.target.value)} placeholder={isEn ? "Impact notes (optional)" : "ملاحظات الأثر (اختياري)"} className="flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5" />
                  <button type="button" disabled={isPending || !aDesc.trim()} onClick={() => { runAction(() => addPreconAssumptionAction({ studyId: study.id, entryType: aType, description: aDesc, impactNotes: aImpact || null })); setADesc(""); setAImpact(""); }} className="rounded-lg bg-primary px-3 py-1.5 font-semibold text-primary-foreground">{isEn ? "Add" : "إضافة"}</button>
                </div>
              </div>
            ) : null}
            <ul className="space-y-2">
              {assumptions.map((a) => (
                <li key={a.id} className="rounded-xl border border-border bg-muted/20 p-3">
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold">{getPreconAssumptionTypeLabel(a.entry_type, locale)}</span>
                  <p className="mt-1 font-medium text-foreground">{a.description}</p>
                  {a.impact_notes ? <p className="mt-0.5 text-muted-foreground">{a.impact_notes}</p> : null}
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      {/* TAB: METHOD STATEMENTS */}
      {tab === "methods" ? (
        <div className="space-y-4">
          {!frozen ? (
            <div className="space-y-3 rounded-2xl border border-border bg-card p-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-foreground">{isEn ? "Add / Draft Method Statement" : "إضافة / مسودة طريقة تنفيذ"}</h2>
                <button type="button" disabled={aiLoading} onClick={() => void handleGenerateAiDraft()} className="inline-flex items-center gap-1.5 rounded-xl border border-primary/40 bg-primary/10 px-3 py-1.5 font-semibold text-primary hover:bg-primary/20 dark:text-accent">
                  {aiLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  <span>{isEn ? "AI Draft (No Pricing Sent)" : "مسودة ذكية (DRAFT بدون أسعار)"}</span>
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input value={msTrade} onChange={(e) => setMsTrade(e.target.value)} placeholder={isEn ? "Trade *" : "التخصص *"} className="rounded-lg border border-border bg-background px-2.5 py-1.5" />
                <input value={msTitleAr} onChange={(e) => setMsTitleAr(e.target.value)} placeholder={isEn ? "Title (AR) *" : "العنوان (عربي) *"} className="rounded-lg border border-border bg-background px-2.5 py-1.5" />
                <input value={msTitleEn} onChange={(e) => setMsTitleEn(e.target.value)} placeholder={isEn ? "Title (EN)" : "العنوان (إنجليزي)"} className="rounded-lg border border-border bg-background px-2.5 py-1.5" />
              </div>
              {templates.length > 0 ? (
                <select onChange={(e) => { const t = templates.find((x) => x.id === e.target.value); if (t) { setMsTrade(t.trade); setMsTitleAr(t.title_ar); setMsTitleEn(t.title_en ?? ""); setMsContentAr(t.content_ar); setMsContentEn(t.content_en ?? ""); setMsIsAiDraft(false); } }} className="rounded-lg border border-border bg-background px-2.5 py-1.5">
                  <option value="">{isEn ? "— Load from trade template —" : "— تحميل من قالب جاهز —"}</option>
                  {templates.map((t) => <option key={t.id} value={t.id}>{t.trade} — {t.title_ar}</option>)}
                </select>
              ) : null}
              <textarea rows={3} value={msContentAr} onChange={(e) => setMsContentAr(e.target.value)} placeholder={isEn ? "Content (AR) *" : "المحتوى (عربي) *"} className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5" />
              <textarea rows={3} value={msContentEn} onChange={(e) => setMsContentEn(e.target.value)} placeholder={isEn ? "Content (EN)" : "المحتوى (إنجليزي)"} className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5" />
              <button type="button" disabled={isPending || !msTrade.trim() || !msTitleAr.trim() || !msContentAr.trim()} onClick={() => { runAction(() => upsertPreconMethodStatementAction({ studyId: study.id, trade: msTrade, titleAr: msTitleAr, titleEn: msTitleEn || null, contentAr: msContentAr, contentEn: msContentEn || null, isAiDraft: msIsAiDraft })); setMsTitleAr(""); setMsTitleEn(""); setMsContentAr(""); setMsContentEn(""); setMsIsAiDraft(false); }} className="rounded-xl bg-primary px-4 py-2 font-semibold text-primary-foreground">
                {isEn ? "Save as Draft" : "حفظ كمسودة"}
              </button>
            </div>
          ) : null}

          <div className="space-y-3">
            {methodStatements.map((ms) => (
              <div key={ms.id} className="space-y-2 rounded-2xl border border-border bg-card p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-foreground">{isEn && ms.title_en ? ms.title_en : ms.title_ar}</span>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold">{ms.trade}</span>
                    {ms.is_ai_draft ? <span className="rounded-full bg-purple-100 px-2 py-0.5 text-[10px] font-bold text-purple-800 dark:bg-purple-500/20 dark:text-purple-200">AI DRAFT</span> : null}
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${ms.status === "approved" ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200" : "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200"}`}>{ms.status}</span>
                  </div>
                  {!frozen && ms.status !== "approved" ? (
                    <button type="button" disabled={isPending} onClick={() => runAction(() => approvePreconMethodStatementAction({ studyId: study.id, statementId: ms.id }))} className="rounded-lg bg-emerald-700 px-3 py-1 font-semibold text-white">
                      {isEn ? "Approve (Human)" : "اعتماد بشري"}
                    </button>
                  ) : null}
                </div>
                <p className="whitespace-pre-wrap text-foreground">{ms.content_ar}</p>
                {ms.content_en ? <p className="whitespace-pre-wrap border-t border-border pt-2 text-muted-foreground" dir="ltr">{ms.content_en}</p> : null}
                {ms.approved_at ? <p className="text-[10px] text-muted-foreground">{isEn ? "Approved:" : "تاريخ الاعتماد:"} {formatRiyadhDate(ms.approved_at, undefined, locale)}</p> : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* TAB: ATTACHMENTS */}
      {tab === "attachments" ? (
        <PreconAttachmentsPanel
          studyId={study.id}
          studyStatus={study.status}
          attachments={attachments}
          userRole={userRole}
          onUploaded={() => router.refresh()}
        />
      ) : null}
    </div>
  );
}
