"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Loader2,
  Printer,
  Send,
  X,
  XCircle,
} from "lucide-react";
import { transitionIpcStatusAction } from "@/app/(dashboard)/projects/[id]/ipcs/actions";
import { EntityAttachmentsPanel } from "@/components/EntityAttachmentsPanel";
import { canRoleUploadEntityAttachments } from "@/lib/attachment-types";
import { BRAND_ASSETS, COMPANY_BRAND } from "@/lib/company-brand";
import { formatNullableNumber, formatRiyadhDate, formatSAR } from "@/lib/format";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import type { UserRole } from "@/lib/permissions";
import type {
  IpcCertificateStatus,
  IpcCertificateWithLines,
} from "@/lib/types";

const IPC_STATUS_META: Record<
  IpcCertificateStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  draft: {
    label: "مسودة",
    badgeClass: "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200",
    dotClass: "bg-slate-500",
  },
  submitted: {
    label: "مقدم للاعتماد",
    badgeClass: "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200",
    dotClass: "bg-sky-600",
  },
  approved: {
    label: "معتمد",
    badgeClass:
      "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200",
    dotClass: "bg-emerald-600",
  },
  rejected: {
    label: "مرفوض",
    badgeClass: "bg-red-50 text-red-800 ring-1 ring-inset ring-red-200",
    dotClass: "bg-red-600",
  },
  paid: {
    label: "مدفوع",
    badgeClass:
      "bg-indigo-50 text-indigo-800 ring-1 ring-inset ring-indigo-200",
    dotClass: "bg-indigo-600",
  },
};

export function IpcStatusBadge({ status }: { status: IpcCertificateStatus }) {
  const meta = IPC_STATUS_META[status] ?? IPC_STATUS_META.draft;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
      {meta.label}
    </span>
  );
}

