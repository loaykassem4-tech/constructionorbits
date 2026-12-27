"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Edit3,
  Loader2,
  Package,
  Plus,
  X,
} from "lucide-react";
import { upsertProcurementItemAction } from "@/app/(dashboard)/projects/[id]/procurement/actions";
import { EmptyState } from "@/components/EmptyState";
import { formatRiyadhDate } from "@/lib/format";
import type {
  ProcurementItem,
  ProcurementRiskAlert,
  ProcurementRiskStatus,
  ProjectActivity,
} from "@/lib/types";

const RISK_META: Record<
  ProcurementRiskStatus,
  { label: string; badgeClass: string }
> = {
  at_risk: {
    label: "معرّض للتأخير",
    badgeClass: "bg-red-50 text-red-800 ring-1 ring-inset ring-red-200",
  },
  on_track: {
    label: "على المسار",
    badgeClass:
      "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200",
  },
  incomplete_data: {
    label: "بيانات ناقصة",
    badgeClass: "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200",
  },
};

const PROCUREMENT_STATUS_OPTIONS = [
  { value: "pending_submittal", label: "بانتظار التقديم" },
  { value: "submitted", label: "مقدم للاعتماد" },
  { value: "approved", label: "معتمد" },
  { value: "po_issued", label: "صدر أمر شراء" },
  { value: "in_transit", label: "قيد التوريد" },
  { value: "delivered", label: "تم التسليم" },
  { value: "cancelled", label: "ملغي" },
] as const;

const DISCIPLINE_OPTIONS = [
  { value: "general", label: "عام" },
  { value: "electrical", label: "كهرباء" },
  { value: "mechanical", label: "ميكانيكا" },
  { value: "plumbing", label: "سباكة" },
  { value: "fire_fighting", label: "مكافحة حريق" },
  { value: "low_current", label: "تيار خفيف" },
  { value: "civil", label: "مدني" },
  { value: "finishing", label: "تشطيبات" },
] as const;

