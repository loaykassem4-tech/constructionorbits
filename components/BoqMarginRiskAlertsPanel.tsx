"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, ShieldAlert } from "lucide-react";
import { BoqCostBreakdownModal } from "@/components/BoqCostBreakdownModal";
import { ExportButtons } from "@/components/ExportButtons";
import { getBoqMarginExportColumns } from "@/lib/export-schemas";
import {
  asWorkbookSheet,
  downloadCsv,
  downloadXlsx,
} from "@/lib/export-tabular";
import { formatPercent, formatSAR } from "@/lib/format";
import { tExport } from "@/lib/i18n";
import type { UserRole } from "@/lib/permissions";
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
  projectCode,
  userRole,
  alerts,
  breakdowns,
  catalogItems,
  hasFinancialHistory,
  canWriteCosting,
}: {
  projectId: string;
  projectCode: string;
  userRole: UserRole;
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
      tone: "border-border bg-card text-foreground",
    },
    {
      key: "is_unbudgeted",
      label: "بدون ميزانية",
      count: counts.is_unbudgeted,
      tone: "border-border bg-muted text-foreground",
    },
    {
      key: "is_loss_item",
      label: "بند خاسر",
      count: counts.is_loss_item,
      tone: "border-red-300/70 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/15 dark:text-red-200",
    },
    {
      key: "is_qty_overrun",
      label: "تجاوز كمية",
      count: counts.is_qty_overrun,
      tone: "border-amber-300/70 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200",
    },
    {
      key: "is_cost_overrun",
      label: "تجاوز تكلفة",
      count: counts.is_cost_overrun,
      tone: "border-orange-300/70 bg-orange-50 text-orange-900 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-200",
    },
    {
      key: "is_price_drift",
      label: "تغير سعر مادة",
      count: counts.is_price_drift,
      tone: "border-purple-300/70 bg-purple-50 text-purple-900 dark:border-purple-500/30 dark:bg-purple-500/15 dark:text-purple-200",
    },
  ];

  return (
    <section
      className="space-y-3"
      aria-label="تحليل التكلفة وتنبيهات هوامش الربح"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-warning" />
          <div>
            <h2 className="text-base font-bold text-foreground">
              التكلفة وتنبيهات هوامش الربح (Margin &amp; Risk Alerts)
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              مرئي فقط للأدوار المالية والمكتب الفني والإدارة. يراقب البنود غير
              المسعّرة، الخاسرة، تجاوزات الكميات والتكاليف، وتغير أسعار المواد.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ExportButtons
            disabled={filtered.length === 0}
            onExportXlsx={() => {
              const columns = getBoqMarginExportColumns(userRole, "ar");
              downloadXlsx({
                report: "BOQ_Margin",
                scope: projectCode || projectId.slice(0, 8),
                locale: "ar",
                sheets: [
                  asWorkbookSheet({
                    name: tExport("sheet_boq_margin", "ar"),
                    columns,
                    rows: filtered,
                  }),
                ],
              });
            }}
            onExportCsv={() => {
              const columns = getBoqMarginExportColumns(userRole, "ar");
              downloadCsv({
                report: "BOQ_Margin",
                scope: projectCode || projectId.slice(0, 8),
                locale: "ar",
                columns,
                rows: filtered,
              });
            }}
          />
          {hasFinancialHistory ? (
            <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900 ring-1 ring-inset ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30">
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>يتطلب سبب عند تعديل الميزانية</span>
            </span>
          ) : null}
        </div>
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
                active ? "ring-2 ring-accent/50 ring-offset-1 ring-offset-background" : "opacity-85 hover:opacity-100"
              }`}
            >
              <span>{chip.label}</span>
              <span className="rounded-full bg-black/10 px-1.5 py-0.5 text-[11px] tabular-nums dark:bg-white/10">
                {chip.count}
              </span>
            </button>
          );
        })}
      </div>

      {alerts.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card p-6 text-center text-sm text-muted-foreground shadow-xs">
          لا توجد بنود جدول كميات لعرض تحليل التكلفة حالياً.
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-emerald-300/70 bg-emerald-50/70 p-6 text-center text-sm font-medium text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
          لا توجد بنود تطابق هذا التنبيه حالياً.
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1040px] border-collapse text-right text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/60 text-xs font-semibold text-muted-foreground">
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
              <tbody className="divide-y divide-border">
                {filtered.map((row) => {
                  const isNegativeMargin =
                    row.projected_margin_sar !== null &&
                    row.projected_margin_sar < 0;

                  return (
                    <tr
                      key={row.boq_item_id}
                      className={`transition-colors hover:bg-muted/40 ${
                        row.is_loss_item ? "bg-red-50/40 dark:bg-red-500/10" : ""
                      }`}
                    >
                      <td className="px-3.5 py-3.5">
                        <p className="font-semibold text-foreground">
                          {row.item_code}
                        </p>
                        <p className="mt-0.5 line-clamp-1 max-w-[260px] text-xs text-muted-foreground">
                          {row.title}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3.5 text-foreground tabular-nums">
                        {formatSAR(row.contract_unit_price)}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3.5 font-semibold text-foreground tabular-nums">
                        {row.is_unbudgeted ? (
                          <span className="text-xs font-medium text-muted-foreground">
                            غير مسعّر
                          </span>
                        ) : (
                          formatSAR(row.budget_unit_cost)
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3.5 tabular-nums">
                        {row.projected_margin_sar === null ? (
                          <span className="text-xs text-muted-foreground">—</span>
                        ) : (
                          <div
                            className={`font-semibold ${
                              isNegativeMargin
                                ? "text-danger"
                                : "text-success"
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
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-foreground ring-1 ring-inset ring-border">
                              بدون ميزانية
                            </span>
                          ) : null}
                          {row.is_loss_item ? (
                            <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-900 ring-1 ring-inset ring-red-300 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30">
                              بند خاسر
                            </span>
                          ) : null}
                          {row.is_qty_overrun ? (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900 ring-1 ring-inset ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30">
                              تجاوز كمية
                            </span>
                          ) : null}
                          {row.is_cost_overrun ? (
                            <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-semibold text-orange-900 ring-1 ring-inset ring-orange-300 dark:bg-orange-500/15 dark:text-orange-200 dark:ring-orange-400/30">
                              تجاوز تكلفة
                            </span>
                          ) : null}
                          {row.is_price_drift ? (
                            <span className="rounded-full bg-purple-100 px-2 py-0.5 text-[11px] font-semibold text-purple-900 ring-1 ring-inset ring-purple-300 dark:bg-purple-500/15 dark:text-purple-200 dark:ring-purple-400/30">
                              تغير سعر مادة
                            </span>
                          ) : null}
                          {!hasAnyRisk(row) ? (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-900 ring-1 ring-inset ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30">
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
