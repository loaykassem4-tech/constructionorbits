"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Send,
  Trash2,
  X,
} from "lucide-react";
import {
  approveSubcontractOpeningBalancesAction,
  approveSubcontractVariationAction,
  approveSubcontractorContractAction,
  createSubcontractVariationAction,
  createSubcontractorIpcAction,
  deleteSubcontractorContractDraftAction,
  recordSubcontractorAdvanceAction,
  releaseSubcontractorRetentionAction,
  setSubcontractOpeningBalancesAction,
  submitSubcontractVariationAction,
  submitSubcontractorContractAction,
  updateSubcontractorContractDraftAction,
  type SubcontractActionResult,
} from "@/app/(dashboard)/subcontracts/actions";
import { EntityAttachmentsPanel } from "@/components/EntityAttachmentsPanel";
import { useLanguage } from "@/components/LanguageProvider";
import { canRoleUploadEntityAttachments } from "@/lib/attachment-types";
import { formatNullableNumber, formatRiyadhDate, formatSAR } from "@/lib/format";
import { computeApgCoverage, type GuaranteeInsuranceRow } from "@/lib/guarantees";
import type { UserRole } from "@/lib/permissions";
import {
  getSubcontractIpcStatusBadgeClass,
  getSubcontractIpcStatusLabel,
  getSubcontractStatusBadgeClass,
  getSubcontractStatusLabel,
  getSvoStatusBadgeClass,
  getSvoStatusLabel,
  type SubcontractVariationRow,
  type SubcontractorAdvanceRow,
  type SubcontractorContractLineRow,
  type SubcontractorContractRow,
  type SubcontractorDeductionType,
  type SubcontractorIpcRow,
  type SubcontractorRetentionReleaseRow,
  type SubcontractorVsClientComparisonRow,
} from "@/lib/subcontracts";

interface BoqOption {
  line_uid: string;
  item_code: string;
  title: string;
  unit: string | null;
}

interface SubcontractorDirectoryOption {
  id: string;
  name_ar: string;
  name_en: string | null;
  vat_number: string | null;
}

interface DraftEditLine {
  key: string;
  boq_line_uid: string;
  description: string;
  unit: string;
  contract_qty: string;
  unit_rate_sar: string;
}