export function ProcurementTrackerClient({
  projectId,
  items,
  riskAlerts,
  activities,
  canWrite,
}: {
  projectId: string;
  items: ProcurementItem[];
  riskAlerts: ProcurementRiskAlert[];
  activities: ProjectActivity[];
  canWrite: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  const [open, setOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [itemName, setItemName] = useState("");
  const [activityId, setActivityId] = useState("");
  const [discipline, setDiscipline] = useState("general");
  const [isLongLead, setIsLongLead] = useState(false);
  const [status, setStatus] = useState("pending_submittal");
  const [submittalDate, setSubmittalDate] = useState("");
  const [approvalDate, setApprovalDate] = useState("");
  const [poNumber, setPoNumber] = useState("");
  const [poDate, setPoDate] = useState("");
  const [supplierName, setSupplierName] = useState("");
  const [leadTimeDays, setLeadTimeDays] = useState("");
  const [requiredOnSiteDate, setRequiredOnSiteDate] = useState("");
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState("");
  const [actualDeliveryDate, setActualDeliveryDate] = useState("");
  const [notes, setNotes] = useState("");

  const openCreate = () => {
    setEditingId(null);
    setItemName("");
    setActivityId("");
    setDiscipline("general");
    setIsLongLead(true);
    setStatus("pending_submittal");
    setSubmittalDate("");
    setApprovalDate("");
    setPoNumber("");
    setPoDate("");
    setSupplierName("");
    setLeadTimeDays("");
    setRequiredOnSiteDate("");
    setExpectedDeliveryDate("");
    setActualDeliveryDate("");
    setNotes("");
    setFormError(null);
    setOpen(true);
  };

  const openEdit = (item: ProcurementItem) => {
    setEditingId(item.id);
    setItemName(item.item_name);
    setActivityId(item.activity_id ?? "");
    setDiscipline(item.discipline ?? "general");
    setIsLongLead(item.is_long_lead);
    setStatus(item.status ?? "pending_submittal");
    setSubmittalDate(item.submittal_date ?? "");
    setApprovalDate(item.approval_date ?? "");
    setPoNumber(item.po_number ?? "");
    setPoDate(item.po_date ?? "");
    setSupplierName(item.supplier_name ?? "");
    setLeadTimeDays(
      item.lead_time_days !== null ? String(item.lead_time_days) : ""
    );
    setRequiredOnSiteDate(item.required_on_site_date ?? "");
    setExpectedDeliveryDate(item.expected_delivery_date ?? "");
    setActualDeliveryDate(item.actual_delivery_date ?? "");
    setNotes(item.notes ?? "");
    setFormError(null);
    setOpen(true);
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);
    setNotice(null);

    startTransition(async () => {
      const res = await upsertProcurementItemAction({
        projectId,
        id: editingId,
        itemName,
        activityId: activityId || null,
        discipline,
        isLongLead,
        status,
        submittalDate: submittalDate || null,
        approvalDate: approvalDate || null,
        poNumber: poNumber || null,
        poDate: poDate || null,
        supplierName: supplierName || null,
        leadTimeDays: leadTimeDays || null,
        requiredOnSiteDate: requiredOnSiteDate || null,
        expectedDeliveryDate: expectedDeliveryDate || null,
        actualDeliveryDate: actualDeliveryDate || null,
        notes: notes || null,
      });

      if (!res.ok) {
        setFormError(res.message);
        return;
      }

      setOpen(false);
      setNotice({ tone: "success", message: res.message });
      router.refresh();
    });
  };

  return (
    <div className="space-y-6">
      {notice ? (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm ${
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

      {/* Risk Alerts Panel */}
      <section className="space-y-3" aria-label="تنبيهات مخاطر التوريد">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 text-amber-600" />
          <div>
            <h2 className="text-base font-bold text-slate-900">
              تنبيهات مخاطر البنود طويلة التوريد ({riskAlerts.length})
            </h2>
            <p className="text-xs text-slate-500">
              محسوبة تلقائياً من قاعدة البيانات (v_procurement_risk_alerts)
              للبنود طويلة التوريد غير المسلمة.
            </p>
          </div>
        </div>

        {riskAlerts.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-4 text-xs text-slate-500">
            لا توجد تنبيهات توريد نشطة حالياً لهذا المشروع.
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] border-collapse text-right text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 font-semibold text-slate-600">
                    <th className="px-3.5 py-3">البند</th>
                    <th className="px-3.5 py-3">حالة المخاطر</th>
                    <th className="px-3.5 py-3">التوريد المتوقع</th>
                    <th className="px-3.5 py-3">المطلوب بالموقع</th>
                    <th className="px-3.5 py-3">أيام التأخير المتوقعة</th>
                    <th className="px-3.5 py-3">أمر الشراء (PO)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {riskAlerts.map((alert) => {
                    const meta = RISK_META[alert.risk_status];
                    return (
                      <tr key={alert.procurement_item_id}>
                        <td className="px-3.5 py-3 font-semibold text-slate-900">
                          {alert.item_name}
                        </td>
                        <td className="px-3.5 py-3">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 font-semibold ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                          {alert.is_po_overdue ? (
                            <span className="mr-1.5 inline-flex rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-800">
                              PO متأخر
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3.5 py-3 text-slate-700">
                          {formatRiyadhDate(alert.expected_delivery, "—")}
                        </td>
                        <td className="px-3.5 py-3 text-slate-700">
                          {formatRiyadhDate(alert.required_on_site_date, "—")}
                        </td>
                        <td className="px-3.5 py-3 font-bold tabular-nums text-slate-900">
                          {alert.at_risk_delay_days !== null
                            ? `${alert.at_risk_delay_days} يوم`
                            : "—"}
                        </td>
                        <td className="px-3.5 py-3 text-slate-600">
                          {alert.po_number || "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Tracker Table */}
      <section className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-base font-bold text-slate-900">
            سجل المشتريات والتوريدات ({items.length})
          </h2>
          {canWrite ? (
            <button
              type="button"
              onClick={openCreate}
              disabled={isPending}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-sky-700 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-sky-800 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              <span>إضافة بند توريد</span>
            </button>
          ) : null}
        </div>

        {items.length === 0 ? (
          <EmptyState
            icon={Package}
            title="لا توجد بنود مشتريات لهذا المشروع"
            description="أضف بنود التوريد طويلة الأجل لمتابعة تواريخ الاعتماد والشراء ومخاطر التأخير."
          />
        ) : (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] border-collapse text-right text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                    <th className="px-3.5 py-3.5">البند</th>
                    <th className="px-3.5 py-3.5">طويل التوريد</th>
                    <th className="px-3.5 py-3.5">المورد</th>
                    <th className="px-3.5 py-3.5">مدة التوريد</th>
                    <th className="px-3.5 py-3.5">المطلوب بالموقع</th>
                    <th className="px-3.5 py-3.5">التسليم الفعلي</th>
                    <th className="px-3.5 py-3.5">الحالة</th>
                    {canWrite ? (
                      <th className="px-3.5 py-3.5">إجراء</th>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((item) => (
                    <tr
                      key={item.id}
                      className="align-middle hover:bg-slate-50/60"
                    >
                      <td className="px-3.5 py-3.5 font-semibold text-slate-900">
                        {item.item_name}
                      </td>
                      <td className="px-3.5 py-3.5 text-xs">
                        {item.is_long_lead ? "نعم" : "لا"}
                      </td>
                      <td className="px-3.5 py-3.5 text-xs text-slate-600">
                        {item.supplier_name || "—"}
                      </td>
                      <td className="px-3.5 py-3.5 text-xs tabular-nums text-slate-700">
                        {item.lead_time_days !== null
                          ? `${item.lead_time_days} يوم`
                          : "—"}
                      </td>
                      <td className="px-3.5 py-3.5 text-xs text-slate-600">
                        {formatRiyadhDate(item.required_on_site_date, "—")}
                      </td>
                      <td className="px-3.5 py-3.5 text-xs text-slate-600">
                        {formatRiyadhDate(item.actual_delivery_date, "—")}
                      </td>
                      <td className="px-3.5 py-3.5 text-xs font-medium text-slate-700">
                        {PROCUREMENT_STATUS_OPTIONS.find(
                          (o) => o.value === item.status
                        )?.label ?? item.status}
                      </td>
                      {canWrite ? (
                        <td className="px-3.5 py-3.5">
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            disabled={isPending}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>تعديل</span>
                          </button>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="procurement-modal-title"
        >
          <form
            onSubmit={handleSubmit}
            className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3
                id="procurement-modal-title"
                className="text-base font-bold text-slate-900"
              >
                {editingId ? "تعديل بند التوريد" : "إضافة بند توريد جديد"}
              </h3>
              <button
                type="button"
                onClick={() => !isPending && setOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="إغلاق"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {formError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    اسم البند *
                  </label>
                  <input
                    type="text"
                    required
                    value={itemName}
                    onChange={(e) => setItemName(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    التخصص
                  </label>
                  <select
                    value={discipline}
                    onChange={(e) => setDiscipline(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {DISCIPLINE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    ربط بنشاط (اختياري)
                  </label>
                  <select
                    value={activityId}
                    onChange={(e) => setActivityId(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  >
                    <option value="">بدون ربط</option>
                    {activities.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.activity_code} — {a.activity_name}
                      </option>
                    ))}
                  </select>
                </div>

                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={isLongLead}
                    onChange={(e) => setIsLongLead(e.target.checked)}
                    disabled={isPending}
                    className="h-4 w-4 rounded border-slate-300 text-sky-700"
                  />
                  <span>بند طويل التوريد (Long-Lead Item)</span>
                </label>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    الحالة
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {PROCUREMENT_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    مدة التوريد (يوم)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={leadTimeDays}
                    onChange={(e) => setLeadTimeDays(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums text-slate-900"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    تاريخ التقديم (Submittal)
                  </label>
                  <input
                    type="date"
                    value={submittalDate}
                    onChange={(e) => setSubmittalDate(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    تاريخ الاعتماد
                  </label>
                  <input
                    type="date"
                    value={approvalDate}
                    onChange={(e) => setApprovalDate(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    رقم أمر الشراء (PO)
                  </label>
                  <input
                    type="text"
                    value={poNumber}
                    onChange={(e) => setPoNumber(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    تاريخ أمر الشراء
                  </label>
                  <input
                    type="date"
                    value={poDate}
                    onChange={(e) => setPoDate(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    المطلوب بالموقع
                  </label>
                  <input
                    type="date"
                    value={requiredOnSiteDate}
                    onChange={(e) => setRequiredOnSiteDate(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    التسليم الفعلي (عند delivered فقط)
                  </label>
                  <input
                    type="date"
                    value={actualDeliveryDate}
                    onChange={(e) => setActualDeliveryDate(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    اسم المورد
                  </label>
                  <input
                    type="text"
                    value={supplierName}
                    onChange={(e) => setSupplierName(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setOpen(false)}
                disabled={isPending}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : null}
                <span>{editingId ? "حفظ التعديلات" : "إضافة البند"}</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
