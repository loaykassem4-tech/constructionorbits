"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Calculator,
  Loader2,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { createDraftIpcAction } from "@/app/(dashboard)/projects/[id]/ipcs/actions";
import { calculateIpcTotals } from "@/lib/financial-calculations";
import { formatNullableNumber, formatSAR } from "@/lib/format";
import { parseNonNegativeNumber } from "@/lib/number-input";
import type { IpcCertificateType } from "@/lib/types";

export interface IpcBoqOption {
  boq_item_id: string;
  item_code: string;
  title: string;
  unit: string | null;
  contract_qty: number | null;
  contract_unit_price: number;
  total_consultant_approved_qty: number | null;
  total_billed_qty: number | null;
}

interface DraftLine {
  boqItemId: string;
  currentQty: string;
}

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function CreateIpcModal({
  projectId,
  boqOptions,
  advancePaymentAmount,
  hasOpenIpc,
}: {
  projectId: string;
  boqOptions: IpcBoqOption[];
  advancePaymentAmount: number;
  hasOpenIpc: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [certificateType, setCertificateType] =
    useState<IpcCertificateType>("interim");
  const [periodFrom, setPeriodFrom] = useState(getTodayIso());
  const [periodTo, setPeriodTo] = useState(getTodayIso());
  const [retentionPct, setRetentionPct] = useState("10");
  const [advanceRecoveryPct, setAdvanceRecoveryPct] = useState("0");
  const [priceReductions, setPriceReductions] = useState("0");
  const [otherWithholdings, setOtherWithholdings] = useState("0");
  const [vatPct, setVatPct] = useState("15");
  const [lines, setLines] = useState<DraftLine[]>([]);

  const boqById = useMemo(
    () => new Map(boqOptions.map((b) => [b.boq_item_id, b])),
    [boqOptions]
  );

  const openModal = () => {
    setError(null);
    setCertificateType("interim");
    const today = getTodayIso();
    setPeriodFrom(today);
    setPeriodTo(today);
    setRetentionPct("10");
    setAdvanceRecoveryPct("0");
    setPriceReductions("0");
    setOtherWithholdings("0");
    setVatPct("15");
    setLines(
      boqOptions.length > 0
        ? [{ boqItemId: boqOptions[0].boq_item_id, currentQty: "0" }]
        : []
    );
    setOpen(true);
  };

  const addLine = () => {
    const used = new Set(lines.map((l) => l.boqItemId));
    const next = boqOptions.find((b) => !used.has(b.boq_item_id));
    if (!next) return;
    setLines((prev) => [
      ...prev,
      { boqItemId: next.boq_item_id, currentQty: "0" },
    ]);
  };

  const updateLine = (index: number, patch: Partial<DraftLine>) => {
    setLines((prev) =>
      prev.map((row, i) => (i === index ? { ...row, ...patch } : row))
    );
  };

  const removeLine = (index: number) => {
    setLines((prev) => prev.filter((_, i) => i !== index));
  };

  const preview = useMemo(() => {
    if (lines.length === 0) {
      return { ok: false as const, error: "أضف بنداً واحداً على الأقل لعرض المعاينة." };
    }

    const parsedRet = parseNonNegativeNumber(retentionPct, {
      fieldLabel: "الضمان",
      allowEmptyAsZero: true,
      max: 20,
    });
    const parsedAdv = parseNonNegativeNumber(advanceRecoveryPct, {
      fieldLabel: "استرداد الدفعة المقدمة",
      allowEmptyAsZero: true,
      max: 50,
    });
    const parsedPriceRed = parseNonNegativeNumber(priceReductions, {
      fieldLabel: "تخفيضات الأسعار",
      allowEmptyAsZero: true,
    });
    const parsedOtherWh = parseNonNegativeNumber(otherWithholdings, {
      fieldLabel: "استقطاعات أخرى",
      allowEmptyAsZero: true,
    });
    const parsedVat = parseNonNegativeNumber(vatPct, {
      fieldLabel: "الضريبة",
      allowEmptyAsZero: true,
      max: 100,
    });

    if (
      !parsedRet.ok ||
      !parsedAdv.ok ||
      !parsedPriceRed.ok ||
      !parsedOtherWh.ok ||
      !parsedVat.ok
    ) {
      return { ok: false as const, error: "تحقق من النسب والاستقطاعات المدخلة." };
    }

    const calcLines: Array<{ currentQty: number; contractUnitPrice: number }> = [];
    for (const line of lines) {
      const boq = boqById.get(line.boqItemId);
      const parsedQty = parseNonNegativeNumber(line.currentQty, {
        fieldLabel: "الكمية",
        allowEmptyAsZero: true,
      });
      if (!boq || !parsedQty.ok) {
        return { ok: false as const, error: "تحقق من كميات البنود المدخلة." };
      }
      calcLines.push({
        currentQty: parsedQty.value,
        contractUnitPrice: boq.contract_unit_price,
      });
    }

    try {
      const totals = calculateIpcTotals({
        lines: calcLines,
        retentionPct: parsedRet.value,
        advanceRecoveryPct: parsedAdv.value,
        priceReductions: parsedPriceRed.value,
        otherWithholdings: parsedOtherWh.value,
        vatPct: parsedVat.value,
      });
      return { ok: true as const, totals };
    } catch (err) {
      return {
        ok: false as const,
        error:
          err instanceof Error
            ? err.message === "taxableAmount cannot be negative"
              ? "الوعاء الضريبي لا يمكن أن يكون سالباً."
              : err.message === "netPayable cannot be negative"
                ? "صافي المستحق لا يمكن أن يكون سالباً."
                : "تحقق من القيم المدخلة."
            : "تعذر حساب المعاينة.",
      };
    }
  }, [
    lines,
    boqById,
    retentionPct,
    advanceRecoveryPct,
    priceReductions,
    otherWithholdings,
    vatPct,
  ]);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await createDraftIpcAction({
        projectId,
        certificateType,
        periodFrom,
        periodTo,
        retentionPct,
        advanceRecoveryPct,
        priceReductions,
        otherWithholdings,
        vatPct,
        lines,
      });

      if (!res.ok) {
        setError(res.message);
        return;
      }

      setOpen(false);
      if (res.ipcId) {
        router.push(`/projects/${projectId}/ipcs/${res.ipcId}`);
      } else {
        router.refresh();
      }
    });
  };

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        disabled={hasOpenIpc || boqOptions.length === 0 || isPending}
        title={
          hasOpenIpc
            ? "يوجد مستخلص مفتوح (مسودة أو مقدم) لهذا المشروع بالفعل"
            : boqOptions.length === 0
              ? "لا توجد بنود BOQ لهذا المشروع"
              : undefined
        }
        className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-sky-700 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Plus className="h-4 w-4" />
        <span>إنشاء مسودة مستخلص</span>
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-ipc-title"
        >
          <form
            onSubmit={handleSubmit}
            className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <h3
                  id="create-ipc-title"
                  className="text-base font-bold text-slate-900"
                >
                  إنشاء مسودة مستخلص جديد (Draft IPC)
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  الدفعة المقدمة المسجلة للمشروع:{" "}
                  <span className="font-semibold tabular-nums text-slate-700">
                    {formatSAR(advancePaymentAmount)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isPending && setOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="إغلاق"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
              {error ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="ipc-type"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    نوع المستخلص
                  </label>
                  <select
                    id="ipc-type"
                    value={certificateType}
                    onChange={(e) =>
                      setCertificateType(e.target.value as IpcCertificateType)
                    }
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="interim">مستخلص جاري (Interim)</option>
                    <option value="final">مستخلص ختامي (Final)</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="ipc-from"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    من تاريخ
                  </label>
                  <input
                    id="ipc-from"
                    type="date"
                    required
                    value={periodFrom}
                    onChange={(e) => setPeriodFrom(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>

                <div>
                  <label
                    htmlFor="ipc-to"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    إلى تاريخ
                  </label>
                  <input
                    id="ipc-to"
                    type="date"
                    required
                    value={periodTo}
                    onChange={(e) => setPeriodTo(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    الضمان % (0-20)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={retentionPct}
                    onChange={(e) => setRetentionPct(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums text-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    استرداد الدفعة % (0-50)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={advanceRecoveryPct}
                    onChange={(e) => setAdvanceRecoveryPct(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums text-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    الضريبة % (KSA 15)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={vatPct}
                    onChange={(e) => setVatPct(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums text-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    تخفيضات الأسعار
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={priceReductions}
                    onChange={(e) => setPriceReductions(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums text-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    استقطاعات أخرى
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={otherWithholdings}
                    onChange={(e) => setOtherWithholdings(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums text-slate-900"
                  />
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-slate-900">
                    بنود المستخلص ({lines.length})
                  </h4>
                  <button
                    type="button"
                    onClick={addLine}
                    disabled={isPending || lines.length >= boqOptions.length}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>إضافة بند</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {lines.map((row, idx) => {
                    const boq = boqById.get(row.boqItemId);
                    const lineAmt =
                      preview.ok && preview.totals.lineAmounts[idx] !== undefined
                        ? preview.totals.lineAmounts[idx]
                        : null;
                    return (
                      <div
                        key={idx}
                        className="grid grid-cols-1 items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-12"
                      >
                        <div className="sm:col-span-6">
                          <label className="mb-1 block text-[11px] font-medium text-slate-600">
                            البند
                          </label>
                          <select
                            value={row.boqItemId}
                            onChange={(e) =>
                              updateLine(idx, { boqItemId: e.target.value })
                            }
                            disabled={isPending}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                          >
                            {boqOptions.map((opt) => (
                              <option
                                key={opt.boq_item_id}
                                value={opt.boq_item_id}
                              >
                                {opt.item_code} — {opt.title}
                              </option>
                            ))}
                          </select>
                          {boq ? (
                            <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                              سعر الوحدة: {formatSAR(boq.contract_unit_price)} |
                              تعاقدي: {formatNullableNumber(boq.contract_qty)} |
                              معتمد استشاري:{" "}
                              {formatNullableNumber(
                                boq.total_consultant_approved_qty
                              )}{" "}
                              | مفوتر:{" "}
                              {formatNullableNumber(boq.total_billed_qty)}
                            </p>
                          ) : null}
                        </div>

                        <div className="sm:col-span-3">
                          <label className="mb-1 block text-[11px] font-medium text-slate-600">
                            الكمية الحالية
                          </label>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={row.currentQty}
                            onChange={(e) =>
                              updateLine(idx, { currentQty: e.target.value })
                            }
                            disabled={isPending}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs tabular-nums text-slate-900"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <span className="mb-1 block text-[11px] font-medium text-slate-600">
                            القيمة (معاينة)
                          </span>
                          <p className="py-2 text-xs font-semibold tabular-nums text-slate-800">
                            {lineAmt !== null ? formatSAR(lineAmt) : "—"}
                          </p>
                        </div>

                        <div className="flex justify-end pt-5 sm:col-span-1">
                          <button
                            type="button"
                            onClick={() => removeLine(idx)}
                            disabled={isPending || lines.length <= 1}
                            className="rounded-lg p-1.5 text-red-600 hover:bg-red-50 disabled:opacity-40"
                            aria-label="حذف البند"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Live preview box */}
              <div className="rounded-2xl border border-sky-200 bg-sky-50/60 p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-sky-900">
                    <Calculator className="h-4 w-4" />
                    <span>معاينة إجماليات المستخلص</span>
                  </div>
                  <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                    معاينة تقديرية فقط — SQL هو المرجع المعتمد
                  </span>
                </div>

                {preview.ok ? (
                  <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                    <div>
                      <p className="text-slate-600">الإجمالي قبل الاستقطاعات</p>
                      <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">
                        {formatSAR(preview.totals.grossAmount)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-600">ضمان الأعمال (Retention)</p>
                      <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">
                        - {formatSAR(preview.totals.retentionAmount)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-600">استرداد الدفعة المقدمة</p>
                      <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">
                        - {formatSAR(preview.totals.advanceRecoveryAmount)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-600">الوعاء الضريبي</p>
                      <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">
                        {formatSAR(preview.totals.taxableAmount)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-600">
                        ضريبة القيمة المضافة ({vatPct || "0"}%)
                      </p>
                      <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">
                        + {formatSAR(preview.totals.vatAmount)}
                      </p>
                    </div>
                    <div className="rounded-xl bg-white p-2.5 ring-1 ring-sky-200">
                      <p className="text-sky-800">صافي المستحق للصرف</p>
                      <p className="mt-0.5 text-base font-bold tabular-nums text-sky-900">
                        {formatSAR(preview.totals.netPayable)}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-amber-800">{preview.error}</p>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setOpen(false)}
                disabled={isPending}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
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
                <span>إنشاء المسودة</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </>
  );
}
