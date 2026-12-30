"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  CreditCard,
  Loader2,
  Printer,
  Send,
  XCircle,
} from "lucide-react";
import {
  approveSubcontractorIpcAction,
  markSubcontractorIpcPaidAction,
  rejectSubcontractorIpcAction,
  submitSubcontractorIpcAction,
  voidSubcontractorIpcAction,
  type SubcontractActionResult,
} from "@/app/(dashboard)/subcontracts/actions";
import { EntityAttachmentsPanel } from "@/components/EntityAttachmentsPanel";
import { useLanguage } from "@/components/LanguageProvider";
import { canRoleUploadEntityAttachments } from "@/lib/attachment-types";
import { formatNullableNumber, formatSAR } from "@/lib/format";
import { hasPermission, type UserRole } from "@/lib/permissions";
import {
  getDeductionTypeLabel,
  getSubcontractIpcStatusBadgeClass,
  getSubcontractIpcStatusLabel,
  type SubcontractorContractLineRow,
  type SubcontractorContractRow,
  type SubcontractorIpcDeductionRow,
  type SubcontractorIpcLineRow,
  type SubcontractorIpcRow,
} from "@/lib/subcontracts";

export function SubcontractIpcDetailClient({
  contract,
  ipc,
  ipcLines,
  contractLines,
  deductions,
  projectLabel,
  currentUserId,
  userRole,
  canWrite,
  canApprove,
  canFinance,
  todayIso,
}: {
  contract: SubcontractorContractRow;
  ipc: SubcontractorIpcRow;
  ipcLines: SubcontractorIpcLineRow[];
  contractLines: SubcontractorContractLineRow[];
  deductions: SubcontractorIpcDeductionRow[];
  projectLabel: string;
  currentUserId: string;
  userRole: UserRole;
  canWrite: boolean;
  canApprove: boolean;
  canFinance: boolean;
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

  const [dupAckOpen, setDupAckOpen] = useState(false);
  const [dupAckWarning, setDupAckWarning] = useState("");
  const [dupAckReason, setDupAckReason] = useState("");

  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");

  const [payOpen, setPayOpen] = useState(false);
  const [paidDate, setPaidDate] = useState(todayIso);
  const [paymentRef, setPaymentRef] = useState("");
  const [taxInvNo, setTaxInvNo] = useState(ipc.vendor_tax_invoice_no ?? "");
  const [taxInvDate, setTaxInvDate] = useState(ipc.vendor_tax_invoice_date ?? todayIso);

  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState("");

  const clMap = useMemo(
    () => new Map(contractLines.map((l) => [l.id, l])),
    [contractLines]
  );

  const staleMessage = isEn
    ? "This IPC was updated elsewhere. Reloaded with latest state — please review before retrying."
    : "تغيرت حالة المستخلص من مستخدم أو نافذة أخرى؛ تم تحديث الصفحة بأحدث البيانات. يرجى المراجعة قبل المحاولة مجدداً.";

  const handleApprove = (ackReason?: string) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setNotice(null);
    startTransition(async () => {
      try {
        const res = await approveSubcontractorIpcAction({
          contractId: contract.id,
          ipcId: ipc.id,
          expectedStatus: ipc.status,
          duplicateAckReason: ackReason ?? null,
        });
        if (!res.ok && res.code === "STALE_STATE") {
          setDupAckOpen(false);
          setNotice({ tone: "error", message: staleMessage });
          router.refresh();
          return;
        }
        if (!res.ok && res.code === "MANUAL_DUPLICATE_SUSPECTED") {
          setDupAckWarning(res.message);
          setDupAckOpen(true);
          return;
        }
        setNotice({ tone: res.ok ? "success" : "error", message: res.message });
        if (res.ok) {
          setDupAckOpen(false);
          setDupAckReason("");
          router.refresh();
        }
      } finally {
        submittingRef.current = false;
      }
    });
  };

  const runAction = (
    fn: () => Promise<SubcontractActionResult>,
    onSuccess?: () => void
  ) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setNotice(null);
    startTransition(async () => {
      try {
        const res = await fn();
        if (!res.ok && res.code === "STALE_STATE") {
          setRejectOpen(false);
          setPayOpen(false);
          setVoidOpen(false);
          setNotice({ tone: "error", message: staleMessage });
          router.refresh();
          return;
        }
        setNotice({ tone: res.ok ? "success" : "error", message: res.message });
        if (res.ok) {
          onSuccess?.();
          router.refresh();
        }
      } finally {
        submittingRef.current = false;
      }
    });
  };

  const isCreatorOrSubmitter =
    ipc.created_by === currentUserId || ipc.submitted_by === currentUserId;
  const canDecide =
    canApprove &&
    ipc.status === "submitted" &&
    (!isCreatorOrSubmitter || userRole === "admin");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link
            href={`/subcontracts/${contract.id}`}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline dark:text-accent"
          >
            <ArrowRight className={`h-3.5 w-3.5 ${isEn ? "rotate-180" : ""}`} />
            <span>{isEn ? `Back to ${contract.contract_no}` : `العودة إلى ${contract.contract_no}`}</span>
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold tabular-nums">
              {contract.contract_no} — IPC #{ipc.ipc_number}
            </h1>
            <span className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${getSubcontractIpcStatusBadgeClass(ipc.status)}`}>
              {getSubcontractIpcStatusLabel(ipc.status, locale)}
            </span>
            {hasPermission(userRole, "print:subcontract_ipc") ? (
              <Link
                href={`/print/subcontract-ipc/${ipc.id}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-1 text-xs font-semibold text-foreground hover:bg-muted"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>{isEn ? "Print A4" : "طباعة A4"}</span>
              </Link>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">
            {projectLabel} • {ipc.period_from} → {ipc.period_to}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canWrite && ipc.status === "draft" ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => runAction(() => submitSubcontractorIpcAction({ contractId: contract.id, ipcId: ipc.id, expectedStatus: ipc.status }))}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60"
            >
              {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              <span>{isEn ? "Submit IPC" : "تقديم المستخلص"}</span>
            </button>
          ) : null}

          {canDecide ? (
            <>
              <button
                type="button"
                disabled={isPending}
                onClick={() => handleApprove()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                <span>{isEn ? "Approve & Post Costs" : "اعتماد وترحيل التكاليف"}</span>
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={() => setRejectOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-2 text-xs font-semibold text-danger"
              >
                <XCircle className="h-3.5 w-3.5" />
                <span>{isEn ? "Reject" : "رفض"}</span>
              </button>
            </>
          ) : null}

          {canFinance && ipc.status === "approved" ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => setPayOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white"
            >
              <CreditCard className="h-3.5 w-3.5" />
              <span>{isEn ? "Mark Paid" : "تسجيل الدفع"}</span>
            </button>
          ) : null}

          {canApprove && ipc.status === "approved" ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => setVoidOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-2 text-xs font-semibold text-danger"
            >
              <Ban className="h-3.5 w-3.5" />
              <span>{isEn ? "Void IPC" : "إلغاء عكسي"}</span>
            </button>
          ) : null}
        </div>
      </div>

      {notice ? (
        <div role={notice.tone === "error" ? "alert" : "status"} className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm ${notice.tone === "success" ? "border-emerald-300/70 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200" : "border-red-300/70 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"}`}>
          {notice.tone === "success" ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
          <span>{notice.message}</span>
        </div>
      ) : null}

      {/* DB-Computed Financial Breakdown */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-border bg-card p-3.5"><p className="text-[11px] text-muted-foreground">{isEn ? "Current Gross" : "الإجمالي الحالي"}</p><p className="mt-1 text-base font-bold tabular-nums">{formatSAR(ipc.current_gross_sar, "0", locale)}</p></div>
        <div className="rounded-2xl border border-border bg-card p-3.5"><p className="text-[11px] text-muted-foreground">{isEn ? "Advance Recovery" : "استرداد الدفعة المقدمة"}</p><p className="mt-1 text-base font-bold tabular-nums">{formatSAR(ipc.advance_recovery_sar, "0", locale)}</p></div>
        <div className="rounded-2xl border border-border bg-card p-3.5"><p className="text-[11px] text-muted-foreground">{isEn ? "Retention Deduction" : "استقطاع الضمان"}</p><p className="mt-1 text-base font-bold tabular-nums">{formatSAR(ipc.retention_deduction_sar, "0", locale)}</p></div>
        <div className="rounded-2xl border border-border bg-card p-3.5"><p className="text-[11px] text-muted-foreground">{isEn ? "VAT Base / VAT" : "الوعاء / الضريبة"}</p><p className="mt-1 text-sm font-bold tabular-nums">{formatSAR(ipc.vat_base_sar, "0", locale)} / {formatSAR(ipc.vat_sar, "0", locale)}</p></div>
        <div className="rounded-2xl border border-border bg-card p-3.5"><p className="text-[11px] text-muted-foreground">{isEn ? "Price Reductions" : "تخفيض أسعار (قبل الضريبة)"}</p><p className="mt-1 text-base font-bold tabular-nums">{formatSAR(ipc.price_reductions_sar, "0", locale)}</p></div>
        <div className="rounded-2xl border border-border bg-card p-3.5"><p className="text-[11px] text-muted-foreground">{isEn ? "Other Deductions" : "استقطاعات أخرى"}</p><p className="mt-1 text-base font-bold tabular-nums">{formatSAR(ipc.other_deductions_sar, "0", locale)}</p></div>
        <div className="rounded-2xl border border-border bg-card p-3.5"><p className="text-[11px] text-muted-foreground">{isEn ? "Net Payable" : "صافي المستحق"}</p><p className="mt-1 text-base font-bold text-primary dark:text-accent tabular-nums">{formatSAR(ipc.net_payable_sar, "0", locale)}</p></div>
        <div className="rounded-2xl border border-border bg-card p-3.5"><p className="text-[11px] text-muted-foreground">{isEn ? "Project Cost Posted" : "التكلفة المرحّلة للمشروع"}</p><p className="mt-1 text-base font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">{formatSAR(ipc.cost_posted_sar, "0", locale)}</p></div>
      </div>

      {/* Lines Table */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        <div className="border-b border-border px-5 py-3.5"><h2 className="text-sm font-bold">{isEn ? "Certified Quantities" : "الكميات المعتمدة"}</h2></div>
        <div className="overflow-x-auto">
          <table className="w-full text-start text-xs">
            <thead className="border-b border-border bg-muted/50 font-semibold text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 text-start">{isEn ? "Line" : "البند"}</th>
                <th className="px-4 py-2.5 text-start">{isEn ? "Rate" : "الفئة"}</th>
                <th className="px-4 py-2.5 text-start">{isEn ? "Previous Qty" : "السابقة"}</th>
                <th className="px-4 py-2.5 text-start">{isEn ? "Cumulative Qty" : "التراكمية"}</th>
                <th className="px-4 py-2.5 text-start">{isEn ? "Current Qty" : "الحالية"}</th>
                <th className="px-4 py-2.5 text-start">{isEn ? "Current Gross" : "الإجمالي الحالي"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {ipcLines.map((l) => {
                const cl = clMap.get(l.contract_line_id);
                return (
                  <tr key={l.id}>
                    <td className="px-4 py-2.5 font-medium">{cl ? `${cl.description} (${cl.unit})` : l.contract_line_id}</td>
                    <td className="px-4 py-2.5 tabular-nums">{formatSAR(l.unit_rate_sar, "0", locale)}</td>
                    <td className="px-4 py-2.5 tabular-nums">{formatNullableNumber(l.previous_qty)}</td>
                    <td className="px-4 py-2.5 tabular-nums">{formatNullableNumber(l.cumulative_qty)}</td>
                    <td className="px-4 py-2.5 font-semibold tabular-nums">{formatNullableNumber(l.current_qty)}</td>
                    <td className="px-4 py-2.5 font-bold tabular-nums">{formatSAR(l.current_gross_sar, "0", locale)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {deductions.length > 0 ? (
        <div className="rounded-2xl border border-border bg-card p-4 space-y-2 text-xs">
          <h2 className="text-sm font-bold">{isEn ? "Deductions" : "الاستقطاعات"}</h2>
          {deductions.map((d) => (
            <div key={d.id} className="flex items-center justify-between border-b border-border/60 pb-1.5 last:border-0">
              <span>{getDeductionTypeLabel(d.deduction_type, locale)} — {d.reason} {d.reduces_cost ? `(${isEn ? "Reduces Cost" : "يخفض التكلفة"})` : ""}</span>
              <strong className="tabular-nums">{formatSAR(d.amount_sar, "0", locale)}</strong>
            </div>
          ))}
        </div>
      ) : null}

      {/* Attachments (Approval requires ready measurement_sheet) */}
      <EntityAttachmentsPanel
        entityType="subcontractor_ipc"
        entityId={ipc.id}
        entityStatus={ipc.status}
        defaultCategory="measurement_sheet"
        currentUserId={currentUserId}
        userRole={userRole}
        canUpload={canRoleUploadEntityAttachments(userRole, "subcontractor_ipc")}
      />

      {/* Manual Duplicate Ack Modal */}
      {dupAckOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-amber-300 bg-card p-5 shadow-2xl space-y-4">
            <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <h3 className="text-base font-bold">{isEn ? "Potential Manual Duplicate Detected" : "تنبيه: احتمال تكرار مع تكلفة يدوية"}</h3>
            </div>
            <p className="text-xs text-muted-foreground">{dupAckWarning}</p>
            <textarea value={dupAckReason} onChange={(e) => setDupAckReason(e.target.value)} rows={3} placeholder={isEn ? "Mandatory audited reason..." : "السبب الإلزامي الموثق..."} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm" />
            <div className="flex justify-end gap-2">
              <button type="button" disabled={isPending} onClick={() => setDupAckOpen(false)} className="rounded-xl border border-border px-3.5 py-2 text-xs font-semibold">{isEn ? "Cancel" : "تراجع"}</button>
              <button type="button" disabled={isPending || !dupAckReason.trim()} onClick={() => handleApprove(dupAckReason)} className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60">{isEn ? "Acknowledge & Approve" : "تأكيد واعتماد"}</button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Reject Modal */}
      {rejectOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-3">
            <h3 className="text-base font-bold">{isEn ? "Reject IPC" : "رفض المستخلص"}</h3>
            <textarea value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} rows={3} placeholder={isEn ? "Mandatory reason..." : "السبب الإلزامي..."} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm" />
            <div className="flex justify-end gap-2">
              <button type="button" disabled={isPending} onClick={() => setRejectOpen(false)} className="rounded-xl border border-border px-3.5 py-2 text-xs font-semibold">{isEn ? "Cancel" : "تراجع"}</button>
              <button type="button" disabled={isPending || !rejectReason.trim()} onClick={() => runAction(() => rejectSubcontractorIpcAction({ contractId: contract.id, ipcId: ipc.id, expectedStatus: ipc.status, reason: rejectReason }), () => setRejectOpen(false))} className="rounded-xl bg-danger px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60">{isEn ? "Confirm Reject" : "تأكيد الرفض"}</button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Mark Paid Modal */}
      {payOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-3 text-xs">
            <h3 className="text-base font-bold">{isEn ? "Mark IPC Paid" : "تسجيل سداد المستخلص"}</h3>
            <input type="date" value={paidDate} onChange={(e) => setPaidDate(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
            <input type="text" placeholder={isEn ? "Payment Reference" : "مرجع السداد"} value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
            <input type="text" placeholder={isEn ? `Vendor Tax Inv # ${contract.vat_pct > 0 ? "(required)" : "(optional)"}` : `رقم الفاتورة الضريبية ${contract.vat_pct > 0 ? "(مطلوب)" : "(اختياري)"}`} value={taxInvNo} onChange={(e) => setTaxInvNo(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
            <input type="date" value={taxInvDate} onChange={(e) => setTaxInvDate(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
            <div className="flex justify-end gap-2">
              <button type="button" disabled={isPending} onClick={() => setPayOpen(false)} className="rounded-xl border border-border px-3.5 py-2 font-semibold">{isEn ? "Cancel" : "تراجع"}</button>
              <button type="button" disabled={isPending || !paymentRef.trim() || (contract.vat_pct > 0 && !taxInvNo.trim())} onClick={() => runAction(() => markSubcontractorIpcPaidAction({ contractId: contract.id, ipcId: ipc.id, expectedStatus: ipc.status, paidDate, paymentRef, vendorTaxInvoiceNo: taxInvNo || null, vendorTaxInvoiceDate: taxInvDate || null }), () => setPayOpen(false))} className="rounded-xl bg-emerald-600 px-3.5 py-2 font-semibold text-white disabled:opacity-60">{isEn ? "Confirm Payment" : "تأكيد السداد"}</button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Void Modal */}
      {voidOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-3">
            <h3 className="text-base font-bold text-danger">{isEn ? "Void Latest Approved Unpaid IPC" : "إلغاء عكسي لأحدث مستخلص معتمد غير مدفوع"}</h3>
            <textarea value={voidReason} onChange={(e) => setVoidReason(e.target.value)} rows={3} placeholder={isEn ? "Mandatory reason..." : "السبب الإلزامي..."} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm" />
            <div className="flex justify-end gap-2">
              <button type="button" disabled={isPending} onClick={() => setVoidOpen(false)} className="rounded-xl border border-border px-3.5 py-2 text-xs font-semibold">{isEn ? "Cancel" : "تراجع"}</button>
              <button type="button" disabled={isPending || !voidReason.trim()} onClick={() => runAction(() => voidSubcontractorIpcAction({ contractId: contract.id, ipcId: ipc.id, expectedStatus: ipc.status, reason: voidReason }), () => setVoidOpen(false))} className="rounded-xl bg-danger px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60">{isEn ? "Confirm Void" : "تأكيد الإلغاء العكسي"}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