export function SubcontractDetailClient({
  contract,
  lines,
  advances,
  retentionReleases,
  variations,
  ipcs,
  comparisons,
  boqOptions,
  subcontractors = [],
  projectLabel,
  currentUserId,
  userRole,
  canWrite,
  canApprove,
  canFinance,
  canApproveOpening,
  apgGuarantees = [],
  apgLoadError = false,
  todayIso,
}: {
  contract: SubcontractorContractRow;
  lines: SubcontractorContractLineRow[];
  advances: SubcontractorAdvanceRow[];
  retentionReleases: SubcontractorRetentionReleaseRow[];
  variations: SubcontractVariationRow[];
  ipcs: SubcontractorIpcRow[];
  comparisons: SubcontractorVsClientComparisonRow[];
  boqOptions: BoqOption[];
  subcontractors?: SubcontractorDirectoryOption[];
  projectLabel: string;
  currentUserId: string;
  userRole: UserRole;
  canWrite: boolean;
  canApprove: boolean;
  canFinance: boolean;
  canApproveOpening: boolean;
  apgGuarantees?: readonly Pick<
    GuaranteeInsuranceRow,
    | "record_type"
    | "direction"
    | "category"
    | "subcontract_id"
    | "status"
    | "expiry_date"
    | "amount_sar"
  >[];
  apgLoadError?: boolean;
  todayIso: string;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [isPending, startTransition] = useTransition();
  const submittingRef = useRef(false);
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  const [openingOpen, setOpeningOpen] = useState(false);
  const [cutoffDate, setCutoffDate] = useState(contract.cutoff_date ?? todayIso);
  const [opAdvPaid, setOpAdvPaid] = useState(String(contract.opening_advance_paid_sar));
  const [opAdvRec, setOpAdvRec] = useState(String(contract.opening_advance_recovered_sar));
  const [opRetHeld, setOpRetHeld] = useState(String(contract.opening_retention_held_sar));
  const [opLineQtys, setOpLineQtys] = useState<Record<string, string>>({});

  const [advOpen, setAdvOpen] = useState(false);
  const [advDate, setAdvDate] = useState(todayIso);
  const [advAmt, setAdvAmt] = useState("");
  const [advInvNo, setAdvInvNo] = useState("");

  const [relOpen, setRelOpen] = useState(false);
  const [relDate, setRelDate] = useState(todayIso);
  const [relAmt, setRelAmt] = useState("");
  const [relReason, setRelReason] = useState("");
  const [relRef, setRelRef] = useState("");

  const [svoOpen, setSvoOpen] = useState(false);
  const [svoReason, setSvoReason] = useState("");
  const [svoMode, setSvoMode] = useState<"qty_delta" | "new_line">("qty_delta");
  const [svoLineId, setSvoLineId] = useState(lines[0]?.id ?? "");
  const [svoDelta, setSvoDelta] = useState("");
  const [svoBoqUid, setSvoBoqUid] = useState(boqOptions[0]?.line_uid ?? "");
  const [svoDesc, setSvoDesc] = useState("");
  const [svoUnit, setSvoUnit] = useState("m");
  const [svoRate, setSvoRate] = useState("");
  const [svoAttId, setSvoAttId] = useState<string | null>(null);

  const [ipcOpen, setIpcOpen] = useState(false);
  const [ipcFrom, setIpcFrom] = useState(todayIso);
  const [ipcTo, setIpcTo] = useState(todayIso);
  const [ipcInvNo, setIpcInvNo] = useState("");
  const [ipcLineQtys, setIpcLineQtys] = useState<Record<string, string>>({});
  const [dedType, setDedType] = useState<SubcontractorDeductionType>("price_reduction");
  const [dedAmt, setDedAmt] = useState("");
  const [dedReason, setDedReason] = useState("");
  const [dedReducesCost, setDedReducesCost] = useState(true);

  const [editDraftOpen, setEditDraftOpen] = useState(false);
  const [editSubId, setEditSubId] = useState(contract.subcontractor_id ?? "");
  const [editSubName, setEditSubName] = useState(contract.subcontractor_name);
  const [editVatNo, setEditVatNo] = useState(contract.subcontractor_vat_no ?? "");
  const [editTrade, setEditTrade] = useState(contract.trade_specialty ?? "");
  const [editAdvancePct, setEditAdvancePct] = useState(String(contract.advance_pct));
  const [editRetentionPct, setEditRetentionPct] = useState(String(contract.retention_pct));
  const [editVatPct, setEditVatPct] = useState(String(contract.vat_pct));
  const [editCutoffDate, setEditCutoffDate] = useState(contract.cutoff_date ?? "");
  const [editNotes, setEditNotes] = useState(contract.notes ?? "");
  const [editLines, setEditLines] = useState<DraftEditLine[]>([]);
  const [editFormError, setEditFormError] = useState<string | null>(null);

  const [deleteDraftOpen, setDeleteDraftOpen] = useState(false);
  const [deleteReason, setDeleteReason] = useState("");

  const openEditDraftModal = () => {
    setEditSubId(contract.subcontractor_id ?? "");
    setEditSubName(contract.subcontractor_name);
    setEditVatNo(contract.subcontractor_vat_no ?? "");
    setEditTrade(contract.trade_specialty ?? "");
    setEditAdvancePct(String(contract.advance_pct));
    setEditRetentionPct(String(contract.retention_pct));
    setEditVatPct(String(contract.vat_pct));
    setEditCutoffDate(contract.cutoff_date ?? "");
    setEditNotes(contract.notes ?? "");
    setEditLines(
      lines.map((l) => ({
        key: l.id,
        boq_line_uid: l.boq_line_uid,
        description: l.description,
        unit: l.unit,
        contract_qty: String(l.contract_qty),
        unit_rate_sar: String(l.unit_rate_sar),
      }))
    );
    setEditFormError(null);
    setEditDraftOpen(true);
  };

  const approvedIpcs = useMemo(
    () => ipcs.filter((i) => i.status === "approved" || i.status === "paid"),
    [ipcs]
  );
  const retentionHeld =
    Number(contract.opening_retention_held_sar) +
    approvedIpcs.reduce((s, i) => s + Number(i.retention_deduction_sar), 0) -
    retentionReleases.reduce((s, r) => s + Number(r.amount_sar), 0);
  const advanceBalance =
    Number(contract.opening_advance_paid_sar) -
    Number(contract.opening_advance_recovered_sar) +
    advances.reduce((s, a) => s + Number(a.amount_ex_vat_sar), 0) -
    approvedIpcs.reduce((s, i) => s + Number(i.advance_recovery_sar), 0);
  const hasOpenIpc = ipcs.some((i) => i.status === "draft" || i.status === "submitted");
  const advApg = useMemo(
    () =>
      computeApgCoverage(
        apgGuarantees,
        contract.id,
        Math.max(0, advanceBalance),
        Number(advAmt) > 0 ? Number(advAmt) : 0,
        todayIso
      ),
    [apgGuarantees, contract.id, advanceBalance, advAmt, todayIso]
  );

  const staleMessage = isEn
    ? "This record was updated elsewhere. Reloaded with latest state — please review before retrying."
    : "تغيرت حالة السجل من مستخدم أو نافذة أخرى؛ تم تحديث الصفحة بأحدث البيانات. يرجى المراجعة قبل المحاولة مجدداً.";

  const runAction = (
    fn: () => Promise<SubcontractActionResult>,
    onSuccess?: (res: SubcontractActionResult) => void
  ) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setNotice(null);
    startTransition(async () => {
      try {
        const res = await fn();
        if (!res.ok && res.code === "STALE_STATE") {
          setNotice({ tone: "error", message: staleMessage });
          router.refresh();
          return;
        }
        setNotice({ tone: res.ok ? "success" : "error", message: res.message });
        if (res.ok) {
          onSuccess?.(res);
          router.refresh();
        }
      } finally {
        submittingRef.current = false;
      }
    });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link
            href="/subcontracts"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline dark:text-accent"
          >
            <ArrowRight className={`h-3.5 w-3.5 ${isEn ? "rotate-180" : ""}`} />
            <span>{isEn ? "Back to Subcontracts" : "العودة إلى عقود الباطن"}</span>
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold text-foreground tabular-nums">
              {contract.contract_no}
            </h1>
            <span className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${getSubcontractStatusBadgeClass(contract.status)}`}>
              {getSubcontractStatusLabel(contract.status, locale)}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            {projectLabel} • {contract.subcontractor_name}
            {contract.trade_specialty ? ` (${contract.trade_specialty})` : ""}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canWrite && contract.status === "draft" ? (
            <>
              <button
                type="button"
                disabled={isPending}
                onClick={openEditDraftModal}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-60"
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>{isEn ? "Edit Draft" : "تعديل المسودة"}</span>
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={() => {
                  setDeleteReason("");
                  setDeleteDraftOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-300/80 bg-red-50 px-4 py-2 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:opacity-60 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-200"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{isEn ? "Delete Draft" : "حذف المسودة"}</span>
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={() =>
                  runAction(() =>
                    submitSubcontractorContractAction({
                      contractId: contract.id,
                      expectedStatus: contract.status,
                    })
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60"
              >
                {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                <span>{isEn ? "Submit Contract" : "إرسال العقد للاعتماد"}</span>
              </button>
            </>
          ) : null}

          {canApprove && contract.status === "submitted" ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() =>
                runAction(() =>
                  approveSubcontractorContractAction({
                    contractId: contract.id,
                    expectedStatus: contract.status,
                  })
                )
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
            >
              {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              <span>{isEn ? "Approve & Activate" : "اعتماد وتفعيل العقد"}</span>
            </button>
          ) : null}

          {canWrite && contract.status === "active" && !hasOpenIpc ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => setIpcOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isEn ? "New IPC" : "مستخلص جديد"}</span>
            </button>
          ) : null}
        </div>
      </div>

      {notice ? (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm ${
            notice.tone === "success"
              ? "border-emerald-300/70 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
              : "border-red-300/70 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
          }`}
        >
          {notice.tone === "success" ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
          <span>{notice.message}</span>
        </div>
      ) : null}

      {/* Financial Summary */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs text-muted-foreground">{isEn ? "Original Value (ex-VAT)" : "قيمة العقد الأساسية"}</p>
          <p className="mt-1 text-lg font-bold tabular-nums">{formatSAR(contract.contract_value_sar, "0", locale)}</p>
          <p className="text-[11px] text-muted-foreground tabular-nums">
            {isEn ? "Adv" : "مقدم"} {contract.advance_pct}% • {isEn ? "Ret" : "ضمان"} {contract.retention_pct}% • {isEn ? "VAT" : "ضريبة"} {contract.vat_pct}%
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs text-muted-foreground">{isEn ? "Advance Balance" : "رصيد الدفعة المقدمة"}</p>
          <p className="mt-1 text-lg font-bold text-amber-700 dark:text-amber-300 tabular-nums">{formatSAR(advanceBalance, "0", locale)}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs text-muted-foreground">{isEn ? "Retention Held (Available)" : "الضمان المحتجز المتاح"}</p>
          <p className="mt-1 text-lg font-bold tabular-nums">{formatSAR(retentionHeld, "0", locale)}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs text-muted-foreground">{isEn ? "Opening Balance Status" : "حالة الأرصدة الافتتاحية"}</p>
          <p className="mt-1 text-sm font-bold text-foreground">
            {contract.opening_status === "approved"
              ? isEn ? "Approved & Locked" : "معتمد ومقفل"
              : contract.opening_status === "draft"
                ? isEn ? "Draft" : "مسودة"
                : isEn ? "None" : "لا يوجد"}
          </p>
          {contract.cutoff_date ? (
            <p className="text-[11px] text-muted-foreground">{isEn ? "Cut-off: " : "تاريخ القطع: "}{contract.cutoff_date}</p>
          ) : null}
        </div>
      </div>

      {/* Opening Balances Section */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
              {contract.opening_status === "approved" ? <Lock className="h-4 w-4 text-muted-foreground" /> : null}
              <span>{isEn ? "Opening Balances (Running Contracts)" : "الأرصدة الافتتاحية (للعقود الجارية)"}</span>
            </h2>
            <p className="text-xs text-muted-foreground">
              {isEn
                ? "Opening balances post ZERO actual_costs and lock after Admin approval."
                : "الأرصدة الافتتاحية لا ترحّل أي تكاليف فعلية وتُقفل نهائياً بعد اعتماد مدير النظام."}
            </p>
          </div>
          <div className="flex gap-2">
            {canWrite && contract.opening_status !== "approved" ? (
              <button
                type="button"
                disabled={isPending}
                onClick={() => setOpeningOpen(true)}
                className="rounded-xl border border-border px-3 py-1.5 text-xs font-semibold hover:bg-muted"
              >
                {isEn ? "Edit Opening Balances" : "تعديل الأرصدة الافتتاحية"}
              </button>
            ) : null}
            {canApproveOpening && contract.opening_status === "draft" ? (
              <button
                type="button"
                disabled={isPending}
                onClick={() =>
                  runAction(() =>
                    approveSubcontractOpeningBalancesAction({ contractId: contract.id })
                  )
                }
                className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
              >
                {isEn ? "Approve & Lock" : "اعتماد وقفل"}
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {/* Contract Lines */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        <div className="border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-bold">{isEn ? "Contract Lines" : "بنود العقد"}</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-start text-sm">
            <thead className="border-b border-border bg-muted/50 text-xs font-semibold text-muted-foreground">
              <tr>
                <th className="px-4 py-3 text-start">{isEn ? "Description" : "الوصف"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Unit" : "الوحدة"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Contract Qty" : "كمية العقد"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Rate (SAR)" : "الفئة (ر.س)"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Opening Cert. Qty" : "الكمية الافتتاحية"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {lines.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-3 font-medium text-foreground">
                    {l.description}
                    {l.added_by_variation_id ? (
                      <span className="ms-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
                        {isEn ? "SVO" : "أمر تغيير"}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">{l.unit}</td>
                  <td className="px-4 py-3 tabular-nums">{formatNullableNumber(l.contract_qty)}</td>
                  <td className="px-4 py-3 tabular-nums">{formatSAR(l.unit_rate_sar, "0", locale)}</td>
                  <td className="px-4 py-3 tabular-nums">{formatNullableNumber(l.opening_certified_qty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Advances & Retention Releases */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold">{isEn ? "Advances (No Cost Posted)" : "الدفعات المقدمة (لا تُرحّل كتكلفة)"}</h2>
            {canFinance && contract.status === "active" ? (
              <button type="button" onClick={() => setAdvOpen(true)} className="rounded-lg border border-border px-2.5 py-1 text-xs font-semibold hover:bg-muted">
                + {isEn ? "Record Advance" : "تسجيل دفعة"}
              </button>
            ) : null}
          </div>
          {advances.length === 0 ? (
            <p className="text-xs text-muted-foreground">{isEn ? "No advances recorded." : "لا توجد دفعات مقدمة."}</p>
          ) : (
            <div className="divide-y divide-border text-xs">
              {advances.map((a) => (
                <div key={a.id} className="flex items-center justify-between py-2">
                  <span>{formatRiyadhDate(a.advance_date, undefined, locale)} {a.vendor_tax_invoice_no ? `• ${a.vendor_tax_invoice_no}` : ""}</span>
                  <span className="font-bold tabular-nums">{formatSAR(a.amount_ex_vat_sar, "0", locale)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-border bg-card p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold">{isEn ? "Retention Releases" : "الإفراج عن ضمان حسن التنفيذ"}</h2>
            {canFinance && retentionHeld > 0 ? (
              <button type="button" onClick={() => setRelOpen(true)} className="rounded-lg border border-border px-2.5 py-1 text-xs font-semibold hover:bg-muted">
                + {isEn ? "Release" : "صرف ضمان"}
              </button>
            ) : null}
          </div>
          {retentionReleases.length === 0 ? (
            <p className="text-xs text-muted-foreground">{isEn ? "No retention releases yet." : "لا توجد عمليات إفراج عن الضمان."}</p>
          ) : (
            <div className="divide-y divide-border text-xs">
              {retentionReleases.map((r) => (
                <div key={r.id} className="flex items-center justify-between py-2">
                  <span>{formatRiyadhDate(r.release_date, undefined, locale)} • {r.reason}</span>
                  <span className="font-bold tabular-nums">{formatSAR(r.amount_sar, "0", locale)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Variations (SVO) */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold">{isEn ? "Subcontract Variations (SVO)" : "أوامر التغيير لعقد الباطن (SVO)"}</h2>
          {canWrite && contract.status === "active" ? (
            <button type="button" onClick={() => setSvoOpen(true)} className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold hover:bg-muted">
              + {isEn ? "New SVO" : "أمر تغيير جديد"}
            </button>
          ) : null}
        </div>
        {variations.length === 0 ? (
          <p className="text-xs text-muted-foreground">{isEn ? "No variations yet." : "لا توجد أوامر تغيير."}</p>
        ) : (
          <div className="space-y-2">
            {variations.map((v) => (
              <div key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 p-3 text-xs">
                <div>
                  <span className="font-bold tabular-nums">{v.vo_no}</span>{" "}
                  <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${getSvoStatusBadgeClass(v.status)}`}>
                    {getSvoStatusLabel(v.status, locale)}
                  </span>
                  <p className="mt-1 text-muted-foreground">{v.reason} — <strong className="tabular-nums">{formatSAR(v.amount_sar, "0", locale)}</strong></p>
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setSvoAttId(v.id)} className="rounded-lg border border-border bg-card px-2.5 py-1 font-semibold">
                    {isEn ? "Attachments" : "المرفقات"}
                  </button>
                  {canWrite && v.status === "draft" ? (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => runAction(() => submitSubcontractVariationAction({ contractId: contract.id, variationId: v.id, expectedStatus: v.status }))}
                      className="rounded-lg bg-primary px-2.5 py-1 font-semibold text-primary-foreground disabled:opacity-60"
                    >
                      {isEn ? "Submit" : "إرسال"}
                    </button>
                  ) : null}
                  {canApprove && v.status === "submitted" ? (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => runAction(() => approveSubcontractVariationAction({ contractId: contract.id, variationId: v.id, expectedStatus: v.status }))}
                      className="rounded-lg bg-emerald-600 px-2.5 py-1 font-semibold text-white disabled:opacity-60"
                    >
                      {isEn ? "Approve" : "اعتماد"}
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* IPCs List */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        <div className="border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-bold">{isEn ? "Subcontractor IPCs" : "مستخلصات مقاول الباطن"}</h2>
        </div>
        {ipcs.length === 0 ? (
          <p className="p-5 text-xs text-muted-foreground">{isEn ? "No IPCs created yet." : "لم يتم إنشاء مستخلصات بعد."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead className="border-b border-border bg-muted/50 text-xs font-semibold text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-start">#</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Period" : "الفترة"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Current Gross" : "الإجمالي الحالي"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Net Payable" : "صافي المستحق"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Cost Posted" : "التكلفة المرحّلة"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Status" : "الحالة"}</th>
                  <th className="px-4 py-3 text-end">{isEn ? "Action" : "إجراء"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {ipcs.map((ipc) => (
                  <tr key={ipc.id} className="hover:bg-muted/40">
                    <td className="px-4 py-3 font-bold tabular-nums">IPC #{ipc.ipc_number}</td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {ipc.period_from} → {ipc.period_to}
                    </td>
                    <td className="px-4 py-3 tabular-nums">{formatSAR(ipc.current_gross_sar, "0", locale)}</td>
                    <td className="px-4 py-3 font-semibold tabular-nums">{formatSAR(ipc.net_payable_sar, "0", locale)}</td>
                    <td className="px-4 py-3 tabular-nums">{formatSAR(ipc.cost_posted_sar, "0", locale)}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${getSubcontractIpcStatusBadgeClass(ipc.status)}`}>
                        {getSubcontractIpcStatusLabel(ipc.status, locale)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-end">
                      <Link
                        href={`/subcontracts/${contract.id}/ipcs/${ipc.id}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold hover:bg-muted"
                      >
                        <span>{isEn ? "Open" : "فتح"}</span>
                        <ArrowLeft className={`h-3.5 w-3.5 ${isEn ? "rotate-180" : ""}`} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Client vs Subcontractor BOQ Comparison */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        <div className="border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-bold">
            {isEn ? "Client vs Subcontractor Certified Qty Comparison" : "مقارنة الكميات المعتمدة: العميل مقابل مقاول الباطن"}
          </h2>
        </div>
        {comparisons.length === 0 ? (
          <p className="p-5 text-xs text-muted-foreground">{isEn ? "No certified comparison rows yet." : "لا توجد بيانات مقارنة معتمدة بعد."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-border bg-muted/50 font-semibold text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 text-start">{isEn ? "BOQ Item" : "بند BOQ"}</th>
                  <th className="px-4 py-2.5 text-start">{isEn ? "Sub Qty" : "كمية الباطن"}</th>
                  <th className="px-4 py-2.5 text-start">{isEn ? "Client Qty" : "كمية العميل"}</th>
                  <th className="px-4 py-2.5 text-start">{isEn ? "Warning" : "ملاحظة"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {comparisons.map((row) => (
                  <tr key={row.boq_line_uid}>
                    <td className="px-4 py-2.5 font-medium">{row.item_code} — {row.title}</td>
                    <td className="px-4 py-2.5 tabular-nums">{formatNullableNumber(row.subcontractor_certified_qty)} {row.subcontractor_unit}</td>
                    <td className="px-4 py-2.5 tabular-nums">{formatNullableNumber(row.client_certified_qty)} {row.client_unit}</td>
                    <td className="px-4 py-2.5">
                      {row.unit_mismatch ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                          <AlertTriangle className="h-3 w-3" /> {isEn ? "Unit mismatch" : "اختلاف وحدة"}
                        </span>
                      ) : row.subcontractor_exceeds_client ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                          <AlertTriangle className="h-3 w-3" /> {isEn ? "Sub > Client" : "الباطن > العميل"}
                        </span>
                      ) : (
                        <span className="text-emerald-700 dark:text-emerald-300">OK</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Opening Balance Modal */}
      {openingOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-bold">{isEn ? "Edit Opening Balances" : "تعديل الأرصدة الافتتاحية"}</h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div><label className="mb-1 block font-semibold">{isEn ? "Cut-off Date" : "تاريخ القطع"}</label><input type="date" value={cutoffDate} onChange={(e) => setCutoffDate(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" /></div>
              <div><label className="mb-1 block font-semibold">{isEn ? "Advance Paid" : "مقدم مدفوع"}</label><input type="number" step="any" min="0" value={opAdvPaid} onChange={(e) => setOpAdvPaid(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 tabular-nums" /></div>
              <div><label className="mb-1 block font-semibold">{isEn ? "Advance Recovered" : "مقدم مسترد"}</label><input type="number" step="any" min="0" value={opAdvRec} onChange={(e) => setOpAdvRec(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 tabular-nums" /></div>
              <div><label className="mb-1 block font-semibold">{isEn ? "Retention Held" : "ضمان محتجز"}</label><input type="number" step="any" min="0" value={opRetHeld} onChange={(e) => setOpRetHeld(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 tabular-nums" /></div>
            </div>
            <div className="space-y-2">
              {lines.map((l) => (
                <div key={l.id} className="flex items-center justify-between gap-3 text-xs">
                  <span>{l.description}</span>
                  <input type="number" step="any" min="0" placeholder={String(l.opening_certified_qty)} value={opLineQtys[l.id] ?? String(l.opening_certified_qty)} onChange={(e) => setOpLineQtys((p) => ({ ...p, [l.id]: e.target.value }))} className="w-32 rounded-lg border border-border bg-background px-2 py-1 tabular-nums" />
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setOpeningOpen(false)} className="rounded-xl border border-border px-3.5 py-2 text-xs font-semibold">{isEn ? "Cancel" : "إلغاء"}</button>
              <button
                type="button"
                disabled={isPending}
                onClick={() =>
                  runAction(
                    () =>
                      setSubcontractOpeningBalancesAction({
                        contractId: contract.id,
                        cutoffDate,
                        openingAdvancePaidSar: Number(opAdvPaid) || 0,
                        openingAdvanceRecoveredSar: Number(opAdvRec) || 0,
                        openingRetentionHeldSar: Number(opRetHeld) || 0,
                        lineOpenings: lines.map((l) => ({
                          contract_line_id: l.id,
                          opening_certified_qty: Number(opLineQtys[l.id] ?? l.opening_certified_qty) || 0,
                        })),
                      }),
                    () => setOpeningOpen(false)
                  )
                }
                className="rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60"
              >
                {isEn ? "Save Draft" : "حفظ المسودة"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Advance Modal */}
      {advOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-3 text-xs">
            <h3 className="text-base font-bold">{isEn ? "Record Subcontractor Advance" : "تسجيل دفعة مقدمة"}</h3>
            {apgLoadError ? (
              <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {isEn
                    ? "Could not verify Advance Payment Guarantee (APG) coverage right now."
                    : "تعذّر التحقق من تغطية ضمان الدفعة المقدمة حالياً."}
                </span>
              </div>
            ) : advApg.hasShortfall ? (
              <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-0.5">
                  <p className="font-bold">
                    {isEn
                      ? "Warning: Insufficient APG Coverage (non-blocking)"
                      : "تنبيه: تغطية ضمان الدفعة المقدمة غير كافية (غير مانع)"}
                  </p>
                  <p className="tabular-nums">
                    {isEn ? "Required: " : "المطلوب: "}
                    {formatSAR(advApg.requiredSar, "0", locale)} •{" "}
                    {isEn ? "Covered: " : "المغطى: "}
                    {formatSAR(advApg.coveredSar, "0", locale)} •{" "}
                    {isEn ? "Shortfall: " : "العجز: "}
                    <strong>{formatSAR(advApg.shortfallSar, "0", locale)}</strong>
                  </p>
                </div>
              </div>
            ) : null}
            <input type="date" value={advDate} onChange={(e) => setAdvDate(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
            <input type="number" step="any" min="0.01" placeholder={isEn ? "Amount ex-VAT (SAR)" : "المبلغ قبل الضريبة (ر.س)"} value={advAmt} onChange={(e) => setAdvAmt(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 tabular-nums" />
            <input type="text" placeholder={isEn ? "Vendor Tax Invoice #" : "رقم الفاتورة الضريبية"} value={advInvNo} onChange={(e) => setAdvInvNo(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAdvOpen(false)} className="rounded-xl border border-border px-3 py-1.5 font-semibold">{isEn ? "Cancel" : "إلغاء"}</button>
              <button
                type="button"
                disabled={isPending || !Number(advAmt)}
                onClick={() => runAction(() => recordSubcontractorAdvanceAction({ contractId: contract.id, advanceDate: advDate, amountExVatSar: Number(advAmt), vendorTaxInvoiceNo: advInvNo || null }), () => { setAdvOpen(false); setAdvAmt(""); })}
                className="rounded-xl bg-primary px-3 py-1.5 font-semibold text-primary-foreground disabled:opacity-60"
              >
                {isEn ? "Save" : "حفظ"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Retention Release Modal */}
      {relOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-3 text-xs">
            <h3 className="text-base font-bold">{isEn ? "Release Retention" : "الإفراج عن ضمان حسن التنفيذ"}</h3>
            <p className="text-muted-foreground">{isEn ? "Max available: " : "الحد المتاح: "}{formatSAR(retentionHeld, "0", locale)}</p>
            <input type="date" value={relDate} onChange={(e) => setRelDate(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
            <input type="number" step="any" min="0.01" max={retentionHeld} placeholder={isEn ? "Amount (SAR)" : "المبلغ (ر.س)"} value={relAmt} onChange={(e) => setRelAmt(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 tabular-nums" />
            <input type="text" placeholder={isEn ? "Payment Ref" : "مرجع السداد"} value={relRef} onChange={(e) => setRelRef(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
            <textarea rows={2} placeholder={isEn ? "Reason (mandatory)" : "السبب (إلزامي)"} value={relReason} onChange={(e) => setRelReason(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRelOpen(false)} className="rounded-xl border border-border px-3 py-1.5 font-semibold">{isEn ? "Cancel" : "إلغاء"}</button>
              <button
                type="button"
                disabled={isPending || !Number(relAmt) || !relReason.trim()}
                onClick={() => runAction(() => releaseSubcontractorRetentionAction({ contractId: contract.id, amountSar: Number(relAmt), releaseDate: relDate, reason: relReason, paymentRef: relRef || null }), () => { setRelOpen(false); setRelAmt(""); setRelReason(""); })}
                className="rounded-xl bg-primary px-3 py-1.5 font-semibold text-primary-foreground disabled:opacity-60"
              >
                {isEn ? "Confirm Release" : "تأكيد الصرف"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* SVO Modal */}
      {svoOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-3 text-xs">
            <h3 className="text-base font-bold">{isEn ? "New Subcontract Variation (SVO)" : "إنشاء أمر تغيير (SVO)"}</h3>
            <div className="flex gap-2">
              <button type="button" onClick={() => setSvoMode("qty_delta")} className={`rounded-lg px-3 py-1.5 font-semibold ${svoMode === "qty_delta" ? "bg-primary text-primary-foreground" : "border border-border"}`}>{isEn ? "Qty Delta (Existing Line)" : "تعديل كمية بند قائم"}</button>
              <button type="button" onClick={() => setSvoMode("new_line")} className={`rounded-lg px-3 py-1.5 font-semibold ${svoMode === "new_line" ? "bg-primary text-primary-foreground" : "border border-border"}`}>{isEn ? "New Line / New Rate" : "بند جديد / سعر جديد"}</button>
            </div>
            {svoMode === "qty_delta" ? (
              <div className="space-y-2">
                <select value={svoLineId} onChange={(e) => setSvoLineId(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2">
                  {lines.map((l) => <option key={l.id} value={l.id}>{l.description} ({l.contract_qty} {l.unit})</option>)}
                </select>
                <input type="number" step="any" placeholder={isEn ? "Qty Delta (+ or -)" : "فرق الكمية (+ أو -)"} value={svoDelta} onChange={(e) => setSvoDelta(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 tabular-nums" />
              </div>
            ) : (
              <div className="space-y-2">
                <select value={svoBoqUid} onChange={(e) => setSvoBoqUid(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2">
                  {boqOptions.map((b) => <option key={b.line_uid} value={b.line_uid}>{b.item_code} — {b.title}</option>)}
                </select>
                <input type="text" placeholder={isEn ? "Description" : "الوصف"} value={svoDesc} onChange={(e) => setSvoDesc(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
                <div className="grid grid-cols-3 gap-2">
                  <input type="text" placeholder={isEn ? "Unit" : "الوحدة"} value={svoUnit} onChange={(e) => setSvoUnit(e.target.value)} className="rounded-xl border border-border bg-background px-3 py-2" />
                  <input type="number" step="any" min="0.0001" placeholder={isEn ? "Qty" : "الكمية"} value={svoDelta} onChange={(e) => setSvoDelta(e.target.value)} className="rounded-xl border border-border bg-background px-3 py-2 tabular-nums" />
                  <input type="number" step="any" min="0" placeholder={isEn ? "Rate" : "الفئة"} value={svoRate} onChange={(e) => setSvoRate(e.target.value)} className="rounded-xl border border-border bg-background px-3 py-2 tabular-nums" />
                </div>
              </div>
            )}
            <textarea rows={2} placeholder={isEn ? "Mandatory reason..." : "السبب الإلزامي..."} value={svoReason} onChange={(e) => setSvoReason(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setSvoOpen(false)} className="rounded-xl border border-border px-3 py-1.5 font-semibold">{isEn ? "Cancel" : "إلغاء"}</button>
              <button
                type="button"
                disabled={isPending || !svoReason.trim() || !Number(svoDelta)}
                onClick={() =>
                  runAction(
                    () =>
                      createSubcontractVariationAction({
                        contractId: contract.id,
                        reason: svoReason,
                        lines:
                          svoMode === "qty_delta"
                            ? [{ contract_line_id: svoLineId, qty_delta: Number(svoDelta) }]
                            : [{ boq_line_uid: svoBoqUid, description: svoDesc, unit: svoUnit, qty_delta: Number(svoDelta), unit_rate_sar: Number(svoRate) }],
                      }),
                    () => { setSvoOpen(false); setSvoReason(""); setSvoDelta(""); }
                  )
                }
                className="rounded-xl bg-primary px-3 py-1.5 font-semibold text-primary-foreground disabled:opacity-60"
              >
                {isEn ? "Create SVO" : "حفظ أمر التغيير"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* SVO Attachments Modal */}
      {svoAttId ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">{isEn ? "SVO Approval Attachments" : "مرفقات اعتماد أمر التغيير"}</h3>
              <button type="button" onClick={() => setSvoAttId(null)} className="rounded-lg p-1 hover:bg-muted"><X className="h-4 w-4" /></button>
            </div>
            <EntityAttachmentsPanel
              entityType="subcontract_variation"
              entityId={svoAttId}
              entityStatus={variations.find((v) => v.id === svoAttId)?.status ?? "draft"}
              defaultCategory="approval"
              currentUserId={currentUserId}
              userRole={userRole}
              canUpload={canRoleUploadEntityAttachments(userRole, "subcontract_variation")}
            />
          </div>
        </div>
      ) : null}

      {/* Create Draft IPC Modal */}
      {ipcOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-4 text-xs">
            <h3 className="text-base font-bold">{isEn ? "Create Draft Subcontractor IPC" : "إنشاء مسودة مستخلص مقاول باطن"}</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div><label className="mb-1 block font-semibold">{isEn ? "Period From" : "من تاريخ"}</label><input type="date" value={ipcFrom} onChange={(e) => setIpcFrom(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" /></div>
              <div><label className="mb-1 block font-semibold">{isEn ? "Period To" : "إلى تاريخ"}</label><input type="date" value={ipcTo} onChange={(e) => setIpcTo(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" /></div>
              <div><label className="mb-1 block font-semibold">{isEn ? "Vendor Tax Inv #" : "رقم الفاتورة الضريبية"}</label><input type="text" value={ipcInvNo} onChange={(e) => setIpcInvNo(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" /></div>
            </div>
            <div className="space-y-2">
              <p className="font-bold">{isEn ? "Cumulative Quantity per Line" : "الكمية التراكمية لكل بند"}</p>
              {lines.map((l) => (
                <div key={l.id} className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 p-2.5">
                  <span>{l.description} ({isEn ? "Contract" : "تعاقدي"}: {l.contract_qty} {l.unit})</span>
                  <input type="number" step="any" min="0" placeholder={isEn ? "Cumulative qty" : "الكمية التراكمية"} value={ipcLineQtys[l.id] ?? ""} onChange={(e) => setIpcLineQtys((p) => ({ ...p, [l.id]: e.target.value }))} className="w-36 rounded-lg border border-border bg-background px-2 py-1 tabular-nums" />
                </div>
              ))}
            </div>
            <div className="space-y-2 rounded-xl border border-border p-3">
              <p className="font-bold">{isEn ? "Optional Deduction" : "استقطاع اختياري"}</p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <select value={dedType} onChange={(e) => { const t = e.target.value as SubcontractorDeductionType; setDedType(t); if (t === "price_reduction") setDedReducesCost(true); }} className="rounded-lg border border-border bg-background px-2 py-1.5">
                  <option value="price_reduction">{isEn ? "Price Reduction (pre-VAT)" : "تخفيض سعر (قبل الضريبة)"}</option>
                  <option value="contra_charge">{isEn ? "Contra Charge" : "خصم مقابل أعمال"}</option>
                  <option value="penalty">{isEn ? "Penalty" : "غرامة"}</option>
                  <option value="other">{isEn ? "Other" : "أخرى"}</option>
                </select>
                <input type="number" step="any" min="0" placeholder={isEn ? "Amount (SAR)" : "المبلغ (ر.س)"} value={dedAmt} onChange={(e) => setDedAmt(e.target.value)} className="rounded-lg border border-border bg-background px-2 py-1.5 tabular-nums" />
                <input type="text" placeholder={isEn ? "Reason" : "السبب"} value={dedReason} onChange={(e) => setDedReason(e.target.value)} className="rounded-lg border border-border bg-background px-2 py-1.5" />
              </div>
              {dedType !== "price_reduction" ? (
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" checked={dedReducesCost} onChange={(e) => setDedReducesCost(e.target.checked)} />
                  <span>{isEn ? "Reduces project cost" : "يخفض تكلفة المشروع"}</span>
                </label>
              ) : null}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setIpcOpen(false)} className="rounded-xl border border-border px-3.5 py-2 font-semibold">{isEn ? "Cancel" : "إلغاء"}</button>
              <button
                type="button"
                disabled={isPending}
                onClick={() => {
                  const ipcLines = lines
                    .filter((l) => ipcLineQtys[l.id] !== undefined && ipcLineQtys[l.id] !== "")
                    .map((l) => ({ contract_line_id: l.id, cumulative_qty: Number(ipcLineQtys[l.id]) }));
                  const deductions = Number(dedAmt) > 0 && dedReason.trim()
                    ? [{ deduction_type: dedType, amount_sar: Number(dedAmt), reason: dedReason.trim(), reduces_cost: dedType === "price_reduction" ? true : dedReducesCost }]
                    : [];
                  runAction(
                    () => createSubcontractorIpcAction({ contractId: contract.id, periodFrom: ipcFrom, periodTo: ipcTo, vendorTaxInvoiceNo: ipcInvNo || null, lines: ipcLines, deductions }),
                    (res) => { setIpcOpen(false); if (res.id) router.push(`/subcontracts/${contract.id}/ipcs/${res.id}`); }
                  );
                }}
                className="rounded-xl bg-primary px-3.5 py-2 font-semibold text-primary-foreground disabled:opacity-60"
              >
                {isEn ? "Create Draft IPC" : "إنشاء مسودة المستخلص"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Edit Draft Contract Modal */}
      {editDraftOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-border pb-4">
              <h2 className="text-lg font-bold text-foreground">
                {isEn ? "Edit Draft Subcontract" : "تعديل مسودة عقد مقاول الباطن"}
              </h2>
              <button
                type="button"
                disabled={isPending}
                onClick={() => setEditDraftOpen(false)}
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setEditFormError(null);
                const parsedLines: Array<{
                  boq_line_uid: string;
                  description: string;
                  unit: string;
                  contract_qty: number;
                  unit_rate_sar: number;
                }> = [];
                for (const l of editLines) {
                  const qty = Number(l.contract_qty);
                  const rate = Number(l.unit_rate_sar);
                  if (
                    !l.boq_line_uid ||
                    !l.description.trim() ||
                    !l.unit.trim() ||
                    !Number.isFinite(qty) ||
                    qty <= 0 ||
                    !Number.isFinite(rate) ||
                    rate < 0
                  ) {
                    setEditFormError(
                      isEn
                        ? "Complete all contract lines with a BOQ link, positive qty, and valid rate."
                        : "يرجى إكمال جميع بنود العقد مع ربطها ببند BOQ وكمية موجبة وسعر صالح."
                    );
                    return;
                  }
                  parsedLines.push({
                    boq_line_uid: l.boq_line_uid,
                    description: l.description.trim(),
                    unit: l.unit.trim(),
                    contract_qty: qty,
                    unit_rate_sar: rate,
                  });
                }
                const numVat = Number(editVatPct);
                if (numVat > 0 && !editVatNo.trim()) {
                  setEditFormError(
                    isEn
                      ? "VAT registration number is required when VAT is 15%."
                      : "الرقم الضريبي للمقاول مطلوب عند تطبيق ضريبة 15%."
                  );
                  return;
                }
                runAction(
                  () =>
                    updateSubcontractorContractDraftAction({
                      contractId: contract.id,
                      expectedStatus: contract.status,
                      subcontractorId: editSubId || null,
                      subcontractorName: editSubName,
                      subcontractorVatNo: editVatNo || null,
                      tradeSpecialty: editTrade || null,
                      advancePct: Number(editAdvancePct) || 0,
                      retentionPct: Number(editRetentionPct) || 0,
                      vatPct: numVat,
                      cutoffDate: editCutoffDate || null,
                      notes: editNotes || null,
                      lines: parsedLines,
                    }),
                  () => setEditDraftOpen(false)
                );
              }}
              className="mt-4 space-y-4"
            >
              {editFormError ? (
                <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
                  {editFormError}
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {subcontractors.length > 0 ? (
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-semibold">
                      {isEn
                        ? "Registered Subcontractor Directory (optional)"
                        : "اختيار من دليل المقاولين المسجلين (اختياري)"}
                    </label>
                    <select
                      value={editSubId}
                      onChange={(e) => {
                        const id = e.target.value;
                        setEditSubId(id);
                        if (!id) return;
                        const matched = subcontractors.find((s) => s.id === id);
                        if (matched) {
                          setEditSubName(matched.name_ar);
                          if (matched.vat_number) setEditVatNo(matched.vat_number);
                        }
                      }}
                      className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
                    >
                      <option value="">
                        {isEn
                          ? "— Enter subcontractor name manually —"
                          : "— إدخال اسم مقاول يدوياً —"}
                      </option>
                      {subcontractors.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name_ar}
                          {s.name_en ? ` (${s.name_en})` : ""}
                          {s.vat_number ? ` — VAT: ${s.vat_number}` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}

                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {isEn ? "Subcontractor Name" : "اسم مقاول الباطن"}
                  </label>
                  <input
                    type="text"
                    required
                    value={editSubName}
                    onChange={(e) => setEditSubName(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {isEn ? "VAT Number (required if 15%)" : "الرقم الضريبي (مطلوب عند 15%)"}
                  </label>
                  <input
                    type="text"
                    value={editVatNo}
                    onChange={(e) => setEditVatNo(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {isEn ? "Trade / Specialty" : "التخصص"}
                  </label>
                  <input
                    type="text"
                    value={editTrade}
                    onChange={(e) => setEditTrade(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {isEn ? "Opening Cut-off Date (optional)" : "تاريخ القطع (اختياري)"}
                  </label>
                  <input
                    type="date"
                    value={editCutoffDate}
                    onChange={(e) => setEditCutoffDate(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2 sm:col-span-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold">{isEn ? "Advance %" : "مقدم %"}</label>
                    <input type="number" min="0" max="50" step="0.01" value={editAdvancePct} onChange={(e) => setEditAdvancePct(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums" />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold">{isEn ? "Retention %" : "ضمان %"}</label>
                    <input type="number" min="0" max="20" step="0.01" value={editRetentionPct} onChange={(e) => setEditRetentionPct(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums" />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold">{isEn ? "VAT %" : "ضريبة %"}</label>
                    <select value={editVatPct} onChange={(e) => setEditVatPct(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums">
                      <option value="15">15%</option>
                      <option value="0">0%</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold">{isEn ? "BOQ-Linked Contract Lines" : "بنود العقد المرتبطة بـ BOQ"}</h3>
                  <button
                    type="button"
                    onClick={() =>
                      setEditLines((prev) => [
                        ...prev,
                        {
                          key: `${Date.now()}-${Math.random()}`,
                          boq_line_uid: "",
                          description: "",
                          unit: "m",
                          contract_qty: "",
                          unit_rate_sar: "",
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted/60 px-3 py-1.5 text-xs font-semibold"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{isEn ? "Add Line" : "إضافة بند"}</span>
                  </button>
                </div>

                {editLines.map((line, idx) => (
                  <div key={line.key} className="grid grid-cols-1 gap-2 rounded-xl border border-border bg-muted/30 p-3 sm:grid-cols-12">
                    <div className="sm:col-span-4">
                      <select
                        value={line.boq_line_uid}
                        onChange={(e) => {
                          const uid = e.target.value;
                          const matched = boqOptions.find((b) => b.line_uid === uid);
                          setEditLines((prev) =>
                            prev.map((l, i) =>
                              i === idx
                                ? {
                                    ...l,
                                    boq_line_uid: uid,
                                    description: l.description || matched?.title || "",
                                    unit: matched?.unit || l.unit,
                                  }
                                : l
                            )
                          );
                        }}
                        required
                        className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs"
                      >
                        <option value="">{isEn ? "Select BOQ line..." : "اختر بند BOQ..."}</option>
                        {boqOptions.map((b) => (
                          <option key={b.line_uid} value={b.line_uid}>
                            {b.item_code} — {b.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-3">
                      <input type="text" placeholder={isEn ? "Description" : "الوصف"} value={line.description} onChange={(e) => setEditLines((prev) => prev.map((l, i) => (i === idx ? { ...l, description: e.target.value } : l)))} required className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs" />
                    </div>
                    <div className="sm:col-span-1">
                      <input type="text" placeholder={isEn ? "Unit" : "الوحدة"} value={line.unit} onChange={(e) => setEditLines((prev) => prev.map((l, i) => (i === idx ? { ...l, unit: e.target.value } : l)))} required className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs" />
                    </div>
                    <div className="sm:col-span-2">
                      <input type="number" step="any" min="0.0001" placeholder={isEn ? "Qty" : "الكمية"} value={line.contract_qty} onChange={(e) => setEditLines((prev) => prev.map((l, i) => (i === idx ? { ...l, contract_qty: e.target.value } : l)))} required className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs tabular-nums" />
                    </div>
                    <div className="sm:col-span-2 flex items-center gap-1">
                      <input type="number" step="any" min="0" placeholder={isEn ? "Rate" : "الفئة"} value={line.unit_rate_sar} onChange={(e) => setEditLines((prev) => prev.map((l, i) => (i === idx ? { ...l, unit_rate_sar: e.target.value } : l)))} required className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs tabular-nums" />
                      {editLines.length > 1 ? (
                        <button type="button" onClick={() => setEditLines((prev) => prev.filter((_, i) => i !== idx))} className="rounded-lg p-1.5 text-danger hover:bg-danger/10">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>

              <textarea value={editNotes} onChange={(e) => setEditNotes(e.target.value)} rows={2} placeholder={isEn ? "Notes (optional)" : "ملاحظات (اختياري)"} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm" />

              <div className="flex justify-end gap-2">
                <button type="button" disabled={isPending} onClick={() => setEditDraftOpen(false)} className="rounded-xl border border-border px-4 py-2 text-xs font-semibold">
                  {isEn ? "Cancel" : "إلغاء"}
                </button>
                <button type="submit" disabled={isPending} className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60">
                  {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  <span>{isEn ? "Save Changes" : "حفظ التعديلات"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Delete Draft Confirmation Modal */}
      {deleteDraftOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-4 text-xs">
            <h3 className="text-base font-bold text-foreground">
              {isEn ? "Delete Draft Subcontract?" : "تأكيد حذف مسودة العقد"}
            </h3>
            <p className="text-muted-foreground leading-relaxed">
              {isEn
                ? `Are you sure you want to permanently delete draft contract ${contract.contract_no}? This action is logged in the audit trail.`
                : `هل أنت متأكد من حذف مسودة العقد ${contract.contract_no} نهائياً؟ سيتم توثيق الحذف في سجل التدقيق (audit_logs).`}
            </p>
            <div>
              <label className="mb-1 block font-semibold">
                {isEn ? "Reason (optional)" : "السبب (اختياري)"}
              </label>
              <textarea
                rows={2}
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder={isEn ? "Optional deletion reason..." : "سبب حذف المسودة (اختياري)..."}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isPending}
                onClick={() => setDeleteDraftOpen(false)}
                className="rounded-xl border border-border px-3.5 py-2 font-semibold"
              >
                {isEn ? "Cancel" : "إلغاء"}
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={() =>
                  runAction(
                    () =>
                      deleteSubcontractorContractDraftAction({
                        contractId: contract.id,
                        expectedStatus: contract.status,
                        reason: deleteReason || null,
                      }),
                    () => {
                      setDeleteDraftOpen(false);
                      router.push("/subcontracts");
                    }
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-3.5 py-2 font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                <span>{isEn ? "Confirm Delete" : "تأكيد الحذف"}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
