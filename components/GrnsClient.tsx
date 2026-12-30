"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  PackageCheck,
  Plus,
  X,
} from "lucide-react";
import {
  createGrnAction,
  type GrnLineInput,
} from "@/app/(dashboard)/procurement/grns/actions";
import { EmptyState } from "@/components/EmptyState";
import { useLanguage } from "@/components/LanguageProvider";
import { formatNullableNumber, formatRiyadhDate } from "@/lib/format";
import {
  getGrnStatusBadgeClass,
  getGrnStatusLabel,
  type AssignedPoLineForGrn,
  type GrnRow,
} from "@/lib/procurement-3way";

interface ProjectOption {
  id: string;
  project_code: string;
  name: string;
}

interface LineReceiptInput {
  received_qty: string;
  accepted_qty: string;
  rejected_qty: string;
  rejection_reason: string;
}

export function GrnsClient({
  grns,
  projects,
  poLines,
  canWrite,
  todayIso,
}: {
  grns: GrnRow[];
  projects: ProjectOption[];
  poLines: AssignedPoLineForGrn[];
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

  // Group price-free PO options by po_id
  const poOptions = useMemo(() => {
    const map = new Map<
      string,
      {
        po_id: string;
        project_id: string;
        po_number: string;
        supplier_name: string;
        lines: AssignedPoLineForGrn[];
      }
    >();
    for (const pl of poLines) {
      const existing = map.get(pl.po_id);
      if (existing) {
        existing.lines.push(pl);
      } else {
        map.set(pl.po_id, {
          po_id: pl.po_id,
          project_id: pl.project_id,
          po_number: pl.po_number,
          supplier_name: pl.supplier_name,
          lines: [pl],
        });
      }
    }
    return Array.from(map.values());
  }, [poLines]);

  const [selectedPoId, setSelectedPoId] = useState(poOptions[0]?.po_id ?? "");
  const [receivedDate, setReceivedDate] = useState(todayIso);
  const [deliveryNoteRef, setDeliveryNoteRef] = useState("");
  const [notes, setNotes] = useState("");
  const [lineInputs, setLineInputs] = useState<Record<string, LineReceiptInput>>(
    {}
  );

  const selectedPo = poOptions.find((p) => p.po_id === selectedPoId);
  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const filtered = useMemo(
    () =>
      grns.filter(
        (g) => projectFilter === "all" || g.project_id === projectFilter
      ),
    [grns, projectFilter]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!selectedPo) {
      setFormError(
        isEn
          ? "No issued purchase orders available for receiving."
          : "لا توجد أوامر شراء صادرة متاحة للاستلام."
      );
      return;
    }

    const payloadLines: GrnLineInput[] = [];
    for (const pl of selectedPo.lines) {
      const inp = lineInputs[pl.po_line_id];
      const rec = Number(inp?.received_qty || 0);
      if (rec <= 0) continue;
      const acc = Number(inp?.accepted_qty || 0);
      const rej = Number(inp?.rejected_qty || 0);
      if (Math.abs(acc + rej - rec) > 0.0001) {
        setFormError(
          isEn
            ? `Accepted + Rejected must equal Received for "${pl.description}".`
            : `الكمية المقبولة + المرفوضة يجب أن تساوي المستلمة للبند "${pl.description}".`
        );
        return;
      }
      if (rej > 0 && !inp?.rejection_reason?.trim()) {
        setFormError(
          isEn
            ? `Rejection reason is required for "${pl.description}".`
            : `سبب الرفض مطلوب للبند "${pl.description}".`
        );
        return;
      }
      payloadLines.push({
        po_line_id: pl.po_line_id,
        received_qty: rec,
        accepted_qty: acc,
        rejected_qty: rej,
        rejection_reason: rej > 0 ? inp.rejection_reason.trim() : null,
      });
    }

    if (payloadLines.length === 0) {
      setFormError(
        isEn
          ? "Enter a received quantity (> 0) for at least one line."
          : "أدخل كمية مستلمة أكبر من صفر لبند واحد على الأقل."
      );
      return;
    }

    startTransition(async () => {
      const res = await createGrnAction({
        projectId: selectedPo.project_id,
        poId: selectedPo.po_id,
        receivedDate,
        deliveryNoteRef: deliveryNoteRef || null,
        notes: notes || null,
        lines: payloadLines,
      });
      if (!res.ok) {
        setFormError(res.message);
        return;
      }
      setOpen(false);
      setLineInputs({});
      setDeliveryNoteRef("");
      setNotes("");
      setNotice({ tone: "success", message: res.message });
      if (res.id) {
        router.push(`/procurement/grns/${res.id}`);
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
            {isEn ? "Goods Receipt Notes (GRN)" : "أذونات استلام المواد (GRN)"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isEn
              ? "Record site material deliveries against issued purchase orders. Price-free view."
              : "تسجيل استلام المواد بالموقع مقابل أوامر الشراء الصادرة (عرض خالٍ من الأسعار)."}
          </p>
        </div>

        {canWrite ? (
          <button
            type="button"
            disabled={poOptions.length === 0}
            onClick={() => {
              setFormError(null);
              if (!selectedPoId && poOptions[0]) setSelectedPoId(poOptions[0].po_id);
              setOpen(true);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-xs hover:bg-primary/90 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            <span>{isEn ? "New GRN" : "إذن استلام جديد"}</span>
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
              icon={PackageCheck}
              title={isEn ? "No goods receipt notes yet" : "لا توجد أذونات استلام"}
              description={
                isEn
                  ? "Create a GRN when materials arrive on site against an issued PO."
                  : "أنشئ إذن استلام عند توريد المواد للموقع مقابل أمر شراء صادر."
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead className="border-b border-border bg-muted/50 text-xs font-semibold text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-start">{isEn ? "GRN #" : "رقم إذن الاستلام"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Project" : "المشروع"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Received Date" : "تاريخ الاستلام"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Delivery Note Ref" : "مرجع إشعار التسليم"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Status" : "الحالة"}</th>
                  <th className="px-4 py-3 text-end">{isEn ? "Action" : "إجراء"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map((grn) => {
                  const proj = projectMap.get(grn.project_id);
                  return (
                    <tr key={grn.id} className="hover:bg-muted/40">
                      <td className="whitespace-nowrap px-4 py-3 font-bold tabular-nums text-foreground">
                        {grn.grn_number}
                      </td>
                      <td className="px-4 py-3 text-foreground">
                        {proj ? `${proj.project_code} — ${proj.name}` : grn.project_id}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
                        {formatRiyadhDate(grn.received_date, undefined, locale)}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {grn.delivery_note_ref || "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${getGrnStatusBadgeClass(grn.status)}`}
                        >
                          {getGrnStatusLabel(grn.status, locale)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-end">
                        <Link
                          href={`/procurement/grns/${grn.id}`}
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

      {/* Create GRN Modal (ZERO SAR) */}
      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-border pb-4">
              <h2 className="text-lg font-bold text-foreground">
                {isEn ? "New Goods Receipt Note (GRN)" : "إنشاء إذن استلام جديد (GRN)"}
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

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-foreground">
                    {isEn ? "Issued Purchase Order" : "أمر الشراء الصادر"}
                  </label>
                  <select
                    value={selectedPoId}
                    onChange={(e) => {
                      setSelectedPoId(e.target.value);
                      setLineInputs({});
                    }}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                  >
                    {poOptions.map((po) => (
                      <option key={po.po_id} value={po.po_id}>
                        {po.po_number} — {po.supplier_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-foreground">
                    {isEn ? "Received Date" : "تاريخ الاستلام"}
                  </label>
                  <input
                    type="date"
                    value={receivedDate}
                    onChange={(e) => setReceivedDate(e.target.value)}
                    required
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-foreground">
                  {isEn ? "Delivery Note Reference (optional)" : "مرجع إشعار التسليم (اختياري)"}
                </label>
                <input
                  type="text"
                  value={deliveryNoteRef}
                  onChange={(e) => setDeliveryNoteRef(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              {selectedPo ? (
                <div className="space-y-2.5">
                  <h3 className="text-sm font-bold text-foreground">
                    {isEn ? "Quantities Received (Price-Free)" : "الكميات المستلمة (بدون أسعار)"}
                  </h3>
                  {selectedPo.lines.map((pl) => {
                    const remaining = Math.max(
                      0,
                      Number(pl.ordered_qty) - Number(pl.already_received_qty)
                    );
                    const cur = lineInputs[pl.po_line_id] ?? {
                      received_qty: "",
                      accepted_qty: "",
                      rejected_qty: "0",
                      rejection_reason: "",
                    };
                    return (
                      <div
                        key={pl.po_line_id}
                        className="rounded-xl border border-border bg-muted/30 p-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-foreground">
                            {pl.description} ({pl.unit})
                          </span>
                          <span className="text-muted-foreground tabular-nums">
                            {isEn ? "Ordered" : "المطلوب"}: {formatNullableNumber(pl.ordered_qty)} •{" "}
                            {isEn ? "Received" : "مستلم سابقاً"}: {formatNullableNumber(pl.already_received_qty)} •{" "}
                            {isEn ? "Remaining" : "المتبقي"}: {formatNullableNumber(remaining)}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            placeholder={isEn ? "Received Qty" : "المستلم"}
                            value={cur.received_qty}
                            onChange={(e) => {
                              const val = e.target.value;
                              setLineInputs((prev) => ({
                                ...prev,
                                [pl.po_line_id]: {
                                  ...cur,
                                  received_qty: val,
                                  accepted_qty: val,
                                  rejected_qty: "0",
                                },
                              }));
                            }}
                            className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs tabular-nums"
                          />
                          <input
                            type="number"
                            step="any"
                            min="0"
                            placeholder={isEn ? "Accepted Qty" : "المقبول"}
                            value={cur.accepted_qty}
                            onChange={(e) =>
                              setLineInputs((prev) => ({
                                ...prev,
                                [pl.po_line_id]: { ...cur, accepted_qty: e.target.value },
                              }))
                            }
                            className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs tabular-nums"
                          />
                          <input
                            type="number"
                            step="any"
                            min="0"
                            placeholder={isEn ? "Rejected Qty" : "المرفوض"}
                            value={cur.rejected_qty}
                            onChange={(e) =>
                              setLineInputs((prev) => ({
                                ...prev,
                                [pl.po_line_id]: { ...cur, rejected_qty: e.target.value },
                              }))
                            }
                            className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs tabular-nums"
                          />
                          <input
                            type="text"
                            placeholder={isEn ? "Rejection reason (if rejected > 0)" : "سبب الرفض (إن وجد)"}
                            value={cur.rejection_reason}
                            onChange={(e) =>
                              setLineInputs((prev) => ({
                                ...prev,
                                [pl.po_line_id]: { ...cur, rejection_reason: e.target.value },
                              }))
                            }
                            className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}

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
                  <span>{isEn ? "Save Draft GRN" : "حفظ مسودة إذن الاستلام"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