export function IpcDetailClient({
  projectId,
  projectName,
  projectCode,
  projectLocation,
  ipc,
  boqLabelMap,
  currentUserId,
  userRole,
  canCreate,
  canApprove,
  canPay,
}: {
  projectId: string;
  projectName: string;
  projectCode: string;
  projectLocation: string | null;
  ipc: IpcCertificateWithLines;
  boqLabelMap: Record<
    string,
    { item_code: string; title: string; unit: string | null }
  >;
  currentUserId: string;
  userRole: UserRole;
  canCreate: boolean;
  canApprove: boolean;
  canPay: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [attachmentCount, setAttachmentCount] = useState<number | null>(null);
  const [measurementSheetCount, setMeasurementSheetCount] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    const supabase = createSupabaseBrowserClient();
    void Promise.all([
      supabase
        .from("attachments")
        .select("id", { count: "exact", head: true })
        .eq("entity_type", "ipc")
        .eq("entity_id", ipc.id)
        .eq("status", "ready")
        .is("deleted_at", null),
      supabase
        .from("attachments")
        .select("id", { count: "exact", head: true })
        .eq("entity_type", "ipc")
        .eq("entity_id", ipc.id)
        .eq("category", "measurement_sheet")
        .eq("status", "ready")
        .is("deleted_at", null),
    ]).then(([allRes, msRes]) => {
      if (!active) return;
      setAttachmentCount(allRes.count ?? 0);
      setMeasurementSheetCount(msRes.count ?? 0);
    });
    return () => {
      active = false;
    };
  }, [ipc.id]);

  // SQL maker-checker on IPC approval: non-admin creator cannot approve; admin IS exempt
  const isBlockedSelfApproval =
    userRole !== "admin" && ipc.created_by === currentUserId;
  const isMissingMeasurementSheet =
    ipc.status === "submitted" && measurementSheetCount === 0;

  const canSubmit = canCreate && ipc.status === "draft";
  const canReject =
    canApprove && (ipc.status === "draft" || ipc.status === "submitted");
  const canDoApprove = canApprove && ipc.status === "submitted";
  const canMarkPaid = canPay && ipc.status === "approved";

  const watermarkText =
    ipc.status === "draft"
      ? "مسودة"
      : ipc.status === "rejected"
        ? "مرفوض"
        : null;

  const handleTransition = (
    nextStatus: Exclude<IpcCertificateStatus, "draft">,
    reason?: string
  ) => {
    setNotice(null);
    setRejectError(null);
    startTransition(async () => {
      const res = await transitionIpcStatusAction({
        projectId,
        ipcId: ipc.id,
        nextStatus,
        expectedStatus: ipc.status,
        reason: reason ?? null,
      });

      if (!res.ok) {
        if (nextStatus === "rejected") {
          setRejectError(res.message);
        } else {
          setNotice({ tone: "error", message: res.message });
        }
        router.refresh();
        return;
      }

      if (nextStatus === "rejected") {
        setRejectOpen(false);
        setRejectReason("");
      }
      setNotice({ tone: "success", message: res.message });
      router.refresh();
    });
  };

  return (
    <div className="space-y-5">
      {/* Action bar — hidden on print */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs print:hidden">
        <div className="flex flex-wrap items-center gap-2.5">
          <IpcStatusBadge status={ipc.status} />
          {canDoApprove && isBlockedSelfApproval ? (
            <span className="text-xs font-medium text-amber-700">
              لا يمكن لغير مدير النظام اعتماد مستخلص قام بإنشائه بنفسه
            </span>
          ) : null}
          {canDoApprove && isMissingMeasurementSheet ? (
            <span
              role="alert"
              className="inline-flex items-center gap-1.5 rounded-full border border-red-300 bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold text-red-900 dark:border-red-500/30 dark:bg-red-500/15 dark:text-red-200"
            >
              <AlertTriangle className="h-3 w-3 shrink-0" />
              <span>
                لا يمكن الاعتماد بدون كشف حصر كميات (Measurement Sheet)
              </span>
              <a
                href="#ipc-attachments-section"
                className="underline hover:opacity-80"
              >
                رفع الآن
              </a>
            </span>
          ) : canDoApprove && attachmentCount === 0 ? (
            <span
              role="status"
              className="inline-flex items-center gap-1 rounded-full border border-amber-300/70 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
            >
              <AlertTriangle className="h-3 w-3 shrink-0 text-warning" />
              <span>تنبيه: المستخلص بدون مرفقات</span>
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canSubmit ? (
            <button
              type="button"
              onClick={() => handleTransition("submitted")}
              disabled={isPending}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              <span>إرسال للاعتماد</span>
            </button>
          ) : null}

          {canDoApprove ? (
            <button
              type="button"
              onClick={() => handleTransition("approved")}
              disabled={
                isPending ||
                isBlockedSelfApproval ||
                isMissingMeasurementSheet
              }
              title={
                isBlockedSelfApproval
                  ? "لا يمكن لغير مدير النظام اعتماد مستخلص قام بإنشائه بنفسه"
                  : isMissingMeasurementSheet
                    ? "يجب إرفاق كشف حصر كميات (measurement_sheet) مكتمل قبل الاعتماد"
                    : undefined
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              <span>اعتماد المستخلص</span>
            </button>
          ) : null}

          {canReject ? (
            <button
              type="button"
              onClick={() => {
                setRejectReason("");
                setRejectError(null);
                setRejectOpen(true);
              }}
              disabled={isPending}
              className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <XCircle className="h-3.5 w-3.5" />
              <span>رفض</span>
            </button>
          ) : null}

          {canMarkPaid ? (
            <button
              type="button"
              onClick={() => handleTransition("paid")}
              disabled={isPending}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Banknote className="h-3.5 w-3.5" />
              )}
              <span>تسجيل كمدفوع</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>طباعة (A4)</span>
          </button>
        </div>
      </div>

      {notice ? (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm print:hidden ${
            notice.tone === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-800"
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

      {/* Printable A4 RTL Certificate (always pure white paper on print) */}
      <article
        dir="rtl"
        className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xs print:rounded-none print:border-0 print:bg-white print:p-0 print:text-slate-900 print:shadow-none sm:p-8"
      >
        {watermarkText ? (
          <div
            aria-hidden="true"
            className="ipc-print-watermark pointer-events-none fixed inset-0 hidden items-center justify-center sm:absolute sm:flex"
          >
            <span
              className={`-rotate-45 select-none text-7xl font-black tracking-widest opacity-15 print:text-8xl print:opacity-20 ${
                ipc.status === "rejected" ? "text-red-700" : "text-slate-600"
              }`}
            >
              {watermarkText}
            </span>
          </div>
        ) : null}

        {/* Official Letterhead Header — Print Only */}
        <div className="relative z-10 mb-4 hidden border-b border-slate-200 pb-3 print:block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={BRAND_ASSETS.letterheadHeader}
            alt={COMPANY_BRAND.nameAr}
            className="h-auto w-full object-contain"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-600">
            <span>{COMPANY_BRAND.nameAr}</span>
            <span className="tabular-nums">
              الرقم الموحد: {COMPANY_BRAND.unifiedNumber} • جوال:{" "}
              {COMPANY_BRAND.mobile} • هاتف: {COMPANY_BRAND.phone}
            </span>
          </div>
        </div>

        {/* Header */}
        <div className="relative z-10 flex flex-col gap-4 border-b-2 border-slate-900 pb-5 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-semibold text-sky-800">
              {COMPANY_BRAND.nameAr}
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
              شهادة مستخلص / دفعة
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {ipc.certificate_type === "final"
                ? "مستخلص ختامي (Final Certificate)"
                : "مستخلص جاري (Interim Payment Certificate)"}
            </p>
          </div>

          <div className="space-y-1 text-sm sm:text-left">
            <p className="font-bold text-slate-900 tabular-nums">
              رقم المستخلص: IPC-{String(ipc.ipc_number).padStart(3, "0")}
            </p>
            <p className="text-xs text-slate-600">
              الحالة:{" "}
              <span className="font-semibold text-slate-900">
                {IPC_STATUS_META[ipc.status].label}
              </span>
            </p>
            <p className="text-xs text-slate-600">
              الفترة: {formatRiyadhDate(ipc.period_from)} —{" "}
              {formatRiyadhDate(ipc.period_to)}
            </p>
          </div>
        </div>

        {/* Project details */}
        <div className="relative z-10 mt-5 grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs sm:grid-cols-3">
          <div>
            <p className="text-slate-500">المشروع</p>
            <p className="mt-0.5 font-semibold text-slate-900">{projectName}</p>
          </div>
          <div>
            <p className="text-slate-500">كود المشروع</p>
            <p className="mt-0.5 font-semibold text-slate-900">{projectCode}</p>
          </div>
          <div>
            <p className="text-slate-500">الموقع</p>
            <p className="mt-0.5 font-semibold text-slate-900">
              {projectLocation || "—"}
            </p>
          </div>
        </div>

        {/* Line items table */}
        <div className="relative z-10 mt-6 overflow-x-auto">
          <table className="w-full border-collapse border border-slate-300 text-right text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-700">
                <th className="border border-slate-300 px-2.5 py-2.5 font-semibold">
                  كود البند
                </th>
                <th className="border border-slate-300 px-2.5 py-2.5 font-semibold">
                  الوصف
                </th>
                <th className="border border-slate-300 px-2.5 py-2.5 font-semibold">
                  الوحدة
                </th>
                <th className="border border-slate-300 px-2.5 py-2.5 font-semibold">
                  سابق
                </th>
                <th className="border border-slate-300 px-2.5 py-2.5 font-semibold">
                  حالي
                </th>
                <th className="border border-slate-300 px-2.5 py-2.5 font-semibold">
                  تراكمي
                </th>
                <th className="border border-slate-300 px-2.5 py-2.5 font-semibold">
                  سعر الوحدة
                </th>
                <th className="border border-slate-300 px-2.5 py-2.5 font-semibold">
                  قيمة الأعمال الحالية
                </th>
              </tr>
            </thead>
            <tbody>
              {ipc.lines.map((line) => {
                const boq = boqLabelMap[line.boq_item_id];
                return (
                  <tr key={line.id} className="print:break-inside-avoid">
                    <td className="border border-slate-300 px-2.5 py-2 font-semibold text-slate-900">
                      {boq?.item_code ?? "—"}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2 text-slate-800">
                      {boq?.title ?? "بند جدول كميات"}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2 text-slate-600">
                      {boq?.unit ?? "—"}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2 tabular-nums">
                      {formatNullableNumber(line.prev_cumulative_qty)}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2 font-semibold tabular-nums">
                      {formatNullableNumber(line.current_qty)}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2 tabular-nums">
                      {formatNullableNumber(line.cumulative_qty)}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2 tabular-nums">
                      {formatSAR(line.contract_unit_price)}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2 font-semibold tabular-nums">
                      {formatSAR(line.current_amount)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Financial summary */}
        <div className="ipc-print-avoid-break relative z-10 mt-6 flex justify-end print:break-inside-avoid">
          <table className="w-full max-w-md border-collapse border border-slate-300 text-xs">
            <tbody>
              <tr>
                <td className="border border-slate-300 bg-slate-50 px-3 py-2 font-medium text-slate-700">
                  إجمالي الأعمال الحالية
                </td>
                <td className="border border-slate-300 px-3 py-2 text-left font-semibold tabular-nums text-slate-900">
                  {formatSAR(ipc.gross_amount)}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-300 bg-slate-50 px-3 py-2 font-medium text-slate-700">
                  استرداد الدفعة المقدمة ({ipc.advance_recovery_pct}%)
                </td>
                <td className="border border-slate-300 px-3 py-2 text-left tabular-nums text-slate-800">
                  - {formatSAR(ipc.advance_recovery_amount)}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-300 bg-slate-50 px-3 py-2 font-medium text-slate-700">
                  تخفيضات الأسعار
                </td>
                <td className="border border-slate-300 px-3 py-2 text-left tabular-nums text-slate-800">
                  - {formatSAR(ipc.price_reductions)}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-300 bg-slate-100 px-3 py-2 font-semibold text-slate-900">
                  الوعاء الضريبي
                </td>
                <td className="border border-slate-300 bg-slate-100 px-3 py-2 text-left font-bold tabular-nums text-slate-900">
                  {formatSAR(ipc.taxable_amount)}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-300 bg-slate-50 px-3 py-2 font-medium text-slate-700">
                  ضريبة القيمة المضافة ({ipc.vat_pct}%)
                </td>
                <td className="border border-slate-300 px-3 py-2 text-left tabular-nums text-slate-800">
                  + {formatSAR(ipc.vat_amount)}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-300 bg-slate-50 px-3 py-2 font-medium text-slate-700">
                  ضمان الأعمال المحتجز / Retention ({ipc.retention_pct}%)
                </td>
                <td className="border border-slate-300 px-3 py-2 text-left tabular-nums text-slate-800">
                  - {formatSAR(ipc.retention_amount)}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-300 bg-slate-50 px-3 py-2 font-medium text-slate-700">
                  استقطاعات أخرى
                </td>
                <td className="border border-slate-300 px-3 py-2 text-left tabular-nums text-slate-800">
                  - {formatSAR(ipc.other_withholdings)}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-900 bg-slate-900 px-3 py-2.5 text-sm font-bold text-white">
                  صافي المستحق للصرف
                </td>
                <td className="border border-slate-900 bg-slate-900 px-3 py-2.5 text-left text-sm font-bold tabular-nums text-white">
                  {formatSAR(ipc.net_payable)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Audit timestamps / sign-off lines + Approved Stamp on Print */}
        <div className="ipc-print-avoid-break relative z-10 mt-8 grid grid-cols-3 gap-4 border-t border-slate-200 pt-5 text-center text-xs text-slate-600 print:break-inside-avoid">
          <div>
            <p className="font-semibold text-slate-900">إعداد المكتب الفني</p>
            <p className="mt-1">{formatRiyadhDate(ipc.created_at, "—")}</p>
            <div className="mx-auto mt-8 h-px w-32 bg-slate-400" />
          </div>
          <div className="flex flex-col items-center">
            <p className="font-semibold text-slate-900">اعتماد مدير المشروع</p>
            <p className="mt-1">{formatRiyadhDate(ipc.approved_at, "—")}</p>
            {ipc.status === "approved" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={BRAND_ASSETS.stamp}
                alt="ختم الشركة المعتمد"
                className="mt-2 hidden h-20 w-20 object-contain mix-blend-multiply print:block"
              />
            ) : (
              <div className="mx-auto mt-8 h-px w-32 bg-slate-400" />
            )}
          </div>
          <div>
            <p className="font-semibold text-slate-900">الصرف / المالية</p>
            <p className="mt-1">{formatRiyadhDate(ipc.paid_at, "—")}</p>
            <div className="mx-auto mt-8 h-px w-32 bg-slate-400" />
          </div>
        </div>

        {/* Official Letterhead Footer — Print Only */}
        <div className="ipc-print-avoid-break relative z-10 mt-6 hidden border-t border-slate-200 pt-3 print:block print:break-inside-avoid">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[9px] text-slate-600">
            <span>{COMPANY_BRAND.addressAr}</span>
            <span>
              {COMPANY_BRAND.shortAddress} • {COMPANY_BRAND.email} •{" "}
              {COMPANY_BRAND.website}
            </span>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={BRAND_ASSETS.letterheadFooter}
            alt={COMPANY_BRAND.nameEn}
            className="h-auto w-full object-contain"
          />
        </div>
      </article>

      {/* Attachments & Evidence — hidden on print */}
      {/* Attachments Section — hidden on print */}
      <div id="ipc-attachments-section" className="print:hidden">
        <EntityAttachmentsPanel
          entityType="ipc"
          entityId={ipc.id}
          entityStatus={ipc.status}
          defaultCategory="measurement_sheet"
          currentUserId={currentUserId}
          userRole={userRole}
          canUpload={canRoleUploadEntityAttachments(userRole, "ipc")}
          title={`مرفقات المستخلص IPC-${String(ipc.ipc_number).padStart(3, "0")}`}
        />
      </div>

      {/* Reject Modal — hidden on print */}
      {rejectOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px] print:hidden"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reject-ipc-title"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleTransition("rejected", rejectReason);
            }}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3
                id="reject-ipc-title"
                className="text-base font-bold text-slate-900"
              >
                رفض المستخلص IPC-{String(ipc.ipc_number).padStart(3, "0")}
              </h3>
              <button
                type="button"
                onClick={() => !isPending && setRejectOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="إغلاق"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3 px-5 py-4">
              {rejectError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{rejectError}</span>
                </div>
              ) : null}

              <div>
                <label
                  htmlFor="ipc-reject-reason"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  سبب الرفض <span className="text-red-500">*</span>
                </label>
                <textarea
                  id="ipc-reject-reason"
                  rows={4}
                  required
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="اذكر سبب رفض المستخلص (يُسجل في سجل التدقيق)..."
                  disabled={isPending}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-500/20"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setRejectOpen(false)}
                disabled={isPending}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={isPending || rejectReason.trim().length === 0}
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <XCircle className="h-4 w-4" />
                )}
                <span>تأكيد الرفض</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
