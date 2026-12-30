"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Ban,
  Building2,
  CalendarPlus,
  CheckCircle2,
  Edit3,
  Gavel,
  History,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  adjustGuaranteeAmountAction,
  cancelGuaranteeAction,
  claimGuaranteeAction,
  createGuaranteeInsuranceAction,
  extendGuaranteeAction,
  releaseGuaranteeAction,
  updateGuaranteeInsuranceAction,
  type GuaranteeActionResult,
} from "@/app/(dashboard)/guarantees/actions";
import { EntityAttachmentsPanel } from "@/components/EntityAttachmentsPanel";
import { useLanguage } from "@/components/LanguageProvider";
import { formatRiyadhDate, formatSAR } from "@/lib/format";
import {
  canonicalizeInstitution,
  computeGuaranteeStatus,
  getGuaranteeCategoryLabel,
  getGuaranteeDirectionLabel,
  getGuaranteeStatusBadgeClass,
  getGuaranteeStatusLabel,
  getInstitutionDisplayLabel,
  getInstitutionsForType,
  getRecordTypeLabel,
  type GuaranteeExtensionRow,
  type GuaranteeInsuranceRow,
} from "@/lib/guarantees";
import type { UserRole } from "@/lib/permissions";

export function GuaranteeDetailClient({
  record,
  extensions,
  projectLabel,
  subcontractLabel,
  replacedRef,
  replacingRecord,
  readyAttachmentCount,
  currentUserId,
  userRole,
  canManage,
  canClose,
  canUploadAttachment,
  todayIso,
}: {
  record: GuaranteeInsuranceRow;
  extensions: GuaranteeExtensionRow[];
  projectLabel: string | null;
  subcontractLabel: string | null;
  replacedRef: { id: string; reference_no: string } | null;
  replacingRecord: { id: string; reference_no: string } | null;
  readyAttachmentCount: number;
  currentUserId: string;
  userRole: UserRole;
  canManage: boolean;
  canClose: boolean;
  canUploadAttachment: boolean;
  todayIso: string;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const isCompanyLevel = record.project_id === null;
  const isActive = record.status === "active";

  const computed = computeGuaranteeStatus(
    record.status,
    record.expiry_date,
    todayIso
  );

  const [isPending, startTransition] = useTransition();
  const submittingRef = useRef(false);
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  const [modal, setModal] = useState<
    null | "edit" | "extend" | "adjust" | "renew" | "release" | "claim" | "cancel"
  >(null);

  // Edit fields
  const [editCounterparty, setEditCounterparty] = useState(
    record.counterparty_name ?? ""
  );
  const [editNotes, setEditNotes] = useState(record.notes ?? "");
  const [editPremium, setEditPremium] = useState(
    record.premium_sar !== null ? String(record.premium_sar) : ""
  );

  // Extend fields
  const [newExpiry, setNewExpiry] = useState("");
  const [extendReason, setExtendReason] = useState("");

  // Adjust amount fields
  const [newAmount, setNewAmount] = useState(String(record.amount_sar));
  const [adjustReason, setAdjustReason] = useState("");

  // Renew fields
  const [renewRefNo, setRenewRefNo] = useState("");
  const [renewInstChoice, setRenewInstChoice] = useState(
    getInstitutionsForType(record.record_type).find(
      (i) => i.value.toLowerCase() === record.issuing_institution.toLowerCase()
    )?.value ?? "__other__"
  );
  const [renewInstOther, setRenewInstOther] = useState(
    record.issuing_institution
  );
  const [renewAmount, setRenewAmount] = useState(String(record.amount_sar));
  const [renewPremium, setRenewPremium] = useState(
    record.premium_sar !== null ? String(record.premium_sar) : ""
  );
  const [renewIssueDate, setRenewIssueDate] = useState(todayIso);
  const [renewExpiryDate, setRenewExpiryDate] = useState("");
  const [renewNotes, setRenewNotes] = useState("");

  // Close fields
  const [closeReason, setCloseReason] = useState("");
  const [claimAmount, setClaimAmount] = useState(String(record.amount_sar));

  const staleMessage = isEn
    ? "This record was updated elsewhere. Reloaded with latest state — please review before retrying."
    : "تغيرت حالة السجل من مستخدم أو نافذة أخرى؛ تم تحديث الصفحة بأحدث البيانات. يرجى المراجعة قبل المحاولة مجدداً.";

  const runAction = (
    fn: () => Promise<GuaranteeActionResult>,
    onSuccess?: (res: GuaranteeActionResult) => void
  ) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setNotice(null);
    startTransition(async () => {
      try {
        const res = await fn();
        if (!res.ok && res.code === "STALE_STATE") {
          setNotice({ tone: "error", message: staleMessage });
          setModal(null);
          router.refresh();
          return;
        }
        setNotice({
          tone: res.ok ? "success" : "error",
          message: res.message,
        });
        if (res.ok) {
          setModal(null);
          setCloseReason("");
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
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <Link
            href="/guarantees"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline dark:text-accent"
          >
            <ArrowRight className={`h-3.5 w-3.5 ${isEn ? "rotate-180" : ""}`} />
            <span>
              {isEn ? "Back to Guarantees & Insurance" : "العودة إلى الضمانات والتأمين"}
            </span>
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold text-foreground tabular-nums">
              {record.reference_no}
            </h1>
            <span
              className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${getGuaranteeStatusBadgeClass(computed.status)}`}
            >
              {getGuaranteeStatusLabel(computed.status, locale)}
            </span>
            {isCompanyLevel ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-900 ring-1 ring-inset ring-indigo-300 dark:bg-indigo-500/15 dark:text-indigo-200 dark:ring-indigo-400/30">
                <Building2 className="h-3.5 w-3.5" />
                {isEn ? "Company-wide" : "على مستوى الشركة"}
              </span>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">
            {getRecordTypeLabel(record.record_type, locale)} •{" "}
            {getGuaranteeCategoryLabel(record.category, locale)}
            {record.direction
              ? ` • ${getGuaranteeDirectionLabel(record.direction, locale)}`
              : ""}
          </p>
        </div>

        {isActive ? (
          <div className="flex flex-wrap gap-2">
            {canManage ? (
              <>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => setModal("edit")}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold hover:bg-muted disabled:opacity-60"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span>{isEn ? "Edit" : "تعديل"}</span>
                </button>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => setModal("extend")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60"
                >
                  <CalendarPlus className="h-3.5 w-3.5" />
                  <span>{isEn ? "Extend" : "تمديد"}</span>
                </button>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => setModal("adjust")}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold hover:bg-muted disabled:opacity-60"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>{isEn ? "Adjust Amount" : "تعديل المبلغ"}</span>
                </button>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => setModal("renew")}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-primary/40 bg-primary/10 px-3 py-2 text-xs font-semibold text-primary dark:text-accent disabled:opacity-60"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>
                    {isEn ? "Renew (New #)" : "تجديد برقم جديد"}
                  </span>
                </button>
              </>
            ) : null}

            {canClose ? (
              <>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => setModal("release")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{isEn ? "Release" : "إفراج"}</span>
                </button>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => setModal("claim")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
                >
                  <Gavel className="h-3.5 w-3.5" />
                  <span>{isEn ? "Claim" : "تسييل / مطالبة"}</span>
                </button>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => setModal("cancel")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-danger px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
                >
                  <Ban className="h-3.5 w-3.5" />
                  <span>{isEn ? "Cancel" : "إلغاء"}</span>
                </button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      {notice ? (
        <div
          role="alert"
          className={`flex items-start gap-2 rounded-xl border p-3.5 text-xs font-medium ${
            notice.tone === "success"
              ? "border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
              : "border-red-300 bg-red-50 text-red-950 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
          }`}
        >
          {notice.tone === "success" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{notice.message}</span>
        </div>
      ) : null}

      {/* Summary Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs font-semibold text-muted-foreground">
            {isEn ? "Amount / Cover" : "المبلغ / التغطية"}
          </p>
          <p className="mt-1.5 text-xl font-bold tabular-nums text-foreground">
            {formatSAR(record.amount_sar, "0", locale)}
          </p>
          {record.premium_sar !== null ? (
            <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
              {isEn ? "Premium (info): " : "القسط (معلوماتي): "}
              {formatSAR(record.premium_sar, "0", locale)}
            </p>
          ) : null}
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs font-semibold text-muted-foreground">
            {isEn ? "Expiry Date" : "تاريخ الانتهاء"}
          </p>
          <p className="mt-1.5 text-lg font-bold tabular-nums text-foreground">
            {formatRiyadhDate(record.expiry_date, undefined, locale)}
          </p>
          {isActive && computed.daysRemaining !== null ? (
            <p
              className={`mt-1 text-[11px] font-semibold ${
                computed.daysRemaining < 0
                  ? "text-danger"
                  : computed.daysRemaining <= 30
                    ? "text-warning"
                    : "text-emerald-700 dark:text-emerald-300"
              }`}
            >
              {computed.daysRemaining < 0
                ? isEn
                  ? `${Math.abs(computed.daysRemaining)} days overdue`
                  : `متأخر ${Math.abs(computed.daysRemaining)} يوم`
                : isEn
                  ? `${computed.daysRemaining} days remaining`
                  : `متبقي ${computed.daysRemaining} يوم`}
            </p>
          ) : null}
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs font-semibold text-muted-foreground">
            {isEn ? "Issuing Institution" : "الجهة المصدرة"}
          </p>
          <p className="mt-1.5 text-base font-bold text-foreground">
            {getInstitutionDisplayLabel(
              record.issuing_institution,
              record.record_type,
              locale
            )}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {isEn ? "Issue: " : "الإصدار: "}
            {formatRiyadhDate(record.issue_date, undefined, locale)}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs font-semibold text-muted-foreground">
            {isEn ? "Project / Counterparty" : "المشروع / الطرف المقابل"}
          </p>
          <p className="mt-1.5 text-sm font-bold text-foreground">
            {isCompanyLevel
              ? isEn
                ? "Company-wide"
                : "على مستوى الشركة"
              : projectLabel ?? record.project_id}
          </p>
          {record.counterparty_name ? (
            <p className="mt-1 text-xs text-muted-foreground">
              {record.counterparty_name}
            </p>
          ) : null}
          {subcontractLabel && record.subcontract_id ? (
            <Link
              href={`/subcontracts/${record.subcontract_id}`}
              className="mt-1 inline-block text-xs font-semibold text-primary hover:underline dark:text-accent"
            >
              {subcontractLabel}
            </Link>
          ) : null}
        </div>
      </div>

      {/* Replacement links & Closed reason */}
      {replacedRef || replacingRecord || record.close_reason ? (
        <div className="space-y-2 rounded-2xl border border-border bg-card p-4 text-xs shadow-xs">
          {replacedRef ? (
            <p>
              {isEn ? "Replaces previous record: " : "يستبدل السجل السابق: "}
              <Link
                href={`/guarantees/${replacedRef.id}`}
                className="font-bold text-primary hover:underline dark:text-accent"
              >
                {replacedRef.reference_no}
              </Link>
            </p>
          ) : null}
          {replacingRecord ? (
            <p>
              {isEn ? "Superseded by renewal: " : "تم استبداله بالتجديد: "}
              <Link
                href={`/guarantees/${replacingRecord.id}`}
                className="font-bold text-primary hover:underline dark:text-accent"
              >
                {replacingRecord.reference_no}
              </Link>
            </p>
          ) : null}
          {record.claimed_amount_sar !== null ? (
            <p className="font-semibold text-purple-800 dark:text-purple-200 tabular-nums">
              {isEn ? "Claimed amount: " : "المبلغ المُسيّل / المطالَب به: "}
              {formatSAR(record.claimed_amount_sar, "0", locale)}
            </p>
          ) : null}
          {record.close_reason ? (
            <p className="text-muted-foreground">
              <strong>{isEn ? "Closure reason: " : "سبب الإغلاق: "}</strong>
              {record.close_reason}
            </p>
          ) : null}
        </div>
      ) : null}

      {record.notes ? (
        <div className="rounded-2xl border border-border bg-card p-4 text-xs shadow-xs">
          <p className="font-bold text-foreground">
            {isEn ? "Notes" : "ملاحظات"}
          </p>
          <p className="mt-1 whitespace-pre-line text-muted-foreground">
            {record.notes}
          </p>
        </div>
      ) : null}

      {/* Immutable Extension & Amount History */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        <div className="flex items-center gap-2 border-b border-border px-5 py-3.5">
          <History className="h-4 w-4 text-primary dark:text-accent" />
          <h2 className="text-sm font-bold text-foreground">
            {isEn
              ? "Extension & Amount Change History (Immutable)"
              : "سجل التمديدات وتعديلات المبلغ (للقراءة فقط)"}
          </h2>
        </div>
        {extensions.length === 0 ? (
          <p className="p-5 text-xs text-muted-foreground">
            {isEn ? "No history entries yet." : "لا توجد تمديدات أو تعديلات بعد."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-border bg-muted/50 font-semibold text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 text-start">{isEn ? "Event" : "الحدث"}</th>
                  <th className="px-4 py-2.5 text-start">{isEn ? "Old → New" : "السابق ← الجديد"}</th>
                  <th className="px-4 py-2.5 text-start">{isEn ? "Reason" : "السبب"}</th>
                  <th className="px-4 py-2.5 text-start">{isEn ? "Recorded" : "التاريخ"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {extensions.map((ext) => (
                  <tr key={ext.id}>
                    <td className="px-4 py-2.5 font-semibold">
                      {ext.event_type === "extension"
                        ? isEn
                          ? "Extension"
                          : "تمديد"
                        : isEn
                          ? "Amount Change"
                          : "تعديل مبلغ"}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {ext.event_type === "extension"
                        ? `${ext.old_expiry_date} → ${ext.new_expiry_date}`
                        : `${formatSAR(ext.old_amount_sar, "0", locale)} → ${formatSAR(ext.new_amount_sar, "0", locale)}`}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {ext.reason}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground tabular-nums">
                      {formatRiyadhDate(ext.created_at, undefined, locale)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add-only Attachments Panel */}
      <EntityAttachmentsPanel
        entityType="guarantee_insurance"
        entityId={record.id}
        entityStatus={record.status}
        defaultCategory="approval"
        currentUserId={currentUserId}
        userRole={userRole}
        canUpload={canUploadAttachment}
      />

      {/* Modals */}
      {modal === "edit" ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-card p-5 text-xs shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {isEn ? "Edit Descriptive Fields" : "تعديل البيانات الوصفية"}
              </h3>
              <button type="button" onClick={() => setModal(null)}><X className="h-4 w-4" /></button>
            </div>
            <div>
              <label className="mb-1 block font-semibold">{isEn ? "Counterparty" : "الطرف المقابل"}</label>
              <input type="text" value={editCounterparty} onChange={(e) => setEditCounterparty(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
            </div>
            {record.record_type === "insurance" ? (
              <div>
                <label className="mb-1 block font-semibold">{isEn ? "Premium (SAR)" : "قسط التأمين (ر.س)"}</label>
                <input type="number" step="0.01" min="0" value={editPremium} onChange={(e) => setEditPremium(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 tabular-nums" />
              </div>
            ) : null}
            <div>
              <label className="mb-1 block font-semibold">{isEn ? "Notes" : "ملاحظات"}</label>
              <textarea rows={3} value={editNotes} onChange={(e) => setEditNotes(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModal(null)} className="rounded-xl border border-border px-3.5 py-2 font-semibold">{isEn ? "Cancel" : "إلغاء"}</button>
              <button
                type="button"
                disabled={isPending}
                onClick={() =>
                  runAction(() =>
                    updateGuaranteeInsuranceAction({
                      id: record.id,
                      isCompanyLevel,
                      counterpartyName: editCounterparty || null,
                      notes: editNotes || null,
                      premiumSar:
                        record.record_type === "insurance" && editPremium.trim() !== ""
                          ? Number(editPremium)
                          : null,
                    })
                  )
                }
                className="rounded-xl bg-primary px-3.5 py-2 font-semibold text-primary-foreground disabled:opacity-60"
              >
                {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : isEn ? "Save" : "حفظ"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {modal === "extend" ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-card p-5 text-xs shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">{isEn ? "Extend Expiry Date" : "تمديد تاريخ الانتهاء"}</h3>
              <button type="button" onClick={() => setModal(null)}><X className="h-4 w-4" /></button>
            </div>
            <p className="text-muted-foreground tabular-nums">
              {isEn ? "Current expiry: " : "تاريخ الانتهاء الحالي: "}
              <strong>{record.expiry_date}</strong>
            </p>
            <input type="date" value={newExpiry} min={record.expiry_date} onChange={(e) => setNewExpiry(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
            <textarea rows={2} placeholder={isEn ? "Mandatory reason..." : "سبب التمديد (إلزامي)..."} value={extendReason} onChange={(e) => setExtendReason(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModal(null)} className="rounded-xl border border-border px-3.5 py-2 font-semibold">{isEn ? "Cancel" : "إلغاء"}</button>
              <button
                type="button"
                disabled={isPending || !newExpiry || newExpiry <= record.expiry_date || !extendReason.trim()}
                onClick={() =>
                  runAction(() =>
                    extendGuaranteeAction({
                      id: record.id,
                      isCompanyLevel,
                      expectedExpiryDate: record.expiry_date,
                      newExpiryDate: newExpiry,
                      reason: extendReason,
                    })
                  )
                }
                className="rounded-xl bg-primary px-3.5 py-2 font-semibold text-primary-foreground disabled:opacity-60"
              >
                {isEn ? "Confirm Extension" : "تأكيد التمديد"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {modal === "adjust" ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-card p-5 text-xs shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">{isEn ? "Adjust Guarantee Amount" : "تعديل قيمة الضمان"}</h3>
              <button type="button" onClick={() => setModal(null)}><X className="h-4 w-4" /></button>
            </div>
            <p className="text-muted-foreground tabular-nums">
              {isEn ? "Old amount: " : "المبلغ الحالي: "}
              <strong>{formatSAR(record.amount_sar, "0", locale)}</strong>
            </p>
            <input type="number" step="0.01" min="0.01" value={newAmount} onChange={(e) => setNewAmount(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 tabular-nums" />
            <textarea rows={2} placeholder={isEn ? "Mandatory reason..." : "سبب التعديل (إلزامي)..."} value={adjustReason} onChange={(e) => setAdjustReason(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModal(null)} className="rounded-xl border border-border px-3.5 py-2 font-semibold">{isEn ? "Cancel" : "إلغاء"}</button>
              <button
                type="button"
                disabled={isPending || !Number(newAmount) || Number(newAmount) <= 0 || !adjustReason.trim()}
                onClick={() =>
                  runAction(() =>
                    adjustGuaranteeAmountAction({
                      id: record.id,
                      isCompanyLevel,
                      newAmountSar: Number(newAmount),
                      reason: adjustReason,
                    })
                  )
                }
                className="rounded-xl bg-primary px-3.5 py-2 font-semibold text-primary-foreground disabled:opacity-60"
              >
                {isEn ? "Save Amount" : "حفظ المبلغ"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {modal === "renew" ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto space-y-3 rounded-2xl border border-border bg-card p-5 text-xs shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {isEn ? "Renew with New Reference #" : "تجديد برقم مرجعي جديد"}
              </h3>
              <button type="button" onClick={() => setModal(null)}><X className="h-4 w-4" /></button>
            </div>
            <p className="text-muted-foreground">
              {isEn
                ? `Supersedes ${record.reference_no} automatically. Project, type, category, and direction remain locked.`
                : `سيتم استبدال السجل (${record.reference_no}) تلقائياً. يظل المشروع والنوع والتصنيف والاتجاه ثابتة.`}
            </p>
            <input type="text" placeholder={isEn ? "New Reference No. (required)" : "رقم المرجع الجديد (إلزامي)"} value={renewRefNo} onChange={(e) => setRenewRefNo(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 tabular-nums" />
            <select value={renewInstChoice} onChange={(e) => setRenewInstChoice(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2">
              {getInstitutionsForType(record.record_type).map((opt) => (
                <option key={opt.value} value={opt.value}>{isEn ? opt.labelEn : opt.labelAr}</option>
              ))}
              <option value="__other__">{isEn ? "Other" : "أخرى"}</option>
            </select>
            {renewInstChoice === "__other__" ? (
              <input type="text" value={renewInstOther} onChange={(e) => setRenewInstOther(e.target.value)} placeholder={isEn ? "Institution Name" : "اسم الجهة"} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
            ) : null}
            <div className="grid grid-cols-2 gap-2">
              <input type="number" step="0.01" min="0.01" value={renewAmount} onChange={(e) => setRenewAmount(e.target.value)} placeholder={isEn ? "Amount (SAR)" : "المبلغ (ر.س)"} className="rounded-xl border border-border bg-background px-3 py-2 tabular-nums" />
              {record.record_type === "insurance" ? (
                <input type="number" step="0.01" min="0" value={renewPremium} onChange={(e) => setRenewPremium(e.target.value)} placeholder={isEn ? "Premium (SAR)" : "القسط (ر.س)"} className="rounded-xl border border-border bg-background px-3 py-2 tabular-nums" />
              ) : null}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input type="date" value={renewIssueDate} onChange={(e) => setRenewIssueDate(e.target.value)} className="rounded-xl border border-border bg-background px-3 py-2" />
              <input type="date" value={renewExpiryDate} onChange={(e) => setRenewExpiryDate(e.target.value)} className="rounded-xl border border-border bg-background px-3 py-2" />
            </div>
            <textarea rows={2} value={renewNotes} onChange={(e) => setRenewNotes(e.target.value)} placeholder={isEn ? "Notes" : "ملاحظات"} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModal(null)} className="rounded-xl border border-border px-3.5 py-2 font-semibold">{isEn ? "Cancel" : "إلغاء"}</button>
              <button
                type="button"
                disabled={isPending || !renewRefNo.trim() || !renewExpiryDate || !Number(renewAmount)}
                onClick={() => {
                  const inst = canonicalizeInstitution(
                    renewInstChoice === "__other__" ? renewInstOther : renewInstChoice,
                    record.record_type
                  );
                  runAction(
                    () =>
                      createGuaranteeInsuranceAction({
                        recordType: record.record_type,
                        category: record.category,
                        direction: record.direction,
                        projectId: record.project_id,
                        subcontractId: record.subcontract_id,
                        counterpartyName: record.counterparty_name,
                        referenceNo: renewRefNo.trim(),
                        issuingInstitution: inst,
                        amountSar: Number(renewAmount),
                        premiumSar:
                          record.record_type === "insurance" && renewPremium.trim() !== ""
                            ? Number(renewPremium)
                            : null,
                        issueDate: renewIssueDate,
                        expiryDate: renewExpiryDate,
                        notes: renewNotes.trim() || null,
                        replacesId: record.id,
                      }),
                    (res) => {
                      if (res.id) router.push(`/guarantees/${res.id}`);
                    }
                  );
                }}
                className="rounded-xl bg-primary px-3.5 py-2 font-semibold text-primary-foreground disabled:opacity-60"
              >
                {isEn ? "Issue Renewal" : "إصدار التجديد"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {modal === "release" || modal === "claim" || modal === "cancel" ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-card p-5 text-xs shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {modal === "release"
                  ? isEn
                    ? "Release Guarantee / Policy"
                    : "الإفراج عن الضمان / الوثيقة"
                  : modal === "claim"
                    ? isEn
                      ? "Claim Guarantee / Policy"
                      : "تسييل / مطالبة الضمان"
                    : isEn
                      ? "Cancel Record"
                      : "إلغاء السجل"}
              </h3>
              <button type="button" onClick={() => setModal(null)}><X className="h-4 w-4" /></button>
            </div>

            <div className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {isEn
                  ? "This action is permanent and cannot be undone."
                  : "هذا الإجراء نهائي ولا يمكن التراجع عنه."}
              </span>
            </div>

            {modal === "release" && readyAttachmentCount === 0 ? (
              <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {isEn
                    ? "Reminder: no release letter is attached yet (non-blocking)."
                    : "تنبيه: لا يوجد خطاب إفراج مرفق حالياً (غير مانع)."}
                </span>
              </div>
            ) : null}

            {modal === "claim" ? (
              <div>
                <label className="mb-1 block font-semibold">
                  {isEn
                    ? `Claim Amount (max ${formatSAR(record.amount_sar, "0", locale)})`
                    : `مبلغ المطالبة (الحد الأقصى ${formatSAR(record.amount_sar, "0", locale)})`}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={record.amount_sar}
                  value={claimAmount}
                  onChange={(e) => setClaimAmount(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 tabular-nums"
                />
              </div>
            ) : null}

            <textarea
              rows={3}
              value={closeReason}
              onChange={(e) => setCloseReason(e.target.value)}
              placeholder={isEn ? "Mandatory reason..." : "السبب الإلزامي..."}
              className="w-full rounded-xl border border-border bg-background px-3 py-2"
            />

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModal(null)} className="rounded-xl border border-border px-3.5 py-2 font-semibold">
                {isEn ? "Cancel" : "تراجع"}
              </button>
              <button
                type="button"
                disabled={
                  isPending ||
                  !closeReason.trim() ||
                  (modal === "claim" &&
                    (!Number(claimAmount) ||
                      Number(claimAmount) <= 0 ||
                      Number(claimAmount) > record.amount_sar))
                }
                onClick={() => {
                  if (modal === "release") {
                    runAction(() =>
                      releaseGuaranteeAction({
                        id: record.id,
                        reason: closeReason,
                      })
                    );
                  } else if (modal === "claim") {
                    runAction(() =>
                      claimGuaranteeAction({
                        id: record.id,
                        claimedAmountSar: Number(claimAmount),
                        reason: closeReason,
                      })
                    );
                  } else {
                    runAction(() =>
                      cancelGuaranteeAction({
                        id: record.id,
                        reason: closeReason,
                      })
                    );
                  }
                }}
                className="rounded-xl bg-danger px-3.5 py-2 font-semibold text-white disabled:opacity-60"
              >
                {isEn ? "Confirm Permanent Action" : "تأكيد الإجراء النهائي"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
