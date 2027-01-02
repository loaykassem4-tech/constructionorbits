"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Award,
  CheckCircle2,
  Edit3,
  Loader2,
  Plus,
  Send,
  ShieldAlert,
  Star,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import {
  approveSubcontractorEvaluationAction,
  createSubcontractorEvaluationAction,
  deleteSubcontractorEvaluationDraftAction,
  rejectSubcontractorEvaluationAction,
  submitSubcontractorEvaluationAction,
  updateSubcontractorClassificationAction,
  updateSubcontractorEvaluationDraftAction,
} from "@/app/(dashboard)/subcontractors/actions";
import {
  getClassificationBadgeClass,
  getClassificationLabel,
  getEvaluationPeriodLabel,
  getEvaluationStatusBadgeClass,
  getEvaluationStatusLabel,
  type SubcontractorClassificationStatus,
  type SubcontractorEvaluationPeriodType,
  type SubcontractorEvaluationRow,
  type SubcontractorScorecardRow,
} from "@/lib/subcontracts";
import type { SubcontractorRow } from "@/lib/subcontractor-ledger";

interface ContractOption {
  id: string;
  project_id: string;
  contract_no: string;
  subcontractor_id: string | null;
  subcontractor_name: string;
}

interface ProjectOption {
  id: string;
  project_code: string;
  name: string;
}

const SCORE_CRITERIA = [
  { key: "quality", labelAr: "الجودة الفنية والمطابقة للمواصفات", labelEn: "Quality" },
  { key: "schedule", labelAr: "الالتزام بالجدول الزمني", labelEn: "Schedule" },
  { key: "hse", labelAr: "السلامة المهنية ونظافة الموقع", labelEn: "HSE" },
  { key: "cooperation", labelAr: "التعاون ومعالجة ملاحظات الاستشاري", labelEn: "Cooperation" },
  { key: "billing", labelAr: "دقة المستخلصات والالتزام بالتسعير", labelEn: "Billing Accuracy" },
] as const;

