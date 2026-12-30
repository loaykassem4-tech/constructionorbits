"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Ban,
  CheckCircle2,
  Loader2,
  Lock,
  Printer,
  Send,
} from "lucide-react";
import {
  approvePurchaseOrderAction,
  closeOrCancelPurchaseOrderAction,
  submitPurchaseOrderAction,
} from "@/app/(dashboard)/procurement/purchase-orders/actions";
import { EntityAttachmentsPanel } from "@/components/EntityAttachmentsPanel";
import { useLanguage } from "@/components/LanguageProvider";
import { canRoleUploadEntityAttachments } from "@/lib/attachment-types";
import { formatNullableNumber, formatRiyadhDate, formatSAR } from "@/lib/format";
import { hasPermission, type UserRole } from "@/lib/permissions";
import {
  getCostCategoryLabel,
  getPoStatusBadgeClass,
  getPoStatusLabel,
  getVatModeLabel,
  type PurchaseOrderLineRow,
  type PurchaseOrderRow,
} from "@/lib/procurement-3way";

export function PurchaseOrderDetailClient({
  po,
  lines,
  projectLabel,
  currentUserId,
  userRole,
  canWrite,
  canApprove,
}: {
  po: PurchaseOrderRow;
  lines: PurchaseOrderLineRow[];
  projectLabel: string;
  currentUserId: string;
  userRole: UserRole;
  canWrite: boolean;
  canApprove: boolean;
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
  const [actionModal, setActionModal] = useState<"close" | "cancel" | null>(null);
  const [reason, setReason] = useState("");

  const isCreator = po.created_by === currentUserId;
  const canApproveThis =
    canApprove &&
    po.status === "pending_approval" &&
    (!isCreator || userRole === "admin");

  const runAction = (
    fn: () => Promise<{ ok: boolean; message: string; code?: "STALE_STATE" }>
  ) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setNotice(null);
    startTransition(async () => {
      try {
        const res = await fn();
        if (!res.ok && res.code === "STALE_STATE") {
          setActionModal(null);
          setNotice({
            tone: "error",
            message: isEn
              ? "This purchase order was updated elsewhere. Reloaded with the latest state — please review before retrying."
              : "تغيرت حالة أمر الشراء من مستخدم أو نافذة أخرى؛ تم تحديث الصفحة بأحدث البيانات. يرجى المراجعة قبل المحاولة مجدداً.",
          });
          router.refresh();
          return;
        }
        setNotice({ tone: res.ok ? "success" : "error", message: res.message });
        if (res.ok) {
          setActionModal(null);
          setReason("");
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
            href="/procurement/purchase-orders"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline dark:text-accent"
          >
            <ArrowRight className={`h-3.5 w-3.5 ${isEn ? "rotate-180" : ""}`} />
            <span>{isEn ? "Back to Purchase Orders" : "العودة إلى أوامر الشراء"}</span>
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold text-foreground tabular-nums">
              {po.po_number}
            </h1>
            <span
              className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${getPoStatusBadgeClass(po.status)}`}
            >
              {getPoStatusLabel(po.status, locale)}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            {projectLabel} • {po.supplier_name}
            {po.supplier_vat_no ? ` (${isEn ? "VAT" : "الرقم الضريبي"}: ${po.supplier_vat_no})` : ""}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {hasPermission(userRole, "print:purchase_order") ? (
            <Link
              href={`/print/purchase-order/${po.id}`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>{isEn ? "Print A4" : "طباعة A4"}</span>
            </Link>
          ) : null}
          {canWrite && po.status === "draft" ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() =>
                runAction(() =>
                  submitPurchaseOrderAction({ poId: po.id, expectedStatus: po.status })
                )
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              <span>{isEn ? "Submit for Approval" : "إرسال للاعتماد"}</span>
            </button>
          ) : null}

          {canApproveThis ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() =>
                runAction(() =>
                  approvePurchaseOrderAction({ poId: po.id, expectedStatus: po.status })
                )
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              <span>{isEn ? "Approve & Issue PO" : "اعتماد وإصدار أمر الشراء"}</span>
            </button>
          ) : null}

          {canApprove && ["issued", "partially_received", "received"].includes(po.status) ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => setActionModal("close")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>{isEn ? "Close PO" : "إغلاق أمر الشراء"}</span>
            </button>
          ) : null}

          {canApprove && ["draft", "pending_approval", "issued"].includes(po.status) ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => setActionModal("cancel")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-2 text-xs font-semibold text-danger hover:bg-danger/15"
            >
              <Ban className="h-3.5 w-3.5" />
              <span>{isEn ? "Cancel PO" : "إلغاء أمر الشراء"}</span>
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

      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs text-muted-foreground">{isEn ? "VAT Mode" : "وضع الضريبة"}</p>
          <p className="mt-1 text-sm font-bold text-foreground">
            {getVatModeLabel(po.vat_mode, locale)}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs text-muted-foreground">{isEn ? "Subtotal (ex-VAT)" : "الصافي قبل الضريبة"}</p>
          <p className="mt-1 text-lg font-bold text-foreground tabular-nums">
            {formatSAR(po.subtotal_sar, "0", locale)}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs text-muted-foreground">{isEn ? "VAT (SAR)" : "ضريبة القيمة المضافة"}</p>
          <p className="mt-1 text-lg font-bold text-foreground tabular-nums">
            {formatSAR(po.vat_sar, "0", locale)}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs text-muted-foreground">{isEn ? "Total (SAR)" : "الإجمالي (ر.س)"}</p>
          <p className="mt-1 text-lg font-bold text-primary dark:text-accent tabular-nums">
            {formatSAR(po.total_sar, "0", locale)}
          </p>
        </div>
      </div>

      {/* PO Lines Table */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        <div className="border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-bold text-foreground">
            {isEn ? "Purchase Order Lines" : "بنود أمر الشراء"}
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-start text-sm">
            <thead className="border-b border-border bg-muted/50 text-xs font-semibold text-muted-foreground">
              <tr>
                <th className="px-4 py-3 text-start">{isEn ? "Description" : "الوصف"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Category" : "التصنيف"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Unit" : "الوحدة"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Ordered Qty" : "الكمية المطلوبة"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Unit Price" : "سعر الوحدة"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Net Unit Price" : "صافي سعر الوحدة"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Net Line Total" : "صافي البند"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {lines.map((line) => (
                <tr key={line.id}>
                  <td className="px-4 py-3 font-medium text-foreground">{line.description}</td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {getCostCategoryLabel(line.cost_category, locale)}
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">{line.unit}</td>
                  <td className="px-4 py-3 tabular-nums">{formatNullableNumber(line.ordered_qty)}</td>
                  <td className="px-4 py-3 tabular-nums">{formatSAR(line.unit_price_sar, "0", locale)}</td>
                  <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                    {Number(line.net_unit_price).toFixed(4)}
                  </td>
                  <td className="px-4 py-3 font-semibold tabular-nums">
                    {formatSAR(line.line_total_sar, "0", locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {po.notes || po.approved_at ? (
        <div className="rounded-2xl border border-border bg-card p-4 text-xs text-muted-foreground space-y-1">
          {po.approved_at ? (
            <p>
              {isEn ? "Approved at: " : "تاريخ الاعتماد: "}
              {formatRiyadhDate(po.approved_at, undefined, locale)}
            </p>
          ) : null}
          {po.notes ? (
            <p>
              {isEn ? "Notes: " : "ملاحظات: "}
              {po.notes}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Attachments */}
      <EntityAttachmentsPanel
        entityType="purchase_order"
        entityId={po.id}
        entityStatus={po.status}
        defaultCategory="general"
        currentUserId={currentUserId}
        userRole={userRole}
        canUpload={canRoleUploadEntityAttachments(userRole, "purchase_order")}
      />

      {/* Close/Cancel Reason Modal */}
      {actionModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-foreground">
              {actionModal === "close"
                ? isEn
                  ? "Close Purchase Order"
                  : "إغلاق أمر الشراء"
                : isEn
                  ? "Cancel Purchase Order"
                  : "إلغاء أمر الشراء"}
            </h3>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              placeholder={isEn ? "Mandatory reason..." : "السبب الإلزامي..."}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isPending}
                onClick={() => setActionModal(null)}
                className="rounded-xl border border-border px-3.5 py-2 text-xs font-semibold text-foreground disabled:opacity-60"
              >
                {isEn ? "Cancel" : "تراجع"}
              </button>
              <button
                type="button"
                disabled={isPending || !reason.trim()}
                onClick={() =>
                  runAction(() =>
                    closeOrCancelPurchaseOrderAction({
                      poId: po.id,
                      expectedStatus: po.status,
                      action: actionModal,
                      reason,
                    })
                  )
                }
                className="rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60"
              >
                {isEn ? "Confirm" : "تأكيد"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
