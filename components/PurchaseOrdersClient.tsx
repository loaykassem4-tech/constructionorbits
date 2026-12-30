"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Plus,
  ShoppingCart,
  Trash2,
  X,
} from "lucide-react";
import {
  createPurchaseOrderAction,
  type PoLineInput,
} from "@/app/(dashboard)/procurement/purchase-orders/actions";
import { EmptyState } from "@/components/EmptyState";
import { useLanguage } from "@/components/LanguageProvider";
import { formatRiyadhDate, formatSAR } from "@/lib/format";
import {
  computeDocumentTotals,
  getCostCategoryLabel,
  getPoStatusBadgeClass,
  getPoStatusLabel,
  getVatModeLabel,
  type PoCostCategory,
  type ProcurementVatMode,
  type PurchaseOrderRow,
  type PurchaseOrderStatus,
} from "@/lib/procurement-3way";

interface ProjectOption {
  id: string;
  project_code: string;
  name: string;
  status: string;
}

interface BoqOption {
  id: string;
  project_id: string;
  item_code: string;
  title: string;
  unit: string | null;
}

interface DraftLine {
  key: string;
  boq_item_id: string;
  cost_category: PoCostCategory;
  description: string;
  unit: string;
  ordered_qty: string;
  unit_price_sar: string;
}

function makeEmptyLine(): DraftLine {
  return {
    key: `${Date.now()}-${Math.random()}`,
    boq_item_id: "",
    cost_category: "material",
    description: "",
    unit: "unit",
    ordered_qty: "",
    unit_price_sar: "",
  };
}