export function SubcontractorPerformanceTab({
  subcontractors,
  scorecardRows,
  evaluations,
  contracts,
  projects,
  canManage,
  canWriteEval,
  canApproveEval,
  isEn,
  schemaMissing,
  onNotice,
}: {
  subcontractors: SubcontractorRow[];
  scorecardRows: SubcontractorScorecardRow[];
  evaluations: SubcontractorEvaluationRow[];
  contracts: ContractOption[];
  projects: ProjectOption[];
  canManage: boolean;
  canWriteEval: boolean;
  canApproveEval: boolean;
  isEn: boolean;
  schemaMissing: boolean;
  onNotice: (notice: { tone: "success" | "error"; message: string }) => void;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [classFilter, setClassFilter] = useState<string>("");
  const [evalSubFilter, setEvalSubFilter] = useState<string>("");
  const [evalStatusFilter, setEvalStatusFilter] = useState<string>("");

  // Evaluation modal state
  const [evalModalOpen, setEvalModalOpen] = useState(false);
  const [editingEval, setEditingEval] = useState<SubcontractorEvaluationRow | null>(null);
  const [subId, setSubId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [contractId, setContractId] = useState("");
  const [periodType, setPeriodType] =
    useState<SubcontractorEvaluationPeriodType>("per_project");
  const [periodStart, setPeriodStart] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");
  const [qualityScore, setQualityScore] = useState("4");
  const [scheduleScore, setScheduleScore] = useState("4");
  const [hseScore, setHseScore] = useState("4");
  const [cooperationScore, setCooperationScore] = useState("4");
  const [billingScore, setBillingScore] = useState("4");
  const [strengths, setStrengths] = useState("");
  const [weaknesses, setWeaknesses] = useState("");
  const [evalNotes, setEvalNotes] = useState("");

  // Classification modal state
  const [classModalSub, setClassModalSub] = useState<SubcontractorScorecardRow | null>(null);
  const [classStatus, setClassStatus] =
    useState<SubcontractorClassificationStatus>("approved");
  const [classNotes, setClassNotes] = useState("");

  // Reject modal state
  const [rejectingEval, setRejectingEval] = useState<SubcontractorEvaluationRow | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const subMap = useMemo(
    () => new Map(subcontractors.map((s) => [s.id, s])),
    [subcontractors]
  );
  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );
  const contractMap = useMemo(
    () => new Map(contracts.map((c) => [c.id, c])),
    [contracts]
  );

  const filteredScorecard = useMemo(() => {
    if (!classFilter) return scorecardRows;
    return scorecardRows.filter((r) => r.classification_status === classFilter);
  }, [scorecardRows, classFilter]);

  const filteredEvaluations = useMemo(() => {
    return evaluations.filter((e) => {
      if (evalSubFilter && e.subcontractor_id !== evalSubFilter) return false;
      if (evalStatusFilter && e.status !== evalStatusFilter) return false;
      return true;
    });
  }, [evaluations, evalSubFilter, evalStatusFilter]);

  const contractOptionsForSub = useMemo(() => {
    if (!subId) return contracts;
    return contracts.filter((c) => c.subcontractor_id === subId);
  }, [contracts, subId]);

  const openCreateEval = (preselectedSubId?: string) => {
    const today = new Date().toISOString().slice(0, 10);
    setEditingEval(null);
    setSubId(preselectedSubId ?? "");
    setProjectId("");
    setContractId("");
    setPeriodType("per_project");
    setPeriodStart(today);
    setPeriodEnd(today);
    setQualityScore("4");
    setScheduleScore("4");
    setHseScore("4");
    setCooperationScore("4");
    setBillingScore("4");
    setStrengths("");
    setWeaknesses("");
    setEvalNotes("");
    setEvalModalOpen(true);
  };

  const openEditEval = (ev: SubcontractorEvaluationRow) => {
    setEditingEval(ev);
    setSubId(ev.subcontractor_id);
    setProjectId(ev.project_id ?? "");
    setContractId(ev.contract_id ?? "");
    setPeriodType(ev.period_type);
    setPeriodStart(ev.period_start);
    setPeriodEnd(ev.period_end);
    setQualityScore(String(ev.quality_score));
    setScheduleScore(String(ev.schedule_score));
    setHseScore(String(ev.hse_score));
    setCooperationScore(String(ev.cooperation_score));
    setBillingScore(String(ev.billing_accuracy_score));
    setStrengths(ev.strengths ?? "");
    setWeaknesses(ev.weaknesses ?? "");
    setEvalNotes(ev.notes ?? "");
    setEvalModalOpen(true);
  };

  const openClassModal = (row: SubcontractorScorecardRow) => {
    setClassModalSub(row);
    setClassStatus(row.classification_status);
    setClassNotes(row.classification_notes ?? "");
  };

  const handleSaveEval = (e: React.FormEvent) => {
    e.preventDefault();
    startTransition(async () => {
      const res = editingEval
        ? await updateSubcontractorEvaluationDraftAction({
            evaluationId: editingEval.id,
            expectedStatus: editingEval.status,
            projectId: projectId || null,
            contractId: contractId || null,
            periodType,
            periodStart,
            periodEnd,
            qualityScore,
            scheduleScore,
            hseScore,
            cooperationScore,
            billingAccuracyScore: billingScore,
            strengths,
            weaknesses,
            notes: evalNotes,
          })
        : await createSubcontractorEvaluationAction({
            subcontractorId: subId,
            projectId: projectId || null,
            contractId: contractId || null,
            periodType,
            periodStart,
            periodEnd,
            qualityScore,
            scheduleScore,
            hseScore,
            cooperationScore,
            billingAccuracyScore: billingScore,
            strengths,
            weaknesses,
            notes: evalNotes,
          });
      onNotice({ tone: res.ok ? "success" : "error", message: res.message });
      if (res.ok) {
        setEvalModalOpen(false);
        router.refresh();
      }
    });
  };

  const handleSaveClassification = (e: React.FormEvent) => {
    e.preventDefault();
    if (!classModalSub) return;
    startTransition(async () => {
      const res = await updateSubcontractorClassificationAction({
        subcontractorId: classModalSub.subcontractor_id,
        classificationStatus: classStatus,
        notes: classNotes,
      });
      onNotice({ tone: res.ok ? "success" : "error", message: res.message });
      if (res.ok) {
        setClassModalSub(null);
        router.refresh();
      }
    });
  };

  const handleRejectEval = (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingEval) return;
    startTransition(async () => {
      const res = await rejectSubcontractorEvaluationAction({
        evaluationId: rejectingEval.id,
        expectedStatus: rejectingEval.status,
        reason: rejectReason,
      });
      onNotice({ tone: res.ok ? "success" : "error", message: res.message });
      if (res.ok) {
        setRejectingEval(null);
        setRejectReason("");
        router.refresh();
      }
    });
  };

  const runSimpleAction = (fn: () => Promise<{ ok: boolean; message: string }>) => {
    startTransition(async () => {
      const res = await fn();
      onNotice({ tone: res.ok ? "success" : "error", message: res.message });
      if (res.ok) router.refresh();
    });
  };

  if (schemaMissing) {
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
        <div>
          <p className="font-bold">
            {isEn
              ? "Migration 000027 not applied yet"
              : "لم يتم تطبيق الترحيل 000027 بعد"}
          </p>
          <p className="mt-1 text-xs opacity-90">
            {isEn
              ? "Apply supabase/migrations/20261230000027_subcontractor_performance_and_pricing.sql to enable evaluations, classifications, and scorecard."
              : "يرجى تطبيق ملف الترحيل 20261230000027_subcontractor_performance_and_pricing.sql لتفعيل التقييمات والتصنيف وبطاقة الأداء."}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
              {isEn ? "Classification" : "التصنيف"}
            </label>
            <select
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            >
              <option value="">{isEn ? "All" : "الكل"}</option>
              <option value="preferred">{isEn ? "Preferred" : "مفضل"}</option>
              <option value="approved">{isEn ? "Approved" : "معتمد"}</option>
              <option value="watch">{isEn ? "Watch" : "تحت المراقبة"}</option>
              <option value="blacklisted">{isEn ? "Blacklisted" : "موقوف"}</option>
            </select>
          </div>
        </div>

        {canWriteEval ? (
          <button
            type="button"
            onClick={() => openCreateEval()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" />
            <span>{isEn ? "+ New Evaluation" : "+ تقييم جديد"}</span>
          </button>
        ) : null}
      </div>

      {/* Scorecard Table */}
      <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-xs">
        <div className="border-b border-border px-4 py-3">
          <h2 className="flex items-center gap-2 text-sm font-bold text-foreground">
            <Award className="h-4 w-4 text-primary dark:text-accent" />
            <span>
              {isEn
                ? "Subcontractor Performance Scorecard (Approved records only)"
                : "بطاقة أداء مقاولي الباطن (من التقييمات والعقود المعتمدة فقط)"}
            </span>
          </h2>
        </div>

        <table className="w-full min-w-[960px] border-collapse text-xs">
          <thead>
            <tr className="border-b border-border bg-muted/40 text-muted-foreground">
              <th className="px-4 py-2.5 text-start font-semibold">
                {isEn ? "Subcontractor" : "المقاول"}
              </th>
              <th className="px-3 py-2.5 text-center font-semibold">
                {isEn ? "Classification" : "التصنيف"}
              </th>
              <th className="px-3 py-2.5 text-center font-semibold">
                {isEn ? "Overall / 5" : "التقييم العام / 5"}
              </th>
              <th className="px-3 py-2.5 text-center font-semibold">
                {isEn ? "Criteria Breakdown" : "تفصيل المعايير"}
              </th>
              <th className="px-3 py-2.5 text-center font-semibold">
                {isEn ? "Projects / Contracts" : "المشاريع / العقود"}
              </th>
              <th className="px-3 py-2.5 text-center font-semibold">
                {isEn ? "SVO %" : "نسبة التغيير SVO %"}
              </th>
              <th className="px-4 py-2.5 text-end font-semibold">
                {isEn ? "Actions" : "إجراءات"}
              </th>
            </tr>
          </thead>
          <tbody>
            {filteredScorecard.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">
                  {isEn ? "No subcontractors found." : "لا يوجد مقاولون مطابقون للتصفية."}
                </td>
              </tr>
            ) : (
              filteredScorecard.map((row) => (
                <tr
                  key={row.subcontractor_id}
                  className="border-b border-border/60 last:border-b-0"
                >
                  <td className="px-4 py-3">
                    <p className="font-bold text-foreground">{row.name_ar}</p>
                    {row.name_en ? (
                      <p className="text-[11px] text-muted-foreground">{row.name_en}</p>
                    ) : null}
                  </td>
                  <td className="px-3 py-3 text-center">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${getClassificationBadgeClass(
                        row.classification_status
                      )}`}
                    >
                      {getClassificationLabel(
                        row.classification_status,
                        isEn ? "en" : "ar"
                      )}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-center tabular-nums">
                    {row.avg_overall_score !== null ? (
                      <div className="inline-flex items-center gap-1 font-bold text-foreground">
                        <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                        <span>{row.avg_overall_score.toFixed(2)}</span>
                        <span className="text-[10px] font-normal text-muted-foreground">
                          ({row.approved_evaluation_count})
                        </span>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-center text-[11px] text-muted-foreground tabular-nums">
                    {row.approved_evaluation_count > 0 ? (
                      <span>
                        {isEn ? "Q:" : "جودة:"} {row.avg_quality_score?.toFixed(1) ?? "—"} •{" "}
                        {isEn ? "S:" : "وقت:"} {row.avg_schedule_score?.toFixed(1) ?? "—"} •{" "}
                        {isEn ? "HSE:" : "سلامة:"} {row.avg_hse_score?.toFixed(1) ?? "—"} •{" "}
                        {isEn ? "C:" : "تعاون:"} {row.avg_cooperation_score?.toFixed(1) ?? "—"} •{" "}
                        {isEn ? "B:" : "مستخلص:"} {row.avg_billing_accuracy_score?.toFixed(1) ?? "—"}
                      </span>
                    ) : (
                      <span>{isEn ? "No approved evaluations" : "لا توجد تقييمات معتمدة"}</span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-center tabular-nums">
                    <span className="font-semibold text-foreground">
                      {row.distinct_project_count}
                    </span>{" "}
                    /{" "}
                    <span className="text-muted-foreground">
                      {row.approved_contract_count}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-center tabular-nums">
                    {row.svo_ratio_pct !== null ? (
                      <span
                        className={`font-semibold ${
                          row.svo_ratio_pct > 15
                            ? "text-rose-700 dark:text-rose-300"
                            : "text-foreground"
                        }`}
                      >
                        {row.svo_ratio_pct.toFixed(2)}%
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-end">
                    <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                      {canWriteEval ? (
                        <button
                          type="button"
                          onClick={() => openCreateEval(row.subcontractor_id)}
                          className="rounded-lg border border-border px-2.5 py-1 text-[11px] font-semibold hover:bg-muted"
                        >
                          {isEn ? "Evaluate" : "تقييم"}
                        </button>
                      ) : null}
                      {canManage ? (
                        <button
                          type="button"
                          onClick={() => openClassModal(row)}
                          className="rounded-lg border border-border px-2.5 py-1 text-[11px] font-semibold hover:bg-muted"
                        >
                          {isEn ? "Classify" : "تعديل التصنيف"}
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Evaluations History */}
      <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <h2 className="text-sm font-bold text-foreground">
            {isEn ? "Evaluation Records" : "سجل التقييمات"} ({filteredEvaluations.length})
          </h2>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                {isEn ? "Subcontractor" : "المقاول"}
              </label>
              <select
                value={evalSubFilter}
                onChange={(e) => setEvalSubFilter(e.target.value)}
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
              >
                <option value="">{isEn ? "All" : "الكل"}</option>
                {subcontractors.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name_ar}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                {isEn ? "Status" : "الحالة"}
              </label>
              <select
                value={evalStatusFilter}
                onChange={(e) => setEvalStatusFilter(e.target.value)}
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
              >
                <option value="">{isEn ? "All" : "الكل"}</option>
                <option value="draft">{isEn ? "Draft" : "مسودة"}</option>
                <option value="submitted">{isEn ? "Submitted" : "بانتظار الاعتماد"}</option>
                <option value="approved">{isEn ? "Approved" : "معتمد"}</option>
                <option value="rejected">{isEn ? "Rejected" : "مرفوض"}</option>
              </select>
            </div>
          </div>
        </div>

        <table className="w-full min-w-[920px] border-collapse text-xs">
          <thead>
            <tr className="border-b border-border bg-muted/40 text-muted-foreground">
              <th className="px-4 py-2.5 text-start font-semibold">
                {isEn ? "Subcontractor / Contract" : "المقاول / العقد"}
              </th>
              <th className="px-3 py-2.5 text-start font-semibold">
                {isEn ? "Period" : "الفترة"}
              </th>
              <th className="px-3 py-2.5 text-center font-semibold">
                {isEn ? "Score" : "الدرجة"}
              </th>
              <th className="px-3 py-2.5 text-center font-semibold">
                {isEn ? "Status" : "الحالة"}
              </th>
              <th className="px-4 py-2.5 text-end font-semibold">
                {isEn ? "Actions" : "الإجراءات"}
              </th>
            </tr>
          </thead>
          <tbody>
            {filteredEvaluations.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">
                  {isEn ? "No evaluation records yet." : "لا توجد تقييمات مسجلة بعد."}
                </td>
              </tr>
            ) : (
              filteredEvaluations.map((ev) => {
                const sub = subMap.get(ev.subcontractor_id);
                const proj = ev.project_id ? projectMap.get(ev.project_id) : null;
                const contract = ev.contract_id ? contractMap.get(ev.contract_id) : null;
                return (
                  <tr
                    key={ev.id}
                    className="border-b border-border/60 last:border-b-0"
                  >
                    <td className="px-4 py-3">
                      <p className="font-bold text-foreground">
                        {sub?.name_ar ?? ev.subcontractor_id}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {contract ? contract.contract_no : "—"}
                        {proj ? ` • ${proj.project_code} — ${proj.name}` : ""}
                      </p>
                      {ev.rejection_reason ? (
                        <p className="mt-1 text-[11px] text-rose-700 dark:text-rose-300">
                          {isEn ? "Rejection reason:" : "سبب الرفض:"} {ev.rejection_reason}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-3 py-3">
                      <p className="font-medium">
                        {getEvaluationPeriodLabel(ev.period_type, isEn ? "en" : "ar")}
                      </p>
                      <p className="text-[11px] text-muted-foreground tabular-nums">
                        {ev.period_start} → {ev.period_end}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-center tabular-nums">
                      <p className="font-bold text-foreground">
                        {Number(ev.overall_score).toFixed(2)} / 5
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        {ev.quality_score}/{ev.schedule_score}/{ev.hse_score}/
                        {ev.cooperation_score}/{ev.billing_accuracy_score}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-center">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${getEvaluationStatusBadgeClass(
                          ev.status
                        )}`}
                      >
                        {getEvaluationStatusLabel(ev.status, isEn ? "en" : "ar")}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-end">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        {ev.status === "draft" && canWriteEval ? (
                          <>
                            <button
                              type="button"
                              disabled={isPending}
                              onClick={() => openEditEval(ev)}
                              className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-semibold hover:bg-muted"
                            >
                              <Edit3 className="h-3 w-3" />
                              <span>{isEn ? "Edit" : "تعديل"}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isPending}
                              onClick={() =>
                                runSimpleAction(() =>
                                  submitSubcontractorEvaluationAction({
                                    evaluationId: ev.id,
                                    expectedStatus: ev.status,
                                  })
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-primary px-2 py-1 text-[11px] font-semibold text-primary-foreground hover:bg-primary/90"
                            >
                              <Send className="h-3 w-3" />
                              <span>{isEn ? "Submit" : "إرسال"}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isPending}
                              onClick={() =>
                                runSimpleAction(() =>
                                  deleteSubcontractorEvaluationDraftAction({
                                    evaluationId: ev.id,
                                    expectedStatus: ev.status,
                                  })
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-300 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-500/40 dark:text-rose-300"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>{isEn ? "Delete" : "حذف"}</span>
                            </button>
                          </>
                        ) : null}

                        {ev.status === "submitted" && canApproveEval ? (
                          <>
                            <button
                              type="button"
                              disabled={isPending}
                              onClick={() =>
                                runSimpleAction(() =>
                                  approveSubcontractorEvaluationAction({
                                    evaluationId: ev.id,
                                    expectedStatus: ev.status,
                                  })
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              <span>{isEn ? "Approve" : "اعتماد"}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isPending}
                              onClick={() => {
                                setRejectingEval(ev);
                                setRejectReason("");
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-300 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-500/40 dark:text-rose-300"
                            >
                              <XCircle className="h-3 w-3" />
                              <span>{isEn ? "Reject" : "رفض"}</span>
                            </button>
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Modal: Create / Edit Evaluation */}
      {evalModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="text-base font-bold text-foreground">
                {editingEval
                  ? isEn
                    ? "Edit Evaluation Draft"
                    : "تعديل مسودة تقييم المقاول"
                  : isEn
                    ? "New Subcontractor Evaluation"
                    : "إضافة تقييم جديد لمقاول الباطن"}
              </h3>
              <button
                type="button"
                onClick={() => setEvalModalOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEval} className="mt-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Subcontractor *" : "المقاول *"}
                  </label>
                  <select
                    required
                    disabled={Boolean(editingEval)}
                    value={subId}
                    onChange={(e) => {
                      setSubId(e.target.value);
                      setContractId("");
                    }}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  >
                    <option value="">{isEn ? "— Select —" : "— اختر المقاول —"}</option>
                    {subcontractors.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name_ar}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Period Type *" : "نوع فترة التقييم *"}
                  </label>
                  <select
                    value={periodType}
                    onChange={(e) =>
                      setPeriodType(e.target.value as SubcontractorEvaluationPeriodType)
                    }
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  >
                    <option value="per_project">{isEn ? "Per Project" : "لكل مشروع"}</option>
                    <option value="quarterly">{isEn ? "Quarterly" : "ربع سنوي"}</option>
                    <option value="annual">{isEn ? "Annual" : "سنوي"}</option>
                    <option value="ad_hoc">{isEn ? "Ad-hoc" : "تقييم خاص"}</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Project (Optional)" : "المشروع (اختياري)"}
                  </label>
                  <select
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  >
                    <option value="">{isEn ? "— None —" : "— بدون مشروع —"}</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.project_code} — {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Contract (Optional)" : "العقد (اختياري)"}
                  </label>
                  <select
                    value={contractId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setContractId(val);
                      const found = contracts.find((c) => c.id === val);
                      if (found && !projectId) {
                        setProjectId(found.project_id);
                      }
                    }}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  >
                    <option value="">{isEn ? "— None —" : "— بدون عقد —"}</option>
                    {contractOptionsForSub.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.contract_no} — {c.subcontractor_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Period Start *" : "بداية الفترة *"}
                  </label>
                  <input
                    type="date"
                    required
                    value={periodStart}
                    onChange={(e) => setPeriodStart(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Period End *" : "نهاية الفترة *"}
                  </label>
                  <input
                    type="date"
                    required
                    value={periodEnd}
                    onChange={(e) => setPeriodEnd(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-border bg-muted/30 p-3">
                <p className="mb-2 font-bold text-foreground">
                  {isEn
                    ? "Evaluation Criteria (1 to 5 — DB computes overall average)"
                    : "معايير التقييم (من 1 إلى 5 — المتوسط العام يُحسب في قاعدة البيانات)"}
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {SCORE_CRITERIA.map((c) => {
                    const value =
                      c.key === "quality"
                        ? qualityScore
                        : c.key === "schedule"
                          ? scheduleScore
                          : c.key === "hse"
                            ? hseScore
                            : c.key === "cooperation"
                              ? cooperationScore
                              : billingScore;
                    const setter =
                      c.key === "quality"
                        ? setQualityScore
                        : c.key === "schedule"
                          ? setScheduleScore
                          : c.key === "hse"
                            ? setHseScore
                            : c.key === "cooperation"
                              ? setCooperationScore
                              : setBillingScore;
                    return (
                      <div key={c.key}>
                        <label className="mb-1 block font-semibold">
                          {isEn ? c.labelEn : c.labelAr}
                        </label>
                        <select
                          value={value}
                          onChange={(e) => setter(e.target.value)}
                          className="w-full rounded-xl border border-border bg-background px-3 py-2"
                        >
                          <option value="5">5 — {isEn ? "Excellent" : "ممتاز"}</option>
                          <option value="4">4 — {isEn ? "Very Good" : "جيد جداً"}</option>
                          <option value="3">3 — {isEn ? "Good" : "جيد"}</option>
                          <option value="2">2 — {isEn ? "Weak" : "ضعيف"}</option>
                          <option value="1">1 — {isEn ? "Poor" : "مرفوض / سيئ"}</option>
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Strengths" : "نقاط القوة"}
                  </label>
                  <textarea
                    rows={2}
                    value={strengths}
                    onChange={(e) => setStrengths(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Weaknesses" : "نقاط الضعف / الملاحظات"}
                  </label>
                  <textarea
                    rows={2}
                    value={weaknesses}
                    onChange={(e) => setWeaknesses(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "General Notes" : "ملاحظات عامة"}
                </label>
                <textarea
                  rows={2}
                  value={evalNotes}
                  onChange={(e) => setEvalNotes(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEvalModalOpen(false)}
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
                  <span>{isEn ? "Save Draft" : "حفظ المسودة"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Modal: Update Classification */}
      {classModalSub ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="text-base font-bold text-foreground">
                {isEn
                  ? `Classification — ${classModalSub.name_ar}`
                  : `تعديل تصنيف المقاول — ${classModalSub.name_ar}`}
              </h3>
              <button
                type="button"
                onClick={() => setClassModalSub(null)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveClassification} className="mt-4 space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Classification Status *" : "حالة التصنيف *"}
                </label>
                <select
                  value={classStatus}
                  onChange={(e) =>
                    setClassStatus(e.target.value as SubcontractorClassificationStatus)
                  }
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                >
                  <option value="preferred">{isEn ? "Preferred" : "مفضل"}</option>
                  <option value="approved">{isEn ? "Approved" : "معتمد"}</option>
                  <option value="watch">{isEn ? "Watch" : "تحت المراقبة"}</option>
                  <option value="blacklisted">
                    {isEn ? "Blacklisted (Blocked)" : "موقوف (القائمة السوداء)"}
                  </option>
                </select>
              </div>

              <div>
                <label className="mb-1 block font-semibold">
                  {classStatus === "blacklisted"
                    ? isEn
                      ? "Reason / Notes (Required for Blacklisted) *"
                      : "السبب / الملاحظات (مطلوب عند الإيقاف) *"
                    : isEn
                      ? "Classification Notes"
                      : "ملاحظات التصنيف"}
                </label>
                <textarea
                  rows={3}
                  required={classStatus === "blacklisted"}
                  value={classNotes}
                  onChange={(e) => setClassNotes(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setClassModalSub(null)}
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
                  <span>{isEn ? "Save Classification" : "حفظ التصنيف"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Modal: Reject Evaluation */}
      {rejectingEval ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="text-base font-bold text-foreground">
                {isEn ? "Reject Evaluation" : "رفض التقييم"}
              </h3>
              <button
                type="button"
                onClick={() => setRejectingEval(null)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleRejectEval} className="mt-4 space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Rejection Reason *" : "سبب الرفض *"}
                </label>
                <textarea
                  rows={3}
                  required
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRejectingEval(null)}
                  className="rounded-xl border border-border px-4 py-2 font-semibold hover:bg-muted"
                >
                  {isEn ? "Cancel" : "إلغاء"}
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                >
                  {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  <span>{isEn ? "Confirm Rejection" : "تأكيد الرفض"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
