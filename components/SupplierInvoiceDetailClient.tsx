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
  Send,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import {
  approveSupplierInvoiceAction,
  markSupplierInvoicePaidAction,
  overrideSupplierInvoiceVarianceAction,
  rejectSupplierInvoiceAction,
  submitSupplierInvoiceAction,
  voidSupplierInvoiceAction,
} from "@/app/(dashboard)/procurement/invoices/actions";
import { EntityAttachmentsPanel } from "@/components/EntityAttachmentsPanel";
import { useLanguage } from "@/components/LanguageProvider";
import { canRoleUploadEntityAttachments } from "@/lib/attachment-types";
import { formatNullableNumber, formatRiyadhDate, formatSAR } from "@/lib/format";
import type { UserRole } from "@/lib/permissions";
import {
  getInvoiceStatusBadgeClass,
  getInvoiceStatusLabel,
  getMatchStatusBadgeClass,
  getMatchStatusLabel,
  getVatModeLabel,
  type PurchaseOrderLineRow,
  type PurchaseOrderRow,
  type SupplierInvoiceLineRow,
  type SupplierInvoiceRow,
} from "@/lib/procurement-3way";

export function SupplierInvoiceDetailClient({
  invoice,
  lines,
  po,
  poLines,
  projectLabel,
  currentUserId,
  userRole,
  canWrite,
  canApprove,
  canPay,
  canVoid,
}: {
  invoice: SupplierInvoiceRow;
  lines: SupplierInvoiceLineRow[];
  po: PurchaseOrderRow | null;
  poLines: PurchaseOrderLineRow[];
  projectLabel: string;
  currentUserId: string;
  userRole: UserRole;
  canWrite: boolean;
  canApprove: boolean;
  canPay: boolean;
  canVoid: boolean;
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

  const [overrideOpen, setOverrideOpen] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");

  const [dupAckOpen, setDupAckOpen] = useState(false);
  const [dupAckWarning, setDupAckWarning] = useState("");
  const [dupAckReason, setDupAckReason] = useState("");

  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");

  const [payOpen, setPayOpen] = useState(false);
  const [paymentRef, setPaymentRef] = useState("");

  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState("");

  const poLineMap = useMemo(
    () => new Map(poLines.map((l) => [l.id, l])),
    [poLines]
  );

  const isCreator = invoice.created_by === currentUserId;
  const canDecide = canApprove && invoice.status === "submitted" && !isCreator;
  const canOverrideThis =
    canDecide &&
    invoice.match_status === "variance_blocked" &&
    (!invoice.has_qty_variance || userRole === "admin");

  const staleMessage = isEn
    ? "This invoice was updated elsewhere. Reloaded with the latest state — please review before retrying."
    : "تغيرت حالة فاتورة المورد من مستخدم أو نافذة أخرى؛ تم تحديث الصفحة بأحدث البيانات. يرجى المراجعة قبل المحاولة مجدداً.";

  const handleApprove = (ackReason?: string) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setNotice(null);
    startTransition(async () => {
      try {
        const res = await approveSupplierInvoiceAction({
          invoiceId: invoice.id,
          expectedStatus: invoice.status,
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
    fn: () => Promise<{
      ok: boolean;
      message: string;
      code?: "MANUAL_DUPLICATE_SUSPECTED" | "STALE_STATE";
    }>,
    onSuccess?: () => void
  ) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setNotice(null);
    startTransition(async () => {
      try {
        const res = await fn();
        if (!res.ok && res.code === "STALE_STATE") {
          setOverrideOpen(false);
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link
            href="/procurement/invoices"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline dark:text-accent"
          >
            <ArrowRight className={`h-3.5 w-3.5 ${isEn ? "rotate-180" : ""}`} />
            <span>{isEn ? "Back to Supplier Invoices" : "العودة إلى فواتير الموردين"}</span>
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold text-foreground tabular-nums">
              {invoice.invoice_number}
            </h1>
            <span
              className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${getInvoiceStatusBadgeClass(invoice.status)}`}
            >
              {getInvoiceStatusLabel(invoice.status, locale)}
            </span>
            <span
              className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${getMatchStatusBadgeClass(invoice.match_status)}`}
            >
              {getMatchStatusLabel(invoice.match_status, locale)}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            {projectLabel}
            {po ? ` • ${po.po_number} (${po.supplier_name})` : ""}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canWrite && invoice.status === "draft" ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() =>
                runAction(() =>
                  submitSupplierInvoiceAction({
                    invoiceId: invoice.id,
                    expectedStatus: invoice.status,
                  })
                )
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              <span>{isEn ? "Submit & Run 3-Way Match" : "تقديم وتشغيل المطابقة الثلاثية"}</span>
            </button>
          ) : null}

          {canOverrideThis ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => setOverrideOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              <span>{isEn ? "Override Variance" : "تجاوز فرق المطابقة"}</span>
            </button>
          ) : null}

          {canDecide && invoice.match_status !== "variance_blocked" ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => handleApprove()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              <span>{isEn ? "Approve & Post Costs" : "اعتماد وترحيل التكاليف"}</span>
            </button>
          ) : null}

          {canDecide ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => setRejectOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-2 text-xs font-semibold text-danger hover:bg-danger/15"
            >
              <XCircle className="h-3.5 w-3.5" />
              <span>{isEn ? "Reject" : "رفض"}</span>
            </button>
          ) : null}

          {canPay && invoice.status === "approved" ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => setPayOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <CreditCard className="h-3.5 w-3.5" />
              <span>{isEn ? "Mark Paid" : "تسجيل السداد"}</span>
            </button>
          ) : null}

          {canVoid && invoice.status === "approved" ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => setVoidOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-2 text-xs font-semibold text-danger hover:bg-danger/15"
            >
              <Ban className="h-3.5 w-3.5" />
              <span>{isEn ? "Void & Reverse Costs" : "إلغاء عكسي"}</span>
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
          {notice.tone === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{notice.message}</span>
        </div>
      ) : null}

      {/* 3-Way Match Variance Banner */}
      {invoice.match_status === "variance_blocked" ||
      invoice.has_vat_mode_warning ||
      invoice.override_reason ? (
        <div
          role="alert"
          className={`rounded-2xl border p-4 text-xs space-y-1.5 ${
            invoice.match_status === "variance_blocked"
              ? "border-red-300 bg-red-50 text-red-950 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-100"
              : "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100"
          }`}
        >
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              {invoice.match_status === "variance_blocked"
                ? isEn
                  ? "3-Way Match Variance Blocked"
                  : "الفاتورة محجوزة لوجود فروقات في المطابقة الثلاثية"
                : invoice.match_status === "override_approved"
                  ? isEn
                    ? "Variance Override Approved"
                    : "تم اعتماد تجاوز فروقات المطابقة"
                  : isEn
                    ? "VAT Mode Difference Warning"
                    : "تحذير اختلاف وضع الضريبة عن أمر الشراء"}
            </span>
          </div>
          {invoice.match_variance_notes ? (
            <p className="leading-relaxed">{invoice.match_variance_notes}</p>
          ) : null}
          {invoice.has_qty_variance && invoice.match_status === "variance_blocked" ? (
            <p className="font-semibold">
              {isEn
                ? "Quantity variance (invoicing unreceived goods) can ONLY be overridden by an Admin."
                : "تجاوز فرق الكمية (فوترة مواد غير مستلمة) متاح لمدير النظام فقط."}
            </p>
          ) : null}
          {invoice.override_reason ? (
            <p>
              <strong>{isEn ? "Override Reason: " : "سبب التجاوز: "}</strong>
              {invoice.override_reason}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs text-muted-foreground">{isEn ? "Invoice / Due Date" : "تاريخ الفاتورة / الاستحقاق"}</p>
          <p className="mt-1 text-xs font-bold text-foreground">
            {formatRiyadhDate(invoice.invoice_date, undefined, locale)} →{" "}
            {formatRiyadhDate(invoice.due_date, undefined, locale)}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {getVatModeLabel(invoice.vat_mode, locale)}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs text-muted-foreground">{isEn ? "Net Subtotal (Posted Cost)" : "الصافي (التكلفة المرحّلة)"}</p>
          <p className="mt-1 text-lg font-bold text-foreground tabular-nums">
            {formatSAR(invoice.subtotal_sar, "0", locale)}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs text-muted-foreground">{isEn ? "VAT (SAR)" : "الضريبة (ر.س)"}</p>
          <p className="mt-1 text-lg font-bold text-foreground tabular-nums">
            {formatSAR(invoice.vat_sar, "0", locale)}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs text-muted-foreground">{isEn ? "Total Payable" : "الإجمالي المستحق"}</p>
          <p className="mt-1 text-lg font-bold text-primary dark:text-accent tabular-nums">
            {formatSAR(invoice.total_sar, "0", locale)}
          </p>
        </div>
      </div>

      {/* Lines */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        <div className="border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-bold text-foreground">
            {isEn ? "Invoice Lines vs Purchase Order" : "بنود الفاتورة مقارنة بأمر الشراء"}
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-start text-sm">
            <thead className="border-b border-border bg-muted/50 text-xs font-semibold text-muted-foreground">
              <tr>
                <th className="px-4 py-3 text-start">{isEn ? "Item" : "البند"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Invoiced Qty" : "الكمية المفوترة"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Unit Price" : "سعر الوحدة"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Net Unit (Inv vs PO)" : "الصافي (فاتورة مقابل PO)"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Net Line Total" : "صافي البند"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {lines.map((line) => {
                const pl = poLineMap.get(line.po_line_id);
                const priceExceeded =
                  pl && Number(line.net_unit_price) > Number(pl.net_unit_price) + 0.01;
                return (
                  <tr key={line.id}>
                    <td className="px-4 py-3 font-medium text-foreground">
                      {pl ? `${pl.description} (${pl.unit})` : line.po_line_id}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatNullableNumber(line.invoiced_qty)}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatSAR(line.invoiced_unit_price_sar, "0", locale)}
                    </td>
                    <td
                      className={`px-4 py-3 text-xs tabular-nums ${
                        priceExceeded ? "font-bold text-danger" : "text-muted-foreground"
                      }`}
                    >
                      {Number(line.net_unit_price).toFixed(4)} /{" "}
                      {pl ? Number(pl.net_unit_price).toFixed(4) : "—"}
                    </td>
                    <td className="px-4 py-3 font-semibold tabular-nums">
                      {formatSAR(line.line_total_sar, "0", locale)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Attachments (Approval requires ready 'invoice' attachment) */}
      <EntityAttachmentsPanel
        entityType="supplier_invoice"
        entityId={invoice.id}
        entityStatus={invoice.status}
        defaultCategory="invoice"
        currentUserId={currentUserId}
        userRole={userRole}
        canUpload={canRoleUploadEntityAttachments(userRole, "supplier_invoice")}
      />

      {/* Override Modal */}
      {overrideOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-foreground">
              {isEn ? "Override 3-Way Match Variance" : "تجاوز فرق المطابقة الثلاثية"}
            </h3>
            <p className="text-xs text-muted-foreground">
              {isEn
                ? "Provide a mandatory audited justification for overriding this variance."
                : "أدخل سبباً إلزامياً وموثقاً لتجاوز فرق المطابقة."}
            </p>
            <textarea
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              rows={3}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isPending}
                onClick={() => setOverrideOpen(false)}
                className="rounded-xl border border-border px-3.5 py-2 text-xs font-semibold disabled:opacity-60"
              >
                {isEn ? "Cancel" : "تراجع"}
              </button>
              <button
                type="button"
                disabled={isPending || !overrideReason.trim()}
                onClick={() =>
                  runAction(
                    () =>
                      overrideSupplierInvoiceVarianceAction({
                        invoiceId: invoice.id,
                        expectedStatus: invoice.status,
                        reason: overrideReason,
                      }),
                    () => {
                      setOverrideOpen(false);
                      setOverrideReason("");
                    }
                  )
                }
                className="rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {isEn ? "Confirm Override" : "اعتماد التجاوز"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Manual Duplicate Acknowledgement Modal (Amendment C) */}
      {dupAckOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-amber-300 bg-card p-5 shadow-2xl space-y-4">
            <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <h3 className="text-base font-bold">
                {isEn ? "Potential Manual Duplicate Detected" : "تنبيه: احتمال تكرار مع تكلفة يدوية"}
              </h3>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {dupAckWarning}
            </p>
            <textarea
              value={dupAckReason}
              onChange={(e) => setDupAckReason(e.target.value)}
              rows={3}
              placeholder={
                isEn
                  ? "Confirm why this is NOT a duplicate (mandatory, audited)..."
                  : "أكّد سبب عدم التكرار (إلزامي وموثق)..."
              }
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isPending}
                onClick={() => setDupAckOpen(false)}
                className="rounded-xl border border-border px-3.5 py-2 text-xs font-semibold disabled:opacity-60"
              >
                {isEn ? "Cancel" : "تراجع"}
              </button>
              <button
                type="button"
                disabled={isPending || !dupAckReason.trim()}
                onClick={() => handleApprove(dupAckReason)}
                className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {isEn ? "Acknowledge & Approve" : "تأكيد واعتماد الفاتورة"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Reject Modal */}
      {rejectOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-foreground">
              {isEn ? "Reject Supplier Invoice" : "رفض فاتورة المورد"}
            </h3>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              rows={3}
              placeholder={isEn ? "Mandatory rejection reason..." : "سبب الرفض الإلزامي..."}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectOpen(false)}
                className="rounded-xl border border-border px-3.5 py-2 text-xs font-semibold"
              >
                {isEn ? "Cancel" : "تراجع"}
              </button>
              <button
                type="button"
                disabled={isPending || !rejectReason.trim()}
                onClick={() =>
                  runAction(
                    () =>
                      rejectSupplierInvoiceAction({
                        invoiceId: invoice.id,
                        expectedStatus: invoice.status,
                        reason: rejectReason,
                      }),
                    () => {
                      setRejectOpen(false);
                      setRejectReason("");
                    }
                  )
                }
                className="rounded-xl bg-danger px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {isEn ? "Confirm Reject" : "تأكيد الرفض"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Mark Paid Modal */}
      {payOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-foreground">
              {isEn ? "Mark Invoice Paid" : "تسجيل سداد الفاتورة"}
            </h3>
            <input
              type="text"
              value={paymentRef}
              onChange={(e) => setPaymentRef(e.target.value)}
              placeholder={isEn ? "Bank transfer / payment reference..." : "مرجع التحويل البنكي / السداد..."}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayOpen(false)}
                className="rounded-xl border border-border px-3.5 py-2 text-xs font-semibold"
              >
                {isEn ? "Cancel" : "تراجع"}
              </button>
              <button
                type="button"
                disabled={isPending || !paymentRef.trim()}
                onClick={() =>
                  runAction(
                    () =>
                      markSupplierInvoicePaidAction({
                        invoiceId: invoice.id,
                        expectedStatus: invoice.status,
                        paymentRef,
                      }),
                    () => {
                      setPayOpen(false);
                      setPaymentRef("");
                    }
                  )
                }
                className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {isEn ? "Confirm Payment" : "تأكيد السداد"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Void Modal */}
      {voidOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-danger">
              {isEn ? "Void Approved Unpaid Invoice" : "إلغاء عكسي لفاتورة معتمدة غير مسددة"}
            </h3>
            <p className="text-xs text-muted-foreground">
              {isEn
                ? "This will post compensating negative reversal rows in Actual Costs."
                : "سيتم ترحيل قيود عكسية سالبة مطابقة في التكاليف الفعلية."}
            </p>
            <textarea
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              rows={3}
              placeholder={isEn ? "Mandatory void reason..." : "سبب الإلغاء العكسي الإلزامي..."}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVoidOpen(false)}
                className="rounded-xl border border-border px-3.5 py-2 text-xs font-semibold"
              >
                {isEn ? "Cancel" : "تراجع"}
              </button>
              <button
                type="button"
                disabled={isPending || !voidReason.trim()}
                onClick={() =>
                  runAction(
                    () =>
                      voidSupplierInvoiceAction({
                        invoiceId: invoice.id,
                        expectedStatus: invoice.status,
                        reason: voidReason,
                      }),
                    () => {
                      setVoidOpen(false);
                      setVoidReason("");
                    }
                  )
                }
                className="rounded-xl bg-danger px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {isEn ? "Confirm Void" : "تأكيد الإلغاء العكسي"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
