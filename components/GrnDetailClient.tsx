"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Ban,
  CheckCircle2,
  Info,
  Loader2,
} from "lucide-react";
import {
  cancelGrnAction,
  confirmGrnAction,
} from "@/app/(dashboard)/procurement/grns/actions";
import { EntityAttachmentsPanel } from "@/components/EntityAttachmentsPanel";
import { useLanguage } from "@/components/LanguageProvider";
import { canRoleUploadEntityAttachments } from "@/lib/attachment-types";
import { formatNullableNumber, formatRiyadhDate } from "@/lib/format";
import type { UserRole } from "@/lib/permissions";
import {
  getGrnStatusBadgeClass,
  getGrnStatusLabel,
  type GrnLineRow,
  type GrnRow,
} from "@/lib/procurement-3way";

export function GrnDetailClient({
  grn,
  lines,
  lineMetaMap,
  projectLabel,
  currentUserId,
  userRole,
  canWrite,
  canCancelConfirmed,
}: {
  grn: GrnRow;
  lines: GrnLineRow[];
  lineMetaMap: Record<
    string,
    {
      po_number: string;
      supplier_name: string;
      description: string;
      unit: string;
      ordered_qty: number;
    }
  >;
  projectLabel: string;
  currentUserId: string;
  userRole: UserRole;
  canWrite: boolean;
  canCancelConfirmed: boolean;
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
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

  const canCancel =
    (grn.status === "draft" && canWrite && userRole !== "site_engineer") ||
    (grn.status === "confirmed" && canCancelConfirmed);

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
          setCancelOpen(false);
          setNotice({
            tone: "error",
            message: isEn
              ? "This GRN was updated elsewhere. Reloaded with the latest state — please review before retrying."
              : "تغيرت حالة إذن الاستلام من مستخدم أو نافذة أخرى؛ تم تحديث الصفحة بأحدث البيانات. يرجى المراجعة قبل المحاولة مجدداً.",
          });
          router.refresh();
          return;
        }
        setNotice({ tone: res.ok ? "success" : "error", message: res.message });
        if (res.ok) {
          setCancelOpen(false);
          setCancelReason("");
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
            href="/procurement/grns"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline dark:text-accent"
          >
            <ArrowRight className={`h-3.5 w-3.5 ${isEn ? "rotate-180" : ""}`} />
            <span>{isEn ? "Back to GRNs" : "العودة إلى أذونات الاستلام"}</span>
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold text-foreground tabular-nums">
              {grn.grn_number}
            </h1>
            <span
              className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${getGrnStatusBadgeClass(grn.status)}`}
            >
              {getGrnStatusLabel(grn.status, locale)}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            {projectLabel} • {isEn ? "Received: " : "تاريخ الاستلام: "}
            {formatRiyadhDate(grn.received_date, undefined, locale)}
            {grn.delivery_note_ref ? ` • ${isEn ? "DN Ref" : "إشعار التسليم"}: ${grn.delivery_note_ref}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canWrite && grn.status === "draft" ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() =>
                runAction(() =>
                  confirmGrnAction({ grnId: grn.id, expectedStatus: grn.status })
                )
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              <span>{isEn ? "Confirm GRN" : "اعتماد إذن الاستلام"}</span>
            </button>
          ) : null}

          {canCancel ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => setCancelOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-2 text-xs font-semibold text-danger hover:bg-danger/15"
            >
              <Ban className="h-3.5 w-3.5" />
              <span>{isEn ? "Cancel GRN" : "إلغاء إذن الاستلام"}</span>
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

      {/* Delivery Note Price-Free Reminder */}
      <div
        role="note"
        className="flex items-start gap-2.5 rounded-xl border border-amber-300/70 bg-amber-50/80 px-4 py-3 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100"
      >
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
        <p>
          {isEn
            ? "Confirming a GRN requires a ready Delivery Note attachment. Please upload a price-free copy of the delivery note (invoices are not permitted on GRNs)."
            : "يتطلب اعتماد إذن الاستلام إرفاق نسخة معتمدة من إشعار التسليم (delivery_note). يُرجى رفع نسخة خالية من الأسعار؛ ولا يُسمح برفع الفواتير على أذونات الاستلام."}
        </p>
      </div>

      {/* GRN Lines (Strictly ZERO SAR) */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        <div className="border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-bold text-foreground">
            {isEn ? "Received Items (Price-Free)" : "البنود المستلمة (بدون أسعار)"}
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-start text-sm">
            <thead className="border-b border-border bg-muted/50 text-xs font-semibold text-muted-foreground">
              <tr>
                <th className="px-4 py-3 text-start">{isEn ? "Item" : "البند"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Unit" : "الوحدة"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Received" : "المستلم"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Accepted" : "المقبول"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Rejected" : "المرفوض"}</th>
                <th className="px-4 py-3 text-start">{isEn ? "Rejection Reason" : "سبب الرفض"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {lines.map((line) => {
                const meta = lineMetaMap[line.po_line_id];
                return (
                  <tr key={line.id}>
                    <td className="px-4 py-3 font-medium text-foreground">
                      {meta ? meta.description : line.po_line_id}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {meta ? meta.unit : "—"}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatNullableNumber(line.received_qty)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                      {formatNullableNumber(line.accepted_qty)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-danger tabular-nums">
                      {formatNullableNumber(line.rejected_qty)}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {line.rejection_reason || "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Attachments */}
      <EntityAttachmentsPanel
        entityType="grn"
        entityId={grn.id}
        entityStatus={grn.status}
        defaultCategory="delivery_note"
        currentUserId={currentUserId}
        userRole={userRole}
        canUpload={canRoleUploadEntityAttachments(userRole, "grn")}
      />

      {cancelOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-foreground">
              {isEn ? "Cancel GRN" : "إلغاء إذن الاستلام"}
            </h3>
            <textarea
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              rows={3}
              placeholder={isEn ? "Mandatory cancellation reason..." : "سبب الإلغاء الإلزامي..."}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isPending}
                onClick={() => setCancelOpen(false)}
                className="rounded-xl border border-border px-3.5 py-2 text-xs font-semibold text-foreground disabled:opacity-60"
              >
                {isEn ? "Back" : "تراجع"}
              </button>
              <button
                type="button"
                disabled={isPending || !cancelReason.trim()}
                onClick={() =>
                  runAction(() =>
                    cancelGrnAction({
                      grnId: grn.id,
                      expectedStatus: grn.status,
                      reason: cancelReason,
                    })
                  )
                }
                className="rounded-xl bg-danger px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {isEn ? "Confirm Cancellation" : "تأكيد الإلغاء"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
