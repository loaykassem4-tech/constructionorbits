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
  ReceiptText,
  X,
} from "lucide-react";
import {
  createSupplierInvoiceAction,
  type SupplierInvoiceLineInput,
} from "@/app/(dashboard)/procurement/invoices/actions";
import { EmptyState } from "@/components/EmptyState";
import { useLanguage } from "@/components/LanguageProvider";
import { formatNullableNumber, formatRiyadhDate, formatSAR } from "@/lib/format";
import {
  computeDocumentTotals,
  getInvoiceStatusBadgeClass,
  getInvoiceStatusLabel,
  getMatchStatusBadgeClass,
  getMatchStatusLabel,
  getVatModeLabel,
  type ProcurementVatMode,
  type PurchaseOrderLineRow,
  type PurchaseOrderRow,
  type SupplierInvoiceRow,
} from "@/lib/procurement-3way";

interface ProjectOption {
  id: string;
  project_code: string;
  name: string;
}

export function SupplierInvoicesClient({
  invoices,
  purchaseOrders,
  poLines,
  projects,
  canWrite,
  todayIso,
}: {
  invoices: SupplierInvoiceRow[];
  purchaseOrders: PurchaseOrderRow[];
  poLines: PurchaseOrderLineRow[];
  projects: ProjectOption[];
  canWrite: boolean;
  todayIso: string;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [isPending, startTransition] = useTransition();

  const [open, setOpen] = useState(false);
  const [projectFilter, setProjectFilter] = useState("all");
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [selectedPoId, setSelectedPoId] = useState(purchaseOrders[0]?.id ?? "");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(todayIso);
  const [dueDate, setDueDate] = useState(todayIso);
  const [vatMode, setVatMode] = useState<ProcurementVatMode>(
    purchaseOrders[0]?.vat_mode ?? "exclusive_15"
  );
  const [lineInputs, setLineInputs] = useState<
    Record<string, { qty: string; price: string }>
  >({});

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );
  const poMap = useMemo(
    () => new Map(purchaseOrders.map((p) => [p.id, p])),
    [purchaseOrders]
  );

  const selectedPo = poMap.get(selectedPoId);
  const selectedPoLines = useMemo(
    () => poLines.filter((l) => l.po_id === selectedPoId),
    [poLines, selectedPoId]
  );

  const previewTotals = useMemo(() => {
    const activeLines = selectedPoLines
      .map((pl) => {
        const inp = lineInputs[pl.id];
        return {
          qty: Number(inp?.qty || 0),
          unitPrice: Number(inp?.price ?? pl.unit_price_sar) || 0,
        };
      })
      .filter((l) => l.qty > 0);
    return computeDocumentTotals(activeLines, vatMode);
  }, [selectedPoLines, lineInputs, vatMode]);

  const filtered = useMemo(
    () =>
      invoices.filter(
        (inv) => projectFilter === "all" || inv.project_id === projectFilter
      ),
    [invoices, projectFilter]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!selectedPo) {
      setFormError(
        isEn ? "Select an issued Purchase Order." : "اختر أمر شراء صادراً."
      );
      return;
    }

    const payloadLines: SupplierInvoiceLineInput[] = [];
    for (const pl of selectedPoLines) {
      const inp = lineInputs[pl.id];
      const qty = Number(inp?.qty || 0);
      if (qty <= 0) continue;
      const price =
        inp?.price !== undefined && inp.price !== ""
          ? Number(inp.price)
          : Number(pl.unit_price_sar);
      if (!Number.isFinite(price) || price < 0) {
        setFormError(
          isEn ? "Unit price must be non-negative." : "سعر الوحدة يجب أن يكون صفراً أو أكثر."
        );
        return;
      }
      payloadLines.push({
        po_line_id: pl.id,
        invoiced_qty: qty,
        invoiced_unit_price_sar: price,
      });
    }

    if (payloadLines.length === 0) {
      setFormError(
        isEn
          ? "Enter an invoiced quantity (> 0) for at least one line."
          : "أدخل كمية مفوترة أكبر من صفر لبند واحد على الأقل."
      );
      return;
    }

    startTransition(async () => {
      const res = await createSupplierInvoiceAction({
        projectId: selectedPo.project_id,
        poId: selectedPo.id,
        invoiceNumber,
        invoiceDate,
        dueDate,
        vatMode,
        lines: payloadLines,
      });
      if (!res.ok) {
        setFormError(res.message);
        return;
      }
      setOpen(false);
      setInvoiceNumber("");
      setLineInputs({});
      setNotice({ tone: "success", message: res.message });
      if (res.id) {
        router.push(`/procurement/invoices/${res.id}`);
      } else {
        router.refresh();
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">
            {isEn ? "Supplier Invoices (3-Way Matching)" : "فواتير الموردين (المطابقة الثلاثية)"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isEn
              ? "Match supplier invoices against Purchase Orders and confirmed GRNs before posting to Actual Costs."
              : "مطابقة فواتير الموردين مع أوامر الشراء وأذونات الاستلام المعتمدة قبل الترحيل للتكاليف الفعلية."}
          </p>
        </div>

        {canWrite ? (
          <button
            type="button"
            disabled={purchaseOrders.length === 0}
            onClick={() => {
              setFormError(null);
              if (!selectedPoId && purchaseOrders[0]) {
                setSelectedPoId(purchaseOrders[0].id);
                setVatMode(purchaseOrders[0].vat_mode);
              }
              setOpen(true);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-xs hover:bg-primary/90 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            <span>{isEn ? "New Supplier Invoice" : "فاتورة مورد جديدة"}</span>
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
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        {filtered.length === 0 ? (
          <div className="p-8">
            <EmptyState
              icon={ReceiptText}
              title={isEn ? "No supplier invoices yet" : "لا توجد فواتير موردين"}
              description={
                isEn
                  ? "Create a supplier invoice linked to an issued PO to run 3-way matching."
                  : "أنشئ فاتورة مورد مرتبطة بأمر شراء صادر لإجراء المطابقة الثلاثية."
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead className="border-b border-border bg-muted/50 text-xs font-semibold text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-start">{isEn ? "Invoice #" : "رقم الفاتورة"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Project / PO" : "المشروع / أمر الشراء"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Invoice Date" : "التاريخ"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Total (SAR)" : "الإجمالي (ر.س)"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Match" : "المطابقة"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Status" : "الحالة"}</th>
                  <th className="px-4 py-3 text-end">{isEn ? "Action" : "إجراء"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map((inv) => {
                  const proj = projectMap.get(inv.project_id);
                  const po = poMap.get(inv.po_id);
                  return (
                    <tr key={inv.id} className="hover:bg-muted/40">
                      <td className="whitespace-nowrap px-4 py-3 font-bold tabular-nums text-foreground">
                        {inv.invoice_number}
                      </td>
                      <td className="px-4 py-3 text-foreground">
                        <p className="font-medium">
                          {proj ? `${proj.project_code} — ${proj.name}` : inv.project_id}
                        </p>
                        {po ? (
                          <p className="text-xs text-muted-foreground">
                            {po.po_number} • {po.supplier_name}
                          </p>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
                        {formatRiyadhDate(inv.invoice_date, undefined, locale)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-semibold tabular-nums">
                        {formatSAR(inv.total_sar, "0", locale)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${getMatchStatusBadgeClass(inv.match_status)}`}
                        >
                          {getMatchStatusLabel(inv.match_status, locale)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${getInvoiceStatusBadgeClass(inv.status)}`}
                        >
                          {getInvoiceStatusLabel(inv.status, locale)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-end">
                        <Link
                          href={`/procurement/invoices/${inv.id}`}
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

      {/* Create Invoice Modal */}
      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-border pb-4">
              <h2 className="text-lg font-bold text-foreground">
                {isEn ? "New Supplier Invoice" : "إنشاء فاتورة مورد جديدة"}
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
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-foreground">
                    {isEn ? "Purchase Order" : "أمر الشراء"}
                  </label>
                  <select
                    value={selectedPoId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedPoId(nextId);
                      const nextPo = poMap.get(nextId);
                      if (nextPo) setVatMode(nextPo.vat_mode);
                      setLineInputs({});
                    }}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                  >
                    {purchaseOrders.map((po) => (
                      <option key={po.id} value={po.id}>
                        {po.po_number} — {po.supplier_name} ({formatSAR(po.total_sar, "0", locale)})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-foreground">
                    {isEn ? "Supplier Invoice Number" : "رقم فاتورة المورد"}
                  </label>
                  <input
                    type="text"
                    value={invoiceNumber}
                    onChange={(e) => setInvoiceNumber(e.target.value)}
                    required
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                  />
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
                    {isEn ? "Invoice Date" : "تاريخ الفاتورة"}
                  </label>
                  <input
                    type="date"
                    value={invoiceDate}
                    onChange={(e) => setInvoiceDate(e.target.value)}
                    required
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-foreground">
                    {isEn ? "Due Date" : "تاريخ الاستحقاق"}
                  </label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    required
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                  />
                </div>
              </div>

              <div className="space-y-2.5">
                <h3 className="text-sm font-bold text-foreground">
                  {isEn ? "Invoice Lines" : "بنود الفاتورة"}
                </h3>
                {selectedPoLines.map((pl) => {
                  const cur = lineInputs[pl.id] ?? {
                    qty: "",
                    price: String(pl.unit_price_sar),
                  };
                  return (
                    <div
                      key={pl.id}
                      className="grid grid-cols-1 items-center gap-2 rounded-xl border border-border bg-muted/30 p-3 sm:grid-cols-12"
                    >
                      <div className="sm:col-span-6">
                        <p className="text-xs font-semibold text-foreground">
                          {pl.description} ({pl.unit})
                        </p>
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                          {isEn ? "PO Qty" : "كمية PO"}: {formatNullableNumber(pl.ordered_qty)} •{" "}
                          {isEn ? "PO Net Unit" : "صافي سعر PO"}: {Number(pl.net_unit_price).toFixed(4)}
                        </p>
                      </div>
                      <div className="sm:col-span-3">
                        <input
                          type="number"
                          step="any"
                          min="0"
                          placeholder={isEn ? "Invoiced Qty" : "الكمية المفوترة"}
                          value={cur.qty}
                          onChange={(e) =>
                            setLineInputs((prev) => ({
                              ...prev,
                              [pl.id]: { ...cur, qty: e.target.value },
                            }))
                          }
                          className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs tabular-nums"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <input
                          type="number"
                          step="any"
                          min="0"
                          placeholder={isEn ? "Unit Price" : "سعر الوحدة"}
                          value={cur.price}
                          onChange={(e) =>
                            setLineInputs((prev) => ({
                              ...prev,
                              [pl.id]: { ...cur, price: e.target.value },
                            }))
                          }
                          className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs tabular-nums"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-6 rounded-xl border border-border bg-muted/40 px-4 py-3 text-xs">
                <span>
                  {isEn ? "Subtotal (ex-VAT): " : "الصافي قبل الضريبة: "}
                  <strong className="tabular-nums">{formatSAR(previewTotals.subtotalSar, "0", locale)}</strong>
                </span>
                <span>
                  {isEn ? "VAT: " : "الضريبة: "}
                  <strong className="tabular-nums">{formatSAR(previewTotals.vatSar, "0", locale)}</strong>
                </span>
                <span>
                  {isEn ? "Total: " : "الإجمالي: "}
                  <strong className="text-primary dark:text-accent tabular-nums">
                    {formatSAR(previewTotals.totalSar, "0", locale)}
                  </strong>
                </span>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-foreground"
                >
                  {isEn ? "Cancel" : "إلغاء"}
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60"
                >
                  {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  <span>{isEn ? "Save Draft Invoice" : "حفظ مسودة الفاتورة"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
