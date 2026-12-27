"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, ShieldAlert } from "lucide-react";
import { BoqCostBreakdownModal } from "@/components/BoqCostBreakdownModal";
import { formatPercent, formatSAR } from "@/lib/format";
import type {
  BoqCostBreakdownWithMaterials,
  BoqMarginRiskAlert,
  MaterialPriceCatalogItem,
} from "@/lib/types";

type RiskFilter =
  | "all"
  | "any_risk"
  | "is_unbudgeted"
  | "is_loss_item"
  | "is_qty_overrun"
  | "is_cost_overrun"
  | "is_price_drift";

function hasAnyRisk(a: BoqMarginRiskAlert): boolean {
  return (
    a.is_unbudgeted ||
    a.is_loss_item ||
    a.is_qty_overrun ||
    a.is_cost_overrun ||
    a.is_price_drift
  );
}

export function BoqMarginRiskAlertsPanel({
  projectId,
  alerts,
  breakdowns,
  catalogItems,
  hasFinancialHistory,
  canWriteCosting,
}: {
  projectId: string;
  alerts: BoqMarginRiskAlert[];
  breakdowns: Record<string, BoqCostBreakdownWithMaterials>;
  catalogItems: MaterialPriceCatalogItem[];
  hasFinancialHistory: boolean;
  canWriteCosting: boolean;
}) {
  const [filter, setFilter] = useState<RiskFilter>("all");

  const counts = useMemo(() => {
    return {
      total: alerts.length,
      any_risk: alerts.filter(hasAnyRisk).length,
      is_unbudgeted: alerts.filter((a) => a.is_unbudgeted).length,
      is_loss_item: alerts.filter((a) => a.is_loss_item).length,
      is_qty_overrun: alerts.filter((a) => a.is_qty_overrun).length,
      is_cost_overrun: alerts.filter((a) => a.is_cost_overrun).length,
      is_price_drift: alerts.filter((a) => a.is_price_drift).length,
    };
  }, [alerts]);

  const filtered = useMemo(() => {
    if (filter === "all") return alerts;
    if (filter === "any_risk") return alerts.filter(hasAnyRisk);
    return alerts.filter((a) => Boolean(a[filter]));
  }, [alerts, filter]);

  const chips: Array<{ key: RiskFilter; label: string; count: number; tone: string }> = [
    {
      key: "all",
      label: "الكل",
      count: counts.total,
      tone: "border-slate-200 bg-white text-slate-800",
    },
    {
      key: "is_unbudgeted",
      label: "بدون ميزانية",
      count: counts.is_unbudgeted,
      tone: "border-slate-300 bg-slate-50 text-slate-700",
    },
    {
      key: "is_loss_item",
      label: "بند خاسر",
      count: counts.is_loss_item,
      tone: "border-red-200 bg-red-50 text-red-800",
    },
    {
      key: "is_qty_overrun",
      label: "تجاوز كمية",
      count: counts.is_qty_overrun,
      tone: "border-amber-200 bg-amber-50 text-amber-800",
    },
    {
      key: "is_cost_overrun",
      label: "تجاوز تكلفة",
      count: counts.is_cost_overrun,
      tone: "border-orange-200 bg-orange-50 text-orange-800",
    },
    {
      key: "is_price_drift",
      label: "تغير سعر مادة",
      count: counts.is_price_drift,
      tone: "border-purple-200 bg-purple-50 text-purple-800",
    },
  ];

  return (
    <section
      className="space-y-3"
      aria-label="تحليل التكلفة وتنبيهات هوامش الربح"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-amber-600" />
          <div>
            <h2 className="text-base font-bold text-slate-900">
              التكلفة وتنبيهات هوامش الربح (Margin &amp; Risk Alerts)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              مرئي فقط للأدوار المالية والمكتب الفني والإدارة. يراقب البنود غير
              المسعّرة، الخاسرة، تجاوزات الكميات والتكاليف، وتغير أسعار المواد.
            </p>
          </div>
        </div>
        {hasFinancialHistory ? (
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
            <AlertTriangle className="h-3.5 w-3.5" />
            <span>يتطلب سبب عند تعديل الميزانية</span>
          </span>
        ) : null}
      </div>

      {/* Filter Chips */}
      <div className="flex flex-wrap gap-2">
        {chips.map((chip) => {
          const active = filter === chip.key;
          return (
            <button
              key={chip.key}
              type="button"
              onClick={() => setFilter(chip.key)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-all ${chip.tone} ${
                active ? "ring-2 ring-sky-500/40 ring-offset-1" : "opacity-85 hover:opacity-100"
              }`}
            >
              <span>{chip.label}</span>
              <span className="rounded-full bg-black/5 px-1.5 py-0.5 text-[11px] tabular-nums">
                {chip.count}
              </span>
            </button>
          );
        })}
      </div>

      {alerts.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500 shadow-xs">
          لا توجد بنود جدول كميات لعرض تحليل التكلفة حالياً.
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-6 text-center text-sm font-medium text-emerald-800">
          لا توجد بنود تطابق هذا التنبيه حالياً.
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1040px] border-collapse text-right text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="whitespace-nowrap px-3.5 py-3.5">البند</th>
                  <th className="whitespace-nowrap px-3.5 py-3.5">
                    سعر العقد
                  </th>
                  <th className="whitespace-nowrap px-3.5 py-3.5">
                    تكلفة الميزانية
                  </th>
                  <th className="whitespace-nowrap px-3.5 py-3.5">
                    الهامش المتوقع
                  </th>
                  <th className="min-w-[220px] px-3.5 py-3.5">التنبيهات</th>
                  {canWriteCosting ? (
                    <th className="whitespace-nowrap px-3.5 py-3.5">إجراء</th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((row) => {
                  const isNegativeMargin =
                    row.projected_margin_sar !== null &&
                    row.projected_margin_sar < 0;

                  return (
                    <tr
                      key={row.boq_item_id}
                      className={`transition-colors hover:bg-slate-50/60 ${
                        row.is_loss_item ? "bg-red-50/35" : ""
                      }`}
                    >
                      <td className="px-3.5 py-3.5">
                        <p className="font-semibold text-slate-900">
                          {row.item_code}
                        </p>
                        <p className="mt-0.5 line-clamp-1 max-w-[260px] text-xs text-slate-500">
                          {row.title}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3.5 text-slate-800 tabular-nums">
                        {formatSAR(row.contract_unit_price)}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3.5 font-semibold text-slate-900 tabular-nums">
                        {row.is_unbudgeted ? (
                          <span className="text-xs font-medium text-slate-400">
                            غير مسعّر
                          </span>
                        ) : (
                          formatSAR(row.budget_unit_cost)
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3.5 tabular-nums">
                        {row.projected_margin_sar === null ? (
                          <span className="text-xs text-slate-400">—</span>
                        ) : (
                          <div
                            className={`font-semibold ${
                              isNegativeMargin
                                ? "text-red-700"
                                : "text-emerald-700"
                            }`}
                          >
                            <span>{formatSAR(row.projected_margin_sar)}</span>
                            {row.projected_margin_pct !== null ? (
                              <span className="mr-1.5 text-xs font-medium">
                                ({formatPercent(row.projected_margin_pct)})
                              </span>
                            ) : null}
                          </div>
                        )}
                      </td>
                      <td className="px-3.5 py-3.5">
                        <div className="flex flex-wrap gap-1.5">
                          {row.is_unbudgeted ? (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 ring-1 ring-inset ring-slate-200">
                              بدون ميزانية
                            </span>
                          ) : null}
                          {row.is_loss_item ? (
                            <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-800 ring-1 ring-inset ring-red-200">
                              بند خاسر
                            </span>
                          ) : null}
                          {row.is_qty_overrun ? (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
                              تجاوز كمية
                            </span>
                          ) : null}
                          {row.is_cost_overrun ? (
                            <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-semibold text-orange-800 ring-1 ring-inset ring-orange-200">
                              تجاوز تكلفة
                            </span>
                          ) : null}
                          {row.is_price_drift ? (
                            <span className="rounded-full bg-purple-100 px-2 py-0.5 text-[11px] font-semibold text-purple-800 ring-1 ring-inset ring-purple-200">
                              تغير سعر مادة
                            </span>
                          ) : null}
                          {!hasAnyRisk(row) ? (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
                              سليم
                            </span>
                          ) : null}
                        </div>
                      </td>
                      {canWriteCosting ? (
                        <td className="whitespace-nowrap px-3.5 py-3.5">
                          <BoqCostBreakdownModal
                            projectId={projectId}
                            item={row}
                            existingBreakdown={breakdowns[row.boq_item_id]}
                            catalogItems={catalogItems}
                            hasFinancialHistory={hasFinancialHistory}
                            triggerLabel={
                              row.is_unbudgeted ? "تسعير" : "تعديل"
                            }
                          />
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
    </section>
  );
}
