"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Edit3,
  Loader2,
  Plus,
  X,
} from "lucide-react";
import { upsertProjectActivityAction } from "@/app/(dashboard)/projects/[id]/activities/actions";
import { EmptyState } from "@/components/EmptyState";
import { calculatePlannedManHours } from "@/lib/financial-calculations";
import { formatNullableNumber, formatPercent, formatRiyadhDate } from "@/lib/format";
import { parseNonNegativeNumber } from "@/lib/number-input";
import type {
  BoqItemControl,
  ProductivityRateOption,
  ProjectActivity,
} from "@/lib/types";

const ACTIVITY_STATUS_OPTIONS = [
  { value: "not_started", label: "لم يبدأ" },
  { value: "in_progress", label: "قيد التنفيذ" },
  { value: "completed", label: "مكتمل" },
  { value: "on_hold", label: "معلّق" },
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

const STATUS_LABEL_MAP = new Map<string, string>(
  ACTIVITY_STATUS_OPTIONS.map((o) => [o.value, o.label])
);

export function ProjectActivitiesClient({
  projectId,
  activities,
  boqItems,
  productivityRates,
  canWrite,
}: {
  projectId: string;
  activities: ProjectActivity[];
  boqItems: BoqItemControl[];
  productivityRates: ProductivityRateOption[];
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

  const [activityCode, setActivityCode] = useState("");
  const [activityName, setActivityName] = useState("");
  const [boqItemId, setBoqItemId] = useState("");
  const [wbsCode, setWbsCode] = useState("");
  const [floorZone, setFloorZone] = useState("");
  const [discipline, setDiscipline] = useState("general");
  const [unit, setUnit] = useState("");
  const [plannedQty, setPlannedQty] = useState("");
  const [plannedCost, setPlannedCost] = useState("");
  const [durationDays, setDurationDays] = useState("");
  const [plannedStart, setPlannedStart] = useState("");
  const [plannedFinish, setPlannedFinish] = useState("");
  const [actualProgressPct, setActualProgressPct] = useState("0");
  const [status, setStatus] = useState("not_started");
  const [productivityRateId, setProductivityRateId] = useState("");

  const boqById = new Map(boqItems.map((b) => [b.boq_item_id, b]));
  const rateById = new Map(productivityRates.map((r) => [r.id, r]));

  const openCreate = () => {
    setEditingId(null);
    setActivityCode("");
    setActivityName("");
    setBoqItemId("");
    setWbsCode("");
    setFloorZone("");
    setDiscipline("general");
    setUnit("");
    setPlannedQty("");
    setPlannedCost("");
    setDurationDays("");
    setPlannedStart("");
    setPlannedFinish("");
    setActualProgressPct("0");
    setStatus("not_started");
    setProductivityRateId("");
    setFormError(null);
    setOpen(true);
  };

  const openEdit = (act: ProjectActivity) => {
    setEditingId(act.id);
    setActivityCode(act.activity_code);
    setActivityName(act.activity_name);
    setBoqItemId(act.boq_item_id ?? "");
    setWbsCode(act.wbs_code ?? "");
    setFloorZone(act.floor_zone ?? "");
    setDiscipline(act.discipline ?? "general");
    setUnit(act.unit ?? "");
    setPlannedQty(act.planned_qty !== null ? String(act.planned_qty) : "");
    setPlannedCost(act.planned_cost !== null ? String(act.planned_cost) : "");
    setDurationDays(act.duration_days !== null ? String(act.duration_days) : "");
    setPlannedStart(act.planned_start ?? "");
    setPlannedFinish(act.planned_finish ?? "");
    setActualProgressPct(
      act.actual_progress_pct !== null ? String(act.actual_progress_pct) : "0"
    );
    setStatus(act.status ?? "not_started");
    setProductivityRateId(act.productivity_rate_id ?? "");
    setFormError(null);
    setOpen(true);
  };

  const selectedRate = productivityRateId
    ? rateById.get(productivityRateId)
    : undefined;
  const selectedBoq = boqItemId ? boqById.get(boqItemId) : undefined;

  let previewManHours: number | null = null;
  if (selectedRate?.daily_rate_per_worker && plannedQty.trim() !== "") {
    const parsedQty = parseNonNegativeNumber(plannedQty, {
      fieldLabel: "الكمية المخططة",
    });
    if (parsedQty.ok) {
      try {
        previewManHours = calculatePlannedManHours(
          parsedQty.value,
          selectedRate.daily_rate_per_worker
        );
      } catch {
        previewManHours = null;
      }
    }
  }

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);
    setNotice(null);

    startTransition(async () => {
      const res = await upsertProjectActivityAction({
        projectId,
        id: editingId,
        activityCode,
        activityName,
        boqItemId: boqItemId || null,
        wbsCode: wbsCode || null,
        floorZone: floorZone || null,
        discipline,
        unit: unit || null,
        plannedQty: plannedQty || null,
        plannedCost: plannedCost || null,
        durationDays: durationDays || null,
        plannedStart: plannedStart || null,
        plannedFinish: plannedFinish || null,
        actualProgressPct: actualProgressPct || null,
        status,
        productivityRateId: productivityRateId || null,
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
    <div className="space-y-4">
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

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            أنشطة المشروع ({activities.length})
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            ربط الأنشطة ببنود جدول الكميات ومعدلات الإنتاجية لحساب ساعات العمل
            المخططة (8 ساعات/يوم).
          </p>
        </div>
        {canWrite ? (
          <button
            type="button"
            onClick={openCreate}
            disabled={isPending}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-sky-700 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-sky-800 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            <span>إضافة نشاط</span>
          </button>
        ) : null}
      </div>

      {activities.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="لا توجد أنشطة مسجلة لهذا المشروع"
          description={
            canWrite
              ? "أضف أول نشاط وقم بربطه ببند BOQ ومعدل إنتاجية."
              : "لم يتم تسجيل أي أنشطة لهذا المشروع حتى الآن."
          }
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-right text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="whitespace-nowrap px-3.5 py-3.5">كود النشاط</th>
                  <th className="min-w-[200px] px-3.5 py-3.5">اسم النشاط</th>
                  <th className="whitespace-nowrap px-3.5 py-3.5">بند BOQ</th>
                  <th className="whitespace-nowrap px-3.5 py-3.5">الكمية</th>
                  <th className="whitespace-nowrap px-3.5 py-3.5">
                    ساعات العمل (8س)
                  </th>
                  <th className="whitespace-nowrap px-3.5 py-3.5">التواريخ</th>
                  <th className="whitespace-nowrap px-3.5 py-3.5">الإنجاز</th>
                  <th className="whitespace-nowrap px-3.5 py-3.5">الحالة</th>
                  {canWrite ? (
                    <th className="whitespace-nowrap px-3.5 py-3.5">إجراء</th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activities.map((act) => {
                  const boq = act.boq_item_id
                    ? boqById.get(act.boq_item_id)
                    : undefined;
                  return (
                    <tr
                      key={act.id}
                      className="align-middle transition-colors hover:bg-slate-50/60"
                    >
                      <td className="whitespace-nowrap px-3.5 py-3.5 font-semibold text-slate-900">
                        {act.activity_code}
                      </td>
                      <td className="px-3.5 py-3.5 text-slate-800">
                        <p className="font-medium">{act.activity_name}</p>
                        {act.floor_zone ? (
                          <p className="text-xs text-slate-500">
                            المنطقة: {act.floor_zone}
                          </p>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3.5 text-xs text-slate-600">
                        {boq ? boq.item_code : "—"}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3.5 tabular-nums text-slate-800">
                        {formatNullableNumber(act.planned_qty)}{" "}
                        <span className="text-xs text-slate-500">
                          {act.unit ?? ""}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3.5 font-semibold tabular-nums text-sky-800">
                        {act.planned_man_hours !== null
                          ? `${formatNullableNumber(act.planned_man_hours)} س`
                          : "—"}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3.5 text-xs text-slate-600">
                        {formatRiyadhDate(act.planned_start, "—")} —{" "}
                        {formatRiyadhDate(act.planned_finish, "—")}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3.5 text-xs font-semibold tabular-nums text-slate-700">
                        {act.actual_progress_pct !== null
                          ? formatPercent(act.actual_progress_pct)
                          : "—"}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3.5 text-xs font-medium text-slate-700">
                        {STATUS_LABEL_MAP.get(act.status) ?? act.status}
                      </td>
                      {canWrite ? (
                        <td className="whitespace-nowrap px-3.5 py-3.5">
                          <button
                            type="button"
                            onClick={() => openEdit(act)}
                            disabled={isPending}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>تعديل</span>
                          </button>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="activity-modal-title"
        >
          <form
            onSubmit={handleSubmit}
            className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3
                id="activity-modal-title"
                className="text-base font-bold text-slate-900"
              >
                {editingId ? "تعديل النشاط" : "إضافة نشاط جديد"}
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
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    كود النشاط *
                  </label>
                  <input
                    type="text"
                    required
                    value={activityCode}
                    onChange={(e) => setActivityCode(e.target.value)}
                    placeholder="ACT-001"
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
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    اسم النشاط *
                  </label>
                  <input
                    type="text"
                    required
                    value={activityName}
                    onChange={(e) => setActivityName(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    ربط ببند BOQ (اختياري)
                  </label>
                  <select
                    value={boqItemId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setBoqItemId(nextId);
                      const boq = boqById.get(nextId);
                      if (boq?.unit && !unit.trim()) {
                        setUnit(boq.unit);
                      }
                    }}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  >
                    <option value="">بدون ربط</option>
                    {boqItems.map((b) => (
                      <option key={b.boq_item_id} value={b.boq_item_id}>
                        {b.item_code} — {b.title} ({b.unit ?? "—"})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    معدل الإنتاجية (اختياري)
                  </label>
                  <select
                    value={productivityRateId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setProductivityRateId(nextId);
                      const rate = rateById.get(nextId);
                      if (rate?.unit && !unit.trim()) {
                        setUnit(rate.unit);
                      }
                    }}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  >
                    <option value="">بدون معدل إنتاجية</option>
                    {productivityRates.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label} ({r.daily_rate_per_worker ?? "—"} {r.unit}/يوم)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    الوحدة
                  </label>
                  <input
                    type="text"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                  {selectedRate || selectedBoq ? (
                    <p className="mt-1 text-[11px] text-slate-500">
                      {selectedRate ? `وحدة المعدل: ${selectedRate.unit}` : ""}
                      {selectedRate && selectedBoq ? " | " : ""}
                      {selectedBoq ? `وحدة BOQ: ${selectedBoq.unit ?? "—"}` : ""}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    الكمية المخططة
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={plannedQty}
                    onChange={(e) => setPlannedQty(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums text-slate-900"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    تاريخ البداية
                  </label>
                  <input
                    type="date"
                    value={plannedStart}
                    onChange={(e) => setPlannedStart(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    تاريخ الانتهاء
                  </label>
                  <input
                    type="date"
                    value={plannedFinish}
                    onChange={(e) => setPlannedFinish(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>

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
                    {ACTIVITY_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    نسبة الإنجاز الفعلي %
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={actualProgressPct}
                    onChange={(e) => setActualProgressPct(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums text-slate-900"
                  />
                </div>
              </div>

              {/* 8-hour planned_man_hours live preview */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-xs">
                <div className="flex items-center gap-2 font-semibold text-sky-900">
                  <Clock className="h-4 w-4" />
                  <span>
                    ساعات العمل المخططة (8 ساعات/يوم):{" "}
                    <span className="tabular-nums">
                      {previewManHours !== null
                        ? `${formatNullableNumber(previewManHours)} ساعة`
                        : "—"}
                    </span>
                  </span>
                </div>
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                  معاينة تقديرية فقط
                </span>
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
                <span>{editingId ? "حفظ التعديلات" : "إضافة النشاط"}</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