export function PurchaseOrdersClient({
  purchaseOrders,
  projects,
  boqOptions,
  canWrite,
}: {
  purchaseOrders: PurchaseOrderRow[];
  projects: ProjectOption[];
  boqOptions: BoqOption[];
  canWrite: boolean;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [isPending, startTransition] = useTransition();

  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [supplierName, setSupplierName] = useState("");
  const [supplierVatNo, setSupplierVatNo] = useState("");
  const [vatMode, setVatMode] = useState<ProcurementVatMode>("exclusive_15");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([makeEmptyLine()]);
  const [formError, setFormError] = useState<string | null>(null);

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const projectBoqs = useMemo(
    () => boqOptions.filter((b) => b.project_id === projectId),
    [boqOptions, projectId]
  );

  const filtered = useMemo(() => {
    return purchaseOrders.filter((po) => {
      if (statusFilter !== "all" && po.status !== statusFilter) return false;
      if (projectFilter !== "all" && po.project_id !== projectFilter) return false;
      return true;
    });
  }, [purchaseOrders, statusFilter, projectFilter]);

  const previewTotals = useMemo(
    () =>
      computeDocumentTotals(
        lines.map((l) => ({
          qty: Number(l.ordered_qty) || 0,
          unitPrice: Number(l.unit_price_sar) || 0,
        })),
        vatMode
      ),
    [lines, vatMode]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const parsedLines: PoLineInput[] = [];
    for (const l of lines) {
      const qty = Number(l.ordered_qty);
      const price = Number(l.unit_price_sar);
      if (!l.description.trim() || !l.unit.trim() || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0) {
        setFormError(
          isEn
            ? "Please complete all line fields with valid positive quantity and non-negative price."
            : "يرجى إكمال جميع حقول البنود بكمية موجبة وسعر صالح."
        );
        return;
      }
      parsedLines.push({
        boq_item_id: l.boq_item_id || null,
        cost_category: l.cost_category,
        description: l.description.trim(),
        unit: l.unit.trim(),
        ordered_qty: qty,
        unit_price_sar: price,
      });
    }

    startTransition(async () => {
      const res = await createPurchaseOrderAction({
        projectId,
        supplierName,
        supplierVatNo: supplierVatNo || null,
        vatMode,
        notes: notes || null,
        lines: parsedLines,
      });
      if (!res.ok) {
        setFormError(res.message);
        return;
      }
      setOpen(false);
      setSupplierName("");
      setSupplierVatNo("");
      setNotes("");
      setLines([makeEmptyLine()]);
      setNotice({ tone: "success", message: res.message });
      if (res.id) {
        router.push(`/procurement/purchase-orders/${res.id}`);
      } else {
        router.refresh();
      }
    });
  };

  const statuses: PurchaseOrderStatus[] = [
    "draft",
    "pending_approval",
    "issued",
    "partially_received",
    "received",
    "closed",
    "cancelled",
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">
            {isEn ? "Purchase Orders" : "أوامر الشراء"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isEn
              ? "Manage project purchase orders with mandatory PM/Admin approval before receiving or invoicing."
              : "إدارة أوامر الشراء للمشاريع مع اعتماد إلزامي من مدير المشروع أو الإدارة قبل الاستلام والفوترة."}
          </p>
        </div>

        {canWrite ? (
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setOpen(true);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" />
            <span>{isEn ? "New Purchase Order" : "أمر شراء جديد"}</span>
          </button>
        ) : null}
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

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs">
        <select
          value={projectFilter}
          onChange={(e) => setProjectFilter(e.target.value)}
          aria-label={isEn ? "Filter by project" : "تصفية حسب المشروع"}
          className="rounded-xl border border-border bg-background px-3 py-2 text-xs font-medium text-foreground"
        >
          <option value="all">{isEn ? "All Projects" : "جميع المشاريع"}</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.project_code} — {p.name}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label={isEn ? "Filter by status" : "تصفية حسب الحالة"}
          className="rounded-xl border border-border bg-background px-3 py-2 text-xs font-medium text-foreground"
        >
          <option value="all">{isEn ? "All Statuses" : "جميع الحالات"}</option>
          {statuses.map((s) => (
            <option key={s} value={s}>
              {getPoStatusLabel(s, locale)}
            </option>
          ))}
        </select>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        {filtered.length === 0 ? (
          <div className="p-8">
            <EmptyState
              icon={ShoppingCart}
              title={isEn ? "No purchase orders found" : "لا توجد أوامر شراء"}
              description={
                isEn
                  ? "Create a new purchase order to start the 3-way matching flow."
                  : "أنشئ أمر شراء جديداً لبدء دورة المطابقة الثلاثية."
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead className="border-b border-border bg-muted/50 text-xs font-semibold text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-start">{isEn ? "PO #" : "رقم أمر الشراء"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Project" : "المشروع"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Supplier" : "المورد"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "VAT Mode" : "الضريبة"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Total (SAR)" : "الإجمالي (ر.س)"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Status" : "الحالة"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Created" : "التاريخ"}</th>
                  <th className="px-4 py-3 text-end">{isEn ? "Action" : "إجراء"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map((po) => {
                  const proj = projectMap.get(po.project_id);
                  return (
                    <tr key={po.id} className="hover:bg-muted/40">
                      <td className="whitespace-nowrap px-4 py-3 font-bold tabular-nums text-foreground">
                        {po.po_number}
                      </td>
                      <td className="px-4 py-3 text-foreground">
                        {proj ? `${proj.project_code} — ${proj.name}` : po.project_id}
                      </td>
                      <td className="px-4 py-3 text-foreground">
                        <p className="font-medium">{po.supplier_name}</p>
                        {po.supplier_vat_no ? (
                          <p className="text-xs text-muted-foreground tabular-nums">
                            {isEn ? "VAT: " : "الرقم الضريبي: "}
                            {po.supplier_vat_no}
                          </p>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
                        {getVatModeLabel(po.vat_mode, locale)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-semibold tabular-nums text-foreground">
                        {formatSAR(po.total_sar, "—", locale)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${getPoStatusBadgeClass(po.status)}`}
                        >
                          {getPoStatusLabel(po.status, locale)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
                        {formatRiyadhDate(po.created_at, undefined, locale)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-end">
                        <Link
                          href={`/procurement/purchase-orders/${po.id}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
                        >
                          <span>{isEn ? "Open" : "عرض"}</span>
                          <ArrowLeft className={`h-3.5 w-3.5 ${isEn ? "rotate-180" : ""}`} />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create PO Modal */}
      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-border pb-4">
              <h2 className="text-lg font-bold text-foreground">
                {isEn ? "Create Purchase Order" : "إنشاء أمر شراء جديد"}
              </h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
                aria-label={isEn ? "Close" : "إغلاق"}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              {formError ? (
                <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
                  {formError}
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-foreground">
                    {isEn ? "Project" : "المشروع"}
                  </label>
                  <select
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    required
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.project_code} — {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-foreground">
                    {isEn ? "VAT Mode" : "وضع الضريبة"}
                  </label>
                  <select
                    value={vatMode}
                    onChange={(e) => setVatMode(e.target.value as ProcurementVatMode)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                  >
                    <option value="exclusive_15">{getVatModeLabel("exclusive_15", locale)}</option>
                    <option value="inclusive_15">{getVatModeLabel("inclusive_15", locale)}</option>
                    <option value="exempt_0">{getVatModeLabel("exempt_0", locale)}</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-foreground">
                    {isEn ? "Supplier Name" : "اسم المورد"}
                  </label>
                  <input
                    type="text"
                    value={supplierName}
                    onChange={(e) => setSupplierName(e.target.value)}
                    required
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-foreground">
                    {isEn ? "Supplier VAT Number (optional)" : "الرقم الضريبي للمورد (اختياري)"}
                  </label>
                  <input
                    type="text"
                    value={supplierVatNo}
                    onChange={(e) => setSupplierVatNo(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                  />
                </div>
              </div>

              {/* Lines */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-foreground">
                    {isEn ? "Order Lines" : "بنود أمر الشراء"}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setLines((prev) => [...prev, makeEmptyLine()])}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted/60 px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{isEn ? "Add Line" : "إضافة بند"}</span>
                  </button>
                </div>

                {lines.map((line, idx) => (
                  <div
                    key={line.key}
                    className="grid grid-cols-1 gap-2 rounded-xl border border-border bg-muted/30 p-3 sm:grid-cols-12"
                  >
                    <div className="sm:col-span-3">
                      <label className="mb-1 block text-[11px] text-muted-foreground">
                        {isEn ? "BOQ Item (optional)" : "بند BOQ (اختياري)"}
                      </label>
                      <select
                        value={line.boq_item_id}
                        onChange={(e) => {
                          const val = e.target.value;
                          const matched = projectBoqs.find((b) => b.id === val);
                          setLines((prev) =>
                            prev.map((l, i) =>
                              i === idx
                                ? {
                                    ...l,
                                    boq_item_id: val,
                                    description: l.description || matched?.title || "",
                                    unit: matched?.unit || l.unit,
                                  }
                                : l
                            )
                          );
                        }}
                        className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                      >
                        <option value="">{isEn ? "— Unlinked —" : "— غير مرتبط —"}</option>
                        {projectBoqs.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.item_code} — {b.title}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] text-muted-foreground">
                        {isEn ? "Cost Category" : "تصنيف التكلفة"}
                      </label>
                      <select
                        value={line.cost_category}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l, i) =>
                              i === idx
                                ? { ...l, cost_category: e.target.value as PoCostCategory }
                                : l
                            )
                          )
                        }
                        className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                      >
                        <option value="material">{getCostCategoryLabel("material", locale)}</option>
                        <option value="equipment">{getCostCategoryLabel("equipment", locale)}</option>
                        <option value="direct_expense">{getCostCategoryLabel("direct_expense", locale)}</option>
                      </select>
                    </div>

                    <div className="sm:col-span-3">
                      <label className="mb-1 block text-[11px] text-muted-foreground">
                        {isEn ? "Description" : "الوصف"}
                      </label>
                      <input
                        type="text"
                        value={line.description}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l, i) =>
                              i === idx ? { ...l, description: e.target.value } : l
                            )
                          )
                        }
                        required
                        className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                      />
                    </div>

                    <div className="sm:col-span-1">
                      <label className="mb-1 block text-[11px] text-muted-foreground">
                        {isEn ? "Unit" : "الوحدة"}
                      </label>
                      <input
                        type="text"
                        value={line.unit}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l, i) =>
                              i === idx ? { ...l, unit: e.target.value } : l
                            )
                          )
                        }
                        required
                        className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                      />
                    </div>

                    <div className="sm:col-span-1">
                      <label className="mb-1 block text-[11px] text-muted-foreground">
                        {isEn ? "Qty" : "الكمية"}
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0.0001"
                        value={line.ordered_qty}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l, i) =>
                              i === idx ? { ...l, ordered_qty: e.target.value } : l
                            )
                          )
                        }
                        required
                        className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground tabular-nums"
                      />
                    </div>

                    <div className="sm:col-span-2 flex items-end gap-1">
                      <div className="flex-1">
                        <label className="mb-1 block text-[11px] text-muted-foreground">
                          {isEn ? "Unit Price" : "سعر الوحدة"}
                        </label>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={line.unit_price_sar}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l, i) =>
                                i === idx ? { ...l, unit_price_sar: e.target.value } : l
                              )
                            )
                          }
                          required
                          className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground tabular-nums"
                        />
                      </div>
                      {lines.length > 1 ? (
                        <button
                          type="button"
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="rounded-lg p-1.5 text-danger hover:bg-danger/10"
                          aria-label={isEn ? "Remove line" : "حذف البند"}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>

              {/* Totals Preview */}
              <div className="flex flex-wrap items-center justify-end gap-6 rounded-xl border border-border bg-muted/40 px-4 py-3 text-xs">
                <div>
                  <span className="text-muted-foreground">{isEn ? "Subtotal (ex-VAT): " : "الصافي قبل الضريبة: "}</span>
                  <span className="font-bold tabular-nums">{formatSAR(previewTotals.subtotalSar, "0", locale)}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">{isEn ? "VAT: " : "الضريبة: "}</span>
                  <span className="font-bold tabular-nums">{formatSAR(previewTotals.vatSar, "0", locale)}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">{isEn ? "Total: " : "الإجمالي: "}</span>
                  <span className="font-bold text-primary dark:text-accent tabular-nums">
                    {formatSAR(previewTotals.totalSar, "0", locale)}
                  </span>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-foreground">
                  {isEn ? "Notes (optional)" : "ملاحظات (اختياري)"}
                </label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={2}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted"
                >
                  {isEn ? "Cancel" : "إلغاء"}
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                >
                  {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  <span>{isEn ? "Create Draft PO" : "حفظ مسودة أمر الشراء"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
